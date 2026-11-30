'use client'

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowRightIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  MapIcon,
  PlusIcon,
  UserGroupIcon,
  XMarkIcon,
} from '@heroicons/react/24/outline'
import { apiUrl } from '../../utils/api'
import {
  LOAD_LEGEND,
  LOAD_SWATCH,
  formatMinutes,
  loadLevel,
  workMinutesFor,
  type LoadLevel,
} from '../schedule/loadScale'

type CalUser = { id: number; first_name?: string; last_name?: string }
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type CalJob = any
type Selection = number | 'all'

const WEEKS = 5
const STORAGE_KEY = 'vevago_dash_cal_user'

function ymd(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function parseYmd(s: string) {
  const [y, m, d] = s.substring(0, 10).split('-').map(Number)
  return new Date(y, (m || 1) - 1, d || 1)
}

function jobMinutes(job: CalJob) {
  const n = parseFloat(String(job.estimated_duration ?? job.total_duration ?? ''))
  return Number.isFinite(n) ? n : 0
}

function jobName(job: CalJob) {
  return [job.name || job.first_name, job.last_name].filter(Boolean).join(' ') || 'Client'
}

function userName(u: CalUser) {
  return [u.first_name, u.last_name].filter(Boolean).join(' ') || `#${u.id}`
}

function initials(name: string) {
  const parts = name.trim().split(/\s+/)
  return ((parts[0]?.[0] || '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase() || '?'
}

const LEVEL_TEXT: Record<LoadLevel, string> = {
  off: 'Day off',
  free: 'Nothing booked',
  light: 'Plenty of room',
  steady: 'Steady day',
  busy: 'Nearly full',
  over: 'Overbooked',
}

const LEVEL_CHIP: Record<LoadLevel, string> = {
  off: 'bg-gray-100 text-gray-500',
  free: 'bg-gray-100 text-gray-600',
  light: 'bg-accent-50 text-accent-700',
  steady: 'bg-accent-50 text-accent-700',
  busy: 'bg-accent-600 text-white',
  over: 'bg-amber-100 text-amber-800',
}

interface DayInfo {
  date: string
  jobs: CalJob[]
  minutes: number
  capacity: number
  level: LoadLevel
}

/**
 * Five weeks from this Monday, one square per day coloured by how booked the
 * chosen person (or the whole team) is. Hover on desktop, tap on touch.
 */
export default function TeamCalendar({
  base,
  currentUserId,
  refreshKey,
  onOpenJob,
  onAddJob,
}: {
  base: string
  currentUserId?: number | null
  refreshKey?: unknown
  onOpenJob: (job: CalJob) => void
  onAddJob: (date: string, userId: number | null) => void
}) {
  const [users, setUsers] = useState<CalUser[]>([])
  const [jobs, setJobs] = useState<CalJob[]>([])
  const [arrivals, setArrivals] = useState<Record<string, string>>({})
  const [hours, setHours] = useState<Record<number, Record<string, unknown>>>({})
  const [selected, setSelected] = useState<Selection | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [active, setActive] = useState<{ date: string; pinned: boolean; touch: boolean } | null>(null)
  const [anchor, setAnchor] = useState<DOMRect | null>(null)
  const closeTimer = useRef<number | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const pickerRef = useRef<HTMLDivElement>(null)

  const { today, days } = useMemo(() => {
    const now = new Date()
    const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7))
    const list = Array.from({ length: WEEKS * 7 }, (_, i) => {
      const d = new Date(monday)
      d.setDate(monday.getDate() + i)
      return ymd(d)
    })
    return { today: ymd(now), days: list }
  }, [])

  useEffect(() => {
    let alive = true
    const token = localStorage.getItem('token')
    const headers = { Authorization: `Bearer ${token}` }
    const range = `start_date=${days[0]}&end_date=${days[days.length - 1]}`
    ;(async () => {
      try {
        const [uRes, jRes, aRes] = await Promise.all([
          fetch(apiUrl('/users'), { headers }),
          fetch(apiUrl(`/jobs?${range}`), { headers }),
          fetch(apiUrl(`/jobs/arrivals?${range}`), { headers }).catch(() => null),
        ])
        const uData = await uRes.json().catch(() => ({}))
        const jData = await jRes.json().catch(() => ({}))
        const aData = aRes && aRes.ok ? await aRes.json().catch(() => null) : null
        if (!alive) return
        const list: CalUser[] = uRes.ok ? uData.users || [] : []
        setUsers(list)
        setJobs(
          (jRes.ok ? jData.jobs || [] : []).filter((j: CalJob) => {
            const s = String(j.status || '').toLowerCase()
            return j.scheduled_date && s !== 'deleted' && s !== 'cancelled'
          }),
        )
        setArrivals(aData?.arrivals || {})
        const rows = await Promise.all(
          list.map((u) =>
            fetch(apiUrl(`/work-hours/${u.id}`), { headers })
              .then((r) => (r.ok ? r.json() : null))
              .then((d) => [u.id, d?.workHours || null] as const)
              .catch(() => [u.id, null] as const),
          ),
        )
        if (!alive) return
        setHours(Object.fromEntries(rows.filter(([, row]) => row)) as Record<number, Record<string, unknown>>)
      } finally {
        if (alive) setLoaded(true)
      }
    })()
    return () => {
      alive = false
    }
  }, [days, refreshKey])

  // Saved choice, then the signed-in person if they have work booked, then the whole team.
  useEffect(() => {
    if (selected !== null || !loaded) return
    if (users.length === 1) return setSelected(users[0].id)
    const saved = typeof window !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null
    if (saved === 'all') return setSelected('all')
    if (saved && users.some((u) => String(u.id) === saved)) return setSelected(Number(saved))
    const mine = currentUserId != null && jobs.some((j) => Number(j.assigned_user_id) === Number(currentUserId))
    setSelected(mine ? Number(currentUserId) : users.length > 1 ? 'all' : users[0]?.id ?? 'all')
  }, [loaded, users, jobs, currentUserId, selected])

  const choose = useCallback((s: Selection) => {
    setSelected(s)
    setPickerOpen(false)
    setActive(null)
    try {
      localStorage.setItem(STORAGE_KEY, String(s))
    } catch {}
  }, [])

  const options: Selection[] = useMemo(() => (users.length > 1 ? ['all', ...users.map((u) => u.id)] : users.map((u) => u.id)), [users])
  const step = (dir: 1 | -1) => {
    if (!options.length || selected === null) return
    const i = Math.max(0, options.indexOf(selected))
    choose(options[(i + dir + options.length) % options.length])
  }

  const byDate: Map<string, DayInfo> = useMemo(() => {
    const map = new Map<string, DayInfo>()
    const sel = selected ?? 'all'
    const people = sel === 'all' ? users.map((u) => u.id) : [sel]
    for (const date of days) {
      const d = parseYmd(date)
      const capacity = people.reduce((sum, id) => sum + workMinutesFor(hours[id], d), 0)
      map.set(date, { date, jobs: [], minutes: 0, capacity, level: 'free' })
    }
    for (const j of jobs) {
      if (sel !== 'all' && Number(j.assigned_user_id) !== sel) continue
      const info = map.get(String(j.scheduled_date).substring(0, 10))
      if (!info) continue
      info.jobs.push(j)
      info.minutes += jobMinutes(j)
    }
    const clock = (j: CalJob) => arrivals[String(j.id)] || (j.time_from ? String(j.time_from).slice(0, 5) : '99:99')
    map.forEach((info) => {
      info.level = loadLevel(info.minutes, info.capacity)
      info.jobs.sort((a: CalJob, b: CalJob) => clock(a).localeCompare(clock(b)))
    })
    return map
  }, [days, jobs, users, hours, selected, arrivals])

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
    if (!active?.pinned && !pickerOpen) return
    const onDoc = (e: MouseEvent) => {
      const t = e.target as Node
      if (pickerOpen && pickerRef.current && !pickerRef.current.contains(t)) setPickerOpen(false)
      if (active?.pinned && rootRef.current && !rootRef.current.contains(t)) setActive(null)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setActive(null)
      setPickerOpen(false)
    }
    document.addEventListener('mousedown', onDoc)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDoc)
      document.removeEventListener('keydown', onKey)
    }
  }, [active?.pinned, pickerOpen])

  const selectedUser = typeof selected === 'number' ? users.find((u) => u.id === selected) : null
  const selectedLabel = selectedUser ? userName(selectedUser) : 'Whole team'
  const calendarHref = `${base}/jobs?view=month&user=${selected ?? 'all'}`

  const routeHref = (date: string) => {
    const back = encodeURIComponent(`${base}/dashboard`)
    return typeof selected === 'number'
      ? `${base}/map?focus=route&date=${date}&userId=${selected}&back=${back}`
      : `${base}/map?focus=day&date=${date}&back=${back}`
  }

  const weekdayLabels = useMemo(
    () => Array.from({ length: 7 }, (_, i) => new Date(2024, 0, 1 + i).toLocaleDateString('en-GB', { weekday: 'narrow' })),
    [],
  )
  const dayCard = (date: string) => {
    const info = byDate.get(date)
    if (!info) return null
    const d = parseYmd(date)
    const isPast = date < today
    const shown = info.jobs.slice(0, 4)
    const pct = info.capacity > 0 ? Math.round((info.minutes / info.capacity) * 100) : null
    return (
      <div className="w-[272px] rounded-xl border border-gray-200 bg-white p-3 text-left shadow-xl">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[13px] font-semibold text-gray-900">
              {d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}
            </p>
            <p className="truncate text-[11px] text-gray-500">{selectedLabel}</p>
          </div>
          <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${LEVEL_CHIP[info.level]}`}>
            {info.level === 'over' && info.capacity <= 0 ? 'Booked on a day off' : LEVEL_TEXT[info.level]}
          </span>
          {active?.touch && (
            <button type="button" onClick={() => setActive(null)} className="-mr-1 -mt-1 p-1 text-gray-400 hover:text-gray-700" aria-label="Close">
              <XMarkIcon className="h-4 w-4" />
            </button>
          )}
        </div>

        <p className="mt-2 text-xs tabular-nums text-gray-600">
          {info.jobs.length ? (
            <>
              <span className="font-semibold text-gray-900">{info.jobs.length === 1 ? '1 visit' : `${info.jobs.length} visits`}</span>
              {' · '}
              {formatMinutes(info.minutes)}
              {info.capacity > 0 && <> of {formatMinutes(info.capacity)}</>}
              {pct != null && <span className="text-gray-400"> · {pct}%</span>}
            </>
          ) : info.capacity > 0 ? (
            <>{formatMinutes(info.capacity)} free to book</>
          ) : (
            <>No working hours set for this day</>
          )}
        </p>

        {shown.length > 0 && (
          <div className="mt-2.5 space-y-1">
            {shown.map((job) => {
              const eta = arrivals[String(job.id)]
              const agreed = job.time_from ? String(job.time_from).slice(0, 5) : ''
              const done = job.status === 'completed' || job.status === 'sub_completed'
              return (
                <button
                  key={job.id}
                  type="button"
                  onClick={() => {
                    setActive(null)
                    onOpenJob(job)
                  }}
                  className="flex w-full items-center gap-2 rounded-md bg-gray-50 px-2 py-1.5 text-left ring-1 ring-inset ring-gray-200/70 transition-colors hover:bg-gray-100"
                >
                  <span className="w-11 shrink-0 text-[11px] font-semibold tabular-nums text-gray-900">
                    {eta ? `~${eta}` : agreed || '—'}
                  </span>
                  <span className={`min-w-0 flex-1 truncate text-xs ${done ? 'text-gray-400 line-through' : 'text-gray-700'}`}>{jobName(job)}</span>
                  {done ? (
                    <CheckIcon className="h-3.5 w-3.5 shrink-0 text-accent-600" strokeWidth={2.5} />
                  ) : (
                    <span className="shrink-0 text-[10px] tabular-nums text-gray-400">{formatMinutes(jobMinutes(job))}</span>
                  )}
                </button>
              )
            })}
            {info.jobs.length > shown.length && (
              <Link href={`${base}/jobs?date=${date}`} className="block px-2 pt-0.5 text-[11px] font-medium text-gray-500 hover:text-gray-900">
                +{info.jobs.length - shown.length} more
              </Link>
            )}
          </div>
        )}

        <div className="mt-3 flex gap-1.5">
          {info.jobs.length > 0 && (
            <Link
              href={routeHref(date)}
              className="flex h-8 flex-1 items-center justify-center gap-1.5 rounded-md border border-gray-200 text-xs font-semibold text-gray-700 hover:bg-gray-50"
            >
              <MapIcon className="h-3.5 w-3.5" />
              View route
            </Link>
          )}
          {!isPast && (
            <button
              type="button"
              onClick={() => {
                setActive(null)
                onAddJob(date, typeof selected === 'number' ? selected : null)
              }}
              className="flex h-8 flex-1 items-center justify-center gap-1.5 rounded-md bg-[#193434] text-xs font-semibold text-white hover:bg-[#244444]"
            >
              <PlusIcon className="h-3.5 w-3.5" strokeWidth={2.25} />
              Add
            </button>
          )}
        </div>
      </div>
    )
  }

  const inlineCard = !!active?.touch && typeof window !== 'undefined' && window.innerWidth < 640

  const cardPos = (() => {
    if (!active || inlineCard || !anchor) return null
    const width = 272
    const left = Math.min(Math.max(8, anchor.left + anchor.width / 2 - width / 2), window.innerWidth - width - 8)
    const below = anchor.bottom + 8
    const openUp = below + 300 > window.innerHeight && anchor.top > 320
    return openUp ? { left, bottom: window.innerHeight - anchor.top + 8 } : { left, top: below }
  })()

  const shortLabel = selectedUser ? selectedUser.first_name || selectedLabel : 'Team'
  const many = options.length > 1

  return (
    <div ref={rootRef} className="relative">
      <div ref={pickerRef} className="relative">
        <div className="flex h-7 items-center gap-0.5">
          {many && (
            <button
              type="button"
              onClick={() => step(-1)}
              className="flex h-7 w-6 shrink-0 items-center justify-center rounded-md text-gray-400 hover:bg-gray-100 hover:text-gray-900"
              aria-label="Previous person"
            >
              <ChevronLeftIcon className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => many && setPickerOpen((v) => !v)}
            title={selectedLabel}
            className={`flex h-7 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-md px-1 ${many ? 'hover:bg-gray-100' : 'cursor-default'}`}
            aria-haspopup="listbox"
            aria-expanded={pickerOpen}
          >
            {selectedUser ? (
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#193434] text-[8px] font-bold text-white">
                {initials(selectedLabel)}
              </span>
            ) : (
              <UserGroupIcon className="h-4 w-4 shrink-0 text-gray-500" />
            )}
            <span className="truncate text-xs font-semibold text-gray-900">{selected === null ? '…' : shortLabel}</span>
            {many && <ChevronDownIcon className="h-3 w-3 shrink-0 text-gray-400" />}
          </button>
          {many && (
            <button
              type="button"
              onClick={() => step(1)}
              className="flex h-7 w-6 shrink-0 items-center justify-center rounded-md text-gray-400 hover:bg-gray-100 hover:text-gray-900"
              aria-label="Next person"
            >
              <ChevronRightIcon className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {pickerOpen && (
          <div role="listbox" className="absolute right-0 top-full z-30 mt-1 max-h-72 w-56 overflow-y-auto rounded-lg border border-gray-200 bg-white p-1 shadow-xl animate-pop">
            {options.map((opt) => {
              const u = typeof opt === 'number' ? users.find((x) => x.id === opt) : null
              const label = u ? userName(u) : 'Whole team'
              const isSel = opt === selected
              return (
                <button
                  key={String(opt)}
                  type="button"
                  role="option"
                  aria-selected={isSel}
                  onClick={() => choose(opt)}
                  className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-[13px] ${isSel ? 'bg-gray-100 font-semibold text-gray-900' : 'text-gray-700 hover:bg-gray-50'}`}
                >
                  {u ? (
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#193434] text-[9px] font-bold text-white">{initials(label)}</span>
                  ) : (
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-gray-100 text-gray-600">
                      <UserGroupIcon className="h-3.5 w-3.5" />
                    </span>
                  )}
                  <span className="min-w-0 flex-1 truncate">{label}</span>
                  {isSel && <CheckIcon className="h-4 w-4 shrink-0 text-gray-900" />}
                </button>
              )
            })}
          </div>
        )}
      </div>

      <div className={`mt-1.5 grid grid-cols-7 gap-[3px] transition-opacity ${loaded && selected !== null ? '' : 'opacity-40'}`}>
        {weekdayLabels.map((w, i) => (
          <span key={i} className="text-center text-[9px] font-medium leading-3 text-gray-400">
            {w}
          </span>
        ))}
        {days.map((date) => {
          const info = byDate.get(date)
          const d = parseYmd(date)
          const isPast = date < today
          const isToday = date === today
          const level = info?.level ?? 'free'
          return (
            <button
              key={date}
              type="button"
              onPointerEnter={(e) => {
                if (e.pointerType !== 'mouse') return
                cancelClose()
                setAnchor((e.currentTarget as HTMLElement).getBoundingClientRect())
                setActive((a) => (a?.pinned && a.date !== date ? a : { date, pinned: !!(a?.pinned && a.date === date), touch: false }))
              }}
              onPointerLeave={(e) => e.pointerType === 'mouse' && scheduleClose()}
              onClick={(e) => {
                const pt = (e.nativeEvent as PointerEvent).pointerType
                const touch = pt ? pt !== 'mouse' : false
                setAnchor((e.currentTarget as HTMLElement).getBoundingClientRect())
                setActive((a) => (a?.date === date && a.pinned ? null : { date, pinned: true, touch }))
              }}
              aria-label={d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}
              className={`relative flex h-7 items-center justify-center rounded-[4px] text-[9px] font-semibold tabular-nums transition-[transform,opacity] hover:z-10 hover:scale-110 sm:h-auto sm:aspect-square ${LOAD_SWATCH[level]} ${
                isPast ? 'opacity-40' : ''
              } ${isToday ? 'ring-[1.5px] ring-[#193434] ring-offset-1' : ''} ${active?.date === date ? 'z-10 scale-110 shadow-md' : ''}`}
            >
              {d.getDate()}
            </button>
          )
        })}
      </div>

      <div className="mt-2 flex items-center justify-between gap-2">
        <span className="flex items-center gap-[3px]" aria-hidden>
          {LOAD_LEGEND.map((l) => (
            <span key={l} className={`h-2 w-2 rounded-[2px] ${LOAD_SWATCH[l]}`} title={LEVEL_TEXT[l]} />
          ))}
        </span>
        <Link href={calendarHref} className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-gray-500 hover:text-gray-900">
          Calendar
          <ArrowRightIcon className="h-3 w-3" />
        </Link>
      </div>

      {active && inlineCard && <div className="mt-3 flex justify-center [&>div]:w-full">{dayCard(active.date)}</div>}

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
