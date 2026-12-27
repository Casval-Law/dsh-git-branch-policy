import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { previewRepoTransform, applyRepoTransform } from '../src/repo-transform.js';

function git(cwd, ...args) { return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(); }
function repo(t) {
  const dir = mkdtempSync(join(tmpdir(), 'repo-transform-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  git(dir, 'init', '-b', 'main'); git(dir, 'config', 'user.name', 'Test'); git(dir, 'config', 'user.email', 'test@example.com');
  writeFileSync(join(dir, 'file'), 'initial'); git(dir, 'add', 'file'); git(dir, 'commit', '-m', 'initial');
  return dir;
}
test('preview is read-only and requires explicit rename and confirmation', async t => {
  const dir = repo(t); git(dir, 'branch', 'legacy');
  const before = git(dir, 'show-ref', '--heads');
  const p = await previewRepoTransform(dir, 'git-flow');
  assert.equal(p.ok, true); assert.deepEqual(p.plan.candidates.map(c => c.branch), ['legacy']);
  assert.deepEqual(p.plan.operations.map(o => o.to), ['develop']);
  assert.equal(git(dir, 'show-ref', '--heads'), before);
  assert.equal((await applyRepoTransform(dir, p.plan)).ok, false);
  const selected = await previewRepoTransform(dir, 'git-flow', { legacy: 'feature/legacy' });
  assert.match(selected.plan.warnings[0], /concurrent/);
  const result = await applyRepoTransform(dir, selected.plan, true); assert.equal(result.ok, true, result.error);
  assert.equal(git(dir, 'rev-parse', 'develop'), git(dir, 'rev-parse', 'main'));
  assert.equal(git(dir, 'rev-parse', 'feature/legacy'), git(dir, 'rev-parse', 'main'));
});
test('rejects tampered plans and changed source refs', async t => {
  const dir = repo(t); git(dir, 'branch', 'legacy');
  const p = await previewRepoTransform(dir, 'git-flow', { legacy: 'feature/legacy' });
  const altered = structuredClone(p.plan); altered.operations[0].to = 'unapproved';
  assert.match((await applyRepoTransform(dir, altered, true)).error, /altered/);
  writeFileSync(join(dir, 'file'), 'next'); git(dir, 'commit', '-am', 'next');
  assert.match((await applyRepoTransform(dir, p.plan, true)).error, /changed/);
  assert.throws(() => git(dir, 'show-ref', '--verify', 'refs/heads/develop'));
});
test('blocks checked out branches, collisions and lineage config', async t => {
  const dir = repo(t); git(dir, 'branch', 'legacy'); git(dir, 'branch', 'feature/legacy');
  let p = await previewRepoTransform(dir, 'github-flow', { legacy: 'feature/legacy' });
  assert.match(p.plan.issues[0].reason, /conflicts/); assert.equal((await applyRepoTransform(dir, p.plan, true)).ok, false);
  git(dir, 'branch', '-D', 'feature/legacy'); git(dir, 'config', 'branch.legacy.remote', 'origin');
  p = await previewRepoTransform(dir, 'github-flow', { legacy: 'feature/legacy' }); assert.match(p.plan.issues[0].reason, /lineage/);
  git(dir, 'config', '--unset', 'branch.legacy.remote'); git(dir, 'switch', 'legacy');
  p = await previewRepoTransform(dir, 'github-flow', { legacy: 'feature/legacy' }); assert.match(p.plan.issues[0].reason, /worktree/);
});

test('unrelated branch upstream configuration does not block rename', async t => {
  const dir = repo(t);
  git(dir, 'branch', 'legacy');
  git(dir, 'config', 'branch.main.remote', 'origin');
  git(dir, 'config', 'branch.main.merge', 'refs/heads/main');
  git(dir, 'config', 'branch.legacy.other.remote', 'origin');
  const p = await previewRepoTransform(dir, 'github-flow', { legacy: 'feature/legacy' });
  assert.deepEqual(p.plan.issues, []);
  const result = await applyRepoTransform(dir, p.plan, true);
  assert.equal(result.ok, true, result.error);
  assert.equal(git(dir, 'config', 'branch.main.remote'), 'origin');
  assert.equal(git(dir, 'config', 'branch.legacy.other.remote'), 'origin');
});

test('source branch config and Git Town lineage still block rename', async t => {
  const dir = repo(t); git(dir, 'branch', 'legacy.with.dot');
  git(dir, 'config', 'branch.legacy.with.dot.merge', 'refs/heads/main');
  let p = await previewRepoTransform(dir, 'github-flow', { 'legacy.with.dot': 'feature/legacy' });
  assert.match(p.plan.issues[0].reason, /source branch/);
  git(dir, 'config', '--unset', 'branch.legacy.with.dot.merge');
  git(dir, 'config', 'git-town-branch.other.parent', 'legacy.with.dot');
  p = await previewRepoTransform(dir, 'github-flow', { 'legacy.with.dot': 'feature/legacy' });
  assert.match(p.plan.issues[0].reason, /Git Town/);
});
test('unborn repository reports missing source and rejects application', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'repo-transform-empty-')); t.after(() => rmSync(dir, { recursive: true, force: true })); git(dir, 'init', '-b', 'main');
  const p = await previewRepoTransform(dir, 'git-flow'); assert.equal(p.ok, true); assert.match(p.plan.issues[0].reason, /explicit source/);
  assert.equal((await applyRepoTransform(dir, p.plan, true)).ok, false);
});
test('checks other worktrees and tracks heads even when a tag shares the name', async t => {
  const dir = repo(t); git(dir, 'branch', 'legacy'); git(dir, 'tag', 'legacy');
  const worktree = mkdtempSync(join(tmpdir(), 'repo-transform-wt-'));
  t.after(() => rmSync(worktree, { recursive: true, force: true }));
  git(dir, 'worktree', 'add', worktree, 'legacy');
  let p = await previewRepoTransform(dir, 'git-flow', { legacy: 'feature/legacy' });
  assert.equal(p.plan.candidates[0].branch, 'legacy'); assert.match(p.plan.issues[0].reason, /worktree/);
  git(dir, 'worktree', 'remove', worktree);
  p = await previewRepoTransform(dir, 'git-flow', { legacy: 'feature/legacy' });
  assert.equal((await applyRepoTransform(dir, p.plan, true)).ok, true);
  assert.equal(git(dir, 'rev-parse', 'refs/tags/legacy'), git(dir, 'rev-parse', 'refs/heads/feature/legacy'));
});
test('detects a worktree added after preview', async t => {
  const dir = repo(t); git(dir, 'branch', 'legacy');
  const p = await previewRepoTransform(dir, 'github-flow', { legacy: 'feature/legacy' });
  const worktree = mkdtempSync(join(tmpdir(), 'repo-transform-wt-')); t.after(() => rmSync(worktree, { recursive: true, force: true }));
  git(dir, 'worktree', 'add', worktree, 'legacy');
  const result = await applyRepoTransform(dir, p.plan, true); assert.match(result.error, /changed/); assert.match(result.issues[0].reason, /worktree/);
  git(dir, 'worktree', 'remove', worktree);
});
test('missing main requires an explicit source even when HEAD exists', async t => {
  const dir = repo(t); git(dir, 'branch', '-m', 'legacy');
  const p = await previewRepoTransform(dir, 'git-flow');
  assert.equal(p.ok, true); assert.equal(p.plan.operations.length, 0);
  assert.match(p.plan.issues[0].reason, /explicit source/);
  assert.equal((await applyRepoTransform(dir, p.plan, true)).ok, false);
  assert.throws(() => git(dir, 'show-ref', '--verify', 'refs/heads/main'));
});

test('flags names with valid prefixes but invalid kebab-case suffixes', async t => {
  const dir = repo(t); git(dir, 'branch', 'feature/Bad_Name');
  const preview = await previewRepoTransform(dir, 'github-flow');
  assert.ok(preview.plan.candidates.some(item => item.branch === 'feature/Bad_Name'));
  const invalid = await previewRepoTransform(dir, 'github-flow', { 'feature/Bad_Name': 'feature/Still_Bad' });
  assert.match(invalid.plan.issues[0].reason, /does not match/);
});

test('rename preserves source reflog history', async t => {
  const dir = repo(t); git(dir, 'branch', 'legacy');
  git(dir, 'update-ref', '-m', 'record change', 'refs/heads/legacy', git(dir, 'rev-parse', 'main'));
  const before = git(dir, 'reflog', 'show', '--format=%H %gs', 'refs/heads/legacy');
  const p = await previewRepoTransform(dir, 'github-flow', { legacy: 'feature/legacy' });
  const result = await applyRepoTransform(dir, p.plan, true);
  assert.equal(result.ok, true, result.error);
  const after = git(dir, 'reflog', 'show', '--format=%H %gs', 'refs/heads/feature/legacy');
  assert.ok(after.includes(before), after);
  assert.throws(() => git(dir, 'show-ref', '--verify', 'refs/heads/legacy'));
});

test('a later rename failure reports earlier success without rollback', async t => {
  const dir = repo(t); git(dir, 'branch', 'alpha'); git(dir, 'branch', 'beta');
  const p = await previewRepoTransform(dir, 'github-flow', { alpha: 'feature/alpha', beta: 'feature/beta' });
  assert.equal(p.plan.issues.length, 0);
  mkdirSync(join(dir, '.git', 'refs', 'heads', 'feature'), { recursive: true });
  writeFileSync(join(dir, '.git', 'refs', 'heads', 'feature', 'beta.lock'), '');
  const result = await applyRepoTransform(dir, p.plan, true);
  assert.equal(result.ok, false); assert.match(result.error, /branch -m failed/);
  assert.deepEqual(result.applied.map(op => op.from), ['alpha']);
  assert.equal(result.failed.from, 'beta');
  git(dir, 'show-ref', '--verify', 'refs/heads/feature/alpha');
  git(dir, 'show-ref', '--verify', 'refs/heads/beta');
});
