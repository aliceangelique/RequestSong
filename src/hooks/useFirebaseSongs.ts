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
  onSnapshot,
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
  isRealtimeMode: boolean;
}

const DANCER_DELTA_INTERVAL_MS = 45000; // 45s delayed background delta sync
const MANUAL_REFRESH_COOLDOWN_SEC = 10; // 10s cooldown on manual sync button
const INITIAL_SONGS_LIMIT = 250;
const ORGANIZER_SONGS_LIMIT = 300;
const DELTA_SONGS_LIMIT = 100;

// Deduplicate concurrent initial fetches across StrictMode double-mounts
const inFlightEventFetches = new Map<string, Promise<SongRequest[]>>();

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

function getDocMillis(ts: any): number {
  if (!ts) return 0;
  if (typeof ts?.toMillis === 'function') return ts.toMillis();
  if (typeof ts?.seconds === 'number') return ts.seconds * 1000;
  if (typeof ts === 'number') return ts;
  return 0;
}

function readCachedSongs(eventId: string): SongRequest[] {
  try {
    const raw = localStorage.getItem(`rpd_cached_songs_${eventId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((s) => s.status !== 'deleted') : [];
  } catch {
    return [];
  }
}

function writeCachedSongs(eventId: string, list: SongRequest[]): void {
  try {
    localStorage.setItem(
      `rpd_cached_songs_${eventId}`,
      JSON.stringify(list.filter((s) => s.status !== 'deleted'))
    );
  } catch {
    // Ignore quota exceeded in localStorage
  }
}

export function useFirebaseSongs({
  currentUser,
  effectiveEventId,
  eventsReady,
  isRealtimeMode
}: UseFirebaseSongsProps) {
  const [requests, setRequests] = useState<SongRequest[]>(() =>
    effectiveEventId ? readCachedSongs(effectiveEventId) : []
  );
  const [trashedSongs, setTrashedSongs] = useState<SongRequest[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [refreshCooldown, setRefreshCooldown] = useState<number>(0);

  // Track max server updatedAt seen for current event to enable 0-waste delta queries
  const lastSyncMsRef = useRef<number>(0);
  const lastSyncedAtRef = useRef<number>(0);
  const hasLoadedInitialRef = useRef<boolean>(false);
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

  // Helper: full load for an event (used once on mount / event switch for Dancer View)
  const fetchInitialSongsForEvent = useCallback(async (targetEventId: string) => {
    if (!isFirebaseConfigured || !db) {
      setError('Firebase is not configured or initialized.');
      setLoading(false);
      return;
    }

    const cached = readCachedSongs(targetEventId);
    if (cached.length > 0) {
      setRequests(cached);
    }

    setLoading(cached.length === 0);

    try {
      let promise = inFlightEventFetches.get(targetEventId);
      if (!promise) {
        const requestsRef = collection(db, 'songRequests');
        const q = query(
          requestsRef,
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
        const ms = getDocMillis(item.updatedAt);
        if (ms > maxUpdated) maxUpdated = ms;
        if (item.status === 'deleted') {
          deletedList.push(item);
        } else {
          activeList.push(item);
        }
      });

      lastSyncMsRef.current = maxUpdated > 0 ? maxUpdated : Date.now() - 2000;
      hasLoadedInitialRef.current = true;

      const now = Date.now();
      lastSyncedAtRef.current = now;
      setRequests(activeList);
      setTrashedSongs(deletedList);
      writeCachedSongs(targetEventId, activeList);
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
  }, []);

  // Helper: Delta Sync (fetches only docs updated since lastSyncMsRef, including soft-deleted tombstones)
  const runDeltaSync = useCallback(async (targetEventId: string) => {
    if (!isFirebaseConfigured || !db || !hasLoadedInitialRef.current) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;

    try {
      const sinceTs = Timestamp.fromMillis(Math.max(0, lastSyncMsRef.current - 1500));
      const requestsRef = collection(db, 'songRequests');
      const deltaQuery = query(
        requestsRef,
        where('updatedAt', '>', sinceTs),
        limit(DELTA_SONGS_LIMIT)
      );

      const snapshot = await getDocs(deltaQuery);
      if (activeEventRef.current !== targetEventId) return;

      let maxUpdated = lastSyncMsRef.current;
      const changedForEvent: SongRequest[] = [];

      snapshot.forEach((docSnap) => {
        const mapped = mapDocToSongRequest(docSnap.id, docSnap.data());
        const ms = getDocMillis(mapped.updatedAt);
        if (ms > maxUpdated) maxUpdated = ms;
        if ((mapped.eventId || 'event_1') === targetEventId) {
          changedForEvent.push(mapped);
        }
      });

      if (maxUpdated > lastSyncMsRef.current) {
        lastSyncMsRef.current = maxUpdated;
      }

      if (changedForEvent.length > 0) {
        setRequests((prev) => {
          const map = new Map<string, SongRequest>();
          prev.forEach((item) => map.set(item.id, item));
          changedForEvent.forEach((updated) => {
            if (updated.status === 'deleted') {
              map.delete(updated.id);
            } else {
              map.set(updated.id, updated);
            }
          });
          const merged = Array.from(map.values());
          writeCachedSongs(targetEventId, merged);
          return merged;
        });

        setTrashedSongs((prev) => {
          const map = new Map<string, SongRequest>();
          prev.forEach((item) => map.set(item.id, item));
          changedForEvent.forEach((updated) => {
            if (updated.status === 'deleted') {
              map.set(updated.id, updated);
            } else {
              map.delete(updated.id);
            }
          });
          return Array.from(map.values());
        });
      }

      const now = Date.now();
      lastSyncedAtRef.current = now;
      setLastSyncedAt(now);
      setError(null);
    } catch (err: any) {
      logFirestoreError(err, OperationType.LIST, `songRequests/delta?eventId=${targetEventId}`);
      setError(err?.message || String(err));
    }
  }, []);

  // Manual refresh exposed to UI (rate-limited with 10s cooldown)
  const refreshSongs = useCallback(async () => {
    if (!eventsReady || isRealtimeMode || refreshCooldown > 0 || isRefreshing) return;
    setIsRefreshing(true);
    setRefreshCooldown(MANUAL_REFRESH_COOLDOWN_SEC);
    try {
      if (!hasLoadedInitialRef.current) {
        await fetchInitialSongsForEvent(effectiveEventId);
      } else {
        await runDeltaSync(effectiveEventId);
      }
    } finally {
      setIsRefreshing(false);
    }
  }, [eventsReady, isRealtimeMode, refreshCooldown, isRefreshing, effectiveEventId, fetchInitialSongsForEvent, runDeltaSync]);

  // 1. Primary Data Sync Effect — waits until eventsReady so we don't double-query on startup!
  useEffect(() => {
    if (!eventsReady || !effectiveEventId) return;

    if (!isFirebaseConfigured || !db) {
      setError('Firebase is not configured or initialized.');
      setLoading(false);
      return;
    }

    hasLoadedInitialRef.current = false;
    lastSyncMsRef.current = 0;

    // ORGANIZER MODE: Real-time onSnapshot (only 1-2 admin devices)
    if (isRealtimeMode) {
      setLoading(true);
      const requestsRef = collection(db, 'songRequests');
      const q = query(
        requestsRef,
        where('eventId', '==', effectiveEventId),
        limit(ORGANIZER_SONGS_LIMIT)
      );

      const unsubscribe = onSnapshot(
        q,
        (snapshot) => {
          const activeList: SongRequest[] = [];
          const deletedList: SongRequest[] = [];
          snapshot.forEach((docSnap) => {
            const mapped = mapDocToSongRequest(docSnap.id, docSnap.data());
            if (mapped.status === 'deleted') {
              deletedList.push(mapped);
            } else {
              activeList.push(mapped);
            }
          });

          const now = Date.now();
          lastSyncedAtRef.current = now;
          setRequests(activeList);
          setTrashedSongs(deletedList);
          writeCachedSongs(effectiveEventId, activeList);
          setLastSyncedAt(now);
          setError(null);
          setLoading(false);
        },
        (err) => {
          logFirestoreError(err, OperationType.LIST, `songRequests?eventId=${effectiveEventId}`);
          const cached = readCachedSongs(effectiveEventId);
          if (cached.length > 0) setRequests(cached);
          setError(err.message);
          setLoading(false);
        }
      );

      return () => unsubscribe();
    }

    // DANCER MODE: Load once + Delayed Delta Sync every 45s (only while tab is visible)
    fetchInitialSongsForEvent(effectiveEventId);

    const intervalId = setInterval(() => {
      if (document.visibilityState === 'visible') {
        runDeltaSync(effectiveEventId);
      }
    }, DANCER_DELTA_INTERVAL_MS);

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && hasLoadedInitialRef.current) {
        const elapsed = lastSyncedAtRef.current ? Date.now() - lastSyncedAtRef.current : DANCER_DELTA_INTERVAL_MS;
        if (elapsed >= DANCER_DELTA_INTERVAL_MS) {
          runDeltaSync(effectiveEventId);
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [eventsReady, effectiveEventId, isRealtimeMode, fetchInitialSongsForEvent, runDeltaSync]);

  // On-demand subcollection voter loader for Organizer inspection modal / By-Voter view
  const fetchSongVoters = useCallback(async (songId: string): Promise<VoterInfo[]> => {
    if (!db || !isFirebaseConfigured) return [];
    try {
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
    } catch (err) {
      logFirestoreError(err, OperationType.LIST, `songRequests/${songId}/votes`);
      return [];
    }
  }, []);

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

  // 2. Voting with Device Fingerprint Anti-Cheat + Slim Voter Arrays + Optimistic State Update
  const upvoteSong = useCallback(
    async (requestId: string) => {
      if (!currentUser) throw new Error('Please login to vote.');
      if (!db) throw new Error('Database connection is not available.');

      const targetSong = requests.find((r) => r.id === requestId);
      if (!targetSong) throw new Error('Track not found in current event backlog.');

      // Anti-Multi-Account Device Check (works across slim arrays, legacy maps, and local ledger)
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

      // Detailed voter metadata lives in /votes subcollection (not downloaded by Dancers!)
      batch.set(voteRef, {
        voterId: currentUser.uid,
        voterName: currentUser.displayName,
        deviceId,
        createdAt: serverTimestamp()
      });

      // Keep parent songRequests document ultra-slim (~46 bytes per vote instead of ~215 bytes!)
      batch.update(songRef, {
        votesCount: increment(1),
        updatedAt: serverTimestamp(),
        voterUids: arrayUnion(currentUser.uid),
        voterDevices: arrayUnion(deviceId)
      });

      try {
        await batch.commit();
        recordDeviceVote(requestId, currentUser.uid, currentUser.displayName);

        // Update local state immediately so Dancer View reflects vote with 0 extra reads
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
          writeCachedSongs(effectiveEventId, next);
          return next;
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `songRequests/${requestId}/vote`);
      }
    },
    [currentUser, requests, effectiveEventId]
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

      // Clean up legacy voters map entry if present
      if (existingVoter) {
        updatePayload.voters = arrayRemove(existingVoter);
      }

      batch.update(songRef, updatePayload);

      try {
        await batch.commit();
        removeDeviceVote(requestId, currentUser.uid);

        // Update local state immediately with 0 extra reads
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
          writeCachedSongs(effectiveEventId, next);
          return next;
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `songRequests/${requestId}/unvote`);
      }
    },
    [currentUser, requests, effectiveEventId]
  );

  // 3. Request Submission + Slim Voter Arrays + Optimistic State Update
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

      // Auto-upvote if it exists as duplicate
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
          writeCachedSongs(effectiveEventId, next);
          return next;
        });

        return { status: 'created' };
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `songRequests/${requestId}`);
      }
    },
    [currentUser, effectiveEventId, checkDuplicateSong, upvoteSong]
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
    upvoteSong,
    unvoteSong,
    submitSongRequest,
    checkDuplicateSong
  };
}
