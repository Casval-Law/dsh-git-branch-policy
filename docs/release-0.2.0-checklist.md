# 0.2.0 发布与改名外部操作清单

代码改动已在本地 `feature/dsh-0.4-compat-and-rename` 分支完成并提交；旧包迁移版已在本地 `legacy/0.1.7` 分支（基于 0.1.6）提交。以下步骤涉及外部平台与不可逆操作，需要你确认后执行。

## 一、顺序总览
1. 合并 `feature/dsh-0.4-compat-and-rename` 到 `main`（GitHub Flow，走 PR）。
2. 将 GitHub 仓库 `Casval-Law/dsh-git-branch-spec` 改名为 `dsh-git-branch-policy`（同一仓库自动重定向，不新建仓库）。
3. 更新两个 npm 包的 Trusted Publisher 仓库名为新仓名，然后发布新包 `0.2.0` 与旧包最终版 `0.1.7`，最后 `npm deprecate` 旧包。
4. 给 `awesome-dsh-plugin`（dsh-market）提 PR 更新条目。

## 二、合并与 GitHub 改名
- 在 GitHub 发起并合并 PR：`feature/dsh-0.4-compat-and-rename` → `main`。
- GitHub 仓库 Settings → General → Repository name：改为 `dsh-git-branch-policy`，确认修改（旧地址自动 301 重定向）。
- 本地同步远端地址：
  `git remote set-url origin https://github.com/Casval-Law/dsh-git-branch-policy.git`

## 三、npm Trusted Publisher（OIDC 发布前提）
GitHub 改名后，OIDC 令牌里的仓库名会变成 `dsh-git-branch-policy`。两个包在 npmjs.com 的 Trusted Publisher 配置都要核对为：
- Organization/user：`Casval-Law`
- Repository：`dsh-git-branch-policy`
- Workflow filename：`release.yml`

注意：
- **旧包 `dsh-git-branch-spec` 的 Trusted Publisher** 也必须先把 Repository 改成 `dsh-git-branch-policy`，否则后面通过 GitHub Actions 发 `0.1.7` 会因 OIDC 仓库名不匹配而失败。
- **新包 `dsh-git-branch-policy` 首次发布**：如果 npm 上还不存在该包，npm 网页端可能无法预先给它配置 Trusted Publisher。两种处理：
  - 方式 A：在本地合并后的 `main` 上进入 `plugin/` 执行 `npm publish --access public --provenance` 首发 `0.2.0`（会要求你完成 npm 登录/二次验证），首发后立即在 npm 包设置里配置上述 Trusted Publisher。
  - 方式 B：若你的 npm 账户 Settings 里支持为未创建包预配置 Trusted Publisher，则直接配置好再推标签。
- 本地 `main` 上发布新包前确认已打 tag 或走 CI：若走 GitHub Actions，打 tag `v0.2.0` 指向 `main` 合并提交并 `git push origin v0.2.0`（`release.yml` 会自动核对 tag 与 `plugin/package.json` 的 `0.2.0` 一致）。若首发采用方式 A 手动发了 `0.2.0`，后续 `0.2.x` 起走 tag 流程即可（`release.yml` 对已存在版本会跳过 publish 并做来源校验）。

## 四、发布旧包最终版 0.1.7 并弃用旧包
旧包发布代码保存在本地分支 `legacy/0.1.7`（不要在主分支直接切过去工作，建议用独立 worktree）：
```sh
git fetch origin
git worktree add ../dsh-legacy-release legacy/0.1.7
# 确认 Trusted Publisher（见第三节）已把 Repository 改为新仓名后：
git tag v0.1.7 legacy/0.1.7
git push origin v0.1.7
# 或临时在 ../dsh-legacy-release/plugin 下构建后执行 npm publish --access public --provenance
```
发布后：
```sh
npm deprecate dsh-git-branch-spec "该插件已更名为 dsh-git-branch-policy。本包已停止更新，请安装新包：npm install dsh-git-branch-policy"
```
完成后清理临时 worktree（先删 `plugin/bin/*.exe` 里的构建产物再 `git worktree remove`，不要使用 `--force` 或会穿透软链接的删除命令）。

## 五、dsh-market（awesome-dsh-plugin）
- 向 `https://github.com/awesome-dsh-plugin/awesome-dsh-plugin` 提 PR：把插件条目中的仓库链接与包名更新为 `dsh-git-branch-policy`，描述保持与 `plugin/locale/zh.json` / `en.json` 的 `meta.description` 一致；如市场条目支持备注，注明旧包 `dsh-git-branch-spec` 已弃用。

## 六、发布后自检
- 插件市场与 Plugins 页面确认新包详情、图标、中英文描述正常显示。
- 在一台干净 profile 安装 `dsh-git-branch-policy@0.2.0`，确认 `git_branch_policy` 工具可用、面板能打开。
- 检查 `node scripts/verify-npm-source.mjs --version 0.2.0` 通过。