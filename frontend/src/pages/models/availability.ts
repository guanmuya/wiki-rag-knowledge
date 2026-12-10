import type {
  LegacyModelAvailabilityCounts,
  ModelAvailabilityCounts,
  ModelAvailabilitySummary,
  ModelConfig,
  ModelPurpose,
  Provider,
} from '../../types'

export type ModelAvailabilityStatus = 'available' | 'missing' | 'unknown'

export interface PageAvailabilityCounts {
  total: number | null
  byPurpose: Partial<Record<ModelPurpose, number | null>>
}

function readCount(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  const rounded = Math.round(value)
  return rounded >= 0 ? rounded : null
}

function toPageAvailability(value: unknown): PageAvailabilityCounts {
  if (!value || typeof value !== 'object') return { total: null, byPurpose: {} }
  const source = value as Record<string, unknown>
  const byPurposeSource =
    (source.by_purpose as Record<string, unknown> | undefined) ??
    (source.byPurpose as Record<string, unknown> | undefined)
  const byPurpose: Partial<Record<ModelPurpose, number | null>> = {}
  for (const purpose of ['llm', 'embedding', 'vision'] as const) {
    const count =
      readCount(source[`${purpose}_available`]) ??
      readCount(byPurposeSource?.[purpose])
    if (count !== null) byPurpose[purpose] = count
  }
  return {
    total:
      readCount(source.available) ??
      readCount(source.available_model_count) ??
      readCount(source.total),
    byPurpose,
  }
}

export function providerAvailabilityCount(provider: Provider): number | null {
  return readCount(provider.available_model_count) ?? readCount(provider.availability_count)
}

export function providerCatalogStatus(provider: Provider): string {
  return provider.catalog_status ?? 'unknown'
}

export function providerCatalogCheckedAt(provider: Provider): string | null {
  return provider.catalog_checked_at ?? provider.last_probe_at ?? null
}

export function modelAvailabilityStatus(model: ModelConfig): ModelAvailabilityStatus {
  const status = model.availability_status
  if (status === 'available' || status === 'missing') return status
  return 'unknown'
}

export function availableCountFor(
  purpose: ModelPurpose,
  summary?: string | ModelAvailabilitySummary | null,
  counts?: ModelAvailabilityCounts | LegacyModelAvailabilityCounts | null,
): number | null {
  return (
    toPageAvailability(counts).byPurpose[purpose] ??
    toPageAvailability(summary).byPurpose[purpose] ??
    null
  )
}

export function availableTotalFor(
  providers: Provider[],
  summary?: string | ModelAvailabilitySummary | null,
  counts?: ModelAvailabilityCounts | LegacyModelAvailabilityCounts | null,
): number | null {
  return (
    toPageAvailability(counts).total ??
    toPageAvailability(summary).total ??
    sumEnabledProviderAvailability(providers)
  )
}

function sumEnabledProviderAvailability(providers: Provider[]): number | null {
  const enabled = providers.filter((provider) => provider.enabled)
  if (enabled.length === 0) return null
  const counts = enabled.map(providerAvailabilityCount)
  if (counts.some((count) => count === null)) return null
  return counts.reduce<number>((sum, count) => sum + (count ?? 0), 0)
}

export function parseModelsAvailability(value: unknown): PageAvailabilityCounts {
  if (!value || typeof value !== 'object') return { total: null, byPurpose: {} }
  const raw = value as Record<string, unknown>
  const counts = toPageAvailability(raw.counts)
  const summary = toPageAvailability(raw.summary)
  const fallbackTotal = readCount(raw.available_model_count)
  return {
    total: counts.total ?? fallbackTotal ?? summary.total,
    byPurpose: { ...summary.byPurpose, ...counts.byPurpose },
  }
}
