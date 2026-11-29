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

release 分支上的耗时、以及 `ci` 被跳过时 `release-check` / `package` 是否照常执行，只能由一次真实
release 分支推送判定；在那之前本文件只写「怎么改的」，不写「已经快了」。
