# 插件改名 dsh-git-branch-policy 与用户迁移策略

## Context
插件最初以 `dsh-git-branch-spec` 发布在 GitHub、npm 与 dsh-market。npm 不支持原地改名，DSH 的插件管理（Desktop 与 Web 共用）按包名识别 bundle：改名为新包名后，无法通过“升级”从旧包直接变成新包，用户必须分别安装与移除。旧下载量也无法在 npm 侧转移。

## Decision
- npm 包名、GitHub 仓库名、bundle id、HTTP 路由前缀（`/api/dsh-git-branch-policy`）、sidecar 可执行文件（`dsh-git-branch-policy-core`）、Agent 工具名（`git_branch_policy`）与技能名（`git-branch-policy` / `git-branch-policy-setup`）全部统一为新名。
- GitHub 只维护同一个仓库：由 `Casval-Law/dsh-git-branch-spec` 直接改名为 `dsh-git-branch-policy`（GitHub 自动重定向旧地址），不新建第二个仓库。
- 中英文 README 首屏声明旧仓库与旧 npm 包已弃用，并写明迁移步骤：安装新包 → 在插件管理中停用旧包 → 启用新包并逐个打开仓库确认模型与提交保护 → 卸载旧包；不要同时启用。
- 旧包在独立分支 `legacy/0.1.7`（基于 0.1.6）保留原功能并加迁移横幅，单独发布后停更并 `npm deprecate`；不在主分支保留整套旧源码副本。
- 仓库内状态目录 `.dsh/config/dsh-git-branch-spec/` 在新包首次读取时一次性复制到新目录并写迁移标记，避免用户停用后旧模型复活；钩子与 localStorage 偏好同步承接。
- 新旧包不同时自管仓库：新包经适配层读取 Loader 快照判断旧包是否仍存活，写操作前二次检查，冲突或状态未知时拒绝并在界面提示。

## Consequences
- 旧下载量无法迁移，只能借横幅与 deprecate 文案引导用户换装新包。
- 仓库、npm Trusted Publisher、dsh-market 条目需在发布前同步更新。