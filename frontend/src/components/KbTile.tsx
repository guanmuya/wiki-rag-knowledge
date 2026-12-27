import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type { KnowledgeBase } from '../types'
import { formatNumber, friendlyErrorDetail, kbStatusLabel, modeLabel } from '../utils'
import { IconBook, IconChart, IconMessage, IconSparkle } from './icons'

/** 知识库小卡的图标底色调，只用现有语义色：主色 / 成功 / 警告。 */
const TILE_TONES = ['blue', 'teal', 'amber'] as const

function statusTone(status: string): 'success' | 'warn' | 'danger' | 'muted' {
  if (status === 'ready') return 'success'
  if (status === 'indexing' || status === 'queued' || status === 'partial') return 'warn'
  if (status === 'failed') return 'danger'
  return 'muted'
}

/**
 * 知识库小卡（方向 C 的 12px 圆角单行指标卡）。
 * 首页「你的知识库」与知识库管理页（/kbs）共用：
 * 不再摆四个大数字，规模用一行「1 文档 · 8 分块 · 7 Wiki 页」讲清。
 *
 * 语义：整张卡的主操作是一个真正的链接（覆盖名称、状态、描述与规模，读屏可完整读出），
 * 链接的伪元素铺满整卡所以点哪都能进详情；删除等操作按钮是链接的兄弟节点并浮在其上，
 * 不再出现「role=button 的卡片里嵌一个真按钮」这种嵌套交互控件。
 */
export default function KbTile({
  kb,
  to,
  actions,
}: {
  kb: KnowledgeBase
  to: string
  actions?: ReactNode
}) {
  const tone = TILE_TONES[((kb.id - 1) % TILE_TONES.length + TILE_TONES.length) % TILE_TONES.length]
  const Icon = kb.mode === 'wiki' ? IconBook : tone === 'teal' ? IconMessage : IconChart
  const stateTone = statusTone(kb.status)
  const statusLabel = kbStatusLabel(kb.status, kb.status_label)

  return (
    <article className="kb-card kb-tile" title={friendlyErrorDetail(kb.status_detail) || undefined}>
      <Link className="kb-tile-link" to={to}>
        <div className="kb-tile-top">
          <span className={`hb-ktile sm ${tone}`} aria-hidden="true">
            <Icon size={16} />
          </span>
          <strong className="kb-tile-name" title={kb.name}>
            {kb.name}
          </strong>
          <span className={`hb-state ${stateTone}`}>
            <i className="hb-dot" aria-hidden="true" />
            {statusLabel}
          </span>
        </div>
        <p className="kb-tile-desc">{kb.description || '暂无描述'}</p>
        <div className="kb-tile-meta">
          <span className={`hb-tag ${kb.mode === 'wiki' ? 'info' : ''}`}>
            {kb.mode === 'wiki' ? <IconSparkle size={12} /> : null}
            {modeLabel(kb.mode, kb.mode_label)}
          </span>
          <span>{formatNumber(kb.stats?.doc_count)} 文档</span>
          <span>{formatNumber(kb.stats?.chunk_count)} 分块</span>
          <span>{formatNumber(kb.stats?.wiki_page_count)} Wiki 页</span>
        </div>
      </Link>
      {actions ? <div className="kb-card-actions kb-tile-actions">{actions}</div> : null}
    </article>
  )
}
