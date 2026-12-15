import { Table } from '@douyinfe/semi-ui'
import type { Provider } from '../../types'
import { formatTime } from '../../utils'
import { Badge, Button, EmptyState } from '../../components/ui'
import { PROTOCOL_HINT, PROTOCOL_SHORT, protocolOf } from './constants'
import {
  providerAvailabilityCount,
  providerCatalogCheckedAt,
  providerCatalogStatus,
} from './availability'

const CATALOG_LABEL: Record<string, string> = {
  available: '同步成功',
  unavailable: '同步失败',
  unknown: '未同步',
}

export function ProviderTable({
  providers,
  onCreate,
  onDiscover,
  onEdit,
  onDelete,
}: {
  providers: Provider[]
  onCreate: () => void
  onDiscover: (provider: Provider) => void
  onEdit: (provider: Provider) => void
  onDelete: (provider: Provider) => void
}) {
  const columns = [
    {
      title: '名称',
      dataIndex: 'name',
      render: (_: unknown, p: Provider) => <span className="strong">{p.name}</span>,
    },
    {
      title: '协议',
      dataIndex: 'protocol',
      render: (_: unknown, p: Provider) => (
        <span title={PROTOCOL_HINT[protocolOf(p)]}>
          <Badge tone={protocolOf(p) === 'openai' ? 'muted' : 'info'}>
            {PROTOCOL_SHORT[protocolOf(p)]}
          </Badge>
        </span>
      ),
    },
    {
      title: 'Base URL',
      dataIndex: 'base_url',
      render: (_: unknown, p: Provider) => <span className="mono small">{p.base_url}</span>,
    },
    {
      title: 'API Key',
      dataIndex: 'has_key',
      render: (_: unknown, p: Provider) =>
        p.has_key ? (
          <span className="mono small">{p.api_key_masked || '****'}</span>
        ) : (
          <span className="small muted">未配置</span>
        ),
    },
    {
      title: '状态',
      dataIndex: 'enabled',
      render: (_: unknown, p: Provider) => (
        <Badge tone={p.enabled ? 'success' : 'muted'}>{p.enabled ? '启用' : '停用'}</Badge>
      ),
    },
    {
      title: '当前可用',
      dataIndex: 'available_model_count',
      render: (_: unknown, p: Provider) => (
        <div className="small">
          {providerAvailabilityCount(p) === null ? (
            <span className="tiny muted">未知</span>
          ) : (
            <span>{providerAvailabilityCount(p)} 个</span>
          )}
          <div className="tiny muted" title={p.catalog_error || undefined}>
            {CATALOG_LABEL[providerCatalogStatus(p)] ?? providerCatalogStatus(p)}
            {providerCatalogCheckedAt(p) ? ` · ${formatTime(providerCatalogCheckedAt(p))}` : ''}
          </div>
        </div>
      ),
    },
    {
      title: '创建时间',
      dataIndex: 'created_at',
      render: (_: unknown, p: Provider) => (
        <span className="small muted nowrap">{formatTime(p.created_at)}</span>
      ),
    },
    {
      title: '',
      dataIndex: 'actions',
      render: (_: unknown, p: Provider) => (
        <div className="table-actions">
          <Button size="sm" variant="ghost" onClick={() => onDiscover(p)}>
            探测模型
          </Button>
          <Button size="sm" variant="ghost" onClick={() => onEdit(p)}>
            编辑
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="wrk-link-danger"
            onClick={() => onDelete(p)}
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
        <h3>供应商</h3>
        <span className="tiny muted">共 {providers.length} 个 · 下方可查看当前可用数</span>
      </div>
      <div className="card-body card-body-flush">
        {providers.length === 0 ? (
          <EmptyState
            title="还没有配置供应商"
            hint="先加供应商，再加模型。"
            action={
              <Button size="sm" variant="primary" onClick={onCreate}>
                添加供应商
              </Button>
            }
          />
        ) : (
          <Table
            rowKey="id"
            size="small"
            pagination={false}
            columns={columns as never}
            dataSource={providers}
          />
        )}
      </div>
    </div>
  )
}
