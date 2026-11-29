# 界面小字收口（#85）改前 / 改后截图

对应 Issue #85。`docs/screenshots/current/` 是整站口径、被 DESIGN 等文档引用，这里单独放本批的对比图。

还没有图，原因和补拍方法如下。

## 现在的状态（2026-11-29）

已拍完，在 `docs/screenshots/current/`：

- `current/*.png`：v1.0.24 的 15 张（1440×900、zh-CN、浅色、演示数据、离线演示模式）
- `current/before-v1.0.24/*.png`：同一台机器、同一份演示数据拍的改前 15 张，同名同编号
  （改前用的是 v1.0.24 之前的 `frontend/src` 快照，两边登录同一个开发实例）

用 `scripts/dev-only/capture-ui.mjs` 拍的；这台机器上 Playwright 自带的 Chromium 下载不下来，
本地把 `chromium.launch()` 换成系统 Google Chrome 的无头模式。

## 逐页对应

| 页面 | 改前 → 改后 |
| --- | --- |
| /kbs 列表与新建表单把 | `02-kb-list.png`（表单在弹窗里，需要时手动点开再拍） |
| /kbs/:id 文档 / Wiki / 设置 | `03`–`06` |
| /chat | `07`、`08` |
| /search | `09` |
| /tasks | `10` |
| /admin/users | `11` |
| /admin/models | `12` |
| /usage | `13` |
| /login | `01` |
| /setup | 只在首次初始化时出现；演示实例已初始化，未单独拍 |
