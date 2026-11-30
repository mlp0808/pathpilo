'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { ChevronRightIcon, ClockIcon, MapIcon, PlusIcon, XMarkIcon } from '@heroicons/react/24/outline'
import { useAppI18n } from '../I18nProvider'
import { formatMoney } from '../../config/countryRules'
import { useCompanyCountryCode } from '../../hooks/useCompanyCountryCode'

export type UpcomingJob = {
  id: number
  status: string
  title: string | null
  value: number
  minutes: number
  date: string | null
  time_from: string | null
  time_to: string | null
  eta?: string | null
  assigned_user_id: number | null
  assigned_name: string | null
  services: string[]
}

export type DayLoad = { date: string; jobs: number; workers: number; minutes: number }

export type VisitCalendarData = {
  start: string
  today: string
  days: number
  jobs: UpcomingJob[]
  load: DayLoad[]
}

function parseYmd(s: string) {
  return new Date(`${s.slice(0, 10)}T12:00:00`)
}

function ymd(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function initials(name: string | null) {
  if (!name) return '?'
  const parts = name.trim().split(/\s+/)
  return ((parts[0]?.[0] || '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase()
}

function useLabels() {
  const { t, locale } = useAppI18n()
  const dateLocale = locale === 'da' ? 'da-DK' : 'en-GB'
  const minutesLabel = (m: number) => {
    const v = Math.round(m)
    if (v < 60) return t('app.duration.minShort', '{n} min').replace('{n}', String(v))
    const h = t('app.duration.hShort', '{n} h').replace('{n}', String(Math.floor(v / 60)))
    return v % 60 ? `${h} ${t('app.duration.minShort', '{n} min').replace('{n}', String(v % 60))}` : h
  }
  const agreed = (job: UpcomingJob) => (job.time_from ? `${job.time_from}${job.time_to ? `–${job.time_to}` : ''}` : null)
  const arrival = (job: UpcomingJob) =>
    job.eta
      ? t('app.clientUpcoming.arrives', 'Arrives ~{time}').replace('{time}', job.eta)
      : agreed(job) || t('app.schedule.anyTime', 'Any time')
  return { t, dateLocale, minutesLabel, agreed, arrival }
}

function AgreedBadge({ job }: { job: UpcomingJob }) {
  const { t, agreed } = useLabels()
  const a = agreed(job)
  if (!a || !job.eta) return null
  return (
    <span
      title={t('app.clientUpcoming.agreedHint', 'Time agreed with the client')}
      className="inline-flex items-center rounded border border-gray-200 bg-white px-1 py-px text-[10px] font-medium tabular-nums leading-tight text-gray-500"
    >
      {a}
    </span>
  )
}

/** Next visit as the lead entity, the following ones as compact rows. */
export function UpcomingList({
  upcoming,
  totalCount,
  allHref,
  emptyHint,
  dueLate,
  onOpenJob,
  onNewJob,
}: {
  upcoming: UpcomingJob[]
  totalCount: number
  allHref: string
  emptyHint: string | null
  dueLate: boolean
  onOpenJob: (id: number) => void
  onNewJob: () => void
}) {
  const { t, dateLocale, minutesLabel, arrival } = useLabels()
  const country = useCompanyCountryCode()
  const money = (n: number) => formatMoney(Number(n) || 0, country)
  const today = new Date()
  today.setHours(12, 0, 0, 0)
  const relative = (s: string) => {
    const diff = Math.round((parseYmd(s).getTime() - today.getTime()) / 86400000)
    if (diff === 0) return t('app.date.today')
    if (diff === 1) return t('app.date.tomorrow', 'Tomorrow')
    try {
      const rtf = new Intl.RelativeTimeFormat(dateLocale, { numeric: 'auto' })
      return diff < 14 ? rtf.format(diff, 'day') : rtf.format(Math.round(diff / 7), 'week')
    } catch {
      return ''
    }
  }

  const next = upcoming[0]
  const rest = upcoming.slice(1, 4)

  if (!next) {
    return (
      <div className="flex items-center gap-3 rounded-lg bg-gray-50 px-4 py-4 ring-1 ring-inset ring-gray-200/70">
        <div className="min-w-0 flex-1">
          <div className="text-[15px] font-semibold text-gray-900">{t('app.clientOverview.nothingBooked', 'Nothing booked')}</div>
          <div className={`text-[13px] ${dueLate ? 'font-medium text-amber-700' : 'text-gray-500'}`}>
            {emptyHint || t('app.clientOverview.nothingBookedHint', 'Book the next visit so it shows up in the plan.')}
          </div>
        </div>
        <button
          type="button"
          onClick={onNewJob}
          className="hidden h-9 items-center gap-1.5 rounded-lg bg-[#193434] px-3.5 text-sm font-semibold text-white hover:bg-[#244444] md:inline-flex"
        >
          <PlusIcon className="h-4 w-4" />
          {t('app.clientOverview.bookVisit', 'Book a visit')}
        </button>
      </div>
    )
  }

  const nd = next.date ? parseYmd(next.date) : null
  return (
    <div className="space-y-1.5">
      <button
        type="button"
        onClick={() => onOpenJob(next.id)}
        className="group block w-full rounded-lg bg-gray-50 p-4 text-left ring-1 ring-inset ring-gray-200/70 transition-colors hover:bg-gray-100/80"
      >
        <div className="flex items-start gap-4">
          <div className="flex h-14 w-14 flex-shrink-0 flex-col items-center justify-center rounded-md bg-white leading-none ring-1 ring-gray-200">
            <span className="text-[10px] font-semibold uppercase text-accent-600">
              {nd ? nd.toLocaleDateString(dateLocale, { month: 'short' }).replace('.', '') : ''}
            </span>
            <span className="mt-0.5 text-xl font-bold tabular-nums text-gray-900">{nd ? nd.getDate() : '—'}</span>
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-accent-700">
                {t('app.clientOverview.nextVisit', 'Next visit')}
                {next.date ? ` · ${relative(next.date)}` : ''}
              </span>
              {next.value > 0 && <span className="text-sm font-semibold tabular-nums text-gray-900">{money(next.value)}</span>}
            </div>
            <div className="mt-0.5 text-[17px] font-semibold text-gray-900 first-letter:uppercase">
              {nd ? nd.toLocaleDateString(dateLocale, { weekday: 'long', day: 'numeric', month: 'long' }) : '—'}
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-gray-600">
              <span className="inline-flex items-center gap-1.5">
                <ClockIcon className="h-4 w-4 text-gray-400" />
                <span className="font-medium text-gray-800">{arrival(next)}</span>
                <AgreedBadge job={next} />
              </span>
              {next.minutes > 0 && <span className="text-gray-500">{minutesLabel(next.minutes)}</span>}
              {next.assigned_name && (
                <span className="inline-flex items-center gap-1.5">
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-white text-[9px] font-bold text-gray-600 ring-1 ring-gray-200">
                    {initials(next.assigned_name)}
                  </span>
                  {next.assigned_name}
                </span>
              )}
            </div>
            {next.services.length > 0 && <p className="mt-1.5 truncate text-[13px] text-gray-500">{next.services.join(', ')}</p>}
          </div>
        </div>
      </button>

      {rest.map((job) => {
        const d = job.date ? parseYmd(job.date) : null
        return (
          <button
            key={job.id}
            type="button"
            onClick={() => onOpenJob(job.id)}
            className="flex w-full items-center gap-3 rounded-md bg-gray-50 px-3 py-2 text-left ring-1 ring-inset ring-gray-200/60 transition-colors hover:bg-gray-100/80"
          >
            <span className="w-14 flex-shrink-0 text-[13px] font-semibold tabular-nums text-gray-900 first-letter:uppercase">
              {d ? d.toLocaleDateString(dateLocale, { weekday: 'short', day: 'numeric' }).replace('.', '') : '—'}
            </span>
            <span className="min-w-0 flex-1 truncate text-[13px] text-gray-600">{job.services.join(', ') || job.title}</span>
            <span className="flex flex-shrink-0 items-center gap-1.5 text-xs tabular-nums text-gray-500">
              {job.eta ? `~${job.eta}` : arrival(job)}
              <span className="hidden sm:contents">
                <AgreedBadge job={job} />
              </span>
            </span>
          </button>
        )
      })}

      <Link
        href={allHref}
        className="flex items-center justify-between rounded-md px-3 py-1.5 text-xs font-semibold text-gray-500 hover:text-gray-900"
      >
        {t('app.clientOverview.allUpcoming', 'All booked visits ({n})').replace('{n}', String(Math.max(totalCount, upcoming.length)))}
        <ChevronRightIcon className="h-4 w-4" />
      </Link>
    </div>
  )
}

/** 5-week grid: green days have a visit for this client. Hover (desktop) or tap (touch) for the day. */
export function VisitCalendar({
  data,
  allowedWeekdays,
  routeHref,
  onOpenJob,
  onNewJob,
}: {
  data: VisitCalendarData
  allowedWeekdays: number[]
  routeHref: (job: UpcomingJob) => string | null
  onOpenJob: (id: number) => void
  onNewJob: (date: string) => void
}) {
  const { t, dateLocale } = useLabels()
  const [active, setActive] = useState<{ date: string; pinned: boolean; touch: boolean } | null>(null)
  const [anchor, setAnchor] = useState<DOMRect | null>(null)
  const closeTimer = useRef<number | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)

  const days = useMemo(() => {
    const start = parseYmd(data.start)
    return Array.from({ length: data.days }, (_, i) => {
      const d = new Date(start)
      d.setDate(start.getDate() + i)
      return ymd(d)
    })
  }, [data.start, data.days])

  const jobsByDate = useMemo(() => {
    const m = new Map<string, UpcomingJob[]>()
    for (const j of data.jobs) {
      if (!j.date) continue
      const k = j.date.slice(0, 10)
      if (!m.has(k)) m.set(k, [])
      m.get(k)!.push(j)
    }
    return m
  }, [data.jobs])
  const loadByDate = useMemo(() => new Map(data.load.map((l) => [l.date, l])), [data.load])
  const maxMinutes = Math.max(60, ...data.load.map((l) => l.minutes))

  const weekdayLabels = useMemo(
    () => Array.from({ length: 7 }, (_, i) => new Date(2024, 0, 1 + i).toLocaleDateString(dateLocale, { weekday: 'narrow' })),
    [dateLocale],
  )
  const first = parseYmd(days[0])
  const last = parseYmd(days[days.length - 1])
  const monthLabel = (d: Date) => d.toLocaleDateString(dateLocale, { month: 'short' }).replace('.', '')
  const rangeLabel =
    first.getMonth() === last.getMonth() ? monthLabel(first) : `${monthLabel(first)} – ${monthLabel(last)}`

  const cancelClose = () => {
    if (closeTimer.current) window.clearTimeout(closeTimer.current)
    closeTimer.current = null
  }
  const scheduleClose = () => {
    cancelClose()
    closeTimer.current = window.setTimeout(() => setActive((a) => (a?.pinned ? a : null)), 160)
  }
  useEffect(() => cancelClose, [])

  useEffect(() => {
    if (!active?.pinned) return
    const onDoc = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setActive(null)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setActive(null)
    document.addEventListener('mousedown', onDoc)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDoc)
      document.removeEventListener('keydown', onKey)
    }
  }, [active?.pinned])

  const visitCount = data.jobs.filter((j) => j.date && j.date.slice(0, 10) >= data.today).length

  const dayCard = (date: string) => {
    const jobs = jobsByDate.get(date) || []
    const load = loadByDate.get(date)
    const d = parseYmd(date)
    const isPast = date < data.today
    const allowed = allowedWeekdays.length === 0 || allowedWeekdays.includes(d.getDay())
    const pct = load ? Math.min(100, Math.round((load.minutes / maxMinutes) * 100)) : 0
    return (
      <div className="w-[260px] rounded-lg border border-gray-200 bg-white p-3 text-left shadow-xl">
        <div className="flex items-start justify-between gap-2">
          <div className="text-[13px] font-semibold text-gray-900 first-letter:uppercase">
            {d.toLocaleDateString(dateLocale, { weekday: 'long', day: 'numeric', month: 'long' })}
          </div>
          {active?.touch && (
            <button type="button" onClick={() => setActive(null)} className="-mr-1 -mt-1 p-1 text-gray-400 hover:text-gray-700" aria-label={t('app.common.close', 'Close')}>
              <XMarkIcon className="h-4 w-4" />
            </button>
          )}
        </div>
        <div className="mt-2">
          <div className="flex items-baseline justify-between text-[11px] text-gray-500">
            <span>{t('app.clientUpcoming.teamDay', 'Team that day')}</span>
            <span className="tabular-nums">
              {load
                ? t('app.clientUpcoming.loadLine', '{jobs} jobs · {people} people').replace('{jobs}', String(load.jobs)).replace('{people}', String(load.workers))
                : t('app.clientUpcoming.loadNone', 'Nothing booked')}
            </span>
          </div>
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-gray-100">
            <div
              className={`h-full rounded-full ${pct > 80 ? 'bg-amber-500' : 'bg-[#193434]'}`}
              style={{ width: `${load ? Math.max(4, pct) : 0}%` }}
            />
          </div>
          {!allowed && <p className="mt-1.5 text-[11px] font-medium text-amber-700">{t('app.clientUpcoming.notAllowed', 'Outside the days this client can be visited')}</p>}
        </div>

        {jobs.length > 0 && (
          <div className="mt-3 space-y-1.5">
            {jobs.map((job) => {
              const href = routeHref(job)
              return (
                <div key={job.id} className="rounded-md bg-gray-50 ring-1 ring-inset ring-gray-200/70">
                  <button type="button" onClick={() => onOpenJob(job.id)} className="block w-full px-2.5 py-2 text-left hover:bg-gray-100/70">
                    <div className="flex items-center gap-1.5 text-[13px] font-semibold text-gray-900">
                      {job.eta
                        ? t('app.clientUpcoming.arrives', 'Arrives ~{time}').replace('{time}', job.eta)
                        : job.time_from || t('app.schedule.anyTime', 'Any time')}
                      <AgreedBadge job={job} />
                      {job.status === 'completed' && (
                        <span className="ml-auto text-[10px] font-semibold uppercase text-accent-700">{t('app.jobsList.statusCompleted', 'Completed')}</span>
                      )}
                    </div>
                    <div className="mt-0.5 truncate text-xs text-gray-600">{job.services.join(', ') || job.title}</div>
                    {job.assigned_name && <div className="mt-0.5 text-[11px] text-gray-500">{job.assigned_name}</div>}
                  </button>
                  {href && (
                    <Link
                      href={href}
                      className="flex items-center gap-1.5 border-t border-gray-200/70 px-2.5 py-1.5 text-xs font-medium text-gray-600 hover:text-gray-900"
                    >
                      <MapIcon className="h-3.5 w-3.5" />
                      {t('app.clientUpcoming.viewRoute', 'View route')}
                    </Link>
                  )}
                </div>
              )
            })}
          </div>
        )}

        {!isPast && (
          <button
            type="button"
            onClick={() => {
              setActive(null)
              onNewJob(date)
            }}
            className="mt-3 flex h-8 w-full items-center justify-center gap-1.5 rounded-md bg-[#193434] text-xs font-semibold text-white hover:bg-[#244444]"
          >
            <PlusIcon className="h-3.5 w-3.5" strokeWidth={2.25} />
            {t('app.clientUpcoming.add', 'Add')}
          </button>
        )}
      </div>
    )
  }

  const cardPos = (() => {
    if (!active || active.touch || !anchor) return null
    const width = 260
    const left = Math.min(Math.max(8, anchor.left + anchor.width / 2 - width / 2), window.innerWidth - width - 8)
    const below = anchor.bottom + 8
    const openUp = below + 260 > window.innerHeight && anchor.top > 280
    return openUp ? { left, bottom: window.innerHeight - anchor.top + 8 } : { left, top: below }
  })()

  return (
    <div ref={rootRef} className="relative">
      <div className="mb-2 flex items-baseline justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">{rangeLabel}</span>
        <span className="text-[11px] text-gray-400">
          {(visitCount === 1 ? t('app.clientOverview.visitsCountOne', '1 visit') : t('app.clientOverview.visitsCount', '{n} visits')).replace(
            '{n}',
            String(visitCount),
          )}
        </span>
      </div>
      <div className="grid grid-cols-7 gap-1">
        {weekdayLabels.map((w, i) => (
          <span key={i} className="pb-0.5 text-center text-[10px] font-medium text-gray-400">
            {w}
          </span>
        ))}
        {days.map((date) => {
          const jobs = jobsByDate.get(date) || []
          const d = parseYmd(date)
          const isPast = date < data.today
          const isToday = date === data.today
          const allowed = allowedWeekdays.length === 0 || allowedWeekdays.includes(d.getDay())
          const done = jobs.length > 0 && jobs.every((j) => j.status === 'completed')
          const isActive = active?.date === date
          const tone = jobs.length
            ? done
              ? 'bg-accent-500/45 text-white'
              : 'bg-accent-500 text-white'
            : isPast
              ? 'bg-gray-50 text-gray-300'
              : allowed
                ? 'bg-gray-100 text-gray-400 hover:bg-gray-200'
                : 'bg-white text-gray-300 ring-1 ring-inset ring-gray-100'
          return (
            <button
              key={date}
              type="button"
              onPointerEnter={(e) => {
                if (e.pointerType !== 'mouse') return
                cancelClose()
                setAnchor((e.currentTarget as HTMLElement).getBoundingClientRect())
                setActive((a) => (a?.pinned && a.date !== date ? a : { date, pinned: a?.pinned && a.date === date ? true : false, touch: false }))
              }}
              onPointerLeave={(e) => e.pointerType === 'mouse' && scheduleClose()}
              onClick={(e) => {
                const touch = (e.nativeEvent as PointerEvent).pointerType ? (e.nativeEvent as PointerEvent).pointerType !== 'mouse' : false
                setAnchor((e.currentTarget as HTMLElement).getBoundingClientRect())
                setActive((a) => (a?.date === date && a.pinned ? null : { date, pinned: true, touch }))
              }}
              aria-label={d.toLocaleDateString(dateLocale, { weekday: 'long', day: 'numeric', month: 'long' })}
              className={`relative flex aspect-square items-center justify-center rounded-[4px] text-[10px] font-medium tabular-nums transition-colors ${tone} ${
                isToday ? 'ring-2 ring-[#193434] ring-offset-1' : ''
              } ${isActive ? 'outline outline-2 outline-offset-1 outline-gray-400' : ''}`}
            >
              {d.getDate()}
            </button>
          )
        })}
      </div>

      {active && active.touch && <div className="mt-3 flex justify-center [&>div]:w-full">{dayCard(active.date)}</div>}

      {active && cardPos && (
        <div
          className="fixed z-[60] animate-pop"
          style={cardPos}
          onPointerEnter={cancelClose}
          onPointerLeave={(e) => e.pointerType === 'mouse' && scheduleClose()}
        >
          {dayCard(active.date)}
        </div>
      )}
    </div>
  )
}
