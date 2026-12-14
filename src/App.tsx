import { useState, useEffect, useMemo, useRef, FormEvent, Fragment } from 'react';
import {
  collection,
  doc,
  setDoc,
  writeBatch,
  increment,
  serverTimestamp,
  deleteDoc,
  updateDoc,
  arrayUnion,
  arrayRemove,
  query,
  where,
  limit,
  getDoc,
  getDocs
} from 'firebase/firestore';
import { onAuthStateChanged, User } from 'firebase/auth';
import {
  Music,
  Search,
  Plus,
  ThumbsUp,
  Trash2,
  Check,
  LogOut,
  LogIn,
  Sparkles,
  AlertCircle,
  Heart,
  User as UserIcon,
  Crown,
  PartyPopper,
  Link,
  Clock,
  CheckCircle,
  XCircle,
  X,
  TrendingUp,
  ExternalLink,
  Calendar,
  MapPin,
  Instagram,
  Lock,
  Unlock,
  WifiOff,
  Wifi,
  ChevronDown,
  ChevronUp,
  Edit,
  Download,
  ShieldAlert,
  ShieldCheck,
  RefreshCw
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import {
  db,
  auth,
  isFirebaseConfigured,
  signInWithGoogle,
  signInWithGoogleRedirect,
  getGoogleRedirectResult,
  handleSignOut,
  handleFirestoreError,
  logFirestoreError,
  OperationType
} from './firebase';
import { SongRequest, DanceEvent, VoterInfo } from './types';
import {
  useFirebaseSongs,
  notifyServerCacheSync,
  notifyServerBootstrapInvalidate
} from './hooks/useFirebaseSongs';
import { isSongVotedByOtherAccountOnDevice } from './utils/deviceFingerprint';

// Pre-seeded starter events to support historical and new play spaces
const INITIAL_OFFLINE_EVENTS: DanceEvent[] = [
  {
    id: 'event_1',
    name: 'Bangkok Random Play Dance Pride Fest 2026',
    place: 'Siam Square Block I Walking Street, Bangkok',
    time: 'May 30, 2026, 4:00 PM',
    createdAt: { seconds: Math.floor(Date.now() / 1000) - 50000 },
    instagramUrl: 'https://www.instagram.com/p/DYSCCDMChxv/'
  }
];

// Pre-seeded starter requests linked to event_1
const INITIAL_OFFLINE_SONGS: SongRequest[] = [
  {
    id: 'req_1_supershy',
    title: 'Super Shy',
    artist: 'NewJeans',
    creatorId: 'user_lisa',
    creatorName: 'Lisa Park',
    creatorEmail: 'lisa.dance@gmail.com',
    createdAt: { seconds: Math.floor(Date.now() / 1000) - 10000 },
    updatedAt: { seconds: Math.floor(Date.now() / 1000) - 10000 },
    status: 'approved',
    votesCount: 32,
    dancePart: 'Hook 1',
    youtubeUrl: 'https://www.youtube.com/watch?v=ArmDp-zijyM',
    timestamp: '0:22',
    eventId: 'event_1'
  },
  {
    id: 'req_2_dynamite',
    title: 'Dynamite',
    artist: 'BTS',
    creatorId: 'user_minho',
    creatorName: 'Minho Kim',
    creatorEmail: 'minho.kpop@gmail.com',
    createdAt: { seconds: Math.floor(Date.now() / 1000) - 8000 },
    updatedAt: { seconds: Math.floor(Date.now() / 1000) - 8000 },
    status: 'approved',
    votesCount: 28,
    dancePart: 'Hook 2',
    youtubeUrl: 'https://www.youtube.com/watch?v=gdZLi9oWNZg',
    timestamp: '1:05',
    eventId: 'event_1'
  },
  {
    id: 'req_3_lovedive',
    title: 'Love Dive',
    artist: 'IVE',
    creatorId: 'user_kai',
    creatorName: 'Kai Tanaka',
    creatorEmail: 'kai@kpopdev.com',
    createdAt: { seconds: Math.floor(Date.now() / 1000) - 5000 },
    updatedAt: { seconds: Math.floor(Date.now() / 1000) - 5000 },
    status: 'pending',
    votesCount: 19,
    dancePart: 'Breakdance',
    eventId: 'event_1'
  },
  {
    id: 'req_4_magnetic',
    title: 'Magnetic',
    artist: 'ILLIT',
    creatorId: 'user_alex',
    creatorName: 'Alex Thorne',
    creatorEmail: 'alex.pride@lgbtq.org',
    createdAt: { seconds: Math.floor(Date.now() / 1000) - 2000 },
    updatedAt: { seconds: Math.floor(Date.now() / 1000) - 2000 },
    status: 'pending',
    votesCount: 14,
    dancePart: 'Hook 1',
    eventId: 'event_1'
  }
];

const getInstagramShortcode = (url?: string) => {
  if (!url) return null;
  try {
    const cleanUrl = url.trim();
    const match = cleanUrl.match(/\/p\/([a-zA-Z0-9_-]+)/);
    if (match && match[1]) {
      return match[1];
    }
  } catch (err) {
    console.error("Error parsing Instagram URL", err);
  }
  return null;
};

const formatEventTime = (timeStr: string): string => {
  if (!timeStr) return '';
  if (timeStr.includes('|')) {
    const parts = timeStr.split('|');
    if (parts.length >= 2) {
      const dateStr = parts[0]; // "2026-05-30"
      const startTimeStr = parts[1]; // "16:00"
      const endTimeStr = parts[2]; // "18:30" (optional)
      
      try {
        const dateObj = new Date(dateStr + 'T00:00:00');
        const formattedDate = dateObj.toLocaleDateString('en-US', {
          month: 'short',
          day: 'numeric',
          year: 'numeric'
        });
        
        const formatTime = (t: string) => {
          if (!t) return '';
          const [h, m] = t.split(':');
          if (!h || !m) return t;
          const hr = parseInt(h, 10);
          const ampm = hr >= 12 ? 'PM' : 'AM';
          const displayHr = hr % 12 || 12;
          return `${displayHr}:${m} ${ampm}`;
        };
        
        const startFormatted = formatTime(startTimeStr);
        const endFormatted = endTimeStr ? ` - ${formatTime(endTimeStr)}` : '';
        
        return `${formattedDate}, ${startFormatted}${endFormatted}`;
      } catch (err) {
        // Fallback
      }
    }
  }

  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(timeStr)) {
    try {
      const date = new Date(timeStr);
      if (!isNaN(date.getTime())) {
        return date.toLocaleDateString('en-US', {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
          hour: 'numeric',
          minute: '2-digit',
          hour12: true
        });
      }
    } catch (e) {
      // Fallback
    }
  }
  return timeStr;
};

// Helper to determine if an event has already ended (is in the past)
const isEventPast = (ev: DanceEvent) => {
  if (!ev) return false;
  const timeStr = ev.time;
  if (!timeStr) return false;
  try {
    if (timeStr.includes('|')) {
      const parts = timeStr.split('|');
      const datePart = parts[0]; // YYYY-MM-DD
      const timePart = parts[2] || parts[1]; // End time or Start time
      if (datePart && timePart) {
        const dt = new Date(`${datePart}T${timePart}:00`);
        if (!isNaN(dt.getTime())) {
          return dt.getTime() < Date.now();
        }
      }
    }
    const parsed = new Date(timeStr);
    if (!isNaN(parsed.getTime())) {
      return parsed.getTime() < Date.now();
    }
  } catch (e) {
    console.error("isEventPast parsing error", e);
  }
  return false;
};

// Deduplicate initial settings/events fetch across React StrictMode double-mounts
let inFlightBootstrapPromise: Promise<[PromiseSettledResult<any>, PromiseSettledResult<any>]> | null = null;
let inFlightServerBootstrapPromise: Promise<{
  activeEventId?: string;
  isRequestPhaseLocked?: boolean;
  events?: DanceEvent[];
} | null> | null = null;

export default function App() {
  // Authentication states
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [offlineUser, setOfflineUser] = useState<{
    uid: string;
    displayName: string;
    email: string;
    photoURL?: string;
  } | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [showRoleSelector, setShowRoleSelector] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [isLoginAttempting, setIsLoginAttempting] = useState(false);
  const [viewingVotersSong, setViewingVotersSong] = useState<SongRequest | null>(null);
  const [songVotersCache, setSongVotersCache] = useState<Record<string, VoterInfo[]>>({});
  const [loadingModalVoters, setLoadingModalVoters] = useState(false);
  const [loadingVoterTab, setLoadingVoterTab] = useState(false);
  const fetchedModalVoteCountRef = useRef<Record<string, number>>({});
  const fetchedTabVoteCountRef = useRef<Record<string, number>>({});
  const [showTrashPanel, setShowTrashPanel] = useState(false);
  const [isPurgingTrash, setIsPurgingTrash] = useState(false);
  const [antiCheatAlert, setAntiCheatAlert] = useState<{ isOpen: boolean; message: string; title?: string } | null>(null);

  // Event State details
  const [events, setEvents] = useState<DanceEvent[]>([]);
  const [selectedEventId, setSelectedEventId] = useState<string>('event_1');
  const [activeEventId, setActiveEventId] = useState<string>('event_1');
  const [dancerSelectedEventId, setDancerSelectedEventId] = useState<string>('');
  const [eventsReady, setEventsReady] = useState<boolean>(false);
  const [dbStatusError, setDbStatusError] = useState<string | null>(null);
  const [isRequestPhaseLocked, setIsRequestPhaseLocked] = useState<boolean>(false);
  
  // Event inputs
  const [newEventName, setNewEventName] = useState('');
  const [newEventPlace, setNewEventPlace] = useState('');
  const [newEventTime, setNewEventTime] = useState('');
  const [newEventDate, setNewEventDate] = useState('');
  const [newEventStartTime, setNewEventStartTime] = useState('');
  const [newEventEndTime, setNewEventEndTime] = useState('');
  const [newEventInstagramUrl, setNewEventInstagramUrl] = useState('');
  const [eventSuccess, setEventSuccess] = useState(false);

  // Event Edit State
  const [editingEventId, setEditingEventId] = useState<string | null>(null);
  const [editEventName, setEditEventName] = useState('');
  const [editEventPlace, setEditEventPlace] = useState('');
  const [editEventDate, setEditEventDate] = useState('');
  const [editEventStartTime, setEditEventStartTime] = useState('');
  const [editEventEndTime, setEditEventEndTime] = useState('');
  const [editEventInstagramUrl, setEditEventInstagramUrl] = useState('');
  const [editEventSuccess, setEditEventSuccess] = useState(false);

  // Active View Mode ('user' for Dance Fans, 'organizer' for DJ Organizer / Admin)
  const [userRole, setUserRole] = useState<'user' | 'organizer'>('user');

  // Memoized lists of upcoming events sorted by closeness to now
  const upcomingEventsSorted = useMemo(() => {
    const getEventTimeMs = (ev: DanceEvent) => {
      const timeStr = ev.time;
      if (timeStr && timeStr.includes('|')) {
        const parts = timeStr.split('|');
        const datePart = parts[0];
        const timePart = parts[1];
        if (datePart && timePart) {
          const dt = new Date(`${datePart}T${timePart}:00`);
          if (!isNaN(dt.getTime())) return dt.getTime();
        }
      }
      const parsed = new Date(timeStr);
      if (!isNaN(parsed.getTime())) return parsed.getTime();
      return Infinity;
    };
    return [...events].filter(ev => !isEventPast(ev)).sort((a, b) => getEventTimeMs(a) - getEventTimeMs(b));
  }, [events]);

  // Find closest upcoming event and initialize/sync dancerSelectedEventId automatically
  useEffect(() => {
    if (events && events.length > 0) {
      if (upcomingEventsSorted.length > 0) {
        const closest = upcomingEventsSorted[0];
        setDancerSelectedEventId((prev) => {
          if (events.some((e) => e.id === prev)) return prev;
          return closest.id;
        });
      } else {
        setDancerSelectedEventId((prev) => {
          if (events.some((e) => e.id === prev)) return prev;
          return activeEventId && events.some(e => e.id === activeEventId) ? activeEventId : events[0].id;
        });
      }
    }
  }, [events, upcomingEventsSorted, activeEventId]);

  // Find which event we should actually display/filter based on current viewer's role
  const effectiveEventId = useMemo(() => {
    if (userRole === 'user') {
      return dancerSelectedEventId || activeEventId;
    }
    return selectedEventId;
  }, [userRole, dancerSelectedEventId, activeEventId, selectedEventId]);

  // Input states for song request form
  const [newTitle, setNewTitle] = useState('');
  const [newArtist, setNewArtist] = useState('');
  const [dancePart, setDancePart] = useState<'Hook 1' | 'Hook 2' | 'Breakdance' | 'none'>('none');
  const [youtubeUrl, setYoutubeUrl] = useState('');
  const [timestamp, setTimestamp] = useState('');

  // Form states and alerts
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [successNotification, setSuccessNotification] = useState<'created' | 'autovoted' | null>(null);

  // Filter query state
  const [searchQuery, setSearchQuery] = useState('');

  // Mobile active tab for dancer view ('request' | 'playlist' | 'poster')
  const [mobileDancerTab, setMobileDancerTab] = useState<'request' | 'playlist' | 'poster'>('playlist');

  // Organizer view mode: 'ranked' (default), 'grouped' (grouped by requester), or 'voter' (grouped by voter)
  const [organizerViewMode, setOrganizerViewMode] = useState<'ranked' | 'grouped' | 'voter' | 'artist'>('ranked');

  // Track expanded accordion groups in the organizer view (key: group name/key, value: boolean)
  // By default, groups will be folded/collapsed, but can be toggled or batch expanded/collapsed.
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});

  const toggleGroup = (groupKey: string) => {
    setExpandedGroups((prev) => ({
      ...prev,
      [groupKey]: !prev[groupKey]
    }));
  };

  // Computed current user derived from live Firebase context, strictly requiring Google Authentication
  const currentUser = useMemo(() => {
    if (isFirebaseConfigured && firebaseUser && !firebaseUser.isAnonymous) {
      return {
        uid: firebaseUser.uid,
        displayName: firebaseUser.displayName || 'Authorized Dancer',
        email: firebaseUser.email || '',
        photoURL: firebaseUser.photoURL || undefined,
        isSimulated: false,
        isAnonymous: false
      };
    }
    return null;
  }, [firebaseUser]);

  // Organizer/Admin identity check
  const isAdmin = useMemo(() => {
    if (!currentUser?.email) return false;
    const organizerEmails = new Set([
      'digimon.angelique@gmail.com',
      'musicpemika2@gmail.com',
      'phatzasianline@gmail.com',
      'natthapon.kth@gmail.com',
      'amis.pony@gmail.com'
    ]);
    return organizerEmails.has(currentUser.email.toLowerCase());
  }, [currentUser]);

  // Hook for song requests & voting: Dancer View reads Express Server RAM Cache (0 reads/user);
  // Organizer View reads Firestore directly with full creatorEmail + trash via 10m Delta Sync.
  const useServerCache = !(isAdmin && userRole === 'organizer');

  const {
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
  } = useFirebaseSongs({
    currentUser,
    effectiveEventId,
    eventsReady,
    useServerCache
  });

  const connectionError = !!error || !!dbStatusError;

  // Secure admin guardrail: revert non-admin users straight to the user dancer workspace
  useEffect(() => {
    if (userRole === 'organizer' && !isAdmin) {
      setUserRole('user');
    }
  }, [isAdmin, userRole]);

  // LINE browser auto-redirection to native browser (Chrome/Safari) for seamless experience
  useEffect(() => {
    try {
      const ua = navigator.userAgent || navigator.vendor || '';
      const isLine = /Line/i.test(ua);
      if (isLine) {
        const url = new URL(window.location.href);
        if (url.searchParams.get('openExternalBrowser') !== '1') {
          url.searchParams.set('openExternalBrowser', '1');
          window.location.replace(url.toString());
        }
      }
    } catch (e) {
      console.warn('Browser auto-redirection failed:', e);
    }
  }, []);

  // Listen to authenticating Firebase session state updates on startup
  useEffect(() => {
    if (!db || !isFirebaseConfigured || !auth) {
      setAuthLoading(false);
      return;
    }

    // Check if user is returning from a Google redirect login
    getGoogleRedirectResult()
      .then((usr) => {
        if (usr) {
          setFirebaseUser(usr);
        }
      })
      .catch((err: any) => {
        console.error("Error retrieving redirect result:", err);
        setLoginError(err?.message || String(err));
      });

    const unsubscribe = onAuthStateChanged(auth, (usr) => {
      setFirebaseUser(usr || null);
      setAuthLoading(false);
    });
    return () => unsubscribe();
  }, []);

  // Initialize Event & Active Settings ONCE (eliminates multi-query flickering on startup)
  useEffect(() => {
    let isCancelled = false;

    const loadLocalFallbackEvents = (): DanceEvent[] => {
      const saved = localStorage.getItem('rpd_offline_dance_events');
      if (saved) {
        try {
          const parsed = JSON.parse(saved);
          if (Array.isArray(parsed) && parsed.length > 0) return parsed;
        } catch {
          // Ignore invalid cache
        }
      }
      localStorage.setItem('rpd_offline_dance_events', JSON.stringify(INITIAL_OFFLINE_EVENTS));
      return INITIAL_OFFLINE_EVENTS;
    };

    const getEventStartMs = (ev: DanceEvent) => {
      const timeStr = ev.time;
      if (timeStr && timeStr.includes('|')) {
        const parts = timeStr.split('|');
        if (parts[0] && parts[1]) {
          const dt = new Date(`${parts[0]}T${parts[1]}:00`);
          if (!isNaN(dt.getTime())) return dt.getTime();
        }
      }
      const parsed = new Date(timeStr);
      return !isNaN(parsed.getTime()) ? parsed.getTime() : Infinity;
    };

    async function bootstrapEventsAndSettings() {
      if (!db || !isFirebaseConfigured) {
        const savedActive = localStorage.getItem('rpd_active_event_id') || 'event_1';
        const savedLock = localStorage.getItem('rpd_request_phase_locked') === 'true';
        const localEvents = loadLocalFallbackEvents();
        if (isCancelled) return;
        setActiveEventId(savedActive);
        setIsRequestPhaseLocked(savedLock);
        setEvents(localEvents);
        setSelectedEventId(localEvents[0].id);
        const upcoming = [...localEvents].filter((ev) => !isEventPast(ev)).sort((a, b) => getEventStartMs(a) - getEventStartMs(b));
        setDancerSelectedEventId(upcoming[0]?.id || (localEvents.some((e) => e.id === savedActive) ? savedActive : localEvents[0].id));
        setEventsReady(true);
        return;
      }

      // Resume events & settings directly from localStorage cache if synced within the last 2 minutes
      const SETTINGS_CACHE_TTL_MS = 2 * 60 * 1000;
      const lastEventsSyncAt = Number(localStorage.getItem('rpd_settings_events_synced_at') || '0');
      const cachedEventsRaw = localStorage.getItem('rpd_offline_dance_events');
      if (cachedEventsRaw && lastEventsSyncAt > 0 && Date.now() - lastEventsSyncAt < SETTINGS_CACHE_TTL_MS) {
        try {
          const parsedCachedEvents = JSON.parse(cachedEventsRaw) as DanceEvent[];
          if (Array.isArray(parsedCachedEvents) && parsedCachedEvents.length > 0) {
            const cachedActive = localStorage.getItem('rpd_active_event_id') || 'event_1';
            const cachedLock = localStorage.getItem('rpd_request_phase_locked') === 'true';
            if (isCancelled) return;
            setActiveEventId(cachedActive);
            setIsRequestPhaseLocked(cachedLock);
            setEvents(parsedCachedEvents);
            setSelectedEventId((prev) => (prev && parsedCachedEvents.some((ev) => ev.id === prev) ? prev : parsedCachedEvents[0].id));
            const upcoming = [...parsedCachedEvents].filter((ev) => !isEventPast(ev)).sort((a, b) => getEventStartMs(a) - getEventStartMs(b));
            const initialDancerEventId = upcoming.length > 0
              ? upcoming[0].id
              : (parsedCachedEvents.some((e) => e.id === cachedActive) ? cachedActive : parsedCachedEvents[0].id);
            setDancerSelectedEventId((prev) => (prev && parsedCachedEvents.some((e) => e.id === prev) ? prev : initialDancerEventId));
            setDbStatusError(null);
            setEventsReady(true);
            return;
          }
        } catch {
          // Fall through to network fetch if cache is malformed
        }
      }

      // Primary path: read shared Server RAM Cache (/api/bootstrap) -> 0 Firestore reads per visitor
      try {
        if (!inFlightServerBootstrapPromise) {
          inFlightServerBootstrapPromise = fetch('/api/bootstrap', { cache: 'no-store' })
            .then(async (res) => {
              if (!res.ok) return null;
              return await res.json();
            })
            .catch(() => null)
            .finally(() => {
              setTimeout(() => {
                inFlightServerBootstrapPromise = null;
              }, 1500);
            });
        }

        const serverBootstrap = await inFlightServerBootstrapPromise;
        if (isCancelled) return;

        if (serverBootstrap && Array.isArray(serverBootstrap.events) && serverBootstrap.events.length > 0) {
          const serverActiveId = serverBootstrap.activeEventId || 'event_1';
          const serverLock = Boolean(serverBootstrap.isRequestPhaseLocked);
          const serverEvents = serverBootstrap.events;

          localStorage.setItem('rpd_active_event_id', serverActiveId);
          localStorage.setItem('rpd_request_phase_locked', String(serverLock));
          localStorage.setItem('rpd_offline_dance_events', JSON.stringify(serverEvents));
          localStorage.setItem('rpd_settings_events_synced_at', String(Date.now()));

          setActiveEventId(serverActiveId);
          setIsRequestPhaseLocked(serverLock);
          setEvents(serverEvents);
          setSelectedEventId((prev) => (prev && serverEvents.some((ev) => ev.id === prev) ? prev : serverEvents[0].id));
          const upcoming = [...serverEvents].filter((ev) => !isEventPast(ev)).sort((a, b) => getEventStartMs(a) - getEventStartMs(b));
          const initialDancerEventId = upcoming.length > 0
            ? upcoming[0].id
            : (serverEvents.some((e) => e.id === serverActiveId) ? serverActiveId : serverEvents[0].id);
          setDancerSelectedEventId((prev) => (prev && serverEvents.some((e) => e.id === prev) ? prev : initialDancerEventId));
          setDbStatusError(null);
          setEventsReady(true);
          return;
        }
      } catch {
        // Fall through gracefully to direct Firestore bootstrap if /api/bootstrap is unavailable
      }

      if (!inFlightBootstrapPromise) {
        inFlightBootstrapPromise = Promise.allSettled([
          getDoc(doc(db, 'settings', 'activeEvent')),
          getDocs(query(collection(db, 'danceEvents'), limit(50)))
        ]).finally(() => {
          setTimeout(() => {
            inFlightBootstrapPromise = null;
          }, 1500);
        });
      }

      const [settingsRes, eventsRes] = await inFlightBootstrapPromise;

      if (isCancelled) return;

      let resolvedActiveId = localStorage.getItem('rpd_active_event_id') || 'event_1';
      let resolvedLock = localStorage.getItem('rpd_request_phase_locked') === 'true';
      let hadError = false;
      let errText: string | null = null;

      if (settingsRes.status === 'fulfilled') {
        const docSnap = settingsRes.value;
        if (docSnap.exists()) {
          const data = docSnap.data();
          if (data?.activeEventId) {
            resolvedActiveId = data.activeEventId;
            localStorage.setItem('rpd_active_event_id', resolvedActiveId);
          }
          resolvedLock = !!data?.isRequestPhaseLocked;
          localStorage.setItem('rpd_request_phase_locked', String(resolvedLock));
        }
      } else {
        hadError = true;
        errText = settingsRes.reason?.message || String(settingsRes.reason);
        logFirestoreError(settingsRes.reason, OperationType.GET, 'settings/activeEvent');
      }

      let resolvedEvents: DanceEvent[] = [];
      if (eventsRes.status === 'fulfilled') {
        const list: DanceEvent[] = [];
        eventsRes.value.forEach((docSnap) => {
          const data = docSnap.data();
          list.push({
            id: docSnap.id,
            name: data.name || '',
            place: data.place || '',
            time: data.time || '',
            createdAt: data.createdAt,
            instagramUrl: data.instagramUrl || ''
          });
        });

        const savedOffline = localStorage.getItem('rpd_offline_dance_events');
        let combined = [...list];
        if (savedOffline) {
          try {
            const parsedOffline = JSON.parse(savedOffline) as DanceEvent[];
            if (Array.isArray(parsedOffline)) {
              parsedOffline.forEach((offEv) => {
                if (!combined.some((onEv) => onEv.id === offEv.id)) {
                  combined.push(offEv);
                }
              });
            }
          } catch {
            // Ignore invalid cache
          }
        }
        resolvedEvents = combined.length > 0
          ? combined.sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0))
          : INITIAL_OFFLINE_EVENTS;
        if (list.length > 0) {
          localStorage.setItem('rpd_offline_dance_events', JSON.stringify(resolvedEvents));
        }
      } else {
        hadError = true;
        errText = errText || eventsRes.reason?.message || String(eventsRes.reason);
        logFirestoreError(eventsRes.reason, OperationType.LIST, 'danceEvents');
        resolvedEvents = loadLocalFallbackEvents();
      }

      if (!hadError) {
        localStorage.setItem('rpd_settings_events_synced_at', String(Date.now()));
      }

      setActiveEventId(resolvedActiveId);
      setIsRequestPhaseLocked(resolvedLock);
      setEvents(resolvedEvents);
      setSelectedEventId((prev) => (prev && resolvedEvents.some((ev) => ev.id === prev) ? prev : resolvedEvents[0].id));

      const upcoming = [...resolvedEvents].filter((ev) => !isEventPast(ev)).sort((a, b) => getEventStartMs(a) - getEventStartMs(b));
      const initialDancerEventId = upcoming.length > 0
        ? upcoming[0].id
        : (resolvedEvents.some((e) => e.id === resolvedActiveId) ? resolvedActiveId : resolvedEvents[0].id);
      setDancerSelectedEventId((prev) => (prev && resolvedEvents.some((e) => e.id === prev) ? prev : initialDancerEventId));

      if (hadError && errText) {
        setDbStatusError(errText);
      } else {
        setDbStatusError(null);
      }
      setEventsReady(true);
    }

    bootstrapEventsAndSettings();

    return () => {
      isCancelled = true;
    };
  }, []);

  // Auth Handlers
  const triggerGoogleSignInFlow = async () => {
    if (isFirebaseConfigured && auth) {
      setLoginError(null);
      setIsLoginAttempting(true);
      // Detect in-app webviews like Instagram, LINE, Facebook, WeChat
      const ua = navigator.userAgent || navigator.vendor || '';
      const isInAppBrowser = /FBAN|FBAV|Instagram|Line|MicroMessenger|WhatsApp|wv/i.test(ua);

      if (isInAppBrowser) {
        try {
          await signInWithGoogleRedirect();
        } catch (err: any) {
          console.error("Direct redirect flow failed:", err);
          setLoginError(err?.message || String(err));
          setIsLoginAttempting(false);
          alert("Failed to open login redirect. If you are inside an in-app browser, please click the triple dot menu (...) in the corner and select 'Open in Chrome/Safari'.");
        }
        return;
      }

      try {
        await signInWithGoogle();
        setIsLoginAttempting(false);
      } catch (err: any) {
        console.warn("Popup login blocked or failed. Falling back to Redirect Sign-In...", err);
        try {
          await signInWithGoogleRedirect();
        } catch (redirErr: any) {
          console.error("Redirect fallback failed:", redirErr);
          const errMsg = redirErr?.message || String(redirErr);
          setLoginError(errMsg);
          setIsLoginAttempting(false);
        }
      }
    }
  };

  const triggerSignOutFlow = async () => {
    if (isFirebaseConfigured && auth) {
      try {
        await handleSignOut();
      } catch (err) {
        console.error("Signout failed:", err);
      }
    }
  };

  // Upvote Action Core
  const handleSongUpvoteAction = async (requestId: string) => {
    if (isRequestPhaseLocked && userRole !== 'organizer') {
      alert("🔒 Voting phase has ended for this event.");
      return;
    }
    if (!currentUser) {
      setShowRoleSelector(true);
      return;
    }
    try {
      await upvoteSong(requestId);
    } catch (err: any) {
      const errMsg = err?.message || String(err);
      if (errMsg.includes('MULTI_ACCOUNT_BLOCKED')) {
        setAntiCheatAlert({
          isOpen: true,
          title: 'Multi-Account Vote Restricted',
          message: errMsg.replace('MULTI_ACCOUNT_BLOCKED: ', '')
        });
      } else {
        console.error('Vote failed:', err);
        alert(errMsg);
      }
    }
  };

  // Unvote Action Core
  const handleSongUnvoteAction = async (requestId: string) => {
    if (isRequestPhaseLocked && userRole !== 'organizer') {
      alert("🔒 Voting phase has ended for this event.");
      return;
    }
    if (!currentUser) {
      setShowRoleSelector(true);
      return;
    }
    try {
      await unvoteSong(requestId);
    } catch (err: any) {
      console.error('Unvote failed:', err);
      alert(err?.message || String(err));
    }
  };

  // Toggle Request Phase (Admins only)
  const handleToggleRequestPhase = async () => {
    const nextState = !isRequestPhaseLocked;
    setIsRequestPhaseLocked(nextState);
    localStorage.setItem('rpd_request_phase_locked', String(nextState));

    if (isFirebaseConfigured && db) {
      try {
        const docRef = doc(db, 'settings', 'activeEvent');
        await setDoc(docRef, {
          isRequestPhaseLocked: nextState,
          updatedAt: serverTimestamp()
        }, { merge: true });
        localStorage.setItem('rpd_settings_events_synced_at', String(Date.now()));
        notifyServerBootstrapInvalidate();
      } catch (err) {
        console.warn("Failed updating request phase in Firebase.", err);
        handleFirestoreError(err, OperationType.WRITE, 'settings/activeEvent');
      }
    }
  };

  // Submit Song Request Handler
  const handleRequestSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSuccessNotification(null);

    if (isRequestPhaseLocked && userRole !== 'organizer') {
      setFormError('🔒 Song requests are currently closed.');
      return;
    }

    if (!currentUser) {
      setFormError('Please authenticate first to request tracks!');
      return;
    }

    const trimmedTitle = newTitle.trim();
    const trimmedArtist = newArtist.trim();

    if (!trimmedTitle || !trimmedArtist) {
      setFormError('Both Song Title and Artist/Group name are required!');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await submitSongRequest(trimmedTitle, trimmedArtist, dancePart, youtubeUrl.trim(), timestamp.trim());
      
      // Clean inputs
      setNewTitle('');
      setNewArtist('');
      setDancePart('none');
      setYoutubeUrl('');
      setTimestamp('');

      setSuccessNotification(res.status);
      setTimeout(() => setSuccessNotification(null), 5000);
    } catch (err: any) {
      const errMsg = err?.message || String(err);
      if (errMsg.includes('MULTI_ACCOUNT_BLOCKED')) {
        setAntiCheatAlert({
          isOpen: true,
          title: 'Duplicate Request Restricted',
          message: errMsg.replace('MULTI_ACCOUNT_BLOCKED: ', '')
        });
        setFormError('Vote was blocked by Anti-Cheat: This device already voted for this track under another account.');
      } else {
        setFormError(errMsg);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  // Moderator Control Handlers
  const handleAdminStatusUpdate = async (requestId: string, newStatus: 'pending' | 'approved' | 'rejected' | 'played') => {
    if (isFirebaseConfigured && db) {
      try {
        const songRef = doc(db, 'songRequests', requestId);
        await updateDoc(songRef, {
          status: newStatus,
          updatedAt: serverTimestamp()
        });
        applyLocalStatusUpdate(requestId, newStatus);
        notifyServerCacheSync(effectiveEventId);
      } catch (err) {
        console.error("Failed syncing online moderator state.", err);
        handleFirestoreError(err, OperationType.UPDATE, `songRequests/${requestId}`);
      }
    }
  };

  const handleAdminDeleteSource = async (requestId: string) => {
    if (!window.confirm("ย้ายเพลงนี้ไปที่ถังขยะ (Trash) ใช่หรือไม่?\n\nหน้าจอนักเต้นจะซิงค์ลบเพลงนี้อัตโนมัติ และคุณสามารถกู้คืนหรือกดล้างถังขยะถาวรได้ภายหลัง")) {
      return;
    }

    if (isFirebaseConfigured && db) {
      try {
        const songRef = doc(db, 'songRequests', requestId);
        await updateDoc(songRef, {
          status: 'deleted',
          updatedAt: serverTimestamp()
        });
        applyLocalStatusUpdate(requestId, 'deleted');
        notifyServerCacheSync(effectiveEventId);
        if (viewingVotersSong?.id === requestId) {
          setViewingVotersSong(null);
        }
      } catch (err) {
        console.error("Online soft-delete failed.", err);
        handleFirestoreError(err, OperationType.UPDATE, `songRequests/${requestId}`);
      }
    }
  };

  // Permanently Hard Delete all soft-deleted songs in Trash for current event
  const handlePurgeTrashedSongs = async () => {
    if (trashedSongs.length === 0) return;
    if (!window.confirm(`ต้องการลบถาวร (Hard Delete) ${trashedSongs.length} เพลงในถังขยะออกจากฐานข้อมูลใช่หรือไม่? การกระทำนี้ไม่สามารถกู้คืนได้`)) {
      return;
    }

    if (isFirebaseConfigured && db) {
      setIsPurgingTrash(true);
      try {
        const purgedIds = trashedSongs.map((item) => item.id);
        for (let i = 0; i < trashedSongs.length; i += 400) {
          const chunk = trashedSongs.slice(i, i + 400);
          const batch = writeBatch(db);
          chunk.forEach((item) => {
            batch.delete(doc(db, 'songRequests', item.id));
          });
          await batch.commit();
        }
        applyLocalPurgeTrash(purgedIds);
        notifyServerCacheSync(effectiveEventId);
        setShowTrashPanel(false);
      } catch (err) {
        console.error("Purge trash failed.", err);
        handleFirestoreError(err, OperationType.DELETE, `songRequests/trash`);
      } finally {
        setIsPurgingTrash(false);
      }
    }
  };

  // Rehearsal Helper: Soft-delete all active song requests so Dancer views also clear via Delta Sync
  const handleWipeAllRequests = async () => {
    if (!window.confirm("🚨 WARNING: Are you sure you want to clear ALL song requests for this event? They will move to Trash so both the Fan Hub and Organizer Board sync to 0 tracks (you can Purge Trash permanently afterwards).")) {
      return;
    }

    const idsToSoftDelete = requests.map((r) => r.id);

    if (isFirebaseConfigured && db && idsToSoftDelete.length > 0) {
      try {
        for (let i = 0; i < idsToSoftDelete.length; i += 400) {
          const chunk = idsToSoftDelete.slice(i, i + 400);
          const batch = writeBatch(db);
          chunk.forEach((id) => {
            batch.update(doc(db, 'songRequests', id), {
              status: 'deleted',
              updatedAt: serverTimestamp()
            });
          });
          await batch.commit();
        }
        applyLocalBulkSoftDelete(idsToSoftDelete);
        notifyServerCacheSync(effectiveEventId, true);
      } catch (err) {
        console.error("Online wipe failed.", err);
        handleFirestoreError(err, OperationType.UPDATE, `songRequests/all`);
      }
    }
  };

  // Rehearsal Helper: Reset to 4 default seed songs
  const handleResetToSeeds = async () => {
    if (!window.confirm("Do you want to reset the active catalog and restore the 4 default mockup seed songs for both users and organizers?")) {
      return;
    }

    const seedIds = new Set(INITIAL_OFFLINE_SONGS.map((s) => s.id));
    const idsToSoftDelete = requests.filter((r) => !seedIds.has(r.id)).map((r) => r.id);

    if (isFirebaseConfigured && db) {
      try {
        for (let i = 0; i < idsToSoftDelete.length; i += 400) {
          const chunk = idsToSoftDelete.slice(i, i + 400);
          const batch = writeBatch(db);
          chunk.forEach((id) => {
            batch.update(doc(db, 'songRequests', id), {
              status: 'deleted',
              updatedAt: serverTimestamp()
            });
          });
          await batch.commit();
        }

        await Promise.all(
          INITIAL_OFFLINE_SONGS.map(async (song) => {
            await setDoc(doc(db, 'songRequests', song.id), {
              ...song,
              voterUids: [],
              voterDevices: [],
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp()
            });
          })
        );

        applyLocalBulkSoftDelete(idsToSoftDelete);
        applyLocalReplaceSongs(
          INITIAL_OFFLINE_SONGS.map((s) => ({
            ...s,
            voterUids: [],
            voterDevices: []
          }))
        );
        notifyServerCacheSync(effectiveEventId, true);
      } catch (err) {
        console.error("Online seed restore failed.", err);
        handleFirestoreError(err, OperationType.WRITE, `songRequests/all`);
      }
    }
  };

  // Download Ranked Requests Text File Handler (Only In Playlist status)
  const handleDownloadRankedTextFile = () => {
    const targetEvent = events.find((e) => e.id === effectiveEventId) || events[0];
    const eventName = targetEvent ? targetEvent.name : 'Bangkok Random Dance Event';
    
    // Only include songs that organizer marked as in playlist status ('approved')
    const listToExport = rankingSummaryRequests.filter((req) => req.status === 'approved');

    if (listToExport.length === 0) {
      alert("No songs are currently marked as 'In Playlist' for this event. Please set songs to 'Playlist' status before downloading.");
      return;
    }

    const rows = listToExport.map((req) => {
      const songName = (req.title || 'Untitled').trim();
      const artist = (req.artist || 'Unknown').trim();
      const segment = req.dancePart && req.dancePart !== 'none' ? ` (${req.dancePart})` : '';

      let urlStr = '';
      if (req.youtubeUrl && req.timestamp) {
        urlStr = ` [${req.youtubeUrl} (${req.timestamp})]`;
      } else if (req.youtubeUrl) {
        urlStr = ` [${req.youtubeUrl}]`;
      } else if (req.timestamp) {
        urlStr = ` [${req.timestamp}]`;
      }

      return `${songName} - ${artist}${segment}${urlStr}`;
    });

    const fileContent = rows.join('\n');
    const blob = new Blob([fileContent], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const safeEventName = (eventName || 'event').replace(/[^a-zA-Z0-9_\-\u0E00-\u0E7F]/g, '_');
    link.href = url;
    link.download = `${safeEventName}_ranked_requests.txt`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  // Create New Event Action
  const handleCreateEvent = async (e: FormEvent) => {
    e.preventDefault();
    if (!newEventName.trim() || !newEventPlace.trim() || !newEventDate || !newEventStartTime) {
      alert("Please fill in the Event Name, Place, Date, and Start Time first!");
      return;
    }

    const combinedTime = `${newEventDate}|${newEventStartTime}` + (newEventEndTime ? `|${newEventEndTime}` : "");
    const eventId = `event_${Date.now()}`;
    const freshEvent: DanceEvent = {
      id: eventId,
      name: newEventName.trim(),
      place: newEventPlace.trim(),
      time: combinedTime,
      instagramUrl: newEventInstagramUrl.trim() || undefined,
      createdAt: { seconds: Math.floor(Date.now() / 1000) }
    };

    let didSucceed = true;

    // Firebase: create the new event and update active settings
    if (isFirebaseConfigured && db && !connectionError && currentUser && !currentUser.isSimulated) {
      try {
        const batch = writeBatch(db);

        // Set the active focus setting and the new event
        const eventDocRef = doc(db, 'danceEvents', eventId);
        batch.set(eventDocRef, {
          id: eventId,
          name: freshEvent.name,
          place: freshEvent.place,
          time: freshEvent.time,
          instagramUrl: freshEvent.instagramUrl || '',
          createdAt: serverTimestamp()
        });

        const activeEventRef = doc(db, 'settings', 'activeEvent');
        batch.set(activeEventRef, {
          activeEventId: eventId,
          updatedAt: serverTimestamp()
        }, { merge: true });

        await batch.commit();
        notifyServerBootstrapInvalidate();
      } catch (err) {
        console.warn("Failed database transaction via Firebase.", err);
        handleFirestoreError(err, OperationType.WRITE, `danceEvents/${eventId}`);
        didSucceed = false;

        const errMsg = err instanceof Error ? err.message : String(err);
        alert(`Failed to create online event on Firebase:\n${errMsg}\n\nPlease verify that you are logged in using an authorized organizer Google account.`);
        return;
      }
    }

    if (didSucceed) {
      // Append new event to existing event history
      const nextEvents = [freshEvent, ...events];
      setEvents(nextEvents);
      localStorage.setItem('rpd_offline_dance_events', JSON.stringify(nextEvents));
      localStorage.setItem('rpd_active_event_id', eventId);
      localStorage.setItem('rpd_settings_events_synced_at', String(Date.now()));
      setActiveEventId(eventId);
      setSelectedEventId(eventId);
      setDancerSelectedEventId(eventId);

      setNewEventName('');
      setNewEventPlace('');
      setNewEventTime('');
      setNewEventDate('');
      setNewEventStartTime('');
      setNewEventEndTime('');
      setNewEventInstagramUrl('');
      setEventSuccess(true);
      setTimeout(() => setEventSuccess(false), 4500);
    }
  };

  // Open Event Details for Editing
  const handleOpenEditEvent = (ev: DanceEvent) => {
    setEditingEventId(ev.id);
    setEditEventName(ev.name);
    setEditEventPlace(ev.place);
    setEditEventInstagramUrl(ev.instagramUrl || '');
    
    if (ev.time && ev.time.includes('|')) {
      const parts = ev.time.split('|');
      setEditEventDate(parts[0] || '');
      setEditEventStartTime(parts[1] || '');
      setEditEventEndTime(parts[2] || '');
    } else {
      setEditEventDate('');
      setEditEventStartTime('');
      setEditEventEndTime('');
    }
  };

  // Update/Save Event Details Action
  const handleUpdateEvent = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingEventId) return;
    
    if (!editEventName.trim() || !editEventPlace.trim() || !editEventDate || !editEventStartTime) {
      alert("Please fill in the Event Name, Place, Date, and Start Time first!");
      return;
    }
    
    const combinedTime = `${editEventDate}|${editEventStartTime}` + (editEventEndTime ? `|${editEventEndTime}` : "");
    
    let didSucceed = true;
    
    if (isFirebaseConfigured && db && !connectionError && currentUser && !currentUser.isSimulated) {
      try {
        const eventDocRef = doc(db, 'danceEvents', editingEventId);
        await updateDoc(eventDocRef, {
          name: editEventName.trim(),
          place: editEventPlace.trim(),
          time: combinedTime,
          instagramUrl: editEventInstagramUrl.trim() || ''
        });
        notifyServerBootstrapInvalidate();
      } catch (err) {
        console.error("Failed to update event details in Firebase:", err);
        handleFirestoreError(err, OperationType.WRITE, `danceEvents/${editingEventId}`);
        didSucceed = false;
        const errMsg = err instanceof Error ? err.message : String(err);
        alert(`Failed to update event details on Firebase:\n${errMsg}\n\nPlease verify that you are logged in using an authorized organizer Google account.`);
        return;
      }
    }
    
    if (didSucceed) {
      // Update local memory and localStorage state
      const updatedEvents = events.map((ev) => {
        if (ev.id === editingEventId) {
          return {
            ...ev,
            name: editEventName.trim(),
            place: editEventPlace.trim(),
            time: combinedTime,
            instagramUrl: editEventInstagramUrl.trim() || undefined
          };
        }
        return ev;
      });
      
      setEvents(updatedEvents);
      localStorage.setItem('rpd_offline_dance_events', JSON.stringify(updatedEvents));
      localStorage.setItem('rpd_settings_events_synced_at', String(Date.now()));
      
      setEditEventSuccess(true);
      setTimeout(() => {
        setEditEventSuccess(false);
        setEditingEventId(null);
      }, 1000);
    }
  };

  // Synchronize active event globally (Admins only)
  const handleToggleActiveEvent = async (targetId: string) => {
    setActiveEventId(targetId);
    localStorage.setItem('rpd_active_event_id', targetId);

    if (isFirebaseConfigured && db) {
      try {
        const docRef = doc(db, 'settings', 'activeEvent');
        await setDoc(docRef, {
          activeEventId: targetId,
          updatedAt: serverTimestamp()
        }, { merge: true });
        localStorage.setItem('rpd_settings_events_synced_at', String(Date.now()));
        notifyServerBootstrapInvalidate();
      } catch (err) {
        console.warn("Failed updating active event state in Firebase, defaulting local.", err);
        handleFirestoreError(err, OperationType.WRITE, 'settings/activeEvent');
      }
    }
  };

  // Delete event action (Admins only)
  const handleDeleteEvent = async (targetId: string) => {
    if (!isAdmin) return;

    if (targetId === 'event_1') {
      alert("This is the default seed event and cannot be deleted.");
      return;
    }

    const eventToDel = events.find((e) => e.id === targetId);
    if (!eventToDel) return;

    const isPast = isEventPast(eventToDel);
    const confirmMessage = isPast
      ? `Are you sure you want to delete the past event "${eventToDel.name}"? This will permanently delete this event and all associated song requests.`
      : `Are you sure you want to delete the event "${eventToDel.name}"? This will permanently delete this event and all associated song requests.`;

    const confirmDelete = window.confirm(confirmMessage);
    if (!confirmDelete) return;

    // Filter out from local state pool
    const nextEvents = events.filter((e) => e.id !== targetId);

    // Fallback logic for active / selected reference
    let nextSelected = selectedEventId;
    let nextActive = activeEventId;

    if (selectedEventId === targetId) {
      nextSelected = nextEvents.length > 0 ? nextEvents[0].id : 'event_1';
      setSelectedEventId(nextSelected);
    }
    if (activeEventId === targetId) {
      nextActive = nextEvents.length > 0 ? nextEvents[0].id : 'event_1';
      handleToggleActiveEvent(nextActive);
    }

    setEvents(nextEvents);
    localStorage.setItem('rpd_offline_dance_events', JSON.stringify(nextEvents));
    localStorage.setItem('rpd_settings_events_synced_at', String(Date.now()));

    // Synchronize deletion to Firebase if configured
    if (isFirebaseConfigured && db) {
      try {
        await deleteDoc(doc(db, 'danceEvents', targetId));

        // Concurrently batch delete Firestore requests (including trashed) scoped to deleted event
        const requestsToDelete = [...requests, ...trashedSongs].filter((r) => r.eventId === targetId);
        if (requestsToDelete.length > 0) {
          for (let i = 0; i < requestsToDelete.length; i += 400) {
            const batch = writeBatch(db);
            requestsToDelete.slice(i, i + 400).forEach((r) => {
              batch.delete(doc(db, 'songRequests', r.id));
            });
            await batch.commit();
          }
        }
        notifyServerBootstrapInvalidate();
        notifyServerCacheSync(targetId, true);
      } catch (err) {
        console.error("Failed syncing deleted event to Firebase.", err);
        handleFirestoreError(err, OperationType.DELETE, `danceEvents/${targetId}`);
      }
    }
  };

  // Filter requests by current effective event before calculating rankings
  const eventSubsetRequests = useMemo(() => {
    return requests.filter((r) => {
      const eId = r.eventId || 'event_1';
      return eId === effectiveEventId;
    });
  }, [requests, effectiveEventId]);

  // Find current active/focus event metadata or fall back to default
  const currentEvent = useMemo(() => {
    return events.find((e) => e.id === effectiveEventId) || events[0] || {
      id: 'event_1',
      name: 'Bangkok Random Play Dance Pride Fest 2026',
      place: 'Siam Square Block I Walking Street, Bangkok',
      time: 'May 30, 2026, 4:00 PM'
    };
  }, [events, effectiveEventId]);

  // Determine if the active event has already ended (is in the past)
  const isActiveEventPast = useMemo(() => {
    const targetEvent = events.find((e) => e.id === activeEventId) || events[0];
    return targetEvent ? isEventPast(targetEvent) : false;
  }, [events, activeEventId]);

  // Track sorting algorithm: most popular first
  const rankingSummaryRequests = useMemo(() => {
    return [...eventSubsetRequests].sort((a, b) => {
      if (b.votesCount !== a.votesCount) {
        return b.votesCount - a.votesCount;
      }
      const timeA = a.createdAt?.seconds || 0;
      const timeB = b.createdAt?.seconds || 0;
      return timeB - timeA;
    });
  }, [eventSubsetRequests]);

  // Compute live search queries on list
  const queryFilteredRequests = useMemo(() => {
    if (!searchQuery.trim()) return rankingSummaryRequests;
    const term = searchQuery.toLowerCase();
    return rankingSummaryRequests.filter(
      (r) =>
        r.title.toLowerCase().includes(term) ||
        r.artist.toLowerCase().includes(term) ||
        r.creatorName.toLowerCase().includes(term)
    );
  }, [rankingSummaryRequests, searchQuery]);

  // Group requests by requester
  const groupedByRequesterRequests = useMemo(() => {
    const groups: {
      creatorName: string;
      creatorEmail: string;
      songs: SongRequest[];
    }[] = [];

    queryFilteredRequests.forEach((req) => {
      const emailLower = (req.creatorEmail || '').toLowerCase().trim();
      const nameTrimmed = (req.creatorName || '').trim();

      const existing = groups.find((g) => {
        if (emailLower && g.creatorEmail.toLowerCase().trim() === emailLower) {
          return true;
        }
        return g.creatorName.trim().toLowerCase() === nameTrimmed.toLowerCase();
      });

      if (existing) {
        existing.songs.push(req);
      } else {
        groups.push({
          creatorName: req.creatorName || 'Anonymous',
          creatorEmail: req.creatorEmail || 'No Email',
          songs: [req],
        });
      }
    });

    // Sort groups dynamically: first groups with more requests, then alphabetically by name
    return groups.sort((a, b) => b.songs.length - a.songs.length || a.creatorName.localeCompare(b.creatorName));
  }, [queryFilteredRequests]);

  // Merge slim /votes subcollection cache with any legacy embedded voters array
  const getMergedVotersForSong = (req: SongRequest): VoterInfo[] => {
    const cached = songVotersCache[req.id] || [];
    const legacy = req.voters || [];
    if (cached.length === 0) return legacy;
    if (legacy.length === 0) return cached;

    const merged = new Map<string, VoterInfo>();
    legacy.forEach((v) => merged.set(v.uid, v));
    cached.forEach((v) => {
      const prev = merged.get(v.uid);
      merged.set(v.uid, {
        uid: v.uid,
        displayName: v.displayName || prev?.displayName || 'Anonymous Dancer',
        email: v.email || prev?.email,
        deviceId: v.deviceId || prev?.deviceId
      });
    });
    return Array.from(merged.values());
  };

  // Load /votes subcollection on-demand ONLY when Organizer opens Voter Modal (cached by vote count)
  useEffect(() => {
    if (!viewingVotersSong || !isFirebaseConfigured || !db) return;
    const expectedVotes = viewingVotersSong.votesCount || 0;
    if (fetchedModalVoteCountRef.current[viewingVotersSong.id] === expectedVotes) {
      return;
    }

    let cancelled = false;
    setLoadingModalVoters(true);

    fetchSongVoters(viewingVotersSong.id)
      .then((voters) => {
        if (cancelled) return;
        fetchedModalVoteCountRef.current[viewingVotersSong.id] = expectedVotes;
        setSongVotersCache((prev) => ({
          ...prev,
          [viewingVotersSong.id]: voters
        }));
      })
      .catch((err) => {
        if (cancelled) return;
        fetchedModalVoteCountRef.current[viewingVotersSong.id] = expectedVotes;
        logFirestoreError(err, OperationType.LIST, `songRequests/${viewingVotersSong.id}/votes`);
      })
      .finally(() => {
        if (!cancelled) setLoadingModalVoters(false);
      });

    return () => {
      cancelled = true;
    };
  }, [viewingVotersSong?.id, viewingVotersSong?.votesCount, fetchSongVoters]);

  // Identify songs in current event whose /votes subcollection hasn't been fetched yet for By Voter tab
  const songsNeedingVoterFetch = useMemo(() => {
    return eventSubsetRequests.filter((req) => {
      const uidCount = req.voterUids?.length || 0;
      if (uidCount === 0) return false;
      const fetchedForCount = fetchedTabVoteCountRef.current[req.id];
      return fetchedForCount === undefined || fetchedForCount !== uidCount;
    });
  }, [eventSubsetRequests, songVotersCache]);

  // Manual load for "By Voter" tab (prevents automatic loops & large read bursts)
  const handleLoadVoterBreakdown = async () => {
    if (!isAdmin || !isFirebaseConfigured || !db || loadingVoterTab) return;
    const targets = songsNeedingVoterFetch;
    if (targets.length === 0) return;

    setLoadingVoterTab(true);
    try {
      const updates: Record<string, VoterInfo[]> = {};
      for (let i = 0; i < targets.length; i += 5) {
        const chunk = targets.slice(i, i + 5);
        const results = await Promise.all(
          chunk.map(async (req) => {
            const expectedUidCount = req.voterUids?.length || 0;
            try {
              const voters = await fetchSongVoters(req.id);
              fetchedTabVoteCountRef.current[req.id] = expectedUidCount;
              return { id: req.id, voters };
            } catch (err) {
              fetchedTabVoteCountRef.current[req.id] = expectedUidCount;
              logFirestoreError(err, OperationType.LIST, `songRequests/${req.id}/votes`);
              return { id: req.id, voters: [] as VoterInfo[] };
            }
          })
        );
        results.forEach(({ id, voters }) => {
          updates[id] = voters;
        });
      }
      setSongVotersCache((prev) => ({ ...prev, ...updates }));
    } finally {
      setLoadingVoterTab(false);
    }
  };

  // Zero-read unique voter count derived from slim voterUids + legacy voters
  const estimatedUniqueVoterCount = useMemo(() => {
    const uids = new Set<string>();
    queryFilteredRequests.forEach((req) => {
      if (req.voterUids && req.voterUids.length > 0) {
        req.voterUids.forEach((uid) => uids.add(uid));
      }
      if (req.voters && req.voters.length > 0) {
        req.voters.forEach((v) => uids.add(v.uid));
      }
    });
    return uids.size;
  }, [queryFilteredRequests]);

  // Group requests by voter who cast a vote (uses on-demand /votes cache + legacy voters)
  const groupedByVoterRequests = useMemo(() => {
    const groups: {
      voterId: string;
      voterName: string;
      voterEmail: string;
      songs: SongRequest[];
    }[] = [];

    queryFilteredRequests.forEach((req) => {
      const votersForSong = getMergedVotersForSong(req);
      if (votersForSong.length > 0) {
        votersForSong.forEach((v) => {
          const vUid = v.uid;
          const vName = (v.displayName || 'Anonymous').trim();
          const vEmail = (v.email || '').trim();

          const existing = groups.find((g) => g.voterId === vUid);
          if (existing) {
            if (!existing.songs.some((s) => s.id === req.id)) {
              existing.songs.push(req);
            }
          } else {
            groups.push({
              voterId: vUid,
              voterName: vName,
              voterEmail: vEmail,
              songs: [req]
            });
          }
        });
      }
    });

    // Sort groups dynamically: first voters with more voted songs, then alphabetically by name
    return groups.sort((a, b) => b.songs.length - a.songs.length || a.voterName.localeCompare(b.voterName));
  }, [queryFilteredRequests, songVotersCache]);

  // Group requests by artist
  const groupedByArtistRequests = useMemo(() => {
    const groups: {
      artistName: string;
      songs: SongRequest[];
    }[] = [];

    queryFilteredRequests.forEach((req) => {
      const artistTrimmed = (req.artist || 'Unknown Artist').trim();
      const existing = groups.find((g) => g.artistName.toLowerCase() === artistTrimmed.toLowerCase());
      if (existing) {
        existing.songs.push(req);
      } else {
        groups.push({
          artistName: artistTrimmed,
          songs: [req]
        });
      }
    });

    // Sort groups dynamically: first artists with more suggested songs, then alphabetically by artist name
    return groups.sort((a, b) => b.songs.length - a.songs.length || a.artistName.localeCompare(b.artistName));
  }, [queryFilteredRequests]);

  if (authLoading) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col items-center justify-center font-sans antialiased" id="rpd-loading">
        <div className="h-1.5 w-full bg-gradient-to-r from-[#E40303] via-[#FF8C00] via-[#FFED00] via-[#008026] via-[#004CFF] to-[#732982] absolute top-0 left-0" />
        <div className="flex flex-col items-center space-y-4">
          <div className="w-12 h-12 rounded-full border-4 border-slate-800 border-t-brand-yellow animate-spin" />
          <p className="text-xs font-bold text-slate-400 tracking-widest uppercase">Loading Bangkok Random Dance...</p>
        </div>
      </div>
    );
  }

  if (!currentUser) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans antialiased relative overflow-hidden" id="rpd-login-gate">
        {/* Pride Header Ribbon */}
        <div className="h-1.5 w-full bg-gradient-to-r from-[#E40303] via-[#FF8C00] via-[#FFED00] via-[#008026] via-[#004CFF] to-[#732982] opacity-90 absolute top-0 left-0" aria-hidden="true" />

        <div className="flex-1 flex flex-col items-center justify-center p-4 z-10 relative">
          <motion.div
            initial={{ scale: 0.95, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            className="bg-slate-900 border-2 border-brand-yellow/30 max-w-sm w-full rounded-3xl overflow-hidden shadow-2xl relative p-6 space-y-6 text-center"
          >
            {/* Soft decorative background glow */}
            <div className="absolute -top-12 -left-12 w-32 h-32 bg-brand-yellow/10 rounded-full blur-3xl pointer-events-none" />
            <div className="absolute -bottom-12 -right-12 w-32 h-32 bg-[#004CFF]/10 rounded-full blur-3xl pointer-events-none" />

            {/* Logo area */}
            <div className="flex justify-center">
              <div className="h-16 w-16 rounded-2xl bg-brand-yellow p-0.5 flex items-center justify-center shadow-lg shadow-brand-yellow/20">
                <div className="bg-slate-950 rounded-[14px] w-full h-full flex items-center justify-center">
                  <Music className="w-8 h-8 text-brand-yellow" />
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <h1 className="text-xl font-black text-white uppercase tracking-tight leading-none">
                Bangkok Random Dance
              </h1>
              <p className="text-xs font-black text-brand-yellow uppercase tracking-widest">
                Song Request Portal
              </p>
              <div className="h-0.5 w-16 bg-brand-yellow/30 mx-auto mt-3" />
            </div>

            <div className="space-y-4 col-span-1">
              <p className="text-xs text-slate-350 leading-relaxed max-w-xs mx-auto">
                ยินดีต้อนรับสู่ระบบขอเพลงสำหรับ Bangkok Random Dance! ร่วมแนะนำเพลงและลงคะแนนโหวตให้กับเพลงโปรดของคุณ เพื่อหน้างานที่สนุกและเป็นระเบียบเรียบร้อยสูงสุด กรุณาเข้าสู่ระบบก่อนใช้งาน
              </p>
              <p className="text-[10px] text-slate-500 italic max-w-xs mx-auto">
                Welcome to Bangkok Random Dance. This portal keeps our song requests organized and dynamic. Please sign in below to continue.
              </p>
            </div>

            <div className="pt-2">
              <button
                onClick={triggerGoogleSignInFlow}
                disabled={isLoginAttempting}
                className="w-full py-3.5 px-4 rounded-2xl bg-brand-yellow text-slate-950 hover:brightness-110 active:scale-98 transition font-black text-xs uppercase flex items-center justify-center gap-2.5 shadow-lg shadow-brand-yellow/20 cursor-pointer disabled:opacity-50"
              >
                {isLoginAttempting ? (
                  <div className="w-4 h-4 rounded-full border-2 border-slate-950 border-t-transparent animate-spin" />
                ) : (
                  <LogIn className="w-4 h-4" />
                )}
                <span>{isLoginAttempting ? "Connecting..." : "Sign In with Google"}</span>
              </button>
            </div>

            {/* Error display if login fails */}
            {loginError && (
              <div className="bg-red-950/35 border border-red-500/30 text-red-300 rounded-2xl p-4 text-left font-sans text-xs space-y-1">
                <span className="font-sans font-black uppercase text-[9px] text-red-400 block tracking-wider">Sign-In Error</span>
                <p className="font-mono text-[10px] leading-relaxed break-all">{loginError}</p>
              </div>
            )}

            <div className="text-[9px] text-slate-500 font-medium">
              Secured with Google Cloud Identity • SafeSpace Community
            </div>
          </motion.div>
        </div>

        {/* Brand visual watermark footer */}
        <div className="py-4 px-4 text-center text-[10px] text-slate-600 z-10">
          Bangkok Random Dance • For work contact 094-9422597 K.Mind
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans antialiased selection:bg-brand-yellow selection:text-slate-950" id="rpd-app-root">
      
      {/* LGBTQIA+ PRIDE DECORATED HEADBAND RIBBON */}
      <div className="h-1.5 w-full bg-gradient-to-r from-[#E40303] via-[#FF8C00] via-[#FFED00] via-[#008026] via-[#004CFF] to-[#732982] opacity-90" aria-hidden="true" id="pride-rainbow-header" />

      {/* QUICK STATUS BAR WITH IDENTITY SYSTEM */}
      <div className="bg-slate-900/90 border-b border-brand-yellow/20 px-4 py-2 text-xs flex flex-wrap items-center justify-between gap-3 sticky top-0 z-30 backdrop-blur">
        <div className="flex items-center gap-2">
          <span className="inline-flex h-3.5 w-5 rounded overflow-hidden flex-shrink-0 bg-gradient-to-r from-[#E40303] via-[#FF8C00] via-[#FFED00] via-[#008026] via-[#004CFF] to-[#732982]" title="LGBTQIA+ Community Support Pride Banner" />
          <span className="text-slate-350 font-bold flex flex-wrap items-center gap-2">
            <span className={`h-1.5 w-1.5 rounded-full ${isFirebaseConfigured ? (connectionError ? 'bg-amber-500' : 'bg-green-500') : 'bg-slate-500'} ${!connectionError && isFirebaseConfigured ? 'animate-pulse' : ''}`} />
            <span>Bangkok Random Dance</span>
            {isFirebaseConfigured && (
              <span className={`text-[9px] font-black uppercase px-2 py-0.5 rounded-full tracking-wider select-none ${
                connectionError 
                  ? 'bg-amber-950/40 text-amber-400 border border-amber-500/20' 
                  : 'bg-green-950/20 text-green-400 border border-green-500/10'
              }`}>
                {connectionError ? 'ระบบขัดข้องชั่วคราว' : userRole === 'organizer' ? 'Auto Sync (10m)' : 'Auto Sync (2m)'}
              </span>
            )}
          </span>
        </div>

        <div className="flex items-center gap-3">
          {isAdmin && (
            <div className="inline-flex items-center bg-slate-950 border border-slate-800 p-0.5 rounded-lg">
              <button
                onClick={() => setUserRole('user')}
                className={`px-2.5 py-1 rounded text-[10px] font-black tracking-tight transition cursor-pointer ${
                  userRole === 'user'
                    ? 'bg-brand-yellow text-slate-950 font-black'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                🕺 Dancer View
              </button>
              <button
                onClick={() => setUserRole('organizer')}
                className={`px-2.5 py-1 rounded text-[10px] font-black tracking-tight transition cursor-pointer ${
                  userRole === 'organizer'
                    ? 'bg-brand-yellow text-slate-950 font-black'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                👑 Organizer View
              </button>
            </div>
          )}
        </div>
      </div>
           {/* MOBILE-ONLY USER IDENTITY BAR - positioned at the top before the header section */}
      <div className="md:hidden block bg-slate-950/60 border-b border-slate-900 px-4 py-2 flex items-center justify-between gap-3">
        <span className="text-[10px] font-black uppercase text-slate-500 tracking-wider">
          My Account / บัญชี
        </span>
        <div>
          {authLoading ? (
            <div className="h-8 w-20 bg-slate-900 rounded-lg animate-pulse" />
          ) : currentUser ? (
            <div className="flex items-center gap-1.5 bg-slate-900 border border-slate-800 rounded-full py-0.5 pl-1.5 pr-2 text-xs">
              {currentUser.photoURL ? (
                <img
                  src={currentUser.photoURL}
                  alt={currentUser.displayName}
                  className="w-5 h-5 rounded-full object-cover border border-brand-yellow"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <div className="w-5 h-5 rounded-full bg-brand-yellow text-slate-950 flex items-center justify-center text-[10px] font-black">
                  {currentUser.displayName.charAt(0)}
                </div>
              )}
              <span className="font-bold text-slate-200 truncate max-w-[100px] text-[10px]">{currentUser.displayName}</span>
              <button
                onClick={() => setShowRoleSelector(true)}
                title="Switch User Profile"
                className="p-1 hover:bg-slate-800 rounded-full text-brand-yellow"
              >
                <UserIcon className="w-3 h-3" />
              </button>
              <button
                onClick={triggerSignOutFlow}
                title="Log out identity"
                className="p-1 text-slate-450 hover:text-red-400"
              >
                <LogOut className="w-3 h-3" />
              </button>
            </div>
          ) : (
            <button
              onClick={triggerGoogleSignInFlow}
              className="inline-flex items-center gap-1 bg-brand-yellow text-slate-950 font-black text-[10px] px-2.5 py-1 rounded-lg hover:brightness-110 transition cursor-pointer"
            >
              <LogIn className="w-3 h-3" />
              <span>Sign In</span>
            </button>
          )}
        </div>
      </div>

      {/* COMPLIANT SIMPLIFIED BRAND HEADER */}
      <header className="border-b border-slate-900 bg-slate-950/40 px-4 py-4">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-xl bg-brand-yellow p-0.5 flex items-center justify-center shadow-lg shadow-brand-yellow/20">
              <div className="bg-slate-950 rounded-[10px] w-full h-full flex items-center justify-center">
                <Music className="w-5 h-5 text-slate-100" />
              </div>
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-extrabold tracking-tight text-white flex items-center gap-1.5">
                  Bangkok Random Dance
                </h1>
              </div>
              <p className="text-[10px] text-slate-400 font-bold uppercase tracking-wider">
                Official Random Dance in Thailand • @Bangkok.RandomDance
              </p>
            </div>
          </div>
 
          {/* Simple login panel (Desktop & Tablet only) */}
          <div className="hidden md:block">
            {authLoading ? (
              <div className="h-8 w-20 bg-slate-900 rounded-lg animate-pulse" />
            ) : currentUser ? (
              <div className="flex items-center gap-2 bg-slate-900 border border-slate-800 rounded-full py-1 pl-1.5 pr-2.5 text-xs">
                {currentUser.photoURL ? (
                  <img
                    src={currentUser.photoURL}
                    alt={currentUser.displayName}
                    className="w-6 h-6 rounded-full object-cover border border-brand-yellow"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <div className="w-6 h-6 rounded-full bg-brand-yellow text-slate-950 flex items-center justify-center text-[10px] font-black">
                    {currentUser.displayName.charAt(0)}
                  </div>
                )}
                <span className="font-bold text-slate-200 truncate max-w-[100px] text-[11px]">{currentUser.displayName}</span>
                <button
                  onClick={() => setShowRoleSelector(true)}
                  title="Switch User Profile"
                  className="p-1 hover:bg-slate-800 rounded-full text-brand-yellow"
                >
                  <UserIcon className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={triggerSignOutFlow}
                  title="Log out identity"
                  className="p-1 text-slate-400 hover:text-red-400"
                >
                  <LogOut className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <button
                onClick={triggerGoogleSignInFlow}
                className="inline-flex items-center gap-1 bg-brand-yellow text-slate-950 font-black text-[11px] px-3 py-1.5 rounded-lg hover:brightness-110 transition cursor-pointer"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>Sign In</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* CORE PORTAL VIEWPORT */}
      <main className="max-w-5xl w-full mx-auto p-4 flex-1 flex flex-col gap-6">

        {/* SYSTEM ISSUE WARNING BANNER */}
        {connectionError && (
          <motion.div 
            initial={{ opacity: 0, y: -10 }} 
            animate={{ opacity: 1, y: 0 }}
            className="bg-amber-950/30 border border-amber-500/30 text-amber-200 rounded-2xl p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4"
            id="system-error-banner"
          >
            <div className="flex items-start gap-3">
              <div className="p-2 rounded-xl bg-amber-500/10 text-amber-400 border border-amber-500/20 mt-0.5">
                <AlertCircle className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-xs sm:text-sm font-black tracking-wide text-amber-400">
                  ระบบกำลังมีปัญหา ทีมงานกำลังแก้อยู่
                </h3>
                <p className="text-[11px] text-slate-300 max-w-xl leading-relaxed">
                  ขออภัยในความไม่สะดวก ขณะนี้ไม่สามารถเชื่อมต่อฐานข้อมูลชั่วคราวได้ ทีมงานกำลังเร่งดำเนินการแก้ไขอยู่ครับ (ระหว่างนี้สามารถดูข้อมูลล่าสุดที่บันทึกไว้ในเครื่องได้ตามปกติ)
                </p>
              </div>
            </div>
            <button
              onClick={() => window.location.reload()}
              className="flex-shrink-0 bg-amber-500 text-slate-950 font-black text-[10px] uppercase tracking-wider px-3.5 py-2 rounded-xl hover:brightness-110 active:scale-97 transition cursor-pointer"
            >
              🔄 ลองโหลดใหม่อีกครั้ง
            </button>
          </motion.div>
        )}

        {/* DANCER VIEW: SELECT UPCOMING EVENT BOARD (Only in userRole === 'user' and when there are multiple upcoming events) */}
        {userRole === 'user' && upcomingEventsSorted.length > 1 && (
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3" id="dancer-upcoming-events-selector">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="space-y-0.5">
                <span className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase text-brand-yellow tracking-wider">
                  <Calendar className="w-3.5 h-3.5" />
                  Select Upcoming Event Board / เลือกบอร์ดอีเวนต์ประกาศ
                </span>
                <p className="text-[10px] text-slate-400">
                  Choose an event below to submit song requests and vote on the play board.
                </p>
              </div>
              <span className="inline-flex text-[9px] font-bold text-brand-yellow/85 bg-brand-yellow/10 border border-brand-yellow/20 px-2 py-0.5 rounded-full uppercase tracking-wider self-start sm:self-auto">
                {upcomingEventsSorted.length} Upcoming Events Public
              </span>
            </div>
            
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
              {upcomingEventsSorted.map((ev) => {
                const isSelected = ev.id === effectiveEventId;
                const isClosest = ev.id === upcomingEventsSorted[0].id;
                return (
                  <button
                    key={ev.id}
                    type="button"
                    onClick={() => setDancerSelectedEventId(ev.id)}
                    className={`flex items-start text-left p-3 rounded-xl border transition relative duration-200 cursor-pointer select-none ${
                      isSelected
                        ? 'bg-slate-950/80 border-brand-yellow shadow-md shadow-brand-yellow/5'
                        : 'bg-slate-950/30 border-slate-900 text-slate-350 hover:bg-slate-950/80 hover:border-slate-850 hover:text-white'
                    }`}
                  >
                    {isClosest && (
                      <span className="absolute -top-2 -right-1.5 text-[8px] font-black uppercase bg-brand-yellow text-slate-950 px-2 py-0.5 rounded-full shadow shadow-brand-yellow/25">
                        Closest / ใกล้สุด
                      </span>
                    )}
                    <div className="mr-3 shrink-0 mt-0.5">
                      <div className={`p-2 rounded-lg ${
                        isSelected ? 'bg-brand-yellow/10 text-brand-yellow border border-brand-yellow/20' : 'bg-slate-900 text-slate-500 border border-transparent'
                      }`}>
                        <Calendar className="w-3.5 h-3.5" />
                      </div>
                    </div>
                    <div className="space-y-1 min-w-0 flex-1">
                      <h4 className="text-xs font-black truncate text-white">{ev.name}</h4>
                      <div className="flex flex-col gap-0.5 text-[10px] text-slate-400">
                        <p className="flex items-center gap-1 text-slate-400 truncate">
                          <MapPin className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                          <span className="truncate">{ev.place}</span>
                        </p>
                        <p className="flex items-center gap-1 text-slate-400">
                          <Clock className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                          <span>{formatEventTime(ev.time)}</span>
                        </p>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* EVENT SPOTLIGHT INFORMATION & HISTORY SELECTOR */}
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 flex flex-col md:flex-row items-start md:items-center justify-between gap-4" id="event-spotlight-banner">
          <div className="flex items-start gap-3">
            <div className="p-2.5 rounded-xl bg-brand-yellow/10 text-brand-yellow border border-brand-yellow/20 mt-0.5">
              <Calendar className="w-5 h-5" />
            </div>
            <div>
              {userRole === 'user' && isEventPast(currentEvent) ? (
                <>
                  <div className="flex items-center gap-2">
                    <span className="text-[9px] font-black uppercase bg-brand-yellow text-slate-950 px-2 py-0.5 rounded shadow shadow-brand-yellow/30">
                      EVENT STATUS
                    </span>
                    <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider">
                      Closed / Finished
                    </span>
                  </div>
                  <h2 className="text-base font-black text-white mt-1">
                    No Active Event
                  </h2>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1 text-[11px] text-slate-400 font-medium">
                    <span className="flex items-center gap-1 text-brand-yellow font-bold">
                      Stay tuned for the next event announcement.
                    </span>
                  </div>
                </>
              ) : (
                <>
                  <div className="flex items-center gap-2">
                    <span className="text-[9px] font-black uppercase bg-brand-yellow text-slate-950 px-2 py-0.5 rounded shadow shadow-brand-yellow/30">
                      EVENT SPOTLIGHT
                    </span>
                    <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider">
                      Gathering Requests Live
                    </span>
                  </div>
                  <h2 className="text-base font-black text-white mt-1">
                    {currentEvent.name}
                  </h2>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1 text-[11px] text-slate-400 font-medium">
                    <span className="flex items-center gap-1">
                      <MapPin className="w-3.5 h-3.5 text-yellow-450" />
                      {currentEvent.place}
                    </span>
                    <span className="text-slate-800">•</span>
                    <span className="flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5 text-yellow-400" />
                      {formatEventTime(currentEvent.time)}
                    </span>
                  </div>
                </>
              )}
            </div>
          </div>

          {userRole === 'organizer' ? (
            <div className="flex flex-col items-end gap-1 text-right">
              <span className="text-[10px] font-black uppercase text-brand-yellow tracking-wider">
                🎯 Single Live Event Mode
              </span>
              <span className="text-[11px] text-slate-400">
                Prior results reset when you create a new event.
              </span>
            </div>
          ) : (
            userRole === 'user' && isEventPast(currentEvent) ? (
              <div className="flex items-center gap-2 bg-slate-950/40 text-slate-400 border border-slate-800 px-3.5 py-2 rounded-2xl text-[11px] font-extrabold shadow-sm">
                <span className="relative flex h-2 w-2">
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-slate-600"></span>
                </span>
                <span>No upcoming event</span>
              </div>
            ) : (
              <div className="flex items-center gap-2 bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 px-3.5 py-2 rounded-2xl text-[11px] font-extrabold shadow-sm shadow-emerald-500/5">
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
                </span>
                <span>Upcoming event</span>
              </div>
            )
          )}
        </div>

        {/* REINVERTED TRANSITION WRAPPER */}
        <AnimatePresence mode="wait">
          {userRole === 'user' ? (
            isEventPast(currentEvent) ? (
              <motion.div
                key="dancer-past-closed"
                initial={{ opacity: 0, scale: 0.98 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0 }}
                className="bg-slate-900 border border-slate-800 rounded-3xl p-8 text-center max-w-xl mx-auto space-y-6 my-10 relative overflow-hidden"
              >
                <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-yellow-500 via-pink-500 to-red-500" />
                
                <div className="w-16 h-16 rounded-full bg-slate-950 border border-brand-yellow/30 flex items-center justify-center text-slate-400 mx-auto">
                  <Lock className="w-6 h-6 text-brand-yellow animate-pulse" />
                </div>

                <div className="space-y-2">
                  <span className="text-[10px] font-black tracking-widest uppercase text-brand-yellow bg-brand-yellow/10 border border-brand-yellow/20 px-3.5 py-1.5 rounded-full">
                    Song Requests Closed
                  </span>
                  <h3 className="text-xl font-black text-white mt-4">
                    The Current Event has Ended
                  </h3>
                  <p className="text-xs text-slate-400 leading-relaxed max-w-md mx-auto">
                    This event is now over. Song request submissions and voting are closed for this session. Please stay tuned for our next exciting event!
                  </p>
                  <p className="text-[11px] font-bold text-slate-500 leading-relaxed max-w-md mx-auto">
                    กรุณาติดตามเพจและข่าวสารงานบ่อยๆ ขอบคุณที่มาร่วมสนุกสุ่มเต้นกันในงานนี้นะครับ!
                  </p>
                </div>

                <div className="pt-2">
                  <span className="inline-flex items-center gap-1.5 text-xs text-slate-400 bg-slate-950 border border-slate-850 px-3.5 py-2.5 rounded-xl">
                    <span className="h-1.5 w-1.5 bg-brand-yellow rounded-full animate-ping" />
                    Stay tuned for updates • @Bangkok.RandomDance
                  </span>
                </div>
              </motion.div>
            ) : (
              /* DANCER (USER) INTERACTIVE DECK */
              <motion.div
                key="dancer-panel"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.15 }}
                className="space-y-4"
                id="dancer-dancefloor-view"
              >
              {/* MOBILE/TABLET RESPONSIVE TABS Swapper - only visible on small screens (< lg) */}
              <div className="lg:hidden flex items-center bg-slate-900/90 p-1.5 rounded-2xl border border-slate-800 sticky top-0 z-30 backdrop-blur-md gap-1">
                <button
                  type="button"
                  onClick={() => setMobileDancerTab('playlist')}
                  className={`flex-1 py-2 px-2.5 rounded-xl text-[10px] font-black tracking-wider uppercase flex items-center justify-center gap-1.5 transition ${
                    mobileDancerTab === 'playlist'
                      ? 'bg-brand-yellow text-slate-950 font-black shadow-md shadow-brand-yellow/10'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <TrendingUp className="w-3.5 h-3.5" />
                  <span>Playlist</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMobileDancerTab('request')}
                  className={`flex-1 py-2 px-2.5 rounded-xl text-[10px] font-black tracking-wider uppercase flex items-center justify-center gap-1.5 transition ${
                    mobileDancerTab === 'request'
                      ? 'bg-brand-yellow text-slate-950 font-black shadow-md shadow-brand-yellow/10'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Request</span>
                </button>
              </div>

              {/* GRID CONTAINER FOR MEDIUM/DESKTOP AND FALLBACK */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                {/* LEFT COLUMN: CONTAINER WRAPPER */}
                <div className={`space-y-6 lg:col-span-5 ${mobileDancerTab === 'request' ? 'block' : 'hidden lg:block'}`}>
                  {/* STANDARD SUBMISSION FORM */}
                  <div className={`bg-slate-900 border border-slate-800 rounded-2xl p-5 relative overflow-hidden ${mobileDancerTab === 'request' ? 'block' : 'hidden lg:block'}`} id="dancer-request-panel">
                    {/* Glassmorphic Lock Overlay for Request Phase Locked */}
                    {userRole === 'user' && isRequestPhaseLocked && (
                      <div className="absolute inset-0 z-30 backdrop-blur-md bg-slate-950/75 flex flex-col items-center justify-center text-center p-6 border border-slate-800/85">
                        <motion.div
                          initial={{ scale: 0.95, opacity: 0 }}
                          animate={{ scale: 1, opacity: 1 }}
                          className="space-y-4 max-w-xs flex flex-col items-center"
                        >
                          <div className="w-12 h-12 rounded-full bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400 shadow-[0_0_20px_rgba(245,158,11,0.15)] animate-pulse">
                            <Lock className="w-5 h-5 text-brand-yellow" />
                          </div>
                          <div className="space-y-2">
                            <h4 className="text-xs font-black text-amber-400 uppercase tracking-widest flex items-center gap-1.5 justify-center">
                              <Lock className="w-3.5 h-3.5" />
                              <span>PREPARING PLAYLIST</span>
                            </h4>
                            <p className="text-[11px] text-slate-300 leading-relaxed font-semibold">
                              ปิดระบบรีบรีเควสเพลงแล้ว ขณะนี้ทีมงานบางกอกฯ กำลังจัดเตรียมความสนุกให้กับทุกท่านอยู่
                            </p>
                            <p className="text-[9px] text-slate-500 uppercase tracking-wider font-mono">
                              ทีมงาน Bangkok Random Dance  : บางกอกระบำสุ่ม
                            </p>
                          </div>
                        </motion.div>
                      </div>
                    )}

                    <div className="absolute top-0 left-0 w-[4px] bg-gradient-to-b from-red-500 via-yellow-400 to-blue-500 h-full" />
                  
                    <h3 className="text-sm font-black text-white flex items-center gap-2 mb-1">
                    <span className="px-1 py-0.2 rounded bg-brand-yellow text-slate-950 text-[9px] font-black uppercase">REQUEST</span>
                    Song Request
                  </h3>
                  <p className="text-[11px] text-slate-455 leading-relaxed mb-4">
                    แนะนำเพลงที่ชอบ และท่อนที่ใช่ กันเข้ามาได้เลย หากว่าไม่แน่ใจว่ามีคนเคยขอหรือยัง ให้ลองพิมพ์เสริชเพื่อค้นหาและโหวตที่ด้านข้างเอานะ
                  </p>

                  {userRole === 'user' && isActiveEventPast ? (
                    <div className="py-8 px-4 flex flex-col items-center justify-center text-center space-y-4 bg-slate-950/60 rounded-xl border border-slate-800/60 my-2">
                      <div className="w-12 h-12 rounded-full bg-slate-900 border border-slate-800 flex items-center justify-center text-slate-450">
                        <Lock className="w-5 h-5 text-brand-yellow" />
                      </div>
                      <div className="space-y-1.5">
                        <h4 className="text-xs font-black text-white uppercase tracking-wider">
                          Song Request Closed
                        </h4>
                        <p className="text-[11px] text-slate-400 max-w-xs leading-relaxed mx-auto">
                          This event has already ended. Song request submissions are now closed for this session. Stay tuned for our future events!
                        </p>
                      </div>
                    </div>
                  ) : !currentUser ? (
                    <div className="py-8 px-4 flex flex-col items-center justify-center text-center space-y-4 bg-slate-950/50 rounded-xl border border-slate-800/60 my-2">
                      <div className="w-12 h-12 rounded-full bg-slate-900 border border-slate-800/80 flex items-center justify-center">
                        <LogIn className="w-5 h-5 text-brand-yellow animate-pulse" />
                      </div>
                      <div className="space-y-1.5">
                        <h4 className="text-xs font-black text-white uppercase tracking-wider">
                          Sign In Required
                        </h4>
                        <p className="text-[11px] text-slate-400 max-w-xs leading-relaxed mx-auto">
                          Please sign in with Google to send song requests or vote!
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowRoleSelector(true)}
                        className="w-full py-2.5 px-4 rounded-xl bg-brand-yellow text-slate-950 hover:brightness-110 active:scale-98 transition font-black text-xs uppercase flex items-center justify-center gap-1.5 shadow-sm shadow-brand-yellow/20 cursor-pointer"
                      >
                        <LogIn className="w-3.5 h-3.5" />
                        <span>Sign In with Google</span>
                      </button>

                      {/* In-app browser helpful hint */}
                      <div className="bg-amber-500/10 border border-amber-500/20 rounded-xl p-3 text-left space-y-1">
                        <p className="text-[10px] font-black text-amber-400 uppercase tracking-wider flex items-center gap-1">
                          <Instagram className="w-3 h-3 shrink-0" />
                          <span>เปิดทาง LINE / IG หรือเปล่า?</span>
                        </p>
                        <p className="text-[9px] text-slate-350 leading-relaxed">
                          หากล็อกอิน Google ไม่ผ่าน ให้กดปุ่มจุดสามจุด <span className="font-extrabold">(...)</span> หรือแชร์ แล้วเลือกปุ่ม <span className="underline">"เปิดใน Safari / Open in Chrome"</span> เพื่อล็อกอินได้อย่างราบรื่นครับ!
                        </p>
                      </div>
                    </div>
                  ) : (
                    <form onSubmit={handleRequestSubmit} className="space-y-4">
                      {/* Title field */}
                      <div>
                        <label className="block text-[10px] font-black text-slate-300 uppercase tracking-wider mb-1">
                          Song Title / Track Name <span className="text-brand-yellow">*</span>
                        </label>
                        <input
                          type="text"
                          value={newTitle}
                          onChange={(e) => setNewTitle(e.target.value)}
                          placeholder="e.g. Super Shy, Dynamite, Love Dive"
                          maxLength={100}
                          required
                          className="w-full bg-slate-950 border border-slate-800 focus:border-brand-yellow rounded-xl px-3.5 py-2.5 text-xs text-white placeholder-slate-650 transition outline-none"
                        />
                      </div>

                      {/* Artist field */}
                      <div>
                        <label className="block text-[10px] font-black text-slate-300 uppercase tracking-wider mb-1">
                          Artist / Group Name <span className="text-brand-yellow">*</span>
                        </label>
                        <input
                          type="text"
                          value={newArtist}
                          onChange={(e) => setNewArtist(e.target.value)}
                          placeholder="e.g. NewJeans, BTS, IVE, aespa"
                          maxLength={100}
                          required
                          className="w-full bg-slate-950 border border-slate-800 focus:border-brand-yellow rounded-xl px-3.5 py-2.5 text-xs text-white placeholder-slate-650 transition outline-none"
                        />
                      </div>

                      {/* 3. Breakdance Toggle Row */}
                      <div>
                        <label className="block text-[10px] font-black text-slate-300 uppercase tracking-wider mb-1">
                          Performance Section <span className="text-slate-500 font-normal">(Optional)</span>
                        </label>
                        <div className="grid grid-cols-3 gap-1.5">
                          {(['Hook 1', 'Hook 2', 'Breakdance'] as const).map((part) => {
                            const isSelected = dancePart === part;
                            return (
                              <button
                                type="button"
                                key={part}
                                onClick={() => setDancePart(dancePart === part ? 'none' : part)}
                                className={`py-1.5 px-2 rounded-lg text-[10px] font-bold text-center border transition-all cursor-pointer ${
                                  isSelected
                                    ? 'bg-brand-yellow text-slate-950 border-brand-yellow font-extrabold shadow-sm shadow-brand-yellow/10'
                                    : 'bg-slate-950 text-slate-400 border-slate-800 hover:border-slate-705'
                                }`}
                              >
                                {part}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* 4. Youtube specific song link & timestamp */}
                      <div className="space-y-2 border-t border-slate-800/60 pt-3">
                        <span className="block text-[10px] font-black text-brand-yellow uppercase tracking-wide">
                          Reference เพิ่มเติมเพื่อความเป๊ะ
                        </span>

                        <div>
                          <label className="block text-[9px] font-bold text-slate-400 mb-0.5">
                            YouTube Video Link
                          </label>
                          <input
                            type="text"
                            value={youtubeUrl}
                            onChange={(e) => setYoutubeUrl(e.target.value)}
                            placeholder="https://www.youtube.com/watch?v=..."
                            className="w-full bg-slate-950 border border-slate-800 focus:border-brand-yellow rounded-lg px-2.5 py-1.5 text-[11px] text-white placeholder-slate-700 transition outline-none"
                          />
                        </div>

                        <div>
                          <label className="block text-[9px] font-bold text-slate-400 mb-0.5">
                            Timestamp (Start - End)
                          </label>
                          <input
                            type="text"
                            value={timestamp}
                            onChange={(e) => setTimestamp(e.target.value)}
                            placeholder="e.g. 1:15 or 0:42"
                            className="w-full bg-slate-950 border border-slate-800 focus:border-brand-yellow rounded-lg px-2.5 py-1.5 text-[11px] text-white placeholder-slate-700 transition outline-none"
                          />
                        </div>
                      </div>

                      {/* Alerts Container */}
                      <AnimatePresence mode="wait">
                        {formError && (
                          <motion.div
                            initial={{ opacity: 0, height: 0 }}
                            animate={{ opacity: 1, height: 'auto' }}
                            exit={{ opacity: 0, height: 0 }}
                            className="p-3 bg-red-950/40 border border-red-500/30 text-red-350 text-[11px] rounded-lg flex items-start gap-1.5 text-left"
                          >
                            <AlertCircle className="w-3.5 h-3.5 mt-0.5 flex-shrink-0 text-red-400" />
                            <span>{formError}</span>
                          </motion.div>
                        )}

                        {successNotification === 'created' && (
                          <motion.div
                            initial={{ opacity: 0, height: 0 }}
                            animate={{ opacity: 1, height: 'auto' }}
                            exit={{ opacity: 0, height: 0 }}
                            className="p-3 bg-emerald-950/40 border border-emerald-500/30 text-emerald-350 text-[11px] rounded-lg flex items-center gap-1.5 text-left"
                          >
                            <PartyPopper className="w-4 h-4 text-emerald-450" />
                            <span>Success! Your song was added and registered.</span>
                          </motion.div>
                        )}

                        {successNotification === 'autovoted' && (
                          <motion.div
                            initial={{ opacity: 0, height: 0 }}
                            animate={{ opacity: 1, height: 'auto' }}
                            exit={{ opacity: 0, height: 0 }}
                            className="p-3 bg-yellow-950/40 border border-yellow-400/30 text-yellow-350 text-[11px] rounded-lg flex items-start gap-1.5 text-left"
                          >
                            <Check className="w-4 h-4 text-yellow-400 mt-0.5 flex-shrink-0" />
                            <div>
                              <p className="font-extrabold text-white">Already in queue!</p>
                              <p className="text-[10px] text-yellow-450/80">
                                We converted your search directly to an upvote to push the choreography forward!
                              </p>
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>

                      <button
                        type="submit"
                        disabled={isSubmitting}
                        className="w-full py-2.5 px-4 rounded-xl bg-brand-yellow text-slate-950 hover:brightness-110 active:scale-98 transition font-black text-xs uppercase flex items-center justify-center gap-1.5 shadow-sm cursor-pointer disabled:opacity-50 shadow-brand-yellow/20"
                      >
                        {isSubmitting ? (
                          <div className="w-3.5 h-3.5 border-2 border-slate-950 border-t-transparent rounded-full animate-spin" />
                        ) : (
                          <>
                            <Plus className="w-3.5 h-3.5" />
                            <span>Submit Song Request</span>
                          </>
                        )}
                      </button>
                    </form>
                  )}

                  {/* LGBTQIA+ Support Box */}
                  <div className="mt-5 pt-4 border-t border-slate-800/80 text-center">
                    <div className="p-3 bg-slate-950 rounded-lg border border-yellow-400/10 text-left">
                      <p className="text-[10px] text-slate-400 flex items-center gap-1 font-semibold">
                        <Heart className="w-3 h-3 text-red-505 fill-red-500 animate-pulse" />
                        <span>เราเชื่อว่าการเต้นคือการแบ่งปัน ดังนั้นถ้าขอแล้วไม่มาเต้นถือเป็นการเบียดเบียนคนอื่นและทำให้คนอื่นเสียโอกาส ไม่น่ารัก เป็นภัยคุกคามในวงการ ไม่เริ่ดนะหนู</span>
                      </p>
                    </div>
                  </div>
                </div>

                {/* PROMOTE POSTER (if instagramUrl exists on spotlight event) */}
                {currentEvent?.instagramUrl && (() => {
                  const igShortcode = getInstagramShortcode(currentEvent.instagramUrl);
                  return (
                    <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 relative overflow-hidden flex flex-col hidden lg:flex" id="promote-instagram-poster">
                      <div className="absolute top-0 left-0 w-[4px] bg-gradient-to-b from-red-500 via-yellow-400 to-blue-500 h-full" />
                      <div className="flex items-center justify-between mb-3">
                        <h4 className="text-xs font-black text-white uppercase tracking-wider flex items-center gap-1.5">
                          <Instagram className="w-4.5 h-4.5 text-brand-yellow" />
                          <span>Promote Poster</span>
                        </h4>
                        <a
                          href={currentEvent.instagramUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="text-[10px] text-brand-yellow hover:underline font-black uppercase tracking-wider"
                        >
                          View Link ↗
                        </a>
                      </div>

                      {igShortcode ? (
                        <div className="relative rounded-xl overflow-hidden bg-slate-950 border border-slate-850 aspect-[4/5] flex items-center justify-center group shadow-lg shadow-black/45">
                          <img
                            src={`https://www.instagram.com/p/${igShortcode}/media/?size=l`}
                            referrerPolicy="no-referrer"
                            alt="Instagram Promotional Poster"
                            className="w-full h-full object-cover select-none group-hover:scale-105 transition-transform duration-300"
                            onError={(e) => {
                              e.currentTarget.src = `https://images.weserv.nl/?url=https://www.instagram.com/p/${igShortcode}/media/?size=l`;
                            }}
                          />
                          <div className="absolute inset-0 bg-gradient-to-t from-slate-950/65 to-transparent pointer-events-none" />
                          <div className="absolute bottom-3 left-3 right-3 text-[10px] text-slate-350 font-black tracking-wide bg-slate-950/75 backdrop-blur-sm p-2 rounded-xl border border-slate-800 truncate flex items-center justify-between">
                            <span className="truncate">IG Code: @{igShortcode}</span>
                            <span className="text-brand-yellow">Instagram</span>
                          </div>
                        </div>
                      ) : (
                        <div className="rounded-xl bg-slate-950 border border-slate-850 py-8 px-4 flex flex-col items-center justify-center text-center">
                          <Instagram className="w-8 h-8 text-slate-700 mb-2" />
                          <p className="text-slate-400 text-xs font-bold font-mono">Instagram Associated Poster</p>
                          <a
                            href={currentEvent.instagramUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="text-[10px] text-brand-yellow hover:underline font-bold mt-1.5"
                          >
                            Open Reference Link ↗
                          </a>
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>

              {/* RIGHT COLUMN: CORE DASHBOARD SONGS FEED */}
              <div className={`lg:col-span-7 space-y-4 ${mobileDancerTab === 'playlist' ? 'block' : 'hidden lg:block'}`} id="voters-feed-dashboard">
                <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 flex flex-col sm:flex-row gap-3 items-start sm:items-center justify-between">
                  <div>
                    <h3 className="text-sm font-black text-white flex items-center gap-1.5">
                      <TrendingUp className="w-4 h-4 text-yellow-400" />
                      <span>Vote & Ranking</span>
                    </h3>
                    <p className="text-[11px] text-slate-450 mt-0.5">
                      ร่วมโหวตเพลงที่อยากเต้นให้อยู่ใน Playlist ได้ที่นี่ เพลงที่ขอจะมารวมกันตรงนี้นะจ๊ะ
                    </p>
                    {lastSyncedAt && (
                      <p className="text-[10px] text-slate-500 mt-1 flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        <span>อัปเดตล่าสุด {new Date(lastSyncedAt).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', second: '2-digit' })} • ซิงก์อัตโนมัติทุก 2 นาที</span>
                      </p>
                    )}
                  </div>

                  {/* Sync & Search controls */}
                  <div className="flex items-center gap-2 w-full sm:w-auto">
                    <button
                      type="button"
                      onClick={refreshSongs}
                      disabled={refreshCooldown > 0 || isRefreshing}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-bold transition whitespace-nowrap ${
                        refreshCooldown > 0 || isRefreshing
                          ? 'bg-slate-950/60 border-slate-850 text-slate-500 cursor-not-allowed'
                          : 'bg-slate-950 border-slate-800 hover:border-brand-yellow/50 text-brand-yellow hover:text-white cursor-pointer'
                      }`}
                      title="ดึงผลโหวตล่าสุด (มี Cooldown 10 วินาทีเพื่อลดโหลดระบบ)"
                      id="dancer-sync-votes-btn"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
                      <span>{isRefreshing ? 'กำลังซิงก์...' : refreshCooldown > 0 ? `รอ ${refreshCooldown}s` : 'อัปเดตผล'}</span>
                    </button>

                    {/* Search field */}
                    <div className="relative flex-1 sm:w-48">
                      <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-500" />
                      <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Search title, artist..."
                        className="w-full bg-slate-950 border border-slate-805 rounded-lg pl-8 pr-2.5 py-1 text-xs text-white placeholder-slate-600 transition outline-none"
                      />
                    </div>
                  </div>
                </div>

                {/* Loading state indicator */}
                {loading ? (
                  <div className="py-16 text-center space-y-2 bg-slate-900/10 border border-slate-900 rounded-2xl">
                    <div className="w-7 h-7 border-2 border-yellow-400 border-t-transparent rounded-full animate-spin mx-auto" />
                    <p className="text-xs text-slate-500">Syncing live dance playlist...</p>
                  </div>
                ) : queryFilteredRequests.filter(r => r.status !== 'rejected').length === 0 ? (
                  <div className="py-20 text-center bg-slate-900 p-6 rounded-2xl border border-slate-800">
                    <Music className="w-8 h-8 text-slate-700 mx-auto mb-2" />
                    <h4 className="text-xs font-bold text-slate-300">No matching requests found</h4>
                    <p className="text-[11px] text-slate-550 max-w-xs mx-auto mt-0.5">
                      Use the submission panel on the left to register your target choreography request first!
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {queryFilteredRequests
                      .filter(r => r.status !== 'rejected')
                      .map((req, index) => {
                        const hasVoted = votedSongIds.includes(req.id);
                        const isTop1 = index === 0;
                        const isTop2 = index === 1;
                        const isTop3 = index === 2;

                        const cardContent = (
                          <div className="flex items-start gap-3 truncate w-full">
                            {/* Position */}
                            {isTop1 ? (
                              <div className="mt-0.5 flex-shrink-0 font-mono text-[10px] font-black w-6 h-6 rounded-lg bg-gradient-to-br from-yellow-300 via-amber-400 to-yellow-600 border border-amber-200 flex items-center justify-center text-slate-950 shadow shadow-amber-400/50 animate-bounce" title="Rank #1 (Champion)">
                                #1
                              </div>
                            ) : isTop2 ? (
                              <div className="mt-0.5 flex-shrink-0 font-mono text-[10px] font-black w-6 h-6 rounded-lg bg-gradient-to-br from-slate-100 via-slate-300 to-slate-500 border border-slate-200 flex items-center justify-center text-slate-950 shadow" title="Rank #2 (Silver)">
                                #2
                              </div>
                            ) : isTop3 ? (
                              <div className="mt-0.5 flex-shrink-0 font-mono text-[10px] font-black w-6 h-6 rounded-lg bg-gradient-to-br from-amber-600 to-amber-800 border border-amber-500 flex items-center justify-center text-white shadow" title="Rank #3 (Bronze)">
                                #3
                              </div>
                            ) : (
                              <div className="mt-0.5 flex-shrink-0 font-mono text-[11px] font-black w-6 h-6 rounded-lg bg-slate-950 border border-slate-800 flex items-center justify-center text-slate-400">
                                #{index + 1}
                              </div>
                            )}

                            <div className="truncate flex-1">
                              <div className="flex flex-wrap items-center gap-2 mb-1">
                                <h4 className="text-xs sm:text-sm font-bold text-white group-hover:text-yellow-400 transition truncate max-w-sm">
                                  {req.title}
                                </h4>
                                {req.dancePart && req.dancePart !== 'none' && (
                                  <span className="px-2 py-0.5 text-[9px] font-black bg-brand-yellow text-slate-950 rounded uppercase shadow shadow-brand-yellow/50">
                                    🎯 {req.dancePart}
                                  </span>
                                )}
                              </div>
                              <p className="text-[11px] text-slate-350 font-medium truncate">
                                {req.artist}
                              </p>

                              {/* Dynamic badges */}
                              <div className="flex flex-wrap items-center gap-1.5 mt-2">
                                {req.youtubeUrl && (
                                  <a
                                    href={req.youtubeUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="inline-flex items-center gap-0.5 text-[9px] font-bold text-blue-400 hover:text-blue-300 bg-blue-500/10 px-1.5 py-0.5 rounded border border-blue-550/20"
                                    title="Open YouTube video"
                                    onClick={(e) => e.stopPropagation()}
                                  >
                                    <Link className="w-2.5 h-2.5" />
                                    <span>YouTube Link</span>
                                    {req.timestamp && <span className="text-slate-500 ml-0.5">({req.timestamp})</span>}
                                  </a>
                                )}
                              </div>
                            </div>
                          </div>
                        );

                        const isVotingLocked = isRequestPhaseLocked && userRole === 'user';
                        const deviceConflict = isSongVotedByOtherAccountOnDevice(
                          req.id,
                          currentUser?.uid,
                          req.voters,
                          req.voterUids,
                          req.voterDevices
                        );
                        const voteButton = (
                          <div className="flex-shrink-0 min-w-[70px] text-right z-10">
                            {isVotingLocked ? (
                              <div
                                className="px-3 py-1.5 rounded-lg bg-slate-950/40 border border-slate-900/60 text-slate-500 text-xs transition flex flex-col items-center justify-center min-w-[75px] w-full select-none"
                                title="Voting is currently closed for this phase of the event."
                              >
                                <span className="flex items-center gap-1 font-mono text-[11px] font-black">
                                  <Lock className="w-3 h-3 text-slate-500" />
                                  <span>{req.votesCount}</span>
                                </span>
                                <span className="text-[8px] font-black uppercase mt-0.5 text-slate-650 tracking-wider">Locked</span>
                              </div>
                            ) : hasVoted ? (
                              <button
                                onClick={() => handleSongUnvoteAction(req.id)}
                                className="group/voted px-3 py-1.5 rounded-lg bg-slate-950 border border-brand-yellow/30 text-brand-yellow text-xs transition duration-200 cursor-pointer flex flex-col items-center justify-center min-w-[75px] hover:bg-red-500/10 hover:border-red-500/30 hover:text-red-400 w-full"
                                title="Unvote this track (Click to withdraw your vote)"
                                type="button"
                              >
                                <span className="flex items-center gap-1 font-black">
                                  <Check className="w-3.5 h-3.5 block group-hover/voted:hidden text-brand-yellow" />
                                  <X className="w-3.5 h-3.5 hidden group-hover/voted:block text-red-400" />
                                  <span>{req.votesCount}</span>
                                </span>
                                <span className="text-[8px] font-black uppercase mt-0.5 block group-hover/voted:hidden text-brand-yellow/70">Voted</span>
                                <span className="text-[8px] font-black uppercase mt-0.5 hidden group-hover/voted:block text-red-400/80">Unvote</span>
                              </button>
                            ) : deviceConflict.hasConflict ? (
                              <button
                                onClick={() => handleSongUpvoteAction(req.id)}
                                className="px-3 py-1.5 rounded-lg bg-slate-950 border border-amber-500/50 hover:border-amber-400 text-amber-400 text-xs transition duration-200 cursor-pointer flex flex-col items-center justify-center min-w-[75px] w-full group/conflict shadow-sm shadow-amber-500/10"
                                title={`Device Locked: This device has already voted for this track under "${deviceConflict.accountName}". Click to view anti-cheat details.`}
                                type="button"
                              >
                                <span className="flex items-center gap-1 font-black">
                                  <ShieldAlert className="w-3.5 h-3.5 text-amber-400 group-hover/conflict:scale-110 transition" />
                                  <span>{req.votesCount}</span>
                                </span>
                                <span className="text-[7.5px] font-black uppercase mt-0.5 text-amber-400/90 tracking-tight">Device Locked</span>
                              </button>
                            ) : (
                              <button
                                onClick={() => handleSongUpvoteAction(req.id)}
                                className="px-3 py-1.5 rounded-lg bg-brand-yellow hover:scale-105 active:scale-95 text-slate-950 font-black text-xs transition cursor-pointer flex items-center gap-1 justify-center w-full shadow-sm shadow-brand-yellow/10"
                                title="Add upvote to this track recommendation"
                              >
                                <ThumbsUp className="w-3 h-3" />
                                <span>{req.votesCount}</span>
                              </button>
                            )}
                          </div>
                        );

                        if (isTop1) {
                          return (
                            <div key={req.id} className="p-[2.5px] rounded-xl bg-gradient-to-r from-pink-500 via-amber-400 via-teal-400 via-indigo-500 to-pink-500 bg-[length:200%_auto] animate-pulse shadow-[0_0_15px_rgba(236,72,153,0.25)]">
                              <div className="group bg-slate-900 p-4 rounded-[10px] flex items-center justify-between gap-3 text-left w-full hover:bg-slate-900/90 transition-all">
                                {cardContent}
                                {voteButton}
                              </div>
                            </div>
                          );
                        } else if (isTop2) {
                          return (
                            <div key={req.id} className="p-[1.5px] rounded-xl bg-gradient-to-r from-amber-400 via-orange-400 via-rose-500 to-indigo-500 shadow-[0_0_11px_rgba(245,158,11,0.18)]">
                              <div className="group bg-slate-900 p-4 rounded-[10.5px] flex items-center justify-between gap-3 text-left w-full hover:bg-slate-900/90 transition-all">
                                {cardContent}
                                {voteButton}
                              </div>
                            </div>
                          );
                        } else if (isTop3) {
                          return (
                            <div key={req.id} className="p-[1px] rounded-xl bg-gradient-to-r from-blue-400 via-teal-400 to-emerald-400 shadow-[0_0_8px_rgba(56,189,248,0.12)]">
                              <div className="group bg-slate-900 p-4 rounded-[11px] flex items-center justify-between gap-3 text-left w-full hover:bg-slate-900/90 transition-all">
                                {cardContent}
                                {voteButton}
                              </div>
                            </div>
                          );
                        }

                        return (
                          <div
                            key={req.id}
                            className="group bg-slate-900/70 p-4 rounded-xl border border-slate-800 hover:border-slate-700 transition-all flex items-center justify-between gap-3 text-left"
                            id={`request-${req.id}`}
                          >
                            {cardContent}
                            {voteButton}
                          </div>
                        );
                      })}
                  </div>
                )}
              </div>

            </div> {/* Closing grid container */}

            {/* STANDALONE POSTER AT THE BOTTOM FOR MOBILE & TABLET */}
            {currentEvent?.instagramUrl && (() => {
              const igShortcode = getInstagramShortcode(currentEvent.instagramUrl);
              return (
                <div className="block lg:hidden bg-slate-900 border border-slate-800 rounded-2xl p-5 relative overflow-hidden flex flex-col mt-6" id="promote-instagram-poster-mobile">
                  <div className="absolute top-0 left-0 w-[4px] bg-gradient-to-b from-red-500 via-yellow-400 to-blue-500 h-full" />
                  <div className="flex items-center justify-between mb-3">
                    <h4 className="text-xs font-black text-white uppercase tracking-wider flex items-center gap-1.5">
                      <Instagram className="w-4.5 h-4.5 text-brand-yellow" />
                      <span>Promote Poster</span>
                    </h4>
                    <a
                      href={currentEvent.instagramUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-[10px] text-brand-yellow hover:underline font-black uppercase tracking-wider"
                    >
                      View Link ↗
                    </a>
                  </div>

                  {igShortcode ? (
                    <div className="relative rounded-xl overflow-hidden bg-slate-950 border border-slate-850 aspect-[4/5] flex items-center justify-center group shadow-lg shadow-black/45">
                      <img
                        src={`https://www.instagram.com/p/${igShortcode}/media/?size=l`}
                        referrerPolicy="no-referrer"
                        alt="Instagram Promotional Poster"
                        className="w-full h-full object-cover select-none group-hover:scale-105 transition-transform duration-300"
                        onError={(e) => {
                          e.currentTarget.src = `https://images.weserv.nl/?url=https://www.instagram.com/p/${igShortcode}/media/?size=l`;
                        }}
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-slate-950/65 to-transparent pointer-events-none" />
                      <div className="absolute bottom-3 left-3 right-3 text-[10px] text-slate-350 font-black tracking-wide bg-slate-950/75 backdrop-blur-sm p-2 rounded-xl border border-slate-800 truncate flex items-center justify-between">
                        <span className="truncate">IG Code: @{igShortcode}</span>
                        <span className="text-brand-yellow">Instagram</span>
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-xl bg-slate-950 border border-slate-850 py-8 px-4 flex flex-col items-center justify-center text-center">
                      <Instagram className="w-8 h-8 text-slate-700 mb-2" />
                      <p className="text-slate-400 text-xs font-bold font-mono">Instagram Associated Poster</p>
                      <a
                        href={currentEvent.instagramUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="text-[10px] text-brand-yellow hover:underline font-bold mt-1.5"
                      >
                        Open Reference Link ↗
                      </a>
                    </div>
                  )}
                </div>
              );
            })()}
          </motion.div>
         )
        ) : (
            
            /* ORGANIZER (ADMIN) VIEW DIRECTIVES */
            <motion.div
              key="organizer-panel"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.15 }}
              className="space-y-6"
              id="organizer-dj-view"
            >
              
              {/* ADMIN MODE BANNER DETAILS */}
              <div className="bg-slate-900 border-2 border-brand-yellow rounded-2xl p-5 relative overflow-hidden shadow-lg">
                <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="inline-flex items-center gap-1 bg-brand-yellow text-slate-950 font-black text-[9px] px-2 py-0.5 rounded-full uppercase">
                      <Crown className="w-3 h-3" />
                      Organizer Board
                    </div>
                    <h3 className="text-base font-extrabold text-white">Organizer Control Board</h3>
                    <p className="text-xs text-slate-400">
                      Manage track playing queues, configure event parameters, and easily moderate recommendations.
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-2 items-center">
                    <button
                      onClick={handleToggleRequestPhase}
                      className={`inline-flex items-center gap-1.5 px-3 py-1 transition text-[10px] uppercase font-black tracking-widest rounded-lg cursor-pointer border ${
                        isRequestPhaseLocked
                          ? 'bg-red-500/10 border-red-500/20 text-red-400 hover:bg-red-500/20'
                          : 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400 hover:bg-emerald-500/20'
                      }`}
                    >
                      {isRequestPhaseLocked ? (
                        <>
                          <Lock className="w-3 h-3 text-red-400" />
                          <span>Request Phase: Ended</span>
                        </>
                      ) : (
                        <>
                          <Unlock className="w-3 h-3 text-emerald-400 animate-pulse" />
                          <span>Request Phase: Active</span>
                        </>
                      )}
                    </button>
                    <button
                      onClick={() => setUserRole('user')}
                      className="px-2.5 py-1 rounded bg-brand-yellow hover:brightness-110 text-slate-950 font-black transition text-[10px] cursor-pointer"
                    >
                      Return to Fan Hub
                    </button>
                  </div>
                </div>
              </div>

              {/* SCHEDULE EVENT CREATION PORTLET */}
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 relative overflow-hidden" id="creator-event-form">
                <div className="absolute top-0 left-0 w-[4px] bg-gradient-to-b from-red-500 via-yellow-400 to-blue-500 h-full" />
                <h3 className="text-xs font-black text-white uppercase tracking-wider flex items-center gap-2 mb-1">
                  <Calendar className="w-4 h-4 text-brand-yellow" />
                  <span>Create / Schedule Next Event Space</span>
                </h3>
                <p className="text-[11px] text-slate-400 mb-4 leading-relaxed">
                  Every unique event handles its own isolated group of requests and ratings. Creating a new event will register it instantly into the live focus database pool.
                </p>

                <form onSubmit={handleCreateEvent} className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                  <div className="space-y-1 md:col-span-6 lg:col-span-4">
                    <label className="block text-[10px] font-black text-slate-400 uppercase tracking-wider">
                      Event Name <span className="text-brand-yellow">*</span>
                    </label>
                    <input
                      type="text"
                      value={newEventName}
                      onChange={(e) => setNewEventName(e.target.value)}
                      placeholder="e.g. Autumn PRIDE Random Dance"
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white placeholder-slate-700 outline-none focus:border-brand-yellow transition"
                      required
                    />
                  </div>
                  
                  <div className="space-y-1 md:col-span-6 lg:col-span-4">
                    <label className="block text-[10px] font-black text-slate-400 uppercase tracking-wider">
                      Place / Location <span className="text-brand-yellow">*</span>
                    </label>
                    <input
                      type="text"
                      value={newEventPlace}
                      onChange={(e) => setNewEventPlace(e.target.value)}
                      placeholder="e.g. Hongdae Walkway Plaza"
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white placeholder-slate-700 outline-none focus:border-brand-yellow transition"
                      required
                    />
                  </div>

                  <div className="space-y-1 md:col-span-4 lg:col-span-2">
                    <label className="block text-[10px] font-black text-slate-400 uppercase tracking-wider">
                      Date <span className="text-brand-yellow">*</span>
                    </label>
                    <input
                      type="date"
                      value={newEventDate}
                      onChange={(e) => setNewEventDate(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-brand-yellow transition [color-scheme:dark]"
                      required
                    />
                  </div>

                  <div className="space-y-1 md:col-span-4 lg:col-span-1">
                    <label className="block text-[10px] font-black text-slate-400 uppercase tracking-wider">
                      Start <span className="text-brand-yellow">*</span>
                    </label>
                    <input
                      type="time"
                      value={newEventStartTime}
                      onChange={(e) => setNewEventStartTime(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-brand-yellow transition [color-scheme:dark]"
                      required
                    />
                  </div>

                  <div className="space-y-1 md:col-span-4 lg:col-span-1">
                    <label className="block text-[10px] font-black text-slate-400 uppercase tracking-wider">
                      End <span className="text-slate-500 font-normal">(Opt)</span>
                    </label>
                    <input
                      type="time"
                      value={newEventEndTime}
                      onChange={(e) => setNewEventEndTime(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-brand-yellow transition [color-scheme:dark]"
                    />
                  </div>

                  <div className="space-y-1 md:col-span-8 lg:col-span-10">
                    <label className="block text-[10px] font-black text-slate-400 uppercase tracking-wider">
                      Instagram Link (Optional Poster)
                    </label>
                    <input
                      type="url"
                      value={newEventInstagramUrl}
                      onChange={(e) => setNewEventInstagramUrl(e.target.value)}
                      placeholder="https://www.instagram.com/p/..."
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white placeholder-slate-700 outline-none focus:border-brand-yellow transition"
                    />
                  </div>

                  <div className="md:col-span-4 lg:col-span-2">
                    <button
                      type="submit"
                      className="w-full bg-brand-yellow hover:brightness-110 text-slate-950 font-black text-xs uppercase px-4 py-2.5 rounded-xl transition cursor-pointer flex items-center justify-center gap-1.5 shadow-md shadow-brand-yellow/20"
                    >
                      <Plus className="w-4 h-4" />
                      <span>Create Event</span>
                    </button>
                  </div>
                </form>

                <AnimatePresence>
                  {eventSuccess && (
                    <motion.div
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: 'auto' }}
                      exit={{ opacity: 0, height: 0 }}
                      className="mt-3 text-[11px] text-emerald-400 font-extrabold flex items-center gap-1.5"
                    >
                      <Check className="w-4 h-4" />
                      <span>Event successfully provisioned! Set as the active requests focus point.</span>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              {/* EVENT MANAGER SECTION (Admins only) */}
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 relative overflow-hidden" id="admin-event-manager">
                <div className="absolute top-0 left-0 w-[4px] bg-[#E40303] h-full" />
                <h3 className="text-xs font-black text-white uppercase tracking-wider flex items-center gap-2 mb-1">
                  <Calendar className="w-4 h-4 text-brand-yellow" />
                  <span>Manage Play Spaces & Events</span>
                </h3>
                <p className="text-[11px] text-slate-400 mb-4 leading-relaxed">
                  Click any event row below to select it and instantly toggle the <strong>[Complete Track Backlog]</strong> panel below to view that event's requests. You can also edit details, activate an event globally, or delete them.
                </p>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs text-slate-300">
                    <thead className="bg-slate-950 text-[10px] font-black uppercase text-slate-400 border border-slate-800/50">
                      <tr>
                        <th className="p-2.5 text-center w-8">View</th>
                        <th className="p-2.5">Event Name</th>
                        <th className="p-2.5">Location</th>
                        <th className="p-2.5">Scheduled Date & Time</th>
                        <th className="p-2.5">Status</th>
                        <th className="p-2.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-850">
                      {events.map((ev) => {
                        const isPast = isEventPast(ev);
                        const isLiveFocus = ev.id === activeEventId;
                        const isSelected = ev.id === selectedEventId;
                        return (
                          <tr
                            key={ev.id}
                            onClick={() => setSelectedEventId(ev.id)}
                            className={`transition duration-200 cursor-pointer ${
                              isSelected
                                ? 'bg-slate-900/90 border-l-4 border-l-brand-yellow font-medium text-white shadow-inner'
                                : 'hover:bg-slate-950/60'
                            }`}
                          >
                            <td className="p-2.5 text-center">
                              <input
                                type="radio"
                                name="selectedOrganizerEvent"
                                checked={isSelected}
                                onChange={() => setSelectedEventId(ev.id)}
                                onClick={(e) => e.stopPropagation()}
                                className="accent-brand-yellow cursor-pointer"
                              />
                            </td>
                            <td className="p-2.5 font-bold">
                              {ev.name}
                            </td>
                            <td className="p-2.5 text-slate-350">
                              {ev.place}
                            </td>
                            <td className="p-2.5 text-slate-450 font-mono text-[10px]">
                              {formatEventTime(ev.time)}
                            </td>
                            <td className="p-2.5">
                              <div className="flex flex-col gap-1 items-start">
                                {isLiveFocus && (
                                  <span className="bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 px-2.5 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider">
                                    🎯 Active Live
                                  </span>
                                )}
                                {isSelected && (
                                  <span className="bg-brand-yellow/15 text-brand-yellow border border-brand-yellow/30 px-2.5 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider">
                                    👀 Selected Backlog
                                  </span>
                                )}
                                {!isLiveFocus && isPast && (
                                  <span className="bg-slate-950/80 text-slate-400 border border-slate-800 px-2.5 py-0.5 rounded-full text-[9px] font-bold uppercase tracking-wider">
                                    ⏱️ Past Event
                                  </span>
                                )}
                                {!isLiveFocus && !isPast && (
                                  <span className="bg-blue-500/10 text-blue-400 border border-blue-500/25 px-2.5 py-0.5 rounded-full text-[9px] font-bold uppercase tracking-wider">
                                    📅 Scheduled
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="p-2.5 text-right flex items-center justify-end gap-2" onClick={(e) => e.stopPropagation()}>
                              {ev.id !== activeEventId && (
                                <button
                                  onClick={() => {
                                    handleToggleActiveEvent(ev.id);
                                    setSelectedEventId(ev.id); // Also select backlog when activating
                                  }}
                                  className="text-[9px] font-black uppercase bg-slate-950 border border-slate-800 hover:border-brand-yellow hover:text-white px-2.5 py-1.5 rounded-lg transition cursor-pointer"
                                  title="Change live focus to this event"
                                  type="button"
                                >
                                  Activate
                                </button>
                              )}
                              <button
                                onClick={() => handleOpenEditEvent(ev)}
                                className="text-[9px] font-black uppercase bg-slate-950 border border-slate-800 hover:border-brand-yellow hover:text-white px-2.5 py-1.5 rounded-lg transition flex items-center gap-1 cursor-pointer"
                                title="Edit Event details"
                                type="button"
                              >
                                <Edit className="w-3 h-3 text-brand-yellow" />
                                <span>Edit</span>
                              </button>
                              <button
                                disabled={ev.id === 'event_1'}
                                onClick={() => handleDeleteEvent(ev.id)}
                                className={`text-[9px] font-black uppercase px-2.5 py-1.5 rounded-lg transition flex items-center gap-1 ${
                                  ev.id === 'event_1'
                                    ? 'bg-slate-900 border border-slate-850 text-slate-600 cursor-not-allowed opacity-40'
                                    : 'bg-red-950/25 text-red-400 border border-red-500/15 hover:bg-red-900 hover:text-white cursor-pointer'
                                }`}
                                title={ev.id === 'event_1' ? "Default Event cannot be removed" : "Delete event and its suggestions"}
                                type="button"
                              >
                                <Trash2 className="w-3 h-3" />
                                <span>Delete</span>
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* DJ LIVE METRICS DATABASE BOARD */}
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-4">
                {/* Header Row with Title, Export Button and Search Bar */}
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-3 border-b border-slate-850">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <h4 className="text-xs font-black uppercase tracking-wider text-brand-yellow">
                        Complete Track Backlog & Organizer Tools
                      </h4>
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-bold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20" title="Device Fingerprinting + Multi-Account Anti-Cheat Lock Active">
                        <ShieldCheck className="w-3 h-3 text-emerald-400" />
                        <span>Anti-Cheat Active</span>
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400">
                      Total list includes <span className="text-slate-200 font-bold">{requests.length}</span> choreographic suggestions
                      {lastSyncedAt && (
                        <span className="text-slate-500">
                          {' '}• Synced {new Date(lastSyncedAt).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })} (Auto 10m)
                        </span>
                      )}
                    </p>
                  </div>

                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 w-full md:w-auto">
                    <button
                      type="button"
                      onClick={refreshSongs}
                      disabled={refreshCooldown > 0 || isRefreshing}
                      className={`inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold transition whitespace-nowrap ${
                        refreshCooldown > 0 || isRefreshing
                          ? 'bg-slate-950/60 border-slate-850 text-slate-500 cursor-not-allowed'
                          : 'bg-slate-950 hover:bg-slate-800 border-slate-800 hover:border-brand-yellow/50 text-brand-yellow hover:text-white cursor-pointer'
                      }`}
                      title="Sync latest votes & requests now"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
                      <span>{isRefreshing ? 'Syncing...' : refreshCooldown > 0 ? `Wait ${refreshCooldown}s` : 'Sync Now'}</span>
                    </button>

                    {trashedSongs.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setShowTrashPanel((prev) => !prev)}
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-red-950/30 hover:bg-red-950/60 border border-red-500/30 text-red-300 text-xs font-bold transition cursor-pointer whitespace-nowrap"
                        title="View deleted tracks in Trash & Purge permanently"
                      >
                        <Trash2 className="w-3.5 h-3.5 text-red-400" />
                        <span>Trash ({trashedSongs.length})</span>
                      </button>
                    )}

                    {/* Download Ranked Text File Button */}
                    <button
                      type="button"
                      onClick={handleDownloadRankedTextFile}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-950 hover:bg-slate-800 active:bg-slate-900 border border-slate-800 hover:border-brand-yellow/50 text-brand-yellow hover:text-white text-xs font-bold transition shadow-sm cursor-pointer whitespace-nowrap"
                      title="Download ranked songs in Playlist status as text file (.txt)"
                      id="download-ranked-requests-btn"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download .TXT (Ranked)</span>
                    </button>

                    {/* High Prominence Search Bar */}
                    <div className="relative w-full sm:w-64 md:w-72">
                      <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-brand-yellow/60" />
                      <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Search title, artist, dancer group..."
                        className="w-full bg-slate-950 border border-slate-805 rounded-xl pl-9 pr-3 py-1.5 text-xs text-white placeholder-slate-500 transition outline-none focus:border-brand-yellow/50 focus:ring-1 focus:ring-brand-yellow/30"
                      />
                    </div>
                  </div>
                </div>

                {/* Soft-Deleted Trash Management Drawer */}
                {trashedSongs.length > 0 && showTrashPanel && (
                  <div className="bg-red-950/20 border border-red-500/30 rounded-xl p-3.5 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <h5 className="text-xs font-black text-red-300 uppercase tracking-wide flex items-center gap-1.5">
                          <Trash2 className="w-3.5 h-3.5 text-red-400" />
                          <span>Trash Bin ({trashedSongs.length} removed {trashedSongs.length === 1 ? 'track' : 'tracks'})</span>
                        </h5>
                        <p className="text-[10px] text-slate-400 mt-0.5">
                          Tracks here are hidden from Dancer Hub via Delta Sync. You can restore them or permanently purge them from Firestore.
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={isPurgingTrash}
                        onClick={handlePurgeTrashedSongs}
                        className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white font-black text-[10px] uppercase tracking-wide transition cursor-pointer flex items-center gap-1.5 self-start sm:self-auto"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>{isPurgingTrash ? 'Purging...' : `Purge Trash (${trashedSongs.length})`}</span>
                      </button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-48 overflow-y-auto pr-1">
                      {trashedSongs.map((item) => (
                        <div key={item.id} className="bg-slate-950/80 border border-slate-800 rounded-lg p-2 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-[11px] font-bold text-slate-200 truncate">{item.title}</p>
                            <p className="text-[9px] text-slate-400 truncate">{item.artist} • {item.votesCount} votes</p>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleAdminStatusUpdate(item.id, 'pending')}
                            className="px-2 py-1 rounded bg-slate-800 hover:bg-emerald-500/20 text-emerald-400 border border-emerald-500/20 text-[9px] font-bold cursor-pointer flex-shrink-0 transition"
                          >
                            Restore
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Sub-Control Row with View Mode Toggles & Stats */}
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pt-1">
                  {/* View mode toggle */}
                  <div className="flex flex-wrap items-center bg-slate-950 border border-slate-850 p-1 rounded-xl text-[10px] font-bold gap-1 w-full lg:w-auto no-scrollbar">
                    <button
                      onClick={() => setOrganizerViewMode('ranked')}
                      className={`flex-1 lg:flex-none px-3 py-1.5 rounded-lg transition whitespace-nowrap cursor-pointer select-none text-center ${
                        organizerViewMode === 'ranked'
                          ? 'bg-brand-yellow text-slate-950 font-black'
                          : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900/40'
                      }`}
                      type="button"
                    >
                      📊 Ranked List
                    </button>
                    <button
                      onClick={() => setOrganizerViewMode('grouped')}
                      className={`flex-1 lg:flex-none px-3 py-1.5 rounded-lg transition whitespace-nowrap cursor-pointer select-none text-center ${
                        organizerViewMode === 'grouped'
                          ? 'bg-brand-yellow text-slate-950 font-black'
                          : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900/40'
                      }`}
                      type="button"
                    >
                      👥 By Requester ({groupedByRequesterRequests.length})
                    </button>
                    <button
                      onClick={() => setOrganizerViewMode('voter')}
                      className={`flex-1 lg:flex-none px-3 py-1.5 rounded-lg transition whitespace-nowrap cursor-pointer select-none text-center ${
                        organizerViewMode === 'voter'
                          ? 'bg-brand-yellow text-slate-950 font-black'
                          : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900/40'
                      }`}
                      type="button"
                    >
                      🗳️ By Voter ({estimatedUniqueVoterCount})
                    </button>
                    <button
                      onClick={() => setOrganizerViewMode('artist')}
                      className={`flex-1 lg:flex-none px-3 py-1.5 rounded-lg transition whitespace-nowrap cursor-pointer select-none text-center ${
                        organizerViewMode === 'artist'
                          ? 'bg-brand-yellow text-slate-950 font-black'
                          : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900/40'
                      }`}
                      type="button"
                    >
                      🎤 By Artist ({groupedByArtistRequests.length})
                    </button>
                  </div>

                  {/* Simple live status counts & specific totals */}
                  <div className="flex items-center gap-2 text-[10px] text-slate-400 select-none flex-wrap">
                    {organizerViewMode === 'grouped' && (
                      <span className="px-2.5 py-0.5 rounded-lg bg-brand-yellow/10 border border-brand-yellow/30 text-brand-yellow font-black">
                        Total Requesters: {groupedByRequesterRequests.length}
                      </span>
                    )}
                    {organizerViewMode === 'voter' && (
                      <span className="px-2.5 py-0.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 font-black">
                        Total Voters: {loadingVoterTab ? '...' : groupedByVoterRequests.length}
                      </span>
                    )}
                    {organizerViewMode === 'artist' && (
                      <span className="px-2.5 py-0.5 rounded-lg bg-blue-500/10 border border-blue-500/30 text-blue-400 font-black">
                        Total Artists: {groupedByArtistRequests.length}
                      </span>
                    )}
                    <span className="px-2 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/20 text-emerald-400">
                      Approved: {requests.filter((r) => r.status === 'approved').length}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-purple-500/10 border border-purple-500/20 text-purple-400">
                      Already Played: {requests.filter((r) => r.status === 'played').length}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-amber-500/10 border border-amber-500/20 text-amber-400">
                      Pending: {requests.filter((r) => r.status === 'pending' || !r.status).length}
                    </span>

                    {organizerViewMode !== 'ranked' && (
                      <div className="flex items-center gap-1.5 ml-1 border-l border-slate-800 pl-2">
                        <button
                          onClick={() => {
                            const keys: Record<string, boolean> = {};
                            if (organizerViewMode === 'artist') {
                              groupedByArtistRequests.forEach((g) => {
                                keys[`artist-${g.artistName.toLowerCase()}`] = true;
                              });
                            } else if (organizerViewMode === 'voter') {
                              groupedByVoterRequests.forEach((g) => {
                                keys[`voter-${g.voterId}`] = true;
                              });
                            } else if (organizerViewMode === 'grouped') {
                              groupedByRequesterRequests.forEach((g) => {
                                keys[`requester-${g.creatorEmail}`] = true;
                              });
                            }
                            setExpandedGroups(keys);
                          }}
                          className="px-2 py-1 rounded bg-slate-900 hover:bg-slate-800 active:bg-slate-950 text-slate-300 border border-slate-800 font-extrabold cursor-pointer transition uppercase text-[8px]"
                          title="Unfold all grouping sections"
                          type="button"
                        >
                          📂 Unfold All
                        </button>
                        <button
                          onClick={() => setExpandedGroups({})}
                          className="px-2 py-1 rounded bg-slate-900 hover:bg-slate-800 active:bg-slate-950 text-slate-300 border border-slate-800 font-extrabold cursor-pointer transition uppercase text-[8px]"
                          title="Fold all grouping sections"
                          type="button"
                        >
                          📁 Fold All
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {/* RESPONSIVE MOBILE & TABLET CARD VIEWS */}
                <div className="block lg:hidden space-y-3">
                  {organizerViewMode === 'artist' ? (
                    groupedByArtistRequests.length === 0 ? (
                      <div className="py-8 text-center text-slate-500 bg-slate-950/40 rounded-xl border border-slate-800">
                        No tracks match current inquiry parameters or no artist suggestions exist.
                      </div>
                    ) : (
                      groupedByArtistRequests.map((group) => {
                        const isExpanded = !!expandedGroups[`artist-${group.artistName.toLowerCase()}`];
                        return (
                          <div key={group.artistName} className="bg-slate-950/40 rounded-xl border border-slate-800 overflow-hidden">
                            {/* Group Header */}
                            <div
                              onClick={() => toggleGroup(`artist-${group.artistName.toLowerCase()}`)}
                              className="p-3 bg-slate-950/80 hover:bg-slate-900/60 flex items-center justify-between gap-2 cursor-pointer transition select-none"
                            >
                              <div className="flex items-center gap-2">
                                <div className="w-5 h-5 rounded-full bg-blue-500/10 text-blue-400 border border-blue-500/20 flex items-center justify-center text-[10px] font-black">
                                  🎤
                                </div>
                                <div className="text-[11px] font-bold text-white">
                                  {group.artistName}
                                </div>
                              </div>
                              <div className="flex items-center gap-1.5 flex-wrap flex-shrink-0">
                                <span className="px-1.5 py-0.5 rounded bg-blue-500/10 border border-blue-500/20 text-blue-400 text-[8px] font-black uppercase">
                                  {group.songs.length} {group.songs.length === 1 ? 'Track' : 'Tracks'} Suggested
                                </span>
                                <span className="px-1.5 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-[8px] font-black uppercase">
                                  {group.songs.filter(s => s.status === 'approved').length} In Playlist
                                </span>
                                {group.songs.some(s => s.status === 'played') && (
                                  <span className="px-1.5 py-0.5 rounded bg-purple-500/10 border border-purple-500/20 text-purple-400 text-[8px] font-black uppercase">
                                    {group.songs.filter(s => s.status === 'played').length} Played
                                  </span>
                                )}
                                {isExpanded ? (
                                  <ChevronUp className="w-3.5 h-3.5 text-slate-405 text-slate-400 transition-transform" />
                                ) : (
                                  <ChevronDown className="w-3.5 h-3.5 text-slate-405 text-slate-400 transition-transform" />
                                )}
                              </div>
                            </div>

                            {/* Group Songs Accordion content */}
                            {isExpanded && (
                              <div className="divide-y divide-slate-850 border-t border-slate-800 bg-slate-950/20">
                                {group.songs.map((req, miniIdx) => (
                                  <div key={req.id} className="p-3 space-y-2.5">
                                    <div className="flex items-start justify-between gap-2">
                                      <div className="space-y-0.5">
                                        <div className="flex items-center gap-1.5 flex-wrap">
                                          <span className="text-[9px] font-bold text-slate-400">#{miniIdx + 1}</span>
                                          <h5 className="text-xs font-bold text-white leading-tight">{req.title}</h5>
                                        </div>
                                        <p className="text-[10px] text-slate-400">By: {req.creatorName}</p>
                                      </div>
                                      <button
                                        type="button"
                                        onClick={() => setViewingVotersSong(req)}
                                        className="inline-block px-1.5 py-0.5 rounded bg-slate-950 hover:bg-slate-900 border border-slate-850 hover:border-slate-700 text-brand-yellow font-bold text-[10px] flex-shrink-0 cursor-pointer transition uppercase text-[8px]"
                                        title="Click to view voters breakdown"
                                      >
                                        {req.votesCount} {req.votesCount === 1 ? 'vote' : 'votes'}
                                      </button>
                                    </div>

                                    <div className="flex flex-wrap items-center gap-2 text-[10px]">
                                      {req.dancePart && req.dancePart !== 'none' ? (
                                        <span className="px-1.5 py-0.5 rounded bg-brand-yellow/10 text-brand-yellow font-extrabold border border-brand-yellow/20 text-[8px] uppercase">
                                          🎯 {req.dancePart}
                                        </span>
                                      ) : (
                                        <span className="text-slate-500 text-[9px]">No segment spec</span>
                                      )}

                                      {req.youtubeUrl && (
                                        <a
                                          href={req.youtubeUrl}
                                          target="_blank"
                                          rel="noreferrer"
                                          className="inline-flex items-center gap-0.5 text-[9px] text-blue-400 hover:underline"
                                        >
                                          <ExternalLink className="w-2.5 h-2.5" />
                                          <span>Youtube ref {req.timestamp && `(${req.timestamp})`}</span>
                                        </a>
                                      )}
                                    </div>

                                    {/* Actions footer */}
                                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-800">
                                      {req.status === 'played' ? (
                                        <span className="px-1.5 py-0.5 rounded text-[8px] uppercase font-black bg-purple-500/10 text-purple-400 border border-purple-500/20">
                                          Already Played
                                        </span>
                                      ) : req.status === 'approved' ? (
                                        <span className="px-1.5 py-0.5 rounded text-[8px] uppercase font-black bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                                          In Playlist
                                        </span>
                                      ) : (
                                        <span className="px-1.5 py-0.5 rounded text-[8px] uppercase font-black bg-slate-800 text-slate-300 border border-slate-700">
                                          Consider
                                        </span>
                                      )}

                                      <div className="flex gap-1">
                                        {req.status === 'played' ? (
                                          <>
                                            <button
                                              onClick={() => handleAdminStatusUpdate(req.id, 'approved')}
                                              className="px-2 py-1 rounded bg-brand-yellow text-slate-950 text-[9px] font-black transition flex items-center gap-0.5 cursor-pointer"
                                              type="button"
                                            >
                                              <Check className="w-2.5 h-2.5" />
                                              <span>Playlist</span>
                                            </button>
                                            <button
                                              onClick={() => handleAdminStatusUpdate(req.id, 'pending')}
                                              className="px-2 py-1 rounded bg-slate-950 hover:bg-slate-800 text-slate-400 border border-slate-800 text-[9px] font-bold transition flex items-center gap-0.5 cursor-pointer"
                                              type="button"
                                            >
                                              <Clock className="w-2.5 h-2.5" />
                                              <span>Pending</span>
                                            </button>
                                          </>
                                        ) : req.status === 'approved' ? (
                                          <>
                                            <button
                                              onClick={() => handleAdminStatusUpdate(req.id, 'played')}
                                              className="px-2 py-1 rounded bg-purple-600 hover:bg-purple-500 text-white text-[9px] font-black transition flex items-center gap-0.5 cursor-pointer"
                                              type="button"
                                            >
                                              <CheckCircle className="w-2.5 h-2.5" />
                                              <span>Played</span>
                                            </button>
                                            <button
                                              onClick={() => handleAdminStatusUpdate(req.id, 'pending')}
                                              className="px-2 py-1 rounded bg-slate-950 hover:bg-slate-850 text-slate-400 border border-slate-800 text-[9px] font-bold transition flex items-center gap-0.5 cursor-pointer"
                                              type="button"
                                            >
                                              <Clock className="w-2.5 h-2.5" />
                                              <span>Pending</span>
                                            </button>
                                          </>
                                        ) : (
                                          <>
                                            <button
                                              onClick={() => handleAdminStatusUpdate(req.id, 'approved')}
                                              className="px-2 py-1 rounded bg-brand-yellow text-slate-950 text-[9px] font-black transition flex items-center gap-0.5 cursor-pointer"
                                              type="button"
                                            >
                                              <Check className="w-2.5 h-2.5" />
                                              <span>Playlist</span>
                                            </button>
                                            <button
                                              onClick={() => handleAdminStatusUpdate(req.id, 'played')}
                                              className="px-2 py-1 rounded bg-purple-950/60 border border-purple-800 text-[9px] text-purple-300 font-bold transition hover:bg-purple-900 flex items-center gap-0.5 cursor-pointer"
                                              type="button"
                                            >
                                              <CheckCircle className="w-2.5 h-2.5" />
                                              <span>Play</span>
                                            </button>
                                          </>
                                        )}

                                        <button
                                          onClick={() => handleAdminDeleteSource(req.id)}
                                          className="px-2 py-1 rounded bg-slate-950 hover:bg-red-500/20 text-red-400 border border-red-500/25 text-[9px] font-bold transition flex items-center gap-0.5"
                                          type="button"
                                        >
                                          <Trash2 className="w-2.5 h-2.5" />
                                          <span>Delete</span>
                                        </button>
                                      </div>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })
                    )
                  ) : organizerViewMode === 'voter' ? (
                    <div className="space-y-3">
                      {songsNeedingVoterFetch.length > 0 && (
                        <div className="bg-slate-950/70 border border-brand-yellow/30 rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <p className="text-[11px] text-slate-300">
                            พบข้อมูลผู้โหวตที่ยังไม่ได้โหลด <strong className="text-brand-yellow">{songsNeedingVoterFetch.length}</strong> เพลง (กดโหลดเฉพาะเมื่อต้องการตรวจสอบเพื่อประหยัดโควต้า)
                          </p>
                          <button
                            type="button"
                            onClick={handleLoadVoterBreakdown}
                            disabled={loadingVoterTab}
                            className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-brand-yellow text-slate-950 font-black text-[10px] uppercase cursor-pointer disabled:opacity-50"
                          >
                            <RefreshCw className={`w-3 h-3 ${loadingVoterTab ? 'animate-spin' : ''}`} />
                            <span>{loadingVoterTab ? 'กำลังโหลด...' : 'โหลดรายชื่อผู้โหวต'}</span>
                          </button>
                        </div>
                      )}
                      {groupedByVoterRequests.length === 0 ? (
                        <div className="py-8 text-center text-slate-500 bg-slate-950/40 rounded-xl border border-slate-800">
                          {songsNeedingVoterFetch.length > 0
                            ? 'กดปุ่ม "โหลดรายชื่อผู้โหวต" ด้านบนเพื่อดูรายชื่อผู้โหวตทั้งหมด'
                            : 'No tracks match current inquiry parameters or no votes have been cast.'}
                        </div>
                      ) : (
                        groupedByVoterRequests.map((group) => {
                        const isExpanded = !!expandedGroups[`voter-${group.voterId}`];
                        return (
                          <div key={group.voterId} className="bg-slate-950/40 rounded-xl border border-slate-800 overflow-hidden">
                            {/* Group Header */}
                            <div
                              onClick={() => toggleGroup(`voter-${group.voterId}`)}
                              className="p-3 bg-slate-950/80 hover:bg-slate-900/60 flex items-center justify-between gap-2 cursor-pointer transition select-none"
                            >
                              <div className="flex items-center gap-2 font-black">
                                <div className="w-5 h-5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 flex items-center justify-center text-[9px] font-black">
                                  {group.voterName.charAt(0).toUpperCase()}
                                </div>
                                <div className="text-[11px] font-bold text-white">
                                  {group.voterName}{' '}
                                  {group.voterEmail && (
                                    <span className="text-[9px] text-slate-500 font-normal">({group.voterEmail})</span>
                                  )}
                                </div>
                              </div>
                              <div className="flex items-center gap-1.5 flex-shrink-0">
                                <span className="px-1.5 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-[8px] font-black uppercase">
                                  {group.songs.length} voted
                                </span>
                                <span className="px-1.5 py-0.5 rounded bg-blue-500/10 border border-blue-500/20 text-blue-400 text-[8px] font-black uppercase">
                                  {group.songs.filter((s) => s.status === 'approved').length} in playlist
                                </span>
                                {group.songs.some(s => s.status === 'played') && (
                                  <span className="px-1.5 py-0.5 rounded bg-purple-500/10 border border-purple-500/20 text-purple-400 text-[8px] font-black uppercase">
                                    {group.songs.filter((s) => s.status === 'played').length} played
                                  </span>
                                )}
                                {isExpanded ? (
                                  <ChevronUp className="w-3.5 h-3.5 text-slate-400 transition-transform" />
                                ) : (
                                  <ChevronDown className="w-3.5 h-3.5 text-slate-400 transition-transform" />
                                )}
                              </div>
                            </div>

                            {/* Group Songs Accordion content */}
                            {isExpanded && (
                              <div className="divide-y divide-slate-850 border-t border-slate-800 bg-slate-950/20">
                                {group.songs.map((req, miniIdx) => (
                                  <div key={req.id} className="p-3 space-y-2.5">
                                    <div className="flex items-start justify-between gap-2">
                                      <div className="space-y-0.5">
                                        <div className="flex items-center gap-1.5 flex-wrap">
                                          <span className="text-[9px] font-bold text-slate-400">#{miniIdx + 1}</span>
                                          <h5 className="text-xs font-bold text-white leading-tight">{req.title}</h5>
                                        </div>
                                        <p className="text-[10px] text-slate-405 text-slate-400 font-medium">{req.artist}</p>
                                      </div>
                                      <button
                                        type="button"
                                        onClick={() => setViewingVotersSong(req)}
                                        className="inline-block px-1.5 py-0.5 rounded bg-slate-950 hover:bg-slate-900 border border-slate-850 hover:border-slate-700 text-brand-yellow font-bold text-[10px] flex-shrink-0 cursor-pointer transition uppercase text-[8px]"
                                        title="Click to view voters breakdown"
                                      >
                                        {req.votesCount} {req.votesCount === 1 ? 'vote' : 'votes'}
                                      </button>
                                    </div>

                                    <div className="flex flex-wrap items-center gap-2 text-[10px]">
                                      {req.dancePart && req.dancePart !== 'none' ? (
                                        <span className="px-1.5 py-0.5 rounded bg-brand-yellow/10 text-brand-yellow font-extrabold border border-brand-yellow/20 text-[8px] uppercase">
                                          🎯 {req.dancePart}
                                        </span>
                                      ) : (
                                        <span className="text-slate-500 text-[9px]">No segment spec</span>
                                      )}

                                      <span className="text-slate-500 text-[9px]">By: {req.creatorName}</span>

                                      {req.youtubeUrl && (
                                        <a
                                          href={req.youtubeUrl}
                                          target="_blank"
                                          rel="noreferrer"
                                          className="inline-flex items-center gap-0.5 text-[9px] text-blue-400 hover:underline"
                                        >
                                          <ExternalLink className="w-2.5 h-2.5" />
                                          <span>Youtube ref {req.timestamp && `(${req.timestamp})`}</span>
                                        </a>
                                      )}
                                    </div>

                                    {/* Actions footer */}
                                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-800">
                                      {req.status === 'played' ? (
                                        <span className="px-1.5 py-0.5 rounded text-[8px] uppercase font-black bg-purple-500/10 text-purple-400 border border-purple-500/20">
                                          Already Played
                                        </span>
                                      ) : req.status === 'approved' ? (
                                        <span className="px-1.5 py-0.5 rounded text-[8px] uppercase font-black bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                                          In Playlist
                                        </span>
                                      ) : (
                                        <span className="px-1.5 py-0.5 rounded text-[8px] uppercase font-black bg-slate-800 text-slate-300 border border-slate-700">
                                          Consider
                                        </span>
                                      )}

                                      <div className="flex gap-1">
                                        {req.status === 'played' ? (
                                          <>
                                            <button
                                              onClick={() => handleAdminStatusUpdate(req.id, 'approved')}
                                              className="px-2 py-1 rounded bg-brand-yellow text-slate-950 text-[9px] font-black transition flex items-center gap-0.5 cursor-pointer"
                                              type="button"
                                            >
                                              <Check className="w-2.5 h-2.5" />
                                              <span>Playlist</span>
                                            </button>
                                            <button
                                              onClick={() => handleAdminStatusUpdate(req.id, 'pending')}
                                              className="px-2 py-1 rounded bg-slate-950 hover:bg-slate-800 text-slate-400 border border-slate-800 text-[9px] font-bold transition flex items-center gap-0.5 cursor-pointer"
                                              type="button"
                                            >
                                              <Clock className="w-2.5 h-2.5" />
                                              <span>Pending</span>
                                            </button>
                                          </>
                                        ) : req.status === 'approved' ? (
                                          <>
                                            <button
                                              onClick={() => handleAdminStatusUpdate(req.id, 'played')}
                                              className="px-2 py-1 rounded bg-purple-600 hover:bg-purple-500 text-white text-[9px] font-black transition flex items-center gap-0.5 cursor-pointer"
                                              type="button"
                                            >
                                              <CheckCircle className="w-2.5 h-2.5" />
                                              <span>Played</span>
                                            </button>
                                            <button
                                              onClick={() => handleAdminStatusUpdate(req.id, 'pending')}
                                              className="px-2 py-1 rounded bg-slate-950 hover:bg-slate-850 text-slate-400 border border-slate-800 text-[9px] font-bold transition flex items-center gap-0.5 cursor-pointer"
                                              type="button"
                                            >
                                              <Clock className="w-2.5 h-2.5" />
                                              <span>Pending</span>
                                            </button>
                                          </>
                                        ) : (
                                          <>
                                            <button
                                              onClick={() => handleAdminStatusUpdate(req.id, 'approved')}
                                              className="px-2 py-1 rounded bg-brand-yellow text-slate-950 text-[9px] font-black transition flex items-center gap-0.5 cursor-pointer"
                                              type="button"
                                            >
                                              <Check className="w-2.5 h-2.5" />
                                              <span>Playlist</span>
                                            </button>
                                            <button
                                              onClick={() => handleAdminStatusUpdate(req.id, 'played')}
                                              className="px-2 py-1 rounded bg-purple-950/60 border border-purple-800 text-[9px] text-purple-300 font-bold transition hover:bg-purple-900 flex items-center gap-0.5 cursor-pointer"
                                              type="button"
                                            >
                                              <CheckCircle className="w-2.5 h-2.5" />
                                              <span>Play</span>
                                            </button>
                                          </>
                                        )}

                                        <button
                                          onClick={() => handleAdminDeleteSource(req.id)}
                                          className="px-2 py-1 rounded bg-slate-950 hover:bg-red-500/20 text-red-400 border border-red-500/25 text-[9px] font-bold transition flex items-center gap-0.5"
                                          type="button"
                                        >
                                          <Trash2 className="w-2.5 h-2.5" />
                                          <span>Delete</span>
                                        </button>
                                      </div>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })
                      )}
                    </div>
                  ) : organizerViewMode === 'grouped' ? (
                    groupedByRequesterRequests.length === 0 ? (
                      <div className="py-8 text-center text-slate-500 bg-slate-950/40 rounded-xl border border-slate-800">
                        No tracks match current inquiry parameters.
                      </div>
                    ) : (
                      groupedByRequesterRequests.map((group) => {
                        const isExpanded = !!expandedGroups[`requester-${group.creatorEmail}`];
                        return (
                          <div key={group.creatorEmail + group.creatorName} className="bg-slate-950/40 rounded-xl border border-slate-800 overflow-hidden">
                            {/* Group Header */}
                            <div
                              onClick={() => toggleGroup(`requester-${group.creatorEmail}`)}
                              className="p-3 bg-slate-950/80 hover:bg-slate-900/60 flex items-center justify-between gap-2 cursor-pointer transition select-none"
                            >
                              <div className="flex items-center gap-2">
                                <div className="w-5 h-5 rounded-full bg-brand-yellow/10 text-brand-yellow border border-brand-yellow/20 flex items-center justify-center text-[9px] font-black">
                                  {group.creatorName.charAt(0).toUpperCase()}
                                </div>
                                <div className="text-[11px] font-bold text-white">
                                  {group.creatorName} <span className="text-[9px] text-slate-500 font-normal">({group.creatorEmail})</span>
                                </div>
                              </div>
                              <div className="flex items-center gap-1.5 flex-shrink-0">
                                <span className="px-1.5 py-0.5 rounded bg-brand-yellow/10 border border-brand-yellow/20 text-brand-yellow text-[8px] font-black uppercase">
                                  {group.songs.length} requested
                                </span>
                                <span className="px-1.5 py-0.5 rounded bg-blue-500/10 border border-blue-500/20 text-blue-405 text-blue-400 text-[8px] font-black uppercase">
                                  {group.songs.filter((s) => s.status === 'approved').length} in playlist
                                </span>
                                {group.songs.some(s => s.status === 'played') && (
                                  <span className="px-1.5 py-0.5 rounded bg-purple-500/10 border border-purple-500/20 text-purple-400 text-[8px] font-black uppercase">
                                    {group.songs.filter((s) => s.status === 'played').length} played
                                  </span>
                                )}
                                {isExpanded ? (
                                  <ChevronUp className="w-3.5 h-3.5 text-slate-400 transition-transform" />
                                ) : (
                                  <ChevronDown className="w-3.5 h-3.5 text-slate-400 transition-transform" />
                                )}
                              </div>
                            </div>

                            {/* Group Songs Accordion content */}
                            {isExpanded && (
                              <div className="divide-y divide-slate-850 border-t border-slate-800 bg-slate-950/20">
                                {group.songs.map((req, miniIdx) => (
                                  <div key={req.id} className="p-3 space-y-2.5">
                                    <div className="flex items-start justify-between gap-2">
                                      <div className="space-y-0.5">
                                        <div className="flex items-center gap-1.5 flex-wrap">
                                          <span className="text-[9px] font-bold text-slate-400">#{miniIdx + 1}</span>
                                          <h5 className="text-xs font-bold text-white leading-tight">{req.title}</h5>
                                        </div>
                                        <p className="text-[10px] text-slate-405 text-slate-400 font-medium">{req.artist}</p>
                                      </div>
                                      <button
                                        type="button"
                                        onClick={() => setViewingVotersSong(req)}
                                        className="inline-block px-1.5 py-0.5 rounded bg-slate-950 hover:bg-slate-900 border border-slate-850 hover:border-slate-700 text-brand-yellow font-bold text-[10px] flex-shrink-0 cursor-pointer transition uppercase text-[8px]"
                                        title="Click to view voters breakdown"
                                      >
                                        {req.votesCount} {req.votesCount === 1 ? 'vote' : 'votes'}
                                      </button>
                                    </div>

                                    <div className="flex flex-wrap items-center gap-2 text-[10px]">
                                      {req.dancePart && req.dancePart !== 'none' ? (
                                        <span className="px-1.5 py-0.5 rounded bg-brand-yellow/10 text-brand-yellow font-extrabold border border-brand-yellow/20 text-[8px] uppercase">
                                          🎯 {req.dancePart}
                                        </span>
                                      ) : (
                                        <span className="text-slate-500 text-[9px]">No segment spec</span>
                                      )}

                                      {req.youtubeUrl && (
                                        <a
                                          href={req.youtubeUrl}
                                          target="_blank"
                                          rel="noreferrer"
                                          className="inline-flex items-center gap-0.5 text-[9px] text-blue-400 hover:underline"
                                        >
                                          <ExternalLink className="w-2.5 h-2.5" />
                                          <span>Youtube ref {req.timestamp && `(${req.timestamp})`}</span>
                                        </a>
                                      )}
                                    </div>

                                    {/* Actions footer */}
                                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-800">
                                      {req.status === 'played' ? (
                                        <span className="px-1.5 py-0.5 rounded text-[8px] uppercase font-black bg-purple-500/10 text-purple-400 border border-purple-500/20">
                                          Already Played
                                        </span>
                                      ) : req.status === 'approved' ? (
                                        <span className="px-1.5 py-0.5 rounded text-[8px] uppercase font-black bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                                          In Playlist
                                        </span>
                                      ) : (
                                        <span className="px-1.5 py-0.5 rounded text-[8px] uppercase font-black bg-slate-800 text-slate-300 border border-slate-700">
                                          Consider
                                        </span>
                                      )}

                                      <div className="flex gap-1">
                                        {req.status === 'played' ? (
                                          <>
                                            <button
                                              onClick={() => handleAdminStatusUpdate(req.id, 'approved')}
                                              className="px-2 py-1 rounded bg-brand-yellow text-slate-950 text-[9px] font-black transition flex items-center gap-0.5 cursor-pointer"
                                              type="button"
                                            >
                                              <Check className="w-2.5 h-2.5" />
                                              <span>Playlist</span>
                                            </button>
                                            <button
                                              onClick={() => handleAdminStatusUpdate(req.id, 'pending')}
                                              className="px-2 py-1 rounded bg-slate-950 hover:bg-slate-800 text-slate-400 border border-slate-800 text-[9px] font-bold transition flex items-center gap-0.5 cursor-pointer"
                                              type="button"
                                            >
                                              <Clock className="w-2.5 h-2.5" />
                                              <span>Pending</span>
                                            </button>
                                          </>
                                        ) : req.status === 'approved' ? (
                                          <>
                                            <button
                                              onClick={() => handleAdminStatusUpdate(req.id, 'played')}
                                              className="px-2 py-1 rounded bg-purple-600 hover:bg-purple-500 text-white text-[9px] font-black transition flex items-center gap-0.5 cursor-pointer"
                                              type="button"
                                            >
                                              <CheckCircle className="w-2.5 h-2.5" />
                                              <span>Played</span>
                                            </button>
                                            <button
                                              onClick={() => handleAdminStatusUpdate(req.id, 'pending')}
                                              className="px-2 py-1 rounded bg-slate-950 hover:bg-slate-850 text-slate-400 border border-slate-800 text-[9px] font-bold transition flex items-center gap-0.5 cursor-pointer"
                                              type="button"
                                            >
                                              <Clock className="w-2.5 h-2.5" />
                                              <span>Pending</span>
                                            </button>
                                          </>
                                        ) : (
                                          <>
                                            <button
                                              onClick={() => handleAdminStatusUpdate(req.id, 'approved')}
                                              className="px-2 py-1 rounded bg-brand-yellow text-slate-950 text-[9px] font-black transition flex items-center gap-0.5 cursor-pointer"
                                              type="button"
                                            >
                                              <Check className="w-2.5 h-2.5" />
                                              <span>Playlist</span>
                                            </button>
                                            <button
                                              onClick={() => handleAdminStatusUpdate(req.id, 'played')}
                                              className="px-2 py-1 rounded bg-purple-950/60 border border-purple-800 text-[9px] text-purple-300 font-bold transition hover:bg-purple-900 flex items-center gap-0.5 cursor-pointer"
                                              type="button"
                                            >
                                              <CheckCircle className="w-2.5 h-2.5" />
                                              <span>Play</span>
                                            </button>
                                          </>
                                        )}

                                        <button
                                          onClick={() => handleAdminDeleteSource(req.id)}
                                          className="px-2 py-1 rounded bg-slate-950 hover:bg-red-500/20 text-red-405 text-red-400 border border-red-500/25 text-[9px] font-bold transition flex items-center gap-0.5"
                                          type="button"
                                        >
                                          <Trash2 className="w-2.5 h-2.5" />
                                          <span>Delete</span>
                                        </button>
                                      </div>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })
                    )
                  ) : (
                    queryFilteredRequests.length === 0 ? (
                      <div className="py-8 text-center text-slate-500 bg-slate-950/40 rounded-xl border border-slate-800">
                        No tracks match current inquiry parameters.
                      </div>
                    ) : (
                      queryFilteredRequests.map((req, index) => (
                        <div key={req.id} className="bg-slate-950/40 p-3 rounded-xl border border-slate-800 space-y-2.5">
                          <div className="flex items-start justify-between gap-2">
                            <div className="space-y-0.5">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="text-[10px] font-bold text-brand-yellow">#{index + 1}</span>
                                <h5 className="text-xs font-bold text-white leading-tight">{req.title}</h5>
                              </div>
                              <p className="text-[10px] text-slate-400 font-medium">{req.artist}</p>
                            </div>
                            <button type="button" onClick={() => setViewingVotersSong(req)} className="inline-block px-1.5 py-0.5 rounded bg-slate-950 hover:bg-slate-900 border border-slate-850 hover:border-slate-700 text-brand-yellow hover:text-yellow-350 font-bold text-[10px] flex-shrink-0 cursor-pointer transition uppercase text-[8px]" title="Click to view voters breakdown">
                              {req.votesCount} {req.votesCount === 1 ? 'vote' : 'votes'}
                            </button>
                          </div>

                          <div className="grid grid-cols-2 gap-2 text-[9px] text-slate-450 bg-slate-950/60 p-1.5 rounded border border-slate-850/45">
                            <div>
                              <span className="block text-[8px] text-slate-500 font-semibold uppercase">Segment</span>
                              {req.dancePart && req.dancePart !== 'none' ? (
                                <span className="text-brand-yellow font-bold uppercase">{req.dancePart}</span>
                              ) : (
                                <span className="text-slate-500">Not specified</span>
                              )}
                            </div>
                            <div>
                              <span className="block text-[8px] text-slate-500 font-semibold uppercase">By Dancer</span>
                              <span className="truncate block max-w-full text-slate-350" title={req.creatorEmail}>{req.creatorName}</span>
                            </div>
                          </div>

                          {(() => {
                            const mergedVoters = getMergedVotersForSong(req);
                            if (mergedVoters.length === 0) return null;
                            return (
                              <div className="bg-slate-950/45 p-2 rounded-lg border border-slate-850 text-[9px] space-y-1">
                                <span className="block text-[8px] text-slate-505 font-black uppercase tracking-wider">
                                  Track Voters ({mergedVoters.length}):
                                </span>
                                <div className="flex flex-wrap gap-1">
                                  {mergedVoters.map((voter) => (
                                    <span
                                      key={voter.uid}
                                      className="inline-flex items-center gap-1 rounded bg-slate-900 border border-slate-800 px-1.5 py-0.5 text-[8px] text-slate-300"
                                      title={voter.email || voter.displayName}
                                    >
                                      <span className="h-1 w-1 rounded-full bg-brand-yellow" />
                                      <span>{voter.displayName}</span>
                                    </span>
                                  ))}
                                </div>
                              </div>
                            );
                          })()}

                          {req.youtubeUrl && (
                            <div className="text-[10px] pt-1">
                              <a
                                href={req.youtubeUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-0.5 text-[9px] text-blue-400 hover:underline"
                              >
                                <ExternalLink className="w-2.5 h-2.5" />
                                <span>Youtube ref link {req.timestamp && `(${req.timestamp})`}</span>
                              </a>
                            </div>
                          )}

                          {/* Actions footer */}
                          <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-800">
                            {req.status === 'played' ? (
                              <span className="px-1.5 py-0.5 rounded text-[8px] uppercase font-black bg-purple-500/10 text-purple-400 border border-purple-500/20">
                                Already Played
                              </span>
                            ) : req.status === 'approved' ? (
                              <span className="px-1.5 py-0.5 rounded text-[8px] uppercase font-black bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                                In Playlist
                              </span>
                            ) : (
                              <span className="px-1.5 py-0.5 rounded text-[8px] uppercase font-black bg-slate-800 text-slate-300 border border-slate-700">
                                Consider
                              </span>
                            )}

                            <div className="flex gap-1">
                              {req.status === 'played' ? (
                                <>
                                  <button
                                    onClick={() => handleAdminStatusUpdate(req.id, 'approved')}
                                    className="px-2 py-1 rounded bg-brand-yellow text-slate-950 text-[9px] font-black transition flex items-center gap-0.5 cursor-pointer"
                                    type="button"
                                  >
                                    <Check className="w-2.5 h-2.5" />
                                    <span>Playlist</span>
                                  </button>
                                  <button
                                    onClick={() => handleAdminStatusUpdate(req.id, 'pending')}
                                    className="px-2 py-1 rounded bg-slate-950 hover:bg-slate-800 text-slate-400 border border-slate-800 text-[9px] font-bold transition flex items-center gap-0.5 cursor-pointer"
                                    type="button"
                                  >
                                    <Clock className="w-2.5 h-2.5" />
                                    <span>Pending</span>
                                  </button>
                                </>
                              ) : req.status === 'approved' ? (
                                <>
                                  <button
                                    onClick={() => handleAdminStatusUpdate(req.id, 'played')}
                                    className="px-2 py-1 rounded bg-purple-600 hover:bg-purple-500 text-white text-[9px] font-black transition flex items-center gap-0.5 cursor-pointer"
                                    type="button"
                                  >
                                    <CheckCircle className="w-2.5 h-2.5" />
                                    <span>Played</span>
                                  </button>
                                  <button
                                    onClick={() => handleAdminStatusUpdate(req.id, 'pending')}
                                    className="px-2 py-1 rounded bg-slate-950 hover:bg-slate-850 text-slate-400 border border-slate-800 text-[9px] font-bold transition flex items-center gap-0.5 cursor-pointer"
                                    type="button"
                                  >
                                    <Clock className="w-2.5 h-2.5" />
                                    <span>Pending</span>
                                  </button>
                                </>
                              ) : (
                                <>
                                  <button
                                    onClick={() => handleAdminStatusUpdate(req.id, 'approved')}
                                    className="px-2 py-1 rounded bg-brand-yellow text-slate-950 text-[9px] font-black transition flex items-center gap-0.5 cursor-pointer"
                                    type="button"
                                  >
                                    <Check className="w-2.5 h-2.5" />
                                    <span>Playlist</span>
                                  </button>
                                  <button
                                    onClick={() => handleAdminStatusUpdate(req.id, 'played')}
                                    className="px-2 py-1 rounded bg-purple-950/60 border border-purple-800 text-[9px] text-purple-300 font-bold transition hover:bg-purple-900 flex items-center gap-0.5 cursor-pointer"
                                    type="button"
                                  >
                                    <CheckCircle className="w-2.5 h-2.5" />
                                    <span>Play</span>
                                  </button>
                                </>
                              )}

                              <button
                                onClick={() => handleAdminDeleteSource(req.id)}
                                className="px-2 py-1 rounded bg-slate-950 hover:bg-red-500/20 text-red-400 border border-red-500/25 text-[9px] font-bold transition flex items-center gap-0.5"
                                type="button"
                              >
                                <Trash2 className="w-2.5 h-2.5" />
                                <span>Delete</span>
                              </button>
                            </div>
                          </div>
                        </div>
                      ))
                    )
                  )}
                </div>

                {/* DESKTOP VIEW DETAILED TABLE */}
                <div className="hidden lg:block overflow-x-auto text-xs">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-800 text-slate-400 uppercase tracking-widest text-[9px] font-black">
                        <th className="py-2 px-1">Rank</th>
                        <th className="py-2 px-1">Track Detail</th>
                        <th className="py-2 px-1">Segment requested</th>
                        <th className="py-2 px-1">Dancer Contact</th>
                        <th className="py-2 px-1 text-center">Upvotes</th>
                        <th className="py-2 px-1">Status</th>
                        <th className="py-2 px-1 text-right">Moderator actions & queue control</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-850">
                      {organizerViewMode === 'artist' ? (
                        groupedByArtistRequests.length === 0 ? (
                          <tr>
                            <td colSpan={7} className="py-6 text-center text-slate-500">
                              No tracks match current inquiry parameters or no artist suggestions exist.
                            </td>
                          </tr>
                        ) : (
                          groupedByArtistRequests.map((group) => {
                            const isExpanded = !!expandedGroups[`artist-${group.artistName.toLowerCase()}`];
                            return (
                              <Fragment key={group.artistName}>
                                {/* Artist Group Section Header */}
                                <tr
                                  onClick={() => toggleGroup(`artist-${group.artistName.toLowerCase()}`)}
                                  className="bg-slate-950/50 hover:bg-slate-900/60 cursor-pointer select-none transition"
                                >
                                  <td colSpan={7} className="py-3 px-3 border-y border-slate-800">
                                    <div className="flex items-center justify-between gap-2 flex-wrap">
                                      <div className="flex items-center gap-2.5">
                                        <div className="w-6 h-6 rounded-full bg-blue-500/10 text-blue-400 border border-blue-500/20 flex items-center justify-center text-[10px] font-black">
                                          🎤
                                        </div>
                                        <div className="flex items-center gap-1.5">
                                          <span className="font-extrabold text-white text-xs sm:text-sm">
                                            {group.artistName}
                                          </span>
                                          {isExpanded ? (
                                            <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
                                          ) : (
                                            <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                                          )}
                                        </div>
                                      </div>
                                      <div className="flex items-center gap-1.5">
                                        <span className="px-2 py-0.5 rounded bg-blue-500/10 border border-blue-500/20 text-blue-400 text-[9px] font-black uppercase">
                                          {group.songs.length} {group.songs.length === 1 ? 'Track' : 'Tracks'} Suggested
                                        </span>
                                        <span className="px-2 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-[9px] font-black uppercase">
                                          {group.songs.filter(s => s.status === 'approved').length} In Playlist
                                        </span>
                                        {group.songs.some(s => s.status === 'played') && (
                                          <span className="px-2 py-0.5 rounded bg-purple-500/10 border border-purple-500/20 text-purple-400 text-[9px] font-black uppercase">
                                            {group.songs.filter(s => s.status === 'played').length} Played
                                          </span>
                                        )}
                                      </div>
                                    </div>
                                  </td>
                                </tr>
                                
                                {/* Songs suggested under this artist */}
                                {isExpanded && group.songs.map((req, miniIdx) => {
                                  return (
                                    <tr key={req.id} className="hover:bg-slate-850/15 transition pr-4">
                                      <td className="py-3 px-2 font-mono font-bold text-slate-500 text-center">
                                        {miniIdx + 1}
                                      </td>

                                      <td className="py-3 px-1">
                                        <p className="font-bold text-slate-100 text-[11px] sm:text-xs">
                                          {req.title}
                                        </p>
                                        {req.youtubeUrl && (
                                          <a
                                            href={req.youtubeUrl}
                                            target="_blank"
                                            rel="noreferrer"
                                            className="text-[9px] text-blue-400 hover:underline flex items-center gap-0.5 mt-1"
                                          >
                                            <ExternalLink className="w-2.5 h-2.5" />
                                            <span>Reference URL</span>
                                            {req.timestamp && <span>({req.timestamp})</span>}
                                          </a>
                                        )}
                                      </td>

                                      <td className="py-3 px-1">
                                        {req.dancePart && req.dancePart !== 'none' ? (
                                          <span className="px-2 py-0.5 text-[9px] rounded-lg bg-brand-yellow/10 text-brand-yellow font-extrabold border border-brand-yellow/20 uppercase">
                                            {req.dancePart}
                                          </span>
                                        ) : (
                                          <span className="text-[10px] text-slate-500">Not Specified</span>
                                        )}
                                      </td>

                                      <td className="py-3 px-1">
                                        <p className="text-slate-300 font-bold">{req.creatorName}</p>
                                        <p className="text-[9px] text-slate-505 text-slate-400 font-mono mt-0.1">{req.creatorEmail}</p>
                                      </td>

                                      <td className="py-3 px-1 text-center">
                                        <button type="button" onClick={() => setViewingVotersSong(req)} className="inline-block px-2 py-0.5 rounded bg-slate-950 hover:bg-slate-900 border border-slate-850 hover:border-slate-700 text-brand-yellow hover:text-yellow-355 font-bold text-[11px] cursor-pointer transition">
                                          {req.votesCount}
                                        </button>
                                      </td>

                                      <td className="py-3 px-1">
                                        {req.status === 'played' ? (
                                          <span className="px-2 py-0.5 rounded text-[10px] uppercase font-black bg-purple-500/15 text-purple-400 border border-purple-500/20">
                                            Played
                                          </span>
                                        ) : req.status === 'approved' ? (
                                          <span className="px-2 py-0.5 rounded text-[10px] uppercase font-black bg-emerald-500/15 text-emerald-400 border border-emerald-500/20">
                                            In Playlist
                                          </span>
                                        ) : (
                                          <span className="px-2 py-0.5 rounded text-[10px] uppercase font-black bg-slate-800 text-slate-300 border border-slate-700">
                                            Consider
                                          </span>
                                        )}
                                      </td>

                                      <td className="py-3 px-1 text-right">
                                        <div className="inline-flex gap-1.5 justify-end">
                                          {req.status === 'played' ? (
                                            <>
                                              <button
                                                onClick={() => handleAdminStatusUpdate(req.id, 'approved')}
                                                className="px-2.5 py-1 rounded bg-brand-yellow hover:scale-[1.03] text-slate-950 text-[10px] font-black transition cursor-pointer flex items-center gap-1 shadow-sm shadow-brand-yellow/10"
                                                title="Set status to Approved in Playlist"
                                                type="button"
                                              >
                                                <Check className="w-3 h-3" />
                                                <span>Playlist</span>
                                              </button>
                                              <button
                                                onClick={() => handleAdminStatusUpdate(req.id, 'pending')}
                                                className="px-2.5 py-1 rounded bg-slate-950 hover:bg-slate-800 text-slate-400 hover:text-slate-200 border border-slate-800 text-[10px] font-bold transition cursor-pointer flex items-center gap-1"
                                                title="Set status to Pending"
                                                type="button"
                                              >
                                                <Clock className="w-3 h-3 text-slate-500" />
                                                <span>Pending</span>
                                              </button>
                                            </>
                                          ) : req.status === 'approved' ? (
                                            <>
                                              <button
                                                onClick={() => handleAdminStatusUpdate(req.id, 'played')}
                                                className="px-2.5 py-1 rounded bg-purple-600 hover:bg-purple-500 hover:scale-[1.03] text-white text-[10px] font-black transition cursor-pointer flex items-center gap-1 shadow-sm shadow-purple-500/10"
                                                title="Mark as Already Played"
                                                type="button"
                                              >
                                                <CheckCircle className="w-3 h-3" />
                                                <span>Mark Played</span>
                                              </button>
                                              <button
                                                onClick={() => handleAdminStatusUpdate(req.id, 'pending')}
                                                className="px-2.5 py-1 rounded bg-slate-950 hover:bg-slate-800 text-slate-400 hover:text-slate-200 border border-slate-800 text-[10px] font-bold transition cursor-pointer flex items-center gap-1"
                                                title="Set status to Pending"
                                                type="button"
                                              >
                                                <Clock className="w-3 h-3 text-slate-500" />
                                                <span>Pending</span>
                                              </button>
                                            </>
                                          ) : (
                                            <>
                                              <button
                                                onClick={() => handleAdminStatusUpdate(req.id, 'approved')}
                                                className="px-2.5 py-1 rounded bg-brand-yellow hover:scale-[1.03] text-slate-950 text-[10px] font-black transition cursor-pointer flex items-center gap-1 shadow-sm shadow-brand-yellow/10"
                                                title="Add to Playlist"
                                                type="button"
                                              >
                                                <Check className="w-3 h-3" />
                                                <span>In Playlist</span>
                                              </button>
                                              <button
                                                onClick={() => handleAdminStatusUpdate(req.id, 'played')}
                                                className="px-2.5 py-1 rounded bg-purple-950/60 border border-purple-800 text-purple-300 hover:bg-purple-900 text-[10px] font-bold transition cursor-pointer flex items-center gap-1"
                                                title="Mark as Already Played"
                                                type="button"
                                              >
                                                <CheckCircle className="w-3 h-3" />
                                                <span>Play</span>
                                              </button>
                                            </>
                                          )}

                                          {/* Delete button */}
                                          <button
                                            onClick={() => handleAdminDeleteSource(req.id)}
                                            className="px-2.5 py-1 rounded bg-slate-950 hover:bg-red-500 hover:text-white text-red-405 text-red-100 border border-red-500/20 hover:border-transparent text-[10px] font-bold transition cursor-pointer flex items-center gap-1"
                                            title="Delete track from roster list"
                                            type="button"
                                          >
                                            <Trash2 className="w-3 h-3" />
                                            <span>Delete</span>
                                          </button>
                                        </div>
                                      </td>
                                    </tr>
                                  );
                                })}
                              </Fragment>
                            );
                          })
                        )
                      ) : organizerViewMode === 'voter' ? (
                        <>
                          {songsNeedingVoterFetch.length > 0 && (
                            <tr>
                              <td colSpan={7} className="p-3">
                                <div className="bg-slate-950/70 border border-brand-yellow/30 rounded-xl p-3 flex items-center justify-between gap-3">
                                  <p className="text-[11px] text-slate-300">
                                    พบข้อมูลผู้โหวตที่ยังไม่ได้โหลด <strong className="text-brand-yellow">{songsNeedingVoterFetch.length}</strong> เพลง (กดโหลดเฉพาะเมื่อต้องการตรวจสอบเพื่อประหยัดโควต้า)
                                  </p>
                                  <button
                                    type="button"
                                    onClick={handleLoadVoterBreakdown}
                                    disabled={loadingVoterTab}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-brand-yellow text-slate-950 font-black text-[10px] uppercase cursor-pointer disabled:opacity-50"
                                  >
                                    <RefreshCw className={`w-3 h-3 ${loadingVoterTab ? 'animate-spin' : ''}`} />
                                    <span>{loadingVoterTab ? 'กำลังโหลด...' : 'โหลดรายชื่อผู้โหวต'}</span>
                                  </button>
                                </div>
                              </td>
                            </tr>
                          )}
                          {groupedByVoterRequests.length === 0 ? (
                            <tr>
                              <td colSpan={7} className="py-6 text-center text-slate-500">
                                {songsNeedingVoterFetch.length > 0
                                  ? 'กดปุ่ม "โหลดรายชื่อผู้โหวต" ด้านบนเพื่อดูรายชื่อผู้โหวตทั้งหมด'
                                  : 'No tracks match current inquiry parameters or no votes have been cast.'}
                              </td>
                            </tr>
                          ) : (
                            groupedByVoterRequests.map((group) => {
                            const isExpanded = !!expandedGroups[`voter-${group.voterId}`];
                            return (
                              <Fragment key={group.voterId}>
                                {/* Voter Group Section Header */}
                                <tr
                                  onClick={() => toggleGroup(`voter-${group.voterId}`)}
                                  className="bg-slate-950/50 hover:bg-slate-900/60 cursor-pointer select-none transition"
                                >
                                  <td colSpan={7} className="py-3 px-3 border-y border-slate-800">
                                    <div className="flex items-center justify-between gap-2 flex-wrap">
                                      <div className="flex items-center gap-2.5">
                                        <div className="w-6 h-6 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 flex items-center justify-center text-[10px] font-black font-semibold">
                                          {group.voterName.charAt(0).toUpperCase()}
                                        </div>
                                        <div className="flex items-center gap-1.5">
                                          <span className="font-extrabold text-white text-xs sm:text-sm">
                                            {group.voterName}
                                          </span>
                                          {group.voterEmail && (
                                            <span className="text-[9px] text-slate-505 text-slate-400 font-mono ml-1">
                                              ({group.voterEmail})
                                            </span>
                                          )}
                                          {isExpanded ? (
                                            <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
                                          ) : (
                                            <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                                          )}
                                        </div>
                                      </div>
                                      <div className="flex items-center gap-1.5">
                                        <span className="px-2 py-0.5 rounded bg-emerald-555/25 bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-[9px] font-black uppercase font-semibold">
                                          {group.songs.length} {group.songs.length === 1 ? 'Vote Cast' : 'Votes Cast'}
                                        </span>
                                        <span className="px-2 py-0.5 rounded bg-blue-500/10 border border-blue-500/20 text-blue-400 text-[9px] font-black uppercase font-semibold">
                                          {group.songs.filter(s => s.status === 'approved').length} In Playlist
                                        </span>
                                        {group.songs.some(s => s.status === 'played') && (
                                          <span className="px-2 py-0.5 rounded bg-purple-500/10 border border-purple-500/20 text-purple-400 text-[9px] font-black uppercase font-semibold">
                                            {group.songs.filter(s => s.status === 'played').length} Played
                                          </span>
                                        )}
                                      </div>
                                    </div>
                                  </td>
                                </tr>
                                
                                {/* Songs voted by this person */}
                                {isExpanded && group.songs.map((req, miniIdx) => {
                                  return (
                                    <tr key={req.id} className="hover:bg-slate-850/15 transition pr-4">
                                      <td className="py-3 px-2 font-mono font-bold text-slate-505 text-slate-400 text-center">
                                        {miniIdx + 1}
                                      </td>

                                      <td className="py-3 px-1">
                                        <p className="font-bold text-slate-100 text-[11px] sm:text-xs">
                                          {req.title}
                                        </p>
                                        <p className="text-slate-400 text-[10px] mt-0.5">
                                          {req.artist}
                                        </p>
                                        {req.youtubeUrl && (
                                          <a
                                            href={req.youtubeUrl}
                                            target="_blank"
                                            rel="noreferrer"
                                            className="text-[9px] text-blue-400 hover:underline flex items-center gap-0.5 mt-1"
                                          >
                                            <ExternalLink className="w-2.5 h-2.5" />
                                            <span>Reference URL</span>
                                            {req.timestamp && <span>({req.timestamp})</span>}
                                          </a>
                                        )}
                                      </td>

                                      <td className="py-3 px-1">
                                        {req.dancePart && req.dancePart !== 'none' ? (
                                          <span className="px-2 py-0.5 text-[9px] rounded-lg bg-brand-yellow/10 text-brand-yellow font-extrabold border border-brand-yellow/20 uppercase">
                                            {req.dancePart}
                                          </span>
                                        ) : (
                                          <span className="text-[10px] text-slate-500">Not Specified</span>
                                        )}
                                      </td>

                                      <td className="py-3 px-1">
                                        <p className="text-slate-300 font-bold">{req.creatorName}</p>
                                        <p className="text-[9px] text-slate-500 font-mono mt-0.1">{req.creatorEmail}</p>
                                      </td>

                                      <td className="py-3 px-1 text-center">
                                        <button type="button" onClick={() => setViewingVotersSong(req)} className="inline-block px-2 py-0.5 rounded bg-slate-950 hover:bg-slate-900 border border-slate-800 hover:border-slate-700 text-brand-yellow hover:text-yellow-355 font-bold text-[11px] cursor-pointer transition">
                                          {req.votesCount}
                                        </button>
                                      </td>

                                      <td className="py-3 px-1">
                                        {req.status === 'played' ? (
                                          <span className="px-2 py-0.5 rounded text-[10px] uppercase font-black bg-purple-500/15 text-purple-400 border border-purple-500/20">
                                            Played
                                          </span>
                                        ) : req.status === 'approved' ? (
                                          <span className="px-2 py-0.5 rounded text-[10px] uppercase font-black bg-emerald-500/15 text-emerald-400 border border-emerald-500/20">
                                            In Playlist
                                          </span>
                                        ) : (
                                          <span className="px-2 py-0.5 rounded text-[10px] uppercase font-black bg-slate-800 text-slate-300 border border-slate-700">
                                            Consider
                                          </span>
                                        )}
                                      </td>

                                      <td className="py-3 px-1 text-right">
                                        <div className="inline-flex gap-1.5 justify-end">
                                          {req.status === 'played' ? (
                                            <>
                                              <button
                                                onClick={() => handleAdminStatusUpdate(req.id, 'approved')}
                                                className="px-2.5 py-1 rounded bg-brand-yellow hover:scale-[1.03] text-slate-950 text-[10px] font-black transition cursor-pointer flex items-center gap-1 shadow-sm shadow-brand-yellow/10"
                                                title="Set status to Approved in Playlist"
                                                type="button"
                                              >
                                                <Check className="w-3 h-3" />
                                                <span>Playlist</span>
                                              </button>
                                              <button
                                                onClick={() => handleAdminStatusUpdate(req.id, 'pending')}
                                                className="px-2.5 py-1 rounded bg-slate-950 hover:bg-slate-800 text-slate-400 hover:text-slate-200 border border-slate-800 text-[10px] font-bold transition cursor-pointer flex items-center gap-1"
                                                title="Set status to Pending"
                                                type="button"
                                              >
                                                <Clock className="w-3 h-3 text-slate-500" />
                                                <span>Pending</span>
                                              </button>
                                            </>
                                          ) : req.status === 'approved' ? (
                                            <>
                                              <button
                                                onClick={() => handleAdminStatusUpdate(req.id, 'played')}
                                                className="px-2.5 py-1 rounded bg-purple-600 hover:bg-purple-500 hover:scale-[1.03] text-white text-[10px] font-black transition cursor-pointer flex items-center gap-1 shadow-sm shadow-purple-500/10"
                                                title="Mark as Already Played"
                                                type="button"
                                              >
                                                <CheckCircle className="w-3 h-3" />
                                                <span>Mark Played</span>
                                              </button>
                                              <button
                                                onClick={() => handleAdminStatusUpdate(req.id, 'pending')}
                                                className="px-2.5 py-1 rounded bg-slate-950 hover:bg-slate-805 hover:bg-slate-800 text-slate-400 hover:text-slate-200 border border-slate-800 text-[10px] font-bold transition cursor-pointer flex items-center gap-1"
                                                title="Set status to Pending"
                                                type="button"
                                              >
                                                <Clock className="w-3 h-3 text-slate-500" />
                                                <span>Pending</span>
                                              </button>
                                            </>
                                          ) : (
                                            <>
                                              <button
                                                onClick={() => handleAdminStatusUpdate(req.id, 'approved')}
                                                className="px-2.5 py-1 rounded bg-brand-yellow hover:scale-[1.03] text-slate-950 text-[10px] font-black transition cursor-pointer flex items-center gap-1 shadow-sm shadow-brand-yellow/10"
                                                title="Add to Playlist"
                                                type="button"
                                              >
                                                <Check className="w-3 h-3" />
                                                <span>In Playlist</span>
                                              </button>
                                              <button
                                                onClick={() => handleAdminStatusUpdate(req.id, 'played')}
                                                className="px-2.5 py-1 rounded bg-purple-950/60 border border-purple-800 text-purple-300 hover:bg-purple-900 text-[10px] font-bold transition cursor-pointer flex items-center gap-1"
                                                title="Mark as Already Played"
                                                type="button"
                                              >
                                                <CheckCircle className="w-3 h-3" />
                                                <span>Play</span>
                                              </button>
                                            </>
                                          )}

                                          {/* Delete button */}
                                          <button
                                            onClick={() => handleAdminDeleteSource(req.id)}
                                            className="px-2.5 py-1 rounded bg-slate-950 hover:bg-red-500 hover:text-white text-red-100 border border-red-500/20 hover:border-transparent text-[10px] font-bold transition cursor-pointer flex items-center gap-1"
                                            title="Delete track from roster list"
                                            type="button"
                                          >
                                            <Trash2 className="w-3 h-3" />
                                            <span>Delete</span>
                                          </button>
                                        </div>
                                      </td>
                                    </tr>
                                  );
                                })}
                              </Fragment>
                            );
                          })
                        )}
                        </>
                      ) : organizerViewMode === 'grouped' ? (
                        groupedByRequesterRequests.length === 0 ? (
                          <tr>
                            <td colSpan={7} className="py-6 text-center text-slate-500">
                              No tracks match current inquiry parameters.
                            </td>
                          </tr>
                        ) : (
                          groupedByRequesterRequests.map((group) => {
                            const isExpanded = !!expandedGroups[`requester-${group.creatorEmail}`];
                            return (
                              <Fragment key={group.creatorEmail + group.creatorName}>
                                {/* Requester Group Section Header */}
                                <tr
                                  onClick={() => toggleGroup(`requester-${group.creatorEmail}`)}
                                  className="bg-slate-950/50 hover:bg-slate-900/60 cursor-pointer select-none transition"
                                >
                                  <td colSpan={7} className="py-3 px-3 border-y border-slate-800">
                                    <div className="flex items-center justify-between gap-2 flex-wrap">
                                      <div className="flex items-center gap-2.5">
                                        <div className="w-6 h-6 rounded-full bg-brand-yellow/10 text-brand-yellow border border-brand-yellow/20 flex items-center justify-center text-[10px] font-black">
                                          {group.creatorName.charAt(0).toUpperCase()}
                                        </div>
                                        <div className="flex items-center gap-1.5">
                                          <span className="font-extrabold text-white text-xs sm:text-sm">
                                            {group.creatorName}
                                          </span>
                                          <span className="text-[9px] text-slate-500 font-mono">
                                            ({group.creatorEmail})
                                          </span>
                                          {isExpanded ? (
                                            <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
                                          ) : (
                                            <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                                          )}
                                        </div>
                                      </div>
                                      <div className="flex items-center gap-1.5">
                                        <span className="px-2 py-0.5 rounded bg-brand-yellow/10 border border-brand-yellow/20 text-brand-yellow text-[9px] font-black uppercase font-semibold">
                                          {group.songs.length} {group.songs.length === 1 ? 'Request' : 'Requests'}
                                        </span>
                                        <span className="px-2 py-0.5 rounded bg-blue-500/10 border border-blue-500/20 text-blue-400 text-[9px] font-black uppercase font-semibold">
                                          {group.songs.filter(s => s.status === 'approved').length} In Playlist
                                        </span>
                                        {group.songs.some(s => s.status === 'played') && (
                                          <span className="px-2 py-0.5 rounded bg-purple-500/10 border border-purple-500/20 text-purple-400 text-[9px] font-black uppercase font-semibold">
                                            {group.songs.filter(s => s.status === 'played').length} Played
                                          </span>
                                        )}
                                      </div>
                                    </div>
                                  </td>
                                </tr>
                                
                                {/* Songs requested by this person */}
                                {isExpanded && group.songs.map((req, miniIdx) => {
                                  return (
                                    <tr key={req.id} className="hover:bg-slate-850/15 transition pr-4">
                                      <td className="py-3 px-2 font-mono font-bold text-slate-500 text-center">
                                        {miniIdx + 1}
                                      </td>

                                      <td className="py-3 px-1">
                                        <p className="font-bold text-slate-100 text-[11px] sm:text-xs">
                                          {req.title}
                                        </p>
                                        <p className="text-slate-400 text-[10px] mt-0.5">
                                          {req.artist}
                                        </p>
                                        {req.youtubeUrl && (
                                          <a
                                            href={req.youtubeUrl}
                                            target="_blank"
                                            rel="noreferrer"
                                            className="text-[9px] text-blue-400 hover:underline flex items-center gap-0.5 mt-1"
                                          >
                                            <ExternalLink className="w-2.5 h-2.5" />
                                            <span>Reference URL</span>
                                            {req.timestamp && <span>({req.timestamp})</span>}
                                          </a>
                                        )}
                                      </td>

                                      <td className="py-3 px-1">
                                        {req.dancePart && req.dancePart !== 'none' ? (
                                          <span className="px-2 py-0.5 text-[9px] rounded-lg bg-brand-yellow/10 text-brand-yellow font-extrabold border border-brand-yellow/20 uppercase">
                                            {req.dancePart}
                                          </span>
                                        ) : (
                                          <span className="text-[10px] text-slate-500">Not Specified</span>
                                        )}
                                      </td>

                                      <td className="py-3 px-1 opacity-60">
                                        <span className="text-[10px] italic text-slate-455">Grouped at Header</span>
                                      </td>

                                      <td className="py-3 px-1 text-center">
                                        <button type="button" onClick={() => setViewingVotersSong(req)} className="inline-block px-2 py-0.5 rounded bg-slate-950 hover:bg-slate-900 border border-slate-800 hover:border-slate-700 text-brand-yellow hover:text-yellow-355 font-bold text-[11px] cursor-pointer transition">
                                          {req.votesCount}
                                        </button>
                                      </td>

                                      <td className="py-3 px-1">
                                        {req.status === 'played' ? (
                                          <span className="px-2 py-0.5 rounded text-[10px] uppercase font-black bg-purple-500/15 text-purple-400 border border-purple-500/20">
                                            Played
                                          </span>
                                        ) : req.status === 'approved' ? (
                                          <span className="px-2 py-0.5 rounded text-[10px] uppercase font-black bg-emerald-500/15 text-emerald-400 border border-emerald-500/20">
                                            In Playlist
                                          </span>
                                        ) : (
                                          <span className="px-2 py-0.5 rounded text-[10px] uppercase font-black bg-slate-800 text-slate-300 border border-slate-700">
                                            Consider
                                          </span>
                                        )}
                                      </td>

                                      <td className="py-3 px-1 text-right">
                                        <div className="inline-flex gap-1.5 justify-end">
                                          {req.status === 'played' ? (
                                            <>
                                              <button
                                                onClick={() => handleAdminStatusUpdate(req.id, 'approved')}
                                                className="px-2.5 py-1 rounded bg-brand-yellow hover:scale-[1.03] text-slate-950 text-[10px] font-black transition cursor-pointer flex items-center gap-1 shadow-sm shadow-brand-yellow/10"
                                                title="Set status to Approved in Playlist"
                                                type="button"
                                              >
                                                <Check className="w-3 h-3" />
                                                <span>Playlist</span>
                                              </button>
                                              <button
                                                onClick={() => handleAdminStatusUpdate(req.id, 'pending')}
                                                className="px-2.5 py-1 rounded bg-slate-950 hover:bg-slate-800 text-slate-400 hover:text-slate-200 border border-slate-800 text-[10px] font-bold transition cursor-pointer flex items-center gap-1"
                                                title="Set status to Pending"
                                                type="button"
                                              >
                                                <Clock className="w-3 h-3 text-slate-500" />
                                                <span>Pending</span>
                                              </button>
                                            </>
                                          ) : req.status === 'approved' ? (
                                            <>
                                              <button
                                                onClick={() => handleAdminStatusUpdate(req.id, 'played')}
                                                className="px-2.5 py-1 rounded bg-purple-600 hover:bg-purple-500 hover:scale-[1.03] text-white text-[10px] font-black transition cursor-pointer flex items-center gap-1 shadow-sm shadow-purple-500/10"
                                                title="Mark as Already Played"
                                                type="button"
                                              >
                                                <CheckCircle className="w-3 h-3" />
                                                <span>Mark Played</span>
                                              </button>
                                              <button
                                                onClick={() => handleAdminStatusUpdate(req.id, 'pending')}
                                                className="px-2.5 py-1 rounded bg-slate-950 hover:bg-slate-805 hover:bg-slate-800 text-slate-400 hover:text-slate-200 border border-slate-800 text-[10px] font-bold transition cursor-pointer flex items-center gap-1"
                                                title="Set status to Pending"
                                                type="button"
                                              >
                                                <Clock className="w-3 h-3 text-slate-500" />
                                                <span>Pending</span>
                                              </button>
                                            </>
                                          ) : (
                                            <>
                                              <button
                                                onClick={() => handleAdminStatusUpdate(req.id, 'approved')}
                                                className="px-2.5 py-1 rounded bg-brand-yellow hover:scale-[1.03] text-slate-950 text-[10px] font-black transition cursor-pointer flex items-center gap-1 shadow-sm shadow-brand-yellow/10"
                                                title="Add to Playlist"
                                                type="button"
                                              >
                                                <Check className="w-3 h-3" />
                                                <span>In Playlist</span>
                                              </button>
                                              <button
                                                onClick={() => handleAdminStatusUpdate(req.id, 'played')}
                                                className="px-2.5 py-1 rounded bg-purple-950/60 border border-purple-800 text-purple-300 hover:bg-purple-900 text-[10px] font-bold transition cursor-pointer flex items-center gap-1"
                                                title="Mark as Already Played"
                                                type="button"
                                              >
                                                <CheckCircle className="w-3 h-3" />
                                                <span>Play</span>
                                              </button>
                                            </>
                                          )}

                                          {/* Delete button */}
                                          <button
                                            onClick={() => handleAdminDeleteSource(req.id)}
                                            className="px-2.5 py-1 rounded bg-slate-950 hover:bg-red-500 hover:text-white text-red-400 border border-red-500/20 hover:border-transparent text-[10px] font-bold transition cursor-pointer flex items-center gap-1"
                                            title="Delete track from roster list"
                                            type="button"
                                          >
                                            <Trash2 className="w-3 h-3" />
                                            <span>Delete</span>
                                          </button>
                                        </div>
                                      </td>
                                    </tr>
                                  );
                                })}
                              </Fragment>
                            );
                          })
                        )
                      ) : (
                        queryFilteredRequests.length === 0 ? (
                          <tr>
                            <td colSpan={7} className="py-6 text-center text-slate-500">
                              No tracks match current inquiry parameters.
                            </td>
                          </tr>
                        ) : (
                          queryFilteredRequests.map((req, index) => {
                            return (
                              <tr key={req.id} className="hover:bg-slate-850/20 transition">
                                
                                <td className="py-3 px-1 font-mono font-bold text-yellow-400">
                                  #{index + 1}
                                </td>

                                <td className="py-3 px-1">
                                  <p className="font-bold text-slate-100 text-[11px] sm:text-xs">
                                    {req.title}
                                  </p>
                                  <p className="text-slate-400 text-[10px] mt-0.5">
                                    {req.artist}
                                  </p>
                                  {req.youtubeUrl && (
                                    <a
                                      href={req.youtubeUrl}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="text-[9px] text-blue-400 hover:underline flex items-center gap-0.5 mt-1"
                                    >
                                      <ExternalLink className="w-2.5 h-2.5" />
                                      <span>Reference URL</span>
                                      {req.timestamp && <span>({req.timestamp})</span>}
                                    </a>
                                  )}
                                </td>

                                <td className="py-3 px-1">
                                  {req.dancePart && req.dancePart !== 'none' ? (
                                    <span className="px-2 py-0.5 text-[9px] rounded-lg bg-brand-yellow/10 text-brand-yellow font-extrabold border border-brand-yellow/20 uppercase">
                                      {req.dancePart}
                                    </span>
                                  ) : (
                                    <span className="text-[10px] text-slate-500">Not Specified</span>
                                  )}
                                </td>

                                <td className="py-3 px-1">
                                  <p className="text-slate-300 font-bold">{req.creatorName}</p>
                                  <p className="text-[9px] text-slate-500 font-mono mt-0.1">{req.creatorEmail}</p>
                                </td>

                                <td className="py-3 px-1 text-center">
                                  <button type="button" onClick={() => setViewingVotersSong(req)} className="inline-block px-2 py-0.5 rounded bg-slate-950 hover:bg-slate-900 border border-slate-800 hover:border-slate-700 text-yellow-450 hover:text-brand-yellow font-bold text-[11px]">
                                    {req.votesCount}
                                  </button>
                                 </td>

                                 <td className="py-3 px-1">
                                  {req.status === 'played' ? (
                                    <span className="px-2 py-0.5 rounded text-[10px] uppercase font-black bg-purple-500/15 text-purple-400 border border-purple-500/20">
                                      Played
                                    </span>
                                  ) : req.status === 'approved' ? (
                                    <span className="px-2 py-0.5 rounded text-[10px] uppercase font-black bg-emerald-500/15 text-emerald-400 border border-emerald-500/20">
                                      In Playlist
                                    </span>
                                  ) : (
                                    <span className="px-2 py-0.5 rounded text-[10px] uppercase font-black bg-slate-800 text-slate-300 border border-slate-700">
                                      Consider
                                    </span>
                                  )}
                                </td>

                                <td className="py-3 px-1 text-right">
                                  <div className="inline-flex gap-1.5 justify-end">
                                    {req.status === 'played' ? (
                                      <>
                                        <button
                                          onClick={() => handleAdminStatusUpdate(req.id, 'approved')}
                                          className="px-2.5 py-1 rounded bg-brand-yellow hover:scale-[1.03] text-slate-950 text-[10px] font-black transition cursor-pointer flex items-center gap-1 shadow-sm shadow-brand-yellow/10"
                                          title="Set status to Approved in Playlist"
                                          type="button"
                                        >
                                          <Check className="w-3 h-3" />
                                          <span>Playlist</span>
                                        </button>
                                        <button
                                          onClick={() => handleAdminStatusUpdate(req.id, 'pending')}
                                          className="px-2.5 py-1 rounded bg-slate-950 hover:bg-slate-800 text-slate-400 hover:text-slate-200 border border-slate-800 text-[10px] font-bold transition cursor-pointer flex items-center gap-1"
                                          title="Set status to Pending"
                                          type="button"
                                        >
                                          <Clock className="w-3 h-3 text-slate-500" />
                                          <span>Pending</span>
                                        </button>
                                      </>
                                    ) : req.status === 'approved' ? (
                                      <>
                                        <button
                                          onClick={() => handleAdminStatusUpdate(req.id, 'played')}
                                          className="px-2.5 py-1 rounded bg-purple-600 hover:bg-purple-500 hover:scale-[1.03] text-white text-[10px] font-black transition cursor-pointer flex items-center gap-1 shadow-sm shadow-purple-500/10"
                                          title="Mark as Already Played"
                                          type="button"
                                        >
                                          <CheckCircle className="w-3 h-3" />
                                          <span>Mark Played</span>
                                        </button>
                                        <button
                                          onClick={() => handleAdminStatusUpdate(req.id, 'pending')}
                                          className="px-2.5 py-1 rounded bg-slate-950 hover:bg-slate-800 text-slate-400 hover:text-slate-200 border border-slate-800 text-[10px] font-bold transition cursor-pointer flex items-center gap-1"
                                          title="Set status to Pending"
                                          type="button"
                                        >
                                          <Clock className="w-3 h-3 text-slate-500" />
                                          <span>Pending</span>
                                        </button>
                                      </>
                                    ) : (
                                      <>
                                        <button
                                          onClick={() => handleAdminStatusUpdate(req.id, 'approved')}
                                          className="px-2.5 py-1 rounded bg-brand-yellow hover:scale-[1.03] text-slate-950 text-[10px] font-black transition cursor-pointer flex items-center gap-1 shadow-sm shadow-brand-yellow/10"
                                          title="Add to Playlist"
                                          type="button"
                                        >
                                          <Check className="w-3 h-3" />
                                          <span>In Playlist</span>
                                        </button>
                                        <button
                                          onClick={() => handleAdminStatusUpdate(req.id, 'played')}
                                          className="px-2.5 py-1 rounded bg-purple-950/60 border border-purple-800 text-purple-300 hover:bg-purple-900 text-[10px] font-bold transition cursor-pointer flex items-center gap-1"
                                          title="Mark as Already Played"
                                          type="button"
                                        >
                                          <CheckCircle className="w-3 h-3" />
                                          <span>Play</span>
                                        </button>
                                      </>
                                    )}

                                    {/* Delete button */}
                                    <button
                                      onClick={() => handleAdminDeleteSource(req.id)}
                                      className="px-2.5 py-1 rounded bg-slate-950 hover:bg-red-500 hover:text-white text-red-400 border border-red-500/20 hover:border-transparent text-[10px] font-bold transition cursor-pointer flex items-center gap-1"
                                      title="Delete track from roster list"
                                      type="button"
                                    >
                                      <Trash2 className="w-3 h-3" />
                                      <span>Delete</span>
                                    </button>
                                  </div>
                                </td>

                              </tr>
                            );
                          })
                        )
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

            </motion.div>
          )}
        </AnimatePresence>

      </main>

      {/* POPUP SIMULATION IDENTITY ADJUSTER */}
      <AnimatePresence>
        {showRoleSelector && (
          <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4 z-50">
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-slate-900 border-2 border-yellow-400 max-w-sm w-full rounded-2xl overflow-hidden shadow-2xl relative"
            >
              <div className="h-1.5 w-full bg-gradient-to-r from-[#E40303] via-[#FF8C00] via-[#FFED00] via-[#008026] via-[#004CFF] to-[#732982]" />

              <div className="p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="font-extrabold text-white text-sm flex items-center gap-1.5">
                    <UserIcon className="w-4 h-4 text-yellow-400" />
                    <span>User Authentication</span>
                  </h3>
                  <button
                    onClick={() => setShowRoleSelector(false)}
                    className="p-1 hover:bg-slate-800 rounded-full transition cursor-pointer"
                  >
                    <X className="w-4 h-4 text-slate-400" />
                  </button>
                </div>

                {isFirebaseConfigured && (
                  <div className="bg-slate-950/40 p-3.5 rounded-xl border border-slate-800/60 space-y-2.5" id="rpd-auth-portal-block">
                    <p className="text-[10px] font-black uppercase text-yellow-400 tracking-wider flex items-center gap-1">
                      <Sparkles className="w-3.5 h-3.5 animate-pulse" />
                      <span>Security: True Google Auth</span>
                    </p>
                    {currentUser && !currentUser.isSimulated ? (
                      <div className="space-y-3">
                        <div className="flex items-center gap-2 bg-slate-900 border border-slate-800 p-2 rounded-xl text-left">
                          {currentUser.photoURL ? (
                            <img
                              src={currentUser.photoURL}
                              alt={currentUser.displayName}
                              className="w-8 h-8 rounded-full border border-brand-yellow object-cover"
                              referrerPolicy="no-referrer"
                            />
                          ) : (
                            <div className="w-8 h-8 rounded-full bg-brand-yellow text-slate-950 flex items-center justify-center font-black text-xs">
                              {currentUser.displayName.charAt(0)}
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-bold text-white truncate leading-tight">{currentUser.displayName}</p>
                            <p className="text-[9px] text-slate-400 truncate leading-normal mt-0.5">{currentUser.email}</p>
                          </div>
                        </div>

                        {isAdmin ? (
                          <div className="space-y-2.5">
                            <div className="bg-emerald-500/10 border border-emerald-500/30 rounded-xl p-2.5 text-left">
                              <p className="text-[10px] font-black text-emerald-400 uppercase tracking-widest flex items-center gap-1">
                                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-ping" />
                                <span>👑 Admin Access Active</span>
                              </p>
                              <p className="text-[9px] text-slate-400 leading-normal mt-0.5">
                                You are logged in as the organizer. Use the toggles below to alternate between views:
                              </p>
                            </div>
                            
                            <div className="grid grid-cols-2 gap-2">
                              <button
                                onClick={() => {
                                  setUserRole('user');
                                  setShowRoleSelector(false);
                                }}
                                className={`py-2 px-3 rounded-xl font-black text-[10px] uppercase flex items-center justify-center gap-1 cursor-pointer transition active:scale-95 ${
                                  userRole === 'user'
                                    ? 'bg-brand-yellow text-slate-950 font-black shadow-md shadow-brand-yellow/10'
                                    : 'bg-slate-850 text-slate-400 hover:text-slate-200 border border-slate-800'
                                }`}
                              >
                                🕺 Dancer View
                              </button>
                              <button
                                onClick={() => {
                                  setUserRole('organizer');
                                  setShowRoleSelector(false);
                                }}
                                className={`py-2 px-3 rounded-xl font-black text-[10px] uppercase flex items-center justify-center gap-1 cursor-pointer transition active:scale-95 ${
                                  userRole === 'organizer'
                                    ? 'bg-brand-yellow text-slate-950 font-black shadow-md shadow-brand-yellow/10'
                                    : 'bg-slate-850 text-slate-400 hover:text-slate-200 border border-slate-800'
                                }`}
                              >
                                👑 Organizer
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="bg-amber-500/10 border border-amber-500/20 rounded-xl p-2.5 text-left text-center">
                            <p className="text-[10px] font-bold text-amber-400">Standard Dancer Account</p>
                            <p className="text-[9px] text-slate-400 leading-normal mt-0.5">
                              Ask the event administrator to grant admin rights to this account.
                            </p>
                          </div>
                        )}
                      </div>
                    ) : (
                      <>
                        <button
                          onClick={() => {
                            triggerGoogleSignInFlow();
                            setShowRoleSelector(false);
                          }}
                          className="w-full py-2.5 px-3 rounded-xl bg-brand-yellow font-black text-slate-950 text-xs uppercase flex items-center justify-center gap-1.5 transition hover:brightness-110 active:scale-98 cursor-pointer shadow-md shadow-brand-yellow/10"
                        >
                          <LogIn className="w-4 h-4" />
                          <span>Sign In with Google</span>
                        </button>
                        
                        {/* LINE / Instagram Browser warning card */}
                        <div className="bg-amber-500/10 border border-amber-500/20 rounded-xl p-3 text-left space-y-1.5">
                          <p className="text-[10px] font-black text-amber-400 uppercase tracking-wider flex items-center gap-1">
                            <Instagram className="w-3.5 h-3.5 shrink-0" />
                            <span>สําหรับผู้ใช้ LINE / Instagram / FB</span>
                          </p>
                          <p className="text-[9px] text-slate-350 leading-relaxed">
                            เนื่องจากนโยบายความปลอดภัยสูงสุดของ Google ระบบล็อกอินจะไม่สามารถกดยืนยันตัวภายในเบราวเซอร์ของแอปโซเชียลตรงๆ ได้
                          </p>
                          <p className="text-[9px] text-brand-yellow font-bold leading-normal">
                            💡 วิธีแก้ไข: กรุณากดปุ่มเมนูจุดสามจุด <span className="font-extrabold">(...)</span> หรือสัญลักษณ์แชร์ที่มุมจอ แล้วเลือก <span className="underline">"เปิดใน Safari"</span> หรือ <span className="underline">"เปิดใน Chrome" (Open in Browser)</span>
                          </p>
                        </div>

                        <p className="text-[9px] text-slate-400 text-center leading-normal pt-1">
                          To access both <strong>Organizer</strong> and <strong>Dancer</strong> views, you must authenticate securely via Google using an authorized <strong className="text-white">Organizer</strong> account.
                        </p>
                      </>
                    )}
                  </div>
                )}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* VOTER BREAKDOWN MODAL */}
      <AnimatePresence>
        {viewingVotersSong && (
          <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4 z-50">
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-slate-900 border-2 border-brand-yellow max-w-sm w-full rounded-2xl overflow-hidden shadow-2xl relative"
            >
              <div className="h-1.5 w-full bg-brand-yellow" />

              <div className="p-5 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-0.5">
                    <span className="text-[9px] font-black uppercase text-brand-yellow tracking-widest block">
                      Track Voters List
                    </span>
                    <h3 className="font-extrabold text-white text-xs sm:text-sm leading-snug">
                      {viewingVotersSong.title}
                    </h3>
                    <p className="text-[10px] text-slate-400 font-medium">
                      Artist: {viewingVotersSong.artist}
                    </p>
                  </div>
                  <button
                    onClick={() => setViewingVotersSong(null)}
                    className="p-1 hover:bg-slate-800 rounded-full transition cursor-pointer flex-shrink-0"
                    type="button"
                  >
                    <X className="w-4 h-4 text-slate-400 hover:text-white" />
                  </button>
                </div>

                <div className="bg-slate-950/50 rounded-xl border border-slate-800/80 p-3 flex items-center justify-between">
                  <span className="text-[10px] font-extrabold text-slate-350 uppercase tracking-wide">Total Upvotes</span>
                  <span className="px-2 py-0.5 rounded bg-brand-yellow text-slate-950 font-black text-[10px] uppercase flex items-center gap-1.5 shadow-sm shadow-brand-yellow/10">
                    <ThumbsUp className="w-3 h-3" />
                    <span>{viewingVotersSong.votesCount} {viewingVotersSong.votesCount === 1 ? 'vote' : 'votes'}</span>
                  </span>
                </div>

                <div className="space-y-1.5 max-h-[220px] overflow-y-auto pr-1 scrollbar-thin scrollbar-thumb-slate-800">
                  {(() => {
                    const modalVoters = getMergedVotersForSong(viewingVotersSong);
                    if (loadingModalVoters && modalVoters.length === 0) {
                      return (
                        <div className="text-center py-6 text-slate-400 text-xs">
                          Loading voter profiles...
                        </div>
                      );
                    }
                    if (modalVoters.length === 0) {
                      return (
                        <div className="text-center py-4 text-slate-500 space-y-1">
                          <p className="text-[11px] italic">No custom user votes logged yet.</p>
                          <p className="text-[9px] text-slate-500 max-w-xs mx-auto">
                            This track currently has default starting upvotes. Custom user clicks will log attendee profiles.
                          </p>
                        </div>
                      );
                    }
                    return (
                      <div className="space-y-1.5">
                        <p className="text-[9px] font-black text-slate-500 uppercase tracking-wider mb-1">
                          Dancers who cast a vote ({modalVoters.length}):
                        </p>
                        {modalVoters.map((voter, index) => (
                          <div
                            key={voter.uid + '-' + index}
                            className="flex items-center gap-2 bg-slate-950/50 border border-slate-850 p-2 rounded-xl text-left"
                          >
                            <div className="w-6 h-6 rounded-full bg-slate-900 border border-slate-800 text-brand-yellow flex items-center justify-center font-black text-[10px]">
                              {voter.displayName.charAt(0).toUpperCase()}
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-bold text-white truncate leading-tight">
                                {voter.displayName}
                              </p>
                              {voter.email && (
                                <p className="text-[9px] text-slate-400 truncate leading-none mt-0.5">
                                  {voter.email}
                                </p>
                              )}
                            </div>
                            <div className="flex flex-col items-end gap-0.5 flex-shrink-0">
                              <span className="text-[8px] font-medium text-slate-500 bg-slate-900 border border-slate-800 px-1.5 py-0.5 rounded flex items-center gap-1">
                                <span className="h-1 w-1 rounded-full bg-emerald-400" />
                                <span>Signed</span>
                              </span>
                              {voter.deviceId && (
                                <span className="text-[7.5px] font-mono text-emerald-400/80 bg-emerald-950/40 px-1.5 py-0.5 rounded border border-emerald-500/20" title={`Verified Unique Device Fingerprint: ${voter.deviceId}`}>
                                  🔒 Dev: {voter.deviceId.slice(0, 8)}
                                </span>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    );
                  })()}
                </div>

                <div className="pt-1.5">
                  <button
                    onClick={() => setViewingVotersSong(null)}
                    className="w-full py-2 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-extrabold text-xs uppercase cursor-pointer transition text-center"
                    type="button"
                  >
                    Close Roster
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* EDIT EVENT DETAILS MODAL */}
      <AnimatePresence>
        {editingEventId !== null && (
          <div className="fixed inset-0 bg-slate-950/85 backdrop-blur-md flex items-center justify-center p-4 z-50">
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-slate-900 border-2 border-brand-yellow max-w-md w-full rounded-3xl overflow-hidden shadow-2xl relative"
            >
              <div className="h-1.5 w-full bg-brand-yellow" />
              
              <form onSubmit={handleUpdateEvent} className="p-6 space-y-4">
                <div className="flex items-start justify-between gap-3 pb-2 border-b border-slate-800">
                  <div className="space-y-0.5">
                    <span className="text-[9px] font-black uppercase text-brand-yellow tracking-widest block">
                      Organizer Workspace
                    </span>
                    <h3 className="font-extrabold text-white text-sm sm:text-base leading-snug flex items-center gap-2">
                      <Edit className="w-4 h-4 text-brand-yellow" />
                      <span>Edit Event Details / แก้ไขรายละเอียดอีเวนต์</span>
                    </h3>
                  </div>
                  <button
                    onClick={() => setEditingEventId(null)}
                    className="p-1 hover:bg-slate-800 rounded-full transition cursor-pointer flex-shrink-0"
                    type="button"
                  >
                    <X className="w-4 h-4 text-slate-400 hover:text-white" />
                  </button>
                </div>

                {editEventSuccess && (
                  <div className="bg-emerald-950/30 border border-emerald-500/30 text-emerald-300 rounded-2xl p-4 text-center font-sans text-xs flex items-center justify-center gap-2">
                    <CheckCircle className="w-4 h-4 text-emerald-400" />
                    <span className="font-bold">Event details successfully updated!</span>
                  </div>
                )}

                <div className="space-y-3">
                  {/* Event Name */}
                  <div>
                    <label className="block text-[10px] font-black text-slate-350 uppercase tracking-wider mb-1">
                      Event Name / ชื่อกิจกรรม <span className="text-brand-yellow">*</span>
                    </label>
                    <input
                      type="text"
                      value={editEventName}
                      onChange={(e) => setEditEventName(e.target.value)}
                      placeholder="e.g. Bangkok Random Play Dance Pride Fest 2026"
                      required
                      className="w-full bg-slate-950 border border-slate-800 focus:border-brand-yellow rounded-xl px-3.5 py-2.5 text-xs text-white placeholder-slate-650 transition outline-none"
                    />
                  </div>

                  {/* Location/Place */}
                  <div>
                    <label className="block text-[10px] font-black text-slate-350 uppercase tracking-wider mb-1">
                      Location / สถานที่จัดงาน <span className="text-brand-yellow">*</span>
                    </label>
                    <input
                      type="text"
                      value={editEventPlace}
                      onChange={(e) => setEditEventPlace(e.target.value)}
                      placeholder="e.g. Siam Square Block I Walking Street, Bangkok"
                      required
                      className="w-full bg-slate-950 border border-slate-800 focus:border-brand-yellow rounded-xl px-3.5 py-2.5 text-xs text-white placeholder-slate-650 transition outline-none"
                    />
                  </div>

                  {/* Date, Start Time, End Time */}
                  <div className="grid grid-cols-3 gap-2.5">
                    <div className="col-span-1">
                      <label className="block text-[10px] font-black text-slate-350 uppercase tracking-wider mb-1">
                        Date / วันที่ <span className="text-brand-yellow">*</span>
                      </label>
                      <input
                        type="date"
                        value={editEventDate}
                        onChange={(e) => setEditEventDate(e.target.value)}
                        required
                        className="w-full bg-slate-950 border border-slate-800 focus:border-brand-yellow rounded-xl px-3 py-2 text-xs text-white transition outline-none"
                      />
                    </div>
                    <div className="col-span-1">
                      <label className="block text-[10px] font-black text-slate-355 uppercase tracking-wider mb-1">
                        Start / เวลาเริ่ม <span className="text-brand-yellow">*</span>
                      </label>
                      <input
                        type="time"
                        value={editEventStartTime}
                        onChange={(e) => setEditEventStartTime(e.target.value)}
                        required
                        className="w-full bg-slate-950 border border-slate-800 focus:border-brand-yellow rounded-xl px-3 py-2 text-xs text-white transition outline-none"
                      />
                    </div>
                    <div className="col-span-1">
                      <label className="block text-[10px] font-black text-slate-355 uppercase tracking-wider mb-1">
                        End / เวลาสิ้นสุด
                      </label>
                      <input
                        type="time"
                        value={editEventEndTime}
                        onChange={(e) => setEditEventEndTime(e.target.value)}
                        className="w-full bg-slate-950 border border-slate-800 focus:border-brand-yellow rounded-xl px-3 py-2 text-xs text-white transition outline-none"
                      />
                    </div>
                  </div>

                  {/* Instagram URL */}
                  <div>
                    <label className="block text-[10px] font-black text-slate-355 uppercase tracking-wider mb-1 flex items-center gap-1">
                      <Instagram className="w-3 h-3 text-pink-500" />
                      <span>Instagram Poster Post URL</span>
                    </label>
                    <input
                      type="url"
                      value={editEventInstagramUrl}
                      onChange={(e) => setEditEventInstagramUrl(e.target.value)}
                      placeholder="e.g. https://www.instagram.com/p/..."
                      className="w-full bg-slate-950 border border-slate-800 focus:border-brand-yellow rounded-xl px-3.5 py-2.5 text-xs text-white placeholder-slate-650 transition outline-none"
                    />
                  </div>
                </div>

                <div className="pt-3 flex items-center justify-end gap-2.5">
                  <button
                    onClick={() => setEditingEventId(null)}
                    className="px-4 py-2 bg-slate-950 border border-slate-800 hover:border-slate-700 text-slate-350 hover:text-white font-extrabold text-xs uppercase rounded-xl cursor-pointer transition text-center"
                    type="button"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-5 py-2 bg-brand-yellow hover:brightness-110 active:scale-98 text-slate-950 font-black text-xs uppercase rounded-xl cursor-pointer transition text-center shadow-lg shadow-brand-yellow/10 flex items-center gap-1"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>Save Changes</span>
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ANTI-CHEAT MULTI-ACCOUNT PROTECTION MODAL */}
      <AnimatePresence>
        {antiCheatAlert && antiCheatAlert.isOpen && (
          <div className="fixed inset-0 bg-slate-950/85 backdrop-blur-md flex items-center justify-center p-4 z-50">
            <motion.div
              initial={{ scale: 0.95, opacity: 0, y: 8 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.95, opacity: 0, y: 8 }}
              className="bg-slate-900 border-2 border-amber-500 max-w-md w-full rounded-3xl overflow-hidden shadow-2xl relative"
            >
              <div className="h-1.5 w-full bg-gradient-to-r from-amber-500 via-rose-500 to-amber-500" />
              
              <div className="p-6 space-y-4 text-left">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <div className="p-2 rounded-xl bg-amber-500/15 text-amber-400 border border-amber-500/30 flex-shrink-0">
                      <ShieldAlert className="w-5 h-5" />
                    </div>
                    <div>
                      <span className="text-[9px] font-black uppercase text-amber-400 tracking-widest block">
                        Anti-Cheat Protection
                      </span>
                      <h3 className="font-extrabold text-white text-sm sm:text-base leading-snug">
                        {antiCheatAlert.title || 'Multi-Account Vote Restricted'}
                      </h3>
                    </div>
                  </div>
                  <button
                    onClick={() => setAntiCheatAlert(null)}
                    className="p-1 hover:bg-slate-800 rounded-full transition cursor-pointer text-slate-400 hover:text-white"
                    type="button"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="bg-slate-950/70 border border-slate-800/80 rounded-2xl p-4 text-xs text-slate-300 leading-relaxed space-y-2.5">
                  <p className="font-medium text-slate-200">
                    {antiCheatAlert.message}
                  </p>
                  <div className="pt-2 border-t border-slate-850 text-[11px] text-slate-400 space-y-1">
                    <p className="flex items-center gap-1.5 text-amber-300/90 font-bold">
                      <ShieldCheck className="w-3.5 h-3.5 flex-shrink-0" />
                      <span>Fair Play & Community Integrity</span>
                    </p>
                    <p>
                      To ensure an authentic, fair ranking for all dancers, each physical device (phone/computer) is limited to 1 vote per track. Switching Google accounts on the same device does not grant extra votes.
                    </p>
                  </div>
                </div>

                <div className="pt-2 flex items-center justify-end">
                  <button
                    type="button"
                    onClick={() => setAntiCheatAlert(null)}
                    className="px-5 py-2.5 bg-amber-500 hover:bg-amber-400 active:scale-95 text-slate-950 font-black text-xs uppercase rounded-xl transition cursor-pointer shadow-md shadow-amber-500/20"
                  >
                    Understood / รับทราบ
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* FOOTER */}
      <footer className="border-t border-slate-900 bg-slate-950/60 py-6 px-4 mt-8 text-center text-xs text-slate-500">
        <div className="max-w-5xl mx-auto space-y-1.5">
          <p className="font-semibold text-slate-400 flex items-center justify-center gap-1">
            พื้นที่ของบางกอกระบำสุ่ม Bangkok Random Dance เป็นพื้นที่ SafeSpace สำหรับทุกคน.
          </p>
          <p className="text-[10px] text-slate-500">
            Bangkok Random Dance • For work contact 094-9422597 K.Mind
          </p>
        </div>
      </footer>

    </div>
  );
}
