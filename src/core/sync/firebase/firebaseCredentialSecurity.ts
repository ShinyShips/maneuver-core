const CREDENTIAL_SECRET_BYTES = 32;

export function createFirebaseCredentialSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(CREDENTIAL_SECRET_BYTES));
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);

  return toBase64Url(binary);
}

export async function hashFirebaseCredentialSecret(secret: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret));

  return [...new Uint8Array(digest)]
    .map(byte => byte.toString(16).padStart(2, '0'))
    .join('');
}

function toBase64Url(binary: string): string {
  const encoded =
    typeof btoa === 'function'
      ? btoa(binary)
      : Buffer.from(binary, 'binary').toString('base64');

  return encoded.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/u, '');
}
