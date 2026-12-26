import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { chatApi, getToken } from '../api'
import { useAuth } from '../auth'
import type { MetaInfo, Task } from '../types'
import {
  errorText,
  formatNumber,
  isRunningStatus,
  parseApiTime,
} from '../utils'
import { offlineCapabilityDetail } from '../offline'
import KbTile from '../components/KbTile'
import KbCreateModal from '../components/KbCreateModal'
import {
  Button,
  Select,
  SkeletonLines,
  Spinner,
} from '../components/ui'
import {
  IconAlert,
  IconArrowRight,
  IconArrowUp,
  IconBook,
  IconCheck,
  IconChevronRight,
  IconClock,
  IconMessage,
  IconSearch,
} from '../components/icons'
import { setPendingAsk } from './home/pendingAsk'
import { useHomeData } from './home/useHomeData'

/** 近期时间：今天 / 昨天只给时分，更早给月-日，跨年补年份。 */
function recentTimeLabel(value: string | null | undefined): string {
  const date = parseApiTime(value)
  if (!date) return ''
  const now = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  const hm = `${pad(date.getHours())}:${pad(date.getMinutes())}`
  if (date.toDateString() === now.toDateString()) return `今天 ${hm}`
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  if (date.toDateString() === yesterday.toDateString()) return `昨天 ${hm}`
  const md = `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${hm}`
  return date.getFullYear() === now.getFullYear() ? md : `${date.getFullYear()}-${md}`
}

function taskRowMeta(task: Task): string {
  const result = task.result ?? {}
  const chunks = typeof result.chunks === 'number' ? result.chunks : null
  const chars = typeof result.chars === 'number' ? result.chars : null
  const statusNote =
    task.status === 'success'
      ? ''
      : task.status === 'stopped'
        ? '已停止'
        : task.status_label || ''
  return [
    task.kind_label || '文档入库',
    chunks !== null ? `${formatNumber(chunks)} 分块` : '',
    chars !== null ? `${formatNumber(chars)} 字符` : '',
    statusNote,
  ]
    .filter(Boolean)
    .join(' · ')
}

/** 最近任务的状态图标：成功打勾、失败告警、进行中转圈，其余是时钟。 */
function TaskStatusIcon({ task }: { task: Task }) {
  if (task.status === 'success') {
    return (
      <span className="c-ricon ok" aria-hidden="true">
        <IconCheck size={13} />
      </span>
    )
  }
  if (task.status === 'failed' || task.status === 'partial') {
    return (
      <span className="c-ricon err" aria-hidden="true">
        <IconAlert size={13} />
      </span>
    )
  }
  if (isRunningStatus(task.status)) {
    return (
      <span className="c-ricon run" aria-hidden="true">
        <Spinner size={12} />
      </span>
    )
  }
  return (
    <span className="c-ricon" aria-hidden="true">
      <IconClock size={14} />
    </span>
  )
}

function OfflineFootNote({
  meta,
  detail,
  isAdmin,
}: {
  meta: MetaInfo | null
  detail: string
  isAdmin: boolean
}) {
  if (!meta?.offline_models) return null
  return (
    <span className="c-ask-offline">
      <IconAlert size={12} />
      <span className="c-ask-offline-text">离线模式：回答将由原文片段抽取整理{detail}</span>
      {isAdmin ? (
        <span className="c-ask-offline-action">
          <span className="c-foot-sep" aria-hidden="true">·</span>
          <Link to="/admin/models">去配置模型</Link>
        </span>
      ) : null}
    </span>
  )
}

export default function HomePage() {
  const navigate = useNavigate()
  const { user, isAdmin } = useAuth()
  const {
    kbs,
    kbsLoading,
    kbsError,
    reloadKbs,
    conversations,
    convLoading,
    convError,
    reloadConversations,
    tasks,
    tasksLoading,
    tasksError,
    reloadTasks,
    meta,
    models,
    modelDefaultId,
    modelsLoading,
    modelsError,
    reloadModels,
    suggestions,
    reloadSuggestions,
  } = useHomeData()

  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  // 检索范围默认全选；用「排除集」记录取消项，新建的知识库自动进入默认范围。
  const [excluded, setExcluded] = useState<Set<number>>(() => new Set())
  const [question, setQuestion] = useState('')
  const [selectedModelId, setSelectedModelId] = useState<number | null>(null)
  const [asking, setAsking] = useState(false)
  const [askError, setAskError] = useState('')
  const [createOpen, setCreateOpen] = useState(false)
  const askingRef = useRef(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  const selectedKbIds = useMemo(
    () => kbs.filter((kb) => !excluded.has(kb.id)).map((kb) => kb.id),
    [kbs, excluded],
  )
  const selectedSet = useMemo(() => new Set(selectedKbIds), [selectedKbIds])
  const totalUnits = kbs.reduce((sum, kb) => sum + (kb.stats?.chunk_count ?? 0), 0)
  const readyCount = kbs.filter((kb) => kb.status === 'ready' || kb.status === 'partial').length
  const defaultModel = models.find((m) => m.id === modelDefaultId)
  const offlineDetail = offlineCapabilityDetail(meta)
  const canSend = !asking && !kbsLoading && selectedKbIds.length > 0 && question.trim().length > 0

  // 多行输入随内容长高，最高 140px 后内部滚动
  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`
  }, [question])

  const toggleKb = (id: number) => {
    if (asking) return
    setExcluded((previous) => {
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
    if (askError) setAskError('')
  }

  const pickSuggestion = (text: string) => {
    if (asking) return
    setQuestion(text)
    setAskError('')
    textareaRef.current?.focus()
  }

  const submit = async () => {
    if (askingRef.current) return
    const text = question.trim()
    if (!text) {
      setAskError('请输入问题')
      textareaRef.current?.focus()
      return
    }
    if (kbsLoading) return
    if (selectedKbIds.length === 0) {
      setAskError(kbs.length === 0 ? '还没有可用的知识库，请先创建或联系管理员授权。' : '请至少选择一个知识库')
      return
    }
    askingRef.current = true
    setAsking(true)
    setAskError('')
    try {
      // 新建会话标题沿用问答页的规则：取问题前 28 字
      const title = text.slice(0, 28) + (text.length > 28 ? '…' : '')
      const created = await chatApi.create(title, selectedKbIds)
      // 把问题交给问答页自动发送：交接单绑定当前用户与登录会话，只在这次跳转内有效；
      // 刷新页面时交接单已清空，不会重复提问
      setPendingAsk(
        created.id,
        { text, kbIds: selectedKbIds, modelId: selectedModelId },
        { userId: user?.id ?? null, session: getToken() },
      )
      navigate(`/chat/${created.id}`)
    } catch (err) {
      askingRef.current = false
      if (mounted.current) {
        setAsking(false)
        setAskError(errorText(err))
      }
    }
  }

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // 229 是部分输入法在组合文字时使用的键码
    const composing = event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229
    if (event.key === 'Enter' && !event.shiftKey && !composing) {
      event.preventDefault()
      if (!askingRef.current) void submit()
    }
  }

  const kbSummary = kbsLoading
    ? '读取中…'
    : kbsError
      ? '读取失败'
      : kbs.length > 0
        ? `${kbs.length} 个空间 · ${formatNumber(totalUnits)} 个索引单元`
        : '暂无空间'

  const badgeText = kbsLoading
    ? '正在读取知识库…'
    : kbsError
      ? '知识库列表暂时不可用'
      : kbs.length === 0
        ? '还没有可用的知识库'
        : kbs.every((kb) => kb.status === 'ready')
          ? `${kbs.length} 个知识库已就绪 · ${formatNumber(totalUnits)} 个索引单元`
          : `${readyCount} 个可用 · 共 ${kbs.length} 个知识库 · ${formatNumber(totalUnits)} 个索引单元`

  return (
    <div className="c-home">
      <div className="c-home-glow" aria-hidden="true" />
      <div className="c-home-inner">
        <section className="c-hero" aria-labelledby="home-title">
          <div
            className={`c-badge ${kbsLoading ? 'is-loading' : kbsError ? 'is-muted' : ''}`}
            role="status"
          >
            {kbsLoading ? (
              <Spinner size={12} />
            ) : (
              <IconBook size={13} />
            )}
            {badgeText}
          </div>

          <h1 id="home-title">今天想从知识库里查点什么？</h1>
          <p className="c-hero-lead">回答会附上原文出处与段落位置，每一条都可以点开核对。</p>

          <section
            className={`c-ask ${asking ? 'is-busy' : ''} ${askError ? 'has-error' : ''}`}
            aria-label="向知识库提问"
            aria-busy={asking || undefined}
          >
            {askError ? (
              <div className="c-ask-error" role="alert">
                <IconAlert size={14} />
                <span>{askError}</span>
              </div>
            ) : null}

            <textarea
              ref={textareaRef}
              className="c-ask-input"
              aria-label="提问输入框"
              value={question}
              rows={1}
              placeholder="输入问题，例如：一线城市出差住宿上限是多少？"
              onChange={(e) => {
                setQuestion(e.target.value)
                if (askError) setAskError('')
              }}
              onKeyDown={handleKeyDown}
              disabled={asking}
            />

            <div className="c-ask-bar">
              <div className="c-scopes" role="group" aria-label="检索范围">
                <span className="c-scope-label">检索范围</span>
                {kbsLoading ? (
                  <span className="c-scope-loading">读取知识库…</span>
                ) : kbsError ? (
                  <button type="button" className="c-scope-retry" onClick={() => void reloadKbs()}>
                    重新加载
                  </button>
                ) : kbs.length === 0 ? (
                  <span className="c-scope-empty">暂无知识库</span>
                ) : (
                  kbs.map((kb) => {
                    const on = selectedSet.has(kb.id)
                    return (
                      <button
                        key={kb.id}
                        type="button"
                        className={`c-scope ${on ? 'on' : ''}`}
                        aria-pressed={on}
                        disabled={asking}
                        title={`${on ? '点击取消检索' : '点击加入检索'}：${kb.name}`}
                        onClick={() => toggleKb(kb.id)}
                      >
                        {on ? <IconCheck size={11} /> : null}
                        {kb.name}
                      </button>
                    )
                  })
                )}
              </div>
              <div className="c-ask-bar-right">
                <Select
                  className="c-model-select"
                  value={selectedModelId ?? ''}
                  onChange={(e) => {
                    const value = e.target.value ? Number(e.target.value) : null
                    setSelectedModelId(value)
                  }}
                  disabled={asking || modelsLoading || models.length === 0}
                  aria-label="选择回答使用的模型"
                  title={modelsError ? '模型列表加载失败，将使用默认模型' : '选择回答使用的模型'}
                >
                  <option value="">
                    {modelsLoading
                      ? '模型加载中…'
                      : defaultModel
                        ? `默认模型 · ${defaultModel.label || defaultModel.display}`
                        : '默认模型'}
                  </option>
                  {models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.display}
                    </option>
                  ))}
                </Select>
                <button
                  type="button"
                  className="c-ask-send"
                  aria-label="发送提问"
                  title={canSend ? '发送（Enter）' : undefined}
                  disabled={!canSend}
                  onClick={() => void submit()}
                >
                  {asking ? (
                    <span className="spinner c-send-spin" aria-hidden="true" />
                  ) : (
                    <IconArrowUp size={17} />
                  )}
                </button>
              </div>
            </div>

            <div className="c-ask-foot">
              <span className="c-foot-keys">
                <span>
                  <kbd className="c-kbd">Enter</kbd> 发送
                </span>
                <span className="c-dotsep" aria-hidden="true">·</span>
                <span>
                  <kbd className="c-kbd">Shift</kbd> + <kbd className="c-kbd">Enter</kbd> 换行
                </span>
              </span>
              <OfflineFootNote meta={meta} detail={offlineDetail} isAdmin={isAdmin} />
              {selectedKbIds.length === 0 && !kbsLoading && kbs.length > 0 ? (
                <span className="c-ask-warn">请至少选择一个知识库</span>
              ) : null}
            </div>
          </section>

          {modelsError ? (
            <div className="c-model-note" role="status">
              模型列表加载失败，本次提问将使用服务端默认模型。
              <button type="button" className="btn-link" onClick={() => void reloadModels()}>
                重试
              </button>
            </div>
          ) : null}

          {!kbsLoading && !kbsError && kbs.length > 0 && suggestions.length > 0 ? (
            <div className="c-suggest" aria-label="建议问题">
              <span className="c-suggest-label">试着问</span>
              {suggestions.map((item, index) => (
                <button
                  key={`${item.kb_name}-${item.title}-${item.question}-${index}`}
                  type="button"
                  className="c-suggest-chip"
                  title={item.kb_name ? `来自知识库：${item.kb_name}` : item.title}
                  disabled={asking}
                  onClick={() => pickSuggestion(item.question || '')}
                >
                  <IconSearch size={13} />
                  {item.question}
                </button>
              ))}
            </div>
          ) : null}
        </section>

        <section className="c-section c-sources" aria-labelledby="home-kbs-title" aria-busy={kbsLoading}>
          <div className="c-sec-head">
            <div className="c-sec-title" id="home-kbs-title">
              你的知识库 <span>{kbSummary}</span>
            </div>
            <div className="c-sec-actions">
              {isAdmin ? (
                <Button size="sm" variant="ghost" onClick={() => setCreateOpen(true)}>
                  + 新建知识库
                </Button>
              ) : null}
              <Link className="c-head-link" to="/kbs">
                管理知识库 <IconArrowRight size={13} />
              </Link>
            </div>
          </div>

          {kbsLoading ? (
            <div className="c-kb-grid" aria-label="知识库加载中">
              {[0, 1, 2].map((index) => (
                <div className="kb-card c-skel-tile" key={index} aria-hidden="true">
                  <SkeletonLines rows={3} />
                </div>
              ))}
            </div>
          ) : kbsError ? (
            <div className="c-inline-state error" role="alert">
              <IconAlert size={15} />
              <span>知识库列表加载失败：{errorText(kbsError)}</span>
              <button type="button" className="btn-link" onClick={() => void reloadKbs()}>
                重试
              </button>
            </div>
          ) : kbs.length === 0 ? (
            <div className="c-empty-card">
              <span className="c-empty-icon" aria-hidden="true">
                <IconBook size={20} />
              </span>
              <div className="c-empty-text">
                <strong>还没有可用的知识库</strong>
                <span>
                  {isAdmin
                    ? '创建一个知识库并上传文档后，就能在这里直接提问。'
                    : '请联系管理员为你授权知识库访问权限。'}
                </span>
              </div>
              {isAdmin ? (
                <Button variant="primary" size="sm" onClick={() => setCreateOpen(true)}>
                  新建知识库
                </Button>
              ) : null}
            </div>
          ) : (
            <div className="c-kb-grid">
              {kbs.map((kb) => (
                <KbTile key={kb.id} kb={kb} to={`/kbs/${kb.id}`} />
              ))}
            </div>
          )}
        </section>

        <section className="c-recent" aria-label="最近动态">
          <div className="c-recent-col" aria-labelledby="home-recent-conv">
            <div className="c-rc-head">
              <span id="home-recent-conv">最近对话</span>
              <Link to="/chat">全部会话 <IconArrowRight size={12} /></Link>
            </div>
            {convLoading ? (
              <div className="c-rc-skel" aria-label="最近对话加载中">
                <SkeletonLines rows={2} />
              </div>
            ) : convError ? (
              <div className="c-inline-state error sm" role="alert">
                <IconAlert size={14} />
                <span>加载失败：{errorText(convError)}</span>
                <button type="button" className="btn-link" onClick={() => void reloadConversations()}>
                  重试
                </button>
              </div>
            ) : conversations.length === 0 ? (
              <div className="c-rc-empty">还没有对话，在上方提出第一个问题吧。</div>
            ) : (
              conversations.slice(0, 3).map((conv) => (
                <Link key={conv.id} to={`/chat/${conv.id}`} className="c-recent-row">
                  <span className="c-ricon" aria-hidden="true">
                    <IconMessage size={14} />
                  </span>
                  <span className="c-recent-main">
                    <strong>{conv.title || '未命名会话'}</strong>
                    <span>
                      {recentTimeLabel(conv.updated_at || conv.created_at)} ·{' '}
                      {conv.message_count > 0 ? `${conv.message_count} 条消息` : '暂无消息'}
                      {conv.pinned ? ' · 已置顶' : ''}
                    </span>
                  </span>
                  <IconChevronRight size={14} className="c-arr" />
                </Link>
              ))
            )}
          </div>

          <div className="c-recent-col" aria-labelledby="home-recent-tasks">
            <div className="c-rc-head">
              <span id="home-recent-tasks">最近任务</span>
              <Link to="/tasks">任务中心 <IconArrowRight size={12} /></Link>
            </div>
            {tasksLoading ? (
              <div className="c-rc-skel" aria-label="最近任务加载中">
                <SkeletonLines rows={2} />
              </div>
            ) : tasksError ? (
              <div className="c-inline-state error sm" role="alert">
                <IconAlert size={14} />
                <span>加载失败：{errorText(tasksError)}</span>
                <button type="button" className="btn-link" onClick={() => void reloadTasks()}>
                  重试
                </button>
              </div>
            ) : tasks.length === 0 ? (
              <div className="c-rc-empty">
                还没有入库任务，去<Link to="/kbs">知识库</Link>上传文档试试。
              </div>
            ) : (
              tasks.slice(0, 3).map((task) => (
                <Link key={task.id} to="/tasks" className="c-recent-row">
                  <TaskStatusIcon task={task} />
                  <span className="c-recent-main">
                    <strong>{task.doc_name || task.kb_name || `任务 #${task.id}`}</strong>
                    <span>{taskRowMeta(task)}</span>
                  </span>
                  <span className="c-recent-time">
                    {recentTimeLabel(task.finished_at || task.created_at)}
                  </span>
                </Link>
              ))
            )}
          </div>
        </section>
      </div>

      <KbCreateModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={() => {
          void reloadKbs()
          void reloadSuggestions()
        }}
      />
    </div>
  )
}
