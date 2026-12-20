// Iron Law 1: no fallbacks, no silent failures. A missing variable stops
// the process here, at boot, with the variable's name.

function req(name: string): string {
  const v = process.env[name];
  if (!v || v.trim() === '') {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return v;
}

function num(name: string, fallback: number): number {
  const v = process.env[name];
  if (v === undefined || v.trim() === '') return fallback;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`${name} must be a number, got: ${v}`);
  return n;
}

export const env = {
  /** live = call Nexus. replay = read recorded answers. record = call and save. */
  get nexusMode(): 'live' | 'replay' | 'record' {
    const m = process.env['NEXUS_MODE'] ?? 'live';
    if (m !== 'live' && m !== 'replay' && m !== 'record') {
      throw new Error(`NEXUS_MODE must be live, replay or record, got "${m}"`);
    }
    return m;
  },
  get scenario() { return process.env['FIXLOOP_SCENARIO'] ?? 'default'; },
  get nexusKey() { return req('NEXUS_API_KEY'); },
  get nexusBaseUrl() { return req('NEXUS_BASE_URL'); },
  get models() {
    return {
      triage: req('NEXUS_MODEL_TRIAGE'),
      diagnose: req('NEXUS_MODEL_DIAGNOSE'),
      patch: req('NEXUS_MODEL_PATCH'),
      explain: req('NEXUS_MODEL_EXPLAIN'),
    };
  },
  get databaseUrl() { return req('DATABASE_URL'); },
  get githubToken() { return req('GITHUB_TOKEN'); },
  get githubRepo() { return req('GITHUB_REPO'); },
  get githubBaseBranch() { return process.env.GITHUB_BASE_BRANCH ?? 'main'; },
  get vercelToken() { return req('VERCEL_TOKEN'); },
  get vercelProjectId() { return req('VERCEL_PROJECT_ID'); },
  /** Optional. Lets the runner walk a preview that is private to the public. */
  get vercelBypassSecret(): string | undefined { return process.env['VERCEL_BYPASS_SECRET']; },
  get vercelTeamId() { return process.env.VERCEL_TEAM_ID; },
  get resendKey() { return req('RESEND_API_KEY'); },
  get alertFrom() { return req('ALERT_FROM'); },
  get appUrl() { return req('APP_URL'); },
  get approvalSecret() { return req('APPROVAL_SECRET'); },

  limits: {
    get maxAttempts() { return num('MAX_FIX_ATTEMPTS', 3); },
    get maxChangedLines() { return num('MAX_CHANGED_LINES', 40); },
    get maxChangedFiles() { return num('MAX_CHANGED_FILES', 3); },
    get dailySpendCapCents() { return num('DAILY_SPEND_CAP_CENTS', 200); },
    /**
     * How long a fix may sit waiting for a person before its incident stops
     * blocking later breaks on the same site.
     */
    get approvalTimeoutHours() { return num('APPROVAL_TIMEOUT_HOURS', 6); },
  },
};
