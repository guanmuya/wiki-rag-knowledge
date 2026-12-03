# 界面图（`docs/screenshots/`）

本目录只放**当前版本的界面图**，供 `docs/THESIS.md`、`docs/DESIGN.md` 正文引用。
历史 before/after 对比图与旧版整站截图已移到 [`docs/archive/screenshots/`](../archive/screenshots/README.md)。
深色版在 [`theme/`](theme/) 子目录（见 §1.1），方向说明见 [`docs/THEME.md`](../THEME.md)。

## 1. 这批图是怎么来的

| 项 | 值 |
| --- | --- |
| 拍摄时间 | 2026-12-03（v1.0.27 界面重做后整套重拍，见 [`docs/UI_REDESIGN.md`](../UI_REDESIGN.md)） |
| 对应版本 | 拍摄于 `1.0.27`（`backend/app/main.py` 的 `VERSION`、`frontend/package.json` 的 `version`） |
| 数据 | `backend/scripts/seed_demo.py` 灌的 3 个演示知识库（人事制度库 / 客户支持库 / 产品与销售库），灌进一个临时数据目录，不碰本机已有数据 |
| 环境 | 本机开发实例：`uvicorn` 后端 + Vite 前端（`127.0.0.1`），Playwright 自带的 Chromium 无头浏览器（macOS） |
| 视口 | 1440×900，`zh-CN`，浅色主题，浏览器缩放 100% |
| 模型 | **离线配置**（未接在线模型）：回答走离线抽取，页面上会写明「离线演示模式」，因此图里不含任何真实密钥或私有内容 |
| 生成方式 | `01`–`15` 由 `scripts/dev-only/capture-ui.mjs`（一次性脚本，不进 CI）拍摄，本次实跑 15 张、0 个前端运行时错误；`16-setup` 另起一个**空数据目录**的实例拍首次初始化页（停在空表单，未提交、未创建管理员） |

复现命令（三个终端分别起后端、Vite，再拍照）：

```powershell
# 终端 1：后端（仓库根目录）
$env:PYTHONUTF8=1; python -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000

# 终端 2：前端（frontend/ 目录）
node node_modules/vite/bin/vite.js --port 5173 --host 127.0.0.1

# 终端 3：拍照（frontend/ 目录，playwright 从这里解析）
$env:UI_PASS='<管理员口令>'; node ../scripts/dev-only/capture-ui.mjs
```

> 口令请临时设置，不要写进任何文件或提交信息。

### 1.1 深色版（`theme/`）

同一个脚本加 `$env:UI_THEME='dark'` 即可：它让浏览器**报「系统是深色」**，并保留默认的
「跟随系统」档（不动 localStorage），拍到的就是深色系统下的默认外观，侧栏开关显示「跟随系统」选中。

```powershell
# 终端 3：拍照（前两个终端与 §1 相同）
$env:UI_PASS='<管理员口令>'; $env:UI_THEME='dark'; node ../scripts/dev-only/capture-ui.mjs
```

一次实跑同样 15 张、0 个前端运行时错误。仓库里只留 6 张有代表性的
（登录页 / 知识库列表 / 智能问答 / 用量概览 + 下拉框可用态与禁用态两张放大图），合计约 670 KB；
其余按需现拍，不要往仓库里堆（拍到临时目录：`UI_OUT` 可以给一个绝对路径，再挑这 4 张拷进 `theme/`）。
`theme/` 随 v1.0.27 界面重做于 2026-12-03 整套重拍。两张下拉框放大图由临时脚本抓取：
3 倍缩放、只截 `.select-wrap` 控件本身，可用态取任务中心「全部状态」，禁用态取问答页顶部的模型下拉
（离线无模型时为禁用）。

### 1.2 说明文字收口前后对比（Issue #85）

这组对比原先放在 `current/`（改后）与 `current/before-v1.0.24/`（改前）。v1.0.27 重拍 `current/` 后，
两组图原样移到 [`issue-85/before-v1.0.24/`](issue-85/before-v1.0.24/) 与
[`issue-85/after-v1.0.24/`](issue-85/after-v1.0.24/)，同名同编号，内容未改。
改前用的是改动前的代码快照（`335af00` 之前的 `frontend/src`），两边登录的是同一个开发实例；
当时本地拍的浏览器是本机 Google Chrome（无头）。2026-11-30 补拍了第 16 对：首次初始化页（v1.0.23 → v1.0.24），
两版均用空数据目录启动，未提交表单。参见 [#85 逐页对照](issue-85/README.md)。
v1.0.24 到 v1.0.26 之间界面没有变化，`issue-85/after-v1.0.24/` 因此也就是 v1.0.27 界面重做之前的样子，
可以和 `current/` 同名对照。

## 2. 图目录（正文引用用这些路径）

| 文件 | 画面 | 适合放进 |
| --- | --- | --- |
| `current/01-login.png` | 登录页：左侧深蓝品牌面板与能力概览、右侧账号口令表单 | 设计说明「首次使用」、答辩开场 |
| `current/02-kb-list.png` | 知识库列表：三个库的模式、索引状态、文档/分块/Wiki 页数 | 设计说明「知识库形态」 |
| `current/03-kb-documents.png` | 知识库详情·文档页签：文档版本与入库状态 | 流水线章节 |
| `current/04-kb-wiki.png` | 知识库详情·Wiki 页签：页面目录 + 已发布页面正文（表格块） | Wiki 生成、表格分块章节 |
| `current/05-kb-wiki-page.png` | Wiki 页面「来源依据」：正文与它回挂的证据片段、关联页面 | 证据链、Wiki 一致性章节 |
| `current/06-kb-settings.png` | 知识库设置：检索模式、索引状态、重建入口、最近任务 | 索引版本与重建章节 |
| `current/07-chat-empty.png` | 智能问答空态：模型选择、知识库多选、底部固定输入框 | 交互设计、问答入口 |
| `current/08-chat-answer.png` | 一轮完整问答：思考过程、引用编号 `[1]..[4]`、证据 9 条、路由 3 个库 | 检索融合、证据链与拒答章节 |
| `current/09-search.png` | 检索调试：检索概览（候选/入选/覆盖率/RRF k）、逐库路由与决策原因、证据列表 | 跨库路由、检索融合章节（最有信息量的一张） |
| `current/10-tasks.png` | 任务中心：任务阶段、进度与失败语义 | 任务队列与失败语义章节 |
| `current/11-users.png` | 用户管理：账号、角色、库级授权 | 权限模型章节 |
| `current/12-models.png` | 模型设置：按用途分组的三种协议配置（离线态无真实模型条目） | 模型协议适配章节 |
| `current/13-usage.png` | 用量概览：调用次数与成本归因 | 成本核算章节 |
| `current/14-about.png` | 关于页：版本、后端诊断、更新卡片 | 交付与运维章节 |
| `current/15-agent.png` | 个人 Agent：核心与插件、运行环境探测 | 个人 Agent 章节 |
| `current/16-setup.png` | 首次初始化：创建第一个管理员账号 | 设计说明「首次使用」 |

深色版（`theme/`，与上面同名编号是同一屏的深色样子），仓库里只留这 6 张：

| 文件 | 画面 | 适合放进 |
| --- | --- | --- |
| `theme/01-login.png` | 登录页深色：左侧深蓝品牌面板、右侧表单跟随深色 | 外观说明（登录/初始化页也跟随外观） |
| `theme/02-kb-list.png` | 知识库列表深色 + 侧栏底部的「外观」三档开关 | 外观说明（开关位置、深色下的卡片与状态徽标） |
| `theme/08-chat-answer.png` | 一轮完整问答深色：思考过程折叠条、引用编号、证据行、贴底输入框 | 外观说明（正文/证据/输入区在深色下的可读性） |
| `theme/13-usage.png` | 用量概览深色：指标卡、趋势图、表格 | 外观说明（图表与表格在深色下） |
| `theme/16-select-enabled.png` | 任务中心「全部状态」下拉的可用态，3 倍放大：只有一个箭头 | 外观说明（箭头由 `.select-wrap::after` 画一个，不再有 data-URI 覆盖） |
| `theme/17-select-disabled.png` | 问答页顶部模型下拉的禁用态（离线无模型），3 倍放大：同样只有一个箭头 | 外观说明（禁用态没有第二个/平铺箭头，保持凹槽底） |

后两张是「一处 bug 的实物证据」，由 `$env:UI_TAG` 之外的临时脚本抓取：3 倍缩放、只截控件本身，
配合 `docs/THEME.md` §三末段与 §七「深色下拉箭头」那一行读。

## 3. 正文引用约定

- 引用写法：`![图 N：一句话说明](screenshots/current/09-search.png)`（`docs/*.md` 里相对 `docs/` 解析）
- **一张图只说明一件事**，说明写在图注里，正文紧接着讲结论，不要让读者自己找亮点
- 图里出现的数字（例如「候选 4 / 入选 4 / 平均覆盖率 0.20」）是**这次拍摄时**的读数，
  写进论文时要么注明「一次实测」，要么改成「见结果文件」的量；需要长期引用的数值仍以
  [`docs/FACTS.md`](../FACTS.md) 和 [`docs/results/`](../results/README.md) 为准

## 4. 体量与维护

- 当前 `current/` 16 张 PNG（1440×900，约 2.3 MB）；`theme/` 另有 6 张，约 670 KB；
  #85 前后对比在 `issue-85/`（改前、改后各 16 张，约 4 MB，2026-12-03 从 `current/` 原样移入）
- 换版后**重拍覆盖**同名文件即可，不要靠追加新文件堆积历史；旧图要留就进 `docs/archive/screenshots/history/`。
  旧图若本身是某组对比的一半（例如 #85 的改后图），连同另一半一起移到那组对比自己的目录，并改掉指向它的链接
- 截图前先确认页面上没有真实密钥、真实姓名、私有文档内容；演示数据用 `seed_demo.py` 生成的最安全
