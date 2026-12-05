import crypto from 'node:crypto';
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

export const MID_ADMIN_EMAIL = 'mid@admin.midhealth.local';

function localOrigin(value) {
  const url = new URL(value);
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || url.port !== '9099') {
    throw new Error('The admin identity lookup must use the local Firebase Auth Emulator on port 9099.');
  }
  return url.origin;
}

async function emulatorRequest(authOrigin, apiKey, method, body) {
  const response = await fetch(`${authOrigin}/identitytoolkit.googleapis.com/v1/${method}?key=${encodeURIComponent(apiKey)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`Firebase Auth Emulator rejected the local admin session (HTTP ${response.status}).`);
  return payload;
}

/**
 * Creates a short-lived local Auth Emulator session for the existing MidHealth admin.
 * It never creates or changes the user, email, role, or password.
 */
export async function getExistingMidAdminSession(database, authEmulatorUrl, apiKey = 'midhealth-local-demo-api-key') {
  const authOrigin = localOrigin(authEmulatorUrl);
  process.env.FIREBASE_AUTH_EMULATOR_HOST = new URL(authOrigin).host;
  const app = initializeApp({ projectId: 'demo-midhealth' }, `midhealth-admin-check-${crypto.randomUUID()}`);
  try {
    const auth = getAuth(app);
    let authUser;
    try {
      authUser = await auth.getUserByEmail(MID_ADMIN_EMAIL);
    } catch (error) {
      if (error?.code === 'auth/user-not-found') {
        return { available: false, reason: `${MID_ADMIN_EMAIL} is not present in the local Firebase Auth Emulator.` };
      }
      throw error;
    }

    const result = await database.from('app_users')
      .select('email,role,status,firebase_uid')
      .eq('email', MID_ADMIN_EMAIL)
      .maybeSingle();
    if (result.error) throw new Error(`Could not check the local MidHealth admin record: ${result.error.message}`);
    if (!result.data || result.data.role !== 'admin' || result.data.status !== 'active'
      || result.data.firebase_uid !== authUser.uid) {
      return { available: false, reason: `${MID_ADMIN_EMAIL} is not linked to an active admin record in the local database.` };
    }

    const customToken = await auth.createCustomToken(authUser.uid);
    const signIn = await emulatorRequest(authOrigin, apiKey, 'accounts:signInWithCustomToken', {
      token: customToken,
      returnSecureToken: true,
    });
    if (!signIn.idToken) throw new Error('Firebase Auth Emulator did not return a local admin session.');
    const lookup = await emulatorRequest(authOrigin, apiKey, 'accounts:lookup', { idToken: signIn.idToken });
    const signedInUser = lookup.users?.[0];
    if (signedInUser?.localId !== authUser.uid || signedInUser?.email?.toLowerCase() !== MID_ADMIN_EMAIL) {
      throw new Error('The local admin session identity did not match the existing MidHealth account.');
    }
    return { available: true, email: MID_ADMIN_EMAIL, idToken: signIn.idToken };
  } finally {
    await app.delete();
  }
}
