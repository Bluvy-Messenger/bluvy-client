/** A key that the system gives this browser or window, used only here: nothing about it is sent. */
export interface LocalKey { id: string; transports: string[] }

const random = (length: number) => crypto.getRandomValues(new Uint8Array(length));

/** The system says that it checked the person (face, finger, PIN), not only that someone was there. */
function assertVerified(authenticatorData: ArrayBuffer): void {
  if (!(new Uint8Array(authenticatorData)[32]! & 4)) throw new DOMException('Not verified', 'NotAllowedError');
}

export async function createLocalKey(): Promise<LocalKey> {
  const { rawId, response } = await navigator.credentials.create({ publicKey: {
    rp: { name: 'Bluvy Messenger' },
    user: { id: random(16), name: 'Bluvy Messenger', displayName: 'Bluvy Messenger' },
    challenge: random(32),
    pubKeyCredParams: [-7, -257].map(alg => ({ type: 'public-key' as const, alg })),
    authenticatorSelection: { residentKey: 'discouraged', userVerification: 'required' },
  } }) as PublicKeyCredential & { response: AuthenticatorAttestationResponse };
  assertVerified(response.getAuthenticatorData());
  return { id: btoa(String.fromCharCode(...new Uint8Array(rawId))), transports: response.getTransports() };
}

export async function verifyLocalKey({ id, transports }: LocalKey): Promise<void> {
  const { response } = await navigator.credentials.get({ publicKey: {
    challenge: random(32),
    allowCredentials: [{ type: 'public-key', id: Uint8Array.from(atob(id), c => c.charCodeAt(0)), transports: transports as AuthenticatorTransport[] }],
    userVerification: 'required',
  } }) as PublicKeyCredential & { response: AuthenticatorAssertionResponse };
  assertVerified(response.authenticatorData);
}
