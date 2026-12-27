import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMarketYaml, marketPaths } from '../../scripts/external-rename-steps.mjs';

const SAMPLE = [
  'url: https://github.com/Casval-Law/dsh-git-branch-spec/tree/main/plugin',
  'name: Casval-Law/dsh-git-branch-spec#plugin',
  'category: git',
  'description:',
  "  en: 'Task-driven Git branch management: one line.'",
  '  zh: 中文描述。',
  '',
].join('\n');

test('dsh-market rename targets slug-exact filename and updates url/name only', () => {
  const p = marketPaths();
  assert.equal(p.oldPath, 'data/plugins/Casval-Law__dsh-git-branch-spec--plugin.yml');
  assert.equal(p.newPath, 'data/plugins/Casval-Law__dsh-git-branch-policy--plugin.yml');
  const out = buildMarketYaml(SAMPLE);
  assert.match(out, /url: https:\/\/github\.com\/Casval-Law\/dsh-git-branch-policy\/tree\/main\/plugin/);
  assert.match(out, /name: Casval-Law\/dsh-git-branch-policy#plugin/);
  assert.ok(out.includes("  en: 'Task-driven Git branch management: one line.'"));
  assert.doesNotMatch(out, /dsh-git-branch-spec/);
});

test('refuses unexpected legacy YAML format instead of writing broken url', () => {
  assert.throws(() => buildMarketYaml('url: https://example.com\n'), /格式与预期不符/);
});
