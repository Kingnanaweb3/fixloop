import { Octokit } from '@octokit/rest';
import { env } from './env';
import { assertNotSecret, redact } from './secrets';

let kit: Octokit | undefined;
function gh(): Octokit {
  if (!kit) kit = new Octokit({ auth: env.githubToken });
  return kit;
}

function split(repoFullName: string): { owner: string; repo: string } {
  const [owner, repo] = repoFullName.split('/');
  if (!owner || !repo) throw new Error(`Bad repo name "${repoFullName}", expected owner/repo`);
  return { owner, repo };
}

export type FileEdit = { path: string; oldString: string; newString: string };

export async function readFile(repoFullName: string, path: string, ref?: string): Promise<string> {
  assertNotSecret(path);
  const { owner, repo } = split(repoFullName);
  const res = await gh().repos.getContent({ owner, repo, path, ...(ref ? { ref } : {}) });
  const data = res.data;
  if (Array.isArray(data) || data.type !== 'file' || !('content' in data)) {
    throw new Error(`"${path}" is not a file in ${repoFullName}`);
  }
  return redact(Buffer.from(data.content, 'base64').toString('utf8'));
}

export async function listFiles(repoFullName: string, ref?: string): Promise<string[]> {
  const { owner, repo } = split(repoFullName);
  const branch = ref ?? env.githubBaseBranch;
  const head = await gh().repos.getBranch({ owner, repo, branch });
  const tree = await gh().git.getTree({
    owner, repo, tree_sha: head.data.commit.sha, recursive: 'true',
  });
  return tree.data.tree
    .filter((n) => n.type === 'blob' && typeof n.path === 'string')
    .map((n) => n.path as string);
}

/** The commits behind the break. Most outages come from a recent change. */
export async function recentCommits(repoFullName: string, limit = 5) {
  const { owner, repo } = split(repoFullName);
  const res = await gh().repos.listCommits({ owner, repo, per_page: limit });
  return res.data.map((c) => ({
    sha: c.sha,
    message: redact(c.commit.message),
    author: c.commit.author?.name ?? 'unknown',
    date: c.commit.author?.date ?? '',
  }));
}

export async function commitDiff(repoFullName: string, sha: string): Promise<string> {
  const { owner, repo } = split(repoFullName);
  const res = await gh().repos.getCommit({ owner, repo, ref: sha });
  const parts = (res.data.files ?? [])
    .filter((f) => !!f.filename && !f.patch?.startsWith('Binary'))
    .map((f) => `--- ${f.filename} (${f.status}, +${f.additions}/-${f.deletions})\n${f.patch ?? ''}`);
  return redact(parts.join('\n\n'));
}

/**
 * Apply exact string edits on a new branch and open a PR. Exact-string
 * edits, not a unified diff: a model that cannot match the file fails here
 * instead of silently writing the wrong thing.
 */
export async function openFixPr(args: {
  repoFullName: string;
  branch: string;
  title: string;
  body: string;
  edits: FileEdit[];
}): Promise<{ prNumber: number; headSha: string }> {
  const { owner, repo } = split(args.repoFullName);
  const base = env.githubBaseBranch;

  const baseBranch = await gh().repos.getBranch({ owner, repo, branch: base });
  const baseSha = baseBranch.data.commit.sha;

  await gh().git.createRef({
    owner, repo, ref: `refs/heads/${args.branch}`, sha: baseSha,
  });

  let headSha = baseSha;
  for (const edit of args.edits) {
    assertNotSecret(edit.path);
    const current = await gh().repos.getContent({
      owner, repo, path: edit.path, ref: args.branch,
    });
    const data = current.data;
    if (Array.isArray(data) || data.type !== 'file' || !('content' in data)) {
      throw new Error(`Cannot edit "${edit.path}": not a file`);
    }
    const text = Buffer.from(data.content, 'base64').toString('utf8');
    const hits = text.split(edit.oldString).length - 1;
    if (hits !== 1) {
      throw new Error(
        `Edit to "${edit.path}" matched ${hits} times, needs exactly 1. ` +
        `The model's anchor text does not fit the file.`,
      );
    }
    const updated = text.replace(edit.oldString, edit.newString);
    const put = await gh().repos.createOrUpdateFileContents({
      owner, repo, path: edit.path, branch: args.branch,
      message: `fix: ${edit.path}`,
      content: Buffer.from(updated, 'utf8').toString('base64'),
      sha: data.sha,
    });
    headSha = put.data.commit.sha ?? headSha;
  }

  const pr = await gh().pulls.create({
    owner, repo, base, head: args.branch, title: args.title, body: args.body,
  });
  return { prNumber: pr.data.number, headSha };
}

export async function mergeFixPr(repoFullName: string, prNumber: number): Promise<string> {
  const { owner, repo } = split(repoFullName);
  const res = await gh().pulls.merge({ owner, repo, pull_number: prNumber, merge_method: 'squash' });
  if (!res.data.merged) throw new Error(`PR #${prNumber} did not merge: ${res.data.message}`);
  return res.data.sha;
}

export async function closeFixPr(repoFullName: string, prNumber: number): Promise<void> {
  const { owner, repo } = split(repoFullName);
  await gh().pulls.update({ owner, repo, pull_number: prNumber, state: 'closed' });
}
