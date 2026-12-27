// Repository transformation is opt-in. Preview is read-only and plans are valid
// only in this process; apply requires the exact, signed preview and confirmation.
import { execFile, spawn } from 'node:child_process';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const secret = randomBytes(32);
const models = {
  'git-flow': { long: ['main', 'develop'], prefixes: ['feature/', 'release/', 'hotfix/', 'support/'] },
  'github-flow': { long: ['main'], prefixes: ['feature/'] },
  'gitlab-flow': { long: ['main', 'staging', 'production'], prefixes: ['feature/', 'hotfix/'] },
  'trunk-based': { long: ['main'], prefixes: [''] },
};
const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0' };
function git(cwd, args) {
  return new Promise((resolve) => execFile('git', args, { cwd, env, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => resolve({ ok: !err, code: err?.code, out: String(stdout), error: String(stderr || err?.message || '').trim() })));
}
function signature(plan) { return createHmac('sha256', secret).update(JSON.stringify(plan)).digest('hex'); }
function failure(error, extra = {}) { return { ok: false, error, ...extra }; }
function collides(a, b) { return a === b || a.startsWith(b + '/') || b.startsWith(a + '/'); }
function compliantName(name, rule) {
  return rule.prefixes.some(prefix => name.startsWith(prefix) && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name.slice(prefix.length)));
}

/** previewRepoTransform(cwd, model, renames): renames is an explicit {old: new} map.
 * Missing long-lived refs are based on existing main. If main is missing,
 * the caller must choose its source and create it separately.
 * Names, upstream configuration, worktrees and lineage require manual review;
 * no remote refs, branch metadata, model configuration or commits are changed. */
export async function previewRepoTransform(cwd, model, renames = {}) {
  const rule = models[model];
  if (!rule) return failure('unknown model: ' + model);
  if (!renames || typeof renames !== 'object' || Array.isArray(renames) || Object.values(renames).some(v => typeof v !== 'string')) return failure('renames must be an object mapping branch names to branch names');
  const root = await git(cwd, ['rev-parse', '--show-toplevel']);
  if (!root.ok) return failure('cannot locate repository: ' + root.error);
  const repo = root.out.trim();
  const [refs, head, trees, config] = await Promise.all([
    git(repo, ['for-each-ref', '--format=%(refname:lstrip=2) %(objectname)', 'refs/heads/']),
    git(repo, ['rev-parse', '--verify', 'HEAD^{commit}']),
    git(repo, ['worktree', 'list', '--porcelain']),
    git(repo, ['config', '--null', '--get-regexp', '^(branch[.]|git-town[.]|git-town-branch[.])']),
  ]);
  if (!refs.ok || !trees.ok || (!config.ok && config.code !== 1)) return failure('cannot inspect repository: ' + [refs, trees, config].find(r => !r.ok && r.code !== 1)?.error);
  const branches = Object.fromEntries(refs.out.trim().split('\n').filter(Boolean).map(line => { const i = line.lastIndexOf(' '); return [line.slice(0, i), line.slice(i + 1)]; }));
  const checked = trees.out.split('\n').filter(line => line.startsWith('branch refs/heads/')).map(line => line.slice(18));
  const configKeys = config.out.split('\0').filter(Boolean).map(entry => entry.split('\n', 1)[0]);
  const hasLineage = configKeys.some(key => /^(git-town|git-town-branch)[.]/i.test(key));
  const issues = [];
  const candidates = Object.keys(branches).filter(name => !rule.long.includes(name) && !compliantName(name, rule));
  const operations = [];
  const base = branches.main ? { ref: 'refs/heads/main', oid: branches.main } : null;
  for (const name of rule.long) if (!branches[name]) {
    if (!base) issues.push({ branch: name, reason: 'main is missing; choose an explicit source and create main before generating a new plan' });
    else if (checked.includes(name)) issues.push({ branch: name, reason: 'branch is checked out in a worktree' });
    else operations.push({ type: 'create', to: name, sourceRef: base.ref, oid: base.oid });
  }
  for (const [from, to] of Object.entries(renames).sort(([a], [b]) => a.localeCompare(b))) {
    if (!candidates.includes(from)) { issues.push({ branch: from, reason: 'source is missing or is not a noncompliant branch' }); continue; }
    if (checked.includes(from)) { issues.push({ branch: from, reason: 'branch is checked out in a worktree' }); continue; }
    const sourceConfig = configKeys.some(key => key.startsWith('branch.') && key.slice(7, key.lastIndexOf('.')) === from);
    if (sourceConfig || hasLineage) { issues.push({ branch: from, reason: 'source branch or Git Town configuration may contain upstream or lineage references; manual migration required' }); continue; }
    const valid = await git(repo, ['check-ref-format', '--branch', to]);
    if (!valid.ok || rule.long.includes(to) || !compliantName(to, rule)) { issues.push({ branch: from, reason: 'target is invalid or does not match the model' }); continue; }
    if (Object.keys(branches).some(name => collides(name, to)) || operations.some(op => collides(op.to, to))) { issues.push({ branch: to, reason: 'target ref already exists or conflicts with another ref namespace' }); continue; }
    operations.push({ type: 'rename', from, to, sourceRef: 'refs/heads/' + from, oid: branches[from] });
  }
  const existing = Object.keys(branches);
  for (const op of operations) {
    if (existing.some(name => collides(name, op.to)) || operations.some(other => other !== op && collides(other.to, op.to))) issues.push({ branch: op.to, reason: 'target ref already exists or conflicts with another ref namespace' });
  }
  const plan = { version: 1, repo, model, renames: Object.fromEntries(Object.entries(renames).sort(([a], [b]) => a.localeCompare(b))), branches, head: head.ok ? head.out.trim() : null, checked, config: config.out, candidates: candidates.map(branch => ({ branch })), operations, issues, warnings: ['Avoid concurrent Git operations during apply: branch rename cannot atomically verify the source OID and worktree state. Partial results are not rolled back.'] };
  return { ok: true, plan: { ...plan, token: signature(plan) } };
}

function transaction(cwd, input) {
  return new Promise((resolve) => {
    const child = spawn('git', ['update-ref', '--stdin'], { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
    let err = ''; child.stderr.on('data', data => { err += data; });
    child.on('error', e => resolve(failure('cannot start git update-ref: ' + e.message)));
    child.on('close', code => resolve(code === 0 ? { ok: true } : failure('reference transaction failed: ' + err.trim())));
    child.stdin.on('error', () => {}); child.stdin.end(input);
  });
}

/** Apply only an unchanged preview from this process, after explicit confirmation.
 * Creates use a ref transaction; renames use git branch -m to retain reflogs.
 * Renames are sequential and not atomic with the checks or with each other. */
export async function applyRepoTransform(cwd, signedPlan, confirm = false) {
  if (confirm !== true) return failure('explicit confirmation is required');
  if (!signedPlan || typeof signedPlan !== 'object') return failure('invalid plan');
  const { token, ...plan } = signedPlan;
  const expected = signature(plan);
  if (typeof token !== 'string' || !/^[0-9a-f]{64}$/.test(token) || !timingSafeEqual(Buffer.from(token, 'hex'), Buffer.from(expected, 'hex'))) return failure('plan is invalid, altered, or from another process');
  const current = await previewRepoTransform(cwd, plan.model, plan.renames);
  if (!current.ok) return current;
  const { token: unused, ...fresh } = current.plan;
  if (JSON.stringify(fresh) !== JSON.stringify(plan)) return failure('repository changed since preview; generate a new plan', { issues: fresh.issues });
  if (plan.issues.length) return failure('plan contains blocking issues', { issues: plan.issues });
  if (!plan.operations.length) return { ok: true, applied: [] };
  const creates = plan.operations.filter(op => op.type === 'create');
  const renames = plan.operations.filter(op => op.type === 'rename');
  const applied = [];
  const sources = new Map();
  for (const op of creates) sources.set(op.sourceRef, op.oid);
  const lines = ['start'];
  for (const [ref, oid] of sources) lines.push('verify ' + ref + ' ' + oid);
  for (const op of creates) {
    lines.push('create refs/heads/' + op.to + ' ' + op.oid);
  }
  lines.push('prepare', 'commit', '');
  if (creates.length) {
    const result = await transaction(plan.repo, lines.join('\n'));
    if (!result.ok) return { ...result, applied };
    applied.push(...creates);
  }
  for (let i = 0; i < renames.length; i++) {
    const op = renames[i];
    const pending = Object.fromEntries(renames.slice(i).map(item => [item.from, item.to]));
    const check = await previewRepoTransform(plan.repo, plan.model, pending);
    if (!check.ok) return failure(check.error, { applied, failed: op });
    if (check.plan.issues.length) return failure('repository changed before rename', { applied, failed: op, issues: check.plan.issues });
    const freshOp = check.plan.operations.find(item => item.type === 'rename' && item.from === op.from);
    if (!freshOp || freshOp.oid !== op.oid || freshOp.to !== op.to || check.plan.operations.some(item => item.type === 'create')) return failure('source or required branches changed before rename', { applied, failed: op });
    const moved = await git(plan.repo, ['branch', '-m', '--', op.from, op.to]);
    if (!moved.ok) return failure('git branch -m failed; inspect the repository because this rename may be partially applied: ' + moved.error, { applied, failed: op, renameState: 'unknown' });
    const actual = await git(plan.repo, ['rev-parse', '--verify', 'refs/heads/' + op.to]);
    if (!actual.ok || actual.out.trim() !== op.oid) return failure('rename completed but target OID differs from the plan; inspect the repository', { applied, failed: op, actualOid: actual.ok ? actual.out.trim() : null, renameCompleted: true });
    applied.push(op);
  }
  return { ok: true, applied };
}