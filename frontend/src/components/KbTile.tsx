import type { KeyboardEvent, ReactNode } from 'react'
import type { KnowledgeBase } from '../types'
import { formatNumber, kbStatusLabel, modeLabel } from '../utils'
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
 */
export default function KbTile({
  kb,
  onOpen,
  actions,
}: {
  kb: KnowledgeBase
  onOpen: () => void
  actions?: ReactNode
}) {
  const tone = TILE_TONES[((kb.id - 1) % TILE_TONES.length + TILE_TONES.length) % TILE_TONES.length]
  const Icon = kb.mode === 'wiki' ? IconBook : tone === 'teal' ? IconMessage : IconChart
  const stateTone = statusTone(kb.status)
  const statusLabel = kbStatusLabel(kb.status, kb.status_label)

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.target !== event.currentTarget) return
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      onOpen()
    }
  }

  return (
    <article
      className="kb-card kb-tile"
      role="button"
      tabIndex={0}
      aria-label={`打开知识库 ${kb.name}`}
      title={kb.status_detail || undefined}
      onClick={onOpen}
      onKeyDown={handleKeyDown}
    >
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
      {actions ? <div className="kb-card-actions kb-tile-actions">{actions}</div> : null}
    </article>
  )
}
