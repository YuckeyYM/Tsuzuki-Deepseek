// The Face ID lock. The phone checks the face (or its passcode) and only tells the app yes or no.
// It hides the screen from other people. It does not encrypt what is saved.
const random = (n) => crypto.getRandomValues(new Uint8Array(n));
const text = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const bytes = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export async function canLock() {
  try { return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable(); } catch { return false; }
}
const plain = (e) => new Error(e?.name === 'NotAllowedError' || e?.name === 'AbortError' ? 'Face ID was stopped or did not work. Try again.' : "Face ID doesn't work here: " + (e?.message || e));

/** Makes a passkey on this phone. The same user number replaces an older one, so they don't pile up. */
export async function create(user) {
  const id = user || text(random(16));
  try {
    const c = await navigator.credentials.create({ publicKey: {
      challenge: random(32), rp: { name: 'Tsuzuki' }, user: { id: bytes(id), name: 'Tsuzuki lock', displayName: 'Tsuzuki lock' },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'preferred', userVerification: 'required' }, timeout: 120000 } });
    return { key: text(c.rawId), user: id };
  } catch (e) { throw plain(e); }
}
/** Resolves only when the phone says it checked the person, not just a tap. */
export async function check(key) {
  let c;
  try {
    c = await navigator.credentials.get({ publicKey: { challenge: random(32), userVerification: 'required', timeout: 120000,
      allowCredentials: [{ type: 'public-key', id: bytes(key), transports: ['internal'] }] } });
  } catch (e) { throw plain(e); }
  const verified = new Uint8Array(c?.response?.authenticatorData || 0)[32] & 4;
  if (!verified || text(c.rawId) !== key) throw new Error('Face ID was stopped or did not work. Try again.');
}

export const GRACE = 60000;
/** Coming back within a minute needs no Face ID. A clock that went backwards does not count as short. */
export const tooLong = (left, now) => { const away = now - left; return !(away >= 0 && away < GRACE); };
