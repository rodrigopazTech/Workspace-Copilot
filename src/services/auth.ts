/**
 * Google Workspace OAuth Authentication via Firebase Auth
 * Scopes configured: Drive (readonly), Calendar (readonly), Gmail (readonly), Tasks (readonly)
 */
import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  GoogleAuthProvider,
  onAuthStateChanged,
  User,
  signOut,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

export const WORKSPACE_SCOPES = [
  'https://www.googleapis.com/auth/drive',
  'https://www.googleapis.com/auth/documents',
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/presentations',
  'https://www.googleapis.com/auth/contacts',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.readonly',
  'https://www.googleapis.com/auth/gmail.modify',
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/tasks',
  'https://www.googleapis.com/auth/tasks.readonly',
  'https://www.googleapis.com/auth/forms.body.readonly',
  'https://www.googleapis.com/auth/forms.responses.readonly',
  'https://www.googleapis.com/auth/meetings.space.readonly',
];

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);

const provider = new GoogleAuthProvider();
// Add all Workspace scopes
WORKSPACE_SCOPES.forEach((scope) => provider.addScope(scope));

// Standard account selection without forcing offline code flow
provider.setCustomParameters({
  prompt: 'select_account',
});

// Flag to indicate if we are in the middle of a sign-in flow
let isSigningIn = false;
// Cache the access token in memory (never in localStorage/sessionStorage as required)
let cachedAccessToken: string | null = null;

// Callbacks registered by the app
let authSuccessCallback: ((user: User, token: string) => void) | null = null;
let authFailureCallback: (() => void) | null = null;

/**
 * Checks if the current page load is returning from a Google OAuth redirect.
 * If so, extracts the access token and user credential.
 */
export const checkRedirectResult = async (): Promise<{ user: User; accessToken: string } | null> => {
  try {
    const result = await getRedirectResult(auth);
    if (result) {
      const credential = GoogleAuthProvider.credentialFromResult(result);
      if (credential?.accessToken) {
        cachedAccessToken = credential.accessToken;
        console.log('Successfully retrieved access token from redirect result');
        return { user: result.user, accessToken: cachedAccessToken };
      }
    }
  } catch (error) {
    console.warn('Error checking redirect result:', error);
  }
  return null;
};

// Initialize auth state listener. Call this on app load.
export const initAuth = (
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: () => void
) => {
  if (onAuthSuccess) authSuccessCallback = onAuthSuccess;
  if (onAuthFailure) authFailureCallback = onAuthFailure;

  // 1. Immediately check for a redirect result (in case user was redirected from Google consent)
  checkRedirectResult().then((redirectRes) => {
    if (redirectRes && authSuccessCallback) {
      authSuccessCallback(redirectRes.user, redirectRes.accessToken);
    }
  });

  // 2. Listen for Firebase Auth state changes
  return onAuthStateChanged(auth, async (user: User | null) => {
    if (user) {
      if (cachedAccessToken) {
        if (authSuccessCallback) authSuccessCallback(user, cachedAccessToken);
      } else if (!isSigningIn) {
        // If user is recognized by Firebase Auth but token not in memory,
        // re-check if redirect result has the token
        const redirectRes = await checkRedirectResult();
        if (redirectRes && authSuccessCallback) {
          authSuccessCallback(redirectRes.user, redirectRes.accessToken);
          return;
        }

        // Token not available in memory; prompt sign-in to get fresh Workspace access token
        cachedAccessToken = null;
        if (authFailureCallback) authFailureCallback();
      }
    } else {
      cachedAccessToken = null;
      if (authFailureCallback) authFailureCallback();
    }
  });
};

/**
 * Initiates Google Sign-In. Tries popup first; if popup is blocked or fails due to
 * iframe restrictions, falls back seamlessly to redirect.
 */
export const googleSignIn = async (): Promise<{ user: User; accessToken: string } | null> => {
  try {
    isSigningIn = true;
    let result;

    try {
      result = await signInWithPopup(auth, provider);
    } catch (popupError: any) {
      console.warn('signInWithPopup failed, assessing fallback:', popupError.code, popupError.message);

      // If popup is blocked or closed or cross-origin restricted, attempt redirect
      if (
        popupError.code === 'auth/popup-blocked' ||
        popupError.code === 'auth/cancelled-popup-request' ||
        popupError.code === 'auth/popup-closed-by-user' ||
        popupError.message?.toLowerCase().includes('popup')
      ) {
        console.log('Initiating signInWithRedirect fallback...');
        await signInWithRedirect(auth, provider);
        return null;
      }
      throw popupError;
    }

    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Failed to get access token from Google Auth. Please check permissions.');
    }

    cachedAccessToken = credential.accessToken;

    if (authSuccessCallback) {
      authSuccessCallback(result.user, cachedAccessToken);
    }

    return { user: result.user, accessToken: cachedAccessToken };
  } catch (error: unknown) {
    console.error('Sign in error:', error);
    throw error;
  } finally {
    isSigningIn = false;
  }
};

export const getAccessToken = async (): Promise<string | null> => {
  return cachedAccessToken;
};

export const setCachedAccessToken = (token: string | null) => {
  cachedAccessToken = token;
};

export const logout = async () => {
  await signOut(auth);
  cachedAccessToken = null;
  if (authFailureCallback) authFailureCallback();
};
