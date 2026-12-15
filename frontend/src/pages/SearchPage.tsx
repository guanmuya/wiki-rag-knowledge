import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Table } from '@douyinfe/semi-ui'
import { useToast } from '../auth'
import { chatApi, kbApi } from '../api'
import type { EvidenceItem, KbRoute, KnowledgeBase, RouteStats, SearchPreviewResponse } from '../types'
import { errorText, formatMs, routeUsedLabel } from '../utils'
import { Badge, Button, EmptyState, ErrorState, SkeletonLines, Spinner, TextInput } from '../components/ui'
import { IconAlert } from '../components/icons'

/**
 * 检索调试：不生成回答，只跑检索管线，把候选、覆盖率、排序与路由全部摊开。
 * 论文实验主要看：coverage（跨库可比）、channels（通道名次）、score（融合分）、路由 used/fallback。
 */
export default function SearchPage() {
  const { push } = useToast()
  const navigate = useNavigate()

  const [kbs, setKbs] = useState<KnowledgeBase[]>([])
  const [kbsLoading, setKbsLoading] = useState(true)
  const [kbsError, setKbsError] = useState<unknown>(null)
  const [selected, setSelected] = useState<number[]>([])
  const defaultsApplied = useRef(false)

  const [query, setQuery] = useState('')
  const [result, setResult] = useState<SearchPreviewResponse | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [elapsed, setElapsed] = useState<number | null>(null)
  const [showContext, setShowContext] = useState(false)
  const [expandedEvidence, setExpandedEvidence] = useState<string[]>([])

  const toggleEvidence = (id: string) => {
    setExpandedEvidence((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    )
  }

  const loadKbs = useCallback(async () => {
    setKbsLoading(true)
    try {
      const data = await kbApi.list()
      const items = data.items ?? []
      // 首次出现可用库时全选；之后刷新只移除失效的选择，保留用户主动清空的范围。
      const applyDefaults = !defaultsApplied.current && items.length > 0
      if (applyDefaults) defaultsApplied.current = true
      const availableIds = new Set(items.map((k) => k.id))
      setKbs(items)
      setSelected((previous) =>
        applyDefaults ? items.map((k) => k.id) : previous.filter((id) => availableIds.has(id)),
      )
      setKbsError(null)
    } catch (err) {
      setKbsError(err)
    } finally {
      setKbsLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadKbs()
  }, [loadKbs])

  const allSelected = kbs.length > 0 && kbs.every((k) => selected.includes(k.id))

  const toggle = (id: number) => {
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  const run = async () => {
    const q = query.trim()
    if (!q) {
      setError('请输入查询语句')
      return
    }
    if (selected.length === 0) {
      setError('请至少选择一个知识库')
      return
    }
    setError('')
    setBusy(true)
    const started = performance.now()
    try {
      const res = await chatApi.preview(selected, q)
      setResult(res)
      setExpandedEvidence([])
      setElapsed(performance.now() - started)
      if (res.denied && res.denied.length > 0) {
        push(
          `以下知识库被跳过：${res.denied.map((d) => `${d.kb_name}（${d.reason}）`).join('；')}`,
          'error',
        )
      }
    } catch (err) {
      setError(errorText(err))
      setResult(null)
    } finally {
      setBusy(false)
    }
  }

  const openWikiPage = (kbId: number, slug: string) => {
    navigate(`/kbs/${kbId}?tab=wiki&slug=${encodeURIComponent(slug)}`)
  }

  const stats = result?.stats ?? null
  const routes = result?.routes?.kb_routes ?? []
  const evidence = result?.evidence ?? []
  const avgCoverage = useMemo(() => {
    if (evidence.length === 0) return 0
    const sum = evidence.reduce((acc, e) => acc + (e.coverage ?? 0), 0)
    return sum / evidence.length
  }, [evidence])

  const routeColumns = [
    {
      title: '知识库',
      dataIndex: 'kb_name',
      render: (_: unknown, route: KbRoute) => <span className="strong">{route.kb_name}</span>,
    },
    {
      title: '模式',
      dataIndex: 'mode',
      render: (_: unknown, route: KbRoute) => (
        <Badge tone={route.mode === 'wiki' ? 'info' : 'muted'}>
          {route.mode === 'wiki' ? 'Wiki' : '基础'}
        </Badge>
      ),
    },
    {
      title: '命中通道',
      dataIndex: 'used',
      render: (_: unknown, route: KbRoute) => {
        const tone = route.used === 'wiki' ? 'info' : route.used === 'chunk' ? 'success' : 'muted'
        return <Badge tone={tone}>{routeUsedLabel(route.used)}</Badge>
      },
    },
    {
      title: '是否回退',
      dataIndex: 'fallback',
      render: (_: unknown, route: KbRoute) =>
        route.fallback ? (
          <Badge tone="warn">已回退</Badge>
        ) : (
          <span className="muted tiny">否</span>
        ),
    },
    {
      title: '关键词 / 向量 / Wiki 命中',
      dataIndex: 'hits',
      render: (_: unknown, route: KbRoute) => (
        <span className="mono small">
          {route.keyword_hits} / {route.vector_hits} / {route.wiki_hits}
        </span>
      ),
    },
    {
      title: '决策原因',
      dataIndex: 'reason',
      render: (_: unknown, route: KbRoute) => (
        <span className="small muted" style={{ wordBreak: 'break-word' }}>
          {route.reason}
        </span>
      ),
    },
  ]

  const evidenceColumns = [
    {
      title: '#',
      dataIndex: 'rank',
      width: 48,
      render: (_: unknown, item: EvidenceItem) => <span className="mono small">{item.rank}</span>,
    },
    {
      title: '知识库',
      dataIndex: 'kb_name',
      width: 130,
      render: (_: unknown, item: EvidenceItem) => <span className="small">{item.kb_name}</span>,
    },
    {
      title: '类型',
      dataIndex: 'source_type',
      width: 72,
      render: (_: unknown, item: EvidenceItem) => (
        <Badge tone={item.source_type === 'wiki' ? 'info' : 'muted'}>
          {item.source_type === 'wiki' ? 'Wiki' : '分块'}
        </Badge>
      ),
    },
    {
      title: '覆盖率',
      dataIndex: 'coverage',
      width: 84,
      render: (_: unknown, item: EvidenceItem) => {
        const coverage = item.coverage ?? 0
        return (
          <div title={`查询词覆盖率 ${(coverage * 100).toFixed(1)}%`}>
            <span className="mono small">{coverage.toFixed(3)}</span>
            <div className="coverage-bar" aria-hidden="true">
              <div
                className="coverage-bar-fill"
                style={{ width: `${Math.max(0, Math.min(100, coverage * 100))}%` }}
              />
            </div>
          </div>
        )
      },
    },
    {
      title: '融合分',
      dataIndex: 'score',
      width: 84,
      render: (_: unknown, item: EvidenceItem) => (
        <span className="mono small">{item.score?.toFixed(4)}</span>
      ),
    },
    {
      title: '通道名次',
      dataIndex: 'channels',
      width: 140,
      render: (_: unknown, item: EvidenceItem) => {
        const channels = Object.entries(item.channels ?? {})
        return (
          <span className="mono tiny muted">
            {channels.length === 0 ? '—' : channels.map(([k, v]) => `${k}:${v}`).join(' ')}
          </span>
        )
      },
    },
    {
      title: '来源 / 位置',
      dataIndex: 'source',
      render: (_: unknown, item: EvidenceItem) => {
        const isWiki = item.source_type === 'wiki'
        return (
          <div className="small">
            <div
              className="truncate"
              style={{ maxWidth: 420 }}
              title={item.doc_name || item.page_title || ''}
            >
              {isWiki ? item.page_title || '（Wiki 页面）' : item.doc_name || '（未知文档）'}
              {item.version_no ? <span className="muted"> v{item.version_no}</span> : null}
            </div>
            <div className="tiny muted">
              {item.locator || '—'}
              {item.heading ? ` · ${item.heading}` : ''}
            </div>
            <div className="row" style={{ gap: 10, marginTop: 4 }}>
              <Button size="sm" variant="ghost" onClick={() => toggleEvidence(item.evidence_id)}>
                {expandedEvidence.includes(item.evidence_id) ? '收起原文' : '查看原文'}
              </Button>
              {isWiki && item.page_slug ? (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => openWikiPage(item.kb_id, item.page_slug as string)}
                >
                  查看 Wiki 页面
                </Button>
              ) : null}
            </div>
          </div>
        )
      },
    },
  ]

  return (
    <>
      <div className="page-head">
        <div>
          <h1>检索调试</h1>
        </div>
        <div className="spacer" />
        <div className="page-head-actions">
          <Button variant="ghost" onClick={() => void loadKbs()}>
            刷新知识库
          </Button>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-body">
          {kbsLoading ? (
            <div className="state-block inline">
              <Spinner size={14} /> 知识库加载中…
            </div>
          ) : kbsError ? (
            <ErrorState error={kbsError} onRetry={() => void loadKbs()} />
          ) : kbs.length === 0 ? (
            <EmptyState title="没有可检索的知识库" hint="请联系管理员为你授权知识库访问权限。" />
          ) : (
            <>
              <div className="field">
                <span className="field-label" id="search-scope-label">检索范围</span>
                <div className="kb-selector" role="group" aria-labelledby="search-scope-label">
                  {kbs.map((k) => (
                    <button
                      key={k.id}
                      type="button"
                      className={`kb-pick ${selected.includes(k.id) ? 'on' : ''}`}
                      aria-pressed={selected.includes(k.id)}
                      onClick={() => toggle(k.id)}
                      title={`${k.name} · ${k.mode_label}`}
                    >
                      {k.name}
                      <span className="lv">{k.mode === 'wiki' ? 'wiki' : 'basic'}</span>
                    </button>
                  ))}
                  <button
                    type="button"
                    className="btn-link"
                    onClick={() => setSelected(allSelected ? [] : kbs.map((k) => k.id))}
                  >
                    {allSelected ? '取消全选' : '全选'}
                  </button>
                </div>
              </div>

              <div className="row row-wrap" style={{ gap: 10, alignItems: 'flex-end' }}>
                <div style={{ flex: 1, minWidth: 260 }}>
                  <span className="field-label">查询语句</span>
                  <TextInput
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="输入问题，回车检索，例如：试用期多久？"
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !busy) void run()
                    }}
                  />
                </div>
                <Button variant="primary" loading={busy} onClick={() => void run()}>
                  运行检索
                </Button>
              </div>
              {error ? (
                <div className="field-error" style={{ marginTop: 8 }}>
                  {error}
                </div>
              ) : null}
            </>
          )}
        </div>
      </div>

      {busy ? (
        <div className="card card-pad">
          <div className="row" style={{ gap: 8, marginBottom: 10 }}>
            <Spinner size={14} />
            <span className="muted">正在检索…</span>
          </div>
          <SkeletonLines rows={4} />
        </div>
      ) : !result ? (
        <div className="card">
          <EmptyState title="还没有检索结果" />
        </div>
      ) : (
        <div className="col" style={{ gap: 16 }}>
          <div className="card">
            <div className="card-head">
              <h3>检索概览</h3>
              <div className="spacer" />
              {elapsed !== null ? (
                <span className="tiny muted">往返 {formatMs(elapsed)}</span>
              ) : null}
            </div>
            <div className="card-body">
              {stats ? <StatsGrid stats={stats} avgCoverage={avgCoverage} count={evidence.length} /> : null}
              {stats?.embedding_ok === false ? (
                <div className="insufficient-banner" style={{ marginTop: 12 }}>
                  <span className="banner-icon"><IconAlert size={15} /></span>
                  <div style={{ flex: 1 }}>
                    向量通道不可用{stats.embedding_error ? `：${stats.embedding_error}` : ''}，
                    本次结果仅由关键词通道产生。
                  </div>
                </div>
              ) : null}
              {stats?.kb_coverage && Object.keys(stats.kb_coverage).length > 0 ? (
                <div style={{ marginTop: 16 }}>
                  <div className="section-title" style={{ marginBottom: 8 }}>各库入选分布</div>
                  <div className="row row-wrap" style={{ gap: 8 }}>
                    {Object.entries(stats.kb_coverage).map(([name, n]) => (
                      <span key={name} className="coverage-chip">
                        {name}
                        <strong>{n}</strong>
                      </span>
                    ))}
                  </div>
                </div>
              ) : null}
              {stats?.query_terms && stats.query_terms.length > 0 ? (
                <div style={{ marginTop: 16 }}>
                  <div className="section-title" style={{ marginBottom: 6 }}>切分后的查询词</div>
                  <div className="row row-wrap" style={{ gap: 6 }}>
                    {stats.query_terms.map((t) => (
                      <span key={t} className="term-chip">
                        {t}
                      </span>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          </div>

          <div className="card">
            <div className="card-head">
              <h3>路由信息</h3>
              <span className="tiny muted">{routes.length} 个库</span>
            </div>
            <div className="card-body card-body-flush">
              {routes.length === 0 ? (
                <EmptyState title="没有路由记录" />
              ) : (
                <Table
                  rowKey="kb_id"
                  size="small"
                  pagination={false}
                  columns={routeColumns as never}
                  dataSource={routes}
                />
              )}
            </div>
          </div>

          <div className="card">
            <div className="card-head">
              <h3>证据列表</h3>
              <span className="tiny muted">{evidence.length} 条</span>
              <div className="spacer" />
              {result.context_preview ? (
                <Button size="sm" variant="ghost" onClick={() => setShowContext((v) => !v)}>
                  {showContext ? '隐藏上下文' : '查看拼装上下文'}
                </Button>
              ) : null}
            </div>
            <div className="card-body card-body-flush">
              {evidence.length === 0 ? (
                <EmptyState
                  title="没有命中"
                  hint="换个说法，或确认所选知识库的文档已经索引完成。"
                />
              ) : (
                <Table
                  rowKey="evidence_id"
                  size="small"
                  pagination={false}
                  columns={evidenceColumns as never}
                  dataSource={evidence}
                  hideExpandedColumn={false}
                  expandedRowKeys={expandedEvidence}
                  onExpand={(_expanded, record) => {
                    if (record) toggleEvidence((record as EvidenceItem).evidence_id)
                  }}
                  expandedRowRender={(item?: EvidenceItem) =>
                    !item ? null : (
                    <div className="evidence-detail">
                      <div className="evidence-quote" style={{ maxHeight: 260, overflowY: 'auto' }}>
                        {item.text}
                      </div>
                      {item.evidence && item.evidence.length > 0 ? (
                        <div style={{ marginTop: 8 }}>
                          <div className="tiny strong muted">原文依据</div>
                          {item.evidence.map((e, i) => (
                            <div key={i} className="evidence-quote" style={{ marginTop: 4 }}>
                              <div className="tiny muted">
                                {e.doc_name}
                                {e.version_no ? ` v${e.version_no}` : ''}
                                {e.locator ? ` · ${e.locator}` : ''}
                              </div>
                              {e.quote}
                            </div>
                          ))}
                        </div>
                      ) : null}
                    </div>
                    )
                  }
                />
              )}
            </div>
          </div>

          {showContext && result.context_preview ? (
            <div className="card">
              <div className="card-head">
                <h3>拼装后的上下文</h3>
                <span className="tiny muted">{result.context_preview.length} 字符</span>
              </div>
              <div className="card-body">
                <pre className="context-preview">{result.context_preview}</pre>
              </div>
            </div>
          ) : null}
        </div>
      )}
    </>
  )
}

function StatsGrid({
  stats,
  avgCoverage,
  count,
}: {
  stats: RouteStats
  avgCoverage: number
  count: number
}) {
  return (
    <div className="kb-stats" style={{ gridTemplateColumns: 'repeat(6, minmax(0, 1fr))' }}>
      <div className="stat-cell">
        <span className="stat-value">{stats.candidate_total}</span>
        <span className="stat-label">候选数</span>
      </div>
      <div className="stat-cell">
        <span className="stat-value">{stats.final_total}</span>
        <span className="stat-label">入选数</span>
      </div>
      <div className="stat-cell">
        <span className="stat-value">{count}</span>
        <span className="stat-label">返回证据</span>
      </div>
      <div className="stat-cell">
        <span className="stat-value">{avgCoverage.toFixed(2)}</span>
        <span className="stat-label">平均覆盖率</span>
      </div>
      <div className="stat-cell">
        <span className="stat-value">{stats.rrf_k}</span>
        <span className="stat-label">RRF k</span>
      </div>
      <div className="stat-cell">
        <span className="stat-value">{stats.per_kb_limit ?? '—'}</span>
        <span className="stat-label">每库候选上限</span>
      </div>
    </div>
  )
}

