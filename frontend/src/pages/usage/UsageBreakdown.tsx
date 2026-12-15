import { Table } from '@douyinfe/semi-ui'
import type { UsageSummary, UsageTotals } from '../../api'
import { formatNumber } from '../../utils'
import { formatAmount } from './format'

type BreakdownRow = UsageTotals & { label: string }

/** 来源汇总与「个人 Agent 按核心」两张表；两者共用同一组列。 */
function buildColumns(first: string, currency: string) {
  const numeric = (title: string, value: (bucket: UsageTotals) => string) => ({
    title,
    align: 'right' as const,
    render: (_: unknown, bucket: UsageTotals) => value(bucket),
  })
  return [
    {
      title: first,
      dataIndex: 'label',
      render: (_: unknown, bucket: BreakdownRow) => <span className="strong">{bucket.label}</span>,
    },
    numeric('调用与操作', (bucket) => formatNumber(bucket.calls)),
    numeric('输入 Token', (bucket) => formatNumber(bucket.prompt_tokens)),
    numeric('输出 Token', (bucket) => formatNumber(bucket.completion_tokens)),
    numeric('向量 Token', (bucket) => formatNumber(bucket.embed_tokens)),
    numeric('Token 合计', (bucket) => formatNumber(bucket.total_tokens)),
    numeric('估算费用', (bucket) => formatAmount(bucket.cost.amount, currency)),
    numeric('未计价次数', (bucket) => formatNumber(bucket.cost.unpriced_records)),
  ]
}

export default function UsageBreakdown({ data }: { data: UsageSummary }) {
  const currency = data.currency

  return (
    <section className="card usage-breakdown" aria-labelledby="usage-sources-title">
      <div className="card-head">
        <h3 id="usage-sources-title">用量来源</h3>
        <span className="tiny muted">按知识库处理、问答与个人 Agent 分别汇总，跨多个知识库的问答只算一次</span>
      </div>
      <div className="table-wrap table-wrap--scroll">
        <Table
          className="usage-numeric-table"
          rowKey="label"
          size="small"
          pagination={false}
          columns={buildColumns('来源', currency) as never}
          dataSource={data.by_source}
        />
      </div>

      {data.by_core.length > 0 ? (
        <>
          <div className="card-head">
            <h3 id="usage-cores-title">个人 Agent 按核心</h3>
          </div>
          <div className="table-wrap table-wrap--scroll">
            <Table
              className="usage-numeric-table"
              rowKey="label"
              size="small"
              pagination={false}
              columns={buildColumns('核心', currency) as never}
              dataSource={data.by_core}
            />
          </div>
        </>
      ) : null}
    </section>
  )
}
