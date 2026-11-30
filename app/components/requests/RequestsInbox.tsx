'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import dynamic from 'next/dynamic'
import Link from 'next/link'
import { useParams, usePathname, useRouter, useSearchParams } from 'next/navigation'
import {
  ArchiveBoxIcon,
  ArrowUturnLeftIcon,
  DocumentPlusIcon,
  InboxIcon,
  MagnifyingGlassIcon,
  MapPinIcon,
  PlusIcon,
  UserPlusIcon,
} from '@heroicons/react/24/outline'
import AppLayout from '../AppLayout'
import ConfirmModal from '../ConfirmModal'
import { useAppI18n } from '../I18nProvider'
import { formatMoney } from '../../config/countryRules'
import { useCompanyCountryCode } from '../../hooks/useCompanyCountryCode'
import { refreshNotifications, useNotifications } from '../../hooks/useNotifications'
import { formatDay, type OfferPrefill, type OfferRecord } from '../../lib/offers'
import { ago, fill } from '../../lib/pipeline'
import { api, currentOffer, inboxHref, initials, needsConfirm, offerExpired, type Thread } from '../../lib/requests'
import Conversation from './Conversation'
import OffersTab from './OffersTab'

const CreateOfferModal = dynamic(() => import('../offers/CreateOfferModal'), { ssr: false })

type T = ReturnType<typeof useAppI18n>['t']

type FilterId = 'all' | 'needs' | 'waiting' | 'accepted' | 'declined' | 'booked' | 'archived'

type NewsKind = 'request' | 'reply' | 'you' | 'sent' | 'opened' | 'accepted' | 'declined' | 'booked' | 'draft' | 'expired'

type News = { kind: NewsKind; label: string; cls: string; at: string }

const TONE = {
  sky: 'bg-sky-100 text-sky-800',
  green: 'bg-emerald-100 text-emerald-800',
  red: 'bg-rose-100 text-rose-800',
  amber: 'bg-amber-100 text-amber-800',
  gray: 'bg-gray-100 text-gray-600',
  ink: 'bg-primary-50 text-primary-800',
}

export default function RequestsInbox({ legacyKind }: { legacyKind?: 'lead' | 'offer' }) {
  const { t } = useAppI18n()
  const params = useParams<{ company?: string }>()
  const search = useSearchParams()
  const router = useRouter()
  const pathname = usePathname()
  const slug = params?.company || ''
  const countryCode = useCompanyCountryCode()
  const money = useCallback((n: number) => formatMoney(Number(n) || 0, countryCode), [countryCode])
  const { items: notifications } = useNotifications()

  const [threads, setThreads] = useState<Thread[]>([])
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<FilterId>('all')
  const [archivingId, setArchivingId] = useState<number | null>(null)
  const [newMenu, setNewMenu] = useState(false)
  const [offerModal, setOfferModal] = useState<{ prefill?: OfferPrefill } | null>(() => {
    if (search.get('new') !== '1') return null
    const client = Number(search.get('client'))
    return { prefill: Number.isFinite(client) && client > 0 ? { clientId: client } : undefined }
  })
  const [addOpen, setAddOpen] = useState(false)
  const [adding, setAdding] = useState(false)
  const [newLead, setNewLead] = useState({ first_name: '', last_name: '', phone: '', email: '', address: '', message: '' })
  const [resolvedLead, setResolvedLead] = useState<number | null>(null)

  const load = useCallback(async () => {
    try {
      const d = await api<{ threads: Thread[] }>('/conversations')
      setThreads(d.threads || [])
      setError(null)
    } catch (e: any) {
      setError(e?.message || 'Could not load')
    } finally {
      setLoaded(true)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const lastNotif = notifications[0]?.id
  useEffect(() => {
    if (loaded) load()
  }, [lastNotif]) // eslint-disable-line react-hooks/exhaustive-deps

  // ── Routing ─────────────────────────────────────────────────────────────
  const view = search.get('view') === 'offers' ? 'offers' : 'list'
  const leadParam = Number(search.get('lead')) || null
  const offerParam = Number(search.get('offer')) || (legacyKind === 'offer' || pathname?.endsWith('/offers') ? Number(search.get('id')) || null : null)
  const legacyLead = legacyKind === 'lead' || pathname?.endsWith('/leads') ? Number(search.get('id')) || null : null

  useEffect(() => {
    if (!offerParam || leadParam) return
    const hit = threads.find(th => th.offers.some(o => o.id === offerParam))
    if (hit) {
      setResolvedLead(hit.id)
      return
    }
    if (!loaded) return
    // Withdrawn offers aren't in the list — ask for the offer itself.
    api<{ offer: OfferRecord }>(`/offers/${offerParam}`)
      .then(d => setResolvedLead(d.offer?.lead_id || null))
      .catch(() => setResolvedLead(null))
  }, [offerParam, leadParam, threads, loaded])

  const openLeadId = leadParam || legacyLead || (offerParam ? resolvedLead : null)

  const go = useCallback((query = '') => router.push(inboxHref(slug, query)), [router, slug])
  // The panel opens over whichever tab you're on, and closing it keeps you there.
  const tabQuery = view === 'offers' ? 'view=offers' : ''
  const openThread = (id: number, offerId?: number) =>
    go([tabQuery, `lead=${id}`, offerId ? `offer=${offerId}` : ''].filter(Boolean).join('&'))
  const closePanel = () => go(tabQuery)

  // ── Lists ───────────────────────────────────────────────────────────────
  const q = query.trim().toLowerCase()
  const matches = useCallback(
    (th: Thread) => {
      if (!q) return true
      const hay = [th.name, th.city, th.address, th.zip_code, th.email, th.phone, th.request_text, th.last_in, ...th.offers.map(o => `#${o.number} ${o.title || ''}`)]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
      return hay.includes(q)
    },
    [q],
  )

  const annotated = useMemo(
    () => threads.filter(matches).map(th => ({ th, news: latestNews(th, t) })),
    [threads, matches, t],
  )
  const counts = useMemo(() => {
    const c: Record<FilterId, number> = { all: 0, needs: 0, waiting: 0, accepted: 0, declined: 0, booked: 0, archived: 0 }
    for (const row of annotated) {
      if (row.th.archived) {
        c.archived++
        continue
      }
      c.all++
      if (inFilter(row.th, row.news, 'needs')) c.needs++
      if (inFilter(row.th, row.news, 'waiting')) c.waiting++
      if (inFilter(row.th, row.news, 'accepted')) c.accepted++
      if (inFilter(row.th, row.news, 'declined')) c.declined++
      if (inFilter(row.th, row.news, 'booked')) c.booked++
    }
    return c
  }, [annotated])
  const visible = useMemo(
    () =>
      annotated
        .filter(row => inFilter(row.th, row.news, filter))
        .sort((a, b) => new Date(b.news.at).getTime() - new Date(a.news.at).getTime()),
    [annotated, filter],
  )

  const offerCount = useMemo(() => threads.reduce((n, th) => n + th.offers.length, 0), [threads])

  const createLead = async () => {
    if (!newLead.first_name.trim() && !newLead.phone.trim() && !newLead.email.trim()) return
    setAdding(true)
    try {
      const d = await api<{ lead: { id: number } }>('/leads', { method: 'POST', body: JSON.stringify({ ...newLead, status: 'new' }) })
      setAddOpen(false)
      setNewLead({ first_name: '', last_name: '', phone: '', email: '', address: '', message: '' })
      await load()
      openThread(d.lead.id)
    } catch {
      /* the modal stays open */
    } finally {
      setAdding(false)
    }
  }

  const onChanged = useCallback(() => {
    load()
  }, [load])

  const archiveThread = async (th: Thread) => {
    setArchivingId(th.id)
    try {
      await api(`/conversations/${th.id}/${th.archived ? 'restore' : 'archive'}`, { method: 'POST', body: '{}' })
      if (!th.archived && openLeadId === th.id) closePanel()
      await load()
      refreshNotifications()
    } catch (e: any) {
      setError(e?.message || 'Could not archive')
    } finally {
      setArchivingId(null)
    }
  }

  const filters: Array<{ id: FilterId; label: string }> = [
    { id: 'all', label: t('app.inbox.filter.all', 'All') },
    { id: 'needs', label: t('app.inbox.filter.needs', 'Needs you') },
    { id: 'waiting', label: t('app.inbox.filter.waiting', 'Waiting') },
    { id: 'accepted', label: t('app.inbox.filter.accepted', 'Accepted') },
    { id: 'declined', label: t('app.inbox.filter.declined', 'Declined') },
    { id: 'booked', label: t('app.inbox.filter.booked', 'Booked') },
    { id: 'archived', label: t('app.inbox.filter.archived', 'Archived') },
  ]

  // ── Render ──────────────────────────────────────────────────────────────
  let body: React.ReactNode
  if (offerParam && !resolvedLead && !leadParam && loaded) {
    body = (
      <div className="rounded-2xl border border-gray-200 bg-white p-10 text-center">
        <p className="text-sm text-gray-600">{t('app.inbox.offerMissing', 'This offer isn’t linked to a request anymore.')}</p>
        <button type="button" onClick={() => go()} className="mt-3 text-sm font-semibold text-gray-900 underline">
          {t('app.inbox.back', 'Back to requests')}
        </button>
      </div>
    )
  } else {
    const tabs: Array<{ id: 'list' | 'offers'; label: string; count: number; query: string }> = [
      { id: 'list', label: t('app.inbox.tab.conversations', 'Conversations'), count: counts.all, query: '' },
      { id: 'offers', label: t('app.inbox.tab.offers', 'Offers'), count: offerCount, query: 'view=offers' },
    ]
    body = (
      <div className="flex h-[calc(100dvh-168px)] min-h-[520px] overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
        <div className="flex min-w-0 flex-1 flex-col">
          <div className={`shrink-0 px-4 py-3 sm:px-5 ${view === 'list' ? 'border-b border-gray-100' : ''}`}>
            <div className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3 sm:gap-4">
                <h1 className="hidden min-w-0 truncate text-xl font-bold text-primary-500 sm:block">{t('app.inbox.title', 'Leads & offers')}</h1>
                <div className="flex shrink-0 rounded-xl bg-gray-100 p-0.5" role="tablist">
                  {tabs.map(tab => {
                    const on = view === tab.id
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={on}
                        onClick={() => go(tab.query)}
                        className={`inline-flex items-center gap-1.5 rounded-[10px] px-3 py-1.5 text-sm font-semibold transition ${
                          on ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-800'
                        }`}
                      >
                        {tab.label}
                        {loaded && <span className={`text-xs ${on ? 'text-gray-400' : 'text-gray-400'}`}>{tab.count}</span>}
                      </button>
                    )
                  })}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setNewMenu(v => !v)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-accent-500 px-3 py-1.5 text-sm font-semibold text-white transition hover:bg-accent-600"
                  >
                    <PlusIcon className="h-4 w-4" />
                    {t('app.inbox.new', 'New')}
                  </button>
                  {newMenu && (
                    <>
                      <div className="fixed inset-0 z-10" data-keep-panel="" onClick={() => setNewMenu(false)} />
                      <div className="absolute right-0 top-full z-20 mt-1 w-56 overflow-hidden rounded-xl border border-gray-200 bg-white py-1 shadow-xl">
                        <button
                          type="button"
                          onClick={() => { setNewMenu(false); setOfferModal({}) }}
                          className="flex w-full items-start gap-2.5 px-3 py-2.5 text-left hover:bg-gray-50"
                        >
                          <DocumentPlusIcon className="mt-0.5 h-4 w-4 flex-shrink-0 text-gray-500" />
                          <span>
                            <span className="block text-sm font-semibold text-gray-900">{t('app.inbox.newOffer', 'New offer')}</span>
                            <span className="block text-xs text-gray-500">{t('app.inbox.newOfferHint', 'For a client or someone new')}</span>
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => { setNewMenu(false); setAddOpen(true) }}
                          className="flex w-full items-start gap-2.5 px-3 py-2.5 text-left hover:bg-gray-50"
                        >
                          <UserPlusIcon className="mt-0.5 h-4 w-4 flex-shrink-0 text-gray-500" />
                          <span>
                            <span className="block text-sm font-semibold text-gray-900">{t('app.inbox.addRequest', 'Add a request')}</span>
                            <span className="block text-xs text-gray-500">{t('app.inbox.addRequestHint', 'Someone called or wrote you')}</span>
                          </span>
                        </button>
                      </div>
                    </>
                  )}
                </div>
              </div>
            </div>

            {view === 'list' && (
            <>
            <div className="mt-3 flex gap-1.5 overflow-x-auto">
              {filters.map(f => {
                const on = filter === f.id
                const n = counts[f.id]
                return (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setFilter(f.id)}
                    className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold transition ${
                      on ? 'bg-primary-500 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                    }`}
                  >
                    {f.label}
                    {loaded && (f.id === 'all' || n > 0) && (
                      <span className={on ? 'text-white/80' : 'text-gray-400'}>{n}</span>
                    )}
                  </button>
                )
              })}
            </div>

            <div className="relative mt-3">
              <MagnifyingGlassIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
              <input
                value={query}
                onChange={e => setQuery(e.target.value)}
                placeholder={t('app.inbox.search', 'Search name, city, address or offer #')}
                className="w-full rounded-xl border border-gray-200 bg-white py-2 pl-9 pr-3 text-sm placeholder:text-gray-400 focus:border-gray-400 focus:outline-none focus:ring-0"
              />
            </div>
            </>
            )}
          </div>

          {view === 'offers' ? (
            <OffersTab money={money} reloadKey={threads} onOpenConversation={(leadId, offerId) => openThread(leadId, offerId)} onChanged={onChanged} />
          ) : (
          <div className="min-h-0 flex-1 overflow-y-auto">
            {error && <p className="m-3 rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</p>}
            {!loaded ? (
              <div className="space-y-px p-2">
                {[0, 1, 2, 3, 4].map(i => (
                  <div key={i} className="h-[60px] animate-pulse rounded-xl bg-gray-50" />
                ))}
              </div>
            ) : threads.length === 0 ? (
              <FirstRun slug={slug} onNewOffer={() => setOfferModal({})} onAdd={() => setAddOpen(true)} />
            ) : visible.length === 0 ? (
              <p className="px-5 py-10 text-center text-sm text-gray-400">
                {q ? t('app.inbox.noMatch', 'Nothing matches your search') : t('app.inbox.noFilter', 'Nothing in this filter')}
              </p>
            ) : (
              visible.map((row, i) => (
                <ThreadRow
                  key={row.th.id}
                  th={row.th}
                  news={row.news}
                  first={i === 0}
                  selected={openLeadId === row.th.id}
                  archiving={archivingId === row.th.id}
                  onOpen={() => (openLeadId === row.th.id ? closePanel() : openThread(row.th.id))}
                  onArchive={() => archiveThread(row.th)}
                />
              ))
            )}
          </div>
          )}
        </div>
      </div>
    )
  }

  // With the panel open, a click on anything in the page that isn't a row or a control closes it.
  // Modals are portals: their clicks bubble through React but aren't inside this element.
  const closeOnBackgroundClick = (e: React.MouseEvent<HTMLElement>) => {
    if (!openLeadId) return
    const target = e.target as HTMLElement
    if (!e.currentTarget.contains(target)) return
    if (target.closest('[data-thread-row], [data-keep-panel], button, a, input, textarea, select, label')) return
    closePanel()
  }

  return (
    <AppLayout>
      <div className="flex min-h-0 w-full flex-1 flex-col" onClick={closeOnBackgroundClick}>
        {body}
      </div>

      {openLeadId && (
        <aside className="fixed inset-y-0 right-0 z-[45] flex w-full flex-col border-l border-gray-200 bg-white shadow-[-16px_0_40px_rgba(15,23,42,0.12)] animate-slideInRight lg:w-1/2">
          <Conversation pane leadId={openLeadId} focusOfferId={offerParam} onBack={closePanel} onChanged={onChanged} />
        </aside>
      )}

      {offerModal && (
        <CreateOfferModal
          isOpen
          onClose={() => {
            setOfferModal(null)
            load()
            refreshNotifications()
          }}
          prefill={offerModal.prefill}
          onCreated={offer => {
            load()
            if (offer.lead_id) openThread(offer.lead_id)
          }}
        />
      )}

      <ConfirmModal
        isOpen={addOpen}
        title={t('app.inbox.addRequestTitle', 'Add a request')}
        confirmLabel={t('app.inbox.addRequest', 'Add a request')}
        enableNotification={false}
        isSubmitting={adding}
        onClose={() => setAddOpen(false)}
        onConfirm={createLead}
      >
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <Field value={newLead.first_name} onChange={v => setNewLead(p => ({ ...p, first_name: v }))} placeholder={t('app.inbox.field.firstName', 'First name')} autoFocus />
            <Field value={newLead.last_name} onChange={v => setNewLead(p => ({ ...p, last_name: v }))} placeholder={t('app.inbox.field.lastName', 'Last name')} />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Field value={newLead.phone} onChange={v => setNewLead(p => ({ ...p, phone: v }))} placeholder={t('app.inbox.field.phone', 'Phone')} type="tel" />
            <Field value={newLead.email} onChange={v => setNewLead(p => ({ ...p, email: v }))} placeholder={t('app.inbox.field.email', 'Email')} type="email" />
          </div>
          <Field value={newLead.address} onChange={v => setNewLead(p => ({ ...p, address: v }))} placeholder={t('app.inbox.field.address', 'Address')} />
          <textarea
            value={newLead.message}
            onChange={e => setNewLead(p => ({ ...p, message: e.target.value }))}
            rows={3}
            placeholder={t('app.inbox.field.message', 'What do they need?')}
            className="w-full resize-none rounded-xl border border-gray-200 px-3 py-2 text-sm outline-none transition focus:border-gray-400"
          />
        </div>
      </ConfirmModal>
    </AppLayout>
  )
}

// ── Rows ──────────────────────────────────────────────────────────────────

function stamp(at: string | null | undefined): number {
  if (!at) return 0
  const n = new Date(at).getTime()
  return Number.isFinite(n) ? n : 0
}

/** The latest thing that happened on a thread. The badge says what, the time under it says when. */
function latestNews(th: Thread, t: T): News {
  type Ev = News & { score: number }
  let best: Ev | null = null
  const consider = (ev: News) => {
    const score = stamp(ev.at)
    if (!best || score >= best.score) best = { ...ev, score }
  }

  if (th.source !== 'offer') {
    const fresh = th.update === 'new'
    consider({
      kind: 'request',
      label: fresh ? t('app.inbox.news.newRequest', 'New request') : t('app.inbox.news.request', 'Request'),
      cls: fresh ? TONE.sky : TONE.gray,
      at: th.created_at,
    })
  }

  if (th.last && th.last.kind !== 'auto' && th.last.at) {
    const incoming = th.last.direction === 'in'
    const fresh = incoming && !!th.update && th.update_kind === 'message'
    consider({
      kind: incoming ? 'reply' : 'you',
      label: incoming
        ? fresh
          ? t('app.inbox.news.newReply', 'New reply')
          : t('app.inbox.news.reply', 'Client reply')
        : t('app.inbox.news.you', 'You replied'),
      cls: fresh ? TONE.sky : incoming ? TONE.ink : TONE.gray,
      at: th.last.at,
    })
  }

  for (const o of th.offers) {
    const n = o.number
    if (o.status === 'draft') {
      consider({ kind: 'draft', label: fill(t('app.inbox.news.draft', 'Offer #{n} draft'), { n }), cls: TONE.gray, at: o.created_at })
    }
    const sentAt = o.last_sent_at || o.sent_at
    if (sentAt) {
      consider({
        kind: 'sent',
        label: (o.version || 1) > 1 ? fill(t('app.inbox.news.updated', 'Offer #{n} updated'), { n }) : fill(t('app.inbox.news.sent', 'Offer #{n} sent'), { n }),
        cls: TONE.gray,
        at: sentAt,
      })
    }
    if (o.viewed_at && o.status === 'sent') {
      consider({ kind: 'opened', label: fill(t('app.inbox.news.opened', 'Offer #{n} opened'), { n }), cls: TONE.ink, at: o.viewed_at })
    }
    if (o.accepted_at) consider({ kind: 'accepted', label: t('app.inbox.news.accepted', 'Accepted'), cls: TONE.green, at: o.accepted_at })
    if (o.declined_at) consider({ kind: 'declined', label: t('app.inbox.news.declined', 'Declined'), cls: TONE.red, at: o.declined_at })
    if (o.confirmed_at) consider({ kind: 'booked', label: t('app.inbox.news.booked', 'Booked'), cls: TONE.green, at: o.confirmed_at })
    if (offerExpired(o) && o.valid_until) {
      const end = new Date(`${String(o.valid_until).slice(0, 10)}T23:59:59`)
      consider({ kind: 'expired', label: fill(t('app.inbox.news.expired', 'Offer #{n} expired'), { n }), cls: TONE.amber, at: end.toISOString() })
    }
  }

  if (th.status === 'won' && !th.offers.some(o => o.confirmed_at)) {
    consider({ kind: 'booked', label: t('app.inbox.news.booked', 'Booked'), cls: TONE.green, at: th.activity_at || th.created_at })
  }

  return best || { kind: 'request', label: t('app.inbox.news.request', 'Request'), cls: TONE.gray, at: th.activity_at || th.created_at }
}

function inFilter(th: Thread, news: News, filter: FilterId): boolean {
  if (filter === 'archived') return th.archived
  if (th.archived) return false
  if (filter === 'all') return true
  if (filter === 'needs') return !!th.update || th.offers.some(needsConfirm)
  if (filter === 'waiting') return news.kind === 'sent' || news.kind === 'opened' || news.kind === 'expired'
  if (filter === 'accepted') return news.kind === 'accepted'
  if (filter === 'declined') return news.kind === 'declined'
  if (filter === 'booked') return news.kind === 'booked'
  return true
}

function previewLine(th: Thread, news: News, t: T, locale: string): string {
  const offer = currentOffer(th)
  if (news.kind === 'reply' && th.last_in) return th.last_in
  if (news.kind === 'you' && th.last?.body) return th.last.body
  if (news.kind === 'declined' && offer?.decline_reason) return offer.decline_reason
  if ((news.kind === 'accepted' || news.kind === 'booked') && (offer?.job_date || offer?.accepted_date)) {
    const day = formatDay(String(offer.job_date || offer.accepted_date).slice(0, 10), locale, { weekday: 'short', day: 'numeric', month: 'short' })
    return fill(t('app.inbox.out.wants', 'Wants {date}'), { date: day })
  }
  if (offer?.title) return offer.title
  return th.request_text || th.address || ''
}

function ThreadRow({
  th,
  news,
  first,
  selected,
  archiving,
  onOpen,
  onArchive,
}: {
  th: Thread
  news: News
  first?: boolean
  selected?: boolean
  archiving?: boolean
  onOpen: () => void
  onArchive: () => void
}) {
  const { t, locale } = useAppI18n()
  const preview = previewLine(th, news, t, locale)
  const unread = !!th.update

  return (
    <div
      role="button"
      tabIndex={0}
      data-thread-row=""
      aria-pressed={selected}
      onClick={onOpen}
      onKeyDown={e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onOpen()
        }
      }}
      className={`group relative flex w-full min-w-0 cursor-pointer items-center gap-2.5 px-3 py-2.5 text-left outline-none transition hover:bg-gray-50 sm:px-4 ${
        first ? '' : 'border-t border-gray-100'
      } ${selected ? 'bg-primary-50 hover:bg-primary-50' : ''} ${unread ? 'before:absolute before:inset-y-2 before:left-0 before:w-1 before:rounded-r-full before:bg-accent-500' : ''}`}
    >
      <span
        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
          unread ? 'bg-primary-500 text-white' : 'bg-gray-100 text-gray-500'
        }`}
      >
        {initials(th.name)}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-baseline gap-1.5">
          <span className={`truncate text-[15px] ${unread ? 'font-bold text-gray-900' : 'font-semibold text-gray-800'}`}>{th.name}</span>
          {th.city && (
            <span className="inline-flex min-w-0 items-center gap-0.5 text-sm text-gray-500">
              <MapPinIcon className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{th.city}</span>
            </span>
          )}
        </span>
        {preview && <span className="mt-0.5 block truncate text-sm text-gray-500">{preview}</span>}
      </span>
      <button
        type="button"
        disabled={archiving}
        onClick={e => {
          e.stopPropagation()
          onArchive()
        }}
        title={th.archived ? t('app.inbox.action.restore', 'Restore') : t('app.inbox.action.archive', 'Archive')}
        aria-label={th.archived ? t('app.inbox.action.restore', 'Restore') : t('app.inbox.action.archive', 'Archive')}
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-gray-400 transition hover:bg-gray-100 hover:text-gray-800 disabled:opacity-40"
      >
        {th.archived ? <ArrowUturnLeftIcon className="h-4 w-4" /> : <ArchiveBoxIcon className="h-4 w-4" />}
      </button>
      <span className="flex w-[8.75rem] shrink-0 flex-col items-end gap-1">
        <span title={news.label} className={`max-w-full truncate rounded-md px-1.5 py-0.5 text-[11px] font-semibold ${news.cls}`}>
          {news.label}
        </span>
        <span className="text-[11px] tabular-nums text-gray-400">{ago(news.at, locale)}</span>
      </span>
    </div>
  )
}

// ── Bits ──────────────────────────────────────────────────────────────────

function FirstRun({ slug, onNewOffer, onAdd }: { slug: string; onNewOffer: () => void; onAdd: () => void }) {
  const { t } = useAppI18n()
  return (
    <div className="mt-6 flex flex-col items-center rounded-2xl border border-gray-200 bg-white px-6 py-14 text-center">
      <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary-50 text-primary-600">
        <InboxIcon className="h-7 w-7" />
      </span>
      <p className="mt-4 text-base font-semibold text-gray-900">{t('app.inbox.firstTitle', 'Requests and offers live here')}</p>
      <p className="mt-1 max-w-sm text-sm text-gray-500">
        {t('app.inbox.firstBody', 'When someone fills in your request form or answers an offer, it shows up at the top.')}
      </p>
      <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
        <button type="button" onClick={onAdd} className="inline-flex items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3.5 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50">
          <UserPlusIcon className="h-4 w-4" />
          {t('app.inbox.addRequest', 'Add a request')}
        </button>
        <button type="button" onClick={onNewOffer} className="inline-flex items-center gap-1.5 rounded-xl bg-accent-500 px-3.5 py-2 text-sm font-semibold text-white hover:bg-accent-600">
          <DocumentPlusIcon className="h-4 w-4" />
          {t('app.inbox.newOffer', 'New offer')}
        </button>
      </div>
      <Link href={`${slug ? `/${slug}` : ''}/settings/leads-form`} className="mt-5 text-xs font-medium text-gray-500 underline-offset-2 hover:text-gray-900 hover:underline">
        {t('app.inbox.setupForm', 'Set up your request form')}
      </Link>
    </div>
  )
}

function Field({
  value,
  onChange,
  placeholder,
  type = 'text',
  autoFocus,
}: {
  value: string
  onChange: (v: string) => void
  placeholder: string
  type?: string
  autoFocus?: boolean
}) {
  return (
    <input
      type={type}
      value={value}
      autoFocus={autoFocus}
      onChange={e => onChange(e.target.value)}
      placeholder={placeholder}
      className="w-full rounded-xl border border-gray-200 px-3 py-2 text-sm outline-none transition focus:border-gray-400"
    />
  )
}
