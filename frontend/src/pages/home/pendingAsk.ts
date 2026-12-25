/**
 * 首页「一步式提问」的交接单：
 *
 * 首页先 POST /conversations 建会话，再把问题交给问答页自动发送。
 * 为什么放模块级一次性表而不是路由 state：
 *  - 刷新 `/chat/:id` 时不应该把同一道题再问一遍；模块内存卸载即清空，天然只消费一次；
 *  - StrictMode 下问答页会双挂载，take 同时删除，第二次调用拿到 null，不会双发。
 *
 * 交接单只在「本次导航」内有效，不做全局常驻：
 *  - 绑定当前用户与登录会话（userId + token）：换了用户或重新登录后一律作废；
 *  - 带有效期（PENDING_ASK_TTL_MS）：迟迟没被认领就过期，不会在很久以后误触发；
 *  - 同一时刻只保留最新一张，表的大小有上限；
 *  - 问答页进入时认领（take 后即从表里删除）到本次访问名下；详情加载失败、路由切走、
 *    退出登录都会把它作废，之后重新打开同一会话不会偷偷补发旧问题。
 */
export interface PendingAsk {
  text: string
  kbIds: number[]
  /** 首页显式选择的模型；null 表示沿用服务端默认模型。 */
  modelId: number | null
}

/** 交接单属于哪个用户、哪个登录会话（getToken() 的令牌字符串）。 */
export interface PendingAskOwner {
  userId: number | null
  session: string | null
}

interface PendingEntry {
  ask: PendingAsk
  userId: number
  session: string
  createdAt: number
}

/** 交接单最长存活时间：首页跳转到问答页并完成会话详情加载通常在一两秒内。 */
export const PENDING_ASK_TTL_MS = 30_000

const pending = new Map<number, PendingEntry>()

function isOwner(entry: PendingEntry, owner: PendingAskOwner): boolean {
  return (
    owner.userId !== null &&
    owner.session !== null &&
    entry.userId === owner.userId &&
    entry.session === owner.session
  )
}

export function setPendingAsk(
  conversationId: number,
  ask: PendingAsk,
  owner: PendingAskOwner,
  now = Date.now(),
): void {
  // 新的提问取代旧的交接单：旧的那次导航已结束（或本就不该再自动发送）。
  pending.clear()
  if (owner.userId === null || !owner.session) return
  pending.set(conversationId, {
    ask: { text: ask.text, kbIds: [...ask.kbIds], modelId: ask.modelId },
    userId: owner.userId,
    session: owner.session,
    createdAt: now,
  })
}

export function peekPendingAsk(
  conversationId: number,
  owner: PendingAskOwner,
  now = Date.now(),
): PendingAsk | null {
  const entry = pending.get(conversationId)
  if (!entry) return null
  // 过期的、或不属于当前用户/会话的，直接清掉，不留给后来的人
  if (!isOwner(entry, owner) || now - entry.createdAt > PENDING_ASK_TTL_MS) {
    pending.delete(conversationId)
    return null
  }
  return entry.ask
}

export function takePendingAsk(
  conversationId: number,
  owner: PendingAskOwner,
  now = Date.now(),
): PendingAsk | null {
  const ask = peekPendingAsk(conversationId, owner, now)
  pending.delete(conversationId)
  return ask
}

/**
 * 作废交接单。不传参数清空全部；只传会话 id 清该会话（无论属于谁）；
 * 同时传 owner 时只清属于该用户/会话的交接单。
 */
export function clearPendingAsk(conversationId?: number, owner?: PendingAskOwner): void {
  if (conversationId === undefined) {
    pending.clear()
    return
  }
  const entry = pending.get(conversationId)
  if (!entry) return
  if (owner && !isOwner(entry, owner)) return
  pending.delete(conversationId)
}
