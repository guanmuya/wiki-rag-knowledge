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
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>名称</th>
                  <th>协议</th>
                  <th>Base URL</th>
                  <th>API Key</th>
                  <th>状态</th>
                  <th>当前可用</th>
                  <th>创建时间</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {providers.map((p) => (
                  <tr key={p.id}>
                    <td className="strong">{p.name}</td>
                    <td>
                      <span title={PROTOCOL_HINT[protocolOf(p)]}>
                        <Badge tone={protocolOf(p) === 'openai' ? 'muted' : 'info'}>
                          {PROTOCOL_SHORT[protocolOf(p)]}
                        </Badge>
                      </span>
                    </td>
                    <td className="mono small">{p.base_url}</td>
                    <td>
                      {p.has_key ? (
                        <span className="mono small">{p.api_key_masked || '****'}</span>
                      ) : (
                        <span className="small muted">未配置</span>
                      )}
                    </td>
                    <td>
                      <Badge tone={p.enabled ? 'success' : 'muted'}>
                        {p.enabled ? '启用' : '停用'}
                      </Badge>
                    </td>
                    <td className="small">
                      {providerAvailabilityCount(p) === null ? (
                        <span className="tiny muted">未知</span>
                      ) : (
                        <span>{providerAvailabilityCount(p)} 个</span>
                      )}
                      <div className="tiny muted" title={p.catalog_error || undefined}>
                        {CATALOG_LABEL[providerCatalogStatus(p)] ?? providerCatalogStatus(p)}
                        {providerCatalogCheckedAt(p)
                          ? ` · ${formatTime(providerCatalogCheckedAt(p))}`
                          : ''}
                      </div>
                    </td>
                    <td className="small muted nowrap">{formatTime(p.created_at)}</td>
                    <td className="actions">
                      <div className="table-actions">
                        <button
                          type="button"
                          className="btn-link"
                          onClick={() => onDiscover(p)}
                        >
                          探测模型
                        </button>
                        <button
                          type="button"
                          className="btn-link"
                          onClick={() => onEdit(p)}
                        >
                          编辑
                        </button>
                        <button
                          type="button"
                          className="btn-link danger"
                          onClick={() => onDelete(p)}
                        >
                          删除
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
