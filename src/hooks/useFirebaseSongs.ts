import { useState, useEffect, useCallback, useRef } from 'react';
import {
  collection,
  doc,
  writeBatch,
  increment,
  serverTimestamp,
  arrayUnion,
  arrayRemove,
  query,
  where,
  limit,
  getDocs,
  Timestamp
} from 'firebase/firestore';
import {
  db,
  isFirebaseConfigured,
  handleFirestoreError,
  logFirestoreError,
  OperationType
} from '../firebase';
import { SongRequest, VoterInfo } from '../types';
import {
  getDeviceId,
  checkDeviceAlreadyVoted,
  recordDeviceVote,
  removeDeviceVote
} from '../utils/deviceFingerprint';

interface UseFirebaseSongsProps {
  currentUser: {
    uid: string;
    displayName: string;
    email?: string;
  } | null;
  effectiveEventId: string;
  eventsReady: boolean;
  useServerCache?: boolean;
}

interface CachedSongsPayload {
  songs: SongRequest[];
  trashedSongs: SongRequest[];
  lastSyncMs: number;
  cachedAt: number;
  fromServerCache?: boolean;
}

export const AUTO_SYNC_INTERVAL_MS = 10 * 60 * 1000; // 10 minutes organizer direct delta sync
export const SERVER_CACHE_AUTO_SYNC_INTERVAL_MS = 2 * 60 * 1000; // 2 minutes dancer server-RAM sync
const CACHE_RELOAD_SKIP_MS = 2 * 60 * 1000; // Skip direct Firestore read on rapid reloads within 2 minutes
const SERVER_CACHE_RELOAD_SKIP_MS = 30 * 1000; // Skip HTTP cache call on rapid reloads within 30s
const CACHE_RESUME_MAX_AGE_MS = 2 * 60 * 60 * 1000; // Resume via Delta Sync instead of full read up to 2 hours
const MANUAL_REFRESH_COOLDOWN_SEC = 10; // 10s cooldown on manual sync button
const INITIAL_SONGS_LIMIT = 250;
const DELTA_SONGS_LIMIT = 100;

interface ServerSongsResponse {
  eventId: string;
  songs: SongRequest[];
  deletedIds?: string[];
  lastSyncMs: number;
  lastSyncedAt: number;
  serverCached?: boolean;
}

// Deduplicate concurrent fetches across StrictMode double-mounts
const inFlightEventFetches = new Map<string, Promise<SongRequest[]>>();
const inFlightServerSongsFetches = new Map<string, Promise<ServerSongsResponse>>();

export function notifyServerCacheSync(eventId?: string, forceReload = false): void {
  if (typeof fetch === 'undefined') return;
  fetch('/api/cache/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...(eventId ? { eventId } : {}),
      ...(forceReload ? { forceReload: true } : {})
    })
  }).catch(() => {
    // Non-blocking best-effort cache ping
  });
}

export function notifyServerBootstrapInvalidate(): void {
  if (typeof fetch === 'undefined') return;
  fetch('/api/cache/invalidate-bootstrap', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}'
  }).catch(() => {
    // Non-blocking best-effort cache ping
  });
}

function mapDocToSongRequest(id: string, data: Record<string, any>): SongRequest {
  return {
    id,
    title: data.title || '',
    artist: data.artist || '',
    creatorId: data.creatorId || '',
    creatorName: data.creatorName || '',
    creatorEmail: data.creatorEmail || '',
    creatorDeviceId: data.creatorDeviceId || undefined,
    createdAt: data.createdAt,
    updatedAt: data.updatedAt,
    status: data.status || 'pending',
    votesCount: data.votesCount || 0,
    dancePart: data.dancePart || undefined,
    youtubeUrl: data.youtubeUrl || undefined,
    timestamp: data.timestamp || undefined,
    eventId: data.eventId || '',
    voterUids: data.voterUids || [],
    voterDevices: data.voterDevices || [],
    voters: data.voters || []
  };
}

// Round UP sub-millisecond Firestore nanoseconds so `updatedAt > Timestamp.fromMillis(cursor)`
// strictly skips already-seen documents instead of re-fetching them on every delta sync.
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

function getCacheKey(eventId: string): string {
  return `rpd_cached_songs_v2_${eventId}`;
}

function readCachedSongsPayload(eventId: string): CachedSongsPayload | null {
  try {
    const rawV2 = localStorage.getItem(getCacheKey(eventId));
    if (rawV2) {
      const parsed = JSON.parse(rawV2);
      if (parsed && Array.isArray(parsed.songs)) {
        return {
          songs: parsed.songs.filter((s: SongRequest) => s.status !== 'deleted'),
          trashedSongs: Array.isArray(parsed.trashedSongs)
            ? parsed.trashedSongs.filter((s: SongRequest) => s.status === 'deleted')
            : [],
          lastSyncMs: typeof parsed.lastSyncMs === 'number' ? parsed.lastSyncMs : 0,
          cachedAt: typeof parsed.cachedAt === 'number' ? parsed.cachedAt : 0,
          fromServerCache: Boolean(parsed.fromServerCache)
        };
      }
    }

    // Legacy fallback (display immediately while fetching initial sync)
    const rawLegacy = localStorage.getItem(`rpd_cached_songs_${eventId}`);
    if (rawLegacy) {
      const parsedLegacy = JSON.parse(rawLegacy);
      if (Array.isArray(parsedLegacy)) {
        return {
          songs: parsedLegacy.filter((s: SongRequest) => s.status !== 'deleted'),
          trashedSongs: [],
          lastSyncMs: 0,
          cachedAt: 0,
          fromServerCache: false
        };
      }
    }
  } catch {
    // Ignore malformed localStorage cache
  }
  return null;
}

function writeCachedSongsPayload(
  eventId: string,
  songs: SongRequest[],
  trashedSongs: SongRequest[],
  lastSyncMs: number,
  cachedAt: number,
  fromServerCache = false
): void {
  try {
    const payload: CachedSongsPayload = {
      songs: songs.filter((s) => s.status !== 'deleted'),
      trashedSongs: trashedSongs.filter((s) => s.status === 'deleted'),
      lastSyncMs,
      cachedAt,
      fromServerCache
    };
    localStorage.setItem(getCacheKey(eventId), JSON.stringify(payload));
  } catch {
    // Ignore quota exceeded in localStorage
  }
}

export function useFirebaseSongs({
  currentUser,
  effectiveEventId,
  eventsReady,
  useServerCache = true
}: UseFirebaseSongsProps) {
  const initialCache = effectiveEventId ? readCachedSongsPayload(effectiveEventId) : null;

  const [requests, setRequests] = useState<SongRequest[]>(() => initialCache?.songs || []);
  const [trashedSongs, setTrashedSongs] = useState<SongRequest[]>(() => initialCache?.trashedSongs || []);
  const [loading, setLoading] = useState<boolean>(() => !initialCache || initialCache.songs.length === 0);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(() =>
    initialCache?.cachedAt ? initialCache.cachedAt : null
  );
  const [refreshCooldown, setRefreshCooldown] = useState<number>(0);

  // Refs for latest state & sync cursors
  const requestsRef = useRef<SongRequest[]>(requests);
  requestsRef.current = requests;
  const trashedRef = useRef<SongRequest[]>(trashedSongs);
  trashedRef.current = trashedSongs;
  const lastSyncMsRef = useRef<number>(initialCache?.lastSyncMs || 0);
  const lastSyncedAtRef = useRef<number>(initialCache?.cachedAt || 0);
  const hasLoadedInitialRef = useRef<boolean>(
    Boolean(initialCache && initialCache.lastSyncMs > 0)
  );
  const activeEventRef = useRef<string>(effectiveEventId);
  activeEventRef.current = effectiveEventId;

  // Derived state checking BOTH slim voterUids and legacy voters array
  const votedSongIds = currentUser
    ? requests
        .filter(
          (r) =>
            (r.voterUids && r.voterUids.includes(currentUser.uid)) ||
            (r.voters && r.voters.some((v) => v.uid === currentUser.uid))
        )
        .map((r) => r.id)
    : [];

  // Cooldown countdown ticker for manual refresh button
  useEffect(() => {
    if (refreshCooldown <= 0) return;
    const timer = setInterval(() => {
      setRefreshCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [refreshCooldown]);

  const persistSnapshot = useCallback(
    (
      eventId: string,
      activeList: SongRequest[],
      deletedList: SongRequest[],
      syncMs: number,
      syncedAt: number,
      fromServerCache = useServerCache
    ) => {
      writeCachedSongsPayload(eventId, activeList, deletedList, syncMs, syncedAt, fromServerCache);
    },
    [useServerCache]
  );

  // Full initial load for an event (used ONLY when no valid local cache exists or cache expired)
  const fetchInitialSongsForEvent = useCallback(async (targetEventId: string) => {
    if (!isFirebaseConfigured || !db) {
      setError('Firebase is not configured or initialized.');
      setLoading(false);
      return;
    }

    const cached = readCachedSongsPayload(targetEventId);
    if (cached && (cached.songs.length > 0 || cached.trashedSongs.length > 0)) {
      setRequests(cached.songs);
      setTrashedSongs(cached.trashedSongs);
    }

    setLoading(!cached || cached.songs.length === 0);

    try {
      let promise = inFlightEventFetches.get(targetEventId);
      if (!promise) {
        const requestsCollection = collection(db, 'songRequests');
        const q = query(
          requestsCollection,
          where('eventId', '==', targetEventId),
          limit(INITIAL_SONGS_LIMIT)
        );
        promise = getDocs(q).then((snapshot) => {
          const list: SongRequest[] = [];
          snapshot.forEach((docSnap) => {
            list.push(mapDocToSongRequest(docSnap.id, docSnap.data()));
          });
          return list;
        });
        inFlightEventFetches.set(targetEventId, promise);
      }

      const allDocs = await promise;
      inFlightEventFetches.delete(targetEventId);

      // Ignore stale resolution if user switched events mid-flight
      if (activeEventRef.current !== targetEventId) return;

      let maxUpdated = 0;
      const activeList: SongRequest[] = [];
      const deletedList: SongRequest[] = [];

      allDocs.forEach((item) => {
        const ms = getDocCursorMillis(item.updatedAt);
        if (ms > maxUpdated) maxUpdated = ms;
        if (item.status === 'deleted') {
          deletedList.push(item);
        } else {
          activeList.push(item);
        }
      });

      const resolvedSyncMs = maxUpdated > 0 ? maxUpdated : Date.now();
      const now = Date.now();

      lastSyncMsRef.current = resolvedSyncMs;
      lastSyncedAtRef.current = now;
      hasLoadedInitialRef.current = true;

      setRequests(activeList);
      setTrashedSongs(deletedList);
      persistSnapshot(targetEventId, activeList, deletedList, resolvedSyncMs, now, false);
      setLastSyncedAt(now);
      setError(null);
      setLoading(false);
    } catch (err: any) {
      inFlightEventFetches.delete(targetEventId);
      if (activeEventRef.current !== targetEventId) return;
      logFirestoreError(err, OperationType.LIST, `songRequests?eventId=${targetEventId}`);
      setError(err?.message || String(err));
      setLoading(false);
    }
  }, [persistSnapshot]);

  // Delta Sync: fetches ONLY docs with updatedAt strictly > lastSyncMsRef (zero duplicate re-downloads!)
  const runDeltaSync = useCallback(async (targetEventId: string) => {
    if (!isFirebaseConfigured || !db || !hasLoadedInitialRef.current) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;

    try {
      const sinceTs = Timestamp.fromMillis(Math.max(0, lastSyncMsRef.current));
      const requestsCollection = collection(db, 'songRequests');
      const deltaQuery = query(
        requestsCollection,
        where('updatedAt', '>', sinceTs),
        limit(DELTA_SONGS_LIMIT)
      );

      const snapshot = await getDocs(deltaQuery);
      if (activeEventRef.current !== targetEventId) return;

      let maxUpdated = lastSyncMsRef.current;
      const changedForEvent: SongRequest[] = [];

      snapshot.forEach((docSnap) => {
        const mapped = mapDocToSongRequest(docSnap.id, docSnap.data());
        const ms = getDocCursorMillis(mapped.updatedAt);
        if (ms > maxUpdated) maxUpdated = ms;
        if ((mapped.eventId || 'event_1') === targetEventId) {
          changedForEvent.push(mapped);
        }
      });

      if (maxUpdated > lastSyncMsRef.current) {
        lastSyncMsRef.current = maxUpdated;
      }

      const now = Date.now();
      lastSyncedAtRef.current = now;

      let nextActive = requestsRef.current;
      let nextTrashed = trashedRef.current;

      if (changedForEvent.length > 0) {
        const activeMap = new Map<string, SongRequest>();
        nextActive.forEach((item) => activeMap.set(item.id, item));

        const trashMap = new Map<string, SongRequest>();
        nextTrashed.forEach((item) => trashMap.set(item.id, item));

        changedForEvent.forEach((updated) => {
          if (updated.status === 'deleted') {
            activeMap.delete(updated.id);
            trashMap.set(updated.id, updated);
          } else {
            activeMap.set(updated.id, updated);
            trashMap.delete(updated.id);
          }
        });

        nextActive = Array.from(activeMap.values());
        nextTrashed = Array.from(trashMap.values());
        setRequests(nextActive);
        setTrashedSongs(nextTrashed);
      }

      // Always update cachedAt & lastSyncMs so page refreshes know we synced recently
      persistSnapshot(targetEventId, nextActive, nextTrashed, lastSyncMsRef.current, now, false);
      setLastSyncedAt(now);
      setError(null);
      setLoading(false);
    } catch (err: any) {
      logFirestoreError(err, OperationType.LIST, `songRequests/delta?eventId=${targetEventId}`);
      setError(err?.message || String(err));
      setLoading(false);
    }
  }, [persistSnapshot]);

  // Server RAM Cache Fetch for Dancer View (0 Firestore reads per dancer!) with graceful direct fallback
  const fetchSongsFromServerCache = useCallback(async (targetEventId: string) => {
    try {
      let promise = inFlightServerSongsFetches.get(targetEventId);
      if (!promise) {
        promise = fetch(`/api/songs?eventId=${encodeURIComponent(targetEventId)}`, {
          cache: 'no-store'
        }).then(async (res) => {
          if (!res.ok) {
            throw new Error(`Server cache returned HTTP ${res.status}`);
          }
          return (await res.json()) as ServerSongsResponse;
        });
        inFlightServerSongsFetches.set(targetEventId, promise);
      }

      const payload = await promise;
      inFlightServerSongsFetches.delete(targetEventId);

      if (activeEventRef.current !== targetEventId) return;

      const activeList = Array.isArray(payload.songs)
        ? payload.songs.filter((s) => s.status !== 'deleted')
        : [];
      const now = Date.now();
      const resolvedSyncMs = typeof payload.lastSyncMs === 'number' && payload.lastSyncMs > 0
        ? payload.lastSyncMs
        : now;

      lastSyncMsRef.current = resolvedSyncMs;
      lastSyncedAtRef.current = now;
      hasLoadedInitialRef.current = true;

      setRequests(activeList);
      setTrashedSongs([]);
      persistSnapshot(targetEventId, activeList, [], resolvedSyncMs, now, true);
      setLastSyncedAt(now);
      setError(null);
      setLoading(false);
    } catch (err) {
      inFlightServerSongsFetches.delete(targetEventId);
      if (activeEventRef.current !== targetEventId) return;
      console.warn('[client] Server cache /api/songs unavailable, falling back to Firestore:', err);
      if (!hasLoadedInitialRef.current) {
        await fetchInitialSongsForEvent(targetEventId);
      } else {
        await runDeltaSync(targetEventId);
      }
    }
  }, [fetchInitialSongsForEvent, persistSnapshot, runDeltaSync]);

  // Manual refresh exposed to UI (rate-limited with 10s cooldown)
  const refreshSongs = useCallback(async () => {
    if (!eventsReady || !effectiveEventId || refreshCooldown > 0 || isRefreshing) return;
    setIsRefreshing(true);
    setRefreshCooldown(MANUAL_REFRESH_COOLDOWN_SEC);
    try {
      if (useServerCache) {
        await fetchSongsFromServerCache(effectiveEventId);
      } else if (!hasLoadedInitialRef.current) {
        await fetchInitialSongsForEvent(effectiveEventId);
      } else {
        await runDeltaSync(effectiveEventId);
      }
    } finally {
      setIsRefreshing(false);
    }
  }, [eventsReady, effectiveEventId, refreshCooldown, isRefreshing, useServerCache, fetchSongsFromServerCache, fetchInitialSongsForEvent, runDeltaSync]);

  // Primary Data Sync Effect — Dancer View reads Express Server RAM Cache (2m auto-sync);
  // Organizer View reads Firestore directly with full creatorEmail + trash via 10m Delta Sync.
  useEffect(() => {
    if (!eventsReady || !effectiveEventId) return;

    if (!isFirebaseConfigured || !db) {
      setError('Firebase is not configured or initialized.');
      setLoading(false);
      return;
    }

    const cached = readCachedSongsPayload(effectiveEventId);
    const cacheAgeMs = cached?.cachedAt ? Date.now() - cached.cachedAt : Infinity;

    if (useServerCache) {
      if (cached && cached.songs.length > 0) {
        setRequests(cached.songs);
        setTrashedSongs([]);
        setLastSyncedAt(cached.cachedAt || null);
        lastSyncedAtRef.current = cached.cachedAt || 0;
        lastSyncMsRef.current = cached.lastSyncMs || 0;
        hasLoadedInitialRef.current = cached.lastSyncMs > 0;
        setLoading(false);
      } else {
        setLoading(true);
      }

      // On rapid page reloads (< 30s), reuse local cache; otherwise pull fresh RAM snapshot from /api/songs
      if (!(cached && cached.songs.length > 0 && cacheAgeMs < SERVER_CACHE_RELOAD_SKIP_MS)) {
        fetchSongsFromServerCache(effectiveEventId);
      }

      const intervalId = setInterval(() => {
        if (document.visibilityState === 'visible') {
          const elapsed = lastSyncedAtRef.current
            ? Date.now() - lastSyncedAtRef.current
            : SERVER_CACHE_AUTO_SYNC_INTERVAL_MS;
          if (elapsed >= SERVER_CACHE_AUTO_SYNC_INTERVAL_MS - 5000) {
            fetchSongsFromServerCache(effectiveEventId);
          }
        }
      }, SERVER_CACHE_AUTO_SYNC_INTERVAL_MS);

      const handleVisibilityChange = () => {
        if (document.visibilityState === 'visible') {
          const elapsed = lastSyncedAtRef.current
            ? Date.now() - lastSyncedAtRef.current
            : SERVER_CACHE_AUTO_SYNC_INTERVAL_MS;
          if (elapsed >= SERVER_CACHE_AUTO_SYNC_INTERVAL_MS) {
            fetchSongsFromServerCache(effectiveEventId);
          }
        }
      };

      document.addEventListener('visibilitychange', handleVisibilityChange);
      return () => {
        clearInterval(intervalId);
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      };
    }

    // Organizer Direct Mode: requires full non-stripped records (creatorEmail + trashedSongs)
    const canResumeOrganizerCache =
      Boolean(cached) &&
      !cached?.fromServerCache &&
      (cached?.lastSyncMs || 0) > 0 &&
      cacheAgeMs < CACHE_RESUME_MAX_AGE_MS;

    if (canResumeOrganizerCache && cached) {
      hasLoadedInitialRef.current = true;
      lastSyncMsRef.current = cached.lastSyncMs;
      lastSyncedAtRef.current = cached.cachedAt;
      setRequests(cached.songs);
      setTrashedSongs(cached.trashedSongs);
      setLastSyncedAt(cached.cachedAt);
      setError(null);
      setLoading(false);

      if (cacheAgeMs >= CACHE_RELOAD_SKIP_MS) {
        runDeltaSync(effectiveEventId);
      }
    } else {
      hasLoadedInitialRef.current = false;
      lastSyncMsRef.current = 0;
      fetchInitialSongsForEvent(effectiveEventId);
    }

    // Organizer background Delta Sync every 10 minutes while tab is visible
    const intervalId = setInterval(() => {
      if (document.visibilityState === 'visible' && hasLoadedInitialRef.current) {
        const elapsed = lastSyncedAtRef.current ? Date.now() - lastSyncedAtRef.current : AUTO_SYNC_INTERVAL_MS;
        if (elapsed >= AUTO_SYNC_INTERVAL_MS - 5000) {
          runDeltaSync(effectiveEventId);
        }
      }
    }, AUTO_SYNC_INTERVAL_MS);

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && hasLoadedInitialRef.current) {
        const elapsed = lastSyncedAtRef.current ? Date.now() - lastSyncedAtRef.current : AUTO_SYNC_INTERVAL_MS;
        if (elapsed >= AUTO_SYNC_INTERVAL_MS) {
          runDeltaSync(effectiveEventId);
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [eventsReady, effectiveEventId, useServerCache, fetchSongsFromServerCache, fetchInitialSongsForEvent, runDeltaSync]);

  // On-demand subcollection voter loader for Organizer inspection modal / By-Voter manual load
  const fetchSongVoters = useCallback(async (songId: string): Promise<VoterInfo[]> => {
    if (!db || !isFirebaseConfigured) return [];
    const votesRef = collection(db, 'songRequests', songId, 'votes');
    const snap = await getDocs(query(votesRef, limit(250)));
    const voters: VoterInfo[] = [];
    snap.forEach((d) => {
      const data = d.data();
      voters.push({
        uid: data.voterId || d.id,
        displayName: data.voterName || 'Anonymous Dancer',
        deviceId: data.deviceId || undefined
      });
    });
    return voters;
  }, []);

  // Local state mutation helpers for Organizer actions (replaces onSnapshot updates)
  const applyLocalStatusUpdate = useCallback(
    (requestId: string, newStatus: SongRequest['status']) => {
      const nowSec = Math.floor(Date.now() / 1000);
      let nextActive = requestsRef.current;
      let nextTrashed = trashedRef.current;

      if (newStatus === 'deleted') {
        const target = nextActive.find((r) => r.id === requestId);
        if (target) {
          nextActive = nextActive.filter((r) => r.id !== requestId);
          const updatedItem: SongRequest = {
            ...target,
            status: 'deleted',
            updatedAt: { seconds: nowSec }
          };
          nextTrashed = [updatedItem, ...nextTrashed.filter((t) => t.id !== requestId)];
        }
      } else {
        const fromTrash = nextTrashed.find((t) => t.id === requestId);
        if (fromTrash) {
          nextTrashed = nextTrashed.filter((t) => t.id !== requestId);
          const restored: SongRequest = {
            ...fromTrash,
            status: newStatus,
            updatedAt: { seconds: nowSec }
          };
          nextActive = [restored, ...nextActive.filter((r) => r.id !== requestId)];
        } else {
          nextActive = nextActive.map((r) =>
            r.id === requestId ? { ...r, status: newStatus, updatedAt: { seconds: nowSec } } : r
          );
        }
      }

      setRequests(nextActive);
      setTrashedSongs(nextTrashed);
      persistSnapshot(
        effectiveEventId,
        nextActive,
        nextTrashed,
        lastSyncMsRef.current,
        lastSyncedAtRef.current || Date.now()
      );
    },
    [effectiveEventId, persistSnapshot]
  );

  const applyLocalBulkSoftDelete = useCallback(
    (ids: string[]) => {
      if (ids.length === 0) return;
      const idSet = new Set(ids);
      const nowSec = Math.floor(Date.now() / 1000);
      const movedToTrash = requestsRef.current
        .filter((r) => idSet.has(r.id))
        .map((r) => ({ ...r, status: 'deleted' as const, updatedAt: { seconds: nowSec } }));
      const nextActive = requestsRef.current.filter((r) => !idSet.has(r.id));
      const nextTrashed = [
        ...movedToTrash,
        ...trashedRef.current.filter((t) => !idSet.has(t.id))
      ];

      setRequests(nextActive);
      setTrashedSongs(nextTrashed);
      persistSnapshot(
        effectiveEventId,
        nextActive,
        nextTrashed,
        lastSyncMsRef.current,
        lastSyncedAtRef.current || Date.now()
      );
    },
    [effectiveEventId, persistSnapshot]
  );

  const applyLocalPurgeTrash = useCallback(
    (purgedIds?: string[]) => {
      const nextTrashed = purgedIds
        ? trashedRef.current.filter((t) => !purgedIds.includes(t.id))
        : [];
      setTrashedSongs(nextTrashed);
      persistSnapshot(
        effectiveEventId,
        requestsRef.current,
        nextTrashed,
        lastSyncMsRef.current,
        lastSyncedAtRef.current || Date.now()
      );
    },
    [effectiveEventId, persistSnapshot]
  );

  const applyLocalReplaceSongs = useCallback(
    (nextActive: SongRequest[]) => {
      setRequests(nextActive);
      persistSnapshot(
        effectiveEventId,
        nextActive,
        trashedRef.current,
        lastSyncMsRef.current,
        lastSyncedAtRef.current || Date.now()
      );
    },
    [effectiveEventId, persistSnapshot]
  );

  // Duplicate check based on currently loaded active requests
  const checkDuplicateSong = useCallback(
    (title: string, artist: string) => {
      const cleanTitle = title.trim().toLowerCase();
      const cleanArtist = artist.trim().toLowerCase();

      return requests.find(
        (r) =>
          r.eventId === effectiveEventId &&
          r.title.toLowerCase() === cleanTitle &&
          r.artist.toLowerCase() === cleanArtist &&
          r.status !== 'rejected' &&
          r.status !== 'deleted'
      );
    },
    [requests, effectiveEventId]
  );

  // Voting with Device Fingerprint Anti-Cheat + Slim Voter Arrays + Optimistic State Update
  const upvoteSong = useCallback(
    async (requestId: string) => {
      if (!currentUser) throw new Error('Please login to vote.');
      if (!db) throw new Error('Database connection is not available.');

      const targetSong = requests.find((r) => r.id === requestId);
      if (!targetSong) throw new Error('Track not found in current event backlog.');

      const antiCheatCheck = checkDeviceAlreadyVoted(
        requestId,
        currentUser.uid,
        targetSong.voters,
        targetSong.voterUids,
        targetSong.voterDevices
      );
      if (antiCheatCheck.isBlocked) {
        throw new Error(`MULTI_ACCOUNT_BLOCKED: ${antiCheatCheck.reason}`);
      }

      const deviceId = getDeviceId();
      const batch = writeBatch(db);
      const songRef = doc(db, 'songRequests', requestId);
      const voteRef = doc(db, 'songRequests', requestId, 'votes', currentUser.uid);

      batch.set(voteRef, {
        voterId: currentUser.uid,
        voterName: currentUser.displayName,
        deviceId,
        createdAt: serverTimestamp()
      });

      batch.update(songRef, {
        votesCount: increment(1),
        updatedAt: serverTimestamp(),
        voterUids: arrayUnion(currentUser.uid),
        voterDevices: arrayUnion(deviceId)
      });

      try {
        await batch.commit();
        recordDeviceVote(requestId, currentUser.uid, currentUser.displayName);
        notifyServerCacheSync(effectiveEventId);

        setRequests((prev) => {
          const next = prev.map((r) => {
            if (r.id !== requestId) return r;
            const currentUids = r.voterUids || [];
            const currentDevices = r.voterDevices || [];
            return {
              ...r,
              votesCount: (r.votesCount || 0) + 1,
              updatedAt: { seconds: Math.floor(Date.now() / 1000) },
              voterUids: currentUids.includes(currentUser.uid) ? currentUids : [...currentUids, currentUser.uid],
              voterDevices: currentDevices.includes(deviceId) ? currentDevices : [...currentDevices, deviceId]
            };
          });
          persistSnapshot(
            effectiveEventId,
            next,
            trashedRef.current,
            lastSyncMsRef.current,
            lastSyncedAtRef.current || Date.now()
          );
          return next;
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `songRequests/${requestId}/vote`);
      }
    },
    [currentUser, requests, effectiveEventId, persistSnapshot]
  );

  // Retract voting + Optimistic State Update
  const unvoteSong = useCallback(
    async (requestId: string) => {
      if (!currentUser) throw new Error('Please login to retract your vote.');
      if (!db) throw new Error('Database connection is not available.');

      const targetSong = requests.find((r) => r.id === requestId);
      const existingVoter = targetSong?.voters?.find((v) => v.uid === currentUser.uid);
      const currentDeviceId = getDeviceId();
      const deviceIdsToRemove = Array.from(
        new Set([currentDeviceId, existingVoter?.deviceId].filter((d): d is string => Boolean(d)))
      );

      const batch = writeBatch(db);
      const songRef = doc(db, 'songRequests', requestId);
      const voteRef = doc(db, 'songRequests', requestId, 'votes', currentUser.uid);

      batch.delete(voteRef);

      const updatePayload: Record<string, any> = {
        votesCount: increment(-1),
        updatedAt: serverTimestamp(),
        voterUids: arrayRemove(currentUser.uid)
      };

      if (deviceIdsToRemove.length > 0) {
        updatePayload.voterDevices = arrayRemove(...deviceIdsToRemove);
      }

      if (existingVoter) {
        updatePayload.voters = arrayRemove(existingVoter);
      }

      batch.update(songRef, updatePayload);

      try {
        await batch.commit();
        removeDeviceVote(requestId, currentUser.uid);
        notifyServerCacheSync(effectiveEventId);

        setRequests((prev) => {
          const next = prev.map((r) => {
            if (r.id !== requestId) return r;
            return {
              ...r,
              votesCount: Math.max(0, (r.votesCount || 1) - 1),
              updatedAt: { seconds: Math.floor(Date.now() / 1000) },
              voterUids: (r.voterUids || []).filter((uid) => uid !== currentUser.uid),
              voterDevices: (r.voterDevices || []).filter((d) => !deviceIdsToRemove.includes(d)),
              voters: (r.voters || []).filter((v) => v.uid !== currentUser.uid)
            };
          });
          persistSnapshot(
            effectiveEventId,
            next,
            trashedRef.current,
            lastSyncMsRef.current,
            lastSyncedAtRef.current || Date.now()
          );
          return next;
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `songRequests/${requestId}/unvote`);
      }
    },
    [currentUser, requests, effectiveEventId, persistSnapshot]
  );

  // Request Submission + Slim Voter Arrays + Optimistic State Update
  const submitSongRequest = useCallback(
    async (
      title: string,
      artist: string,
      dancePart?: 'Hook 1' | 'Hook 2' | 'Breakdance' | 'none',
      youtubeUrl?: string,
      timestamp?: string
    ): Promise<{ status: 'created' | 'autovoted' }> => {
      if (!currentUser) {
        throw new Error('Please authenticate first to request tracks!');
      }
      if (!db) {
        throw new Error('Database connection is not available.');
      }

      const trimmedTitle = title.trim();
      const trimmedArtist = artist.trim();
      const trimmedYoutube = youtubeUrl?.trim() || '';
      const trimmedTimestamp = timestamp?.trim() || '';

      if (!trimmedTitle || !trimmedArtist) {
        throw new Error('Both Song Title and Artist name are required!');
      }

      const duplicate = checkDuplicateSong(trimmedTitle, trimmedArtist);
      if (duplicate) {
        const antiCheatCheck = checkDeviceAlreadyVoted(
          duplicate.id,
          currentUser.uid,
          duplicate.voters,
          duplicate.voterUids,
          duplicate.voterDevices
        );
        if (antiCheatCheck.isBlocked) {
          throw new Error(`MULTI_ACCOUNT_BLOCKED: ${antiCheatCheck.reason}`);
        }
        await upvoteSong(duplicate.id);
        return { status: 'autovoted' };
      }

      const deviceId = getDeviceId();
      const requestId = `req_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
      const batch = writeBatch(db);
      const songRef = doc(db, 'songRequests', requestId);
      const voteRef = doc(db, 'songRequests', requestId, 'votes', currentUser.uid);

      const freshRequest: Record<string, any> = {
        id: requestId,
        title: trimmedTitle,
        artist: trimmedArtist,
        creatorId: currentUser.uid,
        creatorName: currentUser.displayName,
        creatorEmail: currentUser.email || '',
        creatorDeviceId: deviceId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        status: 'pending',
        votesCount: 1,
        eventId: effectiveEventId,
        voterUids: [currentUser.uid],
        voterDevices: [deviceId]
      };

      if (dancePart && dancePart !== 'none') {
        freshRequest.dancePart = dancePart;
      }
      if (trimmedYoutube) {
        freshRequest.youtubeUrl = trimmedYoutube;
      }
      if (trimmedTimestamp) {
        freshRequest.timestamp = trimmedTimestamp;
      }

      batch.set(songRef, freshRequest);
      batch.set(voteRef, {
        voterId: currentUser.uid,
        voterName: currentUser.displayName,
        deviceId,
        createdAt: serverTimestamp()
      });

      try {
        await batch.commit();
        recordDeviceVote(requestId, currentUser.uid, currentUser.displayName);
        notifyServerCacheSync(effectiveEventId);

        const localSong: SongRequest = {
          id: requestId,
          title: trimmedTitle,
          artist: trimmedArtist,
          creatorId: currentUser.uid,
          creatorName: currentUser.displayName,
          creatorEmail: currentUser.email || '',
          creatorDeviceId: deviceId,
          createdAt: { seconds: Math.floor(Date.now() / 1000) },
          updatedAt: { seconds: Math.floor(Date.now() / 1000) },
          status: 'pending',
          votesCount: 1,
          eventId: effectiveEventId,
          voterUids: [currentUser.uid],
          voterDevices: [deviceId],
          ...(dancePart && dancePart !== 'none' ? { dancePart } : {}),
          ...(trimmedYoutube ? { youtubeUrl: trimmedYoutube } : {}),
          ...(trimmedTimestamp ? { timestamp: trimmedTimestamp } : {})
        };

        setRequests((prev) => {
          const exists = prev.some((r) => r.id === requestId);
          const next = exists ? prev : [localSong, ...prev];
          persistSnapshot(
            effectiveEventId,
            next,
            trashedRef.current,
            lastSyncMsRef.current,
            lastSyncedAtRef.current || Date.now()
          );
          return next;
        });

        return { status: 'created' };
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `songRequests/${requestId}`);
      }
    },
    [currentUser, effectiveEventId, checkDuplicateSong, upvoteSong, persistSnapshot]
  );

  return {
    requests,
    trashedSongs,
    loading,
    isRefreshing,
    error,
    votedSongIds,
    lastSyncedAt,
    refreshCooldown,
    refreshSongs,
    fetchSongVoters,
    applyLocalStatusUpdate,
    applyLocalBulkSoftDelete,
    applyLocalPurgeTrash,
    applyLocalReplaceSongs,
    upvoteSong,
    unvoteSong,
    submitSongRequest,
    checkDuplicateSong
  };
}
