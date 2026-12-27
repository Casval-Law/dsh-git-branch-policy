# 发布与改名执行顺序（简版）

顺序已定：旧包 0.1.7 先上 npm → 合并代码并改 GitHub 仓名 → 新包 0.2.0 走 CI 上 npm → 旧包标弃用 → dsh-market 条目改名。

| 步 | 内容 | 分工 |
|---|---|---|
| 0 | 本机终端执行 `npm login`（仅本地占位发布与 deprecate 需要） | 你操作，我查 `npm whoami` 确认 |
| 1 | 旧包 `0.1.7`：推送分支 `legacy/0.1.7` 并推 tag `v0.1.7` 触发 `release.yml`，确认 CI 通过且 npm 上是 `0.1.7` | 我代跑 |
| 2 | 新包代码：推送 `feature/dsh-0.4-compat-and-rename` → 你点 PR 链接合并到 `main` → 你在 GitHub Settings 把仓名改为 `dsh-git-branch-policy` → 我更新本地 `origin` | 一起按步做 |
| 3 | 创建新包条目：我用本地 `npm login` 凭证把完整插件按 `0.0.0-bootstrap`（`--tag bootstrap`）发一次 → 你在 `https://www.npmjs.com/package/dsh-git-branch-policy/access` 添加 GitHub Actions Trusted Publisher（Repository=`dsh-git-branch-policy`、Workflow=`release.yml`，Allowed actions 勾选 `npm publish`） | 一起按步做 |
| 4 | 正式发新包 `0.2.0`：我打 tag `v0.2.0` 指向 `origin/main` 并推送，CI 自动发布并校验 provenance | 我代跑与验收 |
| 5 | 旧包弃用：执行 `npm deprecate dsh-git-branch-spec "此包已更名为 dsh-git-branch-policy，本包已停止维护，请安装新包 dsh-git-branch-policy"` 并验证 | 我代跑（若提示 OTP 验证码，你在终端输一次） |
| 6 | dsh-market：你在网页 Fork `awesome-dsh-plugin`，我在临时目录完成 `data/plugins/Casval-Law__dsh-git-branch-spec--plugin.yml` → `data/plugins/Casval-Law__dsh-git-branch-policy--plugin.yml` 重命名与 `url`/`name` 更新并推送，给你 PR 链接由你点击提交 | 一起按步做 |

注意：
- 不要手动同时启用旧包 `dsh-git-branch-spec` 和新包 `dsh-git-branch-policy`；迁移顺序是先停用旧包、再启用新包、逐个仓库确认后卸载旧包。
- 步骤脚本 `scripts/external-rename-steps.mjs` 仍保留用于辅助检查（如 `node scripts/external-rename-steps.mjs status` 只读自检），但正式执行以本简版 6 步为准。