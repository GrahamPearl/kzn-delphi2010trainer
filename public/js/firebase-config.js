/**
 * @file firebase-config.js
 * Central Firebase bootstrap (modular SDK, version pinned).
 *
 * Every other module imports `app`, `auth`, `db` and the SDK re-exports from HERE,
 * so the SDK version lives in exactly one place (PINNED_SDK_VERSION).
 *
 * Offline / local-first note: to avoid the CDN at school, download the four SDK files
 * for PINNED_SDK_VERSION into public/vendor/firebase/ and change SDK_BASE below.
 *
 * Security note: the web config below is NOT secret (it identifies the project).
 * Access control is enforced entirely by firestore.rules.
 */

/** Exact Firebase JS SDK version (v10 modular). Bump deliberately, never use "latest". */
export const PINNED_SDK_VERSION = "10.14.1";

/** Base URL that serves the SDK ES modules. */
const SDK_BASE = new URL("../vendor/firebase", import.meta.url).href;

const appSdk = await import(`${SDK_BASE}/firebase-app.js`);
const authSdk = await import(`${SDK_BASE}/firebase-auth.js`);
const fsSdk = await import(`${SDK_BASE}/firebase-firestore.js`);

/**
 * Firebase web-app configuration. REPLACE with the values from
 * Firebase console → Project settings → Your apps → SDK setup and configuration.
 * @type {{apiKey:string, authDomain:string, projectId:string, storageBucket:string, messagingSenderId:string, appId:string}}
 */
export const firebaseConfig = {
  apiKey: "AIzaSyCE_r9OyBd00T6q-D0tXDdKEvx-enWD9Ak",
  authDomain: "kzn-inft-delphi-trainer.firebaseapp.com",
  projectId: "kzn-inft-delphi-trainer",
  storageBucket: "kzn-inft-delphi-trainer.firebasestorage.app",
  messagingSenderId: "614146124942",
  appId: "1:614146124942:web:103d111b81ea7a4f32addf"
};

/** Name of the throw-away app used to create Auth users without touching the primary session. */
export const PROVISIONER_APP_NAME = "Provisioner";

/** Primary app: the signed-in teacher/admin/student session lives here. */
export const app = appSdk.getApps().find((a) => a.name === "[DEFAULT]") ?? appSdk.initializeApp(firebaseConfig);

/** Primary Auth instance. */
export const auth = authSdk.getAuth(app);

/** Primary Firestore instance. */
export const db = fsSdk.getFirestore(app);

/**
 * Returns the secondary ("Provisioner") Auth instance.
 * Creating a user with `createUserWithEmailAndPassword(secondaryAuth, …)` signs the NEW user
 * into the secondary app only; the teacher's primary session is never replaced.
 * The caller MUST `signOut(secondaryAuth)` immediately afterwards (auth-service does).
 * @returns {import("firebase/auth").Auth}
 */
export function getProvisionerAuth() {
  const existing = appSdk.getApps().find((a) => a.name === PROVISIONER_APP_NAME);
  const secondary = existing ?? appSdk.initializeApp(firebaseConfig, PROVISIONER_APP_NAME);
  return authSdk.getAuth(secondary);
}

// Re-export SDK namespaces so feature modules never hard-code CDN URLs.
export const A = authSdk;
export const F = fsSdk;
