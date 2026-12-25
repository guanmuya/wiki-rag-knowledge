import type { MetaInfo } from './types'

/** 离线演示模式下，说明到底缺了哪一类模型；缺项都齐或未读到 meta 时返回空串。 */
export function offlineCapabilityDetail(meta: MetaInfo | null): string {
  if (!meta?.capabilities) return ''
  const llmOk = meta.capabilities.llm_configured
  const embedOk = meta.capabilities.embedding_configured
  if (llmOk && embedOk) return ''
  if (!llmOk && !embedOk) return '（对话模型与向量模型均未配置）'
  if (!llmOk) return '（对话模型未配置）'
  return '（向量模型未配置，仅关键词检索）'
}
