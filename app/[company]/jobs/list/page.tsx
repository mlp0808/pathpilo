'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useParams, usePathname, useRouter, useSearchParams } from 'next/navigation'
import {
  ArrowLeftIcon,
  ArrowPathIcon,
  CheckIcon,
  ChevronDownIcon,
  DocumentTextIcon,
  MagnifyingGlassIcon,
  XMarkIcon,
} from '@heroicons/react/24/outline'
import AppLayout from '@/app/components/AppLayout'
import JobViewSlideout from '@/app/components/JobViewSlideout'
import { useAppI18n } from '@/app/components/I18nProvider'
import { apiUrl } from '@/app/utils/api'
import { formatMoney } from '@/app/config/countryRules'
import { getStoredCompanyCountryCode } from '@/app/utils/companyCountry'

type Bucket = 'upcoming' | 'overdue' | 'completed' | 'cancelled'
type StatusFilter = 'all' | 'upcoming' | 'overdue' | 'completed' | 'uninvoiced' | 'cancelled'
type Period = 'all' | 'next30' | 'thisWeek' | 'thisMonth' | 'lastMonth' | 'last30' | 'thisYear' | 'lastYear'

interface JobRow {
  id: number
  title: string | null
  status: string
  bucket: Bucket
  invoice_id: number | null
  recurring_job_id: number | null
  client_id: number | null
  client_name: string | null
  address: string | null
  city: string | null
  note: string | null
  date: string | null
  time_from: string | null
  time_to: string | null
  assigned_name: string | null
  value: number
  minutes: number
  services: string[]
}

interface Counts {
  total: number
  upcoming: number
  overdue: number
  completed: number
  uninvoiced: number
  cancelled: number
}

interface ClientOption {
  id: number
  name: string
  last_name: string | null
}

const STATUSES: StatusFilter[] = ['all', 'upcoming', 'overdue', 'completed', 'uninvoiced', 'cancelled']
const PERIODS: Period[] = ['all', 'next30', 'thisWeek', 'thisMonth', 'lastMonth', 'last30', 'thisYear', 'lastYear']

function ymd(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function rangeFor(p: Period): { from: string; to: string } | null {
  const now = new Date()
  const y = now.getFullYear()
  const m = now.getMonth()
  const add = (days: number) => {
    const d = new Date(now)
    d.setDate(d.getDate() + days)
    return d
  }
  switch (p) {
    case 'next30':
      return { from: ymd(now), to: ymd(add(30)) }
    case 'last30':
      return { from: ymd(add(-30)), to: ymd(now) }
    case 'thisWeek': {
      const offset = (now.getDay() + 6) % 7
      return { from: ymd(add(-offset)), to: ymd(add(6 - offset)) }
    }
    case 'thisMonth':
      return { from: ymd(new Date(y, m, 1)), to: ymd(new Date(y, m + 1, 0)) }
    case 'lastMonth':
      return { from: ymd(new Date(y, m - 1, 1)), to: ymd(new Date(y, m, 0)) }
    case 'thisYear':
      return { from: `${y}-01-01`, to: `${y}-12-31` }
    case 'lastYear':
      return { from: `${y - 1}-01-01`, to: `${y - 1}-12-31` }
    default:
      return null
  }
}

function periodFromRange(from: string, to: string): Period {
  if (!from && !to) return 'all'
  return PERIODS.find((p) => {
    const r = rangeFor(p)
    return r && r.from === from && r.to === to
  }) || 'all'
}

function clientName(c: ClientOption) {
  return [c.name, c.last_name].filter(Boolean).join(' ').trim() || '—'
}

function asStatus(v: string | null): StatusFilter {
  return v && (STATUSES as string[]).includes(v) ? (v as StatusFilter) : 'all'
}

export default function JobsListPage() {
  const { t, locale } = useAppI18n()
  const dateLocale = locale === 'da' ? 'da-DK' : 'en-GB'
  const params = useParams() as { company?: string }
  const slug = params.company || ''
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const country = getStoredCompanyCountryCode()

  const [status, setStatus] = useState<StatusFilter>(() => asStatus(searchParams.get('status')))
  const [clientId, setClientId] = useState<number | null>(() => {
    const n = parseInt(searchParams.get('clientId') || '', 10)
    return Number.isFinite(n) ? n : null
  })
  const [from, setFrom] = useState(() => searchParams.get('from') || '')
  const [to, setTo] = useState(() => searchParams.get('to') || '')
  const [query, setQuery] = useState(() => searchParams.get('q') || '')
  const [debouncedQuery, setDebouncedQuery] = useState(query)

  const [jobs, setJobs] = useState<JobRow[]>([])
  const [counts, setCounts] = useState<Counts | null>(null)
  const [limit, setLimit] = useState(500)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const [clients, setClients] = useState<ClientOption[]>([])
  const [clientOpen, setClientOpen] = useState(false)
  const [clientSearch, setClientSearch] = useState('')
  const clientRef = useRef<HTMLDivElement>(null)

  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [openJob, setOpenJob] = useState<any>(null)
  const [openingId, setOpeningId] = useState<number | null>(null)

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query.trim()), 250)
    return () => window.clearTimeout(timer)
  }, [query])

  useEffect(() => {
    const token = localStorage.getItem('token')
    fetch(apiUrl('/clients'), { headers: { Authorization: `Bearer ${token}` } })
      .then((r) => r.json())
      .then((d) => setClients(Array.isArray(d.clients) ? d.clients : []))
      .catch(() => {})
    const onDoc = (e: MouseEvent) => {
      if (clientRef.current && !clientRef.current.contains(e.target as Node)) {
        setClientOpen(false)
        setClientSearch('')
      }
    }
    document.addEventListener('mousedown', onDoc)
    return () => document.removeEventListener('mousedown', onDoc)
  }, [])

  const queryString = useMemo(() => {
    const q = new URLSearchParams()
    if (clientId != null) q.set('clientId', String(clientId))
    if (status !== 'all') q.set('status', status)
    if (from) q.set('from', from)
    if (to) q.set('to', to)
    if (debouncedQuery) q.set('q', debouncedQuery)
    return q.toString()
  }, [clientId, status, from, to, debouncedQuery])

  useEffect(() => {
    router.replace(queryString ? `${pathname}?${queryString}` : pathname, { scroll: false })
  }, [queryString, pathname, router])

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const api = new URLSearchParams()
      if (clientId != null) api.set('client_id', String(clientId))
      if (status !== 'all') api.set('status', status)
      if (from) api.set('from', from)
      if (to) api.set('to', to)
      if (debouncedQuery) api.set('q', debouncedQuery)
      const token = localStorage.getItem('token')
      const res = await fetch(apiUrl(`/jobs/list?${api.toString()}`), { headers: { Authorization: `Bearer ${token}` } })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed')
      setJobs(Array.isArray(data.jobs) ? data.jobs : [])
      setCounts(data.counts || null)
      setLimit(Number(data.limit) || 500)
    } catch {
      setError(t('app.jobsList.errLoad', 'Could not load jobs'))
      setJobs([])
    } finally {
      setLoading(false)
    }
  }, [clientId, status, from, to, debouncedQuery, t])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    setSelected(new Set())
  }, [status, clientId, from, to, debouncedQuery])

  const period = periodFromRange(from, to)
  const onPeriod = (p: Period) => {
    const r = rangeFor(p)
    setFrom(r?.from || '')
    setTo(r?.to || '')
  }

  const activeClient = clientId != null ? clients.find((c) => c.id === clientId) : undefined
  const activeClientName = activeClient ? clientName(activeClient) : clientId != null ? jobs[0]?.client_name || `#${clientId}` : null
  const filteredClients = useMemo(() => {
    const s = clientSearch.trim().toLowerCase()
    const list = s ? clients.filter((c) => clientName(c).toLowerCase().includes(s)) : clients
    return list.slice(0, 80)
  }, [clients, clientSearch])

  const statusLabel = (s: StatusFilter) =>
    ({
      all: t('app.jobsList.statusAll', 'All'),
      upcoming: t('app.jobsList.statusUpcoming', 'Upcoming'),
      overdue: t('app.jobsList.statusOverdue', 'Not marked done'),
      completed: t('app.jobsList.statusCompleted', 'Completed'),
      uninvoiced: t('app.jobsList.statusUninvoiced', 'Not invoiced'),
      cancelled: t('app.jobsList.statusCancelled', 'Cancelled'),
    })[s]
  const countFor = (s: StatusFilter) => (counts ? (s === 'all' ? counts.total : counts[s]) : null)

  const periodLabel = (p: Period) =>
    ({
      all: t('app.jobsList.periodAll', 'Any date'),
      next30: t('app.jobsList.periodNext30', 'Next 30 days'),
      thisWeek: t('app.jobsList.periodThisWeek', 'This week'),
      thisMonth: t('app.jobsList.periodThisMonth', 'This month'),
      lastMonth: t('app.jobsList.periodLastMonth', 'Last month'),
      last30: t('app.jobsList.periodLast30', 'Last 30 days'),
      thisYear: t('app.jobsList.periodThisYear', 'This year'),
      lastYear: t('app.jobsList.periodLastYear', 'Last year'),
    })[p]

  const badge = (j: JobRow) => {
    if (j.bucket === 'completed' && j.invoice_id) return { label: t('app.jobsList.badgeInvoiced', 'Invoiced'), cls: 'bg-emerald-50 text-emerald-700' }
    if (j.bucket === 'completed') return { label: t('app.jobsList.statusCompleted', 'Completed'), cls: 'bg-gray-100 text-gray-700' }
    if (j.bucket === 'overdue') return { label: t('app.jobsList.statusOverdue', 'Not marked done'), cls: 'bg-amber-50 text-amber-800' }
    if (j.bucket === 'cancelled') return { label: t('app.jobsList.statusCancelled', 'Cancelled'), cls: 'bg-gray-50 text-gray-400 line-through' }
    if (j.status === 'in-progress') return { label: t('app.jobsList.badgeInProgress', 'In progress'), cls: 'bg-sky-50 text-sky-700' }
    return { label: t('app.jobsList.statusUpcoming', 'Upcoming'), cls: 'bg-[#193434]/[0.06] text-[#193434]' }
  }

  const fmtDay = (d: string | null) => {
    if (!d) return { day: '—', month: '', full: t('app.jobsList.noDate', 'No date') }
    const date = new Date(`${d}T00:00:00`)
    const sameYear = date.getFullYear() === new Date().getFullYear()
    return {
      day: String(date.getDate()),
      month: date.toLocaleDateString(dateLocale, { month: 'short' }).replace('.', ''),
      full: date.toLocaleDateString(dateLocale, { weekday: 'short', day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) }),
    }
  }
  const fmtTime = (j: JobRow) => (j.time_from ? `${j.time_from}${j.time_to ? `–${j.time_to}` : ''}` : '')
  const jobTitle = (j: JobRow) => j.title?.trim() || j.services[0] || t('app.jobsList.untitled', 'Job')
  const jobSub = (j: JobRow) => {
    const extra = j.title?.trim() ? j.services : j.services.slice(1)
    return extra.length ? extra.slice(0, 3).join(', ') + (extra.length > 3 ? ` +${extra.length - 3}` : '') : ''
  }

  const selectable = status === 'uninvoiced'
  const selectedJobs = jobs.filter((j) => selected.has(j.id))
  const selectedClientId = selectedJobs[0]?.client_id ?? null
  const selectedValue = selectedJobs.reduce((s, j) => s + (Number(j.value) || 0), 0)

  const toggleSelect = (j: JobRow) => {
    setSelected((prev) => {
      // One invoice per client, so picking a job for another client starts over.
      if (prev.size > 0 && selectedClientId != null && j.client_id !== selectedClientId) return new Set([j.id])
      const next = new Set(prev)
      if (next.has(j.id)) next.delete(j.id)
      else next.add(j.id)
      return next
    })
  }

  const createInvoice = () => {
    if (selectedJobs.length === 0) return
    const q = new URLSearchParams({ jobIds: selectedJobs.map((j) => j.id).join(',') })
    if (selectedClientId != null) q.set('clientId', String(selectedClientId))
    router.push(`/${slug}/invoices/new?${q.toString()}`)
  }

  const openRow = async (j: JobRow) => {
    setOpeningId(j.id)
    try {
      const token = localStorage.getItem('token')
      const res = await fetch(apiUrl(`/jobs/${j.id}`), { headers: { Authorization: `Bearer ${token}` } })
      const data = await res.json()
      if (res.ok && data.job) setOpenJob(data.job)
    } catch {
    } finally {
      setOpeningId(null)
    }
  }

  const hasFilters = clientId != null || status !== 'all' || !!from || !!to || !!debouncedQuery
  const clearAll = () => {
    setClientId(null)
    setStatus('all')
    setFrom('')
    setTo('')
    setQuery('')
  }

  const checkbox = (j: JobRow) => {
    const on = selected.has(j.id)
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation()
          toggleSelect(j)
        }}
        aria-pressed={on}
        aria-label={t('app.jobsList.select', 'Select')}
        className={`flex h-5 w-5 flex-shrink-0 items-center justify-center rounded border transition-colors ${
          on ? 'border-gray-900 bg-gray-900 text-white' : 'border-gray-300 bg-white hover:border-gray-500'
        }`}
      >
        {on && <CheckIcon className="h-3.5 w-3.5" strokeWidth={3} />}
      </button>
    )
  }

  return (
    <AppLayout>
      <div className="min-w-0 pb-24">
        {clientId != null && (
          <Link
            href={`/${slug}/clients/${clientId}`}
            className="mb-3 inline-flex max-w-full items-center gap-1.5 text-xs font-medium text-gray-500 transition-colors hover:text-gray-900"
          >
            <ArrowLeftIcon className="h-3.5 w-3.5 flex-shrink-0" />
            <span className="truncate">{activeClientName}</span>
          </Link>
        )}
        <div className="mb-4 flex items-end justify-between gap-3 sm:mb-5">
          <div className="min-w-0">
            <h1 className="text-xl font-bold text-gray-900 sm:text-2xl">{t('app.jobsList.title', 'Jobs')}</h1>
            <p className="mt-0.5 text-xs text-gray-500 sm:text-sm">
              {clientId != null && activeClientName
                ? t('app.jobsList.subtitleClient', 'Every job for {name}.').replace('{name}', activeClientName)
                : t('app.jobsList.subtitle', 'Every job across your company. Filter by client, status and date.')}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            className="hidden h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg border border-gray-200 bg-white text-gray-500 hover:bg-gray-50 hover:text-gray-900 sm:flex"
            aria-label={t('app.jobsList.refresh', 'Refresh')}
          >
            <ArrowPathIcon className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>

        <div className="no-scrollbar -mx-4 mb-3 flex gap-1.5 overflow-x-auto px-4 sm:mx-0 sm:flex-wrap sm:px-0">
          {STATUSES.map((s) => {
            const on = status === s
            const n = countFor(s)
            return (
              <button
                key={s}
                type="button"
                onClick={() => setStatus(s)}
                className={`inline-flex h-8 flex-shrink-0 items-center gap-1.5 rounded-md border px-3 text-[13px] font-medium transition-colors ${
                  on ? 'border-gray-900 bg-gray-900 text-white' : 'border-gray-200 bg-white text-gray-700 hover:border-gray-300'
                }`}
              >
                {statusLabel(s)}
                {n != null && (
                  <span
                    className={`tabular-nums text-[12px] ${
                      on ? 'text-white/70' : s === 'overdue' && n > 0 ? 'font-semibold text-amber-700' : 'text-gray-400'
                    }`}
                  >
                    {n}
                  </span>
                )}
              </button>
            )
          })}
        </div>

        <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative min-w-0 flex-1">
            <MagnifyingGlassIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('app.jobsList.searchPlaceholder', 'Search job, client or address')}
              className="h-10 w-full rounded-lg border border-gray-200 bg-white pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 focus:border-gray-400 focus:outline-none focus:ring-4 focus:ring-gray-900/5"
            />
          </div>
          <div className="flex gap-2">
            <div ref={clientRef} className="relative min-w-0 flex-1 sm:w-56 sm:flex-none">
              <button
                type="button"
                onClick={() => setClientOpen((v) => !v)}
                className={`flex h-10 w-full items-center justify-between gap-2 rounded-lg border px-3 text-left text-sm ${
                  clientId != null ? 'border-gray-900 bg-gray-900 text-white' : 'border-gray-200 bg-white text-gray-700 hover:border-gray-300'
                }`}
              >
                <span className="truncate">{activeClientName || t('app.jobsList.allClients', 'All clients')}</span>
                {clientId != null ? (
                  <span
                    role="button"
                    tabIndex={0}
                    onClick={(e) => {
                      e.stopPropagation()
                      setClientId(null)
                    }}
                    className="-mr-1 flex h-6 w-6 flex-shrink-0 items-center justify-center rounded text-white/70 hover:bg-white/10 hover:text-white"
                    aria-label={t('app.common.clear', 'Clear')}
                  >
                    <XMarkIcon className="h-4 w-4" />
                  </span>
                ) : (
                  <ChevronDownIcon className="h-4 w-4 flex-shrink-0 text-gray-400" />
                )}
              </button>
              {clientOpen && (
                <div className="absolute left-0 right-0 z-30 mt-1 overflow-hidden rounded-lg border border-gray-200 bg-white shadow-lg sm:left-auto sm:w-72">
                  <div className="border-b border-gray-100 p-2">
                    <input
                      autoFocus
                      value={clientSearch}
                      onChange={(e) => setClientSearch(e.target.value)}
                      placeholder={t('app.jobsList.findClient', 'Find client')}
                      className="h-9 w-full rounded-md border border-gray-200 px-2.5 text-sm focus:border-gray-400 focus:outline-none"
                    />
                  </div>
                  <div className="max-h-64 overflow-y-auto py-1">
                    <button
                      type="button"
                      onClick={() => {
                        setClientId(null)
                        setClientOpen(false)
                      }}
                      className="block w-full px-3 py-2 text-left text-sm text-gray-700 hover:bg-gray-50"
                    >
                      {t('app.jobsList.allClients', 'All clients')}
                    </button>
                    {filteredClients.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          setClientId(c.id)
                          setClientOpen(false)
                          setClientSearch('')
                        }}
                        className={`block w-full truncate px-3 py-2 text-left text-sm hover:bg-gray-50 ${
                          c.id === clientId ? 'font-semibold text-gray-900' : 'text-gray-700'
                        }`}
                      >
                        {clientName(c)}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
            <div className="relative flex-1 sm:w-44 sm:flex-none">
              <select
                value={period}
                onChange={(e) => onPeriod(e.target.value as Period)}
                aria-label={t('app.jobsList.period', 'Date')}
                className={`h-10 w-full appearance-none rounded-lg border pl-3 pr-8 text-sm focus:outline-none ${
                  period !== 'all' ? 'border-gray-900 bg-gray-900 text-white' : 'border-gray-200 bg-white text-gray-700'
                }`}
              >
                {PERIODS.map((p) => (
                  <option key={p} value={p} className="bg-white text-gray-900">
                    {periodLabel(p)}
                  </option>
                ))}
              </select>
              <ChevronDownIcon
                className={`pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 ${period !== 'all' ? 'text-white/70' : 'text-gray-400'}`}
              />
            </div>
          </div>
        </div>

        {selectable && jobs.length > 0 && (
          <p className="mb-3 text-xs text-gray-500">{t('app.jobsList.selectHint', 'Select completed jobs for one client to put them on an invoice.')}</p>
        )}

        {error ? (
          <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>
        ) : loading && jobs.length === 0 ? (
          <div className="divide-y divide-gray-100 overflow-hidden rounded-lg border border-gray-200 bg-white">
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="flex items-center gap-3 px-4 py-3.5">
                <div className="h-10 w-10 animate-pulse rounded-md bg-gray-100" />
                <div className="flex-1 space-y-1.5">
                  <div className="h-3.5 w-1/3 animate-pulse rounded bg-gray-100" />
                  <div className="h-3 w-1/2 animate-pulse rounded bg-gray-100" />
                </div>
              </div>
            ))}
          </div>
        ) : jobs.length === 0 ? (
          <div className="rounded-lg border border-gray-200 bg-white px-6 py-14 text-center">
            <p className="text-sm font-semibold text-gray-900">{t('app.jobsList.empty', 'No jobs match')}</p>
            <p className="mt-1 text-sm text-gray-500">{t('app.jobsList.emptyHint', 'Try another status or a wider date range.')}</p>
            {hasFilters && (
              <button
                type="button"
                onClick={clearAll}
                className="mt-4 inline-flex h-9 items-center rounded-lg border border-gray-200 px-3.5 text-sm font-medium text-gray-700 hover:bg-gray-50"
              >
                {t('app.jobsList.clearFilters', 'Clear filters')}
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="hidden overflow-hidden rounded-lg border border-gray-200 bg-white md:block">
              <table className="min-w-full text-sm">
                <thead className="border-b border-gray-200 bg-gray-50/70 text-left text-[11px] font-semibold uppercase tracking-wide text-gray-500">
                  <tr>
                    {selectable && <th className="w-10 py-2.5 pl-4" />}
                    <th className="px-4 py-2.5">{t('app.jobsList.colDate', 'Date')}</th>
                    <th className="px-4 py-2.5">{t('app.jobsList.colJob', 'Job')}</th>
                    {clientId == null && <th className="px-4 py-2.5">{t('app.jobsList.colClient', 'Client')}</th>}
                    <th className="hidden px-4 py-2.5 lg:table-cell">{t('app.jobsList.colAssigned', 'Assigned')}</th>
                    <th className="px-4 py-2.5">{t('app.jobsList.colStatus', 'Status')}</th>
                    <th className="px-4 py-2.5 text-right">{t('app.jobsList.colValue', 'Value')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {jobs.map((j) => {
                    const b = badge(j)
                    const d = fmtDay(j.date)
                    const sub = jobSub(j)
                    return (
                      <tr
                        key={j.id}
                        onClick={() => void openRow(j)}
                        className={`cursor-pointer transition-colors hover:bg-gray-50 ${selected.has(j.id) ? 'bg-gray-50' : ''} ${
                          openingId === j.id ? 'opacity-60' : ''
                        }`}
                      >
                        {selectable && <td className="py-3 pl-4 align-top">{checkbox(j)}</td>}
                        <td className="whitespace-nowrap px-4 py-3 align-top">
                          <div className="font-medium text-gray-900">{d.full}</div>
                          {fmtTime(j) && <div className="text-xs tabular-nums text-gray-500">{fmtTime(j)}</div>}
                        </td>
                        <td className="max-w-[320px] px-4 py-3 align-top">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate font-medium text-gray-900">{jobTitle(j)}</span>
                            {j.recurring_job_id && (
                              <ArrowPathIcon className="h-3.5 w-3.5 flex-shrink-0 text-gray-400" aria-label={t('app.jobsList.recurring', 'Recurring')} />
                            )}
                          </div>
                          {sub && <div className="truncate text-xs text-gray-500">{sub}</div>}
                        </td>
                        {clientId == null && (
                          <td className="max-w-[220px] px-4 py-3 align-top">
                            <div className="truncate text-gray-800">{j.client_name || '—'}</div>
                            {(j.address || j.city) && (
                              <div className="truncate text-xs text-gray-500">{[j.address, j.city].filter(Boolean).join(', ')}</div>
                            )}
                          </td>
                        )}
                        <td className="hidden max-w-[160px] truncate px-4 py-3 align-top text-gray-600 lg:table-cell">
                          {j.assigned_name || <span className="text-gray-400">—</span>}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 align-top">
                          <span className={`inline-flex rounded px-1.5 py-0.5 text-xs font-medium ${b.cls}`}>{b.label}</span>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right align-top tabular-nums text-gray-900">
                          {j.value > 0 ? formatMoney(j.value, country) : <span className="text-gray-400">—</span>}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            <ul className="divide-y divide-gray-100 overflow-hidden rounded-lg border border-gray-200 bg-white md:hidden">
              {jobs.map((j) => {
                const b = badge(j)
                const d = fmtDay(j.date)
                const sub = clientId == null ? j.client_name : jobSub(j)
                return (
                  <li key={j.id}>
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => void openRow(j)}
                      onKeyDown={(e) => e.key === 'Enter' && void openRow(j)}
                      className={`flex items-start gap-3 px-4 py-3 active:bg-gray-50 ${selected.has(j.id) ? 'bg-gray-50' : ''} ${
                        openingId === j.id ? 'opacity-60' : ''
                      }`}
                    >
                      {selectable && <div className="pt-2.5">{checkbox(j)}</div>}
                      <div className="flex h-11 w-11 flex-shrink-0 flex-col items-center justify-center rounded-md border border-gray-200 leading-none">
                        <span className="text-[15px] font-semibold tabular-nums text-gray-900">{d.day}</span>
                        <span className="mt-0.5 text-[10px] font-medium uppercase text-gray-500">{d.month}</span>
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-2">
                          <span className="truncate text-sm font-medium text-gray-900">{jobTitle(j)}</span>
                          <span className="flex-shrink-0 text-sm tabular-nums text-gray-900">{j.value > 0 ? formatMoney(j.value, country) : ''}</span>
                        </div>
                        {sub && <div className="truncate text-xs text-gray-500">{sub}</div>}
                        <div className="mt-1 flex items-center gap-2">
                          <span className={`inline-flex rounded px-1.5 py-0.5 text-[11px] font-medium ${b.cls}`}>{b.label}</span>
                          {fmtTime(j) && <span className="text-[11px] tabular-nums text-gray-500">{fmtTime(j)}</span>}
                          {j.recurring_job_id && <ArrowPathIcon className="h-3 w-3 text-gray-400" />}
                        </div>
                      </div>
                    </div>
                  </li>
                )
              })}
            </ul>

            <p className="mt-3 text-xs tabular-nums text-gray-400">
              {jobs.length >= limit
                ? t('app.jobsList.limited', 'Showing the first {n}. Narrow the filters to see more.').replace('{n}', String(limit))
                : t('app.jobsList.count', '{n} jobs').replace('{n}', String(jobs.length))}
            </p>
          </>
        )}
      </div>

      {selectable && selectedJobs.length > 0 && (
        <div className="fixed inset-x-3 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-40 rounded-lg border border-gray-200 bg-white shadow-xl md:bottom-5 md:left-auto md:right-6 md:w-[420px]">
          <div className="flex items-center gap-3 px-4 py-3">
            <div className="min-w-0 flex-1 text-sm">
              <div className="font-semibold text-gray-900">
                {t('app.jobsList.selected', '{n} selected').replace('{n}', String(selectedJobs.length))}
              </div>
              <div className="truncate text-xs text-gray-500">
                {[selectedJobs[0]?.client_name, selectedValue > 0 ? formatMoney(selectedValue, country) : ''].filter(Boolean).join(' · ')}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSelected(new Set())}
              className="h-10 rounded-lg px-3 text-sm font-medium text-gray-600 hover:bg-gray-100"
            >
              {t('app.common.clear', 'Clear')}
            </button>
            <button
              type="button"
              onClick={createInvoice}
              className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#193434] px-4 text-sm font-semibold text-white hover:bg-[#244444]"
            >
              <DocumentTextIcon className="h-4 w-4" />
              {t('app.jobsList.createInvoice', 'Create invoice')}
            </button>
          </div>
        </div>
      )}

      <JobViewSlideout
        isOpen={!!openJob}
        onClose={() => setOpenJob(null)}
        job={openJob}
        onJobUpdated={() => void load()}
      />
    </AppLayout>
  )
}
