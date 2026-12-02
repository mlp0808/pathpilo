'use client'

/**
 * Recurring → Rounds
 * One library for all round packages, grouped by how they run: repeating,
 * placed on days, and drafts. Each box shows the round's shape so people
 * recognise it before they read the name.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import {
  ArrowPathIcon,
  CalendarDaysIcon,
  ChevronRightIcon,
  ListBulletIcon,
  MagnifyingGlassIcon,
  PencilSquareIcon,
  PlusIcon,
  Squares2X2Icon,
  TrashIcon,
  XMarkIcon,
} from '@heroicons/react/24/outline'
import { apiUrl } from '@/app/utils/api'
import { useAppI18n } from '@/app/components/I18nProvider'
import type { MessageKey } from '@/app/i18n'
import RouteSilhouette, { type LatLng } from '@/app/components/rounds/RouteSilhouette'
import { formatMinutes } from '@/app/components/items/catalog'

interface RoundRow {
  id: number
  name: string | null
  status: string
  assigned_user_id: number | null
  scheduled_date: string | null
  schedule_kind: 'manual' | 'recurring' | null
  day_of_week: number | null
  interval_value: number | null
  round_template_id: number | null
  is_recurring: boolean
  template_name: string | null
  template_day_of_week: number | null
  template_interval_value: number | null
  assigned_first_name: string | null
  assigned_last_name: string | null
  stop_count: number
  placement_count: number
  total_minutes: number | null
  total_km: number | string | null
  path: unknown
  updated_at: string
  source: 'round'
}

interface TemplateRow {
  id: number
  name: string
  assigned_user_id: number | null
  assigned_first_name: string | null
  assigned_last_name: string | null
  day_of_week: number | null
  interval_value: number
  is_active: boolean
  stop_count: number
  path: unknown
  source: 'template'
}

type ListRow = RoundRow | TemplateRow
type Kind = 'recurring' | 'manual' | 'draft'
type View = 'grid' | 'list'
type Translate = (key: string, fallback: string) => string

interface Emp {
  id: number
  first_name: string
  last_name: string
}

const KIND_ORDER: Kind[] = ['recurring', 'manual', 'draft']
const WEEKDAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const
const WEEKDAY_FALLBACK = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

function authHeaders(): Record<string, string> {
  const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null
  return { Authorization: `Bearer ${token}` }
}

function person(first: string | null, last: string | null): string | null {
  const n = [first, last].filter(Boolean).join(' ').trim()
  return n || null
}

function initials(first: string | null, last: string | null): string {
  return `${(first || '').trim().charAt(0)}${(last || '').trim().charAt(0)}`.toUpperCase() || '?'
}

function toPath(raw: unknown): LatLng[] {
  if (!Array.isArray(raw)) return []
  const out: LatLng[] = []
  for (const p of raw) {
    if (!Array.isArray(p)) continue
    const lat = Number(p[0])
    const lng = Number(p[1])
    if (Number.isFinite(lat) && Number.isFinite(lng) && !(lat === 0 && lng === 0)) out.push([lat, lng])
  }
  return out
}

function rowTitle(r: ListRow, tr: Translate): string {
  if (r.source === 'template') return r.name?.trim() || tr('app.rounds.untitled', 'Untitled round')
  return r.name?.trim() || r.template_name?.trim() || tr('app.rounds.untitled', 'Untitled round')
}

function rowKind(r: ListRow): Kind {
  if (r.source === 'template') return 'recurring'
  if (r.is_recurring || r.schedule_kind === 'recurring' || r.round_template_id != null) return 'recurring'
  if (r.schedule_kind === 'manual' || Number(r.placement_count || 0) > 0 || r.scheduled_date) return 'manual'
  return 'draft'
}

function cadenceLabel(dayOfWeek: number | null | undefined, interval: number | null | undefined, tr: Translate): string {
  const day = dayOfWeek != null && dayOfWeek >= 0 && dayOfWeek < 7
    ? tr(`app.rounds.day.${WEEKDAY_KEYS[dayOfWeek]}`, WEEKDAY_FALLBACK[dayOfWeek])
    : ''
  const n = interval || 1
  if (n === 1) return day ? tr('app.rounds.everyDay', 'Every {day}').replace('{day}', day) : tr('app.rounds.weekly', 'Weekly')
  return day
    ? tr('app.rounds.everyNWeeksDay', 'Every {n} weeks · {day}').replace('{n}', String(n)).replace('{day}', day)
    : tr('app.rounds.everyNWeeks', 'Every {n} weeks').replace('{n}', String(n))
}

function scheduleText(r: ListRow, tr: Translate): string {
  const kind = rowKind(r)
  if (kind === 'draft') return tr('app.rounds.draftSchedule', 'Not on the calendar yet')
  if (r.source === 'template') return cadenceLabel(r.day_of_week, r.interval_value, tr)
  if (kind === 'recurring') {
    return cadenceLabel(r.day_of_week ?? r.template_day_of_week, r.interval_value ?? r.template_interval_value, tr)
  }
  const n = Number(r.placement_count || 0)
  if (n > 0) {
    return n === 1
      ? tr('app.rounds.placedOne', 'Placed on 1 day')
      : tr('app.rounds.placedMany', 'Placed on {n} days').replace('{n}', String(n))
  }
  if (r.scheduled_date) return String(r.scheduled_date).slice(0, 10)
  return tr('app.rounds.manual', 'Placed by hand')
}

function metaParts(r: ListRow, tr: Translate): string[] {
  const parts = [
    r.stop_count === 1
      ? tr('app.rounds.stopsOne', '1 stop')
      : tr('app.rounds.stops', '{n} stops').replace('{n}', String(r.stop_count || 0)),
  ]
  if (r.source === 'round') {
    const km = Number(r.total_km)
    if (Number.isFinite(km) && km > 0) parts.push(`${km < 10 ? km.toFixed(1) : Math.round(km)} km`)
    const minutes = Number(r.total_minutes)
    if (Number.isFinite(minutes) && minutes > 0) parts.push(formatMinutes(minutes))
  }
  return parts
}

function backToRounds(companySlug: string) {
  return encodeURIComponent(`/${companySlug}/recurring/rounds`)
}

const KIND_ICON = {
  recurring: ArrowPathIcon,
  manual: CalendarDaysIcon,
  draft: PencilSquareIcon,
} as const

export default function RecurringRoundsPage() {
  const { t } = useAppI18n()
  const tr: Translate = (key, fallback) => t(key as MessageKey, fallback)
  const params = useParams<{ company: string }>()
  const companySlug = params?.company ?? ''

  const [rounds, setRounds] = useState<RoundRow[]>([])
  const [templates, setTemplates] = useState<TemplateRow[]>([])
  const [users, setUsers] = useState<Emp[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [employeeId, setEmployeeId] = useState<number | 'all'>('all')
  const [deletingKey, setDeletingKey] = useState<string | null>(null)
  const [view, setView] = useState<View>('grid')

  useEffect(() => {
    try {
      const saved = localStorage.getItem('rounds.view')
      if (saved === 'grid' || saved === 'list') setView(saved)
    } catch {}
  }, [])

  const changeView = (next: View) => {
    setView(next)
    try {
      localStorage.setItem('rounds.view', next)
    } catch {}
  }

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [roundsRes, templatesRes, usersRes] = await Promise.all([
        fetch(apiUrl('/rounds?in_library=1'), { headers: authHeaders() }),
        fetch(apiUrl('/round-templates'), { headers: authHeaders() }),
        fetch(apiUrl('/users'), { headers: authHeaders() }),
      ])
      const roundsData = await roundsRes.json().catch(() => ({}))
      const templatesData = await templatesRes.json().catch(() => ({}))
      const usersData = await usersRes.json().catch(() => ({}))
      if (!roundsRes.ok) throw new Error(roundsData?.error || 'Failed to load rounds')
      if (!templatesRes.ok) throw new Error(templatesData?.error || 'Failed to load templates')
      setRounds(
        (Array.isArray(roundsData.rounds) ? roundsData.rounds : []).map((r: RoundRow) => ({
          ...r,
          source: 'round' as const,
        })),
      )
      setTemplates(
        (Array.isArray(templatesData.templates) ? templatesData.templates : []).map((row: TemplateRow) => ({
          ...row,
          source: 'template' as const,
        })),
      )
      setUsers(Array.isArray(usersData.users) ? usersData.users : [])
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void load() }, [load])

  const linkedTemplateIds = useMemo(() => {
    const ids = new Set<number>()
    for (const r of rounds) {
      if (r.round_template_id != null) ids.add(Number(r.round_template_id))
    }
    return ids
  }, [rounds])

  const rows = useMemo(() => {
    const standaloneTemplates = templates.filter(row => !linkedTemplateIds.has(row.id))
    const merged: ListRow[] = [...rounds, ...standaloneTemplates]
    merged.sort((a, b) => {
      const au = a.source === 'round' ? String(a.updated_at || '') : ''
      const bu = b.source === 'round' ? String(b.updated_at || '') : ''
      if (au && bu) return bu.localeCompare(au)
      return rowTitle(a, tr).localeCompare(rowTitle(b, tr))
    })
    return merged
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rounds, templates, linkedTemplateIds])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return rows.filter(r => {
      if (employeeId !== 'all' && Number(r.assigned_user_id) !== employeeId) return false
      if (!q) return true
      const hay = [
        rowTitle(r, tr),
        scheduleText(r, tr),
        person(r.assigned_first_name, r.assigned_last_name) || '',
        String(r.stop_count),
      ].join(' ').toLowerCase()
      return hay.includes(q)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, query, employeeId, t])

  const sections = useMemo(() => {
    const titles: Record<Kind, { title: string; hint: string }> = {
      recurring: {
        title: tr('app.rounds.sectionRecurring', 'Repeating'),
        hint: tr('app.rounds.sectionRecurringHint', 'Come back on the calendar by themselves'),
      },
      manual: {
        title: tr('app.rounds.sectionManual', 'Placed on days'),
        hint: tr('app.rounds.sectionManualHint', 'Put on specific days by hand'),
      },
      draft: {
        title: tr('app.rounds.sectionDraft', 'Drafts'),
        hint: tr('app.rounds.sectionDraftHint', 'Plan them on the map when they are ready'),
      },
    }
    return KIND_ORDER
      .map(kind => ({ kind, ...titles[kind], rows: filtered.filter(r => rowKind(r) === kind) }))
      .filter(s => s.rows.length > 0)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtered, t])

  const createHref = `/${companySlug}/map?focus=round&back=${backToRounds(companySlug)}`
  const filtering = query.trim() !== '' || employeeId !== 'all'

  const deleteRow = async (r: ListRow) => {
    const label = rowTitle(r, tr)
    const ok = window.confirm(
      r.source === 'round'
        ? tr(
            'app.rounds.confirmDeleteRound',
            'Delete “{name}”? Future placed days for this round will be removed from the calendar (jobs stay as deleted). Past days stay as history.',
          ).replace('{name}', label)
        : tr('app.rounds.confirmDelete', 'Delete “{name}”?').replace('{name}', label),
    )
    if (!ok) return
    const key = `${r.source}-${r.id}`
    setDeletingKey(key)
    try {
      const url = r.source === 'round'
        ? apiUrl(`/rounds/${r.id}`)
        : apiUrl(`/round-templates/${r.id}`)
      const res = await fetch(url, { method: 'DELETE', headers: authHeaders() })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Could not delete')
      if (r.source === 'round') {
        setRounds(prev => prev.filter(x => x.id !== r.id))
      } else {
        setTemplates(prev => prev.filter(x => x.id !== r.id))
      }
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Could not delete')
    } finally {
      setDeletingKey(null)
    }
  }

  const hrefs = (r: ListRow) => ({
    open: r.source === 'round' ? `/${companySlug}/recurring/rounds/${r.id}` : createHref,
    plan: r.source === 'round'
      ? `/${companySlug}/map?focus=round&roundId=${r.id}&back=${backToRounds(companySlug)}`
      : createHref,
  })

  return (
    <div className="pb-8">
      <div className="mb-5 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-bold text-primary-500 sm:text-2xl">{tr('app.recurring.roundsTitle', 'Rounds')}</h1>
          <p className="mt-0.5 max-w-xl text-xs text-gray-500 sm:text-sm">
            {tr('app.rounds.subtitle', 'Fixed routes you drive again and again. Open one to edit it, or plan it onto days on the map.')}
          </p>
        </div>
        <Link
          href={createHref}
          className="inline-flex h-9 flex-shrink-0 items-center gap-1.5 rounded-lg bg-primary-500 px-3 text-sm font-semibold text-white hover:bg-primary-700"
        >
          <PlusIcon className="h-4 w-4" strokeWidth={2.25} />
          {tr('app.rounds.createRound', 'Create round')}
        </Link>
      </div>

      <div className="mb-3 flex items-center gap-2">
        <div className="relative min-w-0 flex-1 sm:max-w-sm">
          <MagnifyingGlassIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={tr('app.rounds.search', 'Search rounds…')}
            className="h-10 w-full rounded-lg border border-gray-200 bg-white pl-9 pr-9 text-base placeholder-gray-400 focus:border-gray-400 focus:outline-none focus:ring-2 focus:ring-gray-900/5 sm:text-sm"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-gray-400 hover:text-gray-600"
              aria-label={tr('app.common.clear', 'Clear')}
            >
              <XMarkIcon className="h-4 w-4" />
            </button>
          )}
        </div>
        {users.length > 1 && (
          <select
            value={employeeId === 'all' ? 'all' : String(employeeId)}
            onChange={(e) => setEmployeeId(e.target.value === 'all' ? 'all' : Number(e.target.value))}
            className="hidden h-10 w-44 rounded-lg border border-gray-200 bg-white px-2.5 text-sm text-gray-700 focus:border-gray-400 focus:outline-none sm:block"
            aria-label={tr('app.rounds.employeeFilter', 'Employee')}
          >
            <option value="all">{tr('app.rounds.allEmployees', 'All employees')}</option>
            {users.map(u => (
              <option key={u.id} value={u.id}>{u.first_name} {u.last_name}</option>
            ))}
          </select>
        )}
        <div className="flex h-10 flex-shrink-0 items-center rounded-lg border border-gray-200 bg-white p-0.5" role="group" aria-label={tr('app.items.viewLabel', 'View')}>
          {([
            { id: 'grid' as const, Icon: Squares2X2Icon, label: tr('app.items.viewGrid', 'Boxes') },
            { id: 'list' as const, Icon: ListBulletIcon, label: tr('app.items.viewList', 'List') },
          ]).map(({ id, Icon, label }) => (
            <button
              key={id}
              type="button"
              onClick={() => changeView(id)}
              aria-pressed={view === id}
              title={label}
              aria-label={label}
              className={`flex h-full w-9 items-center justify-center rounded-md transition-colors ${
                view === id ? 'bg-gray-900 text-white' : 'text-gray-500 hover:text-gray-900'
              }`}
            >
              <Icon className="h-[18px] w-[18px]" />
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2 sm:gap-3 xl:grid-cols-3">
          {[0, 1, 2].map(i => (
            <div key={i} className="h-[8.5rem] animate-pulse rounded-lg border border-gray-200 bg-white">
              <div className="h-full w-28 rounded-l-lg bg-gray-100 sm:w-32" />
            </div>
          ))}
        </div>
      ) : error ? (
        <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {error}
          <button type="button" onClick={() => void load()} className="ml-3 font-medium underline">
            {tr('app.common.tryAgain', 'Try again')}
          </button>
        </div>
      ) : rows.length === 0 ? (
        <EmptyLibrary createHref={createHref} tr={tr} />
      ) : sections.length === 0 ? (
        <div className="mt-6 rounded-lg border border-dashed border-gray-200 py-10 text-center text-sm text-gray-500">
          {tr('app.rounds.noMatches', 'No rounds match.')}
        </div>
      ) : (
        sections.map(section => {
          const Icon = KIND_ICON[section.kind]
          return (
            <section key={section.kind} className="mt-7 first:mt-5">
              <div className="mb-2.5 flex items-baseline gap-2">
                <Icon className="h-4 w-4 flex-shrink-0 self-center text-gray-400" />
                <h2 className="text-[15px] font-semibold text-gray-900">{section.title}</h2>
                <span className="text-xs tabular-nums text-gray-400">{section.rows.length}</span>
                <span className="hidden truncate text-xs text-gray-400 sm:inline">· {section.hint}</span>
              </div>
              {view === 'grid' ? (
                <div className="grid grid-cols-1 gap-2.5 sm:gap-3 md:grid-cols-2 xl:grid-cols-3">
                  {section.rows.map(r => (
                    <RoundCard
                      key={`${r.source}-${r.id}`}
                      row={r}
                      hrefs={hrefs(r)}
                      deleting={deletingKey === `${r.source}-${r.id}`}
                      onDelete={() => void deleteRow(r)}
                      tr={tr}
                    />
                  ))}
                  {section.kind === 'draft' && !filtering && (
                    <Link
                      href={createHref}
                      className="flex min-h-[8.5rem] flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-gray-300 p-3 text-center text-gray-400 transition-colors hover:border-gray-400 hover:text-gray-900"
                    >
                      <PlusIcon className="h-5 w-5" />
                      <span className="text-sm font-medium">{tr('app.rounds.createRound', 'Create round')}</span>
                    </Link>
                  )}
                </div>
              ) : (
                <RoundList rows={section.rows} hrefs={hrefs} tr={tr} />
              )}
            </section>
          )
        })
      )}
    </div>
  )
}

function RoundCard({
  row,
  hrefs,
  deleting,
  onDelete,
  tr,
}: {
  row: ListRow
  hrefs: { open: string; plan: string }
  deleting: boolean
  onDelete: () => void
  tr: Translate
}) {
  const kind = rowKind(row)
  const title = rowTitle(row, tr)
  const path = useMemo(() => toPath(row.path), [row.path])
  const emp = person(row.assigned_first_name, row.assigned_last_name)
  const Icon = KIND_ICON[kind]

  return (
    <div className="group relative flex h-[8.5rem] overflow-hidden rounded-lg border border-gray-200 bg-white transition-[border-color,box-shadow] hover:border-gray-300 hover:shadow-[0_1px_3px_rgba(0,0,0,0.06)]">
      <Link href={hrefs.open} className="absolute inset-0 z-0 rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-gray-900/20" aria-label={title} />

      <div className="pointer-events-none relative w-28 flex-shrink-0 border-r border-gray-100 sm:w-32">
        <RouteSilhouette
          path={path}
          seed={row.id + (row.source === 'template' ? 100000 : 0)}
          variant={kind === 'draft' ? 'dashed' : 'solid'}
          className="absolute inset-0 h-full w-full transition-transform duration-500 group-hover:scale-[1.04]"
        />
        {path.length === 0 && (
          <span className="absolute inset-x-0 bottom-2 text-center text-[10px] font-medium text-gray-500">
            {row.stop_count > 0 ? tr('app.rounds.noMapPositions', 'No map positions') : tr('app.rounds.noStops', 'No stops yet')}
          </span>
        )}
      </div>

      <div className="pointer-events-none relative flex min-w-0 flex-1 flex-col p-3 sm:p-3.5">
        <span className="line-clamp-2 pr-7 text-sm font-medium leading-snug text-gray-900">{title}</span>
        <span className={`mt-1 flex items-center gap-1.5 text-[12px] ${kind === 'draft' ? 'text-amber-700' : 'text-gray-600'}`}>
          <Icon className="h-3.5 w-3.5 flex-shrink-0" />
          <span className="truncate">{scheduleText(row, tr)}</span>
        </span>

        <span className="mt-auto flex items-end gap-2">
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[11px] tabular-nums text-gray-500">{metaParts(row, tr).join(' · ')}</span>
            <span className="mt-1 flex items-center gap-1.5">
              {emp ? (
                <>
                  <span className="flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full bg-primary-500 text-[9px] font-bold text-white">
                    {initials(row.assigned_first_name, row.assigned_last_name)}
                  </span>
                  <span className="truncate text-[12px] text-gray-700">{emp}</span>
                </>
              ) : (
                <span className="text-[12px] text-gray-400">{tr('app.rounds.anyone', 'Anyone')}</span>
              )}
            </span>
          </span>
          {row.source === 'round' && (
            <Link
              href={hrefs.plan}
              className="pointer-events-auto relative z-10 inline-flex h-7 flex-shrink-0 items-center rounded-md border border-gray-200 bg-white px-2.5 text-[12px] font-semibold text-gray-800 transition-colors hover:border-gray-900 hover:bg-gray-900 hover:text-white"
            >
              {kind === 'draft' ? tr('app.rounds.continue', 'Continue') : tr('app.rounds.plan', 'Plan')}
            </Link>
          )}
        </span>
      </div>

      <button
        type="button"
        disabled={deleting}
        onClick={onDelete}
        className="absolute right-1.5 top-1.5 z-10 flex h-7 w-7 items-center justify-center rounded-md text-gray-300 opacity-100 transition hover:bg-red-50 hover:text-red-600 disabled:opacity-40 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100"
        title={tr('app.rounds.delete', 'Delete round')}
        aria-label={tr('app.rounds.deleteNamed', 'Delete {name}').replace('{name}', title)}
      >
        <TrashIcon className="h-4 w-4" />
      </button>
    </div>
  )
}

function RoundList({
  rows,
  hrefs,
  tr,
}: {
  rows: ListRow[]
  hrefs: (r: ListRow) => { open: string; plan: string }
  tr: Translate
}) {
  return (
    <div className="overflow-hidden rounded-lg border border-gray-200 bg-white">
      <ul className="divide-y divide-gray-100">
        {rows.map(r => {
          const kind = rowKind(r)
          const emp = person(r.assigned_first_name, r.assigned_last_name)
          return (
            <li key={`${r.source}-${r.id}`}>
              <Link href={hrefs(r).open} className="flex items-center gap-3 px-3 py-2.5 transition-colors hover:bg-gray-50 sm:px-4">
                <span className="relative h-11 w-11 flex-shrink-0 overflow-hidden rounded-md ring-1 ring-inset ring-gray-200/70">
                  <RouteSilhouette
                    path={toPath(r.path)}
                    seed={r.id + (r.source === 'template' ? 100000 : 0)}
                    variant={kind === 'draft' ? 'dashed' : 'solid'}
                    className="absolute inset-0 h-full w-full"
                  />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-gray-900">{rowTitle(r, tr)}</span>
                  <span className="mt-0.5 block truncate text-xs text-gray-500">
                    {[scheduleText(r, tr), ...metaParts(r, tr)].join(' · ')}
                  </span>
                </span>
                <span className="hidden w-40 truncate text-sm text-gray-600 md:block">
                  {emp || <span className="text-gray-400">{tr('app.rounds.anyone', 'Anyone')}</span>}
                </span>
                <ChevronRightIcon className="h-4 w-4 flex-shrink-0 text-gray-300" />
              </Link>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function EmptyLibrary({ createHref, tr }: { createHref: string; tr: Translate }) {
  const example: LatLng[] = [
    [55.676, 12.568], [55.681, 12.575], [55.686, 12.571], [55.689, 12.582],
    [55.684, 12.592], [55.678, 12.589], [55.673, 12.581],
  ]
  return (
    <div className="mt-4 flex flex-col items-center rounded-lg border border-dashed border-gray-300 bg-white px-6 py-10 text-center">
      <div className="relative h-24 w-24 overflow-hidden rounded-xl ring-1 ring-inset ring-gray-200/70">
        <RouteSilhouette path={example} seed={7} className="absolute inset-0 h-full w-full" />
      </div>
      <p className="mt-4 text-sm font-semibold text-gray-900">{tr('app.rounds.emptyTitle', 'No rounds yet')}</p>
      <p className="mt-1 max-w-sm text-sm text-gray-500">
        {tr('app.rounds.emptyBody', 'Create a round on the map, add the stops you always visit together, then put it on the calendar once or as a repeating loop.')}
      </p>
      <Link
        href={createHref}
        className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary-500 px-3 text-sm font-semibold text-white hover:bg-primary-700"
      >
        <PlusIcon className="h-4 w-4" strokeWidth={2.25} />
        {tr('app.rounds.createRound', 'Create round')}
      </Link>
    </div>
  )
}
