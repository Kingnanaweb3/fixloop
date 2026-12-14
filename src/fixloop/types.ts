export type IncidentKind = 'code' | 'infra' | 'payment_provider' | 'bot_block' | 'unknown';

export type Triage = {
  reallyBroken: boolean;
  kind: IncidentKind;
  /** One short line, owner-readable. */
  summary: string;
  /** Who is down, when kind is not "code". */
  whoIsDown?: string;
  confidence: number;
};

export type Diagnosis = {
  cause: string;
  suspectFiles: string[];
  suspectCommitSha?: string;
  fixable: boolean;
  reasonIfNot?: string;
};

export type FileEdit = { path: string; oldString: string; newString: string };

export type Patch = {
  edits: FileEdit[];
  /** The model's own one-line description, rewritten later for the owner. */
  note: string;
};

export type GateCheck = {
  name: 'size' | 'preview_build' | 'preview_shopper' | 'looks';
  passed: boolean;
  detail: string;
};

export type GateResult = {
  passed: boolean;
  checks: GateCheck[];
  previewUrl?: string;
};
