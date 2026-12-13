/**
 * Device Fingerprinting & Anti-Multi-Account Vote Protection Utility
 * 
 * Prevents dancers or users from logging out, switching Google accounts,
 * and artificially inflating song votes on the same physical device.
 */

// Local storage and cookie keys
const DEVICE_ID_KEY = 'rpd_device_token_id';
const DEVICE_VOTES_LEDGER_KEY = 'rpd_device_votes_ledger';

/**
 * Generates a lightweight 32-bit FNV-1a hash of a string
 */
function fnv1aHash(str: string): string {
  let hash = 2166136261;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash += (hash << 1) + (hash << 4) + (hash << 7) + (hash << 8) + (hash << 24);
  }
  return (hash >>> 0).toString(16);
}

/**
 * Creates an offscreen canvas rendering fingerprint
 */
function getCanvasFingerprint(): string {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 200;
    canvas.height = 50;
    const ctx = canvas.getContext('2d');
    if (!ctx) return 'no-canvas';

    ctx.textBaseline = 'top';
    ctx.font = "14px 'Arial', sans-serif";
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#f60';
    ctx.fillRect(125, 1, 62, 20);
    ctx.fillStyle = '#069';
    ctx.fillText('RandomDance,防刷票! 🎵', 2, 15);
    ctx.fillStyle = 'rgba(102, 204, 0, 0.7)';
    ctx.fillText('AntiCheat 2026', 4, 17);

    return fnv1aHash(canvas.toDataURL());
  } catch {
    return 'canvas-blocked';
  }
}

/**
 * Gathers stable hardware & environment traits into a stable device signature
 */
export function getHardwareFingerprint(): string {
  if (typeof window === 'undefined') return 'server_environment';

  const screenTrait = `${window.screen?.width || 0}x${window.screen?.height || 0}x${window.screen?.colorDepth || 0}@${window.devicePixelRatio || 1}`;
  const tz = Intl?.DateTimeFormat?.()?.resolvedOptions?.()?.timeZone || 'unknown_tz';
  const lang = navigator?.language || 'unknown_lang';
  const concurrency = navigator?.hardwareConcurrency || 2;
  const canvasTrait = getCanvasFingerprint();

  const rawSignature = `${screenTrait}|${tz}|${lang}|${concurrency}|${canvasTrait}`;
  return `fp_${fnv1aHash(rawSignature)}`;
}

/**
 * Reads a cookie by name
 */
function getCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const match = document.cookie.match(new RegExp('(^| )' + name + '=([^;]+)'));
  return match ? decodeURIComponent(match[2]) : null;
}

/**
 * Sets a persistent cookie
 */
function setCookie(name: string, val: string, days = 365) {
  if (typeof document === 'undefined') return;
  const date = new Date();
  date.setTime(date.getTime() + days * 24 * 60 * 60 * 1000);
  document.cookie = `${name}=${encodeURIComponent(val)};expires=${date.toUTCString()};path=/;SameSite=Lax`;
}

/**
 * Retrieves or generates the persistent Device ID token
 */
export function getDeviceId(): string {
  if (typeof window === 'undefined') return 'server_device';

  // 1. Check localStorage
  let devId = localStorage.getItem(DEVICE_ID_KEY);

  // 2. Check Cookie backup
  if (!devId) {
    devId = getCookie(DEVICE_ID_KEY);
  }

  // 3. Generate new persistent compact ID if neither exists (~18 chars to keep Firestore docs slim)
  if (!devId || devId.length < 10) {
    const hwFp = getHardwareFingerprint().replace(/^fp_/, '');
    const entropy = Math.random().toString(36).substring(2, 8);
    devId = `d_${hwFp}_${entropy}`;
  }

  // Ensure mirrored across storage layers
  try {
    localStorage.setItem(DEVICE_ID_KEY, devId);
    setCookie(DEVICE_ID_KEY, devId);
  } catch (e) {
    console.warn('Storage sync for device ID warned:', e);
  }

  return devId;
}

interface LocalVoteEntry {
  songId: string;
  voterUid: string;
  voterName: string;
  timestamp: number;
}

/**
 * Reads the local device vote ledger
 */
export function getDeviceVoteLedger(): Record<string, LocalVoteEntry> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(DEVICE_VOTES_LEDGER_KEY);
    if (!raw) return {};
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

/**
 * Records a vote in this physical device's ledger
 */
export function recordDeviceVote(songId: string, voterUid: string, voterName: string): void {
  if (typeof window === 'undefined') return;
  try {
    const ledger = getDeviceVoteLedger();
    ledger[songId] = {
      songId,
      voterUid,
      voterName: voterName || 'Anonymous Dancer',
      timestamp: Date.now()
    };
    localStorage.setItem(DEVICE_VOTES_LEDGER_KEY, JSON.stringify(ledger));
  } catch (e) {
    console.warn('Failed to record device vote locally:', e);
  }
}

/**
 * Clears a vote from this device's ledger when unvoting
 */
export function removeDeviceVote(songId: string, voterUid: string): void {
  if (typeof window === 'undefined') return;
  try {
    const ledger = getDeviceVoteLedger();
    if (ledger[songId] && ledger[songId].voterUid === voterUid) {
      delete ledger[songId];
      localStorage.setItem(DEVICE_VOTES_LEDGER_KEY, JSON.stringify(ledger));
    }
  } catch (e) {
    console.warn('Failed to remove device vote locally:', e);
  }
}

export interface AntiCheatCheckResult {
  isBlocked: boolean;
  reason?: string;
  previousVoterName?: string;
}

/**
 * Checks whether this device has already cast a vote for this song under ANY other account.
 * 
 * Compares against both:
 * 1. The Firestore voters list on the song (matching deviceId)
 * 2. The local device ledger stored in this browser
 */
export function checkDeviceAlreadyVoted(
  songId: string,
  currentUid: string,
  songVoters?: { uid: string; displayName?: string; deviceId?: string }[],
  voterUids?: string[],
  voterDevices?: string[]
): AntiCheatCheckResult {
  const currentDeviceId = getDeviceId();

  // Check 1a: Slim Firestore voterUids + voterDevices arrays
  const userAlreadyInSlimList = !!(voterUids && voterUids.includes(currentUid));
  if (!userAlreadyInSlimList && voterDevices && voterDevices.includes(currentDeviceId)) {
    return {
      isBlocked: true,
      reason: 'This device has already cast a vote for this song using another account. Multi-account voting is locked to keep the dance floor fair!'
    };
  }

  // Check 1b: Legacy Firestore voters map list
  if (songVoters && songVoters.length > 0) {
    const conflictingVoter = songVoters.find(
      (v) => v.deviceId && v.deviceId === currentDeviceId && v.uid !== currentUid
    );

    if (conflictingVoter) {
      return {
        isBlocked: true,
        reason: `This device has already cast a vote for this song using another account (${conflictingVoter.displayName || 'different user'}). Multi-account voting is locked to keep the dance floor fair!`,
        previousVoterName: conflictingVoter.displayName
      };
    }
  }

  // Check 2: Check local device ledger in this browser (in case Firestore is still syncing)
  const ledger = getDeviceVoteLedger();
  const localEntry = ledger[songId];
  if (localEntry && localEntry.voterUid !== currentUid) {
    return {
      isBlocked: true,
      reason: `This device has already recorded a vote for this song under the account of "${localEntry.voterName}". Swapping accounts on the same device to upvote is prevented.`,
      previousVoterName: localEntry.voterName
    };
  }

  return { isBlocked: false };
}

/**
 * Inspects if a song was already voted on by this device using an alternate account
 * (Used for visual indicators / tooltips in the UI)
 */
export function isSongVotedByOtherAccountOnDevice(
  songId: string,
  currentUid: string | undefined,
  songVoters?: { uid: string; displayName?: string; deviceId?: string }[],
  voterUids?: string[],
  voterDevices?: string[]
): { hasConflict: boolean; accountName?: string } {
  if (!currentUid) return { hasConflict: false };
  const currentDeviceId = getDeviceId();

  // Check slim Firestore arrays
  const userAlreadyInSlimList = !!(voterUids && voterUids.includes(currentUid));
  if (!userAlreadyInSlimList && voterDevices && voterDevices.includes(currentDeviceId)) {
    return { hasConflict: true, accountName: 'Another account' };
  }

  // Check legacy Firestore voters
  if (songVoters && songVoters.length > 0) {
    const conflict = songVoters.find(
      (v) => v.deviceId && v.deviceId === currentDeviceId && v.uid !== currentUid
    );
    if (conflict) {
      return { hasConflict: true, accountName: conflict.displayName || 'Another account' };
    }
  }

  // Check local ledger
  const ledger = getDeviceVoteLedger();
  const entry = ledger[songId];
  if (entry && entry.voterUid !== currentUid) {
    return { hasConflict: true, accountName: entry.voterName || 'Another account' };
  }

  return { hasConflict: false };
}
