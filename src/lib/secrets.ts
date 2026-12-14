// Nothing matching these ever reaches a model. Enforced in github.ts at the
// only place file contents are read, so there is one gate, not many.
const BLOCKED = [
  /(^|\/)\.env(\..*)?$/i,
  /(^|\/)\.npmrc$/i,
  /(^|\/)\.netrc$/i,
  /\.pem$/i,
  /\.key$/i,
  /\.p12$/i,
  /\.pfx$/i,
  /(^|\/)id_rsa/i,
  /(^|\/)secrets?\./i,
  /(^|\/)credentials?\./i,
  /(^|\/)service-account.*\.json$/i,
  /(^|\/)\.git\//i,
];

export function isSecretPath(path: string): boolean {
  return BLOCKED.some((re) => re.test(path));
}

export function assertNotSecret(path: string): void {
  if (isSecretPath(path)) {
    throw new Error(`Refusing to read "${path}": secret or settings file, never sent to a model.`);
  }
}

// Belt and braces: redact anything that still looks like a key in text we
// are about to send (error logs can carry them).
const KEY_SHAPED = /\b(sk|pk|ghp|gho|ghs|fw|rk|xoxb|AKIA)[-_a-zA-Z0-9]{12,}\b/g;
const BEARER = /Bearer\s+[A-Za-z0-9._\-]{16,}/g;

export function redact(text: string): string {
  return text.replace(KEY_SHAPED, '[redacted-key]').replace(BEARER, 'Bearer [redacted]');
}
