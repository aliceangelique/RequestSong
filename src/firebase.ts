import { initializeApp, getApp, getApps } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult, signOut, signInAnonymously } from 'firebase/auth';
import {
  initializeFirestore,
  getFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  Firestore
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

// Safe checking if Firebase is fully provisioned inside AI Studio
const isAppletConfigured = !!(
  firebaseConfig &&
  firebaseConfig.apiKey &&
  firebaseConfig.projectId
);

// Fallback configuration for external environments (GitHub, local development, Vercel, Netlify)
const githubConfig = {
  apiKey: "AIzaSyCzqUUcXTgeCgG8GdRnF5dDXkmm41-0mmA",
  authDomain: "grounded-brace-3tn3v.firebaseapp.com",
  databaseURL: "https://grounded-brace-3tn3v-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "grounded-brace-3tn3v",
  storageBucket: "grounded-brace-3tn3v.firebasestorage.app",
  messagingSenderId: "179943042801",
  appId: "1:179943042801:web:98bc10962b0fdda107c350",
  firestoreDatabaseId: "ai-studio-260a2747-db9f-45fe-b57a-5f90b977f773"
};

export const isFirebaseConfigured = isAppletConfigured || true;

const activeConfig = isAppletConfigured ? firebaseConfig : githubConfig;

const app = activeConfig
  ? (getApps().length === 0 ? initializeApp(activeConfig) : getApp())
  : null;

const databaseId = activeConfig?.firestoreDatabaseId || '(default)';

// Initialize Firestore with persistent multi-tab IndexedDB cache + long-polling fallback
// Persistent local cache dramatically reduces server read units on page refreshes/reopens.
function createFirestoreInstance(): Firestore | null {
  if (!app) return null;
  try {
    return initializeFirestore(
      app,
      {
        experimentalForceLongPolling: true,
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager()
        })
      },
      databaseId
    );
  } catch (err) {
    // Fallback if Firestore was already initialized (e.g., during HMR)
    console.warn('Firestore persistent cache init fallback:', err);
    return getFirestore(app, databaseId);
  }
}

export const db = createFirestoreInstance();
export const auth = app ? getAuth(app) : null;
export const googleProvider = new GoogleAuthProvider();

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function buildFirestoreErrorInfo(
  error: unknown,
  operationType: OperationType,
  path: string | null
): FirestoreErrorInfo {
  const errMessage = error instanceof Error ? error.message : String(error);
  return {
    error: errMessage,
    authInfo: {
      userId: auth?.currentUser?.uid || null,
      email: auth?.currentUser?.email || null,
      emailVerified: auth?.currentUser?.emailVerified || null,
      isAnonymous: auth?.currentUser?.isAnonymous || null,
      tenantId: auth?.currentUser?.tenantId || null,
      providerInfo: auth?.currentUser?.providerData?.map(provider => ({
        providerId: provider.providerId,
        email: provider.email,
      })) || [],
    },
    operationType,
    path,
  };
}

/**
 * Logs structured Firestore error info without throwing uncaught async errors
 */
export function logFirestoreError(error: unknown, operationType: OperationType, path: string | null): FirestoreErrorInfo {
  const errInfo = buildFirestoreErrorInfo(error, operationType, path);
  console.error('Firestore Error captured: ', JSON.stringify(errInfo));
  return errInfo;
}

/**
 * Global Firestore error handler that converts errors into a structured JSON string
 */
export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null): never {
  const errInfo = logFirestoreError(error, operationType, path);
  throw new Error(JSON.stringify(errInfo));
}

/**
 * Sign in helper utilizing popup login as suggested for iframe compatibility
 */
export async function signInWithGoogle() {
  if (!auth) {
    throw new Error('Firebase Auth is not initialized. Check your configurations.');
  }
  try {
    const result = await signInWithPopup(auth, googleProvider);
    return result.user;
  } catch (error) {
    console.error('Google Sign-In failed:', error);
    throw error;
  }
}

/**
 * Sign in helper utilizing redirect login for webviews and popup-restricted environments
 */
export async function signInWithGoogleRedirect() {
  if (!auth) {
    throw new Error('Firebase Auth is not initialized. Check your configurations.');
  }
  try {
    await signInWithRedirect(auth, googleProvider);
  } catch (error) {
    console.error('Google Redirect Sign-In failed:', error);
    throw error;
  }
}

/**
 * Helper to fetch redirect results on page reload
 */
export async function getGoogleRedirectResult() {
  if (!auth) return null;
  try {
    const result = await getRedirectResult(auth);
    return result?.user || null;
  } catch (error) {
    console.error('Google Redirect Retrieval failed:', error);
    throw error;
  }
}

/**
 * Sign out helper
 */
export async function handleSignOut() {
  if (!auth) return;
  try {
    await signOut(auth);
  } catch (error) {
    console.error('Sign-Out failed:', error);
    throw error;
  }
}

/**
 * Sign in anonymously for standard guest visitors
 */
export async function signInGuest() {
  if (!auth) {
    throw new Error('Firebase Auth is not initialized. Check your configurations.');
  }
  try {
    const result = await signInAnonymously(auth);
    return result.user;
  } catch (error) {
    console.error('Anonymous Sign-In failed:', error);
    throw error;
  }
}
