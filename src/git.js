// Git helpers: every build task gets its own worktree + branch so agents can
// work in parallel without touching each other's files.
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const git = (cwd, args) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }).trim();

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

function commitAll(dir, message) {
  git(dir, ['add', '-A']);
  const pending = git(dir, ['status', '--porcelain']);
  if (pending) git(dir, ['commit', '-m', message]);
}

function diff(project, baseCommit, branch) {
  return git(project, ['diff', `${baseCommit}..${branch}`]);
}

function diffStat(project, baseCommit, branch) {
  return git(project, ['diff', '--stat', `${baseCommit}..${branch}`]);
}

function merge(project, baseBranch, branch, message) {
  const cur = git(project, ['rev-parse', '--abbrev-ref', 'HEAD']);
  if (cur !== baseBranch) throw new Error(`Project is on "${cur}" but this task was based on "${baseBranch}". Switch back first.`);
  git(project, ['merge', '--no-ff', '-m', message, branch]);
}

function removeWorktree(project, dir, branch, deleteBranch) {
  try { git(project, ['worktree', 'remove', '--force', dir]); } catch {}
  try { git(project, ['worktree', 'prune']); } catch {}
  if (deleteBranch) { try { git(project, ['branch', '-D', branch]); } catch {} }
}

module.exports = { status, init, addWorktree, commitAll, diff, diffStat, merge, removeWorktree };
