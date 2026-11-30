/**
 * How busy a day is, from booked on-site minutes against the hours people are
 * set to work. Shared by the dashboard calendar and the schedule month view so
 * a colour means the same thing everywhere.
 */
export type LoadLevel = 'off' | 'free' | 'light' | 'steady' | 'busy' | 'over'

export function loadLevel(minutes: number, capacityMinutes: number): LoadLevel {
  if (capacityMinutes <= 0) return minutes > 0 ? 'over' : 'off'
  if (minutes <= 0) return 'free'
  const ratio = minutes / capacityMinutes
  if (ratio > 1.001) return 'over'
  if (ratio >= 0.75) return 'busy'
  if (ratio >= 0.4) return 'steady'
  return 'light'
}

/** Solid swatches for small heatmap squares. */
export const LOAD_SWATCH: Record<LoadLevel, string> = {
  off: 'bg-white text-gray-300 ring-1 ring-inset ring-gray-200/80',
  free: 'bg-gray-100 text-gray-400',
  light: 'bg-accent-500/20 text-accent-700',
  steady: 'bg-accent-500/45 text-primary-500',
  busy: 'bg-accent-600 text-white',
  over: 'bg-amber-500 text-white',
}

/** Soft backgrounds for large calendar cells that hold text. */
export const LOAD_TINT: Record<LoadLevel, string> = {
  off: 'bg-gray-50',
  free: 'bg-white',
  light: 'bg-accent-50/70',
  steady: 'bg-accent-500/[0.12]',
  busy: 'bg-accent-500/[0.2]',
  over: 'bg-amber-50',
}

export const LOAD_LEGEND: LoadLevel[] = ['free', 'light', 'steady', 'busy', 'over']

export function formatMinutes(total: number): string {
  const m = Math.max(0, Math.round(total))
  const h = Math.floor(m / 60)
  const r = m % 60
  if (!h) return `${r}m`
  return r ? `${h}h ${r}m` : `${h}h`
}

const WEEKDAY_KEYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']

/** Daily hours from a /work-hours row (already derived for fixed-time rows). */
export function workMinutesFor(row: Record<string, unknown> | null | undefined, date: Date): number {
  if (!row) return 0
  const n = Number(row[`${WEEKDAY_KEYS[date.getDay()]}_hours`])
  return Number.isFinite(n) && n > 0 ? Math.round(n * 60) : 0
}
