'use client'

import { useState, useEffect, useMemo } from 'react'
import { useRouter, useParams } from 'next/navigation'
import {
  MagnifyingGlassIcon,
  XMarkIcon,
  PlusIcon,
  PhoneIcon,
  ArrowPathIcon,
  BuildingOffice2Icon,
  ChatBubbleBottomCenterTextIcon,
  CalendarDaysIcon,
  ChevronRightIcon,
  ChevronDownIcon,
  ArrowsUpDownIcon,
  FunnelIcon,
  UsersIcon,
} from '@heroicons/react/24/outline'
import AppLayout from '../../components/AppLayout'
import AddClientModal from '../../components/AddClientModal'
import { useAppI18n } from '../../components/I18nProvider'
import { apiUrl } from '../../utils/api'
import { requestGuidesRefresh } from '../../config/guideEvents'
import { formatMoney } from '../../config/countryRules'
import { useCompanyCountryCode } from '../../hooks/useCompanyCountryCode'

interface Client {
  id: number
  client_type: 'person' | 'company'
  name: string
  last_name: string | null
  address: string | null
  zip_code: string | null
  city: string | null
  phone: string | null
  email: string | null
  created_at: string
  completed_count?: number
  last_visit_date?: string | null
  next_visit_date?: string | null
  active_subscriptions?: number
  outstanding_amount?: number
  overdue_count?: number
  note_count?: number
}

type Filter = 'all' | 'recurring' | 'unpaid' | 'unbooked' | 'company'
type Sort = 'name' | 'next' | 'recent'

const AVATAR_TONES = [
  'bg-[#BFD1C5] text-[#193434]',
  'bg-amber-100 text-amber-800',
  'bg-sky-100 text-sky-800',
  'bg-violet-100 text-violet-800',
  'bg-rose-100 text-rose-800',
  'bg-emerald-100 text-emerald-800',
]

function fullNameOf(c: Client) {
  return `${c.name}${c.last_name ? ' ' + c.last_name : ''}`
}

function initialsOf(c: Client) {
  return ((c.name?.[0] || '') + (c.last_name?.[0] || '')).toUpperCase() || '?'
}

function parseYmd(s: string) {
  return new Date(`${s.slice(0, 10)}T12:00:00`)
}

function daysFromToday(s: string) {
  const d = parseYmd(s)
  const today = new Date()
  today.setHours(12, 0, 0, 0)
  return Math.round((d.getTime() - today.getTime()) / 86400000)
}

export default function ClientsPage() {
  const { t, locale } = useAppI18n()
  const router = useRouter()
  const params = useParams() as any
  const companySlug = params?.company as string | undefined
  const country = useCompanyCountryCode()
  const dateLocale = locale === 'da' ? 'da-DK' : 'en-GB'

  const [clients, setClients] = useState<Client[]>([])
  const [searchTerm, setSearchTerm] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [isAddModalOpen, setIsAddModalOpen] = useState(false)
  const [filter, setFilter] = useState<Filter>('all')
  const [sort, setSort] = useState<Sort>('name')

  useEffect(() => { fetchClients() }, [])

  const fetchClients = async () => {
    try {
      setLoading(true)
      const token = localStorage.getItem('token')
      const response = await fetch(apiUrl('/clients'), {
        headers: { 'Authorization': `Bearer ${token}` }
      })
      const data = await response.json()
      if (response.ok) setClients(data.clients)
      else setError(data.error || t('app.clientsList.errFetch'))
    } catch {
      setError(t('app.clientsList.errNetwork'))
    } finally {
      setLoading(false)
    }
  }

  const matchesFilter = (c: Client, f: Filter) => {
    switch (f) {
      case 'recurring': return (c.active_subscriptions || 0) > 0
      case 'unpaid': return (c.outstanding_amount || 0) > 0
      case 'unbooked': return !c.next_visit_date && (c.completed_count || 0) > 0
      case 'company': return c.client_type === 'company'
      default: return true
    }
  }

  const counts = useMemo(() => {
    const out: Record<Filter, number> = { all: clients.length, recurring: 0, unpaid: 0, unbooked: 0, company: 0 }
    for (const c of clients) {
      for (const f of ['recurring', 'unpaid', 'unbooked', 'company'] as const) if (matchesFilter(c, f)) out[f] += 1
    }
    return out
  }, [clients])

  const filtered = useMemo(() => {
    let list = clients.filter((c) => matchesFilter(c, filter))
    const q = searchTerm.trim().toLowerCase()
    if (q) {
      const digits = q.replace(/\s+/g, '')
      list = list.filter((c) => {
        const phone = (c.phone || '').replace(/\s+/g, '').toLowerCase()
        return (
          fullNameOf(c).toLowerCase().includes(q) ||
          (c.email || '').toLowerCase().includes(q) ||
          (digits.length > 1 && phone.includes(digits)) ||
          (c.address || '').toLowerCase().includes(q) ||
          (c.city || '').toLowerCase().includes(q)
        )
      })
    }
    const byName = (a: Client, b: Client) => fullNameOf(a).localeCompare(fullNameOf(b), dateLocale)
    if (sort === 'next') {
      list = [...list].sort((a, b) => {
        if (a.next_visit_date && b.next_visit_date) return a.next_visit_date.localeCompare(b.next_visit_date)
        if (a.next_visit_date) return -1
        if (b.next_visit_date) return 1
        return byName(a, b)
      })
    } else if (sort === 'recent') {
      list = [...list].sort((a, b) => {
        if (a.last_visit_date && b.last_visit_date) return b.last_visit_date.localeCompare(a.last_visit_date)
        if (a.last_visit_date) return -1
        if (b.last_visit_date) return 1
        return byName(a, b)
      })
    } else {
      list = [...list].sort(byName)
    }
    return list
  }, [clients, searchTerm, filter, sort, dateLocale])

  const sections = useMemo(() => {
    if (sort !== 'name' || searchTerm.trim()) return [{ key: '', items: filtered }]
    const map = new Map<string, Client[]>()
    for (const c of filtered) {
      const letter = (fullNameOf(c).trim()[0] || '#').toLocaleUpperCase(dateLocale)
      const key = letter.toLowerCase() !== letter.toUpperCase() ? letter : '#'
      if (!map.has(key)) map.set(key, [])
      map.get(key)!.push(c)
    }
    return Array.from(map.entries()).map(([key, items]) => ({ key, items }))
  }, [filtered, sort, searchTerm, dateLocale])

  const relFmt = useMemo(() => {
    try { return new Intl.RelativeTimeFormat(dateLocale, { numeric: 'auto' }) } catch { return null }
  }, [dateLocale])

  const nextLabel = (s: string) => {
    const diff = daysFromToday(s)
    if (diff === 0) return t('app.date.today')
    if (diff === 1) return t('app.date.tomorrow', 'Tomorrow')
    const d = parseYmd(s)
    if (diff > 1 && diff < 7) return d.toLocaleDateString(dateLocale, { weekday: 'long' })
    return d.toLocaleDateString(dateLocale, { day: 'numeric', month: 'short' })
  }

  const agoLabel = (s: string) => {
    const diff = daysFromToday(s)
    if (!relFmt) return parseYmd(s).toLocaleDateString(dateLocale)
    if (diff > -7) return relFmt.format(diff, 'day')
    if (diff > -60) return relFmt.format(Math.round(diff / 7), 'week')
    if (diff > -365) return relFmt.format(Math.round(diff / 30), 'month')
    return relFmt.format(Math.round(diff / 365), 'year')
  }

  const handleClientAdded = () => {
    fetchClients()
    setIsAddModalOpen(false)
    requestGuidesRefresh()
  }

  const goToClient = (id: number) => {
    router.push(companySlug ? `/${companySlug}/clients/${id}` : `/clients/${id}`)
  }

  const filterChips: { id: Filter; label: string }[] = [
    { id: 'all', label: t('app.clientsList.chipAll', 'All') },
    { id: 'recurring', label: t('app.clientsList.chipRecurring', 'Recurring') },
    { id: 'unbooked', label: t('app.clientsList.chipUnbooked', 'Nothing booked') },
    { id: 'unpaid', label: t('app.clientsList.chipUnpaid', 'Unpaid') },
    { id: 'company', label: t('app.clientsList.chipCompanies', 'Companies') },
  ]

  return (
    <AppLayout>
      <div className="pb-6">
        <div className="mb-4 flex items-center justify-between gap-3 sm:mb-5">
          <div className="min-w-0">
            <h1 className="truncate text-xl font-bold text-primary-500 sm:text-2xl">{t('app.clientsList.title')}</h1>
            <p className="mt-0.5 text-xs text-gray-500 sm:text-sm">
              {clients.length === 1
                ? t('app.clientsList.subtitle').replace('{{count}}', String(clients.length))
                : t('app.clientsList.subtitlePlural').replace('{{count}}', String(clients.length))}
            </p>
          </div>
          <button
            onClick={() => setIsAddModalOpen(true)}
            className="inline-flex h-9 flex-shrink-0 items-center gap-1.5 rounded-lg bg-primary-500 px-3 text-sm font-semibold text-white hover:bg-primary-700 sm:px-4"
          >
            <PlusIcon className="h-4 w-4" strokeWidth={2.25} />
            {t('app.clientsList.newClientShort', 'New client')}
          </button>
        </div>

        <div className="mb-4 flex items-center gap-2">
          <div className="relative min-w-0 flex-1 sm:w-64 sm:flex-none lg:w-80">
            <MagnifyingGlassIcon className="pointer-events-none absolute left-3 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-gray-400" />
            <input
              type="search"
              placeholder={t('app.clientsList.searchPlaceholderShort', 'Search clients')}
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="h-10 w-full rounded-lg border border-gray-200 bg-white pl-9 pr-9 text-base placeholder-gray-400 focus:border-gray-400 focus:outline-none focus:ring-2 focus:ring-gray-900/5 sm:text-sm [&::-webkit-search-cancel-button]:hidden"
            />
            {searchTerm && (
              <button
                onClick={() => setSearchTerm('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-gray-400 hover:text-gray-600"
                aria-label={t('app.common.clear', 'Clear')}
              >
                <XMarkIcon className="h-4 w-4" />
              </button>
            )}
          </div>

          <div className="h-rail no-scrollbar hidden min-w-0 flex-1 sm:block">
            <div className="inline-flex items-center gap-1.5">
              {filterChips.map((chip) => {
                const active = filter === chip.id
                const count = counts[chip.id]
                if (chip.id !== 'all' && count === 0) return null
                return (
                  <button
                    key={chip.id}
                    onClick={() => setFilter(chip.id)}
                    className={`inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 text-xs font-medium transition-colors ${
                      active ? 'border-gray-900 bg-gray-900 text-white' : 'border-gray-200 bg-white text-gray-600 hover:border-gray-300'
                    }`}
                  >
                    {chip.label}
                    <span className={`tabular-nums ${active ? 'text-white/60' : 'text-gray-400'}`}>{count}</span>
                  </button>
                )
              })}
            </div>
          </div>

          <label
            className={`relative flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-lg border sm:hidden ${
              filter !== 'all' ? 'border-gray-900 bg-gray-900 text-white' : 'border-gray-200 bg-white text-gray-600'
            }`}
          >
            <FunnelIcon className="h-[18px] w-[18px]" />
            <select
              value={filter}
              onChange={(e) => setFilter(e.target.value as typeof filter)}
              className="absolute inset-0 h-full w-full cursor-pointer appearance-none opacity-0"
              aria-label={t('app.clientsList.filterLabel', 'Filter')}
            >
              {filterChips
                .filter((chip) => chip.id === 'all' || counts[chip.id] > 0)
                .map((chip) => (
                  <option key={chip.id} value={chip.id}>
                    {chip.label} ({counts[chip.id]})
                  </option>
                ))}
            </select>
          </label>

          <label
            className={`relative flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-lg border sm:w-auto ${
              sort !== 'name' ? 'border-gray-900 bg-gray-900 text-white sm:border-gray-200 sm:bg-white sm:text-gray-600' : 'border-gray-200 bg-white text-gray-600'
            }`}
          >
            <ArrowsUpDownIcon className="h-[18px] w-[18px] sm:hidden" />
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value as Sort)}
              className="absolute inset-0 h-full w-full cursor-pointer appearance-none rounded-lg border-0 bg-transparent py-0 pl-3 pr-8 text-sm font-medium text-gray-600 opacity-0 focus:ring-2 focus:ring-gray-900/10 sm:static sm:opacity-100"
              aria-label={t('app.clientsList.sortLabel', 'Sort')}
            >
              <option value="name">{t('app.clientsList.sortName', 'A to Z')}</option>
              <option value="next">{t('app.clientsList.sortNext', 'Next visit')}</option>
              <option value="recent">{t('app.clientsList.sortRecent', 'Last visit')}</option>
            </select>
            <ChevronDownIcon className="pointer-events-none absolute right-2.5 hidden h-3.5 w-3.5 text-gray-400 sm:block" />
          </label>
        </div>

        {error && (
          <div className="mb-4 flex items-center gap-3 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">
            {error}
            <button onClick={fetchClients} className="ml-auto underline">{t('app.clientsList.retry')}</button>
          </div>
        )}

        {loading ? (
          <div className="space-y-2">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="flex h-[68px] animate-pulse items-center gap-3 rounded-lg bg-white px-4">
                <div className="h-11 w-11 rounded-full bg-gray-100" />
                <div className="flex-1 space-y-2">
                  <div className="h-3 w-1/3 rounded bg-gray-100" />
                  <div className="h-2.5 w-1/2 rounded bg-gray-100" />
                </div>
              </div>
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="rounded-lg border border-dashed border-gray-200 bg-white px-6 py-12 text-center">
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-lg bg-gray-100 text-gray-400">
              <UsersIcon className="h-6 w-6" />
            </div>
            <p className="text-sm font-semibold text-gray-900">
              {searchTerm || filter !== 'all' ? t('app.clientsList.noResults') : t('app.clientsList.empty')}
            </p>
            <p className="mt-1 text-xs text-gray-500">
              {searchTerm || filter !== 'all' ? t('app.clientsList.tryDifferent') : t('app.clientsList.getStarted')}
            </p>
            {!searchTerm && filter === 'all' && (
              <button
                onClick={() => setIsAddModalOpen(true)}
                className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-primary-500 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700"
              >
                <PlusIcon className="h-4 w-4" />
                {t('app.clientsList.newClientShort', 'New client')}
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            {sections.map((section) => (
              <section key={section.key || 'all'}>
                {section.key && (
                  <div className="sticky top-0 z-[5] -mx-1 mb-1.5 bg-page/95 px-2 py-1 text-xs font-bold text-gray-400 backdrop-blur">
                    {section.key}
                  </div>
                )}
                <ul className="overflow-hidden rounded-lg border border-gray-200 bg-white">
                  {section.items.map((client, idx) => {
                    const name = fullNameOf(client)
                    const place = [client.address, client.city].filter(Boolean).join(', ')
                    const outstanding = client.outstanding_amount || 0
                    const overdue = (client.overdue_count || 0) > 0
                    const recurring = (client.active_subscriptions || 0) > 0
                    const notes = client.note_count || 0
                    const visitLine = client.next_visit_date
                      ? { tone: 'text-accent-700', text: t('app.clientsList.nextVisit', 'Next {date}').replace('{date}', nextLabel(client.next_visit_date)) }
                      : client.last_visit_date
                        ? { tone: 'text-gray-400', text: t('app.clientsList.lastVisit', 'Last visit {when}').replace('{when}', agoLabel(client.last_visit_date)) }
                        : null
                    return (
                      <li key={client.id} className={idx > 0 ? 'border-t border-gray-100' : ''}>
                        <div
                          role="button"
                          tabIndex={0}
                          onClick={() => goToClient(client.id)}
                          onKeyDown={(e) => { if (e.key === 'Enter') goToClient(client.id) }}
                          className="flex cursor-pointer items-center gap-3 px-3.5 py-3 transition-colors hover:bg-gray-50 active:bg-gray-100 sm:px-5 lg:grid lg:grid-cols-[minmax(0,2.2fr)_minmax(0,1.2fr)_minmax(0,1fr)_7.5rem] lg:gap-5"
                        >
                          <div className="flex min-w-0 flex-1 items-center gap-3">
                            <div className={`flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full text-sm font-bold ${AVATAR_TONES[client.id % AVATAR_TONES.length]}`}>
                              {client.client_type === 'company' ? <BuildingOffice2Icon className="h-5 w-5" /> : initialsOf(client)}
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span className="truncate text-[15px] font-semibold text-primary-500 sm:text-sm">{name}</span>
                                {recurring && (
                                  <ArrowPathIcon className="h-3.5 w-3.5 flex-shrink-0 text-accent-600" aria-label={t('app.clientsList.chipRecurring', 'Recurring')} />
                                )}
                                {notes > 0 && (
                                  <ChatBubbleBottomCenterTextIcon className="h-3.5 w-3.5 flex-shrink-0 text-gray-400" aria-label={t('app.clientsList.hasNotes', 'Has notes')} />
                                )}
                              </div>
                              <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs">
                                {visitLine && (
                                  <span className={`flex-shrink-0 font-medium lg:hidden ${visitLine.tone}`}>{visitLine.text}</span>
                                )}
                                {visitLine && place && <span className="text-gray-300 lg:hidden">·</span>}
                                {place && <span className="truncate text-gray-500">{place}</span>}
                              </div>
                            </div>
                          </div>

                          <div className="hidden min-w-0 flex-col text-xs lg:flex">
                            {client.phone && <span className="truncate text-gray-700">{client.phone}</span>}
                            {client.email && <span className="truncate text-gray-400">{client.email}</span>}
                          </div>

                          <div className="hidden min-w-0 text-xs lg:block">
                            {visitLine ? (
                              <span className={`inline-flex items-center gap-1.5 font-medium ${visitLine.tone}`}>
                                <CalendarDaysIcon className="h-3.5 w-3.5" />
                                {visitLine.text}
                              </span>
                            ) : (
                              <span className="text-gray-300">{t('app.clientsList.noVisits', 'No visits yet')}</span>
                            )}
                          </div>

                          <div className="flex flex-shrink-0 items-center justify-end gap-2">
                            {outstanding > 0 && (
                              <span
                                className={`rounded-md px-1.5 py-0.5 text-[11px] font-semibold tabular-nums ${overdue ? 'bg-red-50 text-red-600' : 'bg-amber-50 text-amber-700'}`}
                                title={overdue ? t('app.clientsList.overdue', 'Overdue') : t('app.clientsList.chipUnpaid', 'Unpaid')}
                              >
                                {formatMoney(outstanding, country)}
                              </span>
                            )}
                            {client.phone ? (
                              <a
                                href={`tel:${client.phone.replace(/\s+/g, '')}`}
                                onClick={(e) => e.stopPropagation()}
                                className="flex h-9 w-9 items-center justify-center rounded-lg border border-gray-200 text-gray-700 hover:bg-gray-50 lg:hidden"
                                aria-label={t('app.clientDetail.call', 'Call')}
                              >
                                <PhoneIcon className="h-4 w-4" />
                              </a>
                            ) : (
                              <ChevronRightIcon className="h-4 w-4 text-gray-300 lg:hidden" />
                            )}
                            <ChevronRightIcon className="hidden h-4 w-4 text-gray-300 lg:block" />
                          </div>
                        </div>
                      </li>
                    )
                  })}
                </ul>
              </section>
            ))}
          </div>
        )}

        <AddClientModal
          isOpen={isAddModalOpen}
          onClose={() => setIsAddModalOpen(false)}
          onClientAdded={handleClientAdded}
        />
      </div>
    </AppLayout>
  )
}
