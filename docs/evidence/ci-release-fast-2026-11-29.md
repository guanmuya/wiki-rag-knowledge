# 发版不再重跑全套测试（2026-11-29，owner 决定）

owner 在飞书里定了：**去掉合并之后的重跑，发版只打包发布。**

## 原来怎么慢

逐步骤实测见 `docs/evidence/ci-release-path-2026-11-29.md`：

- 普通 PR：5m53s，其中后端 pytest 一步 4m0s；
- 发版：改版本的 PR 跑一遍全套（约 6 分钟）→ 合并 master → 打 tag 时又跑一遍五项检查 + 打包 + 发布，整轮 11m02s。

试过的替代方案都不行：PR #99 后端按文件并行反而慢 2 分钟；PR #102 想让它并行、结果 GitHub 按 `needs`
排队，照样 11 分钟。能省的只剩「合并后重跑」。

## 改法

`.github/workflows/ci.yml`：

- `push` 增加 `release/*` 分支；
- 推 `refs/heads/release/*` 时 `ci`（五项检查）**跳过**——同一份代码在合并 master 的 PR 上已经跑过；
- `release-check`（核对版本）在 release 分支、tag、手动运行上都跑，不再依赖 `ci` 成功；
- `package` 同时依赖 `release-check` 与 `ci`，但要求两者都不是失败/取消（`success` 或 `skipped` 都算过）；
- `publish` 不变，仍然只在 tag 推送时运行。
- PR、master push、tag push、`workflow_dispatch` 的行为不变。
- `package` 新增「接收发布版本号」一步：tag / 发版分支取 `release-check` 的版本，PR / 手动运行取工作区
  `package.json`；PR / 手动运行下 `verify-assets` 走新增的 `DRY_RUN=1` 分支（只核对产物，不读发布说明、
  不碰 GitHub、不打标签）。这条 PR 第一次运行时 PR 上的 `package` 失败，就是因为这一步原先只存在于
  已关掉的 #100 里、没跟着过来；补上后 PR 上也有真实的打包演练。

流程：内容在 PR 上跑完五项检查并合并 → master 上改版本号 + 发布说明 → 推 `release/vX.Y.Z` →
（只不跑测试的）核对版本 → 打包并真装 → 打 tag → 自动发布。

> **第一个用它的发版，会直接公开 Release**（tag 推送即发布）。建议第一版时人在场看着。

## 待验收

PR 上的运行（补上版本号与演练分支之后）已经全绿：五项检查通过；`package` 在本 PR 上真实构建、
走演练分支核对产物、真装一遍并做健康检查通过，日志「本次版本号：1.0.24」「Dry-run release assets
validated for 1.0.24」「Installed application and backend health check passed」。

release 分支上 `ci` 被跳过时 `release-check` / `package` 是否照跑、并且实际省了多少时间，只能由一次
真实 release 分支推送判定；在那之前本文件只写「怎么改的」，不写「已经快了」。

注意：PR 上 `package` 仍然排在五项检查之后（`needs: [release-check, ci]`，GitHub 对 PR 事件不跳过
`ci`），所以 PR 整轮仍是约 10 分钟——省的是**发版那一次**，不是 PR 那一次。
