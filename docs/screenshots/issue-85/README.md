# 界面小字收口（#85）改前 / 改后截图

对应 Issue #85。`docs/screenshots/current/` 是整站口径、被 DESIGN 等文档引用，这里单独放本批的对比图。

还没有图，原因和补拍方法如下。

## 为什么还没有

截图要用开发实例：后端 `uvicorn` + 前端 Vite + Chromium，登录后进各页面拍。这一轮在这台机器上没跑起来（桌面依赖与浏览器环境没就绪）。按 Issue 的验收标准，这项目前**未完成**。

## 怎么拍

用 `scripts/dev-only/capture-ui.mjs` 的做法，分别在两份检出上各跑一遍：

```bash
# 改前：v1.0.23（小字收口之前）
git worktree add ../wrk-before v1.0.23
# 改后：v1.0.24（本批全部合入）
git worktree add ../wrk-after v1.0.24
```

每份检出按 `docs/screenshots/README.md` 起后端与 Vite，然后用同一视口（1440×900、zh-CN、浅色）拍同一组页面：

| 页面 | 关注点 |
| --- | --- |
| /kbs | 新建知识库表单：描述、模式字段下方小字 |
| /kbs/:id | 文档页签只读提示、Wiki 页签编辑提示 |
| /tasks | 空状态说明 |
| /chat | 思考过程与进度提示 |
| /search | 输入提示与空结果说明 |
| /admin/models | 供应商 / 模型 / 发现模型 / 审计空状态 |
| /admin/users | 新建用户表单 |
| /setup、/login | 初始化与首次改密字段 |
| /usage | 口径说明 |

图按 `before-NN-<页面>.png`、`after-NN-<页面>.png` 命名放进本目录；改后图确认无误后，再决定是否用 `after-*` 替换 `current/` 里对应的图（替换前先核对引用它的文档）。
