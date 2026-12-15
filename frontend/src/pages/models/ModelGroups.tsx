import { Switch, Table } from '@douyinfe/semi-ui'
import type {
  ModelConfig,
  ModelPurpose,
  ModelTestResult,
} from '../../types'
import { formatMs, formatTime } from '../../utils'
import {
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconClose,
  IconPlus,
} from '../../components/icons'
import { Badge, Button, EmptyState } from '../../components/ui'
import { PURPOSE_ICON, PURPOSE_LABEL, PURPOSE_ORDER } from './constants'
import {
  availableCountFor,
  modelAvailabilityStatus,
  type PageAvailabilityCounts,
} from './availability'

const AVAILABILITY_LABEL: Record<ReturnType<typeof modelAvailabilityStatus>, string> = {
  available: '可用',
  missing: '疑似下线',
  unknown: '未知',
}

const AVAILABILITY_TONE: Record<
  ReturnType<typeof modelAvailabilityStatus>,
  'success' | 'warn' | 'muted'
> = {
  available: 'success',
  missing: 'warn',
  unknown: 'muted',
}

export function ModelGroups({
  models,
  currentAvailableTotal,
  availability,
  collapsedGroups,
  onToggleGroup,
  onCreate,
  onEdit,
  onDelete,
  onSetDefault,
  onToggle,
  onTest,
  testing,
  testResults,
}: {
  models: ModelConfig[]
  currentAvailableTotal: number | null
  availability: PageAvailabilityCounts
  collapsedGroups: Record<ModelPurpose, boolean>
  onToggleGroup: (purpose: ModelPurpose) => void
  onCreate: (purpose: ModelPurpose) => void
  onEdit: (model: ModelConfig) => void
  onDelete: (model: ModelConfig) => void
  onSetDefault: (model: ModelConfig) => void
  onToggle: (model: ModelConfig) => void
  onTest: (model: ModelConfig) => void
  testing: number | null
  testResults: Record<number, ModelTestResult>
}) {
  const columns = [
    {
      title: '模型',
      dataIndex: 'model',
      render: (_: unknown, m: ModelConfig) => (
        <div>
          <div className="strong">{m.label || m.model}</div>
          <div className="mono tiny muted">{m.model}</div>
        </div>
      ),
    },
    {
      title: '供应商',
      dataIndex: 'provider_name',
      render: (_: unknown, m: ModelConfig) => <span className="small">{m.provider_name}</span>,
    },
    {
      title: '可用状态',
      dataIndex: 'availability',
      render: (_: unknown, m: ModelConfig) => {
        const status = modelAvailabilityStatus(m)
        return (
          <div className="small">
            <Badge tone={AVAILABILITY_TONE[status]}>{AVAILABILITY_LABEL[status]}</Badge>
            {status !== 'unknown' && m.availability_checked_at ? (
              <div className="tiny muted">最近确认 {formatTime(m.availability_checked_at)}</div>
            ) : null}
          </div>
        )
      },
    },
    {
      title: '维度',
      dataIndex: 'embed_dim',
      render: (_: unknown, m: ModelConfig) => <span className="small">{m.embed_dim || '—'}</span>,
    },
    {
      title: '默认',
      dataIndex: 'is_default',
      render: (_: unknown, m: ModelConfig) =>
        m.is_default ? (
          <Badge tone="info">默认</Badge>
        ) : (
          <Button size="sm" variant="ghost" onClick={() => onSetDefault(m)}>
            设为默认
          </Button>
        ),
    },
    {
      title: '启用',
      dataIndex: 'enabled',
      render: (_: unknown, m: ModelConfig) => (
        <Switch
          size="small"
          checked={m.enabled}
          aria-label={`启用 ${m.label || m.model}`}
          onChange={() => onToggle(m)}
        />
      ),
    },
    {
      title: '最近测试',
      dataIndex: 'last_test_at',
      render: (_: unknown, m: ModelConfig) => {
        const res = testResults[m.id]
        return (
          <div className="row" style={{ gap: 8 }}>
            <Button
              size="sm"
              variant="ghost"
              loading={testing === m.id}
              onClick={() => onTest(m)}
            >
              连接测试
            </Button>
            {res ? (
              <span className={`test-result ${res.ok ? 'test-ok' : 'test-fail'}`}>
                {res.ok ? <IconCheck size={12} /> : <IconClose size={12} />} {res.message}
                {res.ok ? ` · ${formatMs(res.latency_ms)}` : ''}
              </span>
            ) : m.last_test_at ? (
              <span
                className={`test-result ${m.last_test_ok ? 'test-ok' : 'test-fail'}`}
                title={m.last_test_message}
              >
                {m.last_test_ok ? <IconCheck size={12} /> : <IconClose size={12} />}{' '}
                {formatTime(m.last_test_at)}
              </span>
            ) : (
              <span className="tiny muted">未测试</span>
            )}
          </div>
        )
      },
    },
    {
      title: '',
      dataIndex: 'actions',
      render: (_: unknown, m: ModelConfig) => (
        <div className="table-actions">
          <Button size="sm" variant="ghost" onClick={() => onEdit(m)}>
            编辑
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="wrk-link-danger"
            onClick={() => onDelete(m)}
          >
            删除
          </Button>
        </div>
      ),
    },
  ]

  return (
    <div className="card">
      <div className="card-head">
        <h3>模型</h3>
        <span className="tiny muted">
          {currentAvailableTotal === null ? '当前可用未知' : `当前可用 ${currentAvailableTotal} 个`}
          {' · '}
          本地配置 {models.length} 个
        </span>
      </div>
      <div className="card-body">
        {models.length === 0 ? (
          <EmptyState
            title="还没有配置模型"
            hint="按用途添加：对话、向量或视觉。"
          />
        ) : (
          PURPOSE_ORDER.map((purpose) => {
            const group = models.filter((m) => m.purpose === purpose)
            const PurposeIcon = PURPOSE_ICON[purpose]
            const collapsed = collapsedGroups[purpose]
            const currentAvailableCount = availableCountFor(purpose, undefined, availability)
            return (
              <div className={`model-group${collapsed ? ' is-collapsed' : ''}`} key={purpose}>
                <div className="model-group-title">
                  <button
                    type="button"
                    className="model-group-toggle"
                    onClick={() => onToggleGroup(purpose)}
                    aria-expanded={!collapsed}
                    title={collapsed ? '展开该用途的模型' : '折叠该用途的模型'}
                  >
                    <span className="model-group-chevron">
                      {collapsed ? <IconChevronRight size={16} /> : <IconChevronDown size={16} />}
                    </span>
                    <span className="model-group-icon">
                      <PurposeIcon size={16} />
                    </span>
                    <span className="model-group-name">{PURPOSE_LABEL[purpose]}</span>
                    <span className="model-group-count" title="当前可用数来自最近一次自动同步；本地配置数不会被删除">
                      {currentAvailableCount === null
                        ? '当前可用未知'
                        : `当前可用 ${currentAvailableCount} 个`}
                      {' · '}
                      本地配置 {group.length} 个
                    </span>
                  </button>
                  <button
                    type="button"
                    className="model-group-add"
                    onClick={() => onCreate(purpose)}
                  >
                    <IconPlus size={14} />
                    添加模型
                  </button>
                </div>
                <div hidden={collapsed}>
                  <Table
                    rowKey="id"
                    size="small"
                    pagination={false}
                    columns={columns as never}
                    dataSource={group}
                  />
                </div>
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}
