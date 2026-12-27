import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createService } from '../src/service.js';
import { localizeDeep } from '../src/i18n.js';

test('model selection requires an unchanged preview and supports skipping or applying branches', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'branch-transform-service-'));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  try {
    git('init', '-q', '-b', 'main');
    writeFileSync(join(cwd, 'file'), 'content');
    git('add', 'file');
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'init');
    const service = createService({ client: { call: async method => method === 'detect' ? { repo: true } : { ok: true } }, adapter: { listWorkspacePaths: () => [] }, defaultCwd: cwd });
    const initial = await service.select(cwd, 'git-flow', { confirm: true });
    assert.equal(initial.needConfirm, true);
    assert.deepEqual(initial.plan.operations.map(x => x.to), ['develop']);
    assert.deepEqual(localizeDeep({ plan: initial.plan }, 'en').plan, initial.plan);
    const forged = structuredClone(initial.plan); forged.operations = [];
    assert.equal((await service.select(cwd, 'git-flow', { plan: forged, confirm: true, transform: 'skip' })).ok, false);
    const skipped = await service.select(cwd, 'git-flow', { plan: initial.plan.token, confirm: true, transform: 'skip' });
    assert.equal(skipped.ok, true);
    assert.equal(git('branch', '--list', 'develop'), '');
    const preview = await service.transformPreview(cwd, 'git-flow');
    const applied = await service.transformApply(cwd, preview.plan.token, true);
    assert.equal(applied.ok, true);
    assert.match(git('branch', '--list', 'develop'), /develop/);
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});
