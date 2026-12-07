// The Council: Opus leads, a peer (GPT via Codex, or Sonnet) critiques.
// Flow: propose -> critique -> revise ... until AGREE (or you break the tie)
//       -> both vote on size + who should build -> build in its own worktree
//       -> the other AI reviews the diff -> you merge or reject.
const { EventEmitter } = require('events');
const { runAgent, killTree } = require('./agents');
const g = require('./git');

const NAMES = { opus: 'Claude Opus (lead)', sonnet: 'Claude Sonnet', gpt: 'GPT (Codex)' };
const MAX_LOG = 200000;

const P = {
  propose: (req) => `You are the LEAD of a two-AI engineering council. You are Claude Opus; your peer is another AI who will critique your proposal. You make final decisions, but you value good critique.

The working directory is the user's project. You may read files to understand it, but DO NOT modify anything.

USER REQUEST:
${req}

Write a concrete proposal: goal, approach, step-by-step plan, files to create/change, risks and open questions. Be specific and under 450 words.`,

  critique: (req, proposal, round) => `You are the PEER on a two-AI engineering council. The LEAD (Claude Opus) wrote the proposal below. Give your own independent view in your own words: what is right, what is wrong or missing, and better alternatives if you see any. You may read the project files, but DO NOT modify anything.

USER REQUEST:
${req}

LEAD'S PROPOSAL (round ${round}):
${proposal}

Keep it under 350 words. Only ask for changes that matter. Finish with exactly one final line, either:
VERDICT: AGREE
or
VERDICT: CHANGES`,

  revise: (req, proposal, critique) => `You are the LEAD of the council (Claude Opus). Your peer critiqued your proposal. Accept the points that improve it, and briefly say why you reject any you disagree with - you have the final say.

USER REQUEST:
${req}

YOUR PREVIOUS PROPOSAL:
${proposal}

PEER'S CRITIQUE:
${critique}

Output the full revised proposal (under 450 words), starting with a short "Changes from last round:" list. DO NOT modify any files.`,

  vote: (req, plan, self) => `You are ${self} on a two-AI engineering council. The council agreed on the plan below. Now decide how to execute it.

USER REQUEST:
${req}

AGREED PLAN:
${plan}

Rules:
- "small" = a quick, low-risk change (a few files, simple logic). Small tasks go to Claude Sonnet.
- "heavy" = substantial, multi-file or tricky work. Heavy tasks go to whichever agent is better suited: "opus" (Claude Opus) or "gpt" (GPT via Codex). Be honest, not loyal.

Reply with ONLY one line of JSON, nothing else:
{"size":"small or heavy","pick":"opus or gpt","reason":"one sentence"}`,

  build: (req, plan) => `You are the BUILDER for a two-AI engineering council. Implement the agreed plan below in this working directory (a dedicated git worktree). Write real, working code. Do not ask questions; make sensible choices and note them. Do not run git commit - the council commits for you.

USER REQUEST:
${req}

AGREED PLAN:
${plan}

When done, reply with a short summary of what you changed and anything the user must do.`,

  review: (req, plan, diff) => `You are the REVIEWER on a two-AI engineering council. Another AI implemented the plan below. Review the diff for bugs, missing pieces, and mismatches with the plan. Be concrete and brief (under 300 words). DO NOT modify files.

USER REQUEST:
${req}

AGREED PLAN:
${plan}

DIFF:
${diff}

Finish with exactly one final line, either:
VERDICT: APPROVE
or
VERDICT: REQUEST_CHANGES`,
};

const verdictOf = (text, good) => new RegExp(`VERDICT:\\s*${good}`, 'i').test(text.split(/\r?\n/).slice(-4).join('\n'));

function parseVote(text) {
  const m = text.match(/\{[^{}]*"size"[^{}]*\}/s);
  if (!m) return null;
  try {
    const v = JSON.parse(m[0]);
    const size = /small/i.test(v.size) ? 'small' : 'heavy';
    const pick = /gpt|codex|openai/i.test(v.pick) ? 'gpt' : 'opus';
    return { size, pick, reason: String(v.reason || '') };
  } catch { return null; }
}

class Council extends EventEmitter {
  constructor(store) {
    super();
    this.store = store;
    this.children = new Map(); // taskId -> Set of running child processes
    this.cancelled = new Set();
    // Anything that was mid-run when the app closed is now stale.
    for (const t of store.data.tasks) {
      if (['debating', 'routing', 'building', 'reviewing'].includes(t.status)) {
        t.status = 'failed'; t.error = 'Interrupted (app was closed). Use Retry.';
      }
    }
  }

  get settings() { return this.store.data.settings; }
  get project() { return this.store.data.project; }
  task(id) { return this.store.data.tasks.find(t => t.id === id); }

  update(t, patch = {}) {
    Object.assign(t, patch, { updatedAt: Date.now() });
    this.store.save();
    this.emit('task', t);
  }
  say(t, who, kind, text) {
    t.messages.push({ who, kind, text, at: Date.now() });
    this.update(t);
  }
  log(t, chunk) {
    t.log = (t.log + chunk).slice(-MAX_LOG);
    this.store.save();
    this.emit('log', { id: t.id, chunk });
  }

  createTask(request) {
    if (!this.project) throw new Error('Choose a project folder first.');
    const id = Date.now().toString(36);
    const t = {
      id, request, title: request.split(/\r?\n/)[0].slice(0, 80),
      project: this.project, status: 'new', round: 0, messages: [], log: '',
      plan: '', votes: {}, executor: null, wt: null, review: null, error: null,
      createdAt: Date.now(), updatedAt: Date.now(),
    };
    this.store.data.tasks.unshift(t);
    this.update(t);
    this.debate(t).catch(e => this.fail(t, e));
    return t;
  }

  peerFor(t) {
    return t.peer || this.settings.peer || 'gpt';
  }

  async ask(t, who, prompt, mode = 'think', cwd = t.project) {
    if (this.cancelled.has(t.id)) throw new Error('Cancelled');
    const u = t.usage || (t.usage = { calls: 0, tokens: 0, cost: 0, seconds: 0 });
    const limit = Number(this.settings.maxCallsPerTask) || 25;
    if (u.calls >= limit) {
      throw new Error(`Safety limit reached: this task already used ${u.calls} AI calls (limit ${limit}). Raise "Max AI calls per task" in Settings, then Retry.`);
    }
    u.calls++;
    this.log(t, `\n\n===== ${NAMES[who]} · ${mode} =====\n`);
    let child = null;
    const started = Date.now();
    try {
      const r = await runAgent({
        who, prompt, cwd, mode, settings: this.settings,
        onData: s => this.log(t, s),
        onSpawn: c => { child = c; if (!this.children.has(t.id)) this.children.set(t.id, new Set()); this.children.get(t.id).add(c); },
      });
      u.tokens += r.usage.tokens; u.cost += r.usage.cost;
      if (who !== 'gpt') this.log(t, r.text + '\n'); // Claude's stdout is JSON, so show the answer text
      return r.text;
    } finally {
      u.seconds += Math.round((Date.now() - started) / 1000);
      this.update(t);
      const set = this.children.get(t.id);
      if (set) { set.delete(child); if (!set.size) this.children.delete(t.id); }
    }
  }

  fail(t, e) {
    if (this.cancelled.has(t.id)) { this.cancelled.delete(t.id); return this.update(t, { status: 'cancelled' }); }
    this.say(t, 'system', 'error', String(e && e.message || e));
    this.update(t, { status: 'failed', error: String(e && e.message || e) });
  }

  // ---- Stage 1: debate until agreement ----
  async debate(t) {
    this.update(t, { status: 'debating', error: null });
    let peer = this.peerFor(t);
    if (peer === 'gpt') {
      const { probe } = require('./agents');
      if (!probe(this.settings).codex.ok) {
        peer = 'sonnet';
        this.say(t, 'system', 'note', 'Codex CLI is not available, so Claude Sonnet is standing in as the peer for this task. Install Codex to get GPT in the council.');
      }
    }
    t.peer = peer;

    let proposal = t.plan && t.round > 0 ? t.plan : await this.ask(t, 'opus', P.propose(t.request));
    if (!t.round) { this.say(t, 'opus', 'proposal', proposal); this.update(t, { round: 1, plan: proposal }); }

    while (true) {
      const critique = await this.ask(t, peer, P.critique(t.request, proposal, t.round));
      const agreed = verdictOf(critique, 'AGREE');
      this.say(t, peer, agreed ? 'agree' : 'critique', critique);
      if (agreed) break;
      if (t.round >= Number(this.settings.maxRounds) + (t.bonusRounds || 0)) {
        this.say(t, 'system', 'note', `No agreement after ${t.round} rounds. You decide: accept the lead's plan, or give another round.`);
        return this.update(t, { status: 'deadlock' });
      }
      proposal = await this.ask(t, 'opus', P.revise(t.request, proposal, critique));
      this.update(t, { round: t.round + 1, plan: proposal });
      this.say(t, 'opus', 'proposal', proposal);
    }
    this.say(t, 'system', 'note', `Agreement reached in round ${t.round}.`);
    await this.route(t);
  }

  async resumeDebate(t) {
    this.update(t, { status: 'debating', error: null });
    const last = [...t.messages].reverse().find(m => m.kind === 'critique');
    const proposal = await this.ask(t, 'opus', P.revise(t.request, t.plan, last ? last.text : ''));
    this.update(t, { round: t.round + 1, plan: proposal });
    this.say(t, 'opus', 'proposal', proposal);
    await this.debate(t);
  }

  // ---- Stage 2: both vote on size and builder ----
  async route(t) {
    this.update(t, { status: 'routing' });
    const peer = t.peer;
    const [lv, pv] = await Promise.all([
      this.ask(t, 'opus', P.vote(t.request, t.plan, 'Claude Opus (the lead)')),
      this.ask(t, peer, P.vote(t.request, t.plan, peer === 'gpt' ? 'GPT (the peer)' : 'Claude Sonnet (the peer)')),
    ]);
    const lead = parseVote(lv) || { size: 'heavy', pick: 'opus', reason: '(could not parse vote; defaulted)' };
    const other = parseVote(pv) || { size: lead.size, pick: lead.pick, reason: '(could not parse vote; followed lead)' };
    let executor, why;
    if (lead.size === 'small' && other.size === 'small') { executor = 'sonnet'; why = 'Both rated it small, so Sonnet builds it.'; }
    else if (lead.pick === other.pick) { executor = lead.pick; why = `Heavy task; both voted for ${NAMES[executor]}.`; }
    else { executor = lead.pick; why = `Heavy task; votes split, so the lead's pick (${NAMES[executor]}) wins.`; }
    if (executor === 'gpt' && peer !== 'gpt') { executor = 'opus'; why += ' (Codex unavailable, so Opus builds.)'; }
    const votes = { [ 'opus' ]: lead, [peer]: other };
    this.say(t, 'system', 'vote', `Votes:\n• Opus: ${lead.size}, pick ${lead.pick} — ${lead.reason}\n• ${NAMES[peer]}: ${other.size}, pick ${other.pick} — ${other.reason}\n\nDecision: ${why}`);
    this.update(t, { votes, executor });
    if (this.settings.approveBeforeBuild) return this.update(t, { status: 'awaiting-build' });
    await this.build(t);
  }

  // ---- Stage 3: build in an isolated worktree ----
  async build(t) {
    const st = g.status(t.project);
    if (!st.repo || !st.hasCommit) throw new Error('The project must be a git repository with at least one commit. Use "Init git" on the project.');
    if (!t.wt) this.update(t, { wt: g.addWorktree(t.project, t.id) });
    this.update(t, { status: 'building' });
    this.say(t, 'system', 'note', `${NAMES[t.executor]} is building on branch ${t.wt.branch}.`);
    const summary = await this.ask(t, t.executor, P.build(t.request, t.plan), 'build', t.wt.dir);
    this.say(t, t.executor, 'build', summary);
    g.commitAll(t.wt.dir, `Council task ${t.id}: ${t.title}`);
    await this.reviewStage(t);
  }

  // ---- Stage 4: the other AI reviews the diff ----
  async reviewStage(t) {
    this.update(t, { status: 'reviewing' });
    const d = g.diff(t.project, t.wt.baseCommit, t.wt.branch);
    if (!d) {
      this.say(t, 'system', 'note', 'The builder made no file changes.');
      return this.update(t, { status: 'awaiting-merge', review: { verdict: 'EMPTY', stat: '' } });
    }
    const reviewer = t.executor === 'gpt' ? 'opus' : (t.peer === 'gpt' ? 'gpt' : (t.executor === 'opus' ? 'sonnet' : 'opus'));
    // Review inside the builder's worktree so the reviewer can open and run the new files.
    const text = await this.ask(t, reviewer, P.review(t.request, t.plan, d.slice(0, 80000)), 'think', t.wt.dir);
    const ok = verdictOf(text, 'APPROVE');
    this.say(t, reviewer, ok ? 'approve' : 'changes', text);
    this.update(t, { status: 'awaiting-merge', review: { verdict: ok ? 'APPROVE' : 'REQUEST_CHANGES', by: reviewer, stat: g.diffStat(t.project, t.wt.baseCommit, t.wt.branch) } });
  }

  // ---- User actions ----
  run(t, fn) { this.cancelled.delete(t.id); fn.call(this, t).catch(e => this.fail(t, e)); }

  approveBuild(id) { const t = this.task(id); if (t && t.status === 'awaiting-build') this.run(t, this.build); }
  acceptLeadPlan(id) {
    const t = this.task(id); if (!t || t.status !== 'deadlock') return;
    this.say(t, 'user', 'note', "You accepted the lead's plan.");
    this.run(t, this.route);
  }
  extraRound(id) {
    const t = this.task(id); if (!t || t.status !== 'deadlock') return;
    this.say(t, 'user', 'note', 'You asked for one more debate round.');
    t.bonusRounds = (t.bonusRounds || 0) + 1;
    this.run(t, this.resumeDebate);
  }
  setExecutor(id, who) { const t = this.task(id); if (t && t.status === 'awaiting-build') this.update(t, { executor: who }); }
  rework(id, note) {
    const t = this.task(id); if (!t || t.status !== 'awaiting-merge') return;
    const extra = `\n\nREVIEW FEEDBACK TO ADDRESS:\n${(t.messages.filter(m => ['changes', 'approve'].includes(m.kind)).pop() || {}).text || ''}\n${note ? `\nUSER NOTE: ${note}` : ''}`;
    this.update(t, { plan: t.plan + extra });
    this.run(t, this.build);
  }
  merge(id) {
    const t = this.task(id); if (!t || t.status !== 'awaiting-merge') return;
    try {
      g.merge(t.project, t.wt.baseBranch, t.wt.branch, `Merge council task ${t.id}: ${t.title}`);
      t.status = 'merged';
      g.removeWorktree(t.project, t.wt.dir, t.wt.branch, true);
      this.say(t, 'system', 'note', `Merged into ${t.wt.baseBranch}.`);
    } catch (e) { this.say(t, 'system', 'error', `Merge failed: ${e.message}`); }
  }
  reject(id) {
    const t = this.task(id); if (!t || t.status === 'rejected' || t.status === 'merged') return;
    t.status = 'rejected';
    if (t.wt) g.removeWorktree(t.project, t.wt.dir, t.wt.branch, true);
    t.wt = null;
    this.say(t, 'system', 'note', 'Rejected; branch and worktree removed.');
  }
  cancel(id) {
    const t = this.task(id); if (!t) return;
    this.cancelled.add(id);
    for (const c of this.children.get(id) || []) killTree(c);
    if (!this.children.has(id)) this.update(t, { status: 'cancelled' });
  }
  retry(id) {
    const t = this.task(id); if (!t || !['failed', 'cancelled'].includes(t.status)) return;
    this.say(t, 'user', 'note', 'Retry.');
    if (t.wt) this.run(t, this.build);
    else if (t.executor) this.run(t, this.route);
    else this.run(t, this.debate);
  }
  remove(id) {
    const t = this.task(id); if (!t) return;
    if (this.children.has(id)) this.cancel(id);
    if (t.wt && t.status !== 'merged') g.removeWorktree(t.project, t.wt.dir, t.wt.branch, true);
    this.store.data.tasks = this.store.data.tasks.filter(x => x.id !== id);
    this.store.save();
    this.emit('removed', id);
  }
}

module.exports = { Council, NAMES };
