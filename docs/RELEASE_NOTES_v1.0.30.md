# v1.0.30 交付说明

- 版本：`1.0.30`（前后端版本同步）
- 更新源：GitHub Releases（`guanmuya/wiki-rag-knowledge`）
- 发布文件：`latest.yml`、`wiki-rag-knowledge-1.0.30-x64-setup.exe`、`wiki-rag-knowledge-1.0.30-x64-setup.exe.blockmap`

## 1. Release 正文草稿

```markdown
## 企业知识库 v1.0.30

本版新增供应商模型自动同步：后台定时检测供应商可用模型，模型设置页展示“当前可用数”，并自动清理连续缺失且未被引用的低风险模型。默认 LLM 只在本供应商内安全切换，不会自动切换 Embedding 或 vision，也不会触发全量向量重建。

探测失败只清空可用性快照，不会改动本地启用状态、默认标记或连接测试历史。数据库会新增少量字段与一张目录快照表，无需停机。

已安装的用户可在「关于 → 软件更新 → 检查更新」中升级。首次安装请下载 `wiki-rag-knowledge-1.0.30-x64-setup.exe`；安装包未签名，Windows 可能提示「未知发布者」。
```

## 2. 发布步骤

1. 等本提交在 `master` 的 CI 通过后，只对该提交推送 `v1.0.30` 标签。
2. 确认版本核对、Windows 打包实装、发布文件复核和正式发布均实际通过，不只看整轮状态。
3. 核对正式 Release 已公开，且包含安装包、差分文件和 `latest.yml`。
