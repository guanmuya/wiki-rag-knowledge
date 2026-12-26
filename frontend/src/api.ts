// 统一 HTTP 封装：注入 Bearer 令牌、401 清空登录态、403 中文 toast。
import type {
  AgentCore,
  AgentCoreList,
  AgentModelOption,
  AgentRunSnapshot,
  AgentSession,
  AgentSessionDetail,
  AgentSessionPayload,
  AskResponse,
  AskStreamEvent,
  AuditEntry,
  ChatMessage,
  ChatModelOptions,
  Conversation,
  ConversationDetail,
  CreateUserPayload,
  DocumentDetail,
  DocumentItem,
  EmbeddingStatus,
  EmbeddingSwitchResult,
  HealthInfo,
  KnowledgeBase,
  LoginResponse,
  MeResponse,
  MetaInfo,
  SetupAdminPayload,
  SetupStatus,
  ModelConfig,
  ModelImportItem,
  ModelImportResult,
  ModelPayload,
  ModelPricePayload,
  ModelTestResult,
  DiscoverModelsResult,
  Paged,
  Permissions,
  Provider,
  ProviderPayload,
  RouteInfo,
  SearchPreviewRaw,
  SearchPreviewResponse,
  SettingsModelsResponse,
  SettingsProvidersResponse,
  SuggestionItem,
  Task,
  UpdateUserPayload,
  UploadResponse,
  User,
  WikiPage,
  WikiPageDetail,
  WikiPageVersion,
  WikiTree,
  ChunkPreview,
  KbMode,
  GrantLevel,
  ModelPurpose,
} from './types'

export const TOKEN_KEY = 'wrk_token'

/**
 * 后端基地址。
 * - 桌面版：Electron 主进程动态分配端口，通过 preload 注入，必须在启动时取一次。
 * - 浏览器开发模式：留空走相对路径 `/api`，由 Vite 代理转发。
 */
let apiBase = ''
let baseReady: Promise<void> | null = null

declare global {
  interface Window {
    /**
     * 桌面端 preload 注入的能力桥，浏览器模式下不存在。
     * 类型定义在 `types.ts` 的 `DesktopBridge`：它和 `electron/preload.cjs`
     * 的暴露面由 `pnpm check:contract` 比对锁定，调用处不需要再做强转。
     */
    wrkDesktop?: import('./types').DesktopBridge
  }
}

export function isDesktop(): boolean {
  return Boolean(window.wrkDesktop?.isDesktop)
}

/** 桌面版启动时调用一次；浏览器模式立即返回。 */
export function initApiBase(): Promise<void> {
  if (baseReady) return baseReady
  baseReady = (async () => {
    if (!window.wrkDesktop) return
    try {
      const info = await window.wrkDesktop.getInfo()
      apiBase = info.apiBase || ''
    } catch {
      apiBase = ''
    }
  })()
  return baseReady
}

export function getApiBase(): string {
  return apiBase
}

function apiUrl(path: string): string {
  return apiBase ? `${apiBase}/api${path}` : `/api${path}`
}

export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY)
  } catch {
    return null
  }
}

export function setToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token)
    else localStorage.removeItem(TOKEN_KEY)
  } catch {
    /* 隐私模式下忽略 */
  }
}

/**
 * 失败类别。界面据此选文案，而不是去匹配错误字符串：
 * - `timeout`：我们自己的超时（后端还在跑，只是这次没等到）
 * - `offline`：连不上后端（进程没起 / 端口变了）
 * - `busy`：后端在写入数据库（SQLite 写锁），稍后自动恢复
 * - `http`：其它有明确 detail 的业务错误
 */
export type ApiErrorKind = 'http' | 'timeout' | 'offline' | 'busy'

export class ApiError extends Error {
  status: number
  detail: string
  kind: ApiErrorKind

  constructor(status: number, detail: string, kind: ApiErrorKind = 'http') {
    super(detail)
    this.name = 'ApiError'
    this.status = status
    this.detail = detail
    this.kind = kind
  }
}

/**
 * 三种「不是用户操作错了」的失败统一文案。
 *
 * 背景：向量化/索引期间后端要长时间持有写事务，接口会超时、会 503、
 * 报错里还会冒 `database is locked`。这些原始串对用户没有任何行动指引，
 * 只会让人以为软件卡死了。所以这里给出「发生了什么 + 现在能做什么」。
 */
export const BACKEND_BUSY_MESSAGE =
  '后台正在写入（数据库忙），稍后自动恢复；可以继续浏览其它页面，稍后刷新。'

export const BACKEND_OFFLINE_MESSAGE =
  '后端暂时不可用（连接失败）。请确认后端已启动；桌面版可在「关于 → 后端诊断」一键重启后端。'

export function requestTimeoutMessage(timeoutMs: number): string {
  return `请求超时（${Math.round(timeoutMs / 1000)} 秒无响应）：后台仍在处理（可能正在向量化/索引文档），可以继续浏览其它页面，稍后刷新。`
}

/**
 * 锁相关错误的判定：503 一律按「忙」处理（后端用 503 表达「暂时不可用，请重试」），
 * 另外兼容 sqlite 把原始异常塞进 detail 的情况（500 + `database is locked`）。
 * 不用裸 `/locked/`：wiki 的 `human_locked` 是正常字段，误判会把页面锁当成故障。
 */
const LOCK_PATTERN =
  /database is locked|database table is locked|database is busy|sqlite_busy|sqlite3?\.operationalerror/i

export function looksLikeLockError(status: number, detail: string): boolean {
  if (status === 503) return true
  return LOCK_PATTERN.test(detail)
}

/** 全局「后端忙」事件：LockBanner 监听它，不侵入各页面的错误处理。 */
export const BACKEND_BUSY_EVENT = 'wrk:backend-busy'
export const BACKEND_BUSY_CLEARED_EVENT = 'wrk:backend-busy-cleared'

/** 是否已经对外宣告过「忙」，用来避免每次轮询都重复弹横幅、也避免恢复时多发事件。 */
let busyAnnounced = false

function announceBusy(): void {
  if (busyAnnounced) return
  busyAnnounced = true
  window.dispatchEvent(new Event(BACKEND_BUSY_EVENT))
}

function announceBusyCleared(): void {
  if (!busyAnnounced) return
  busyAnnounced = false
  window.dispatchEvent(new Event(BACKEND_BUSY_CLEARED_EVENT))
}

type UnauthorizedHandler = () => void
type ForbiddenHandler = (detail: string) => void

let onUnauthorized: UnauthorizedHandler = () => {}
let onForbidden: ForbiddenHandler = () => {}

export function configureApiHandlers(handlers: {
  onUnauthorized?: UnauthorizedHandler
  onForbidden?: ForbiddenHandler
}): void {
  if (handlers.onUnauthorized) onUnauthorized = handlers.onUnauthorized
  if (handlers.onForbidden) onForbidden = handlers.onForbidden
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  body?: unknown
  /** 直接传 FormData 时使用，不做 JSON 序列化 */
  form?: FormData
  /** 登录接口等场景：401 不触发全局登出 */
  silent401?: boolean
  /** 旁路请求：403 不弹全局 toast（探活、后台权限复核自行处理） */
  silent403?: boolean
  /** 探活等旁路请求：锁冲突不弹「后端忙」横幅 */
  silentBusy?: boolean
  signal?: AbortSignal
  /** 额外请求头（如 SSE 的 `Accept: text/event-stream`） */
  headers?: Record<string, string>
  /**
   * 超时毫秒数，默认 60s。
   * 之前完全没有超时：后端在向量化/索引时一旦卡住，页面就永远转圈，
   * 用户只能重启应用。现在到点抛错，页面能走正常的 ErrorState + 重试。
   * 生成类接口（ask）单独放宽到 180s；流式问答由调用方 signal 控制，传 0 关闭。
   */
  timeoutMs?: number
}

/** 普通请求默认 60s：比任何一次正常写操作都宽，又能保证卡住时会报错。 */
const DEFAULT_TIMEOUT_MS = 60_000

async function parseError(res: Response): Promise<string> {
  try {
    const data: unknown = await res.json()
    if (data && typeof data === 'object' && 'detail' in data) {
      const detail = (data as { detail: unknown }).detail
      if (typeof detail === 'string') return detail
      if (Array.isArray(detail)) {
        return detail
          .map((d) => {
            if (d && typeof d === 'object' && 'msg' in d) return String((d as { msg: unknown }).msg)
            return String(d)
          })
          .join('；')
      }
      return JSON.stringify(detail)
    }
    return `请求失败（HTTP ${res.status}）`
  } catch {
    return `请求失败（HTTP ${res.status}）`
  }
}

/**
 * 全站唯一的 fetch 出口。
 *
 * 体检清单 P1-10 的原始问题是：`request()` / `requestBlob()` / `askStream()` /
 * `probeBackend()` 各自实现了一遍「注入 Bearer 令牌 + 超时 + 401 清登录态 +
 * 403 弹 toast + 锁冲突映射」，改一处鉴权规则要同步四处，漏一处就是线上故障。
 * 现在这些判断只写在这里，四个入口都调用它：
 *
 * - 401：按 `silent401` 决定是否清令牌并广播 `UNAUTHORIZED_EVENT`；
 * - 403：按 `silent403` 决定是否弹全局 toast；
 * - 503 / `database is locked`：统一翻译成「后端忙」，按 `silentBusy` 决定是否弹横幅；
 * - 超时：只有我们自己的超时才报「请求超时」，外部传 `signal` 时由调用方解释中止。
 *
 * 抛出的 `ApiError` 的 `kind` 就是界面选文案的依据（不匹配错误字符串）。
 */
async function send(path: string, opts: RequestOptions = {}): Promise<Response> {
  if (baseReady) await baseReady
  const headers: Record<string, string> = { Accept: 'application/json', ...opts.headers }
  const token = getToken()
  if (token) headers.Authorization = `Bearer ${token}`

  let body: BodyInit | undefined
  if (opts.form) {
    body = opts.form
  } else if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(opts.body)
  }

  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS
  // 只在「调用方没给 signal」且「timeoutMs > 0」时用自己的超时：
  // 流式问答传 signal 与 timeoutMs: 0，由调用方决定什么时候中止。
  const ownTimeout = !opts.signal && timeoutMs > 0
  const ctrl = ownTimeout ? new AbortController() : null
  const timer = ctrl ? window.setTimeout(() => ctrl.abort(), timeoutMs) : null

  let res: Response
  try {
    res = await fetch(apiUrl(path), {
      method: opts.method ?? 'GET',
      headers,
      body,
      signal: opts.signal ?? ctrl?.signal,
    })
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      // 外部传了 signal 时由调用方自己解释中止；只有我们自己的超时要给用户可读原因
      if (!opts.signal) {
        throw new ApiError(0, requestTimeoutMessage(timeoutMs), 'timeout')
      }
      throw err
    }
    throw new ApiError(0, BACKEND_OFFLINE_MESSAGE, 'offline')
  } finally {
    if (timer !== null) window.clearTimeout(timer)
  }

  if (res.status === 401) {
    const detail = await parseError(res)
    if (!opts.silent401) {
      setToken(null)
      onUnauthorized()
    }
    throw new ApiError(401, detail)
  }

  if (res.status === 403) {
    const detail = await parseError(res)
    if (!opts.silent403) onForbidden(detail || '没有操作权限')
    throw new ApiError(403, detail)
  }

  if (!res.ok) {
    const detail = await parseError(res)
    if (looksLikeLockError(res.status, detail)) {
      // 原始 detail（`database is locked`）只留在日志/控制台，界面统一说人话
      if (!opts.silentBusy) announceBusy()
      throw new ApiError(res.status, BACKEND_BUSY_MESSAGE, 'busy')
    }
    throw new ApiError(res.status, detail)
  }

  // 有请求成功就说明写锁已经放开：让横幅立刻消失，不用等它自己超时
  if (!opts.silentBusy) announceBusyCleared()

  return res
}

async function request<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const res = await send(path, opts)
  if (res.status === 204) return undefined as T
  const text = await res.text()
  if (!text) return undefined as T
  try {
    return JSON.parse(text) as T
  } catch {
    // 后端极少数端点返回纯文本；保持旧行为原样透传，不做额外解释
    return text as unknown as T
  }
}

async function requestBlob(path: string): Promise<Blob> {
  // 下载同样要有超时：后端被写锁挡住时 fetch 不会自己结束，
  // 不设上限就又是一个「永远转圈」的入口。
  const res = await send(path, { headers: { Accept: '*/*' } })
  return res.blob()
}

function qs(params: Record<string, string | number | undefined | null>): string {
  const sp = new URLSearchParams()
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') sp.set(k, String(v))
  })
  const s = sp.toString()
  return s ? `?${s}` : ''
}

// ---------------------------------------------------------------- 认证
export const authApi = {
  login: (username: string, password: string) =>
    request<LoginResponse>('/auth/login', {
      method: 'POST',
      body: { username, password },
      silent401: true,
    }),
  me: () => request<MeResponse>('/auth/me'),
  changePassword: (old_password: string, new_password: string) =>
    request<{ ok: boolean }>('/auth/change-password', {
      method: 'POST',
      body: { old_password, new_password },
      silent401: true,
    }),
  logout: () => request<{ ok: boolean }>('/auth/logout', { method: 'POST' }),
}

export const metaApi = {
  get: () => request<MetaInfo>('/meta'),
  health: () => request<HealthInfo>('/health'),
}

// ---------------------------------------------------------------- 已记录用量（管理员）
/**
 * 金额是按单价估算的**参考值**：`priced_records` 找到单价的行数，
 * `unpriced_records` / `unpriced_tokens` 是没找到单价的部分（含全部向量 token），
 * 两者相加不等于 `record_count` 时差值是「没有 Token 记录的调用」
 * （`unmetered_records`）。
 */
export interface UsageCost {
  currency: string
  amount: number
  priced_records: number
  unpriced_records: number
  unpriced_tokens: number
}

export interface UsageTotals {
  calls: number
  live_calls: number
  offline_calls: number
  chat_calls: number
  embed_calls: number
  vision_calls: number
  prompt_tokens: number
  completion_tokens: number
  embed_tokens: number
  total_tokens: number
  latency_ms: number
  record_count: number
  /** 有调用记录、但一条 Token 都没记下来的行数（供应商没回报 / 纯文本 CLI） */
  unmetered_records: number
  cost: UsageCost
}

export interface UsageSummary {
  period_days: number
  timezone: 'UTC'
  currency: string
  price_unit: string
  totals: UsageTotals
  daily: Array<UsageTotals & { date: string }>
  by_source: Array<UsageTotals & { source: 'processing' | 'chat' | 'agent'; label: string }>
  /** 仅个人 Agent：按核心（kb / codex / …）拆分 */
  by_core: Array<UsageTotals & { core_id: string; label: string }>
}

export const usageApi = {
  summary: (days: 0 | 7 | 30) => request<UsageSummary>(`/usage${qs({ days })}`),
}

// ---------------------------------------------------------------- 模型参考单价（管理员）
/** 内置参考价目录里的一条（公开价目页 + 查证日期）。 */
export interface ModelPriceView {
  model_id: string
  currency: string
  price_unit: string
  input_per_1m: number
  output_per_1m: number
  source: string
  source_url: string
  verified_at: string
  note: string
}

/** 管理员为某个模型配置填写的覆盖价。 */
export interface UserModelPriceView {
  currency: string
  price_unit: string
  input_per_1m: number
  output_per_1m: number
  updated_by: number | null
  updated_at: string | null
}

/** 最终生效价：`origin` 说明来源，`none` 表示未计价。 */
export interface EffectiveModelPrice {
  origin: 'user' | 'builtin' | 'none'
  currency: string
  price_unit: string
  input_per_1m: number | null
  output_per_1m: number | null
  model_id: string
  source: string
  source_url: string
  verified_at: string
  note: string
}

export interface ModelPriceItem {
  model_config_id: number
  model: string
  label: string
  provider: string
  purpose: ModelPurpose
  match_key: string
  builtin: ModelPriceView | null
  user: UserModelPriceView | null
  effective: EffectiveModelPrice
}

export interface PricingCatalog {
  currency: string
  price_unit: string
  /** 恒为 true：价格是参考值，不能当账单 */
  reference: boolean
  note: string
  sources: Array<{ id: string; name: string; url: string }>
  items: ModelPriceItem[]
}

export const pricingApi = {
  list: () => request<PricingCatalog>('/settings/pricing'),
  set: (modelConfigId: number, payload: ModelPricePayload) =>
    request<ModelPriceItem>(`/settings/pricing/${modelConfigId}`, {
      method: 'PUT',
      body: payload,
    }),
  /** 删除覆盖价，回到内置参考价；没有覆盖价时同样成功（幂等） */
  clear: (modelConfigId: number) =>
    request<ModelPriceItem>(`/settings/pricing/${modelConfigId}`, { method: 'DELETE' }),
}

// ---------------------------------------------------------------- 首次初始化
export const setupApi = {
  status: () => request<SetupStatus>('/setup/status'),
  createAdmin: (payload: SetupAdminPayload) =>
    request<{ ok: boolean; user_id: number; username: string }>('/setup/admin', {
      method: 'POST',
      body: payload,
      // 初始化页面本身没有登录态，401 不应触发全局登出跳转
      silent401: true,
    }),
  getOrg: () => request<{ org_name: string }>('/setup/org'),
}

/**
 * 初始化完成事件。
 *
 * 为什么需要它：`BackendGate` 在启动时缓存了 `needs_setup`。初始化成功后若只
 * navigate 到 /login，门里的缓存仍是 true，会把用户又弹回 /setup；
 * SetupPage 再检测到已初始化跳回 /login —— 来回死循环，页面停在
 * 「正在检查系统状态…」。所以初始化成功后必须通知门清除旧状态；下次启动时仍会重新检查。
 */
export const SETUP_COMPLETED_EVENT = 'wrk:setup-completed'

export function notifySetupCompleted(): void {
  window.dispatchEvent(new Event(SETUP_COMPLETED_EVENT))
}

// ---------------------------------------------------------------- 用户
export const usersApi = {
  list: () => request<Paged<User>>('/users'),
  create: (payload: CreateUserPayload) =>
    request<User>('/users', { method: 'POST', body: payload }),
  update: (id: number, payload: UpdateUserPayload) =>
    request<User>(`/users/${id}`, { method: 'PATCH', body: payload }),
  setGrants: (id: number, grants: Array<{ kb_id: number; level: GrantLevel }>) =>
    request<{ ok: boolean }>(`/users/${id}/grants`, { method: 'PUT', body: { grants } }),
  resetPassword: (id: number, new_password: string) =>
    request<{ ok: boolean }>(`/users/${id}/reset-password`, {
      method: 'POST',
      body: { new_password },
    }),
  remove: (id: number) => request<{ ok: boolean }>(`/users/${id}`, { method: 'DELETE' }),
}

// ---------------------------------------------------------------- 知识库
export const kbApi = {
  list: () => request<Paged<KnowledgeBase>>('/kbs'),
  get: (id: number) => request<KnowledgeBase>(`/kbs/${id}`),
  create: (payload: { name: string; description: string; mode: KbMode }) =>
    request<KnowledgeBase>('/kbs', { method: 'POST', body: payload }),
  update: (id: number, payload: { name?: string; description?: string; mode?: KbMode }) =>
    request<KnowledgeBase>(`/kbs/${id}`, { method: 'PATCH', body: payload }),
  remove: (id: number) => request<{ ok: boolean }>(`/kbs/${id}`, { method: 'DELETE' }),
  rebuild: (id: number, kind: 'chunk' | 'wiki') =>
    request<{ task_id: number }>(`/kbs/${id}/rebuild`, { method: 'POST', body: { kind } }),
  grants: (id: number) =>
    request<Array<{ user_id: number; username: string; display_name: string; level: GrantLevel }>>(
      `/kbs/${id}/grants`,
    ),
}

// ---------------------------------------------------------------- 文档
export const docApi = {
  list: (kbId: number) => request<Paged<DocumentItem>>(`/kbs/${kbId}/documents`),
  detail: (docId: number) => request<DocumentDetail>(`/documents/${docId}`),
  upload: (kbId: number, files: File[]) => {
    const form = new FormData()
    files.forEach((f) => form.append('files', f))
    return request<UploadResponse>(`/kbs/${kbId}/documents`, { method: 'POST', form })
  },
  uploadVersion: (docId: number, file: File) => {
    const form = new FormData()
    form.append('file', file)
    return request<{ version_id: number; task_id: number | null }>(
      `/documents/${docId}/versions`,
      { method: 'POST', form },
    )
  },
  chunks: (docId: number, page = 1, pageSize = 10) =>
    request<Paged<ChunkPreview>>(
      `/documents/${docId}/chunks${qs({ page, page_size: pageSize })}`,
    ),
  /** 重试这份文档的入库（解析 → 分块 → 索引）：复用同一份文档的任务记录，不新建。 */
  reindex: (docId: number) =>
    request<{ task_id: number; version_id: number; reused: boolean; retry_count: number }>(
      `/documents/${docId}/reindex`,
      { method: 'POST' },
    ),
  remove: (docId: number) => request<{ ok: boolean }>(`/documents/${docId}`, { method: 'DELETE' }),
  download: (docId: number, versionId?: number) =>
    requestBlob(`/documents/${docId}/download${qs({ version_id: versionId })}`),
}

// ---------------------------------------------------------------- 任务
export const taskApi = {
  list: (params: { status?: string; kb_id?: number; include_running?: boolean } = {}) =>
    request<Paged<Task>>(`/tasks${qs({
      status: params.status,
      kb_id: params.kb_id,
      include_running: params.include_running === undefined ? undefined : String(params.include_running),
    })}`),
  get: (id: number) => request<Task>(`/tasks/${id}`),
  stopWiki: (id: number, runToken: string) =>
    request<{ ok: true }>(`/tasks/${id}/stop-wiki?${new URLSearchParams({ run_token: runToken })}`, {
      method: 'POST',
    }),
  retry: (id: number) =>
    request<{ task_id: number; reused: boolean; retry_count: number }>(`/tasks/${id}/retry`, {
      method: 'POST',
    }),
}

// ---------------------------------------------------------------- Wiki
export const wikiApi = {
  /** 后端返回 {items,...}，这里归一化为 {pages,...} */
  tree: async (kbId: number, opts?: Pick<RequestOptions, 'silent403'>): Promise<WikiTree> => {
    const raw = await request<WikiTree & { items?: WikiPage[] }>(`/kbs/${kbId}/wiki/tree`, opts)
    return { ...raw, pages: raw.pages ?? raw.items ?? [] }
  },
  /** 兼容平铺与嵌套的页面详情返回，统一为 WikiPageDetail。 */
  page: async (kbId: number, slug: string, opts?: Pick<RequestOptions, 'silent403'>): Promise<WikiPageDetail> => {
    const raw = await request<
      WikiPageDetail | (WikiPage & Partial<Omit<WikiPageDetail, 'page'>>)
    >(`/kbs/${kbId}/wiki/pages/${encodeURIComponent(slug)}`, opts)
    if ('page' in raw && raw.page) return raw
    const flat = raw as WikiPage & Partial<Omit<WikiPageDetail, 'page'>>
    return {
      page: flat,
      version: flat.version ?? null,
      evidence: flat.evidence ?? [],
      related: flat.related ?? [],
      deleted_generation_sources: flat.deleted_generation_sources,
    }
  },
  save: (
    kbId: number,
    slug: string,
    content_md: string,
    summary?: string,
    // 草稿基于的当前版本：后端据此拒绝覆盖已重新生成的版本。
    expectedVersionId?: number | null,
    note?: string,
  ) =>
    request<{ ok: boolean; version_id: number; version_no: number; human_locked?: boolean }>(
      `/kbs/${kbId}/wiki/pages/${encodeURIComponent(slug)}`,
      { method: 'PUT', body: {
        content_md, summary, note,
        ...(expectedVersionId != null ? { expected_version_id: expectedVersionId } : {}),
      } },
    ),
  versions: (kbId: number, slug: string) =>
    request<{ items: WikiPageVersion[] } | WikiPageVersion[]>(
      `/kbs/${kbId}/wiki/pages/${encodeURIComponent(slug)}/versions`,
    ),
  publish: (kbId: number, slug: string) =>
    request<{ ok: boolean; status?: string }>(
      `/kbs/${kbId}/wiki/pages/${encodeURIComponent(slug)}/publish`,
      { method: 'POST' },
    ),
  unlock: (kbId: number, slug: string) =>
    request<{ ok: boolean; human_locked?: boolean }>(
      `/kbs/${kbId}/wiki/pages/${encodeURIComponent(slug)}/unlock`,
      { method: 'POST' },
    ),
}

// ---------------------------------------------------------------- 会话
export const chatApi = {
  conversations: () => request<Paged<Conversation>>('/conversations'),
  /** 问答页模型下拉：对所有登录用户开放，只返回可用的对话模型。 */
  models: () => request<ChatModelOptions>('/chat/models', { timeoutMs: 6000 }),
  /** 首页「试着问」建议：来自当前用户可访问知识库的真实标题；失败由调用方隐藏。 */
  suggestions: () =>
    request<{ items: SuggestionItem[]; total: number }>('/chat/suggestions', {
      timeoutMs: 8000,
      silent403: true,
    }),
  create: (title: string, kb_ids: number[]) =>
    request<Conversation>('/conversations', { method: 'POST', body: { title, kb_ids } }),
  get: (id: number) => request<ConversationDetail>(`/conversations/${id}`),
  update: (id: number, payload: { title?: string; kb_ids?: number[]; pinned?: boolean }) =>
    request<Conversation>(`/conversations/${id}`, { method: 'PATCH', body: payload }),
  remove: (id: number) => request<{ ok: boolean }>(`/conversations/${id}`, { method: 'DELETE' }),
  ask: (id: number, question: string, kb_ids?: number[], top_k?: number,
        model_config_id?: number | null) =>
    request<AskResponse>(`/conversations/${id}/ask`, {
      method: 'POST',
      body: { question, kb_ids, top_k, model_config_id },
      // 生成回答要等模型，本地 Ollama 可能很慢；给 180s，超时也要有明确报错
      timeoutMs: 180_000,
    }),
  /**
   * 流式问答：POST + fetch 读 SSE。EventSource 不能带 Authorization 头，
   * 也不能发 POST body，所以这里手写 ReadableStream 解析。
   * `onEvent` 会依次收到 step / answer / answer_replace 事件；返回最终结果。
   */
  askStream: async (
    id: number,
    question: string,
    kb_ids: number[] | undefined,
    onEvent: (event: AskStreamEvent) => void,
    signal?: AbortSignal,
    modelConfigId?: number | null,
  ): Promise<AskResponse> => {
    const payload: Record<string, unknown> = { question, kb_ids }
    // 不传时沿用模型设置里的默认模型；旧后端也会忽略这个新字段。
    if (modelConfigId != null) payload.model_config_id = modelConfigId

    // 流式接口不走 request()（不能等整包 JSON），但鉴权/超时/401/403/忙判定
    // 仍然走同一个 send()：生成可能持续很久，所以自己的超时关掉，由 signal 控制。
    const res = await send(`/conversations/${id}/ask/stream`, {
      method: 'POST',
      headers: { Accept: 'text/event-stream' },
      body: payload,
      signal,
      timeoutMs: 0,
    })
    if (!res.body) {
      throw new ApiError(0, '当前浏览器不支持流式读取，请升级浏览器后重试。', 'http')
    }

    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    let final: AskResponse | null = null

    const consume = (block: string) => {
      const data = block
        .split('\n')
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trimStart())
        .join('\n')
      if (!data) return
      let event: AskStreamEvent
      try {
        event = JSON.parse(data) as AskStreamEvent
      } catch {
        return
      }
      if (event.type === 'done') {
        final = event
        onEvent(event)
        return
      }
      if (event.type === 'error') {
        throw new ApiError(500, event.message || '这次回答没有生成完成，可以重新提问。')
      }
      onEvent(event)
    }

    try {
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n')
        let boundary = buffer.indexOf('\n\n')
        while (boundary >= 0) {
          const block = buffer.slice(0, boundary)
          buffer = buffer.slice(boundary + 2)
          consume(block)
          boundary = buffer.indexOf('\n\n')
        }
      }
      buffer += decoder.decode()
      if (buffer.trim()) consume(buffer)
    } catch (err) {
      await reader.cancel().catch(() => {})
      throw err
    }

    if (!final) {
      throw new ApiError(0, '回答流意外结束，请重试。', 'offline')
    }
    return final
  },
  preview: async (kb_ids: number[], query: string): Promise<SearchPreviewResponse> => {
    const raw = await request<SearchPreviewRaw>('/search/preview', {
      method: 'POST',
      body: { kb_ids, query },
    })
    // 后端把 routes 直接返回成数组，这里归一化成与 ask 一致的 {kb_routes, stats}
    const routes: RouteInfo = {
      kb_routes: raw.routes ?? [],
      stats: raw.stats,
      denied: raw.denied,
    }
    return {
      evidence: raw.evidence ?? [],
      routes,
      stats: raw.stats,
      denied: raw.denied,
      context_preview: raw.context_preview,
    }
  },
}

// ---------------------------------------------------------------- 模型设置
export const settingsApi = {
  providers: () => request<SettingsProvidersResponse>('/settings/providers'),
  createProvider: (payload: ProviderPayload) =>
    request<Provider>('/settings/providers', { method: 'POST', body: payload }),
  updateProvider: (id: number, payload: Partial<ProviderPayload>) =>
    request<Provider>(`/settings/providers/${id}`, { method: 'PATCH', body: payload }),
  removeProvider: (id: number) =>
    request<{ ok: boolean }>(`/settings/providers/${id}`, { method: 'DELETE' }),
  /**
   * 探测供应商可用模型。
   * 后端约定：探测失败也返回 200 + {items:[], error}，不抛 500，
   * 所以这里不需要额外 try —— 失败原因在 result.error 里。
   */
  discoverModels: (id: number) =>
    request<DiscoverModelsResult>(`/settings/providers/${id}/discover`, { method: 'POST' }),
  /** 批量导入模型配置；后端幂等，已存在的会进 skipped。 */
  importModels: (id: number, items: ModelImportItem[]) =>
    request<ModelImportResult>(`/settings/providers/${id}/models/import`, {
      method: 'POST',
      body: { items },
    }),

  models: () => request<SettingsModelsResponse>('/settings/models'),
  createModel: (payload: ModelPayload) =>
    request<ModelConfig>('/settings/models', { method: 'POST', body: payload }),
  updateModel: (id: number, payload: Partial<ModelPayload>) =>
    request<ModelConfig>(`/settings/models/${id}`, { method: 'PATCH', body: payload }),
  removeModel: (id: number) =>
    request<{ ok: boolean }>(`/settings/models/${id}`, { method: 'DELETE' }),
  testModel: (id: number) =>
    request<ModelTestResult>(`/settings/models/${id}/test`, { method: 'POST' }),

  embeddingStatus: async (): Promise<EmbeddingStatus> => {
    const raw = await request<EmbeddingStatus>('/settings/embedding/status')
    const active = raw.active
    const running = (raw as { running_tasks?: unknown[] }).running_tasks
    const kbs = (raw.kbs ?? []).map((k) => ({
      ...k,
      consistent: k.consistent ?? !(k as { mismatch?: boolean }).mismatch,
    }))
    return {
      ...raw,
      kbs,
      consistent: raw.consistent ?? kbs.every((k) => k.consistent),
      rebuilding: raw.rebuilding ?? Boolean(running && running.length > 0),
      current_model_config_id: raw.current_model_config_id ?? active?.model_config_id ?? null,
      current_model: raw.current_model ?? active?.model,
      current_provider: raw.current_provider ?? active?.provider,
      current_signature: raw.current_signature ?? active?.signature,
      current_embed_dim: raw.current_embed_dim ?? active?.dim,
    }
  },
  switchEmbedding: async (model_config_id: number, confirm: boolean) => {
    const res = await request<EmbeddingSwitchResult>('/settings/embedding/switch', {
      method: 'POST',
      body: { model_config_id, confirm },
    })
    return {
      ...res,
      task_id: res.task_id ?? res.tasks?.[0]?.task_id ?? null,
    }
  },

  audit: (page = 1, pageSize = 20) =>
    request<Paged<AuditEntry>>(`/settings/audit${qs({ page, page_size: pageSize })}`),
}

/**
 * 个人 Agent：核心、会话与执行事件。
 * 执行是后台线程 + 轮询事件，所以发消息接口只负责建 run，不等模型跑完。
 */
export const agentApi = {
  cores: () => request<AgentCoreList>('/agent/cores'),
  models: (coreId?: string) =>
    request<{ items: AgentModelOption[]; core_id: string | null }>(
      `/agent/models${qs({ core_id: coreId })}`,
    ),
  rescan: () => request<AgentCoreList>('/agent/plugins/rescan', { method: 'POST' }),
  togglePlugin: (id: string, enabled: boolean) =>
    request<AgentCore>(`/agent/plugins/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: { enabled },
    }),
  sessions: () => request<Paged<AgentSession>>('/agent/sessions'),
  createSession: (payload: AgentSessionPayload) =>
    request<AgentSession>('/agent/sessions', { method: 'POST', body: payload }),
  session: (id: number) => request<AgentSessionDetail>(`/agent/sessions/${id}`),
  updateSession: (id: number, payload: AgentSessionPayload) =>
    request<AgentSession>(`/agent/sessions/${id}`, { method: 'PATCH', body: payload }),
  deleteSession: (id: number) =>
    request<{ ok: boolean }>(`/agent/sessions/${id}`, { method: 'DELETE' }),
  send: (id: number, content: string) =>
    request<{
      run_id: number
      user_message: import('./types').AgentMessage
      assistant_message: import('./types').AgentMessage
      session: AgentSession
    }>(`/agent/sessions/${id}/messages`, {
      method: 'POST',
      body: { content },
      // 只等到 run 建好；真正的执行在后台线程里。
      timeoutMs: 30_000,
    }),
  events: (runId: number, after = 0) =>
    request<AgentRunSnapshot>(`/agent/runs/${runId}/events${qs({ after })}`),
  stop: (runId: number) =>
    request<{ ok: boolean; run_id: number }>(`/agent/runs/${runId}/stop`, {
      method: 'POST',
    }),
}

/**
 * 探活：不依赖登录态，用于「后端未就绪」兜底页与关于页的「检查后端状态」。
 *
 * 走同一个 `send()`，但把三类副作用关掉：401 不清登录态、403 不弹 toast、
 * 锁冲突不弹「后端忙」横幅——探活是旁路检查，不该改动界面全局状态。
 * 失败不抛异常，而是返回结构化结果，调用方直接渲染。
 */
export async function probeBackend(timeoutMs = 4000): Promise<{
  ok: boolean
  message: string
  version?: string
  offlineModels?: boolean
  latencyMs: number
  /** 探活失败但后端其实活着（在写库/索引）：界面据此用「稍后自动恢复」而不是「服务挂了」 */
  busy?: boolean
}> {
  const started = performance.now()
  try {
    const res = await send('/meta', {
      timeoutMs,
      silent401: true,
      silent403: true,
      silentBusy: true,
    })
    const latencyMs = Math.round(performance.now() - started)
    const data = (await res.json()) as MetaInfo
    return {
      ok: true,
      message: '后端运行正常',
      version: data.version,
      offlineModels: data.offline_models,
      latencyMs,
    }
  } catch (err) {
    const latencyMs = Math.round(performance.now() - started)
    const apiError = err instanceof ApiError ? err : null
    if (apiError?.kind === 'timeout') {
      // 说明真实原因：向量化/索引期间 CPU 与数据库都忙，短超时探测会误报「后端挂了」
      return {
        ok: false,
        busy: true,
        message: `后端 ${Math.round(timeoutMs / 1000)} 秒内无响应：可能正在向量化/索引，后台仍在处理，可继续浏览其它页面，稍后刷新；持续如此请打开日志。`,
        latencyMs,
      }
    }
    if (apiError?.kind === 'busy') {
      return { ok: false, message: BACKEND_BUSY_MESSAGE, latencyMs, busy: true }
    }
    if (apiError && apiError.status > 0) {
      return { ok: false, message: `后端返回 HTTP ${apiError.status}`, latencyMs }
    }
    return { ok: false, message: BACKEND_OFFLINE_MESSAGE, latencyMs }
  }
}

export type { Permissions, ChatMessage, ModelPurpose }
