# v1.0.29 交付说明

- 版本：`1.0.29`（前后端版本同步）
- 更新源：GitHub Releases（`guanmuya/wiki-rag-knowledge`）
- 发布文件：`latest.yml`、`wiki-rag-knowledge-1.0.29-x64-setup.exe`、`wiki-rag-knowledge-1.0.29-x64-setup.exe.blockmap`

## 1. Release 正文草稿

```markdown
## 企业知识库 v1.0.29

本版同步 v1.0.29 版本口径，并将相关文本文件行尾统一为 LF；现有桌面功能、接口与知识库数据格式不变。

已安装的用户可在「关于 → 软件更新 → 检查更新」中升级。首次安装请下载 `wiki-rag-knowledge-1.0.29-x64-setup.exe`；安装包未签名，Windows 可能提示「未知发布者」。
```

## 2. 发布步骤

1. 按[发版流程](UPDATE.md#3-发版流程)等发版 PR 的 CI 通过并合并；再核对合并提交在 `master` 的推送检查已通过。
2. 只对该提交推送 `v1.0.29` 标签。确认版本核对、Windows 打包实装、发布文件复核和正式发布均实际通过，不只看整轮状态。
3. 核对正式 Release 已公开，且包含安装包、差分文件和 `latest.yml`。
