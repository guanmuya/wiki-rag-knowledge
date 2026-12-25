# CLAUDE.md

本文件给在本仓库工作的 AI 助手 / 维护者看，只记录必须遵守的项目约定。

## 发版约定（每次提 PR 都必须做）

**规则：每次提交修改并更新 PR 时，都要同步升级版本号并补发布说明，不能只改代码。**

原因：本仓库的自动发版只认「版本号 + 发布说明」都就绪的提交。

- 流程：PR 合入 `master` → CI 全部通过 → `.github/workflows/auto-release.yml` 读取 `frontend/package.json` 的 `version` → 仅当 `docs/RELEASE_NOTES_v<version>.md` 存在且 `v<version>` 标签尚不存在时，自动推送 `v<version>` 标签 → `.github/workflows/release.yml` 构建并发布 Windows 安装包到 GitHub Releases。
- 版本号没升（或标签已存在）时自动发版会**静默跳过**，不会报错，容易漏发。
- 适用范围：改动会影响应用行为或安装包（`frontend/`、`backend/`、打包脚本等）时必须按下面清单升版本；纯文档 / 仓库约定类改动（如本文件、README、docs 措辞）不升版本即可，不触发发版。

每次修改 PR 时按下面清单逐项完成：

1. 版本号 +1（当前为 `1.0.32`，下一版 `1.0.33`），两处必须一致：
   - `frontend/package.json` 的 `version`
   - `backend/app/main.py` 的 `VERSION`
2. 新增 `docs/RELEASE_NOTES_v<version>.md`，格式照抄上一版（如 `docs/RELEASE_NOTES_v1.0.32.md`）：
   - 顶部「交付说明」信息（版本、更新源、发布文件）
   - `## 1. Release 正文草稿` 下用 ```markdown 围栏写面向用户的 Release 正文
   - `## 2. 发布步骤`
3. 同步版本号出现的位置：
   - `CHANGELOG.md` 顶部追加 `## [<version>] - YYYY-MM-DD` 条目
   - `README.md` 的应用版本行、HANDOFF 链接说明、CHANGELOG 链接说明
   - `docs/FACTS.md` §1「应用版本」行与 §1 下方说明句
   - `docs/HANDOFF.md` 首屏「当前版本」标题与「版本」行
   - `docs/THESIS.md` 开头的系统版本行
4. 本地验证后提交并推送分支、更新 PR：
   ```bash
   cd frontend
   npm run typecheck
   npm test          # 47+ 条用例；有 pnpm 时用 pnpm test
   ```
   本机可能没有 pnpm，npm 等效命令即可。

## 分支与 PR 约定

- `master` 受保护：禁止直接推送，所有改动走分支 + Pull Request；必需状态检查为「后端测试 + 前端类型检查、构建与自动化测试」（CI 工作流）。
- **创建 PR 后立即开启 auto-merge**（合并方式用 `MERGE`，与仓库历史一致）：有 `gh` 时用 `gh pr merge <PR号> --auto --merge`；没有 `gh` 时调用 GitHub GraphQL `enablePullRequestAutoMerge`（`pullRequestId` + `mergeMethod: MERGE`）。开启后 GitHub 会在必需检查通过时自动合并，不需要反复查看 CI 状态，也不需要手动点合并。
- 提交信息用中文 Conventional Commits（如 `fix(ui): …`、`release: v1.0.32`），提交末尾保留 `Co-Authored-By: Claude Code <noreply@anthropic.com>`。
- 自动发版只需 PR 合入 `master` 并等 CI 通过，不要手动手推 `v*` 标签（除非做发布排障）；合并后的打标签、Windows 打包、发布 GitHub Release 全由 GitHub Actions 自动完成，同样无需人工盯着结果。

## 其他

- 前端代码在 `frontend/`，后端在 `backend/`，设计/交接/事实口径文档在 `docs/`。
- 版本、测试基线、数据表数等事实口径以代码为唯一事实源，权威汇总在 `docs/FACTS.md`；不要在别处另写一套数字。
