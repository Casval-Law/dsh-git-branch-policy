import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const exe = fileURLToPath(new URL('../bin/dsh-git-branch-policy-core' + (process.platform === 'win32' ? '.exe' : ''), import.meta.url));

test('real sidecar model selection does not create develop before confirmation', { skip: !existsSync(exe) }, (t) => {
  const scratch = fileURLToPath(new URL('../../.scratch/', import.meta.url));
  mkdirSync(scratch, { recursive: true });
  assert.equal(lstatSync(scratch).isSymbolicLink(), false);
  const dir = mkdtempSync(join(scratch, 'dsh-sidecar-select-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: dir, stdio: 'pipe', encoding: 'utf8' });
  git('init', '-b', 'main');
  writeFileSync(join(dir, 'README.md'), 'test\n');
  git('add', 'README.md');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'init');
  const request = JSON.stringify({ id: 1, method: 'select', params: { cwd: dir, model: 'git-flow' } }) + '\n';
  const result = spawnSync(exe, [], { cwd: dir, input: request, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const response = JSON.parse(result.stdout.trim());
  assert.equal(response.result.ok, true, result.stdout + result.stderr);
  assert.equal(git('branch', '--list', 'develop').trim(), '');
});
