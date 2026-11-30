'use client'

import { useState, useEffect } from 'react'
import { useParams, useRouter, useSearchParams } from 'next/navigation'
import { useUser } from '../../hooks/useUser'
import AppLayout from '../../components/AppLayout'
import EditClientModal from '../../components/EditClientModal'
import CreateJobSlideout from '../../components/CreateJobSlideout'
import JobViewSlideout from '../../components/JobViewSlideout'
import SubscriptionSlideout from '../../components/SubscriptionSlideout'
import CreateSubscription from '../../components/CreateSubscription'
import CreateOfferModal from '../../components/offers/CreateOfferModal'
import ClientOverview, { type ClientOverviewData, type JobListStatus } from '../../components/clients/ClientOverview'
import ClientNotesCard from '../../components/clients/ClientNotesCard'
import {
  ArrowLeftIcon,
  PhoneIcon,
  ChatBubbleLeftIcon,
  EnvelopeIcon,
  MapIcon,
  PlusIcon,
  EllipsisHorizontalIcon,
  BuildingOffice2Icon,
  MapPinIcon,
  PencilSquareIcon,
} from '@heroicons/react/24/outline'
import { apiUrl } from '../../utils/api'
import { useAppI18n } from '../../components/I18nProvider'
import { formatAddressLine } from '../../config/countryRules'
import { getStoredCompanyCountryCode } from '../../utils/companyCountry'

interface Client {
  id: number
  client_type: 'person' | 'company'
  name: string
  last_name: string | null
  company_number?: string | null
  contact_name?: string | null
  country: string
  address: string | null
  zip_code: string | null
  city: string | null
  state?: string | null
  email: string | null
  phone: string | null
  billing_address: string | null
  billing_zip_code: string | null
  billing_city: string | null
  billing_state?: string | null
  billing_email: string | null
  billing_phone: string | null
  ean_number: string | null
  allowed_weekdays?: number[] | null
  scheduling_flexibility?: string | null
  created_at: string
  updated_at: string
  // Set by the API when a client has been anonymized ("right to be
  // forgotten"). The row is kept so jobs/invoices stay consistent; the UI
  // just relabels the client as "Deleted client".
  deleted_at?: string | null
}

type View = 'overview' | 'profile'

function getInitials(name: string, lastName?: string | null) {
  return (name?.[0] || '').toUpperCase() + (lastName?.[0] || '').toUpperCase()
}

function ProfileRow({ label, value }: { label: string; value?: string | null }) {
  return (
    <div className="grid grid-cols-1 gap-0.5 px-4 py-3 sm:grid-cols-[180px_minmax(0,1fr)] sm:gap-4 sm:px-5">
      <dt className="text-xs font-medium text-gray-500 sm:text-sm sm:font-normal">{label}</dt>
      <dd className={`break-words text-sm ${value ? 'text-gray-900' : 'text-gray-400'}`}>{value || '—'}</dd>
    </div>
  )
}

export default function ClientDetailPage() {
  const { t, locale } = useAppI18n()
  const dateLocale = locale === 'da' ? 'da-DK' : 'en-GB'
  const params = useParams()
  const router = useRouter()
  const searchParams = useSearchParams()
  const { user } = useUser()
  const clientId = params.id as string
  const companySlug = user?.activeCompany?.slug ?? ''

  const legacyTab = searchParams.get('tab')
  const [view, setView] = useState<View>(
    searchParams.get('view') === 'profile' || legacyTab === 'settings' ? 'profile' : 'overview',
  )

  const [client, setClient] = useState<Client | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const [isCreateJobOpen, setIsCreateJobOpen] = useState(false)
  const [newJobDate, setNewJobDate] = useState<string | undefined>(undefined)
  const openNewJob = (date?: string) => {
    setNewJobDate(date)
    setIsCreateJobOpen(true)
  }
  const [isCreateOfferOpen, setIsCreateOfferOpen] = useState(false)
  const [editingJob, setEditingJob] = useState<any>(null)

  const [subscriptions, setSubscriptions] = useState<any[]>([])
  const [isCreateSubOpen, setIsCreateSubOpen] = useState(false)
  const [editingSub, setEditingSub] = useState<any>(null)

  const [isEditClientOpen, setIsEditClientOpen] = useState(false)
  const [isDeletingClient, setIsDeletingClient] = useState(false)
  const [showClientMenu, setShowClientMenu] = useState(false)
  /** Failsafe confirmation before anonymizing client + wiping notes */
  const [removeClientDataModalOpen, setRemoveClientDataModalOpen] = useState(false)

  const [overview, setOverview] = useState<ClientOverviewData | null>(null)
  const [overviewLoading, setOverviewLoading] = useState(false)

  useEffect(() => {
    if (!clientId) return
    fetchClient()
    fetchOverview()
    fetchSubscriptions()
  }, [clientId])

  useEffect(() => {
    const v = searchParams.get('view')
    setView(v === 'profile' || searchParams.get('tab') === 'settings' ? 'profile' : 'overview')
  }, [searchParams])

  // Old links pointed at ?tab=subscriptions; the overview has that section now.
  useEffect(() => {
    if (legacyTab !== 'subscriptions' || loading) return
    const timer = window.setTimeout(() => document.getElementById('subscriptions')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 250)
    return () => window.clearTimeout(timer)
  }, [legacyTab, loading])

  const fetchClient = async () => {
    try {
      setLoading(true)
      const token = localStorage.getItem('token')
      const res = await fetch(apiUrl(`/clients/${clientId}`), { headers: { Authorization: `Bearer ${token}` } })
      const data = await res.json()
      if (res.ok && data.client) setClient(data.client)
      else setError(data.error || t('app.clientDetail.errLoad'))
    } catch {
      setError(t('app.clientDetail.networkError'))
    } finally {
      setLoading(false)
    }
  }

  const fetchOverview = async () => {
    if (!clientId) return
    setOverviewLoading(true)
    try {
      const token = localStorage.getItem('token')
      const res = await fetch(apiUrl(`/clients/${clientId}/overview`), { headers: { Authorization: `Bearer ${token}` } })
      const data = await res.json()
      if (res.ok) setOverview(data)
    } catch {
    } finally {
      setOverviewLoading(false)
    }
  }

  const fetchSubscriptions = async () => {
    if (!clientId) return
    try {
      const token = localStorage.getItem('token')
      const res = await fetch(apiUrl(`/clients/${clientId}/subscriptions`), { headers: { Authorization: `Bearer ${token}` } })
      const data = await res.json()
      if (res.ok) setSubscriptions(data.subscriptions || [])
    } catch {}
  }

  const goBackToClients = () => {
    router.push(companySlug ? `/${companySlug}/clients` : '/clients')
  }

  const switchView = (next: View) => {
    setView(next)
    const query = new URLSearchParams(window.location.search)
    query.delete('tab')
    if (next === 'profile') query.set('view', 'profile')
    else query.delete('view')
    const qs = query.toString()
    window.history.pushState(null, '', `${window.location.pathname}${qs ? `?${qs}` : ''}`)
    window.scrollTo({ top: 0 })
  }

  const openJobById = async (jobId: number) => {
    try {
      const token = localStorage.getItem('token')
      const res = await fetch(apiUrl(`/jobs/${jobId}`), { headers: { Authorization: `Bearer ${token}` } })
      const data = await res.json()
      if (res.ok && data.job) setEditingJob(data.job)
    } catch {}
  }

  const clientDisplayName = client ? `${client.name}${client.last_name ? ' ' + client.last_name : ''}` : ''

  const openRemoveClientDataModal = () => {
    setShowClientMenu(false)
    setRemoveClientDataModalOpen(true)
  }

  const executeRemoveClientData = async () => {
    if (!clientId) return
    try {
      setIsDeletingClient(true)
      const token = localStorage.getItem('token')
      const res = await fetch(apiUrl(`/clients/${clientId}`), { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } })
      if (res.ok) {
        setRemoveClientDataModalOpen(false)
        goBackToClients()
      } else {
        const d = await res.json()
        alert(d.error || t('app.clientDetail.errDelete'))
      }
    } catch {
      alert(t('app.clientDetail.errDelete'))
    } finally {
      setIsDeletingClient(false)
    }
  }

  const handlePauseSubscription = async (subscription: any, paused: boolean) => {
    try {
      const token = localStorage.getItem('token')
      const res = await fetch(apiUrl(`/subscriptions/${subscription.id}/pause`), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ paused }),
      })
      const data = await res.json()
      if (res.ok) {
        fetchSubscriptions()
        if (editingSub?.id === subscription.id) setEditingSub({ ...editingSub, paused_at: paused ? new Date().toISOString().split('T')[0] : null })
      } else alert(data.error || 'Failed to update')
    } catch {
      alert('Failed to update subscription')
    }
  }

  const handleDeleteSubscription = async (id: number) => {
    // Past jobs stay on the timeline because they live in `jobs`, not
    // `recurring_jobs`. The server removes future planned visits (same as
    // pause) and deletes the subscription row.
    if (!confirm('Delete this subscription?\n\nFuture visits will be removed and the subscription will no longer appear on the client profile. Already completed or invoiced jobs are kept.')) return
    try {
      const token = localStorage.getItem('token')
      const res = await fetch(apiUrl(`/subscriptions/${id}`), { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } })
      if (!res.ok) {
        let msg = 'Failed to delete subscription'
        try {
          const d = await res.json()
          if (d?.error) msg = d.error
        } catch {}
        alert(msg)
        return
      }
      setSubscriptions((prev) => prev.filter((s: any) => s.id !== id))
      fetchSubscriptions()
      fetchOverview()
    } catch (err: any) {
      alert(err?.message || 'Failed to delete subscription')
    }
  }

  if (loading) {
    return (
      <AppLayout>
        <div className="flex h-64 items-center justify-center">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-accent-400 border-t-transparent" />
        </div>
      </AppLayout>
    )
  }

  if (error || !client) {
    return (
      <AppLayout>
        <div className="flex h-64 items-center justify-center text-center">
          <div>
            <p className="mb-4 text-sm text-gray-500">{error || t('app.clientDetail.notFound')}</p>
            <button onClick={goBackToClients} className="text-sm text-primary-500 underline">
              {t('app.clientDetail.back')}
            </button>
          </div>
        </div>
      </AppLayout>
    )
  }

  const isAnonymized = !!client.deleted_at
  const fullName = isAnonymized
    ? t('app.clientDetail.anonymizedLabel') || 'Deleted client'
    : `${client.name}${client.last_name ? ' ' + client.last_name : ''}`
  const initials = isAnonymized ? '—' : getInitials(client.name, client.last_name)
  const companyCountry = getStoredCompanyCountryCode()
  const location = isAnonymized
    ? ''
    : formatAddressLine({ address: client.address, zip: client.zip_code, city: client.city, state: client.state }, companyCountry)
  const billingLocation = isAnonymized
    ? ''
    : formatAddressLine(
        { address: client.billing_address, zip: client.billing_zip_code, city: client.billing_city, state: client.billing_state },
        companyCountry,
      )
  const fmtDate = (d: string) =>
    d ? new Date(d).toLocaleDateString(dateLocale, { day: 'numeric', month: 'short', year: 'numeric' }) : '—'

  const mapsUrl = location ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(location)}` : null
  const slugBase = companySlug ? `/${companySlug}` : ''
  const links = {
    jobs: (status?: JobListStatus) => `${slugBase}/jobs/list?clientId=${client.id}${status ? `&status=${status}` : ''}`,
    invoices: `${slugBase}/invoices?clientId=${client.id}`,
    subscriptions: `${slugBase}/recurring/subscriptions?clientId=${client.id}`,
    offers: `${slugBase}/offers`,
    offer: (id: number) => `${slugBase}/offers/${id}`,
  }

  const phoneHref = client.phone ? client.phone.replace(/\s+/g, '') : null
  const quickActions = [
    { key: 'call', label: t('app.clientDetail.call', 'Call'), href: phoneHref ? `tel:${phoneHref}` : null, Icon: PhoneIcon, external: false },
    { key: 'text', label: t('app.clientDetail.text', 'Text'), href: phoneHref ? `sms:${phoneHref}` : null, Icon: ChatBubbleLeftIcon, external: false },
    { key: 'email', label: t('app.clientDetail.emailAction', 'Email'), href: client.email ? `mailto:${client.email}` : null, Icon: EnvelopeIcon, external: false },
    { key: 'maps', label: t('app.clientDetail.directions', 'Directions'), href: mapsUrl, Icon: MapIcon, external: true },
  ]

  const weekdays = Array.isArray(client.allowed_weekdays) ? client.allowed_weekdays : []
  const hasBilling = !!(client.billing_address || client.billing_email || client.billing_phone || client.ean_number)

  return (
    <AppLayout>
      <div className="min-w-0">
        {view === 'overview' ? (
          <div className="mb-4 sm:mb-5">
            <button
              onClick={goBackToClients}
              className="mb-3 inline-flex items-center gap-1.5 text-xs font-medium text-gray-500 transition-colors hover:text-gray-900"
            >
              <ArrowLeftIcon className="h-3.5 w-3.5" />
              {t('app.clientDetail.back')}
            </button>
            <div className="flex items-start gap-3 sm:gap-4">
              <div className="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-lg bg-[#DCE6DF] text-base font-semibold text-[#193434] sm:h-14 sm:w-14 sm:text-lg">
                {client.client_type === 'company' ? <BuildingOffice2Icon className="h-6 w-6" /> : initials}
              </div>
              <div className="min-w-0 flex-1">
                <h1 className="text-xl font-bold leading-tight text-gray-900 sm:text-2xl">{fullName}</h1>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-gray-500">
                  {client.client_type === 'company' && <span className="font-medium text-gray-600">{t('app.clientsList.company')}</span>}
                  {client.client_type === 'company' && <span className="text-gray-300">·</span>}
                  <span>{t('app.clientDetail.since').replace('{{date}}', fmtDate(client.created_at))}</span>
                </div>
                {location && (
                  <a
                    href={mapsUrl || undefined}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-1 flex max-w-full items-start gap-1 text-[13px] text-gray-600 hover:text-gray-900"
                  >
                    <MapPinIcon className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-gray-400" />
                    <span className="min-w-0">{location}</span>
                  </a>
                )}
              </div>
              {!isAnonymized && (
                <div className="flex flex-shrink-0 items-center gap-2">
                  <div className="hidden items-center gap-2 md:flex">
                    {quickActions
                      .filter((a) => a.key !== 'text' && a.href)
                      .map(({ key, label, href, Icon, external }) => (
                        <a
                          key={key}
                          href={href!}
                          target={external ? '_blank' : undefined}
                          rel={external ? 'noreferrer' : undefined}
                          className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 text-sm font-medium text-gray-700 hover:bg-gray-50"
                        >
                          <Icon className="h-4 w-4" />
                          {label}
                        </a>
                      ))}
                    <button
                      onClick={() => openNewJob()}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#193434] px-3.5 text-sm font-semibold text-white hover:bg-[#244444]"
                    >
                      <PlusIcon className="h-4 w-4" strokeWidth={2.25} />
                      {t('app.clientDetail.newJob', 'New job')}
                    </button>
                  </div>
                  <div className="relative">
                    <button
                      onClick={() => setShowClientMenu((v) => !v)}
                      className="flex h-9 w-9 items-center justify-center rounded-lg border border-gray-200 bg-white text-gray-500 hover:bg-gray-50 hover:text-gray-900"
                      aria-label={t('app.clientDetail.moreOptions')}
                    >
                      <EllipsisHorizontalIcon className="h-5 w-5" />
                    </button>
                    {showClientMenu && (
                      <>
                        <div className="fixed inset-0 z-40" onClick={() => setShowClientMenu(false)} />
                        <div className="absolute right-0 top-11 z-50 w-56 overflow-hidden rounded-lg border border-gray-200 bg-white py-1 shadow-xl">
                          {[
                            { label: t('app.clientDetail.editClient'), onClick: () => setIsEditClientOpen(true) },
                            { label: t('app.clientDetail.newSubscriptionAction', 'New subscription'), onClick: () => setIsCreateSubOpen(true) },
                            { label: t('app.clientDetail.newOfferAction', 'New offer'), onClick: () => setIsCreateOfferOpen(true) },
                            { label: t('app.clientOverview.openProfile', 'Profile and billing details'), onClick: () => switchView('profile') },
                          ].map((item) => (
                            <button
                              key={item.label}
                              onClick={() => {
                                setShowClientMenu(false)
                                item.onClick()
                              }}
                              className="block w-full px-4 py-2.5 text-left text-sm text-gray-800 hover:bg-gray-50"
                            >
                              {item.label}
                            </button>
                          ))}
                          <div className="my-1 border-t border-gray-100" />
                          <button
                            onClick={openRemoveClientDataModal}
                            disabled={isDeletingClient}
                            className="block w-full px-4 py-2.5 text-left text-sm text-red-600 hover:bg-red-50"
                          >
                            {isDeletingClient ? t('app.clientDetail.deleting') : t('app.clientDetail.deleteClient')}
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>

            {isAnonymized ? (
              <div className="mt-4 rounded-lg border border-gray-200 bg-gray-50 px-4 py-3 text-xs font-medium text-gray-500">
                {t('app.clientDetail.anonymizedHint') || 'Personal data has been removed. History is preserved.'}
              </div>
            ) : (
              <div className="mt-4 md:hidden">
                <div className="grid grid-cols-4 divide-x divide-gray-200 overflow-hidden rounded-lg border border-gray-200 bg-white">
                  {quickActions.map(({ key, label, href, Icon, external }) => (
                    <a
                      key={key}
                      href={href || undefined}
                      target={external ? '_blank' : undefined}
                      rel={external ? 'noreferrer' : undefined}
                      aria-disabled={!href}
                      className={`flex flex-col items-center gap-1 py-2.5 text-[11px] font-medium ${
                        href ? 'text-gray-800 active:bg-gray-50' : 'pointer-events-none text-gray-300'
                      }`}
                    >
                      <Icon className="h-5 w-5" />
                      {label}
                    </a>
                  ))}
                </div>
                <button
                  onClick={() => openNewJob()}
                  className="mt-2 flex h-11 w-full items-center justify-center gap-1.5 rounded-lg bg-[#193434] text-sm font-semibold text-white active:bg-[#244444]"
                >
                  <PlusIcon className="h-4 w-4" strokeWidth={2.25} />
                  {t('app.clientDetail.newJob', 'New job')}
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="mb-4 sm:mb-5">
            <button
              onClick={() => switchView('overview')}
              className="mb-3 inline-flex max-w-full items-center gap-1.5 text-xs font-medium text-gray-500 transition-colors hover:text-gray-900"
            >
              <ArrowLeftIcon className="h-3.5 w-3.5 flex-shrink-0" />
              <span className="truncate">{fullName}</span>
            </button>
            <div className="flex items-center justify-between gap-3">
              <h1 className="text-xl font-bold text-gray-900 sm:text-2xl">{t('app.clientProfile.title', 'Profile')}</h1>
              {!isAnonymized && (
                <button
                  onClick={() => setIsEditClientOpen(true)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#193434] px-3.5 text-sm font-semibold text-white hover:bg-[#244444]"
                >
                  <PencilSquareIcon className="h-4 w-4" />
                  {t('app.clientProfile.edit', 'Edit details')}
                </button>
              )}
            </div>
          </div>
        )}

        {view === 'overview' ? (
          <ClientOverview
            client={client}
            data={overview}
            loading={overviewLoading}
            subscriptions={subscriptions}
            location={location}
            mapsUrl={mapsUrl}
            links={links}
            routeHref={(job) =>
              job.assigned_user_id && job.date && slugBase
                ? `${slugBase}/map?focus=route&userId=${job.assigned_user_id}&date=${job.date.slice(0, 10)}&back=${encodeURIComponent(`${slugBase}/clients/${client.id}`)}`
                : null
            }
            onOpenJob={openJobById}
            onOpenSubscription={(sub) => setEditingSub(sub)}
            onOpenProfile={() => switchView('profile')}
            onNewJob={(date) => openNewJob(date)}
            onNewSubscription={() => setIsCreateSubOpen(true)}
            onNewOffer={() => setIsCreateOfferOpen(true)}
          />
        ) : (
          <div className="max-w-3xl space-y-3 sm:space-y-4">
            <section className="overflow-hidden rounded-lg border border-gray-200 bg-white">
              <h2 className="border-b border-gray-100 px-4 py-3 text-[13px] font-semibold text-gray-900 sm:px-5">
                {t('app.clientProfile.contact', 'Contact')}
              </h2>
              <dl className="divide-y divide-gray-100">
                <ProfileRow
                  label={t('app.clientProfile.type', 'Type')}
                  value={client.client_type === 'company' ? t('app.clients.add.company') : t('app.clients.add.privatePerson')}
                />
                <ProfileRow
                  label={client.client_type === 'company' ? t('app.clientProfile.companyName', 'Company name') : t('app.clientProfile.name', 'Name')}
                  value={fullName}
                />
                {client.client_type === 'company' && (
                  <>
                    <ProfileRow label={t('app.clientProfile.companyNumber', 'Company number')} value={client.company_number} />
                    <ProfileRow label={t('app.clientProfile.contactPerson', 'Contact person')} value={client.contact_name} />
                  </>
                )}
                <ProfileRow label={t('app.clientProfile.phone', 'Phone')} value={client.phone} />
                <ProfileRow label={t('app.clientProfile.email', 'Email')} value={client.email} />
                <ProfileRow label={t('app.clientProfile.address', 'Service address')} value={[location, client.country].filter(Boolean).join(', ')} />
              </dl>
            </section>

            <ClientNotesCard clientId={clientId} readOnly={isAnonymized} />

            <section className="overflow-hidden rounded-lg border border-gray-200 bg-white">
              <h2 className="border-b border-gray-100 px-4 py-3 text-[13px] font-semibold text-gray-900 sm:px-5">
                {t('app.clientProfile.billing', 'Billing')}
              </h2>
              {hasBilling ? (
                <dl className="divide-y divide-gray-100">
                  <ProfileRow label={t('app.clientProfile.billingAddress', 'Billing address')} value={billingLocation || null} />
                  <ProfileRow label={t('app.clientProfile.billingEmail', 'Billing email')} value={client.billing_email} />
                  <ProfileRow label={t('app.clientProfile.billingPhone', 'Billing phone')} value={client.billing_phone} />
                  {client.ean_number && <ProfileRow label="EAN / GLN" value={client.ean_number} />}
                </dl>
              ) : (
                <p className="px-4 py-3.5 text-sm text-gray-500 sm:px-5">
                  {t('app.clientProfile.billingSame', 'Invoices go to the main contact details and address.')}
                </p>
              )}
            </section>

            {weekdays.length > 0 && weekdays.length < 7 && (
              <section className="overflow-hidden rounded-lg border border-gray-200 bg-white">
                <h2 className="border-b border-gray-100 px-4 py-3 text-[13px] font-semibold text-gray-900 sm:px-5">
                  {t('app.clientProfile.scheduling', 'Scheduling')}
                </h2>
                <dl className="divide-y divide-gray-100">
                  <ProfileRow
                    label={t('app.clientProfile.allowedDays', 'Can be visited on')}
                    value={weekdays
                      .slice()
                      .sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7))
                      .map((d) => new Date(2024, 0, 7 + d).toLocaleDateString(dateLocale, { weekday: 'long' }))
                      .join(', ')}
                  />
                </dl>
              </section>
            )}

            {!isAnonymized && (
              <section className="rounded-lg border border-red-100 bg-white px-4 py-4 sm:px-5">
                <h2 className="text-[13px] font-semibold text-red-600">{t('app.clientProfile.danger', 'Remove personal data')}</h2>
                <p className="mb-3 mt-1 text-xs text-gray-500">{t('app.clientDetail.dangerZoneBody')}</p>
                <button
                  type="button"
                  onClick={openRemoveClientDataModal}
                  disabled={isDeletingClient}
                  className="inline-flex h-9 items-center rounded-lg border border-red-200 px-3.5 text-sm font-medium text-red-600 hover:bg-red-50 disabled:opacity-50"
                >
                  {isDeletingClient ? t('app.clientDetail.deleting') : t('app.clientDetail.deleteClient')}
                </button>
              </section>
            )}
          </div>
        )}
      </div>

      <EditClientModal
        isOpen={isEditClientOpen}
        onClose={() => setIsEditClientOpen(false)}
        onClientUpdated={() => fetchClient()}
        client={client}
      />

      <CreateJobSlideout
        isOpen={isCreateJobOpen}
        onClose={() => setIsCreateJobOpen(false)}
        onJobCreated={() => fetchOverview()}
        clientId={client.id}
        clientName={fullName}
        initialDate={newJobDate}
      />

      <CreateOfferModal
        isOpen={isCreateOfferOpen}
        onClose={() => {
          setIsCreateOfferOpen(false)
          fetchOverview()
        }}
        lockClient
        prefill={{
          clientId: client.id,
          clientName: fullName,
          email: client.email,
          phone: client.phone,
          address: client.address || '',
          zip_code: client.zip_code || '',
          city: client.city || '',
        }}
      />

      <JobViewSlideout
        isOpen={!!editingJob}
        onClose={() => setEditingJob(null)}
        job={editingJob}
        onJobUpdated={() => fetchOverview()}
      />

      <CreateSubscription
        isOpen={isCreateSubOpen}
        onClose={() => setIsCreateSubOpen(false)}
        onSubscriptionCreated={() => {
          setIsCreateSubOpen(false)
          fetchSubscriptions()
          fetchOverview()
        }}
        initialClientId={client.id}
        lockClient={true}
      />

      {editingSub && (
        <SubscriptionSlideout
          isOpen={!!editingSub}
          onClose={() => setEditingSub(null)}
          onSubscriptionCreated={() => {
            fetchSubscriptions()
            fetchOverview()
          }}
          onPauseToggle={handlePauseSubscription}
          onDelete={async (sub) => {
            await handleDeleteSubscription(sub.id)
            setEditingSub(null)
          }}
          clientId={client.id}
          subscription={editingSub}
        />
      )}

      {removeClientDataModalOpen && (
        <div className="fixed inset-0 z-[75] flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/40" onClick={() => !isDeletingClient && setRemoveClientDataModalOpen(false)} aria-hidden />
          <div className="relative w-full max-w-lg overflow-hidden rounded-xl border border-red-100 bg-white shadow-xl">
            <div className="border-b border-red-50 bg-red-50/60 px-6 py-4">
              <h3 className="text-base font-semibold text-red-700">{t('app.clientDetail.removeDataModalTitle')}</h3>
              <p className="mt-2 whitespace-pre-line text-sm text-gray-700">
                {t('app.clientDetail.removeDataModalSubtitle').replace('{{name}}', clientDisplayName)}
              </p>
            </div>
            <div className="space-y-3 px-6 py-4 text-sm text-gray-700">
              <p className="font-medium text-gray-900">{t('app.clientDetail.removeDataModalWillRemove')}</p>
              <ul className="list-disc space-y-1.5 pl-5 text-gray-700">
                <li>{t('app.clientDetail.removeDataModalBulletPii')}</li>
                <li>{t('app.clientDetail.removeDataModalBulletNotes')}</li>
              </ul>
              <p className="whitespace-pre-line border-t border-gray-100 pt-3 text-xs text-gray-500">{t('app.clientDetail.removeDataModalKept')}</p>
            </div>
            <div className="flex flex-col-reverse gap-3 border-t border-gray-100 px-6 py-4 sm:flex-row sm:items-center sm:justify-end">
              <button
                type="button"
                onClick={() => setRemoveClientDataModalOpen(false)}
                disabled={isDeletingClient}
                className="w-full rounded-lg border border-gray-200 px-4 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50 sm:w-auto"
              >
                {t('app.clientDetail.removeDataModalCancelBtn')}
              </button>
              <button
                type="button"
                onClick={() => void executeRemoveClientData()}
                disabled={isDeletingClient}
                className="w-full rounded-lg bg-red-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50 sm:w-auto"
              >
                {isDeletingClient ? t('app.clientDetail.deleting') : t('app.clientDetail.removeDataModalConfirmBtn')}
              </button>
            </div>
          </div>
        </div>
      )}
    </AppLayout>
  )
}
