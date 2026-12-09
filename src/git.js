// Git helpers: every build task gets its own worktree + branch so agents can
// work in parallel without touching each other's files.
const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const OPTS = { encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] };
const git = (cwd, args) => execFileSync('git', args, { cwd, ...OPTS }).trim();
// Like git(), but never throws: returns { code, out, err }.
function gitTry(cwd, args) {
  const r = spawnSync('git', args, { cwd, ...OPTS });
  return { code: r.status, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() };
}
const lines = s => s.split(/\r?\n/).map(x => x.trim()).filter(Boolean);

function status(dir) {
  try {
    if (git(dir, ['rev-parse', '--is-inside-work-tree']) !== 'true') return { repo: false };
  } catch { return { repo: false }; }
  let head = null;
  try { head = git(dir, ['rev-parse', 'HEAD']); } catch {}
  let branch = null;
  try { branch = git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']); } catch {}
  return { repo: true, hasCommit: !!head, branch };
}

function init(dir) {
  git(dir, ['init']);
  git(dir, ['add', '-A']);
  git(dir, ['commit', '--allow-empty', '-m', 'Initial commit (Council)']);
}

function excludeCouncilDir(project) {
  const gitDir = git(project, ['rev-parse', '--git-common-dir']);
  const infoDir = path.resolve(project, gitDir, 'info');
  fs.mkdirSync(infoDir, { recursive: true });
  const file = path.join(infoDir, 'exclude');
  const cur = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  if (!/^\.council\/$/m.test(cur)) fs.appendFileSync(file, `${cur.endsWith('\n') || !cur ? '' : '\n'}.council/\n`);
}

function addWorktree(project, taskId) {
  excludeCouncilDir(project);
  const baseBranch = git(project, ['rev-parse', '--abbrev-ref', 'HEAD']);
  const baseCommit = git(project, ['rev-parse', 'HEAD']);
  const branch = `council/task-${taskId}`;
  const dir = path.join(project, '.council', 'worktrees', `task-${taskId}`);
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  git(project, ['worktree', 'add', '-b', branch, dir, baseCommit]);
  return { branch, dir, baseBranch, baseCommit };
}

// Re-create a task's folder from its branch if it went missing (deleted, or a crash mid-cleanup).
function ensureWorktree(project, wt) {
  if (fs.existsSync(path.join(wt.dir, '.git'))) return;
  gitTry(project, ['worktree', 'prune']);
  git(project, ['worktree', 'add', wt.dir, wt.branch]);
}

function commitAll(dir, message) {
  git(dir, ['add', '-A']);
  const pending = git(dir, ['status', '--porcelain']);
  if (pending) git(dir, ['commit', '-m', message]);
}

// What this task changed, relative to where its branch split from the base branch
// ("three dots"), so other tasks merged in the meantime don't show up as its changes.
function range(project, wt) {
  return gitTry(project, ['rev-parse', '--verify', '--quiet', wt.baseBranch]).code === 0
    ? `${wt.baseBranch}...${wt.branch}` : `${wt.baseCommit}..${wt.branch}`;
}
const diff = (project, wt) => git(project, ['diff', range(project, wt)]);
const diffStat = (project, wt) => git(project, ['diff', '--stat', range(project, wt)]);

// Tracked files with uncommitted changes in the user's own project folder.
function dirtyFiles(project) {
  return lines(git(project, ['diff', '--name-only', 'HEAD']));
}

// Would merging `branch` into `baseBranch` clash? Checked without touching any files.
function clashes(project, baseBranch, branch) {
  const r = gitTry(project, ['merge-tree', '--write-tree', '--name-only', '--no-messages', baseBranch, branch]);
  if (r.code === 0) return [];
  if (r.code === 1) return lines(r.out).slice(1); // first line is the tree id, then the clashing files
  throw new Error(`Could not check for merge clashes: ${r.err || r.out}`);
}

class MergeBlocked extends Error {
  constructor(kind, message, files = []) { super(message); this.kind = kind; this.files = files; }
}

/** Throws MergeBlocked when this branch cannot be merged into the project right now. Changes nothing. */
function checkMerge(project, wt) {
  const cur = git(project, ['rev-parse', '--abbrev-ref', 'HEAD']);
  if (cur !== wt.baseBranch) {
    throw new MergeBlocked('branch', `Your project is on branch "${cur}", but this task was built on "${wt.baseBranch}". Switch back to "${wt.baseBranch}" first.`);
  }
  const dirty = dirtyFiles(project);
  const files = clashes(project, wt.baseBranch, wt.branch);
  if (files.length) throw new MergeBlocked('clash', `Merge clash in: ${files.join(', ')}`, files);
  if (dirty.length) {
    // Only a problem if the merge would touch those same files.
    const touched = new Set(lines(git(project, ['diff', '--name-only', range(project, wt)])));
    const overlap = dirty.filter(f => touched.has(f));
    if (overlap.length) {
      throw new MergeBlocked('dirty', `You have unsaved (uncommitted) changes in ${overlap.join(', ')}, which this task also changes. Commit or undo them first.`, overlap);
    }
  }
}

/**
 * Merge a task branch into the project. With `base` (a commit that wt.branch already contains) the
 * result is exactly wt.branch's files, and nothing happens if the project is no longer at `base`.
 */
function merge(project, wt, message, base) {
  checkMerge(project, wt);
  const r = base
    ? gitTry(project, ['merge', '--ff-only', git(project, ['commit-tree', `${wt.branch}^{tree}`, '-p', base, '-p', wt.branch, '-m', message])])
    : gitTry(project, ['merge', '--no-ff', '-m', message, wt.branch]);
  if (base && r.code !== 0 && git(project, ['rev-parse', 'HEAD']) !== base) {
    throw new MergeBlocked('moved', `"${wt.baseBranch}" changed again just now. Nothing was merged. Press Merge once more.`);
  }
  if (r.code !== 0) {
    gitTry(project, ['merge', '--abort']); // never leave the user's project half-merged
    throw new MergeBlocked('failed', `Merge failed and was undone: ${(r.err || r.out).slice(0, 600)}`);
  }
}

// ---- Fixing a clash on the task's own branch (the user's project is never touched) ----
const syncInProgress = dir => gitTry(dir, ['rev-parse', '--verify', '--quiet', 'MERGE_HEAD']).code === 0;

/** Merge the latest base branch into the task branch. Returns the clashing files (may be empty). */
function startSync(dir, baseBranch) {
  if (!syncInProgress(dir)) gitTry(dir, ['merge', '--no-ff', '--no-commit', baseBranch]);
  return lines(gitTry(dir, ['diff', '--name-only', '--diff-filter=U']).out);
}

/** Files that still contain clash markers (<<<<<<< / >>>>>>>). */
function markersLeft(dir, files) {
  return files.filter(f => {
    try { return /^(<{7}|>{7})( |$)/m.test(fs.readFileSync(path.join(dir, f), 'utf8')); } catch { return false; }
  });
}

function finishSync(dir, message) {
  git(dir, ['add', '-A']);
  if (syncInProgress(dir)) git(dir, ['commit', '--no-edit', '-m', message]);
}

function abortSync(dir) { if (syncInProgress(dir)) gitTry(dir, ['merge', '--abort']); }

function removeWorktree(project, dir, branch, deleteBranch) {
  try { git(project, ['worktree', 'remove', '--force', dir]); } catch {}
  try { git(project, ['worktree', 'prune']); } catch {}
  if (deleteBranch) { try { git(project, ['branch', '-D', branch]); } catch {} }
}

module.exports = {
  status, init, addWorktree, ensureWorktree, commitAll, diff, diffStat, checkMerge, merge, MergeBlocked,
  startSync, markersLeft, finishSync, abortSync, removeWorktree,
};
