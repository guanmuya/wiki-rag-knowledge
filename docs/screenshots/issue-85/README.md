# 界面小字收口（#85）改前 / 改后截图

对应 Issue #85。改前图在 [`before-v1.0.24/`](before-v1.0.24/)，改后图在 [`after-v1.0.24/`](after-v1.0.24/)，
两边同名同编号；本页记录拍摄口径和逐页对应。

> 2026-12-03：v1.0.27 界面重做后，`docs/screenshots/current/` 换成了新界面。这组对比原先放在
> `current/`（改后）与 `current/before-v1.0.24/`（改前），为了不和新界面混在一起，原样移到本目录，
> 图片内容未改。v1.0.24 到 v1.0.26 之间界面没有变化，所以 `after-v1.0.24/` 也就是界面重做之前的样子。

## 现在的状态（2026-11-30）

- 2026-11-29 拍了 15 对图：改后为 v1.0.24，改前使用 v1.0.24 之前的 `frontend/src` 快照。
  用 `scripts/dev-only/capture-ui.mjs` 登录同一个本地开发实例，以同一份离线演示数据拍摄。
- 2026-11-30 补拍了首次初始化页（`/setup`）：改前为 v1.0.23，改后为 v1.0.24，
  分别用独立的空数据目录启动本地实例，停在首次启动的空表单，未创建管理员。

两批图均为 1440×900、`zh-CN`、浅色，由无头 Google Chrome 拍摄。改前图在
[`before-v1.0.24/`](before-v1.0.24/)，与 [`after-v1.0.24/`](after-v1.0.24/) 的改后图同名同编号。
从仓库根目录运行 `node --test docs/screenshots/issue-85/setup-screenshots.test.mjs` 可检查初始化页的对照链接和图片。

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
| /setup | [改前（v1.0.23）](before-v1.0.24/16-setup.png) → [改后（v1.0.24）](after-v1.0.24/16-setup.png) |
