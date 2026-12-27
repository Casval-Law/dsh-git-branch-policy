#!/usr/bin/env node
// 外部改名与发布步骤助手：默认只预览（不改动外部平台），带 --execute 才执行对应单步。
// 用法：node scripts/external-rename-steps.mjs <step> [--execute]
// 步骤：status（默认，只读） | push-branch | pr | rename-github-repo | publish-new
//       publish-legacy | deprecate-old | market-pr

import { spawnSync } from 'node:child_process';
import { promises as fsp, readFileSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const OWNER = 'Casval-Law';
const OLD_REPO = 'dsh-git-branch-spec';
const NEW_REPO = 'dsh-git-branch-policy';
const OLD_PKG = 'dsh-git-branch-spec';
const NEW_PKG = 'dsh-git-branch-policy';
const BRANCH = 'feature/dsh-0.4-compat-and-rename';
const LEGACY_BRANCH = 'legacy/0.1.7';
const MARKET_REPO = 'awesome-dsh-plugin/awesome-dsh-plugin';

const args = process.argv.slice(2);
const step = args.find((a) => !a.startsWith('--')) || 'status';
const execute = args.includes('--execute');
const token = process.env.GITHUB_TOKEN || '';

const ghHeaders = (extra = {}) => ({
  'user-agent': 'dsh-git-branch-policy-rename-helper',
  accept: 'application/vnd.github+json',
  ...(token ? { authorization: `Bearer ${token}` } : {}),
  ...extra,
});

async function ghFetch(path, options = {}) {
  const res = await fetch('https://api.github.com' + path, { ...options, headers: ghHeaders(options.headers || {}), body: options.body ? JSON.stringify(options.body) : undefined });
  if (res.status === 204) return null;
  const text = await res.text();
  let data = text;
  try { data = JSON.parse(text); } catch {}
  if (!res.ok) throw new Error(`GitHub API ${options.method || 'GET'} ${path} -> HTTP ${res.status}: ${data?.message || text}`);
  return data;
}

async function npmView(pkg, field) {
  const r = await fetch(`https://registry.npmjs.org/${encodeURIComponent(pkg)}${field ? '/' + field : ''}`, { headers: { accept: 'application/json' } });
  if (r.status === 404) return { exists: false, status: 404 };
  if (!r.ok) return { exists: null, status: r.status };
  const j = await r.json();
  return { exists: true, status: 200, version: j.version || j["dist-tags"]?.latest, name: j.name };
}

function run(cmd, cmdArgs, opts = {}) {
  const r = spawnSync(cmd, cmdArgs, { stdio: 'inherit', cwd: root, ...opts });
  if (r.status !== 0) throw new Error(`命令失败（退出码 ${r.status}）: ${cmd} ${cmdArgs.join(' ')}`);
}

// 直接调用 npm-cli.js，避免 Windows 上 .cmd 需要 shell:true 带来的转义与告警
function npmCliPath() {
  if (process.env.npm_execpath && process.env.npm_execpath.endsWith('.js')) return process.env.npm_execpath;
  const besideNode = join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
  if (existsSync(besideNode)) return besideNode;
  return null;
}

function runNpm(npmArgs, opts = {}) {
  const cli = npmCliPath();
  if (cli) return run(process.execPath, [cli, ...npmArgs], opts);
  const r = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', npmArgs, { stdio: 'inherit', shell: process.platform === 'win32', ...opts });
  if (r.status !== 0) throw new Error('npm 命令失败: ' + npmArgs.join(' '));
}

function npmReady() {
  const cli = npmCliPath();
  const r = cli
    ? spawnSync(process.execPath, [cli, 'whoami'], { encoding: 'utf8' })
    : spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['whoami'], { encoding: 'utf8', shell: process.platform === 'win32' });
  return r.status === 0 ? r.stdout.trim() : null;
}

function printManualNpmLogin() {
  console.log('当前 npm CLI 未登录（npm whoami 失败）。请先在你的终端运行：');
  console.log('  npm login');
  console.log('登录成功后重跑本步骤。');
}

// --- dsh-market YAML 纯函数（可测试、可预览） ---
export function marketPaths() {
  return {
    oldPath: `data/plugins/${OWNER}__${OLD_REPO}--plugin.yml`,
    newPath: `data/plugins/${OWNER}__${NEW_REPO}--plugin.yml`,
  };
}

export function buildMarketYaml(oldYaml) {
  let text = oldYaml.replace(
    `url: https://github.com/${OWNER}/${OLD_REPO}/tree/main/plugin`,
    `url: https://github.com/${OWNER}/${NEW_REPO}/tree/main/plugin`,
  );
  text = text.replace(
    `name: ${OWNER}/${OLD_REPO}#plugin`,
    `name: ${OWNER}/${NEW_REPO}#plugin`,
  );
  if (!text.includes(`${NEW_REPO}/tree/main/plugin`) || !text.includes(`${NEW_REPO}#plugin`)) {
    throw new Error('旧市场 YAML 的 url/name 格式与预期不符，未生成改动，请人工核对。');
  }
  return text;
}

async function fetchMarketOldYaml() {
  const { oldPath } = marketPaths();
  return ghFetch(`/repos/${MARKET_REPO}/contents/${oldPath}`).then((j) => Buffer.from(j.content, 'base64').toString('utf8'));
}

async function cmdStatus() {
  console.log('=== 本地 git ===');
  const branch = spawnSync('git', ['branch', '--show-current'], { cwd: root, encoding: 'utf8' }).stdout.trim();
  console.log('当前分支:', branch);
  const remote = spawnSync('git', ['remote', 'get-url', 'origin'], { cwd: root, encoding: 'utf8' }).stdout.trim();
  console.log('origin:', remote);
  console.log('=== GitHub 仓库改名状态 ===');
  try {
    const r = await ghFetch(`/repos/${OWNER}/${OLD_REPO}`);
    console.log(`旧仓库 API 地址解析为: ${r.full_name}${r.full_name !== `${OWNER}/${NEW_REPO}` ? '（尚未改名）' : '（已改名，旧地址重定向生效）'}`);
  } catch (e) { console.log('查询旧仓库失败:', e.message); }
  try {
    await ghFetch(`/repos/${OWNER}/${NEW_REPO}`);
    console.log(`新仓库地址 ${OWNER}/${NEW_REPO} 已可直接访问`);
  } catch (e) { console.log(`新仓库地址暂不可直接访问（若尚未改名属正常）: ${e.message}`); }
  console.log('=== npm 状态 ===');
  const user = npmReady();
  console.log('npm CLI 登录用户:', user || '未登录（执行 npm publish / deprecate 前需先 npm login）');
  const oldP = await npmView(OLD_PKG);
  const newP = await npmView(NEW_PKG);
  console.log(`npm 旧包 ${OLD_PKG}:`, oldP.exists ? `已发布，latest=${oldP.version}` : `状态 ${oldP.status}`);
  console.log(`npm 新包 ${NEW_PKG}:`, newP.exists === false ? '当前 404 未占用，可注册' : newP.exists ? `已存在，latest=${newP.version}` : `查询状态 ${newP.status}`);
  console.log('GITHUB_TOKEN 环境变量:', token ? '已设置' : '未设置（GitHub API 改名/开 PR 步骤会改用网页手动指引）');
  console.log('=== dsh-market 条目状态 ===');
  const { oldPath, newPath } = marketPaths();
  const oldOk = await ghFetch(`/repos/${MARKET_REPO}/contents/${oldPath}`).then(() => true, () => false);
  const newOk = await ghFetch(`/repos/${MARKET_REPO}/contents/${newPath}`).then(() => true, () => false);
  console.log(`旧条目 ${oldPath}:`, oldOk ? '仍存在' : '不存在/已移除');
  console.log(`新条目 ${newPath}:`, newOk ? '已存在' : '尚未创建');
}

async function cmdPushBranch() {
  const current = spawnSync('git', ['branch', '--show-current'], { cwd: root, encoding: 'utf8' }).stdout.trim();
  if (current !== BRANCH) throw new Error(`当前在 ${current} 分支，脚本只推送 ${BRANCH}。请先切到该分支。`);
  console.log(`将推送分支 ${current} 到 origin`);
  if (!execute) return console.log('（预览）加 --execute 才会实际执行 git push origin ' + current);
  run('git', ['push', '-u', 'origin', current]);
}

async function cmdPr() {
  const url = `https://github.com/${OWNER}/${NEW_REPO}/compare/main...${BRANCH}?expand=1`;
  if (!execute || !token) {
    console.log('请在浏览器打开以下链接创建并合并 PR（先合 PR 再做仓库改名最顺）：');
    console.log(url);
    if (!token) console.log('（若设置了 GITHUB_TOKEN 并加 --execute，本脚本可直接代建 PR）');
    return;
  }
  const pr = await ghFetch(`/repos/${OWNER}/${NEW_REPO}/pulls`, {
    method: 'POST',
    body: { title: 'DSH 0.4 兼容、更名 dsh-git-branch-policy 与仓库改造预览', head: BRANCH, base: 'main', body: '详见 CHANGELOG 0.2.0 条目。包含 DSH 0.4 适配、包与工具更名及迁移保护、仓库改造预览确认。' },
  });
  console.log('已创建 PR:', pr.html_url);
}

async function cmdRenameGithubRepo() {
  const newUrl = `git@github.com:${OWNER}/${NEW_REPO}.git`;
  console.log(`目标：GitHub 仓库 ${OWNER}/${OLD_REPO} -> ${NEW_REPO}（同一仓库自动重定向）`);
  if (!execute || !token) {
    console.log('手动方式（推荐）：打开下面的 GitHub 设置页 -> General -> Repository name -> 填入 dsh-git-branch-policy -> Rename：');
    console.log(`  https://github.com/${OWNER}/${OLD_REPO}/settings`);
    console.log('改名后在本仓库目录执行（同步本地远端地址）：');
    console.log(`  git remote set-url origin ${newUrl}`);
    console.log('或在有 repo 权限的 GITHUB_TOKEN 下运行：node scripts/external-rename-steps.mjs rename-github-repo --execute');
    return;
  }
  const r = await ghFetch(`/repos/${OWNER}/${OLD_REPO}`, { method: 'PATCH', body: { name: NEW_REPO } });
  console.log('GitHub 改名完成，新地址:', r.html_url);
  run('git', ['remote', 'set-url', 'origin', newUrl]);
  console.log('本地 origin 已更新为:', newUrl);
}

async function cmdPublishNew() {
  const pkg = JSON.parse(readFileSync(join(root, 'plugin', 'package.json'), 'utf8'));
  if (pkg.name !== NEW_PKG) throw new Error('plugin/package.json 包名不是 ' + NEW_PKG);
  console.log(`准备发布新包 ${pkg.name}@${pkg.version}`);
  if (!execute) {
    console.log('（预览）实际执行将依次：确认 npm 已登录 -> 构建 Rust sidecar -> 在 plugin/ 目录运行 npm publish --access public --provenance');
    console.log('若希望发布后自动获得 provenance 并跳过本地交互，也可在 npm 配好 Trusted Publisher 后打 tag v' + pkg.version + ' 推送触发 release.yml。');
    return;
  }
  const user = npmReady();
  if (!user) { printManualNpmLogin(); throw new Error('npm 未登录'); }
  console.log('npm 登录用户:', user);
  run(process.execPath, [join(root, 'scripts', 'build-core.mjs')]);
  // 本机首次发布不加 --provenance（避免本地 sigstore 交互卡点）；CI tag 发布自动带 provenance
  runNpm(['publish', '--access', 'public'], { cwd: join(root, 'plugin') });
  console.log('新包发布完成。请到 npmjs.com 该包的 Settings -> Publishing access 配置 Trusted Publisher（GitHub Actions），Repository 填 ' + NEW_REPO + '，Workflow 填 release.yml。');
}

async function cmdPublishLegacy() {
  const message = `旧包分支 ${LEGACY_BRANCH} 会以包名 ${OLD_PKG}@0.1.7 发布（保留原功能 + 迁移横幅）`;
  console.log(message);
  if (!execute) {
    console.log('方式一（推荐，走 GitHub Actions 自动带 provenance，需旧包 Trusted Publisher 的 Repository 已改为 ' + NEW_REPO + '）：');
    console.log(`  git push origin ${LEGACY_BRANCH}`);
    console.log('  在 GitHub 网页为分支 ' + LEGACY_BRANCH + ' 打 tag v0.1.7（或本地 git tag v0.1.7 ' + LEGACY_BRANCH + ' && git push origin v0.1.7）');
    console.log('方式二（本地临时 worktree 发布，不污染当前工作区）：加 --execute 运行本命令。');
    return;
  }
  const user = npmReady();
  if (!user) { printManualNpmLogin(); throw new Error('npm 未登录'); }
  const wt = join(tmpdir(), `dsh-legacy-publish-${Date.now()}`);
  let added = false;
  try {
    run('git', ['worktree', 'add', wt, LEGACY_BRANCH]);
    added = true;
    run(process.execPath, [join(wt, 'scripts', 'build-core.mjs')]);
    runNpm(['publish', '--access', 'public'], { cwd: join(wt, 'plugin') });
  } finally {
    if (added) {
      // 先只清理本次构建生成的二进制，再用普通 git worktree remove（不加 --force，不走 rd /s）
      await fsp.rm(join(wt, 'plugin', 'bin', process.platform === 'win32' ? 'dsh-git-branch-spec-core.exe' : 'dsh-git-branch-spec-core'), { force: true });
      spawnSync('git', ['worktree', 'remove', wt], { cwd: root, stdio: 'inherit' });
    }
  }
  console.log('旧包 0.1.7 发布完成。确认无误后可运行 deprecate-old 步骤。');
}

async function cmdDeprecateOld() {
  const msg = '此包已更名为 dsh-git-branch-policy，本包已停止维护，请安装新包 dsh-git-branch-policy';
  const newP = await npmView(NEW_PKG);
  const oldP = await npmView(OLD_PKG);
  console.log('目标：执行 npm deprecate ' + OLD_PKG + ' "' + msg + '"');
  if (!execute) {
    if (!newP.exists) console.log('⚠ 安全门禁提示：当前新包尚未在 npm 发布，--execute 会被拒绝，必须先发布新包。');
    return console.log('（预览）加 --execute 实际执行。当前旧包 latest=' + oldP.version + '，新包状态：' + (newP.exists ? '已存在' : '未发布') + '。');
  }
  if (!newP.exists) throw new Error('新包 ' + NEW_PKG + ' 在 npm 上尚不存在，拒绝先弃用旧包！请先发布新包。');
  const user = npmReady();
  if (!user) { printManualNpmLogin(); throw new Error('npm 未登录'); }
  runNpm(['deprecate', OLD_PKG, msg]);
  console.log('旧包 deprecate 已完成。');
}

async function cmdMarketPr() {
  const { oldPath, newPath } = marketPaths();
  const oldYaml = await fetchMarketOldYaml().catch(() => '');
  const newYaml = oldYaml ? buildMarketYaml(oldYaml) : [
    `url: https://github.com/${OWNER}/${NEW_REPO}/tree/main/plugin`,
    `name: ${OWNER}/${NEW_REPO}#plugin`,
    'category: git',
    'description:',
    "  en: 'Task-driven Git branch management for DeepSeek Harness: selects a branching model (Git Flow, GitHub Flow, GitLab Flow or Trunk-Based), audits branch names and health, and creates, switches, renames, merges or deletes local branches after confirmation for risky operations.'",
    '  zh: 面向 DeepSeek Harness 的任务驱动 Git 分支管理：选择 Git Flow、GitHub Flow、GitLab Flow 或 Trunk-Based 分支模型，审计分支命名与健康状况，并在风险操作确认后创建、切换、重命名、合并或删除本地分支。',
    '',
  ].join('\n');
  const title = `Rename plugin entry: ${OLD_REPO} -> ${NEW_REPO}`;
  const body = `GitHub 仓库已由 ${OWNER}/${OLD_REPO} 改名为 ${OWNER}/${NEW_REPO}（旧地址自动重定向），npm 包也改为 ${NEW_PKG}。本 PR 将条目文件按其 url 对应的新 slug 重命名，并同步更新 url 与 name，其余字段保持不变。`;

  if (!execute || !token) {
    console.log('dsh-market 改名 PR 的精确改法（不要手改 README，README 由脚本自动生成）：');
    console.log('1. Fork 仓库:', `https://github.com/${MARKET_REPO}/fork`);
    console.log('2. 在你的 Fork 中重命名文件（git mv）:');
    console.log('   旧文件:', oldPath);
    console.log('   新文件:', newPath);
    console.log('3. 新文件完整内容如下：');
    console.log(newYaml);
    console.log('4. 本地 Fork 目录里可运行预检（会自动校验文件名与 slug 一致性）：npm ci && node scripts/generate-readme.mjs');
    console.log('5. 推到你 Fork 的新分支并向 ' + MARKET_REPO + ' 的 main 发 PR，标题：' + title);
    console.log('（若设置有 public_repo/repo 权限的 GITHUB_TOKEN 并加 --execute，本脚本会通过 GitHub API 自动 Fork、重命名该 YAML 并建好 PR）');
    return;
  }
  if (!oldYaml) throw new Error('未获取到旧市场条目文件，可能已被维护者移动或处理，请先运行 status 查看。');
  // Fork（若已存在则直接复用）
  const me = await ghFetch('/user');
  const forkOwner = me.login;
  let fork;
  try { fork = await ghFetch(`/repos/${forkOwner}/${MARKET_REPO.split('/')[1]}`); }
  catch { fork = null; }
  if (!fork) {
    await ghFetch(`/repos/${MARKET_REPO}/forks`, { method: 'POST', body: {} });
    console.log('已请求 Fork，等待仓库就绪…');
    await new Promise((r) => setTimeout(r, 5000));
  }
  const baseRef = await ghFetch(`/repos/${MARKET_REPO}/git/ref/heads/main`);
  const branchName = `rename/${NEW_REPO}`;
  // 读取旧文件 sha 后，在树上删除旧路径并加入新路径，提交一个 commit
  const baseCommitSha = baseRef.object.sha;
  const baseCommit = await ghFetch(`/repos/${forkOwner}/${MARKET_REPO.split('/')[1]}/git/commits/${baseCommitSha}`);
  const baseTreeSha = baseCommit.tree.sha;
  const blob = await ghFetch(`/repos/${forkOwner}/${MARKET_REPO.split('/')[1]}/git/blobs`, { method: 'POST', body: { content: newYaml, encoding: 'utf-8' } });
  const tree = await ghFetch(`/repos/${forkOwner}/${MARKET_REPO.split('/')[1]}/git/trees`, {
    method: 'POST',
    body: {
      base_tree: baseTreeSha,
      tree: [
        { path: oldPath, mode: '100644', type: 'blob', sha: null },
        { path: newPath, mode: '100644', type: 'blob', sha: blob.sha },
      ],
    },
  });
  const commit = await ghFetch(`/repos/${forkOwner}/${MARKET_REPO.split('/')[1]}/git/commits`, {
    method: 'POST',
    body: { message: title, tree: tree.sha, parents: [baseCommitSha] },
  });
  try {
    await ghFetch(`/repos/${forkOwner}/${MARKET_REPO.split('/')[1]}/git/refs/heads/${branchName}`, { method: 'PATCH', body: { sha: commit.sha } });
  } catch {
    await ghFetch(`/repos/${forkOwner}/${MARKET_REPO.split('/')[1]}/git/refs`, { method: 'POST', body: { ref: `refs/heads/${branchName}`, sha: commit.sha } });
  }
  const pr = await ghFetch(`/repos/${MARKET_REPO}/pulls`, {
    method: 'POST',
    body: { title, head: `${forkOwner}:${branchName}`, base: 'main', body },
  });
  console.log('市场 PR 已创建:', pr.html_url);
}

const steps = {
  status: cmdStatus,
  'push-branch': cmdPushBranch,
  pr: cmdPr,
  'rename-github-repo': cmdRenameGithubRepo,
  'publish-new': cmdPublishNew,
  'publish-legacy': cmdPublishLegacy,
  'deprecate-old': cmdDeprecateOld,
  'market-pr': cmdMarketPr,
};

async function main() {
  const fn = steps[step];
  if (!fn) { console.error('未知步骤: ' + step + '，可用: ' + Object.keys(steps).join(', ')); process.exit(1); }
  await fn();
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => { console.error('步骤失败:', err.message || err); process.exit(1); });
}
