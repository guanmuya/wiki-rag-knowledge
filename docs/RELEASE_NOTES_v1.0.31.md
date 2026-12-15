# v1.0.31 交付说明

- 版本：`1.0.31`（前后端版本同步）
- 更新源：GitHub Releases（`guanmuya/wiki-rag-knowledge`）
- 发布文件：`latest.yml`、`wiki-rag-knowledge-1.0.31-x64-setup.exe`、`wiki-rag-knowledge-1.0.31-x64-setup.exe.blockmap`

## 1. Release 正文草稿

```markdown
## 企业知识库 v1.0.31

本版将前端整体迁移到 Semi Design 组件库：按钮、输入框、下拉框、弹窗、标签页、提示与全站数据表格统一为同一套视觉与交互；主色沿用品牌蓝，深色、浅色与跟随系统三档继续生效。

知识库、用户管理、模型设置、审计、文档、Wiki、用量、检索调试与关于页的表格已统一；检索调试的证据行可以直接展开原文和原文依据。桌面功能、接口与知识库数据格式不变。

已安装的用户可在「关于 → 软件更新 → 检查更新」中升级。首次安装请下载 `wiki-rag-knowledge-1.0.31-x64-setup.exe`；安装包未签名，Windows 可能提示「未知发布者」。
```

## 2. 发布步骤

1. 等本提交在 `master` 的 CI 通过后，只对该提交推送 `v1.0.31` 标签。
2. 确认版本核对、Windows 打包实装、发布文件复核和正式发布均实际通过，不只看整轮状态。
3. 核对正式 Release 已公开，且包含安装包、差分文件和 `latest.yml`。
