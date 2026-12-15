// Nothing matching these ever reaches a model. Enforced in github.ts at the
// only places file contents and diffs are read, and again on the whole prompt
// inside callNexus, so there is one gate per path a secret could take.
const BLOCKED = [
  // env and settings files
  /(^|\/)\.env(\..*)?$/i,
  /(^|\/)\.envrc$/i,
  /(^|\/)\.dev\.vars$/i,
  /(^|\/)\.npmrc$/i,
  /(^|\/)\.yarnrc(\.yml)?$/i,
  /(^|\/)\.netrc$/i,
  /(^|\/)\.pgpass$/i,
  /(^|\/)\.vercel\//i,
  /(^|\/)\.aws\//i,
  /(^|\/)\.ssh\//i,
  /(^|\/)\.docker\/config\.json$/i,
  /\.tfvars(\.json)?$/i,
  /\.tfstate(\.backup)?$/i,
  // keys and certificates
  /\.pem$/i,
  /\.key$/i,
  /\.p12$/i,
  /\.pfx$/i,
  /\.jks$/i,
  /\.keystore$/i,
  /(^|\/)id_(rsa|dsa|ecdsa|ed25519)/i,
  /(^|\/)secrets?\./i,
  /(^|\/)credentials?\./i,
  /(^|\/)service-account.*\.json$/i,
  // lockfiles: large, no fix ever lives there, and they carry registry URLs
  /(^|\/)package-lock\.json$/i,
  /(^|\/)npm-shrinkwrap\.json$/i,
  /(^|\/)yarn\.lock$/i,
  /(^|\/)pnpm-lock\.yaml$/i,
  /(^|\/)bun\.lockb?$/i,
  // git internals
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
// are about to send or show (error logs and diffs can carry them).
// Known key prefixes, each with its own separator, so ordinary words that
// happen to start with "re" or "sk" are left alone.
// A provider prefix, an optional short environment segment, then the key
// itself: either twelve or more characters carrying a digit, or sixteen or
// more without one. Real keys meet one of those; the segments of an
// identifier like `re_render_queue_handler` or `pk_default_configuration`
// meet neither, so ordinary code is left alone.
const KEY_BODY = '(?:(?=[A-Za-z0-9]*\\d)[A-Za-z0-9]{12,}|[A-Za-z0-9]{16,})';
const KEY_SHAPED = new RegExp(
  [
    `\\b(?:sk|pk|rk|re|fw|whsec)_(?:[A-Za-z0-9]{1,8}_)?${KEY_BODY}`,
    `\\b(?:sk|pk)-(?:[A-Za-z0-9]{1,8}-)?${KEY_BODY}`,
    '\\bgh[pousr]_[A-Za-z0-9]{20,}',
    '\\bgithub_pat_[A-Za-z0-9_]{20,}',
    '\\bxox[abposr]-[A-Za-z0-9-]{10,}',
    '\\bAKIA[0-9A-Z]{16}\\b',
  ].join('|'),
  'g',
);
const BEARER = /Bearer\s+[A-Za-z0-9._\-]{16,}/g;
const PRIVATE_KEY_BLOCK = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g;
const JWT = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
// scheme://user:password@host — keep the scheme and host, drop the password
const URL_PASSWORD = /\b([a-z][a-z0-9+.-]*:\/\/[^\s:/@]+):[^\s@/]+@/gi;
// A secret-named variable given a literal value: `apiKey = "…"`,
// "password": "…", or a NAME=value line from an env file. A name that is
// only read from elsewhere (`const key = process.env.KEY`) is left alone,
// so checkout code that handles keys still reaches the model intact.
const SECRET_NAME = '[A-Za-z0-9_]*(?:SECRET|TOKEN|PASSWORD|PASSWD|API_?KEY|PRIVATE_?KEY|ACCESS_?KEY)[A-Za-z0-9_]*';
const QUOTED_ASSIGNMENT = new RegExp(
  `(["']?\\b${SECRET_NAME}["']?\\s*[:=]\\s*)(["'\`])([^"'\`\\s]{6,})\\2`,
  'gi',
);
const SECRET_NAME_UPPER =
  '[A-Z0-9_]*(?:SECRET|TOKEN|PASSWORD|PASSWD|API_?KEY|PRIVATE_?KEY|ACCESS_?KEY)[A-Z0-9_]*';
const ENV_LINE = new RegExp(`^(\\s*(?:export\\s+)?${SECRET_NAME_UPPER}=)([^\\s#]{6,})`, 'gm');

/**
 * Names of this process's own settings whose values must never leave it.
 * Matched by name, so a new key added to .env is covered without a code
 * change.
 */
const SENSITIVE_ENV_NAME = /(KEY|TOKEN|SECRET|PASSWORD|DATABASE_URL)$/i;

/**
 * Below this, a setting's value is not treated as a secret. A placeholder
 * like "change-me" would otherwise be blanked out of every ordinary comment
 * and string that happens to contain those words.
 */
export const MIN_ENV_SECRET_LENGTH = 16;

type Env = Record<string, string | undefined>;

function sensitiveEnvValues(env: Env): string[] {
  return Object.entries(env)
    .filter(([name, v]) =>
      SENSITIVE_ENV_NAME.test(name) && typeof v === 'string' && v.length >= MIN_ENV_SECRET_LENGTH)
    .map(([, v]) => v as string)
    // longest first, so a value that contains another is removed whole
    .sort((a, b) => b.length - a.length);
}

export function redact(text: string, env: Env = process.env): string {
  let out = text;
  for (const v of sensitiveEnvValues(env)) out = out.split(v).join('[redacted-env]');
  return out
    .replace(PRIVATE_KEY_BLOCK, '[redacted-private-key]')
    .replace(JWT, '[redacted-jwt]')
    .replace(URL_PASSWORD, '$1:[redacted]@')
    .replace(QUOTED_ASSIGNMENT, '$1$2[redacted]$2')
    .replace(ENV_LINE, '$1[redacted]')
    .replace(KEY_SHAPED, '[redacted-key]')
    .replace(BEARER, 'Bearer [redacted]');
}

/**
 * A commit diff as GitHub returns it, one entry per file. Files that must
 * never reach a model are dropped by path before any text is joined, and
 * only their names are kept, so the model knows a settings file changed
 * without seeing what changed in it.
 */
export function safeDiffParts(
  files: { filename?: string; status?: string; additions?: number; deletions?: number; patch?: string }[],
): string[] {
  return files
    .filter((f) => !!f.filename && !f.patch?.startsWith('Binary'))
    .map((f) =>
      isSecretPath(f.filename as string)
        ? `--- ${f.filename} (${f.status}) [contents withheld: secret or settings file]`
        : `--- ${f.filename} (${f.status}, +${f.additions}/-${f.deletions})\n${f.patch ?? ''}`,
    );
}


/**
 * Shapes that are a real credential wherever they appear: a private key
 * block, a JWT, an AWS access key id, a provider key, a bearer token, or
 * one of this process's own settings values.
 *
 * This is the check for text that must reach a model UNCHANGED — the source
 * files the patch step quotes from. Redacting those would be worse than
 * useless: the model copies its anchor text out of what it was shown, so an
 * altered copy produces an anchor that matches nothing in the real file, the
 * fix fails to apply, and nothing says why. So we do not alter that text. We
 * refuse to send a file that carries a real credential, and say which file.
 */
export function findSecrets(text: string, env: Env = process.env): string[] {
  const found: string[] = [];
  const named: [string, RegExp][] = [
    ['private key block', PRIVATE_KEY_BLOCK],
    ['JSON web token', JWT],
    ['provider API key', KEY_SHAPED],
    ['bearer token', BEARER],
    ['password in a connection URL', URL_PASSWORD],
  ];
  for (const [label, re] of named) {
    re.lastIndex = 0;
    if (re.test(text)) found.push(label);
    re.lastIndex = 0;
  }
  if (sensitiveEnvValues(env).some((v) => text.includes(v))) {
    found.push("one of Fixloop's own settings values");
  }
  return found;
}

export class SecretInSourceError extends Error {
  constructor(readonly where: string, readonly kinds: string[]) {
    super(
      `Refusing to send ${where} to a model: it contains ${kinds.join(', ')}. ` +
      `Fixloop does not alter source before sending it, because an altered copy ` +
      `produces a fix that cannot be applied. Remove the credential from the ` +
      `repository and the fix can go ahead.`,
    );
    this.name = 'SecretInSourceError';
  }
}

/** Throws rather than altering the text. */
export function assertNoSecrets(where: string, text: string, env: Env = process.env): void {
  const kinds = findSecrets(text, env);
  if (kinds.length > 0) throw new SecretInSourceError(where, kinds);
}
