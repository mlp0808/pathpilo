'use client'

/**
 * Week as a stack of horizontal day timelines. Every job and the drive before
 * it is a tile whose length is its duration, laid out from the employee's
 * work-day start. With the whole team selected each day lists one lane per
 * person, so gaps (free time) and overtime are visible at a glance.
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowRightIcon,
  BoltIcon,
  ClockIcon,
  ExclamationTriangleIcon,
  MapIcon,
  PlusIcon,
  SparklesIcon,
  TruckIcon,
  UserMinusIcon,
} from '@heroicons/react/24/outline'
import { apiUrl } from '../../utils/api'
import { useAppI18n } from '../I18nProvider'
import { formatMinutes } from './loadScale'

type TLUser = { id: number; first_name?: string; last_name?: string }
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type TLJob = any
type TLAppt = {
  id: number
  user_id: number
  title: string
  category?: string
  time_mode: 'span' | 'hours' | 'all_day'
  start_time: string | null
  end_time: string | null
  hours_off: number | null
  status: 'requested' | 'approved' | 'declined'
}
type Leave = { leave_type: string; hours_off: number | null }

type SegKind = 'job' | 'drive' | 'break' | 'appt' | 'free'
interface Seg {
  key: string
  kind: SegKind
  from: number
  to: number
  job?: TLJob
  appt?: TLAppt
  conflict?: boolean
  next?: string
}
interface Lane {
  key: string
  date: string
  userId: number | null
  name: string
  start: number | null
  end: number | null
  capacity: number
  off: boolean
  offLabel: string
  segs: Seg[]
  visits: number
  jobMin: number
  driveMin: number
  breakMin: number
  freeMin: number
  overMin: number
  revenue: number
  conflicts: number
  unrouted: number
}
interface Insight {
  key: string
  tone: 'green' | 'amber' | 'rose' | 'slate'
  icon: typeof SparklesIcon
  text: string
  target: string
}

const WEEKDAY = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
const GUTTER = 188
const STORAGE_KEY = 'vevago_timeline_hide_off'

function ymd(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function toMin(v: unknown): number | null {
  const m = String(v ?? '').match(/^(\d{1,2}):(\d{2})/)
  return m ? parseInt(m[1], 10) * 60 + parseInt(m[2], 10) : null
}

function clock(total: number) {
  const m = ((Math.round(total) % 1440) + 1440) % 1440
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}

function jobMinutes(job: TLJob) {
  const n = parseFloat(String(job.estimated_duration ?? job.total_duration ?? ''))
  return Number.isFinite(n) && n > 0 ? n : 0
}

function jobPrice(job: TLJob) {
  const est = parseFloat(String(job.estimated_price ?? ''))
  if (Number.isFinite(est) && est > 0) return est
  const tot = parseFloat(String(job.total_price ?? ''))
  return Number.isFinite(tot) && tot > 0 ? tot : 0
}

function jobName(job: TLJob, fallback: string) {
  return [job.name || job.first_name, job.last_name].filter(Boolean).join(' ') || fallback
}

function userName(u: TLUser) {
  return [u.first_name, u.last_name].filter(Boolean).join(' ') || `#${u.id}`
}

function initials(name: string) {
  const parts = name.trim().split(/\s+/)
  return ((parts[0]?.[0] || '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase() || '?'
}

/** Arrival outside the agreed window (10 min grace before, 30 min after a single time). */
function arrivalConflict(eta: number | null, job: TLJob) {
  if (eta == null) return false
  const from = toMin(job.scheduled_time_from)
  if (from == null) return false
  const to = toMin(job.scheduled_time_to)
  return eta < from - 10 || eta > (to ?? from + 30)
}

function buildLane(opts: {
  date: Date
  userId: number | null
  name: string
  jobs: TLJob[]
  appts: TLAppt[]
  hours: Record<string, unknown> | null
  leave: Leave | null
  arrivals: Record<string, string>
  legs: Record<string, number>
  routed: Set<string>
  t: (k: string, f: string) => string
}): Lane {
  const { date, userId, name, jobs, appts, hours, leave, arrivals, legs, routed, t } = opts
  const dateStr = ymd(date)
  const key = WEEKDAY[date.getDay()]
  const hoursNum = Number(hours?.[`${key}_hours`]) || 0
  const breakMin = Math.max(0, Number(hours?.[`${key}_break_minutes`]) || 0)
  let start: number | null = toMin(hours?.[`${key}_start`])
  let end: number | null = toMin(hours?.[`${key}_end`])
  if (userId == null) {
    start = null
    end = null
  } else if (hoursNum <= 0) {
    start = null
    end = null
  } else {
    if (start == null) start = 8 * 60
    if (end == null || end <= start) end = start + Math.round(hoursNum * 60) + breakMin
  }

  let off = start == null
  let offLabel = userId == null ? t('app.timeline.unassigned', 'Unassigned') : t('app.timeline.dayOff', 'Day off')
  if (leave && start != null && end != null) {
    const half = Math.round((end - start) / 2)
    if (leave.leave_type === 'full_day') {
      off = true
      offLabel = t('app.timeline.onLeave', 'On leave')
    } else if (leave.leave_type === 'half_day_morning') start += half
    else if (leave.leave_type === 'half_day_afternoon') end -= half
    else if (leave.leave_type === 'custom_hours' && leave.hours_off) end -= Math.round(leave.hours_off * 60)
  }

  const segs: Seg[] = []
  for (const a of appts) {
    if (a.time_mode === 'all_day' && a.status === 'approved') {
      off = true
      offLabel = a.title || t('app.timeline.away', 'Away')
    } else if (a.time_mode === 'span') {
      const s = toMin(a.start_time)
      const e = toMin(a.end_time)
      if (s != null && e != null && e > s) segs.push({ key: `a${a.id}`, kind: 'appt', from: s, to: e, appt: a })
    } else if (a.time_mode === 'hours' && a.hours_off && a.status === 'approved' && end != null) {
      end -= Math.round(a.hours_off * 60)
    }
  }

  const live = jobs.filter((j) => String(j.status || '').toLowerCase() !== 'cancelled')
  const withEta = live
    .map((j) => ({ j, eta: toMin(arrivals[String(j.id)]) }))
    .sort((a, b) => {
      if (a.eta != null && b.eta != null) return a.eta - b.eta
      if (a.eta != null) return -1
      if (b.eta != null) return 1
      return (toMin(a.j.scheduled_time_from) ?? 1e9) - (toMin(b.j.scheduled_time_from) ?? 1e9)
    })

  let cursor = start ?? 8 * 60
  let jobMin = 0
  let driveMin = 0
  let revenue = 0
  let conflicts = 0
  let unrouted = 0
  const jobSegs: Seg[] = []
  for (const { j, eta } of withEta) {
    const dur = Math.max(5, jobMinutes(j))
    let s: number
    if (eta != null) {
      s = eta
      const leg = Math.max(0, legs[String(j.id)] || 0)
      if (leg > 0) {
        segs.push({ key: `d${j.id}`, kind: 'drive', from: s - leg, to: s, next: jobName(j, '') })
        driveMin += leg
      }
    } else {
      const agreed = toMin(j.scheduled_time_from)
      s = Math.max(cursor, agreed ?? cursor)
    }
    const isRouted = routed.has(String(j.id))
    if (!isRouted && userId != null) unrouted++
    const conflict = isRouted && arrivalConflict(eta, j)
    if (conflict) conflicts++
    jobSegs.push({ key: `j${j.id}`, kind: 'job', from: s, to: s + dur, job: j, conflict })
    jobMin += dur
    revenue += jobPrice(j)
    cursor = Math.max(cursor, s + dur)
  }
  segs.push(...jobSegs)

  // Lunch goes into the first midday gap long enough for it.
  let breakPlaced = 0
  if (!off && start != null && end != null && breakMin > 0) {
    const busy = segs.map((s) => [s.from, s.to] as const).sort((a, b) => a[0] - b[0])
    let at = start
    const gaps: Array<[number, number]> = []
    for (const [f, tt] of busy) {
      if (f > at) gaps.push([at, Math.min(f, end)])
      at = Math.max(at, tt)
    }
    if (at < end) gaps.push([at, end])
    const fit = gaps.find(([f, tt]) => tt - Math.max(f, 690) >= breakMin && f < 14 * 60)
    if (fit) {
      const s = Math.max(fit[0], 690)
      segs.push({ key: 'break', kind: 'break', from: s, to: s + breakMin })
      breakPlaced = breakMin
    }
  }

  let freeMin = 0
  let overMin = 0
  if (!off && start != null && end != null) {
    const busy = segs.map((s) => [s.from, s.to] as const).sort((a, b) => a[0] - b[0])
    let at = start
    const pushFree = (f: number, tt: number) => {
      if (tt - f >= 10) {
        segs.push({ key: `f${f}`, kind: 'free', from: f, to: tt })
        freeMin += tt - f
      }
    }
    for (const [f, tt] of busy) {
      if (f > at) pushFree(at, Math.min(f, end))
      at = Math.max(at, tt)
      if (at >= end) break
    }
    if (at < end) pushFree(at, end)
    const lastEnd = Math.max(...segs.filter((s) => s.kind !== 'free').map((s) => s.to), 0)
    overMin = Math.max(0, lastEnd - end)
  } else if (jobSegs.length && userId != null) {
    overMin = jobMin + driveMin
  }

  segs.sort((a, b) => a.from - b.from)
  return {
    key: `${dateStr}|${userId ?? 'none'}`,
    date: dateStr,
    userId,
    name,
    start,
    end,
    capacity: start != null && end != null && !off ? Math.max(0, end - start - breakMin) : 0,
    off,
    offLabel,
    segs,
    visits: jobSegs.length,
    jobMin,
    driveMin,
    breakMin: breakPlaced,
    freeMin,
    overMin,
    revenue,
    conflicts,
    unrouted,
  }
}

export default function WeekTimeline({
  days,
  jobs,
  users,
  selectedUserId,
  appointmentsByDate,
  leaveByDate,
  refreshToken,
  dateLocale,
  formatPrice,
  onOpenJob,
  onAddJob,
  onPlanDay,
}: {
  days: Date[]
  jobs: TLJob[]
  users: TLUser[]
  selectedUserId: number | 'all'
  appointmentsByDate: Record<string, TLAppt[]>
  leaveByDate: Record<string, Leave>
  refreshToken?: unknown
  dateLocale: string
  formatPrice: (n: number) => string
  onOpenJob: (job: TLJob) => void
  onAddJob: (date: string, userId: number | null) => void
  onPlanDay: (date: string, userId: number | null) => void
}) {
  const { t: tr } = useAppI18n()
  const t = useCallback((k: string, f: string) => tr(k as never, f), [tr])
  const [arrivals, setArrivals] = useState<Record<string, string>>({})
  const [legs, setLegs] = useState<Record<string, number>>({})
  const [routed, setRouted] = useState<Set<string>>(() => new Set())
  const [hours, setHours] = useState<Record<number, Record<string, unknown>>>({})
  const [trackWidth, setTrackWidth] = useState(800)
  const [hover, setHover] = useState<{ lane: Lane; seg: Seg; x: number; y: number } | null>(null)
  const [flash, setFlash] = useState<string | null>(null)
  const [hideOff, setHideOff] = useState(true)
  const [now, setNow] = useState(() => new Date())
  const trackRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)

  const team = selectedUserId === 'all'
  const from = ymd(days[0])
  const to = ymd(days[days.length - 1])
  const todayStr = ymd(now)

  useEffect(() => {
    try {
      setHideOff(localStorage.getItem(STORAGE_KEY) !== '0')
    } catch {}
    const id = window.setInterval(() => setNow(new Date()), 60_000)
    return () => window.clearInterval(id)
  }, [])

  useEffect(() => {
    let alive = true
    const token = localStorage.getItem('token')
    fetch(apiUrl(`/jobs/arrivals?start_date=${from}&end_date=${to}`), { headers: { Authorization: `Bearer ${token}` } })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!alive || !d) return
        setArrivals(d.arrivals || {})
        setLegs(d.legs || {})
        setRouted(new Set((d.routed || []).map(String)))
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [from, to, refreshToken])

  const neededUsers = useMemo(
    () => (team ? users.map((u) => u.id) : typeof selectedUserId === 'number' ? [selectedUserId] : []),
    [team, users, selectedUserId],
  )
  useEffect(() => {
    const missing = neededUsers.filter((id) => !(id in hours))
    if (!missing.length) return
    let alive = true
    const token = localStorage.getItem('token')
    Promise.all(
      missing.map((id) =>
        fetch(apiUrl(`/work-hours/${id}`), { headers: { Authorization: `Bearer ${token}` } })
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => [id, d?.workHours || {}] as const)
          .catch(() => [id, {}] as const),
      ),
    ).then((rows) => {
      if (alive) setHours((prev) => ({ ...prev, ...Object.fromEntries(rows) }))
    })
    return () => {
      alive = false
    }
  }, [neededUsers, hours])

  useLayoutEffect(() => {
    const el = trackRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setTrackWidth(el.clientWidth || 800))
    ro.observe(el)
    setTrackWidth(el.clientWidth || 800)
    return () => ro.disconnect()
  }, [])

  const dayGroups = useMemo(() => {
    const byDateUser = new Map<string, TLJob[]>()
    for (const j of jobs) {
      const s = String(j.status || '').toLowerCase()
      if (!j.scheduled_date || s === 'deleted') continue
      const k = `${String(j.scheduled_date).substring(0, 10)}|${j.assigned_user_id ?? 'none'}`
      if (!byDateUser.has(k)) byDateUser.set(k, [])
      byDateUser.get(k)!.push(j)
    }
    const people: Array<{ id: number | null; name: string }> = team
      ? users.map((u) => ({ id: u.id, name: userName(u) }))
      : typeof selectedUserId === 'number'
        ? [{ id: selectedUserId, name: userName(users.find((u) => u.id === selectedUserId) || { id: selectedUserId }) }]
        : []

    return days.map((d) => {
      const dateStr = ymd(d)
      const appts = (appointmentsByDate[dateStr] || []).filter((a) => a.status !== 'declined')
      const lanes = people.map((p) =>
        buildLane({
          date: d,
          userId: p.id,
          name: p.name,
          jobs: byDateUser.get(`${dateStr}|${p.id}`) || [],
          appts: appts.filter((a) => Number(a.user_id) === p.id),
          hours: p.id != null ? hours[p.id] || null : null,
          leave: !team ? leaveByDate[dateStr] || null : null,
          arrivals,
          legs,
          routed,
          t,
        }),
      )
      const unassigned = byDateUser.get(`${dateStr}|none`) || []
      if (team && unassigned.length) {
        lanes.push(
          buildLane({ date: d, userId: null, name: t('app.timeline.unassigned', 'Unassigned'), jobs: unassigned, appts: [], hours: null, leave: null, arrivals, legs, routed, t }),
        )
      }
      lanes.sort((a, b) => Number(a.off && !a.visits) - Number(b.off && !b.visits))
      const anyWork = lanes.some((l) => !l.off || l.visits > 0)
      return { date: d, dateStr, lanes, anyWork }
    })
  }, [days, jobs, users, team, selectedUserId, appointmentsByDate, leaveByDate, hours, arrivals, legs, routed, t])

  const allLanes = useMemo(() => dayGroups.flatMap((g) => g.lanes), [dayGroups])

  const axis = useMemo(() => {
    let lo = Infinity
    let hi = -Infinity
    for (const l of allLanes) {
      if (l.start != null && !l.off) lo = Math.min(lo, l.start)
      if (l.end != null && !l.off) hi = Math.max(hi, l.end)
      for (const s of l.segs) {
        if (s.kind === 'free') continue
        lo = Math.min(lo, s.from)
        hi = Math.max(hi, s.to)
      }
    }
    if (!Number.isFinite(lo)) lo = 7 * 60
    if (!Number.isFinite(hi)) hi = 17 * 60
    lo = Math.floor(lo / 60) * 60
    hi = Math.ceil(hi / 60) * 60
    if (hi - lo < 8 * 60) hi = lo + 8 * 60
    return { lo: Math.max(0, lo), hi: Math.min(24 * 60, hi) }
  }, [allLanes])

  const span = axis.hi - axis.lo
  const pct = (m: number) => ((Math.min(Math.max(m, axis.lo), axis.hi) - axis.lo) / span) * 100
  const pxPerMin = trackWidth / span
  const hoursTicks = useMemo(() => {
    const out: number[] = []
    for (let h = axis.lo; h <= axis.hi; h += 60) out.push(h)
    return out
  }, [axis])

  const week = useMemo(() => {
    let visits = 0
    let jobMin = 0
    let driveMin = 0
    let freeMin = 0
    let capacity = 0
    let revenue = 0
    for (const l of allLanes) {
      visits += l.visits
      jobMin += l.jobMin
      driveMin += l.driveMin
      capacity += l.capacity
      revenue += l.revenue
      if (l.date >= todayStr) freeMin += l.freeMin
    }
    return {
      visits,
      jobMin,
      driveMin,
      freeMin,
      revenue,
      drivePct: jobMin + driveMin > 0 ? Math.round((driveMin / (jobMin + driveMin)) * 100) : 0,
      utilisation: capacity > 0 ? Math.round(((jobMin + driveMin) / capacity) * 100) : null,
    }
  }, [allLanes, todayStr])

  const dayShort = useCallback(
    (dateStr: string) => {
      const [y, m, d] = dateStr.split('-').map(Number)
      const weekday = new Date(y, m - 1, d).toLocaleDateString(dateLocale, { weekday: 'short' }).replace('.', '')
      return `${weekday.charAt(0).toUpperCase()}${weekday.slice(1)} ${d}`
    },
    [dateLocale],
  )

  const insights = useMemo<Insight[]>(() => {
    const out: Insight[] = []
    const upcoming = allLanes.filter((l) => l.date >= todayStr && !l.off && l.userId != null)
    const roomy = [...upcoming].sort((a, b) => b.freeMin - a.freeMin)[0]
    if (roomy && roomy.freeMin >= 60) {
      out.push({
        key: 'room',
        tone: 'green',
        icon: SparklesIcon,
        text: team
          ? t('app.timeline.mostRoomTeam', 'Most room: {day} · {name} has {time} free')
              .replace('{day}', dayShort(roomy.date))
              .replace('{name}', roomy.name.split(' ')[0])
              .replace('{time}', formatMinutes(roomy.freeMin))
          : t('app.timeline.mostRoom', 'Most room: {day} with {time} free').replace('{day}', dayShort(roomy.date)).replace('{time}', formatMinutes(roomy.freeMin)),
        target: roomy.key,
      })
    }
    const over = allLanes.filter((l) => l.overMin >= 10 && l.userId != null).sort((a, b) => b.overMin - a.overMin)
    if (over.length) {
      out.push({
        key: 'over',
        tone: 'rose',
        icon: ExclamationTriangleIcon,
        text: (over.length === 1
          ? t('app.timeline.overOne', '{day}{who} runs {time} past the work day')
          : t('app.timeline.overMany', '{n} days run late · worst {day}{who} +{time}')
        )
          .replace('{n}', String(over.length))
          .replace('{day}', dayShort(over[0].date))
          .replace('{who}', team ? ` · ${over[0].name.split(' ')[0]}` : '')
          .replace('{time}', formatMinutes(over[0].overMin)),
        target: over[0].key,
      })
    }
    const heavy = allLanes
      .filter((l) => l.driveMin >= 45 && l.driveMin / Math.max(1, l.driveMin + l.jobMin) >= 0.3)
      .sort((a, b) => b.driveMin / (b.driveMin + b.jobMin) - a.driveMin / (a.driveMin + a.jobMin))
    if (heavy.length) {
      const h = heavy[0]
      out.push({
        key: 'drive',
        tone: 'amber',
        icon: TruckIcon,
        text: t('app.timeline.heavyDrive', 'Heavy driving: {day}{who} spends {pct}% on the road')
          .replace('{day}', dayShort(h.date))
          .replace('{who}', team ? ` · ${h.name.split(' ')[0]}` : '')
          .replace('{pct}', String(Math.round((h.driveMin / (h.driveMin + h.jobMin)) * 100))),
        target: h.key,
      })
    }
    const unroutedLanes = allLanes.filter((l) => l.unrouted > 0 && l.date >= todayStr)
    if (unroutedLanes.length) {
      out.push({
        key: 'route',
        tone: 'slate',
        icon: MapIcon,
        text: (unroutedLanes.length === 1
          ? t('app.timeline.noRouteOne', '1 day has no planned route yet')
          : t('app.timeline.noRouteMany', '{n} days have no planned route yet')
        ).replace('{n}', String(unroutedLanes.length)),
        target: unroutedLanes[0].key,
      })
    }
    const conflictLanes = allLanes.filter((l) => l.conflicts > 0)
    const conflictCount = conflictLanes.reduce((s, l) => s + l.conflicts, 0)
    if (conflictCount) {
      out.push({
        key: 'agreed',
        tone: 'amber',
        icon: ClockIcon,
        text: (conflictCount === 1
          ? t('app.timeline.conflictOne', '1 arrival misses its agreed time')
          : t('app.timeline.conflictMany', '{n} arrivals miss their agreed time')
        ).replace('{n}', String(conflictCount)),
        target: conflictLanes[0].key,
      })
    }
    const unassigned = allLanes.filter((l) => l.userId == null && l.visits > 0)
    const unassignedCount = unassigned.reduce((s, l) => s + l.visits, 0)
    if (unassignedCount) {
      out.push({
        key: 'unassigned',
        tone: 'slate',
        icon: UserMinusIcon,
        text: (unassignedCount === 1
          ? t('app.timeline.unassignedOne', '1 visit has no one assigned')
          : t('app.timeline.unassignedMany', '{n} visits have no one assigned')
        ).replace('{n}', String(unassignedCount)),
        target: unassigned[0].key,
      })
    }
    return out
  }, [allLanes, todayStr, team, t, dayShort])

  const focusLane = (key: string) => {
    const el = scrollRef.current?.querySelector(`[data-lane="${CSS.escape(key)}"]`) as HTMLElement | null
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    setFlash(key)
    window.setTimeout(() => setFlash((f) => (f === key ? null : f)), 1800)
  }

  const toggleHideOff = () => {
    setHideOff((v) => {
      try {
        localStorage.setItem(STORAGE_KEY, v ? '0' : '1')
      } catch {}
      return !v
    })
  }

  const nowMin = now.getHours() * 60 + now.getMinutes()
  const showNow = nowMin > axis.lo && nowMin < axis.hi

  const renderSeg = (lane: Lane, seg: Seg) => {
    const left = pct(seg.from)
    const width = Math.max(0.15, pct(seg.to) - left)
    const px = (seg.to - seg.from) * pxPerMin
    const isPast = lane.date < todayStr
    const enter = (e: React.MouseEvent) => setHover({ lane, seg, x: e.clientX, y: e.clientY })
    const move = (e: React.MouseEvent) => setHover((h) => (h && h.seg.key === seg.key && h.lane.key === lane.key ? { ...h, x: e.clientX, y: e.clientY } : h))
    const leave = () => setHover((h) => (h?.seg.key === seg.key && h.lane.key === lane.key ? null : h))
    const common = {
      onMouseEnter: enter,
      onMouseMove: move,
      onMouseLeave: leave,
      style: { left: `${left}%`, width: `${width}%` },
    }

    if (seg.kind === 'drive') {
      return (
        <div key={seg.key} {...common} className="absolute inset-y-0 z-[2] flex items-center px-px">
          <div className="relative flex h-full w-full items-center">
            <div className="h-[3px] w-full rounded-full bg-gray-300 [background-image:repeating-linear-gradient(90deg,#9ca3af_0,#9ca3af_4px,transparent_4px,transparent_7px)]" />
            {px >= 34 && (
              <span className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded bg-white px-1 text-[9px] font-semibold tabular-nums text-gray-500 ring-1 ring-gray-200">
                {formatMinutes(seg.to - seg.from)}
              </span>
            )}
          </div>
        </div>
      )
    }

    if (seg.kind === 'free') {
      return (
        <button
          key={seg.key}
          type="button"
          {...common}
          onClick={() => onAddJob(lane.date, lane.userId)}
          className={`group/free absolute inset-y-[5px] z-[1] flex items-center justify-center overflow-hidden rounded-md border border-dashed transition-colors ${
            isPast ? 'border-gray-200 bg-transparent' : 'border-accent-500/35 bg-accent-50/40 hover:border-accent-500/70 hover:bg-accent-50'
          }`}
        >
          {!isPast && px >= 64 && (
            <span className="flex items-center gap-0.5 truncate px-1 text-[10px] font-semibold tabular-nums text-accent-700/80 group-hover/free:text-accent-700">
              <PlusIcon className="h-3 w-3 shrink-0" strokeWidth={2.5} />
              {formatMinutes(seg.to - seg.from)}
            </span>
          )}
        </button>
      )
    }

    if (seg.kind === 'break') {
      return (
        <div
          key={seg.key}
          {...common}
          className="absolute inset-y-[7px] z-[1] flex items-center justify-center overflow-hidden rounded-md bg-gray-100 [background-image:repeating-linear-gradient(135deg,rgba(0,0,0,0.04)_0,rgba(0,0,0,0.04)_3px,transparent_3px,transparent_7px)]"
        >
          {px >= 40 && <span className="truncate px-1 text-[9px] font-semibold uppercase tracking-wide text-gray-400">{t('app.timeline.lunch', 'Lunch')}</span>}
        </div>
      )
    }

    if (seg.kind === 'appt' && seg.appt) {
      const requested = seg.appt.status === 'requested'
      return (
        <div
          key={seg.key}
          {...common}
          className={`absolute inset-y-[4px] z-[2] flex items-center overflow-hidden rounded-md px-1.5 text-[10px] font-semibold ${
            requested ? 'border border-dashed border-violet-300 bg-violet-50/60 text-violet-600' : 'bg-violet-100 text-violet-800 ring-1 ring-inset ring-violet-200'
          }`}
        >
          {px >= 44 && <span className="truncate">{seg.appt.title}</span>}
        </div>
      )
    }

    const job = seg.job
    const done = job.status === 'completed' || job.status === 'sub_completed'
    const pending = job.booking_status === 'pending'
    const late = lane.end != null && seg.to > lane.end
    const name = jobName(job, t('app.timeline.client', 'Client'))
    const tone = pending
      ? 'bg-amber-100 text-amber-900 ring-1 ring-inset ring-amber-300 hover:bg-amber-200/70'
      : done
        ? 'bg-[#193434]/35 text-white hover:bg-[#193434]/45'
        : late
          ? 'bg-gradient-to-r from-[#193434] to-rose-600 text-white hover:brightness-110'
          : 'bg-[#193434] text-white hover:bg-[#244a4a]'
    return (
      <button
        key={seg.key}
        type="button"
        {...common}
        onClick={() => onOpenJob(job)}
        className={`absolute inset-y-[3px] z-[3] flex min-w-[3px] flex-col justify-center overflow-hidden rounded-md px-1.5 text-left shadow-[0_1px_1px_rgba(0,0,0,0.08)] transition-[filter,background-color] ${tone} ${
          isPast && !done ? 'opacity-70' : ''
        }`}
      >
        {px >= 20 && px < 48 && <span className="text-center text-[10px] font-semibold leading-none opacity-80">{initials(name)}</span>}
        {px >= 48 && (
          <span className="flex items-center gap-1 truncate text-[11px] font-semibold leading-tight">
            {done && <span aria-hidden>✓</span>}
            <span className="truncate">{name}</span>
          </span>
        )}
        {px >= 84 && (team ? px >= 92 : true) && (
          <span className="truncate text-[10px] leading-tight tabular-nums opacity-75">
            {clock(seg.from)}–{clock(seg.to)}
          </span>
        )}
        {seg.conflict && <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-amber-400 ring-2 ring-[#193434]" aria-label={t('app.timeline.agreedMiss', 'Misses agreed time')} />}
      </button>
    )
  }

  const planButton = (lane: Lane) =>
    lane.visits > 0 && lane.userId != null ? (
      <button
        type="button"
        onClick={() => onPlanDay(lane.date, lane.userId)}
        title={
          lane.unrouted
            ? t('app.timeline.noRouteHint', 'No saved route yet, so drive time is not shown. Click to plan it.')
            : t('app.timeline.planRoute', 'Plan route')
        }
        className={`relative h-6 w-6 shrink-0 items-center justify-center rounded-md text-gray-400 hover:bg-gray-100 hover:text-gray-900 ${
          lane.unrouted ? 'flex' : 'hidden group-hover/lane:flex'
        }`}
      >
        <MapIcon className="h-3.5 w-3.5" />
        {lane.unrouted > 0 && <span className="absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full bg-amber-400 ring-2 ring-white" />}
      </button>
    ) : null

  const renderLane = (lane: Lane) => (
    <div key={lane.key} data-lane={lane.key} className={`group/lane flex items-stretch transition-colors duration-500 ${flash === lane.key ? 'bg-amber-100/70' : ''}`}>
      <div className="flex shrink-0 items-center gap-2 border-r border-gray-100 pl-3 pr-2" style={{ width: GUTTER }}>
        <span
          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[9px] font-bold ${
            lane.userId == null ? 'bg-gray-100 text-gray-500' : lane.off && !lane.visits ? 'bg-gray-100 text-gray-400' : 'bg-[#193434] text-white'
          }`}
        >
          {lane.userId == null ? '?' : initials(lane.name)}
        </span>
        <div className="min-w-0 flex-1">
          <div className={`truncate text-[12px] font-semibold ${lane.off && !lane.visits ? 'text-gray-400' : 'text-gray-900'}`}>{lane.name}</div>
          <LaneChip lane={lane} t={t} />
        </div>
        {planButton(lane)}
      </div>
      {renderTrack(lane, true)}
    </div>
  )

  const renderTrack = (lane: Lane, compact: boolean) => {
    const isToday = lane.date === todayStr
    return (
        <div className={`relative flex-1 ${compact ? 'h-[38px]' : 'h-[50px]'}`}>
          {lane.start != null && lane.end != null && !lane.off ? (
            <>
              <div className="absolute inset-y-0 left-0 bg-gray-50/80 [background-image:repeating-linear-gradient(135deg,rgba(0,0,0,0.025)_0,rgba(0,0,0,0.025)_4px,transparent_4px,transparent_9px)]" style={{ width: `${pct(lane.start)}%` }} />
              <div
                className={`absolute inset-y-0 right-0 [background-image:repeating-linear-gradient(135deg,rgba(0,0,0,0.025)_0,rgba(0,0,0,0.025)_4px,transparent_4px,transparent_9px)] ${lane.overMin > 0 ? 'bg-rose-50' : 'bg-gray-50/80'}`}
                style={{ left: `${pct(lane.end)}%` }}
              />
              <div className="absolute inset-y-1 z-[4] w-px bg-gray-300" style={{ left: `${pct(lane.end)}%` }} />
            </>
          ) : (
            <div className="absolute inset-0 flex items-center bg-gray-50/80 pl-3 [background-image:repeating-linear-gradient(135deg,rgba(0,0,0,0.03)_0,rgba(0,0,0,0.03)_4px,transparent_4px,transparent_9px)]">
              {!lane.visits && <span className="text-[10px] font-medium text-gray-400">{lane.offLabel}</span>}
            </div>
          )}
          {hoursTicks.slice(1, -1).map((h) => (
            <div key={h} className="pointer-events-none absolute inset-y-0 w-px bg-gray-100" style={{ left: `${pct(h)}%` }} />
          ))}
          {lane.segs.map((s) => renderSeg(lane, s))}
          {isToday && showNow && (
            <div className="pointer-events-none absolute inset-y-0 z-[5] w-[2px] bg-rose-500" style={{ left: `calc(${pct(nowMin)}% - 1px)` }} />
          )}
        </div>
    )
  }

  const visibleGroups = hideOff ? dayGroups.filter((g) => g.anyWork || g.dateStr === todayStr) : dayGroups
  const hiddenCount = dayGroups.length - visibleGroups.length

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex flex-col gap-3 px-1 pt-1">
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
          <div className="flex flex-wrap items-end gap-x-7 gap-y-2">
            <Stat label={t('app.timeline.visits', 'Visits')} value={String(week.visits)} />
            <Stat label={t('app.timeline.onSite', 'On site')} value={formatMinutes(week.jobMin)} />
            <Stat
              label={t('app.timeline.driving', 'Driving')}
              value={week.driveMin > 0 ? `${formatMinutes(week.driveMin)}${week.drivePct ? ` · ${week.drivePct}%` : ''}` : '—'}
              tone={week.drivePct >= 30 ? 'text-amber-700' : undefined}
              hint={t('app.timeline.drivingHint', 'From saved routes only')}
            />
            {week.utilisation != null && (
              <Stat
                label={t('app.timeline.utilisation', 'Booked')}
                value={`${week.utilisation}%`}
                tone={week.utilisation > 100 ? 'text-rose-700' : week.utilisation >= 85 ? 'text-gray-900' : undefined}
              />
            )}
            <Stat label={t('app.timeline.freeAhead', 'Free ahead')} value={formatMinutes(week.freeMin)} tone="text-accent-700" />
            {week.revenue > 0 && <Stat label={t('app.timeline.value', 'Value')} value={formatPrice(week.revenue)} />}
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] font-medium text-gray-500">
            <Legend swatch="h-2.5 w-4 rounded-[3px] bg-[#193434]" label={t('app.timeline.legendJob', 'Job')} />
            <Legend swatch="h-[3px] w-4 rounded-full [background-image:repeating-linear-gradient(90deg,#9ca3af_0,#9ca3af_3px,transparent_3px,transparent_5px)]" label={t('app.timeline.legendDrive', 'Drive')} />
            <Legend swatch="h-2.5 w-4 rounded-[3px] bg-violet-100 ring-1 ring-inset ring-violet-200" label={t('app.timeline.legendAppt', 'Appointment')} />
            <Legend swatch="h-2.5 w-4 rounded-[3px] border border-dashed border-accent-500/50 bg-accent-50/60" label={t('app.timeline.legendFree', 'Free')} />
            <Legend swatch="h-2.5 w-4 rounded-[3px] bg-rose-50 ring-1 ring-inset ring-rose-200" label={t('app.timeline.legendOver', 'After hours')} />
          </div>
        </div>

        {insights.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {insights.map((ins) => (
              <button
                key={ins.key}
                type="button"
                onClick={() => focusLane(ins.target)}
                className={`inline-flex max-w-full items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors ${INSIGHT_TONE[ins.tone]}`}
              >
                <ins.icon className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{ins.text}</span>
                <ArrowRightIcon className="h-3 w-3 shrink-0 opacity-60" />
              </button>
            ))}
          </div>
        )}
      </div>

      <div ref={scrollRef} className="relative min-h-0 flex-1 overflow-y-auto rounded-xl border border-gray-200/80">
        <div className="sticky top-0 z-20 flex border-b border-gray-200/80 bg-white/95 backdrop-blur">
          <div className="flex shrink-0 items-center justify-between border-r border-gray-100 px-3" style={{ width: GUTTER }}>
            <span className="text-[10px] font-semibold uppercase tracking-wide text-gray-400">
              {team ? t('app.timeline.team', 'Team') : t('app.timeline.day', 'Day')}
            </span>
            {(hiddenCount > 0 || !hideOff) && (
              <button type="button" onClick={toggleHideOff} className="text-[10px] font-semibold text-gray-400 hover:text-gray-900">
                {hideOff
                  ? t('app.timeline.showOff', 'Show {n} off').replace('{n}', String(hiddenCount))
                  : t('app.timeline.hideOff', 'Hide days off')}
              </button>
            )}
          </div>
          <div ref={trackRef} className="relative h-7 flex-1">
            {hoursTicks.map((h, i) => (
              <span
                key={h}
                className={`absolute top-1/2 -translate-y-1/2 text-[10px] font-medium tabular-nums text-gray-400 ${i === 0 ? '' : i === hoursTicks.length - 1 ? '-translate-x-full pr-1' : '-translate-x-1/2'}`}
                style={{ left: `${pct(h)}%`, paddingLeft: i === 0 ? 4 : undefined }}
              >
                {String(Math.floor(h / 60)).padStart(2, '0')}
              </span>
            ))}
            {showNow && visibleGroups.some((g) => g.dateStr === todayStr) && (
              <span
                className="absolute top-1/2 z-10 -translate-x-1/2 -translate-y-1/2 rounded-full bg-rose-500 px-1.5 py-px text-[9px] font-bold tabular-nums text-white"
                style={{ left: `${pct(nowMin)}%` }}
              >
                {clock(nowMin)}
              </span>
            )}
          </div>
        </div>

        {visibleGroups.map((g) => {
          const isToday = g.dateStr === todayStr
          const isPast = g.dateStr < todayStr
          const label = g.date.toLocaleDateString(dateLocale, { weekday: 'long' })
          const dayNum = g.date.toLocaleDateString(dateLocale, { day: 'numeric', month: 'short' }).replace('.', '')
          const sum = g.lanes.reduce(
            (acc, l) => ({
              visits: acc.visits + l.visits,
              jobMin: acc.jobMin + l.jobMin,
              driveMin: acc.driveMin + l.driveMin,
              freeMin: acc.freeMin + l.freeMin,
              overMin: acc.overMin + l.overMin,
              revenue: acc.revenue + l.revenue,
              working: acc.working + (l.off || l.userId == null ? 0 : 1),
            }),
            { visits: 0, jobMin: 0, driveMin: 0, freeMin: 0, overMin: 0, revenue: 0, working: 0 },
          )

          if (!g.anyWork) {
            return (
              <div key={g.dateStr} className="flex h-9 items-center border-b border-gray-100 bg-gray-50/60 last:border-b-0">
                <div className="flex shrink-0 items-baseline gap-1.5 px-3" style={{ width: GUTTER }}>
                  <span className="text-[12px] font-semibold capitalize text-gray-400">{label}</span>
                  <span className="text-[11px] text-gray-400">{dayNum}</span>
                </div>
                <span className="text-[10px] font-medium text-gray-400">{t('app.timeline.nobodyWorking', 'Nobody is working')}</span>
              </div>
            )
          }

          if (!team) {
            const lane = g.lanes[0]
            return (
              <div
                key={g.dateStr}
                className={`relative border-b border-gray-100 last:border-b-0 ${isToday ? 'bg-accent-50/30' : ''} ${isPast ? 'opacity-[0.82]' : ''}`}
              >
                {isToday && <span className="absolute inset-y-0 left-0 z-[6] w-[3px] bg-[#193434]" />}
                {lane && (
                  <div data-lane={lane.key} className={`group/lane flex items-stretch transition-colors duration-500 ${flash === lane.key ? 'bg-amber-100/70' : ''}`}>
                    <DayLabel label={label} dayNum={dayNum} isToday={isToday} t={t} width={GUTTER} sub={<LaneChip lane={lane} t={t} />} action={planButton(lane)} />
                    {renderTrack(lane, false)}
                  </div>
                )}
              </div>
            )
          }

          return (
            <section key={g.dateStr} className={`relative border-b border-gray-200/80 last:border-b-0 ${isPast ? 'opacity-[0.82]' : ''}`}>
              {isToday && <span className="absolute inset-y-0 left-0 z-[6] w-[3px] bg-[#193434]" />}
              <div className={`flex items-center gap-3 border-b border-gray-100 px-3 py-1.5 ${isToday ? 'bg-accent-50/50' : 'bg-gray-50/70'}`}>
                <div className="flex items-baseline gap-1.5" style={{ width: GUTTER - 24 }}>
                  <span className="text-[13px] font-semibold capitalize text-gray-900">{label}</span>
                  <span className="text-[12px] text-gray-500">{dayNum}</span>
                  {isToday && <span className="rounded-full bg-[#193434] px-1.5 py-px text-[9px] font-bold uppercase tracking-wide text-white">{t('app.timeline.today', 'Today')}</span>}
                </div>
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] tabular-nums text-gray-500">
                  <span>
                    <span className="font-semibold text-gray-800">{sum.visits}</span> {t('app.timeline.visitsLower', 'visits')}
                  </span>
                  <span>
                    {formatMinutes(sum.jobMin)} {t('app.timeline.onSiteLower', 'on site')}
                  </span>
                  {sum.driveMin > 0 && (
                    <span className="inline-flex items-center gap-1">
                      <TruckIcon className="h-3 w-3" />
                      {formatMinutes(sum.driveMin)}
                    </span>
                  )}
                  <span className="text-gray-400">
                    {t('app.timeline.peopleWorking', '{n} working').replace('{n}', String(sum.working))}
                  </span>
                  {sum.revenue > 0 && <span className="text-gray-400">{formatPrice(sum.revenue)}</span>}
                  <span className="ml-auto flex items-center gap-1.5">
                    {sum.overMin > 0 && (
                      <span className="rounded-full bg-rose-50 px-2 py-px text-[10px] font-semibold text-rose-700 ring-1 ring-inset ring-rose-200">
                        +{formatMinutes(sum.overMin)} {t('app.timeline.late', 'late')}
                      </span>
                    )}
                    {!isPast && sum.freeMin > 0 && (
                      <span className="rounded-full bg-accent-50 px-2 py-px text-[10px] font-semibold text-accent-700 ring-1 ring-inset ring-accent-500/20">
                        {formatMinutes(sum.freeMin)} {t('app.timeline.teamFree', 'free across the team')}
                      </span>
                    )}
                  </span>
                </div>
              </div>
              <div className="divide-y divide-gray-100">{g.lanes.map((l) => renderLane(l))}</div>
            </section>
          )
        })}
      </div>

      {hover && <HoverCard hover={hover} t={t} formatPrice={formatPrice} dateLocale={dateLocale} arrivals={arrivals} />}
    </div>
  )
}

const INSIGHT_TONE: Record<Insight['tone'], string> = {
  green: 'bg-accent-50 text-accent-700 ring-1 ring-inset ring-accent-500/20 hover:bg-accent-500/15',
  amber: 'bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-200 hover:bg-amber-100',
  rose: 'bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-200 hover:bg-rose-100',
  slate: 'bg-gray-100 text-gray-700 ring-1 ring-inset ring-gray-200 hover:bg-gray-200/70',
}

function Stat({ label, value, tone, hint }: { label: string; value: string; tone?: string; hint?: string }) {
  return (
    <div className="min-w-0" title={hint}>
      <div className="text-[10px] font-semibold uppercase tracking-wide text-gray-400">{label}</div>
      <div className={`text-sm font-semibold tabular-nums ${tone || 'text-gray-900'}`}>{value}</div>
    </div>
  )
}

function Legend({ swatch, label }: { swatch: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={`inline-block ${swatch}`} />
      {label}
    </span>
  )
}

function LaneChip({ lane, t }: { lane: Lane; t: (k: string, f: string) => string }) {
  if (lane.off && !lane.visits) return <div className="truncate text-[10px] font-medium text-gray-400">{lane.offLabel}</div>
  if (lane.userId == null) {
    return <div className="truncate text-[10px] font-semibold text-gray-500">{t('app.timeline.needsSomeone', 'Needs someone')}</div>
  }
  return (
    <div className="flex items-center gap-1.5 truncate text-[10px] font-medium tabular-nums">
      <span className="text-gray-500">
        {lane.visits} · {formatMinutes(lane.jobMin + lane.driveMin)}
      </span>
      {lane.overMin > 0 ? (
        <span className="font-semibold text-rose-600">+{formatMinutes(lane.overMin)}</span>
      ) : lane.freeMin > 0 ? (
        <span className="font-semibold text-accent-700">{formatMinutes(lane.freeMin)} {t('app.timeline.freeLower', 'free')}</span>
      ) : (
        <span className="font-semibold text-gray-700">{t('app.timeline.full', 'Full')}</span>
      )}
    </div>
  )
}

function DayLabel({
  label,
  dayNum,
  isToday,
  sub,
  action,
  width,
  t,
}: {
  label: string
  dayNum: string
  isToday: boolean
  sub: React.ReactNode
  action: React.ReactNode
  width: number
  t: (k: string, f: string) => string
}) {
  return (
    <div className="flex shrink-0 items-center gap-2 border-r border-gray-100 py-1.5 pl-3 pr-2" style={{ width }}>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-1.5">
          <span className="truncate text-[13px] font-semibold capitalize text-gray-900">{label}</span>
          <span className="shrink-0 text-[11px] text-gray-500">{dayNum}</span>
          {isToday && <span className="shrink-0 self-center rounded-full bg-[#193434] px-1.5 py-px text-[9px] font-bold uppercase tracking-wide text-white">{t('app.timeline.today', 'Today')}</span>}
        </div>
        {sub}
      </div>
      {action}
    </div>
  )
}

function HoverCard({
  hover,
  t,
  formatPrice,
  dateLocale,
  arrivals,
}: {
  hover: { lane: Lane; seg: Seg; x: number; y: number }
  t: (k: string, f: string) => string
  formatPrice: (n: number) => string
  dateLocale: string
  arrivals: Record<string, string>
}) {
  const { lane, seg, x, y } = hover
  const width = 260
  const left = Math.min(x + 14, window.innerWidth - width - 12)
  const top = y + 180 > window.innerHeight ? y - 14 : y + 16
  const transform = y + 180 > window.innerHeight ? 'translateY(-100%)' : undefined
  const range = `${clock(seg.from)}–${clock(seg.to)}`
  const dur = formatMinutes(seg.to - seg.from)
  const who = lane.userId != null ? lane.name : t('app.timeline.unassigned', 'Unassigned')
  const [yy, mm, dd] = lane.date.split('-').map(Number)
  const dayLabel = new Date(yy, mm - 1, dd).toLocaleDateString(dateLocale, { weekday: 'short', day: 'numeric', month: 'short' })

  let body: React.ReactNode = null
  if (seg.kind === 'job' && seg.job) {
    const j = seg.job
    const address = [j.address, [j.zip_code, j.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')
    const agreed = j.scheduled_time_from ? `${String(j.scheduled_time_from).slice(0, 5)}${j.scheduled_time_to ? `–${String(j.scheduled_time_to).slice(0, 5)}` : ''}` : null
    const price = jobPrice(j)
    const eta = arrivals[String(j.id)]
    const late = lane.end != null && seg.to > lane.end
    body = (
      <>
        <div className="text-[13px] font-semibold text-gray-900">{jobName(j, t('app.timeline.client', 'Client'))}</div>
        {address && <div className="truncate text-[11px] text-gray-500">{address}</div>}
        <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
          <span className="text-gray-400">{eta ? t('app.timeline.arrives', 'Arrives') : t('app.timeline.time', 'Time')}</span>
          <span className="text-right font-semibold tabular-nums text-gray-900">{range}</span>
          <span className="text-gray-400">{t('app.timeline.onSite', 'On site')}</span>
          <span className="text-right tabular-nums text-gray-700">{dur}</span>
          {agreed && (
            <>
              <span className="text-gray-400">{t('app.timeline.agreed', 'Agreed')}</span>
              <span className={`text-right tabular-nums ${seg.conflict ? 'font-semibold text-amber-700' : 'text-gray-700'}`}>{agreed}</span>
            </>
          )}
          {price > 0 && (
            <>
              <span className="text-gray-400">{t('app.timeline.value', 'Value')}</span>
              <span className="text-right tabular-nums text-gray-700">{formatPrice(price)}</span>
            </>
          )}
        </div>
        {(seg.conflict || late || j.booking_status === 'pending') && (
          <div className="mt-2 space-y-1">
            {seg.conflict && <Warn tone="amber" text={t('app.timeline.agreedMissLong', 'Estimated arrival is outside the agreed time')} />}
            {late && <Warn tone="rose" text={t('app.timeline.lateLong', 'Runs past the end of the work day')} />}
            {j.booking_status === 'pending' && <Warn tone="amber" text={t('app.timeline.pendingLong', 'Accepted offer, waiting for your confirmation')} />}
          </div>
        )}
        <div className="mt-2 text-[10px] font-medium text-gray-400">{t('app.timeline.clickOpen', 'Click to open the job')}</div>
      </>
    )
  } else if (seg.kind === 'drive') {
    body = (
      <>
        <div className="flex items-center gap-1.5 text-[13px] font-semibold text-gray-900">
          <TruckIcon className="h-4 w-4 text-gray-400" />
          {t('app.timeline.driveTitle', 'Driving {time}').replace('{time}', dur)}
        </div>
        <div className="mt-1 text-[11px] text-gray-500">
          {range}
          {seg.next ? ` · ${t('app.timeline.to', 'to')} ${seg.next}` : ''}
        </div>
      </>
    )
  } else if (seg.kind === 'free') {
    body = (
      <>
        <div className="flex items-center gap-1.5 text-[13px] font-semibold text-accent-700">
          <BoltIcon className="h-4 w-4" />
          {t('app.timeline.freeTitle', '{time} free').replace('{time}', dur)}
        </div>
        <div className="mt-1 text-[11px] text-gray-500">{range}</div>
        <div className="mt-2 text-[10px] font-medium text-gray-400">{t('app.timeline.clickAdd', 'Click to book a job here')}</div>
      </>
    )
  } else if (seg.kind === 'break') {
    body = (
      <>
        <div className="text-[13px] font-semibold text-gray-900">{t('app.timeline.lunchBreak', 'Lunch break')}</div>
        <div className="mt-1 text-[11px] text-gray-500">
          {range} · {dur}
        </div>
      </>
    )
  } else if (seg.kind === 'appt' && seg.appt) {
    body = (
      <>
        <div className="text-[13px] font-semibold text-gray-900">{seg.appt.title}</div>
        <div className="mt-1 text-[11px] text-gray-500">
          {range} · {dur}
        </div>
        {seg.appt.status === 'requested' && <div className="mt-2"><Warn tone="amber" text={t('app.timeline.apptRequested', 'Requested, not approved yet')} /></div>}
      </>
    )
  }

  return (
    <div className="pointer-events-none fixed z-[80] w-[260px] animate-fadeIn rounded-xl border border-gray-200 bg-white p-3 shadow-xl" style={{ left, top, transform }}>
      <div className="mb-1.5 flex items-center justify-between gap-2 text-[10px] font-semibold uppercase tracking-wide text-gray-400">
        <span className="truncate">{who}</span>
        <span className="shrink-0">{dayLabel}</span>
      </div>
      {body}
    </div>
  )
}

function Warn({ tone, text }: { tone: 'amber' | 'rose'; text: string }) {
  return (
    <div className={`flex items-start gap-1.5 rounded-md px-2 py-1 text-[11px] font-medium ${tone === 'rose' ? 'bg-rose-50 text-rose-700' : 'bg-amber-50 text-amber-800'}`}>
      <ExclamationTriangleIcon className="mt-px h-3.5 w-3.5 shrink-0" />
      {text}
    </div>
  )
}
