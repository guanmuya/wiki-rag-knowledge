/**
 * 首页「一步式提问」的交接单：
 *
 * 首页先 POST /conversations 建会话，再把问题交给问答页自动发送。
 * 为什么放模块级一次性表而不是路由 state：
 *  - 刷新 `/chat/:id` 时不应该把同一道题再问一遍；模块内存卸载即清空，天然只消费一次；
 *  - StrictMode 下问答页会双挂载，take 同时删除，第二次调用拿到 null，不会双发。
 */
export interface PendingAsk {
  text: string
  kbIds: number[]
  /** 首页显式选择的模型；null 表示沿用服务端默认模型。 */
  modelId: number | null
}

const pending = new Map<number, PendingAsk>()

export function setPendingAsk(conversationId: number, ask: PendingAsk): void {
  pending.set(conversationId, ask)
}

export function takePendingAsk(conversationId: number): PendingAsk | null {
  const ask = pending.get(conversationId)
  if (!ask) return null
  pending.delete(conversationId)
  return ask
}
