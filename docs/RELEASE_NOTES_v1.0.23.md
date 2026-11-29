# v1.0.23 交付说明

- 版本：`1.0.23`（`frontend/package.json` 与 `backend/app/main.py` 的 `VERSION` 同步）
- 更新源：GitHub Releases（`guanmuya/wiki-rag-knowledge`，仓库公开）
- 资产三件套：`latest.yml`、`wiki-rag-knowledge-1.0.23-x64-setup.exe`、`wiki-rag-knowledge-1.0.23-x64-setup.exe.blockmap`
- 安装包无代码签名：Windows 首次安装会提示「未知发布者」，选择「更多信息 → 仍要运行」

## 1. Release 正文草稿

```markdown
## 企业知识库 v1.0.23

Windows x64 桌面版安装包。已装 v1.0.22 的用户可在「关于 → 软件更新 → 检查更新」里升级。

### 本版变化

- **发布链路自动化**：push `v*` 标签后，自动完成版本核对、Windows 安装包构建、静默安装冒烟、资产哈希校验并发布 GitHub Release，不再手工上传三件套
- **Windows 启动就绪消息更稳**：桌面后端改用 Windows 安全的就绪行，避免终端编码与换行差异导致启动检测误判
- **NSIS 安装路径兼容性**：为 electron-builder 的 NSIS 模板路径做短路径处理，降低 Windows 构建机 260 字符路径限制导致的打包失败
- 其余为 CI、发布校验脚本、测试与文档，不改变用户界面与数据格式

### 安装

1. 下载 `wiki-rag-knowledge-1.0.23-x64-setup.exe`
2. Windows 提示「未知发布者」→ 更多信息 → 仍要运行
3. 安装向导可改安装目录；卸载不会删除 `%APPDATA%\wiki-rag-desktop\data` 里的知识库数据

### 已知限制

- 只支持 NSIS 安装版；`--pack` 的免安装目录不会自动更新
- 安装包未签名，自动更新只校验 `latest.yml` 的 sha512 完整性，不校验发布者身份
```

## 2. 发布与校验

1. 合并到 `master`，确认三项检查通过。
2. 打标签并推送：

   ```bash
   git tag v1.0.23
   git push origin v1.0.23
   ```

3. 在 Actions 里看 `release-check → package → publish` 三段；`package` 会实际静默安装并启动应用做冒烟。
4. 发布后核对 Release 页面三件资产与 `latest.yml` 的版本、sha512。
