import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import type { Request, Response } from 'express';
import { initializeApp, getApp, getApps } from 'firebase/app';
import {
  initializeFirestore,
  getFirestore,
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  where,
  limit,
  Timestamp
} from 'firebase/firestore';
import type { Firestore } from 'firebase/firestore';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface SerializedTimestamp {
  seconds: number;
  nanoseconds: number;
}

interface CachedDanceEvent {
  id: string;
  name: string;
  place: string;
  time: string;
  createdAt: SerializedTimestamp | null;
  instagramUrl?: string;
}

interface BootstrapCachePayload {
  activeEventId: string;
  isRequestPhaseLocked: boolean;
  events: CachedDanceEvent[];
  cachedAt: number;
}

interface CachedSongItem {
  id: string;
  title: string;
  artist: string;
  creatorId: string;
  creatorName: string;
  creatorEmail: string;
  createdAt: SerializedTimestamp | null;
  updatedAt: SerializedTimestamp | null;
  status: 'pending' | 'approved' | 'rejected' | 'played' | 'deleted';
  votesCount: number;
  dancePart?: 'Hook 1' | 'Hook 2' | 'Breakdance' | 'none';
  youtubeUrl?: string;
  timestamp?: string;
  eventId: string;
  voterUids: string[];
  voterDevices: string[];
}

interface EventSongsCacheEntry {
  songsMap: Map<string, CachedSongItem>;
  deletedIds: Set<string>;
  lastSyncMs: number;
  lastCheckedAt: number;
}

const PORT = Number(process.env.PORT) || 3000;
const BOOTSTRAP_TTL_MS = 2 * 60 * 1000; // 2 minutes server cache for settings + events
const SONGS_SYNC_TTL_MS = 30 * 1000; // 30 seconds between server-side delta sync checks
const SYNC_TRIGGER_DEBOUNCE_MS = 5 * 1000; // At most 1 triggered delta sync every 5 seconds
const BOOTSTRAP_INVALIDATE_DEBOUNCE_MS = 3 * 1000;
const INITIAL_SONGS_LIMIT = 250;
const DELTA_SONGS_LIMIT = 250;
const FORCE_RELOAD_DEBOUNCE_MS = 15 * 1000;
const EVENT_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

function loadFirebaseConfig(): Record<string, any> | null {
  try {
    const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
    if (fs.existsSync(configPath)) {
      const raw = fs.readFileSync(configPath, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && parsed.apiKey && parsed.projectId) {
        return parsed;
      }
    }
  } catch (err) {
    console.warn('[server-cache] Failed reading firebase-applet-config.json:', err);
  }
  return null;
}

function createServerFirestore(): Firestore | null {
  const config = loadFirebaseConfig();
  if (!config) {
    console.warn('[server-cache] Firebase config not found; server cache endpoints will return 503.');
    return null;
  }

  const app = getApps().length === 0 ? initializeApp(config) : getApp();
  const databaseId = config.firestoreDatabaseId || '(default)';

  try {
    return initializeFirestore(
      app,
      { experimentalForceLongPolling: true },
      databaseId
    );
  } catch {
    return getFirestore(app, databaseId);
  }
}

const db = createServerFirestore();

function serializeTimestamp(ts: any): SerializedTimestamp | null {
  if (!ts) return null;
  if (typeof ts.seconds === 'number') {
    return {
      seconds: ts.seconds,
      nanoseconds: typeof ts.nanoseconds === 'number' ? ts.nanoseconds : 0
    };
  }
  if (typeof ts.toMillis === 'function') {
    const ms = ts.toMillis();
    return {
      seconds: Math.floor(ms / 1000),
      nanoseconds: (ms % 1000) * 1_000_000
    };
  }
  if (typeof ts === 'number') {
    return {
      seconds: Math.floor(ts / 1000),
      nanoseconds: (ts % 1000) * 1_000_000
    };
  }
  return null;
}

function getDocCursorMillis(ts: any): number {
  if (!ts) return 0;
  if (typeof ts?.seconds === 'number') {
    const nanos = typeof ts.nanoseconds === 'number' ? ts.nanoseconds : 0;
    const baseMs = ts.seconds * 1000 + Math.floor(nanos / 1_000_000);
    return nanos % 1_000_000 > 0 ? baseMs + 1 : baseMs;
  }
  if (typeof ts?.toMillis === 'function') return ts.toMillis();
  if (typeof ts === 'number') return ts;
  return 0;
}

function mapPublicSongRequest(id: string, data: Record<string, any>): CachedSongItem {
  const uidSet = new Set<string>(Array.isArray(data.voterUids) ? data.voterUids : []);
  const deviceSet = new Set<string>(Array.isArray(data.voterDevices) ? data.voterDevices : []);

  if (Array.isArray(data.voters)) {
    for (const voter of data.voters) {
      if (voter && typeof voter.uid === 'string' && voter.uid) {
        uidSet.add(voter.uid);
      }
      if (voter && typeof voter.deviceId === 'string' && voter.deviceId) {
        deviceSet.add(voter.deviceId);
      }
    }
  }

  return {
    id,
    title: typeof data.title === 'string' ? data.title : '',
    artist: typeof data.artist === 'string' ? data.artist : '',
    creatorId: typeof data.creatorId === 'string' ? data.creatorId : '',
    creatorName: typeof data.creatorName === 'string' ? data.creatorName : '',
    // Strip creatorEmail on public cache endpoints to prevent PII exposure
    creatorEmail: '',
    createdAt: serializeTimestamp(data.createdAt),
    updatedAt: serializeTimestamp(data.updatedAt),
    status: data.status || 'pending',
    votesCount: typeof data.votesCount === 'number' ? data.votesCount : 0,
    dancePart: data.dancePart || undefined,
    youtubeUrl: data.youtubeUrl || undefined,
    timestamp: data.timestamp || undefined,
    eventId: typeof data.eventId === 'string' && data.eventId ? data.eventId : 'event_1',
    voterUids: Array.from(uidSet),
    voterDevices: Array.from(deviceSet)
  };
}

function isValidEventId(value: unknown): value is string {
  return typeof value === 'string' && EVENT_ID_REGEX.test(value);
}

// --- Server-Side RAM Cache State ---
let bootstrapCache: BootstrapCachePayload | null = null;
let inFlightBootstrap: Promise<BootstrapCachePayload> | null = null;
let lastBootstrapInvalidateAt = 0;

const eventSongsCache = new Map<string, EventSongsCacheEntry>();
const inFlightEventInitial = new Map<string, Promise<EventSongsCacheEntry>>();
let inFlightDeltaSync: Promise<void> | null = null;
let lastTriggeredSyncAt = 0;
let lastForceReloadAt = 0;

async function fetchBootstrapFromFirestore(): Promise<BootstrapCachePayload> {
  if (!db) {
    throw new Error('Firebase is not initialized on the server.');
  }
  if (inFlightBootstrap) {
    return inFlightBootstrap;
  }

  inFlightBootstrap = (async () => {
    const [settingsSnap, eventsSnap] = await Promise.all([
      getDoc(doc(db, 'settings', 'activeEvent')),
      getDocs(query(collection(db, 'danceEvents'), limit(50)))
    ]);

    let activeEventId = 'event_1';
    let isRequestPhaseLocked = false;
    if (settingsSnap.exists()) {
      const settingsData = settingsSnap.data();
      if (typeof settingsData?.activeEventId === 'string' && settingsData.activeEventId) {
        activeEventId = settingsData.activeEventId;
      }
      isRequestPhaseLocked = Boolean(settingsData?.isRequestPhaseLocked);
    }

    const events: CachedDanceEvent[] = [];
    eventsSnap.forEach((docSnap) => {
      const data = docSnap.data();
      events.push({
        id: docSnap.id,
        name: typeof data.name === 'string' ? data.name : '',
        place: typeof data.place === 'string' ? data.place : '',
        time: typeof data.time === 'string' ? data.time : '',
        createdAt: serializeTimestamp(data.createdAt),
        instagramUrl: typeof data.instagramUrl === 'string' ? data.instagramUrl : ''
      });
    });

    events.sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));

    const payload: BootstrapCachePayload = {
      activeEventId,
      isRequestPhaseLocked,
      events,
      cachedAt: Date.now()
    };
    bootstrapCache = payload;
    return payload;
  })().finally(() => {
    inFlightBootstrap = null;
  });

  return inFlightBootstrap;
}

async function fetchEventSongsCold(eventId: string): Promise<EventSongsCacheEntry> {
  if (!db) {
    throw new Error('Firebase is not initialized on the server.');
  }

  const existingPromise = inFlightEventInitial.get(eventId);
  if (existingPromise) {
    return existingPromise;
  }

  const promise = (async () => {
    const loadStartedAt = Date.now();
    const q = query(
      collection(db, 'songRequests'),
      where('eventId', '==', eventId),
      limit(INITIAL_SONGS_LIMIT)
    );
    const snapshot = await getDocs(q);

    const songsMap = new Map<string, CachedSongItem>();
    const deletedIds = new Set<string>();
    let maxUpdated = 0;

    snapshot.forEach((docSnap) => {
      const mapped = mapPublicSongRequest(docSnap.id, docSnap.data());
      const ms = getDocCursorMillis(mapped.updatedAt);
      if (ms > maxUpdated) maxUpdated = ms;

      if (mapped.status === 'deleted') {
        deletedIds.add(mapped.id);
      } else {
        songsMap.set(mapped.id, mapped);
      }
    });

    const now = Date.now();
    // Anchor cursor near load time if the event only has older tracks so future Delta Sync never pulls stale cross-event history
    const resolvedSyncMs = Math.max(maxUpdated, loadStartedAt - 2000);
    const entry: EventSongsCacheEntry = {
      songsMap,
      deletedIds,
      lastSyncMs: resolvedSyncMs,
      lastCheckedAt: now
    };
    eventSongsCache.set(eventId, entry);
    return entry;
  })().finally(() => {
    inFlightEventInitial.delete(eventId);
  });

  inFlightEventInitial.set(eventId, promise);
  return promise;
}

async function runServerDeltaSync(sinceMsOverride?: number): Promise<void> {
  if (!db || eventSongsCache.size === 0) return;

  if (inFlightDeltaSync) {
    return inFlightDeltaSync;
  }

  inFlightDeltaSync = (async () => {
    let minCursor = typeof sinceMsOverride === 'number' ? sinceMsOverride : Infinity;
    if (!Number.isFinite(minCursor)) {
      for (const entry of eventSongsCache.values()) {
        if (entry.lastSyncMs > 0 && entry.lastSyncMs < minCursor) {
          minCursor = entry.lastSyncMs;
        }
      }
    }
    if (!Number.isFinite(minCursor) || minCursor <= 0) {
      minCursor = Date.now() - 60_000;
    }

    const sinceTs = Timestamp.fromMillis(minCursor);
    const deltaQuery = query(
      collection(db, 'songRequests'),
      where('updatedAt', '>', sinceTs),
      limit(DELTA_SONGS_LIMIT)
    );
    const snapshot = await getDocs(deltaQuery);

    let maxUpdated = minCursor;
    snapshot.forEach((docSnap) => {
      const mapped = mapPublicSongRequest(docSnap.id, docSnap.data());
      const ms = getDocCursorMillis(mapped.updatedAt);
      if (ms > maxUpdated) maxUpdated = ms;

      const targetCache = eventSongsCache.get(mapped.eventId);
      if (!targetCache) return;

      if (mapped.status === 'deleted') {
        targetCache.songsMap.delete(mapped.id);
        targetCache.deletedIds.add(mapped.id);
      } else {
        targetCache.deletedIds.delete(mapped.id);
        targetCache.songsMap.set(mapped.id, mapped);
      }
    });

    const now = Date.now();
    for (const entry of eventSongsCache.values()) {
      if (maxUpdated > entry.lastSyncMs) {
        entry.lastSyncMs = maxUpdated;
      }
      entry.lastCheckedAt = now;
    }
  })().finally(() => {
    inFlightDeltaSync = null;
  });

  return inFlightDeltaSync;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '16kb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      firebaseReady: Boolean(db),
      cachedEventsCount: eventSongsCache.size
    });
  });

  app.get('/api/bootstrap', async (_req: Request, res: Response) => {
    if (!db) {
      res.status(503).json({ error: 'Database unavailable' });
      return;
    }

    const now = Date.now();
    if (bootstrapCache && now - bootstrapCache.cachedAt < BOOTSTRAP_TTL_MS) {
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ...bootstrapCache, serverCached: true, stale: false });
      return;
    }

    try {
      const fresh = await fetchBootstrapFromFirestore();
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ...fresh, serverCached: true, stale: false });
    } catch (err) {
      console.error('[server-cache] /api/bootstrap error:', err);
      if (bootstrapCache) {
        res.setHeader('Cache-Control', 'no-store');
        res.json({ ...bootstrapCache, serverCached: true, stale: true });
        return;
      }
      res.status(503).json({ error: 'Unable to load event bootstrap cache' });
    }
  });

  app.get('/api/songs', async (req: Request, res: Response) => {
    if (!db) {
      res.status(503).json({ error: 'Database unavailable' });
      return;
    }

    const rawEventId = req.query.eventId;
    if (!isValidEventId(rawEventId)) {
      res.status(400).json({ error: 'Invalid eventId parameter' });
      return;
    }
    const eventId = rawEventId;

    let entry = eventSongsCache.get(eventId);
    if (!entry) {
      try {
        entry = await fetchEventSongsCold(eventId);
      } catch (err) {
        console.error(`[server-cache] Cold load failed for ${eventId}:`, err);
        res.status(503).json({ error: 'Unable to load event songs cache' });
        return;
      }
    } else if (Date.now() - entry.lastCheckedAt >= SONGS_SYNC_TTL_MS) {
      try {
        await runServerDeltaSync(entry.lastSyncMs);
      } catch (err) {
        console.warn(`[server-cache] Delta sync failed for ${eventId}, serving stale cache:`, err);
      }
    }

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      eventId,
      songs: Array.from(entry.songsMap.values()),
      deletedIds: Array.from(entry.deletedIds),
      lastSyncMs: entry.lastSyncMs,
      lastSyncedAt: entry.lastCheckedAt,
      serverCached: true
    });
  });

  // Debounced cache sync notification called by clients right after voting/submitting/moderating
  app.post('/api/cache/sync', async (req: Request, res: Response) => {
    if (!db) {
      res.status(503).json({ error: 'Database unavailable' });
      return;
    }

    const bodyEventId = req.body?.eventId;
    const forceReload = Boolean(req.body?.forceReload);
    if (bodyEventId !== undefined && !isValidEventId(bodyEventId)) {
      res.status(400).json({ error: 'Invalid eventId' });
      return;
    }

    const now = Date.now();
    if (forceReload && isValidEventId(bodyEventId)) {
      if (now - lastForceReloadAt < FORCE_RELOAD_DEBOUNCE_MS) {
        res.json({ ok: true, debounced: true });
        return;
      }
      lastForceReloadAt = now;
      lastTriggeredSyncAt = now;
      eventSongsCache.delete(bodyEventId);
      try {
        await fetchEventSongsCold(bodyEventId);
        res.json({ ok: true, reloaded: true, syncedAt: Date.now() });
      } catch (err) {
        console.warn('[server-cache] /api/cache/sync forceReload failed:', err);
        res.status(503).json({ error: 'Cache reload temporarily unavailable' });
      }
      return;
    }

    if (now - lastTriggeredSyncAt < SYNC_TRIGGER_DEBOUNCE_MS) {
      res.json({ ok: true, debounced: true });
      return;
    }
    lastTriggeredSyncAt = now;

    try {
      if (isValidEventId(bodyEventId) && !eventSongsCache.has(bodyEventId)) {
        await fetchEventSongsCold(bodyEventId);
      } else {
        await runServerDeltaSync();
      }
      res.json({ ok: true, syncedAt: Date.now() });
    } catch (err) {
      console.warn('[server-cache] /api/cache/sync failed:', err);
      res.status(503).json({ error: 'Cache sync temporarily unavailable' });
    }
  });

  // Debounced bootstrap invalidation called after organizer creates/edits/toggles events or lock status
  app.post('/api/cache/invalidate-bootstrap', async (_req: Request, res: Response) => {
    if (!db) {
      res.status(503).json({ error: 'Database unavailable' });
      return;
    }

    const now = Date.now();
    if (now - lastBootstrapInvalidateAt < BOOTSTRAP_INVALIDATE_DEBOUNCE_MS) {
      res.json({ ok: true, debounced: true });
      return;
    }
    lastBootstrapInvalidateAt = now;
    bootstrapCache = null;

    try {
      const refreshed = await fetchBootstrapFromFirestore();
      res.json({ ok: true, cachedAt: refreshed.cachedAt });
    } catch (err) {
      console.warn('[server-cache] /api/cache/invalidate-bootstrap failed:', err);
      res.status(503).json({ error: 'Bootstrap refresh failed' });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa'
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[server] Bangkok Random Dance server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('[server] Fatal startup error:', err);
  process.exit(1);
});
