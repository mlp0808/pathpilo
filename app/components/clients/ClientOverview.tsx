'use client'

import { type ReactNode } from 'react'
import Link from 'next/link'
import {
  CalendarDaysIcon,
  PlusIcon,
  ChevronRightIcon,
  ExclamationTriangleIcon,
  ArrowPathIcon,
  DocumentTextIcon,
  BanknotesIcon,
  MapPinIcon,
  PhoneIcon,
  EnvelopeIcon,
  ArrowTrendingUpIcon,
  ArrowTrendingDownIcon,
  CheckCircleIcon,
  UserCircleIcon,
} from '@heroicons/react/24/outline'
import { useAppI18n } from '../I18nProvider'
import { UpcomingList, VisitCalendar, type UpcomingJob, type VisitCalendarData } from './ClientUpcoming'
import { formatMoney } from '../../config/countryRules'
import { useCompanyCountryCode } from '../../hooks/useCompanyCountryCode'

export type OverviewJob = {
  id: number
  status: string
  title: string | null
  note: string | null
  value: number
  minutes: number
  invoice_id: number | null
  date: string | null
  time_from: string | null
  time_to: string | null
  assigned_user_id: number | null
  assigned_name: string | null
  services: string[]
  eta?: string | null
}

export type ClientOverviewData = {
  stats: {
    completed_count: number
    upcoming_count: number
    past_open_count: number
    revenue_total: number
    revenue_12m: number
    revenue_prev_12m: number
    booked_value: number
    avg_value: number | null
    avg_minutes: number | null
    first_visit: string | null
    last_visit: string | null
    unbilled_count: number
    unbilled_amount: number
    cadence_days: number | null
  }
  invoices: {
    outstanding: number
    open_count: number
    overdue_count: number
    overdue_amount: number
    draft_count: number
    paid_total: number
    avg_days_to_pay: number | null
  }
  monthly: { month: string; visits: number; revenue: number }[]
  upcoming: OverviewJob[]
  recent: OverviewJob[]
  calendar?: VisitCalendarData
  top_services: { title: string; count: number; revenue: number }[]
  team: { id: number; name: string | null; visits: number }[]
  offers: {
    id: number
    title: string | null
    status: string
    price: number | null
    offer_number: number | null
    valid_until: string | null
    sent_at: string | null
    viewed_at: string | null
    accepted_at?: string | null
    created_at: string
  }[]
}

export type OverviewClient = {
  client_type: 'person' | 'company'
  email: string | null
  phone: string | null
  created_at: string
  allowed_weekdays?: number[] | null
  scheduling_flexibility?: string | null
}

export type JobListStatus = 'upcoming' | 'overdue' | 'completed' | 'uninvoiced' | 'cancelled'

export type OverviewLinks = {
  jobs: (status?: JobListStatus) => string
  invoices: string
  subscriptions: string
  offers: string
  offer: (id: number) => string
}

function parseYmd(s: string) {
  return new Date(`${s.slice(0, 10)}T12:00:00`)
}

function dayDiff(s: string) {
  const today = new Date()
  today.setHours(12, 0, 0, 0)
  return Math.round((parseYmd(s).getTime() - today.getTime()) / 86400000)
}

function addDays(s: string, n: number) {
  const d = parseYmd(s)
  d.setDate(d.getDate() + n)
  return d
}

function initials(name: string | null) {
  if (!name) return '?'
  const parts = name.trim().split(/\s+/)
  return ((parts[0]?.[0] || '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase()
}

const PANEL = 'overflow-hidden rounded-lg border border-gray-200 bg-white'

function Section({
  title,
  link,
  action,
  children,
  id,
}: {
  title?: string
  link?: { href: string; label: string }
  action?: ReactNode
  children: ReactNode
  id?: string
}) {
  return (
    <section id={id} className="scroll-mt-20 border-t border-gray-100 px-4 py-4 first:border-t-0 sm:px-5">
      {(title || link || action) && (
        <div className="mb-3 flex items-center justify-between gap-3">
          {title && <h3 className="text-[13px] font-semibold text-gray-900">{title}</h3>}
          {link && (
            <Link href={link.href} className="inline-flex items-center gap-0.5 text-xs font-medium text-gray-500 hover:text-gray-900">
              {link.label}
              <ChevronRightIcon className="h-3.5 w-3.5" />
            </Link>
          )}
          {action}
        </div>
      )}
      {children}
    </section>
  )
}

function EmptyAction({ icon, title, hint, onClick }: { icon: ReactNode; title: string; hint?: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-3 rounded-lg border border-dashed border-gray-300 px-3 py-2.5 text-left text-gray-500 transition-colors hover:border-gray-400 hover:text-gray-900"
    >
      <span className="flex-shrink-0">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] font-medium">{title}</span>
        {hint && <span className="block text-xs text-gray-400">{hint}</span>}
      </span>
      <PlusIcon className="h-4 w-4 flex-shrink-0" />
    </button>
  )
}

export default function ClientOverview({
  client,
  data,
  loading,
  subscriptions,
  location,
  mapsUrl,
  links,
  routeHref,
  onOpenJob,
  onOpenSubscription,
  onOpenProfile,
  onNewJob,
  onNewSubscription,
  onNewOffer,
}: {
  client: OverviewClient
  data: ClientOverviewData | null
  loading: boolean
  subscriptions: any[]
  location: string
  mapsUrl: string | null
  links: OverviewLinks
  routeHref: (job: UpcomingJob) => string | null
  onOpenJob: (jobId: number) => void
  onOpenSubscription: (sub: any) => void
  onOpenProfile: () => void
  onNewJob: (date?: string) => void
  onNewSubscription: () => void
  onNewOffer: () => void
}) {
  const { t, locale } = useAppI18n()
  const country = useCompanyCountryCode()
  const dateLocale = locale === 'da' ? 'da-DK' : 'en-GB'
  const money = (n: number | null | undefined) => formatMoney(Number(n) || 0, country)

  const shortDate = (s: string) => {
    const d = parseYmd(s)
    const sameYear = d.getFullYear() === new Date().getFullYear()
    return d.toLocaleDateString(dateLocale, { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) })
  }
  const relative = (s: string) => {
    const diff = dayDiff(s)
    if (diff === 0) return t('app.date.today')
    if (diff === 1) return t('app.date.tomorrow', 'Tomorrow')
    if (diff === -1) return t('app.date.yesterday')
    try {
      const rtf = new Intl.RelativeTimeFormat(dateLocale, { numeric: 'auto' })
      const abs = Math.abs(diff)
      if (abs < 14) return rtf.format(diff, 'day')
      if (abs < 60) return rtf.format(Math.round(diff / 7), 'week')
      if (abs < 365) return rtf.format(Math.round(diff / 30), 'month')
      return rtf.format(Math.round(diff / 365), 'year')
    } catch {
      return shortDate(s)
    }
  }
  const minutesLabel = (m: number) => {
    const v = Math.round(m)
    if (v < 60) return `${v} min`
    return v % 60 ? `${Math.floor(v / 60)} h ${v % 60} min` : `${Math.floor(v / 60)} h`
  }
  const cadenceLabel = (days: number) =>
    days >= 14
      ? t('app.clientOverview.everyWeeks', 'About every {n} weeks').replace('{n}', String(Math.round(days / 7)))
      : t('app.clientOverview.everyDays', 'About every {n} days').replace('{n}', String(days))
  if (loading && !data) {
    return (
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-6">
        <div className={`${PANEL} space-y-px`}>
          <div className="h-40 animate-pulse bg-gray-100" />
          <div className="h-24 animate-pulse bg-gray-50" />
          <div className="h-48 animate-pulse bg-gray-50" />
        </div>
        <div className={`${PANEL} h-80 animate-pulse`} />
      </div>
    )
  }

  const s = data?.stats
  const inv = data?.invoices
  const upcoming = data?.upcoming || []
  const activeSubs = subscriptions.filter((sub) => sub.is_active)

  let dueHint: { text: string; late: boolean } | null = null
  if (upcoming.length === 0 && s?.cadence_days && s.last_visit) {
    const due = addDays(s.last_visit, s.cadence_days)
    const dueYmd = `${due.getFullYear()}-${String(due.getMonth() + 1).padStart(2, '0')}-${String(due.getDate()).padStart(2, '0')}`
    const late = dayDiff(dueYmd) < 0
    dueHint = {
      late,
      text: (late
        ? t('app.clientOverview.dueLate', 'Due for a visit since {date}')
        : t('app.clientOverview.dueSoon', 'Next visit due around {date}')
      ).replace('{date}', shortDate(dueYmd)),
    }
  }

  const trend =
    s && s.revenue_prev_12m > 0 ? Math.round(((s.revenue_12m - s.revenue_prev_12m) / s.revenue_prev_12m) * 100) : null

  const months = data?.monthly || []
  const maxMonth = Math.max(1, ...months.map((m) => m.revenue))
  const visits12 = months.reduce((sum, m) => sum + m.visits, 0)
  const nowKey = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`

  const weekdayName = (dow: number) => new Date(2024, 0, 7 + dow).toLocaleDateString(dateLocale, { weekday: 'long' })
  const subLabel = (sub: any) => {
    const n = Number(sub.interval_value || sub.interval_weeks || 1)
    if (sub.recurrence_type === 'monthly') {
      return (n > 1 ? t('app.clientOverview.subMonthlyN', 'Every {n} months') : t('app.clientOverview.subMonthly', 'Every month')).replace(
        '{n}',
        String(n),
      )
    }
    if (sub.day_of_week !== null && sub.day_of_week !== undefined) {
      return (n > 1 ? t('app.clientOverview.subWeeklyN', 'Every {n} weeks, {day}') : t('app.clientOverview.subWeekly', 'Every week, {day}'))
        .replace('{n}', String(n))
        .replace('{day}', weekdayName(Number(sub.day_of_week)))
    }
    return t('app.clientOverview.subRecurring', 'Recurring')
  }

  const allowedDays = Array.isArray(client.allowed_weekdays) ? client.allowed_weekdays : []
  const since = parseYmd(
    [s?.first_visit, client.created_at]
      .filter((d): d is string => !!d)
      .map((d) => d.slice(0, 10))
      .sort()[0] || new Date().toISOString().slice(0, 10),
  ).toLocaleDateString(dateLocale, { month: 'short', year: 'numeric' })

  const stats = [
    {
      label: t('app.clientOverview.statRevenue', 'Revenue, 12 months'),
      value: money(s?.revenue_12m),
      sub:
        trend !== null ? (
          <span className={`inline-flex items-center gap-1 ${trend >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>
            {trend >= 0 ? <ArrowTrendingUpIcon className="h-3.5 w-3.5" /> : <ArrowTrendingDownIcon className="h-3.5 w-3.5" />}
            {t('app.clientOverview.vsLastYear', '{pct} vs last year').replace('{pct}', `${trend >= 0 ? '+' : ''}${trend}%`)}
          </span>
        ) : (
          t('app.clientOverview.lifetime', '{amount} all time').replace('{amount}', money(s?.revenue_total))
        ),
    },
    {
      label: t('app.clientOverview.statVisits', 'Visits done'),
      value: String(s?.completed_count || 0),
      sub: s?.cadence_days ? cadenceLabel(s.cadence_days) : '—',
    },
    {
      label: t('app.clientOverview.statAvg', 'Average visit'),
      value: s?.avg_value ? money(s.avg_value) : '—',
      sub: s?.avg_minutes ? t('app.clientOverview.onSite', '{time} on site').replace('{time}', minutesLabel(s.avg_minutes)) : '—',
    },
    {
      label: t('app.clientOverview.statSince', 'Client since'),
      value: since,
      sub: s?.last_visit
        ? t('app.clientOverview.lastVisit', 'Last {when}').replace('{when}', relative(s.last_visit))
        : t('app.clientOverview.noVisitsYet', 'No visits yet'),
    },
  ]

  const offerStatus = (offer: ClientOverviewData['offers'][number]) => {
    if (offer.status === 'accepted') {
      return {
        text: offer.accepted_at
          ? t('app.clientOverview.offerAcceptedOn', 'Accepted {date}').replace('{date}', shortDate(offer.accepted_at))
          : t('app.clientOverview.offerAccepted', 'Accepted'),
        tone: 'text-emerald-700',
      }
    }
    if (offer.status === 'draft') return { text: t('app.clientOverview.offerDraft', 'Draft'), tone: 'text-gray-500' }
    if (offer.viewed_at) return { text: t('app.clientOverview.offerViewed', 'Seen by client'), tone: 'text-sky-700' }
    return { text: t('app.clientOverview.offerSent', 'Sent, not opened yet'), tone: 'text-gray-500' }
  }

  return (
    <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-6">
      <div className={PANEL}>
        <Section title={t('app.clientUpcoming.title', 'Upcoming visits')}>
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_216px]">
            <UpcomingList
              upcoming={upcoming}
              totalCount={s?.upcoming_count || 0}
              allHref={links.jobs('upcoming')}
              emptyHint={dueHint?.text || null}
              dueLate={!!dueHint?.late}
              onOpenJob={onOpenJob}
              onNewJob={() => onNewJob()}
            />
            {data?.calendar && (
              <div className="border-t border-gray-100 pt-4 lg:border-l lg:border-t-0 lg:pl-5 lg:pt-0">
                <VisitCalendar
                  data={data.calendar}
                  allowedWeekdays={allowedDays.length < 7 ? allowedDays : []}
                  routeHref={routeHref}
                  onOpenJob={onOpenJob}
                  onNewJob={(date) => onNewJob(date)}
                />
              </div>
            )}
          </div>
        </Section>

        {(s?.past_open_count || 0) > 0 && (
          <Link
            href={links.jobs('overdue')}
            className="flex items-center gap-3 border-t border-amber-100 bg-amber-50 px-4 py-2.5 text-[13px] text-amber-800 hover:bg-amber-100 sm:px-5"
          >
            <ExclamationTriangleIcon className="h-4 w-4 flex-shrink-0" />
            <span className="min-w-0 flex-1">
              {(s!.past_open_count === 1
                ? t('app.clientOverview.pastOpenOne', '1 past visit is not marked as done')
                : t('app.clientOverview.pastOpen', '{n} past visits are not marked as done')
              ).replace('{n}', String(s!.past_open_count))}
            </span>
            <ChevronRightIcon className="h-4 w-4" />
          </Link>
        )}

        <div className="grid grid-cols-2 gap-px border-t border-gray-100 bg-gray-100 sm:grid-cols-4">
          {stats.map((tile) => (
            <div key={tile.label} className="min-w-0 bg-white px-4 py-3.5 sm:px-5">
              <div className="truncate text-[11px] font-medium text-gray-500">{tile.label}</div>
              <div className="mt-0.5 truncate text-lg font-semibold tabular-nums text-gray-900">{tile.value}</div>
              <div className="mt-0.5 truncate text-[11px] text-gray-500">{tile.sub}</div>
            </div>
          ))}
        </div>

        <Section
          title={t('app.clientOverview.activity', 'Last 12 months')}
          action={
            <span className="text-xs text-gray-500">
              {(visits12 === 1 ? t('app.clientOverview.visitsCountOne', '1 visit') : t('app.clientOverview.visitsCount', '{n} visits')).replace(
                '{n}',
                String(visits12),
              )}
            </span>
          }
        >
          <div className="flex h-28 items-end gap-1 sm:gap-1.5">
            {months.map((m) => {
              const h = m.revenue > 0 ? Math.max(8, Math.round((m.revenue / maxMonth) * 100)) : 0
              const label = parseYmd(`${m.month}-01`).toLocaleDateString(dateLocale, { month: 'short' })
              return (
                <div key={m.month} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1.5" title={`${label}: ${money(m.revenue)} · ${m.visits}`}>
                  <div className="relative flex w-full flex-1 items-end">
                    {m.visits > 0 && (
                      <span className="absolute inset-x-0 text-center text-[10px] font-semibold text-gray-500" style={{ bottom: `calc(${h}% + 2px)` }}>
                        {m.visits}
                      </span>
                    )}
                    <div
                      className={`w-full rounded-sm ${m.month === nowKey ? 'bg-accent-500' : m.revenue > 0 ? 'bg-[#193434]' : 'bg-gray-100'}`}
                      style={{ height: m.revenue > 0 ? `${h}%` : '3px' }}
                    />
                  </div>
                  <span className={`text-[10px] ${m.month === nowKey ? 'font-semibold text-gray-900' : 'text-gray-400'}`}>
                    {label.replace('.', '').slice(0, 3)}
                  </span>
                </div>
              )
            })}
          </div>
        </Section>

        <Section title={t('app.clientOverview.recent', 'Recent visits')} link={{ href: links.jobs(), label: t('app.clientOverview.allJobs', 'All jobs') }}>
          {data?.recent?.length ? (
            <ul className="-mx-4 -mb-4 divide-y divide-gray-100 border-t border-gray-100 sm:-mx-5">
              {data.recent.map((job) => {
                const d = job.date ? parseYmd(job.date) : null
                return (
                  <li key={job.id}>
                    <button type="button" onClick={() => onOpenJob(job.id)} className="flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-gray-50 sm:px-5">
                      <span className="w-10 flex-shrink-0 text-center">
                        <span className="block text-[10px] font-medium uppercase text-gray-400">
                          {d ? d.toLocaleDateString(dateLocale, { month: 'short' }).replace('.', '') : ''}
                        </span>
                        <span className="block text-base font-semibold leading-tight text-gray-900">{d ? d.getDate() : '—'}</span>
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-baseline justify-between gap-3">
                          <span className="truncate text-sm font-medium text-gray-900">
                            {job.services.join(', ') || job.title || t('app.clientOverview.visit', 'Visit')}
                          </span>
                          <span className="flex-shrink-0 text-sm font-semibold tabular-nums text-gray-900">{money(job.value)}</span>
                        </span>
                        <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-gray-500">
                          {job.assigned_name && <span>{job.assigned_name}</span>}
                          {job.minutes > 0 && <span>· {minutesLabel(job.minutes)}</span>}
                          <span>·</span>
                          {job.invoice_id ? (
                            <span>{t('app.clientOverview.invoiced', 'Invoiced')}</span>
                          ) : (
                            <span className="font-medium text-amber-700">{t('app.clientOverview.notInvoiced', 'Not invoiced')}</span>
                          )}
                        </span>
                        {job.note && <span className="mt-1 line-clamp-2 block text-xs italic text-gray-500">{job.note}</span>}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          ) : (
            <p className="py-2 text-sm text-gray-400">{t('app.clientOverview.noVisitsYet', 'No visits yet')}</p>
          )}
        </Section>
      </div>

      <div className={PANEL}>
        <Section title={t('app.clientOverview.money', 'Money')} link={{ href: links.invoices, label: t('app.clientOverview.invoices', 'Invoices') }}>
          <div className="flex items-end justify-between gap-3">
            <div>
              <div className="text-[11px] font-medium text-gray-500">{t('app.clientOverview.outstanding', 'Waiting for payment')}</div>
              <div className={`text-2xl font-semibold tabular-nums ${(inv?.overdue_count || 0) > 0 ? 'text-red-600' : 'text-gray-900'}`}>{money(inv?.outstanding)}</div>
            </div>
            {(inv?.overdue_count || 0) > 0 && (
              <span className="mb-1 rounded-md bg-red-50 px-1.5 py-0.5 text-[11px] font-semibold text-red-600">
                {t('app.clientOverview.overdueAmount', '{amount} overdue').replace('{amount}', money(inv?.overdue_amount))}
              </span>
            )}
          </div>
          {(s?.unbilled_count || 0) > 0 && (
            <Link
              href={links.jobs('uninvoiced')}
              className="mt-3 flex items-center gap-3 rounded-lg border border-gray-200 px-3 py-2.5 hover:border-gray-300 hover:bg-gray-50"
            >
              <BanknotesIcon className="h-5 w-5 flex-shrink-0 text-gray-500" />
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-medium text-gray-900">
                  {(s!.unbilled_count === 1
                    ? t('app.clientOverview.unbilledOne', '1 visit not invoiced')
                    : t('app.clientOverview.unbilled', '{n} visits not invoiced')
                  ).replace('{n}', String(s!.unbilled_count))}
                </span>
                <span className="block text-xs text-gray-500">
                  {t('app.clientOverview.unbilledAction', '{amount} ready to invoice').replace('{amount}', money(s!.unbilled_amount))}
                </span>
              </span>
              <ChevronRightIcon className="h-4 w-4 text-gray-400" />
            </Link>
          )}
          <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
            <div>
              <dt className="text-gray-500">{t('app.clientOverview.paidTotal', 'Paid in total')}</dt>
              <dd className="font-semibold tabular-nums text-gray-900">{money(inv?.paid_total)}</dd>
            </div>
            <div>
              <dt className="text-gray-500">{t('app.clientOverview.daysToPay', 'Pays after')}</dt>
              <dd className="font-semibold text-gray-900">
                {inv?.avg_days_to_pay != null
                  ? t('app.clientOverview.daysN', '{n} days').replace('{n}', String(Math.max(0, Math.round(inv.avg_days_to_pay))))
                  : '—'}
              </dd>
            </div>
            {(s?.booked_value || 0) > 0 && (
              <div>
                <dt className="text-gray-500">{t('app.clientOverview.booked', 'Booked ahead')}</dt>
                <dd className="font-semibold tabular-nums text-gray-900">{money(s?.booked_value)}</dd>
              </div>
            )}
            {(inv?.draft_count || 0) > 0 && (
              <div>
                <dt className="text-gray-500">{t('app.clientOverview.drafts', 'Draft invoices')}</dt>
                <dd className="font-semibold text-gray-900">{inv?.draft_count}</dd>
              </div>
            )}
          </dl>
        </Section>

        <Section
          id="subscriptions"
          title={t('app.clientOverview.subscriptions', 'Subscriptions')}
          link={activeSubs.length ? { href: links.subscriptions, label: t('app.clientOverview.seeAll', 'See all') } : undefined}
        >
          {activeSubs.length ? (
            <ul className="-mx-2 space-y-0.5">
              {activeSubs.slice(0, 4).map((sub) => (
                <li key={sub.id}>
                  <button
                    type="button"
                    onClick={() => onOpenSubscription(sub)}
                    className="flex w-full items-center gap-3 rounded-md px-2 py-2 text-left hover:bg-gray-50"
                  >
                    <ArrowPathIcon className={`h-4 w-4 flex-shrink-0 ${sub.paused_at ? 'text-amber-500' : 'text-gray-400'}`} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-medium text-gray-900">{sub.title}</span>
                      <span className={`block truncate text-xs ${sub.paused_at ? 'text-amber-700' : 'text-gray-500'}`}>
                        {sub.paused_at ? t('app.clientOverview.paused', 'Paused') : subLabel(sub)}
                        {sub.scheduled_time_from ? ` · ${String(sub.scheduled_time_from).slice(0, 5)}` : ''}
                      </span>
                    </span>
                    <ChevronRightIcon className="h-4 w-4 flex-shrink-0 text-gray-300" />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyAction
              icon={<ArrowPathIcon className="h-5 w-5" />}
              title={t('app.clientOverview.setUpRecurring', 'Set up recurring visits')}
              hint={t('app.clientOverview.setUpRecurringHint', 'Visits are booked automatically.')}
              onClick={onNewSubscription}
            />
          )}
        </Section>

        <Section
          title={t('app.clientOverview.offers', 'Offers')}
          link={data?.offers?.length ? { href: links.offers, label: t('app.clientOverview.allOffers', 'All offers') } : undefined}
        >
          {data?.offers?.length ? (
            <ul className="-mx-2 space-y-0.5">
              {data.offers.map((offer) => {
                const st = offerStatus(offer)
                return (
                  <li key={offer.id}>
                    <Link href={links.offer(offer.id)} className="flex items-center gap-3 rounded-md px-2 py-2 hover:bg-gray-50">
                      {offer.status === 'accepted' ? (
                        <CheckCircleIcon className="h-4 w-4 flex-shrink-0 text-emerald-600" />
                      ) : (
                        <DocumentTextIcon className="h-4 w-4 flex-shrink-0 text-gray-400" />
                      )}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-medium text-gray-900">
                          {offer.title || t('app.clientOverview.offer', 'Offer')}
                          {offer.offer_number ? <span className="font-normal text-gray-400"> #{offer.offer_number}</span> : null}
                        </span>
                        <span className={`block truncate text-xs ${st.tone}`}>
                          {st.text}
                          {offer.status !== 'accepted' && offer.valid_until
                            ? ` · ${t('app.clientOverview.validUntil', 'until {date}').replace('{date}', shortDate(offer.valid_until))}`
                            : ''}
                        </span>
                      </span>
                      {offer.price != null && <span className="text-[13px] font-semibold tabular-nums text-gray-900">{money(offer.price)}</span>}
                    </Link>
                  </li>
                )
              })}
            </ul>
          ) : (
            <EmptyAction icon={<DocumentTextIcon className="h-5 w-5" />} title={t('app.clientOverview.sendOffer', 'Send an offer')} onClick={onNewOffer} />
          )}
        </Section>

        {data?.top_services?.length ? (
          <Section title={t('app.clientOverview.whatTheyBuy', 'What they usually get')}>
            <ul className="space-y-2.5">
              {data.top_services.map((svc) => {
                const max = data.top_services[0]?.count || 1
                return (
                  <li key={svc.title}>
                    <div className="flex items-baseline justify-between gap-2 text-[13px]">
                      <span className="truncate text-gray-800">{svc.title}</span>
                      <span className="flex-shrink-0 text-xs tabular-nums text-gray-500">{svc.count}×</span>
                    </div>
                    <div className="mt-1 h-1 overflow-hidden rounded-full bg-gray-100">
                      <div className="h-full rounded-full bg-[#193434]" style={{ width: `${Math.max(6, (svc.count / max) * 100)}%` }} />
                    </div>
                  </li>
                )
              })}
            </ul>
          </Section>
        ) : null}

        {data?.team?.length ? (
          <Section title={t('app.clientOverview.whoVisits', 'Usually visited by')}>
            <ul className="space-y-2">
              {data.team.map((member) => (
                <li key={member.id} className="flex items-center gap-2.5 text-[13px]">
                  <span className="flex h-7 w-7 items-center justify-center rounded-full bg-gray-100 text-[10px] font-semibold text-gray-700">{initials(member.name)}</span>
                  <span className="min-w-0 flex-1 truncate text-gray-800">{member.name || '—'}</span>
                  <span className="text-xs text-gray-500">
                    {(member.visits === 1 ? t('app.clientOverview.visitsCountOne', '1 visit') : t('app.clientOverview.visitsCount', '{n} visits')).replace(
                      '{n}',
                      String(member.visits),
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </Section>
        ) : null}

        <Section title={t('app.clientOverview.details', 'Details')}>
          <ul className="space-y-2.5 text-[13px]">
            {location && (
              <li>
                {mapsUrl ? (
                  <a href={mapsUrl} target="_blank" rel="noreferrer" className="flex items-start gap-2.5 text-gray-700 hover:text-gray-900">
                    <MapPinIcon className="mt-0.5 h-4 w-4 flex-shrink-0 text-gray-400" />
                    <span>{location}</span>
                  </a>
                ) : (
                  <span className="flex items-start gap-2.5 text-gray-700">
                    <MapPinIcon className="mt-0.5 h-4 w-4 flex-shrink-0 text-gray-400" />
                    {location}
                  </span>
                )}
              </li>
            )}
            {client.phone && (
              <li>
                <a href={`tel:${client.phone.replace(/\s+/g, '')}`} className="flex items-center gap-2.5 text-gray-700 hover:text-gray-900">
                  <PhoneIcon className="h-4 w-4 flex-shrink-0 text-gray-400" />
                  {client.phone}
                </a>
              </li>
            )}
            {client.email && (
              <li>
                <a href={`mailto:${client.email}`} className="flex items-center gap-2.5 break-all text-gray-700 hover:text-gray-900">
                  <EnvelopeIcon className="h-4 w-4 flex-shrink-0 text-gray-400" />
                  {client.email}
                </a>
              </li>
            )}
            {allowedDays.length > 0 && allowedDays.length < 7 && (
              <li className="flex items-start gap-2.5 text-gray-700">
                <CalendarDaysIcon className="mt-0.5 h-4 w-4 flex-shrink-0 text-gray-400" />
                <span>
                  {t('app.clientOverview.onlyDays', 'Only on {days}').replace(
                    '{days}',
                    allowedDays
                      .slice()
                      .sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7))
                      .map((d) => new Date(2024, 0, 7 + d).toLocaleDateString(dateLocale, { weekday: 'short' }))
                      .join(', '),
                  )}
                </span>
              </li>
            )}
          </ul>
          <button
            type="button"
            onClick={onOpenProfile}
            className="mt-4 flex h-10 w-full items-center justify-center gap-2 rounded-lg border border-gray-200 text-sm font-medium text-gray-700 hover:bg-gray-50"
          >
            <UserCircleIcon className="h-[18px] w-[18px]" />
            {t('app.clientOverview.openProfile', 'Profile and billing details')}
          </button>
        </Section>
      </div>
    </div>
  )
}
