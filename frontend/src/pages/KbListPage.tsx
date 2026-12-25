import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth, useToast } from '../auth'
import { kbApi } from '../api'
import type { KnowledgeBase } from '../types'
import {
  errorText,
  formatNumber,
  formatTime,
  kbStatusLabel,
  modeLabel,
  taskStatusClass,
} from '../utils'
import { RadioGroup, Table } from '@douyinfe/semi-ui'
import {
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  SkeletonLines,
} from '../components/ui'
import { IconChevronRight } from '../components/icons'
import KbTile from '../components/KbTile'
import KbCreateModal from '../components/KbCreateModal'

/** 卡片视图图标：2×2 网格，和「卡片」的语义一致。 */
function CardViewIcon() {
  return (
    <svg
      viewBox="0 0 16 16"
      width="14"
      height="14"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      aria-hidden="true"
    >
      <rect x="2.25" y="2.25" width="4.75" height="4.75" rx="1.25" />
      <rect x="9" y="2.25" width="4.75" height="4.75" rx="1.25" />
      <rect x="2.25" y="9" width="4.75" height="4.75" rx="1.25" />
      <rect x="9" y="9" width="4.75" height="4.75" rx="1.25" />
    </svg>
  )
}

/** 表格视图图标：带表头和首列分隔线的表格。 */
function TableViewIcon() {
  return (
    <svg
      viewBox="0 0 16 16"
      width="14"
      height="14"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      aria-hidden="true"
    >
      <rect x="2.25" y="2.75" width="11.5" height="10.5" rx="1.5" />
      <path d="M2.25 6.25h11.5M6.5 6.25v7" />
    </svg>
  )
}

export default function KbListPage() {
  const { isAdmin, refreshMe } = useAuth()
  const { push } = useToast()
  const navigate = useNavigate()
  const [kbs, setKbs] = useState<KnowledgeBase[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<unknown>(null)
  const [createOpen, setCreateOpen] = useState(false)
  const [view, setView] = useState<'card' | 'table'>('card')
  const [deleteTarget, setDeleteTarget] = useState<KnowledgeBase | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await kbApi.list()
      if (mounted.current) setKbs(data.items ?? [])
    } catch (err) {
      if (mounted.current) setError(err)
    } finally {
      if (mounted.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const submitDelete = async () => {
    if (!deleteTarget) return
    setDeleteBusy(true)
    try {
      await kbApi.remove(deleteTarget.id)
      push(`知识库「${deleteTarget.name}」已删除`, 'success')
      setDeleteTarget(null)
      await load()
      await refreshMe()
    } catch (err) {
      push(errorText(err), 'error')
    } finally {
      setDeleteBusy(false)
    }
  }

  const columns = [
    {
      title: '名称',
      dataIndex: 'name',
      render: (_: unknown, kb: KnowledgeBase) => (
        <div>
          <div className="strong">{kb.name}</div>
          <div className="tiny muted truncate" style={{ maxWidth: 320 }}>
            {kb.description || '暂无描述'}
          </div>
        </div>
      ),
    },
    {
      title: '模式',
      dataIndex: 'mode',
      render: (_: unknown, kb: KnowledgeBase) => (
        <Badge tone={kb.mode === 'wiki' ? 'info' : 'muted'}>
          {modeLabel(kb.mode, kb.mode_label)}
        </Badge>
      ),
    },
    {
      title: '状态',
      dataIndex: 'status',
      render: (_: unknown, kb: KnowledgeBase) => (
        <Badge tone={taskStatusClass(kb.status)}>
          {kbStatusLabel(kb.status, kb.status_label)}
        </Badge>
      ),
    },
    {
      title: '文档',
      dataIndex: 'doc_count',
      render: (_: unknown, kb: KnowledgeBase) => formatNumber(kb.stats?.doc_count),
    },
    {
      title: '分块',
      dataIndex: 'chunk_count',
      render: (_: unknown, kb: KnowledgeBase) => formatNumber(kb.stats?.chunk_count),
    },
    {
      title: 'Wiki 页',
      dataIndex: 'wiki_page_count',
      render: (_: unknown, kb: KnowledgeBase) => formatNumber(kb.stats?.wiki_page_count),
    },
    {
      title: '我的权限',
      dataIndex: 'my_level',
      render: (_: unknown, kb: KnowledgeBase) => (
        <Badge tone={kb.my_level === 'manage' ? 'success' : 'muted'}>
          {kb.my_level === 'manage' ? '可管理' : '可读'}
        </Badge>
      ),
    },
    {
      title: '创建时间',
      dataIndex: 'created_at',
      render: (_: unknown, kb: KnowledgeBase) => (
        <span className="small muted nowrap">{formatTime(kb.created_at)}</span>
      ),
    },
    {
      title: '',
      dataIndex: 'actions',
      render: (_: unknown, kb: KnowledgeBase) => (
        <div className="table-actions">
          <Button size="sm" variant="ghost" onClick={() => navigate(`/kbs/${kb.id}`)}>
            进入
          </Button>
          {isAdmin ? (
            <Button
              size="sm"
              variant="ghost"
              className="wrk-link-danger"
              onClick={() => setDeleteTarget(kb)}
            >
              删除
            </Button>
          ) : null}
        </div>
      ),
    },
  ]

  return (
    <>
      <div className="page-head">
        <div>
          <h1>知识库</h1>
          <p className="sub">
            {loading
              ? '正在读取知识库…'
              : error
                ? '管理文档、Wiki 页面与访问权限'
                : `共 ${kbs.length} 个知识库 · 管理文档、Wiki 页面与访问权限`}
          </p>
        </div>
        <div className="spacer" />
        <div className="page-head-actions">
          <RadioGroup
            type="button"
            buttonSize="small"
            value={view}
            aria-label="知识库视图切换"
            options={[
              {
                value: 'card',
                label: (
                  <span className="wrk-view-option">
                    <CardViewIcon />
                    卡片
                  </span>
                ),
              },
              {
                value: 'table',
                label: (
                  <span className="wrk-view-option">
                    <TableViewIcon />
                    表格
                  </span>
                ),
              },
            ]}
            onChange={(event) => setView(event.target.value as 'card' | 'table')}
          />
          {isAdmin ? (
            <Button variant="primary" onClick={() => setCreateOpen(true)}>
              + 新建知识库
            </Button>
          ) : null}
        </div>
      </div>

      {loading ? (
        <div className="card card-pad">
          <SkeletonLines rows={5} />
        </div>
      ) : error ? (
        <div className="card">
          <ErrorState error={error} onRetry={() => void load()} />
        </div>
      ) : kbs.length === 0 ? (
        <div className="card">
          <EmptyState
            title="还没有可见的知识库"
            hint={
              isAdmin
                ? '点击右上角「新建知识库」开始，创建后即可上传文档。'
                : '请联系管理员为你授权知识库访问权限。'
            }
            action={
              isAdmin ? (
                <Button variant="primary" size="sm" onClick={() => setCreateOpen(true)}>
                  新建知识库
                </Button>
              ) : undefined
            }
          />
        </div>
      ) : view === 'card' ? (
        <div className="kb-grid">
          {kbs.map((kb) => (
            <KbTile
              key={kb.id}
              kb={kb}
              to={`/kbs/${kb.id}`}
              actions={
                <>
                  {/* 仅作视觉提示：整卡已由上方链接覆盖，读屏与键盘不再重复报一次入口 */}
                  <span className="tiny" aria-hidden="true">
                    进入详情 <IconChevronRight size={12} />
                  </span>
                  {isAdmin ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="wrk-link-danger"
                      onClick={() => setDeleteTarget(kb)}
                    >
                      删除
                    </Button>
                  ) : null}
                </>
              }
            />
          ))}
        </div>
      ) : (
        <div className="card">
          <Table
            rowKey="id"
            size="small"
            pagination={false}
            columns={columns as never}
            dataSource={kbs}
          />
        </div>
      )}

      <KbCreateModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={() => load()}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="删除知识库"
        message={
          <>
            <div>
              确认删除知识库「<strong>{deleteTarget?.name}</strong>」？
            </div>
            <div style={{ marginTop: 8 }}>
              将同时删除该库的{' '}
              <strong>{formatNumber(deleteTarget?.stats?.doc_count)} 个文档</strong>、
              <strong>{formatNumber(deleteTarget?.stats?.chunk_count)} 个分块索引</strong>
              {deleteTarget?.stats?.wiki_page_count
                ? `、${formatNumber(deleteTarget.stats.wiki_page_count)} 个 Wiki 页面`
                : ''}
              ，以及磁盘上的原始文件。
            </div>
            <div style={{ marginTop: 8, color: 'var(--c-danger)' }}>
              此操作不可恢复，相关授权与检索能力一并失效。
            </div>
          </>
        }
        confirmText="确认删除"
        danger
        busy={deleteBusy}
        onConfirm={() => void submitDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </>
  )
}
