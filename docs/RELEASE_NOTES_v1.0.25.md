# v1.0.25 交付说明

- 版本：`1.0.25`（前后端版本同步）
- 更新源：GitHub Releases（`guanmuya/wiki-rag-knowledge`）
- 发布文件：`latest.yml`、`wiki-rag-knowledge-1.0.25-x64-setup.exe`、`wiki-rag-knowledge-1.0.25-x64-setup.exe.blockmap`

## 1. Release 正文草稿

```markdown
## 企业知识库 v1.0.25

本版改进 Windows 桌面版的发布流程，不改变桌面功能或知识库数据格式。

- 正式发布复用同一主分支提交已通过的测试结果，不再重复执行全套测试。Windows 安装包仍须通过实际安装、启动和发布前校验。
- 项目文档更新了界面截图。

已安装的用户可在「关于 → 软件更新 → 检查更新」中升级。首次安装请下载 `wiki-rag-knowledge-1.0.25-x64-setup.exe`；安装包未签名，Windows 可能提示「未知发布者」。
```

## 2. 发布步骤

1. 按 [发版流程](UPDATE.md#3-发版流程) 等版本 PR 的 CI 通过并合并，再核对计划打标签的确切提交在 `master` 推送时通过全套检查。
2. 只对该提交创建并推送 `v1.0.25` 标签。确认标签运行核对了主分支检查记录，并通过版本检查、实际安装与发布文件复核。
3. 核对正式 Release 已公开，且包含安装包、差分文件和 `latest.yml`。
