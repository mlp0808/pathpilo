export type CatalogItem = {
  id: number
  title: string
  price: number | string
  duration_minutes: number
  default_quantity?: number | string
  group_id: number
  bookkeeping_account?: string | null
  created_at: string
  job_count?: number
  upcoming_count?: number
  subscription_count?: number
  last_used_date?: string | null
  revenue_12m?: number
}

export type CatalogGroup = {
  id: number
  key: string
  name: string
  is_system: boolean
  meta_fields: string[]
  item_count: number
  items?: CatalogItem[]
}

export type ItemIssue = 'noPrice' | 'noDuration' | 'unused'

export function groupFields(group: Pick<CatalogGroup, 'meta_fields'>): string[] {
  return Array.isArray(group.meta_fields) && group.meta_fields.length ? group.meta_fields : ['price', 'duration']
}

export function formatMinutes(minutes: number): string {
  const m = Math.max(0, Math.round(Number(minutes) || 0))
  if (m < 60) return `${m} min`
  const h = Math.floor(m / 60)
  const rest = m % 60
  return rest ? `${h} h ${rest} min` : `${h} h`
}

const UNUSED_AFTER_DAYS = 30

export function itemIssues(item: CatalogItem, fields: string[]): ItemIssue[] {
  const issues: ItemIssue[] = []
  if (!(Number(item.price) > 0)) issues.push('noPrice')
  if (fields.includes('duration') && !(Number(item.duration_minutes) > 0)) issues.push('noDuration')
  const used = (item.job_count || 0) + (item.subscription_count || 0) > 0
  const ageDays = (Date.now() - new Date(item.created_at).getTime()) / 86400000
  if (!used && ageDays > UNUSED_AFTER_DAYS) issues.push('unused')
  return issues
}
