'use client'

/**
 * Phone schedule with day, week and month views in one visual language.
 * Day and month swipe left/right through time; the week is a row of day
 * columns that scrolls sideways. Jobs (and their computed arrival times) are
 * cached per week (keyed by Monday) and neighbouring periods are prefetched,
 * so paging stays instant.
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  PlusIcon,
  UserGroupIcon,
} from '@heroicons/react/24/outline'
import { apiUrl } from '../../utils/api'
import { useAppI18n } from '../I18nProvider'

type AgendaUser = { id: number; first_name?: string; last_name?: string }
export type MobileScheduleView = 'day' | 'week' | 'month'
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AgendaJob = any

const SWIPE_MS = 200

function ymd(d: Date) {
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

function parseYmd(s: string) {
  const [y, m, d] = s.substring(0, 10).split('-').map(Number)
  return new Date(y, (m || 1) - 1, d || 1)
}

function addDays(d: Date, n: number) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate())
  x.setDate(x.getDate() + n)
  return x
}

function addMonths(d: Date, n: number) {
  const first = new Date(d.getFullYear(), d.getMonth() + n, 1)
  const last = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate()
  return new Date(first.getFullYear(), first.getMonth(), Math.min(d.getDate(), last))
}

function mondayOf(d: Date) {
  return addDays(d, -((d.getDay() + 6) % 7))
}

function monthGridStart(d: Date) {
  return mondayOf(new Date(d.getFullYear(), d.getMonth(), 1))
}

function monthGridWeeks(d: Date) {
  const offset = (new Date(d.getFullYear(), d.getMonth(), 1).getDay() + 6) % 7
  const days = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()
  return Math.ceil((offset + days) / 7)
}

function isoWeek(d: Date) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()))
  const dayNum = t.getUTCDay() || 7
  t.setUTCDate(t.getUTCDate() + 4 - dayNum)
  const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1))
  return Math.ceil(((t.getTime() - yearStart.getTime()) / 86400000 + 1) / 7)
}

function stepDate(d: Date, view: MobileScheduleView, dir: 1 | -1) {
  if (view === 'day') return addDays(d, dir)
  if (view === 'week') return addDays(d, 7 * dir)
  return addMonths(d, dir)
}

function timeOf(v: unknown) {
  return v ? String(v).substring(0, 5) : ''
}

function jobMinutes(job: AgendaJob) {
  const raw = Number(job.estimated_duration ?? job.total_duration ?? 0)
  return Number.isFinite(raw) ? raw : 0
}

function jobPrice(job: AgendaJob) {
  if (String(job?.status || '') === 'cancelled') return 0
  const est = parseFloat(String(job.estimated_price ?? ''))
  if (Number.isFinite(est) && est > 0) return est
  const total = parseFloat(String(job.total_price ?? ''))
  return Number.isFinite(total) && total > 0 ? total : 0
}

function jobName(job: AgendaJob, fallback: string) {
  return [job.name || job.first_name, job.last_name].filter(Boolean).join(' ') || fallback
}

function jobState(job: AgendaJob) {
  const cancelled = job.status === 'cancelled'
  return {
    cancelled,
    done: job.status === 'completed' || job.status === 'sub_completed',
    pending: job.booking_status === 'pending' && !cancelled,
  }
}

function barColor(job: AgendaJob) {
  const s = jobState(job)
  return s.cancelled ? 'bg-red-300' : s.pending ? 'bg-amber-400' : s.done ? 'bg-gray-300' : 'bg-accent-500'
}

export default function MobileSchedule({
  view,
  onViewChange,
  day,
  onDayChange,
  users,
  selectedUserId,
  onSelectUser,
  refreshToken,
  dateLocale,
  onOpenJob,
  onToggleComplete,
  onAddJob,
  onOpenYear,
  formatPrice,
  formatDuration,
}: {
  view: MobileScheduleView
  onViewChange: (view: MobileScheduleView) => void
  day: Date
  onDayChange: (d: Date) => void
  users: AgendaUser[]
  selectedUserId: number | 'all'
  onSelectUser: (id: number | 'all') => void
  /** Changes whenever the parent reloads jobs, so the visible period is refetched. */
  refreshToken: unknown
  dateLocale: string
  onOpenJob: (job: AgendaJob) => void
  onToggleComplete: (job: AgendaJob) => void
  onAddJob: (date: string) => void
  onOpenYear: () => void
  formatPrice: (n: number) => string
  formatDuration: (minutes: number) => string
}) {
  const { t } = useAppI18n()
  const [weeks, setWeeks] = useState<Record<string, AgendaJob[]>>({})
  /** Expected arrival per job id (driver start + drive legs + earlier jobs), from the server. */
  const [arrivals, setArrivals] = useState<Record<string, string>>({})
  const weeksRef = useRef(weeks)
  weeksRef.current = weeks
  const inflight = useRef(new Set<string>())
  const [offset, setOffset] = useState(0)
  const [animating, setAnimating] = useState(false)
  const [viewMenuOpen, setViewMenuOpen] = useState(false)
  const pagerRef = useRef<HTMLDivElement>(null)
  const dateInputRef = useRef<HTMLInputElement>(null)
  const touch = useRef<{ x: number; y: number; t: number; horizontal: boolean | null } | null>(null)

  /** Fetch `count` weeks from `from`'s Monday in one request; cached weeks are skipped. */
  const loadWeeks = useCallback(async (from: Date, count: number, force = false) => {
    const mondays = Array.from({ length: count }, (_, i) => addDays(mondayOf(from), 7 * i))
    const need = force ? mondays : mondays.filter(m => !weeksRef.current[ymd(m)])
    if (need.length === 0) return
    const start = need[0]
    const end = addDays(need[need.length - 1], 6)
    const key = `${ymd(start)}:${ymd(end)}`
    if (inflight.current.has(key)) return
    inflight.current.add(key)
    try {
      const token = localStorage.getItem('token')
      const headers = { Authorization: `Bearer ${token}` }
      const range = `start_date=${ymd(start)}&end_date=${ymd(end)}`
      const [res, etaRes] = await Promise.all([
        fetch(apiUrl(`/jobs?${range}`), { headers }),
        fetch(apiUrl(`/jobs/arrivals?${range}`), { headers }).catch(() => null),
      ])
      const data = await res.json().catch(() => ({}))
      if (!res.ok) return
      const etaData = etaRes && etaRes.ok ? await etaRes.json().catch(() => null) : null
      if (etaData?.arrivals) setArrivals(prev => ({ ...prev, ...etaData.arrivals }))
      const next: Record<string, AgendaJob[]> = {}
      for (let m = start; m <= end; m = addDays(m, 7)) next[ymd(m)] = []
      for (const j of (data.jobs || []) as AgendaJob[]) {
        if (String(j.status || '').toLowerCase() === 'deleted' || !j.scheduled_date) continue
        const wk = ymd(mondayOf(parseYmd(String(j.scheduled_date))))
        if (next[wk]) next[wk].push(j)
      }
      setWeeks(prev => ({ ...prev, ...next }))
    } finally {
      inflight.current.delete(key)
    }
  }, [])

  const monday = mondayOf(day)
  const periodKey = view === 'month' ? `m:${day.getFullYear()}-${day.getMonth()}` : `w:${ymd(monday)}`

  const loadVisible = useCallback((force = false) => {
    if (view === 'month') return loadWeeks(monthGridStart(day), monthGridWeeks(day), force)
    return loadWeeks(monday, 1, force)
  }, [view, day, monday, loadWeeks])

  useEffect(() => {
    void (async () => {
      await loadVisible()
      if (view === 'month') {
        const prev = addMonths(day, -1)
        const next = addMonths(day, 1)
        void loadWeeks(monthGridStart(prev), monthGridWeeks(prev))
        void loadWeeks(monthGridStart(next), monthGridWeeks(next))
      } else {
        void loadWeeks(addDays(monday, -7), 1)
        void loadWeeks(addDays(monday, 7), 1)
      }
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [periodKey])

  const firstRefresh = useRef(true)
  useEffect(() => {
    if (firstRefresh.current) {
      firstRefresh.current = false
      return
    }
    void loadVisible(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshToken])

  const jobsFor = useCallback((d: Date): AgendaJob[] | null => {
    const list = weeks[ymd(mondayOf(d))]
    if (!list) return null
    const key = ymd(d)
    return list
      .filter((j: AgendaJob) => String(j.scheduled_date || '').substring(0, 10) === key)
      .filter((j: AgendaJob) => {
        if (selectedUserId === 'all') return true
        if (j.assigned_user_id == null) return j.booking_status === 'pending'
        return Number(j.assigned_user_id) === Number(selectedUserId)
      })
      .sort((a: AgendaJob, b: AgendaJob) => {
        const ta = arrivals[String(a.id)] || timeOf(a.scheduled_time_from) || '99:99'
        const tb = arrivals[String(b.id)] || timeOf(b.scheduled_time_from) || '99:99'
        if (ta !== tb) return ta < tb ? -1 : 1
        return Number(a.route_order ?? 0) - Number(b.route_order ?? 0)
      })
  }, [weeks, selectedUserId, arrivals])

  const go = useCallback((dir: 1 | -1) => {
    if (animating) return
    const width = pagerRef.current?.offsetWidth || window.innerWidth
    setAnimating(true)
    setOffset(-dir * width)
    window.setTimeout(() => {
      onDayChange(stepDate(day, view, dir))
      setAnimating(false)
      setOffset(0)
    }, SWIPE_MS)
  }, [animating, day, view, onDayChange])

  const onTouchStart = (e: React.TouchEvent) => {
    if (animating || view === 'week') return
    const p = e.touches[0]
    touch.current = { x: p.clientX, y: p.clientY, t: Date.now(), horizontal: null }
  }
  const onTouchMove = (e: React.TouchEvent) => {
    const s = touch.current
    if (!s) return
    const p = e.touches[0]
    const dx = p.clientX - s.x
    const dy = p.clientY - s.y
    if (s.horizontal == null && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) {
      s.horizontal = Math.abs(dx) > Math.abs(dy)
    }
    if (s.horizontal) setOffset(dx)
  }
  const onTouchEnd = () => {
    const s = touch.current
    touch.current = null
    if (!s?.horizontal) return
    const width = pagerRef.current?.offsetWidth || window.innerWidth
    const velocity = Math.abs(offset) / Math.max(1, Date.now() - s.t)
    if (Math.abs(offset) > width * 0.22 || velocity > 0.45) {
      go(offset < 0 ? 1 : -1)
    } else {
      setAnimating(true)
      setOffset(0)
      window.setTimeout(() => setAnimating(false), SWIPE_MS)
    }
  }

  const today = new Date()
  const todayKey = ymd(today)
  const dayKey = ymd(day)
  const showAssignee = selectedUserId === 'all' && users.length > 1
  const selectedUser = selectedUserId === 'all' ? null : users.find(u => u.id === selectedUserId)
  const showsToday =
    view === 'day' ? dayKey === todayKey
    : view === 'week' ? ymd(mondayOf(today)) === ymd(monday)
    : today.getFullYear() === day.getFullYear() && today.getMonth() === day.getMonth()

  const monthLabel = day.toLocaleDateString(dateLocale, {
    month: 'long',
    ...(day.getFullYear() !== today.getFullYear() ? { year: 'numeric' as const } : {}),
  })
  const viewLabel = (v: MobileScheduleView | 'year') =>
    v === 'day' ? t('app.jobsPage.viewDay')
    : v === 'week' ? t('app.jobsPage.viewWeek')
    : v === 'month' ? t('app.jobsPage.viewMonth')
    : t('app.jobsPage.viewYear')

  const summarize = (list: AgendaJob[]) => {
    const active = list.filter(j => j.status !== 'cancelled')
    if (active.length === 0) return ''
    const minutes = active.reduce((s, j) => s + jobMinutes(j), 0)
    const value = active.reduce((s, j) => s + jobPrice(j), 0)
    return [
      active.length === 1
        ? t('app.schedule.jobCountOne', '1 job')
        : t('app.schedule.jobCount', '{n} jobs').replace('{n}', String(active.length)),
      minutes > 0 ? formatDuration(minutes) : '',
      value > 0 ? formatPrice(value) : '',
    ].filter(Boolean).join(' · ')
  }

  const openDateInput = () => {
    const input = dateInputRef.current
    if (!input) return
    if (typeof input.showPicker === 'function') {
      try {
        input.showPicker()
        return
      } catch {
        // Falls back to focus for browsers without showPicker.
      }
    }
    input.focus()
    input.click()
  }

  const dayPage = (d: Date, withNav = false) => (
    <DayPage
      date={d}
      jobs={jobsFor(d)}
      isToday={ymd(d) === todayKey}
      dateLocale={dateLocale}
      summary={summarize(jobsFor(d) || [])}
      showAssignee={showAssignee}
      users={users}
      withNav={withNav}
      onPrev={() => go(-1)}
      onNext={() => go(1)}
      onOpenJob={onOpenJob}
      onToggleComplete={onToggleComplete}
      onAddJob={() => onAddJob(ymd(d))}
      formatPrice={formatPrice}
      formatDuration={formatDuration}
      arrivals={arrivals}
    />
  )

  const weekPage = (anyDay: Date, withNav = false) => {
    const start = mondayOf(anyDay)
    const days = Array.from({ length: 7 }, (_, i) => addDays(start, i))
    const all = days.flatMap(d => jobsFor(d) || [])
    return (
      <div className="px-4 pt-4">
        <PeriodHeader
          eyebrow={t('app.schedule.weekN', 'Week {n}').replace('{n}', String(isoWeek(start)))}
          title={t('app.schedule.rangeTo', '{from} to {to}')
            .replace('{from}', start.toLocaleDateString(dateLocale, { day: 'numeric', month: 'short' }))
            .replace('{to}', addDays(start, 6).toLocaleDateString(dateLocale, { day: 'numeric', month: 'short' }))}
          summary={summarize(all)}
          withNav={withNav}
          onPrev={() => go(-1)}
          onNext={() => go(1)}
          prevLabel={t('app.schedule.prevWeek', 'Previous week')}
          nextLabel={t('app.schedule.nextWeek', 'Next week')}
        />
        <WeekColumns
          days={days}
          jobsFor={jobsFor}
          todayKey={todayKey}
          selectedKey={dayKey}
          dateLocale={dateLocale}
          showAssignee={showAssignee}
          users={users}
          arrivals={arrivals}
          active={withNav}
          onPickDay={(d) => { onDayChange(d); onViewChange('day') }}
          onOpenJob={onOpenJob}
          onAddJob={(d) => onAddJob(ymd(d))}
          formatDuration={formatDuration}
        />
      </div>
    )
  }

  const monthPage = (anyDay: Date, withNav = false) => (
    <div className="px-4 pt-4">
      <PeriodHeader
        eyebrow={String(anyDay.getFullYear())}
        title={anyDay.toLocaleDateString(dateLocale, { month: 'long' })}
        summary={summarize(
          Array.from({ length: monthGridWeeks(anyDay) * 7 }, (_, i) => addDays(monthGridStart(anyDay), i))
            .filter(d => d.getMonth() === anyDay.getMonth())
            .flatMap(d => jobsFor(d) || []),
        )}
        withNav={withNav}
        onPrev={() => go(-1)}
        onNext={() => go(1)}
        prevLabel={t('app.schedule.prevMonth', 'Previous month')}
        nextLabel={t('app.schedule.nextMonth', 'Next month')}
      />
      <MonthGrid
        month={anyDay}
        selectedKey={dayKey}
        todayKey={todayKey}
        dateLocale={dateLocale}
        jobsFor={jobsFor}
        onPickDay={onDayChange}
      />
    </div>
  )

  const renderPage = (d: Date, withNav = false) =>
    view === 'day' ? dayPage(d, withNav) : view === 'week' ? weekPage(d, withNav) : monthPage(d, withNav)

  const weekDays = Array.from({ length: 7 }, (_, i) => addDays(monday, i))

  return (
    <div className="-mx-4 flex min-h-0 flex-1 flex-col">
      {/* Compact controls */}
      <div className="flex items-center gap-2 px-4 pb-2">
        <button
          type="button"
          onClick={openDateInput}
          className="flex min-w-0 items-center gap-1 rounded-lg py-1 text-[17px] font-bold capitalize tracking-tight text-gray-900"
        >
          <span className="truncate">{monthLabel}</span>
          <ChevronDownIcon className="h-4 w-4 flex-shrink-0 text-gray-400" />
        </button>
        <input
          ref={dateInputRef}
          type="date"
          value={dayKey}
          onChange={e => {
            if (e.target.value) onDayChange(parseYmd(e.target.value))
          }}
          className="sr-only"
          tabIndex={-1}
          aria-hidden
        />
        <div className="ml-auto flex flex-shrink-0 items-center gap-1.5">
          {!showsToday && (
            <button
              type="button"
              onClick={() => onDayChange(new Date())}
              className="rounded-full border border-gray-200 bg-white px-2.5 py-1 text-xs font-semibold text-gray-700 active:bg-gray-50"
            >
              {t('app.jobsPage.today')}
            </button>
          )}
          {users.length > 1 && (
            <label className="relative flex h-8 items-center gap-1 rounded-full border border-gray-200 bg-white pl-1 pr-2 text-xs font-semibold text-gray-700">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary-500 text-[10px] font-bold text-white">
                {selectedUser ? `${selectedUser.first_name?.[0] || ''}${selectedUser.last_name?.[0] || ''}` : <UserGroupIcon className="h-3.5 w-3.5" />}
              </span>
              <span className="max-w-[4.5rem] truncate">
                {selectedUser ? selectedUser.first_name : t('app.jobsPage.allTeam')}
              </span>
              <ChevronDownIcon className="h-3 w-3 text-gray-400" />
              <select
                value={selectedUserId === 'all' ? 'all' : String(selectedUserId)}
                onChange={e => onSelectUser(e.target.value === 'all' ? 'all' : Number(e.target.value))}
                className="absolute inset-0 cursor-pointer opacity-0"
                aria-label={t('app.jobsPage.allTeam')}
              >
                <option value="all">{t('app.jobsPage.allTeam')}</option>
                {users.map(u => (
                  <option key={u.id} value={u.id}>{u.first_name} {u.last_name}</option>
                ))}
              </select>
            </label>
          )}
          <div className="relative">
            <button
              type="button"
              onClick={() => setViewMenuOpen(v => !v)}
              aria-expanded={viewMenuOpen}
              className="flex h-8 items-center gap-1 rounded-full bg-gray-900/[0.05] px-2.5 text-xs font-semibold text-gray-700"
            >
              {viewLabel(view)}
              <ChevronDownIcon className="h-3 w-3 text-gray-400" />
            </button>
            {viewMenuOpen && (
              <>
                <button type="button" aria-hidden tabIndex={-1} className="fixed inset-0 z-30 cursor-default" onClick={() => setViewMenuOpen(false)} />
                <div className="absolute right-0 top-full z-40 mt-1.5 w-36 overflow-hidden rounded-xl border border-gray-200 bg-white py-1 shadow-lg">
                  {(['day', 'week', 'month', 'year'] as const).map(v => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => {
                        setViewMenuOpen(false)
                        if (v === 'year') onOpenYear()
                        else onViewChange(v)
                      }}
                      className={`flex w-full items-center justify-between px-3.5 py-2.5 text-left text-sm font-medium active:bg-gray-50 ${
                        v === view ? 'text-primary-800' : 'text-gray-700'
                      }`}
                    >
                      {viewLabel(v)}
                      {v === view && <CheckIcon className="h-4 w-4 text-accent-600" />}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Week strip (day view) */}
      {view === 'day' && (
        <div className="grid grid-cols-7 px-2 pb-3">
          {weekDays.map(d => {
            const key = ymd(d)
            const selected = key === dayKey
            const isToday = key === todayKey
            const count = (jobsFor(d) || []).filter(j => j.status !== 'cancelled').length
            return (
              <button key={key} type="button" onClick={() => onDayChange(d)} className="flex flex-col items-center gap-1 py-1">
                <span className={`text-[11px] font-medium uppercase ${selected ? 'text-gray-900' : 'text-gray-400'}`}>
                  {d.toLocaleDateString(dateLocale, { weekday: 'narrow' })}
                </span>
                <span
                  className={`flex h-9 w-9 items-center justify-center rounded-full text-[15px] font-semibold tabular-nums transition-colors duration-150 ${
                    selected
                      ? 'bg-primary-800 text-white'
                      : isToday
                        ? 'text-accent-600 ring-1 ring-inset ring-accent-400'
                        : 'text-gray-700'
                  }`}
                >
                  {d.getDate()}
                </span>
                <span className={`h-1 w-1 rounded-full ${count > 0 ? (selected ? 'bg-primary-800' : 'bg-accent-500') : 'bg-transparent'}`} />
              </button>
            )
          })}
        </div>
      )}

      {/* Swipeable period */}
      <div
        ref={pagerRef}
        className={`relative overflow-hidden ${view === 'day' ? 'flex-1 border-t border-gray-900/[0.06]' : ''}`}
        style={{ touchAction: view === 'week' ? 'auto' : 'pan-y' }}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onTouchCancel={onTouchEnd}
      >
        <div
          className="relative"
          style={{
            transform: `translate3d(${offset}px,0,0)`,
            transition: animating ? `transform ${SWIPE_MS}ms cubic-bezier(0.22,1,0.36,1)` : 'none',
          }}
        >
          <div className="absolute inset-y-0 right-full w-full overflow-hidden">{renderPage(stepDate(day, view, -1))}</div>
          {renderPage(day, true)}
          <div className="absolute inset-y-0 left-full w-full overflow-hidden">{renderPage(stepDate(day, view, 1))}</div>
        </div>
      </div>

      {/* Month: the picked day's jobs under the grid */}
      {view === 'month' && (
        <div className="mt-1 border-t border-gray-900/[0.06]">{dayPage(day)}</div>
      )}
    </div>
  )
}

function PeriodHeader({
  eyebrow,
  title,
  summary,
  withNav,
  onPrev,
  onNext,
  prevLabel,
  nextLabel,
}: {
  eyebrow: string
  title: string
  summary: string
  withNav: boolean
  onPrev: () => void
  onNext: () => void
  prevLabel: string
  nextLabel: string
}) {
  return (
    <div className="flex items-center gap-2">
      <div className="min-w-0 flex-1">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-accent-600">{eyebrow}</p>
        <h2 className="truncate text-xl font-bold tracking-tight first-letter:uppercase text-gray-900">{title}</h2>
        {summary && <p className="mt-0.5 text-xs text-gray-500">{summary}</p>}
      </div>
      {withNav && (
        <div className="flex flex-shrink-0 items-center">
          <button type="button" onClick={onPrev} className="flex h-9 w-9 items-center justify-center rounded-full text-gray-400 active:bg-gray-100" aria-label={prevLabel}>
            <ChevronLeftIcon className="h-5 w-5" />
          </button>
          <button type="button" onClick={onNext} className="flex h-9 w-9 items-center justify-center rounded-full text-gray-400 active:bg-gray-100" aria-label={nextLabel}>
            <ChevronRightIcon className="h-5 w-5" />
          </button>
        </div>
      )}
    </div>
  )
}

function WeekColumns({
  days,
  jobsFor,
  todayKey,
  selectedKey,
  dateLocale,
  showAssignee,
  users,
  arrivals,
  active,
  onPickDay,
  onOpenJob,
  onAddJob,
  formatDuration,
}: {
  days: Date[]
  jobsFor: (d: Date) => AgendaJob[] | null
  todayKey: string
  selectedKey: string
  dateLocale: string
  showAssignee: boolean
  users: AgendaUser[]
  arrivals: Record<string, string>
  /** Only the visible page scrolls itself to today / the picked day. */
  active: boolean
  onPickDay: (d: Date) => void
  onOpenJob: (job: AgendaJob) => void
  onAddJob: (d: Date) => void
  formatDuration: (minutes: number) => string
}) {
  const { t } = useAppI18n()
  const scrollerRef = useRef<HTMLDivElement>(null)
  const firstKey = ymd(days[0])

  useLayoutEffect(() => {
    if (!active) return
    const el = scrollerRef.current
    if (!el) return
    const focusKey = days.some(d => ymd(d) === selectedKey) ? selectedKey : days.some(d => ymd(d) === todayKey) ? todayKey : firstKey
    const col = el.querySelector<HTMLElement>(`[data-day="${focusKey}"]`)
    el.scrollLeft = col ? Math.max(0, col.offsetLeft - 16) : 0
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstKey, active])

  return (
    <div
      ref={scrollerRef}
      className="no-scrollbar -mx-4 mt-3 flex snap-x snap-mandatory scroll-px-4 gap-2 overflow-x-auto overscroll-x-contain px-4 pb-4"
    >
      {days.map(d => {
        const key = ymd(d)
        const jobs = jobsFor(d)
        const isToday = key === todayKey
        const isPast = key < todayKey
        const live = (jobs || []).filter(j => j.status !== 'cancelled')
        const minutes = live.reduce((sum, j) => sum + jobMinutes(j), 0)
        return (
          <section
            key={key}
            data-day={key}
            className={`flex w-[44vw] max-w-[12rem] flex-shrink-0 snap-start flex-col rounded-lg p-1.5 ${
              isToday ? 'bg-accent-50/70 ring-1 ring-inset ring-accent-500/30' : 'bg-gray-100/70'
            }`}
          >
            <button type="button" onClick={() => onPickDay(d)} className="flex items-center gap-2 px-1.5 pb-2 pt-1 text-left">
              <span
                className={`flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full text-[15px] font-bold tabular-nums ${
                  isToday ? 'bg-accent-500 text-white' : isPast ? 'text-gray-400' : 'text-gray-900'
                }`}
              >
                {d.getDate()}
              </span>
              <span className="min-w-0">
                <span className={`block text-[11px] font-semibold uppercase leading-tight ${isToday ? 'text-accent-700' : 'text-gray-500'}`}>
                  {d.toLocaleDateString(dateLocale, { weekday: 'short' })}
                </span>
                <span className="block truncate text-[11px] tabular-nums leading-tight text-gray-400">
                  {live.length > 0
                    ? [String(live.length), minutes > 0 ? formatDuration(minutes) : ''].filter(Boolean).join(' · ')
                    : t('app.schedule.free', 'Free')}
                </span>
              </span>
            </button>
            {jobs == null ? (
              <div className="space-y-1.5">
                <div className="h-14 animate-pulse rounded-md bg-white/70" />
                <div className="h-14 animate-pulse rounded-md bg-white/50" />
              </div>
            ) : (
              <ul className="space-y-1.5">
                {jobs.map(job => {
                  const st = jobState(job)
                  const eta = arrivals[String(job.id)]
                  const agreed = timeOf(job.scheduled_time_from)
                  const assignee = showAssignee ? users.find(u => Number(u.id) === Number(job.assigned_user_id))?.first_name : ''
                  return (
                    <li key={String(job.id)}>
                      <button
                        type="button"
                        onClick={() => onOpenJob(job)}
                        className={`flex w-full gap-2 rounded-md bg-white p-2 text-left shadow-[0_1px_2px_rgba(15,23,42,0.06)] ring-1 ring-inset ring-gray-200/80 active:bg-gray-50 ${st.cancelled ? 'opacity-50' : ''}`}
                      >
                        <span className={`w-[3px] flex-shrink-0 self-stretch rounded-full ${barColor(job)}`} />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-1 text-[11px] font-semibold tabular-nums text-gray-500">
                            {eta ? `~${eta}` : agreed || t('app.schedule.anyTime', 'Any time')}
                            {st.done && <CheckIcon className="h-3 w-3 text-accent-500" strokeWidth={3} />}
                          </span>
                          <span className={`line-clamp-2 text-[13px] font-semibold leading-snug ${st.done ? 'text-gray-400 line-through decoration-gray-300' : 'text-gray-900'}`}>
                            {jobName(job, t('app.jobsPage.client'))}
                          </span>
                          {(job.city || assignee) && (
                            <span className="block truncate text-[11px] text-gray-500">{[job.city, assignee].filter(Boolean).join(' · ')}</span>
                          )}
                        </span>
                      </button>
                    </li>
                  )
                })}
                {!isPast && (
                  <li>
                    <button
                      type="button"
                      onClick={() => onAddJob(d)}
                      className="flex h-9 w-full items-center justify-center gap-1 rounded-md border border-dashed border-gray-300 text-xs font-medium text-gray-400 active:bg-white"
                      aria-label={t('app.schedule.addJob', 'Add job')}
                    >
                      <PlusIcon className="h-3.5 w-3.5" />
                    </button>
                  </li>
                )}
              </ul>
            )}
          </section>
        )
      })}
    </div>
  )
}

function MonthGrid({
  month,
  selectedKey,
  todayKey,
  dateLocale,
  jobsFor,
  onPickDay,
}: {
  month: Date
  selectedKey: string
  todayKey: string
  dateLocale: string
  jobsFor: (d: Date) => AgendaJob[] | null
  onPickDay: (d: Date) => void
}) {
  const start = monthGridStart(month)
  const cells = Array.from({ length: monthGridWeeks(month) * 7 }, (_, i) => addDays(start, i))
  return (
    <div className="mt-3 pb-2">
      <div className="grid grid-cols-7 pb-1">
        {cells.slice(0, 7).map(d => (
          <span key={ymd(d)} className="text-center text-[11px] font-medium uppercase text-gray-400">
            {d.toLocaleDateString(dateLocale, { weekday: 'narrow' })}
          </span>
        ))}
      </div>
      <div className="grid grid-cols-7">
        {cells.map(d => {
          const key = ymd(d)
          const inMonth = d.getMonth() === month.getMonth()
          const selected = key === selectedKey
          const isToday = key === todayKey
          const list = (jobsFor(d) || []).filter(j => j.status !== 'cancelled')
          const open = list.filter(j => !jobState(j).done).length
          return (
            <button key={key} type="button" onClick={() => onPickDay(d)} className="flex h-14 flex-col items-center gap-1 pt-1">
              <span
                className={`flex h-8 w-8 items-center justify-center rounded-full text-[14px] font-semibold tabular-nums transition-colors duration-150 ${
                  selected
                    ? 'bg-primary-800 text-white'
                    : isToday
                      ? 'text-accent-600 ring-1 ring-inset ring-accent-400'
                      : inMonth
                        ? 'text-gray-800'
                        : 'text-gray-300'
                }`}
              >
                {d.getDate()}
              </span>
              {list.length > 0 && (
                <span className={`flex items-center gap-0.5 ${inMonth ? '' : 'opacity-40'}`}>
                  {list.length <= 3
                    ? list.map((j, i) => (
                        <span key={i} className={`h-1.5 w-1.5 rounded-full ${jobState(j).done ? 'bg-gray-300' : 'bg-accent-500'}`} />
                      ))
                    : (
                      <span className={`text-[10px] font-bold tabular-nums ${open > 0 ? 'text-accent-600' : 'text-gray-400'}`}>
                        {list.length}
                      </span>
                    )}
                </span>
              )}
            </button>
          )
        })}
      </div>
    </div>
  )
}

function DayPage({
  date,
  jobs,
  isToday,
  dateLocale,
  summary,
  showAssignee,
  users,
  withNav = false,
  onPrev,
  onNext,
  onOpenJob,
  onToggleComplete,
  onAddJob,
  formatPrice,
  formatDuration,
  arrivals = {},
}: {
  date: Date
  jobs: AgendaJob[] | null
  isToday: boolean
  dateLocale: string
  summary: string
  showAssignee: boolean
  users: AgendaUser[]
  withNav?: boolean
  onPrev: () => void
  onNext: () => void
  onOpenJob: (job: AgendaJob) => void
  onToggleComplete: (job: AgendaJob) => void
  onAddJob: () => void
  formatPrice: (n: number) => string
  formatDuration: (minutes: number) => string
  arrivals?: Record<string, string>
}) {
  const { t } = useAppI18n()
  return (
    <div className={`px-4 pt-4 ${withNav ? 'min-h-[60vh]' : 'pb-4'}`}>
      <PeriodHeader
        eyebrow={isToday ? t('app.jobsPage.today') : date.toLocaleDateString(dateLocale, { weekday: 'long' })}
        title={date.toLocaleDateString(dateLocale, isToday ? { weekday: 'long', day: 'numeric', month: 'long' } : { day: 'numeric', month: 'long' })}
        summary={summary}
        withNav={withNav}
        onPrev={onPrev}
        onNext={onNext}
        prevLabel={t('app.schedule.prevDay', 'Previous day')}
        nextLabel={t('app.schedule.nextDay', 'Next day')}
      />

      <div className="mt-3">
        {jobs == null ? (
          <div className="space-y-4 pt-2">
            {[0, 1, 2].map(i => (
              <div key={i} className="flex gap-3">
                <div className="h-4 w-10 animate-pulse rounded bg-gray-200/70" />
                <div className="flex-1 space-y-2">
                  <div className="h-4 w-2/3 animate-pulse rounded bg-gray-200/70" />
                  <div className="h-3 w-1/2 animate-pulse rounded bg-gray-200/50" />
                </div>
              </div>
            ))}
          </div>
        ) : jobs.length === 0 ? (
          <div className={`flex flex-col items-center text-center ${withNav ? 'py-14' : 'py-6'}`}>
            <p className="text-sm font-semibold text-gray-900">{t('app.schedule.emptyTitle', 'Nothing planned')}</p>
            <p className="mt-1 text-xs text-gray-500">{t('app.schedule.emptyHint', 'Swipe to another day or add a job here.')}</p>
            <button
              type="button"
              onClick={onAddJob}
              className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-accent-500 px-4 py-2 text-sm font-semibold text-white shadow-sm shadow-accent-500/25 active:scale-95"
            >
              <PlusIcon className="h-4 w-4" />
              {t('app.schedule.addJob', 'Add job')}
            </button>
          </div>
        ) : (
          <ul className="divide-y divide-gray-900/[0.06]">
            {jobs.map(job => (
              <JobRow
                key={String(job.id)}
                job={job}
                eta={arrivals[String(job.id)]}
                assignee={showAssignee ? users.find(u => Number(u.id) === Number(job.assigned_user_id))?.first_name : undefined}
                onOpen={() => onOpenJob(job)}
                onToggle={() => onToggleComplete(job)}
                formatPrice={formatPrice}
                formatDuration={formatDuration}
              />
            ))}
            <li>
              <button
                type="button"
                onClick={onAddJob}
                className="flex w-full items-center gap-3 py-3.5 text-sm font-semibold text-accent-700"
              >
                <span className="w-12 flex-shrink-0" />
                <PlusIcon className="h-4 w-4" />
                {t('app.schedule.addJob', 'Add job')}
              </button>
            </li>
          </ul>
        )}
      </div>
    </div>
  )
}

function JobRow({
  job,
  eta,
  assignee,
  onOpen,
  onToggle,
  formatPrice,
  formatDuration,
}: {
  job: AgendaJob
  eta?: string
  assignee?: string
  onOpen: () => void
  onToggle: () => void
  formatPrice: (n: number) => string
  formatDuration: (minutes: number) => string
}) {
  const { t } = useAppI18n()
  const from = timeOf(job.scheduled_time_from)
  const to = timeOf(job.scheduled_time_to)
  const { done, cancelled, pending } = jobState(job)
  const address = [job.address, [job.zip_code, job.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')
  const mins = jobMinutes(job)
  const price = jobPrice(job)
  const agreed = from ? (to ? `${from}–${to}` : from) : ''
  const meta = [mins > 0 ? formatDuration(mins) : '', price > 0 ? formatPrice(price) : ''].filter(Boolean)

  return (
    <li className={`flex items-stretch gap-3 py-3.5 ${cancelled ? 'opacity-50' : ''}`}>
      <button type="button" onClick={onOpen} className="flex min-w-0 flex-1 items-stretch gap-3 text-left">
        <span className="w-12 flex-shrink-0 pt-0.5 text-right">
          {eta ? (
            <>
              <span className="block text-sm font-semibold tabular-nums text-gray-900">{eta}</span>
              <span className="block text-[10px] font-medium leading-tight text-gray-400">{t('app.schedule.etaShort', 'arrival')}</span>
            </>
          ) : from ? (
            <>
              <span className="block text-sm font-semibold tabular-nums text-gray-900">{from}</span>
              {to && <span className="block text-[11px] tabular-nums text-gray-400">{to}</span>}
            </>
          ) : (
            <span className="block text-[11px] font-medium leading-tight text-gray-400">{t('app.schedule.anyTime', 'Any time')}</span>
          )}
        </span>
        <span className={`w-[3px] flex-shrink-0 rounded-full ${barColor(job)}`} />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span className={`truncate text-[15px] font-semibold ${done ? 'text-gray-400 line-through decoration-gray-300' : 'text-gray-900'}`}>
              {jobName(job, t('app.jobsPage.client'))}
            </span>
            {pending && (
              <span className="flex-shrink-0 rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                {t('app.pipeline.toConfirm', 'Accepted')}
              </span>
            )}
            {cancelled && (
              <span className="flex-shrink-0 rounded-full bg-red-50 px-1.5 py-0.5 text-[10px] font-semibold text-red-600">
                {t('app.jobsPage.cancelled')}
              </span>
            )}
          </span>
          {address && <span className="mt-0.5 block truncate text-[13px] text-gray-500">{address}</span>}
          {(meta.length > 0 || assignee || (eta && agreed)) && (
            <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-gray-400">
              {meta.length > 0 && <span className="truncate">{meta.join(' · ')}</span>}
              {eta && agreed && (
                <span
                  className="flex-shrink-0 rounded border border-gray-200 px-1 text-[10px] font-medium tabular-nums leading-4 text-gray-500"
                  title={t('app.schedule.agreedTime', 'Agreed time')}
                >
                  {agreed}
                </span>
              )}
              {assignee && <span className="truncate">· {assignee}</span>}
            </span>
          )}
        </span>
      </button>
      {!cancelled && !pending && (
        <button
          type="button"
          onClick={onToggle}
          className="flex h-11 w-11 flex-shrink-0 items-center justify-center self-center"
          aria-label={done ? t('app.jobsPage.markNotCompleted') : t('app.jobsPage.markCompleted')}
        >
          <span
            className={`flex h-6 w-6 items-center justify-center rounded-full border-2 transition-colors ${
              done ? 'border-accent-500 bg-accent-500 text-white' : 'border-gray-300 text-transparent'
            }`}
          >
            <CheckIcon className="h-3.5 w-3.5" strokeWidth={3} />
          </span>
        </button>
      )}
    </li>
  )
}
