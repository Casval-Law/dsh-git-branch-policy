import test from 'node:test';
import assert from 'node:assert/strict';
import { detectLegacyConflict, guardServiceOperations } from '../src/coexist.js';

const entry = (disabled, state, name = 'dsh-git-branch-spec') => ({
  id: 'old', options: { name }, disabled, fiber: state === null ? undefined : { state },
});
const loader = (...rows) => ({ entries: () => rows });

test('absent or effectively disabled legacy entries are clear', () => {
  assert.equal(detectLegacyConflict(loader()).status, 'clear');
  assert.equal(detectLegacyConflict(loader(entry(true, null))).status, 'clear');
  assert.equal(detectLegacyConflict(loader(entry(true, 4))).status, 'clear');
  assert.equal(detectLegacyConflict(loader(entry(false, 2, 'some-other-plugin'))).status, 'clear');
});

test('live and transitioning fibers conflict even when disabled', () => {
  for (const state of [0, 1, 2, 5]) {
    for (const disabled of [true, false]) {
      assert.equal(detectLegacyConflict(loader(entry(disabled, state))).status, 'conflict');
    }
  }
});

test('enabled but failed or without a fiber is unknown', () => {
  for (const state of [null, 3, 4]) assert.equal(detectLegacyConflict(loader(entry(false, state))).status, 'unknown');
  assert.equal(detectLegacyConflict(loader(entry(true, 3))).status, 'unknown');
});

test('unknown or unavailable loader data is never called clear', () => {
  assert.equal(detectLegacyConflict().status, 'unknown');
  assert.equal(detectLegacyConflict({ get() { throw new Error('missing'); } }).status, 'unknown');
  assert.equal(detectLegacyConflict({ entries() { throw new Error('failed'); } }).status, 'unknown');
  assert.equal(detectLegacyConflict(loader(entry(true, 99))).status, 'unknown');
  assert.equal(detectLegacyConflict(loader(entry(undefined, null))).status, 'unknown');
  assert.equal(detectLegacyConflict(loader({ options: {} })).status, 'unknown');
});

test('a conflict wins over an unknown row and adapter lookup works', () => {
  const rows = loader(entry(false, null), entry(false, 2));
  const result = detectLegacyConflict({ get: (name) => name === 'loader' ? rows : undefined });
  assert.equal(result.status, 'conflict');
  assert.equal(result.entries.length, 2);
});

test('service operations recheck conflicts while read-only diagnostics remain available', async () => {
  let status = 'conflict';
  let writes = 0;
  const service = guardServiceOperations({ detect: async () => ({ ok: true }), select: async () => { writes++; return { ok: true }; } }, () => ({ status }));
  assert.equal((await service.detect()).ok, true);
  assert.equal((await service.select()).error, 'legacy-plugin-conflict');
  status = 'unknown';
  assert.equal((await service.select()).ok, false);
  status = 'clear';
  assert.equal((await service.select()).ok, true);
  assert.equal(writes, 1);
});
