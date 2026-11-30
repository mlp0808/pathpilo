'use client'

import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import dynamic from 'next/dynamic'
import Link from 'next/link'
import {
  ArchiveBoxIcon,
  ArrowLeftIcon,
  ArrowUturnLeftIcon,
  CalendarDaysIcon,
  CheckCircleIcon,
  ChevronDownIcon,
  ClockIcon,
  DocumentPlusIcon,
  DocumentTextIcon,
  EllipsisHorizontalIcon,
  EnvelopeIcon,
  ExclamationTriangleIcon,
  EyeIcon,
  LinkIcon,
  MapPinIcon,
  PaperAirplaneIcon,
  PaperClipIcon,
  PhoneIcon,
  TrashIcon,
  UserIcon,
  XCircleIcon,
  XMarkIcon,
} from '@heroicons/react/24/outline'
import ConfirmModal from '../ConfirmModal'
import { useAppI18n } from '../I18nProvider'
import { formatMoney } from '../../config/countryRules'
import { useCompanyCountryCode } from '../../hooks/useCompanyCountryCode'
import { refreshNotifications, useNotifications } from '../../hooks/useNotifications'
import { geocodeAddress } from '../../utils/dayRouteShared'
import { addDaysYmd, formatDay, todayYmd, type OfferPrefill, type OfferRecord, type OfferRequestContext } from '../../lib/offers'
import { ago, fill } from '../../lib/pipeline'
import { api, initials, type ThreadDetail, type ThreadMessage } from '../../lib/requests'
import { MarkAcceptedModal, OfferCard, OfferHistoryModal, OfferViewModal, type OfferActions } from './OfferCard'
import SendOfferDialog, { sentViaLabel, sentViaPhrase } from '../offers/SendOfferDialog'

const CreateOfferModal = dynamic(() => import('../offers/CreateOfferModal'), { ssr: false })
const CreateJob = dynamic(() => import('../CreateJob'), { ssr: false })
const MapOverlay = dynamic(() => import('../map/MapOverlay'), { ssr: false })

type Item =
  | { kind: 'request'; at: string; client: true }
  | { kind: 'msg'; at: string; m: ThreadMessage; client: boolean }
  | { kind: 'offer'; at: string; o: OfferRecord; client: boolean }
  | { kind: 'note'; at: string; key: string; icon: React.ComponentType<{ className?: string }>; text: string; onClick?: () => void }

type JobModal = {
  clientId?: number
  lockClient?: boolean
  newClient?: { name?: string; last_name?: string; email?: string; phone?: string; address?: string; zip_code?: string; city?: string }
  onCreated: (info?: { jobId?: number; clientId?: number | null }) => Promise<void>
}

function time(iso: string, locale: string) {
  const d = new Date(iso)
  const today = new Date()
  const sameDay = d.toDateString() === today.toDateString()
  const tag = locale === 'da' ? 'da-DK' : 'en-GB'
  return sameDay
    ? d.toLocaleTimeString(tag, { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleString(tag, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}

export default function Conversation({
  leadId,
  onBack,
  onChanged,
  pane = false,
  focusOfferId = null,
}: {
  leadId: number
  onBack: () => void
  onChanged: () => void
  /** Fills the right-hand column instead of taking the whole page. */
  pane?: boolean
  /** Scroll to and highlight this offer once the thread has loaded. */
  focusOfferId?: number | null
}) {
  const { t, locale } = useAppI18n()
  const countryCode = useCompanyCountryCode()
  const money = useCallback((n: number) => formatMoney(Number(n) || 0, countryCode), [countryCode])
  const { items: notifications } = useNotifications()

  const [data, setData] = useState<ThreadDetail | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [flash, setFlash] = useState<{ text: string; tone?: 'error' } | null>(null)
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [builder, setBuilder] = useState<{ prefill?: OfferPrefill; existing?: OfferRecord } | null>(null)
  const [viewing, setViewing] = useState<OfferRecord | null>(null)
  const [sendOf, setSendOf] = useState<OfferRecord | null>(null)
  const [historyOf, setHistoryOf] = useState<OfferRecord | null>(null)
  const [accepting, setAccepting] = useState<OfferRecord | null>(null)
  const [jobModal, setJobModal] = useState<JobModal | null>(null)
  const [confirm, setConfirm] = useState<{ title: string; body?: string; label: string; run: () => Promise<void> } | null>(null)
  const [menu, setMenu] = useState(false)
  const [mapOpen, setMapOpen] = useState(false)
  const [openAuto, setOpenAuto] = useState<Record<number, boolean>>({})
  const [openFull, setOpenFull] = useState<Record<number, boolean>>({})

  // Where "new" starts: fixed at first open so the divider stays put after we mark it read.
  const seenAtRef = useRef<{ lead: number; at: string | null; hadUpdate: boolean } | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const dividerRef = useRef<HTMLDivElement>(null)
  const scrolledFor = useRef<number | null>(null)
  const textRef = useRef<HTMLTextAreaElement>(null)

  const showFlash = (text: string, tone?: 'error') => {
    setFlash({ text, tone })
    window.setTimeout(() => setFlash(null), 3600)
  }

  const load = useCallback(async () => {
    try {
      const d = await api<ThreadDetail>(`/conversations/${leadId}`)
      if (!seenAtRef.current || seenAtRef.current.lead !== leadId) {
        seenAtRef.current = { lead: leadId, at: d.previous_seen_at, hadUpdate: !!d.thread.update }
      }
      setData(d)
      setError(null)
      if (d.thread.update) {
        await api(`/conversations/${leadId}/seen`, { method: 'POST', body: '{}' }).catch(() => {})
        refreshNotifications()
        onChanged()
      }
    } catch (e: any) {
      setError(e?.message || 'Could not load')
    }
  }, [leadId, onChanged])

  useEffect(() => {
    setData(null)
    setError(null)
    setBuilder(null)
    setDraft('')
    seenAtRef.current = null
    scrolledFor.current = null
    load()
  }, [leadId]) // eslint-disable-line react-hooks/exhaustive-deps

  // A reply or answer arrives as a notification — pull it in.
  const lastNotif = notifications[0]?.id
  useEffect(() => {
    if (data) load()
  }, [lastNotif]) // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (key: string, fn: () => Promise<unknown>, done?: string) => {
    setBusy(key)
    try {
      await fn()
      await load()
      refreshNotifications()
      onChanged()
      if (done) showFlash(done)
    } catch (e: any) {
      showFlash(e?.message || t('app.inbox.error', 'Something went wrong'), 'error')
    } finally {
      setBusy(null)
    }
  }

  const lead = data?.lead
  const firstName = (lead?.first_name || lead?.name || '').split(/\s+/)[0]
  const shellClass = pane ? 'flex h-full min-h-0 flex-col overflow-hidden bg-white' : undefined

  const openBuilder = async (existing?: OfferRecord) => {
    if (!lead) return
    if (existing) {
      setBuilder({ existing })
      return
    }
    setBusy('builder')
    const addr = [lead.address, lead.zip_code, lead.city].filter(Boolean).join(', ')
    const coords = addr ? await geocodeAddress(addr).catch(() => null) : null
    setBusy(null)
    setBuilder({
      prefill: {
        leadId: lead.id,
        fromThread: true,
        clientId: lead.client_id,
        clientName: lead.name,
        firstName: lead.first_name || lead.name,
        lastName: lead.last_name,
        email: lead.email,
        phone: lead.phone,
        address: lead.address || '',
        zip_code: lead.zip_code || '',
        city: lead.city || '',
        lat: coords?.lat ?? null,
        lng: coords?.lng ?? null,
      },
    })
  }

  const archive = () =>
    run('archive', () => api(`/conversations/${leadId}/archive`, { method: 'POST', body: '{}' }), t('app.inbox.flash.archived', 'Archived'))

  const offerActions: OfferActions = {
    view: o => setViewing(o),
    edit: o => openBuilder(o),
    send: o => setSendOf(o),
    extend: o =>
      run(
        `offer-${o.id}`,
        () => api(`/offers/${o.id}`, { method: 'PATCH', body: JSON.stringify({ valid_until: addDaysYmd(todayYmd(), 14) }) }),
        t('app.inbox.flash.extended', 'Extended 14 days'),
      ),
    withdraw: o =>
      setConfirm({
        title: t('app.inbox.confirmWithdraw', 'Withdraw this offer?'),
        body: o.status === 'accepted' && o.created_job_id
          ? t('app.inbox.confirmWithdrawBooked', 'The client link stops working. The job it booked stays on the schedule.')
          : t('app.inbox.confirmWithdrawBody', 'The client link stops working.'),
        label: t('app.inbox.offer.withdraw', 'Withdraw offer'),
        run: () => api(`/offers/${o.id}`, { method: 'DELETE' }),
      }),
    duplicate: o =>
      run(`offer-${o.id}`, async () => {
        const d = await api<{ offer: OfferRecord }>(`/offers/${o.id}/duplicate`, { method: 'POST', body: '{}' })
        setBuilder({ existing: d.offer })
      }),
    history: o => setHistoryOf(o),
    confirm: o =>
      run(`offer-${o.id}`, async () => {
        const res = await api<{ emailed?: boolean }>(`/offers/${o.id}/confirm`, { method: 'POST', body: '{}' })
        showFlash(
          res.emailed
            ? t('app.inbox.flash.booked', 'Booked — confirmation sent to the client')
            : t('app.inbox.flash.bookedQuiet', 'Booked — added to the day'),
        )
      }),
    schedule: o => {
      if (!o.client_id) {
        showFlash(t('app.inbox.error', 'Something went wrong'), 'error')
        return
      }
      setJobModal({
        clientId: o.client_id,
        lockClient: true,
        onCreated: async info => {
          if (!info?.jobId) return
          await run(`offer-${o.id}`, () => api(`/offers/${o.id}/confirm`, { method: 'POST', body: JSON.stringify({ job_id: info.jobId }) }), t('app.inbox.flash.booked', 'Booked — confirmation sent to the client'))
        },
      })
    },
    markAccepted: o => setAccepting(o),
    archive,
  }

  const bookDirectly = () => {
    if (!lead) return
    const markWon = async (clientId?: number | null) => {
      const body: Record<string, unknown> = { status: 'won' }
      if (clientId && !lead.client_id) body.client_id = clientId
      await run('book', () => api(`/leads/${lead.id}`, { method: 'PUT', body: JSON.stringify(body) }), t('app.inbox.flash.jobBooked', 'Job booked'))
    }
    const hasAddress = String(lead.address || '').trim().length > 0
    if (lead.client_id) {
      setJobModal({ clientId: lead.client_id, lockClient: hasAddress, onCreated: () => markWon(lead.client_id) })
      return
    }
    if (hasAddress) {
      run('book', async () => {
        const res = await api<{ client: { id: number } }>(`/leads/${lead.id}/convert`, { method: 'POST', body: '{}' })
        setJobModal({ clientId: res.client.id, lockClient: true, onCreated: () => markWon(res.client.id) })
      })
      return
    }
    setJobModal({
      newClient: {
        name: lead.first_name || lead.email || '',
        last_name: lead.last_name || '',
        email: lead.email || '',
        phone: lead.phone || '',
        address: '',
        zip_code: lead.zip_code || '',
        city: lead.city || '',
      },
      lockClient: false,
      onCreated: info => markWon(info?.clientId),
    })
  }

  const send = async () => {
    const body = draft.trim()
    if (!body || sending) return
    setSending(true)
    try {
      await api(`/conversations/${leadId}/messages`, { method: 'POST', body: JSON.stringify({ body }) })
      setDraft('')
      await load()
      onChanged()
    } catch (e: any) {
      showFlash(e?.message || t('app.inbox.error', 'Something went wrong'), 'error')
      await load()
    } finally {
      setSending(false)
    }
  }

  // ── Timeline ────────────────────────────────────────────────────────────
  const items = useMemo<Item[]>(() => {
    if (!data) return []
    const out: Item[] = []
    const l = data.lead
    if (l.source !== 'offer' || l.message || l.meta?.answers?.length) out.push({ kind: 'request', at: l.created_at, client: true })
    for (const m of data.messages) out.push({ kind: 'msg', at: m.created_at, m, client: m.direction === 'in' })
    for (const o of data.offers) {
      const sentAt = o.sent_at || o.created_at || l.created_at
      if (o.status === 'revoked') {
        out.push({ kind: 'note', at: o.updated_at || sentAt, key: `rev-${o.id}`, icon: XCircleIcon, text: fill(t('app.inbox.note.withdrawn', 'Offer #{n} withdrawn'), { n: o.number }) })
        continue
      }
      const answeredAt = o.status === 'accepted' ? o.accepted_at : o.status === 'declined' ? o.declined_at : null
      const revs = (data.revisions || []).filter(r => r.offer_id === o.id)
      const updates = revs.filter(r => r.version > 1)
      const via = (r: (typeof revs)[number] | undefined) => (r?.channel ? ` · ${sentViaPhrase(t, r.channel, r.emailed_to)}` : '')
      for (const r of updates) {
        out.push({
          kind: 'note',
          at: r.created_at,
          key: `ver-${o.id}-${r.version}`,
          icon: ClockIcon,
          text: fill(t('app.inbox.note.updated', 'Offer #{n} updated to version {v}'), { n: o.number, v: r.version }) + via(r),
          onClick: () => setHistoryOf(o),
        })
      }
      const firstVia = via(revs.find(r => r.version === 1))
      // The card sits at the latest news (answer or newest version); the first send stays as a note.
      const cardAt = answeredAt || updates[updates.length - 1]?.created_at || null
      if (cardAt) {
        out.push({
          kind: 'note',
          at: sentAt,
          key: `sent-${o.id}`,
          icon: DocumentTextIcon,
          text: (updates.length
            ? fill(t('app.inbox.note.sentPlain', 'You sent offer #{n}'), { n: o.number })
            : fill(t('app.inbox.note.sent', 'You sent offer #{n} · {total}'), { n: o.number, total: money(Number(o.total) || 0) })) + firstVia,
          onClick: () => (updates.length ? setHistoryOf(o) : setViewing(o)),
        })
        out.push({ kind: 'offer', at: cardAt, o, client: !!answeredAt })
      } else {
        out.push({ kind: 'offer', at: sentAt, o, client: false })
      }
      if (o.viewed_at && o.status === 'sent') {
        out.push({ kind: 'note', at: o.viewed_at, key: `view-${o.id}`, icon: EyeIcon, text: fill(t('app.inbox.note.viewed', '{name} opened offer #{n}'), { name: firstName, n: o.number }) })
      }
      if (o.confirmed_at) {
        out.push({
          kind: 'note',
          at: o.confirmed_at,
          key: `conf-${o.id}`,
          icon: CalendarDaysIcon,
          text: fill(t('app.inbox.note.confirmed', 'Booking confirmed · {date}'), {
            date: o.job_date || o.accepted_date ? formatDay(String(o.job_date || o.accepted_date).slice(0, 10), locale, { weekday: 'short', day: 'numeric', month: 'short' }) : '—',
          }),
        })
      }
    }
    return out.sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime())
  }, [data, firstName, locale, money, t])

  const dividerAt = useMemo(() => {
    const seen = seenAtRef.current
    if (!seen || !seen.hadUpdate || !seen.at) return -1
    const since = new Date(seen.at).getTime()
    return items.findIndex(it => (it.kind === 'request' || it.kind === 'msg' || it.kind === 'offer') && it.client && new Date(it.at).getTime() > since)
  }, [items])

  useLayoutEffect(() => {
    if (!data || builder || scrolledFor.current === leadId) return
    const box = scrollRef.current
    if (!box) return
    scrolledFor.current = leadId
    if (dividerRef.current) {
      box.scrollTop = Math.max(0, dividerRef.current.offsetTop - 24)
    } else {
      box.scrollTop = box.scrollHeight
    }
  }, [data, builder, leadId])

  useEffect(() => {
    if (!data || builder) return
    const box = scrollRef.current
    if (box && scrolledFor.current === leadId && !dividerRef.current) box.scrollTop = box.scrollHeight
  }, [data?.messages.length]) // eslint-disable-line react-hooks/exhaustive-deps

  const [highlight, setHighlight] = useState<number | null>(null)
  const focusedFor = useRef<string | null>(null)
  useEffect(() => {
    if (!data || !focusOfferId) return
    const key = `${leadId}:${focusOfferId}`
    if (focusedFor.current === key) return
    const el = document.getElementById(`offer-card-${focusOfferId}`)
    if (!el) return
    focusedFor.current = key
    el.scrollIntoView({ block: 'center' })
    setHighlight(focusOfferId)
    window.setTimeout(() => setHighlight(null), 2400)
  }, [data, focusOfferId, leadId])

  useEffect(() => {
    const el = textRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`
  }, [draft])

  // ── Render ──────────────────────────────────────────────────────────────
  if (error && !data) {
    return (
      <Shell className={shellClass}>
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-10 text-center">
          <p className="text-sm text-gray-600">{error}</p>
          <button type="button" onClick={onBack} className="text-sm font-semibold text-gray-900 underline">
            {t('app.inbox.back', 'Back to requests')}
          </button>
        </div>
      </Shell>
    )
  }

  if (!data || !lead) {
    return (
      <Shell className={shellClass}>
        <div className="h-16 border-b border-gray-100" />
        <div className="flex-1 space-y-4 p-6">
          <div className="h-24 w-2/3 animate-pulse rounded-2xl bg-gray-100" />
          <div className="ml-auto h-16 w-1/2 animate-pulse rounded-2xl bg-gray-100" />
        </div>
      </Shell>
    )
  }

  const thread = data.thread
  const address = [lead.address, [lead.zip_code, lead.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')
  const hasLiveOffers = data.offers.some(o => o.status !== 'revoked')
  const canEmail = !!lead.email
  const answers = uniqueAnswers(lead.meta?.answers || [], [lead.message, lead.name, lead.email, lead.phone], address)
  const preferred = lead.preferred_date
    ? `${formatDay(String(lead.preferred_date).slice(0, 10), locale, { weekday: 'short', day: 'numeric', month: 'short' })}${lead.preferred_time ? ` · ${lead.preferred_time}` : ''}`
    : ''
  const requestFields = [
    ...(address ? [{ label: t('app.inbox.request.address', 'Address'), value: address }] : []),
    ...(preferred ? [{ label: t('app.inbox.request.when', 'Preferred'), value: preferred }] : []),
    ...answers,
  ]
  const requestContext: OfferRequestContext | null =
    lead.message || requestFields.length ? { name: lead.name, text: lead.message, fields: requestFields } : null

  const onOfferSaved = (offer: OfferRecord) => {
    showFlash(
      offer.status === 'sent'
        ? sentViaLabel(t, offer.sent_via, offer.sent_to)
        : t('app.inbox.flash.draftSaved', 'Draft saved · not sent yet'),
    )
    const original = offer.status === 'sent' && offer.replaces_offer_id
      ? data.offers.find(o => o.id === offer.replaces_offer_id && o.status !== 'revoked')
      : null
    if (original) {
      setConfirm({
        title: fill(t('app.inbox.confirmReplace', 'Withdraw offer #{n}?'), { n: original.number }),
        body: fill(t('app.inbox.confirmReplaceBody', 'Offer #{new} replaces it. The client can no longer use the old one.'), { new: offer.number }),
        label: t('app.inbox.offer.withdraw', 'Withdraw offer'),
        run: () => api(`/offers/${original.id}`, { method: 'DELETE' }),
      })
    }
  }

  return (
    <Shell className={shellClass}>
      {/* Header */}
      <div className="flex items-center gap-3 border-b border-gray-100 px-3 py-3 sm:px-5">
        <button
          type="button"
          onClick={onBack}
          className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl text-gray-500 hover:bg-gray-100 hover:text-gray-900"
          aria-label={t('app.inbox.back', 'Back to requests')}
        >
          {pane ? <XMarkIcon className="h-5 w-5" /> : <ArrowLeftIcon className="h-5 w-5" />}
        </button>
        <span className="hidden h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-primary-50 text-sm font-bold text-primary-700 sm:flex">
          {initials(lead.name)}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-base font-semibold text-gray-900">
            {lead.name}
            {thread.archived && (
              <span className="ml-2 rounded-md bg-gray-100 px-1.5 py-0.5 align-middle text-[11px] font-semibold text-gray-500">
                {t('app.inbox.archived', 'Archived')}
              </span>
            )}
          </p>
          <p className="flex items-center gap-1 truncate text-sm text-gray-500">
            {lead.city ? (
              <>
                <MapPinIcon className="h-3.5 w-3.5 flex-shrink-0" />
                <span className="font-medium text-gray-700">{lead.city}</span>
                {lead.address && <span className="truncate">· {lead.address}</span>}
              </>
            ) : (
              <span className="truncate">{lead.email || lead.phone || ''}</span>
            )}
          </p>
        </div>
        <div className="flex items-center gap-0.5">
          {lead.phone && <IconLink href={`tel:${lead.phone}`} icon={PhoneIcon} label={lead.phone} />}
          {lead.email && <IconLink href={`mailto:${lead.email}`} icon={EnvelopeIcon} label={lead.email} className="hidden sm:flex" />}
          {(address || lead.client_id) && (
            <button
              type="button"
              onClick={() => setMapOpen(true)}
              title={t('app.inbox.openMap', 'Open in maps')}
              aria-label={t('app.inbox.openMap', 'Open in maps')}
              className="flex h-9 w-9 items-center justify-center rounded-xl text-gray-500 hover:bg-gray-100 hover:text-gray-900"
            >
              <MapPinIcon className="h-5 w-5" />
            </button>
          )}
          <div className="relative">
            <button
              type="button"
              onClick={() => setMenu(v => !v)}
              className="flex h-9 w-9 items-center justify-center rounded-xl text-gray-500 hover:bg-gray-100 hover:text-gray-900"
              aria-label={t('app.inbox.more', 'More')}
            >
              <EllipsisHorizontalIcon className="h-5 w-5" />
            </button>
            {menu && (
              <>
                <div className="fixed inset-0 z-10" onClick={() => setMenu(false)} />
                <div className="absolute right-0 top-full z-20 mt-1 w-60 overflow-hidden rounded-xl border border-gray-200 bg-white py-1 shadow-xl">
                  <MenuButton icon={CalendarDaysIcon} label={t('app.inbox.action.book', 'Book a job directly')} onClick={() => { setMenu(false); bookDirectly() }} />
                  {lead.client_id && (
                    <Link href={`/clients/${lead.client_id}`} className="flex w-full items-center gap-2.5 px-3 py-2 text-sm text-gray-700 hover:bg-gray-50">
                      <UserIcon className="h-4 w-4 opacity-70" />
                      {t('app.inbox.action.client', 'Open client')}
                    </Link>
                  )}
                  <MenuButton
                    icon={LinkIcon}
                    label={t('app.inbox.action.copyLink', 'Copy reply link for the client')}
                    onClick={() => {
                      setMenu(false)
                      navigator.clipboard?.writeText(data.web_reply_url).then(
                        () => showFlash(t('app.inbox.flash.copied', 'Link copied')),
                        () => showFlash(data.web_reply_url),
                      )
                    }}
                  />
                  {thread.archived ? (
                    <MenuButton
                      icon={ArrowUturnLeftIcon}
                      label={t('app.inbox.action.restore', 'Restore')}
                      onClick={() => {
                        setMenu(false)
                        run('restore', () => api(`/conversations/${leadId}/restore`, { method: 'POST', body: '{}' }), t('app.inbox.flash.restored', 'Restored'))
                      }}
                    />
                  ) : (
                    <MenuButton icon={ArchiveBoxIcon} label={t('app.inbox.action.archive', 'Archive')} onClick={() => { setMenu(false); archive() }} />
                  )}
                  {!hasLiveOffers && (
                    <MenuButton
                      icon={TrashIcon}
                      danger
                      label={t('app.inbox.action.delete', 'Delete request')}
                      onClick={() => {
                        setMenu(false)
                        setConfirm({
                          title: t('app.inbox.confirmDelete', 'Delete this request?'),
                          body: t('app.inbox.confirmDeleteBody', 'The request and its messages are removed for good.'),
                          label: t('app.inbox.action.delete', 'Delete request'),
                          run: async () => {
                            await api(`/leads/${leadId}`, { method: 'DELETE' })
                            onChanged()
                            onBack()
                          },
                        })
                      }}
                    />
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Timeline */}
      <div ref={scrollRef} className="relative min-h-0 flex-1 overflow-y-auto bg-gray-50/70 px-3 py-5 sm:px-6">
        <div className="mx-auto flex max-w-3xl flex-col gap-4">
          {items.map((it, i) => {
            const divider =
              i === dividerAt ? (
                <div ref={dividerRef} className="flex items-center gap-3 py-1" key={`div-${i}`}>
                  <span className="h-px flex-1 bg-accent-300" />
                  <span className="rounded-full bg-accent-500 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-white">
                    {t('app.inbox.newDivider', 'New')}
                  </span>
                  <span className="h-px flex-1 bg-accent-300" />
                </div>
              ) : null

            let node: React.ReactNode = null
            if (it.kind === 'request') {
              node = (
                <div className="w-full rounded-2xl border border-gray-200 bg-white px-4 py-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
                  <div className="mb-2 flex items-baseline justify-between gap-3">
                    <p className="truncate text-[11px] font-semibold uppercase tracking-wider text-gray-400">
                      {lead.source === 'manual'
                        ? t('app.inbox.request.manual', 'Request · added by you')
                        : t('app.inbox.request.form', 'Request')}
                    </p>
                    <p className="shrink-0 text-xs text-gray-400">{time(it.at, locale)}</p>
                  </div>
                  {lead.message && <p className="whitespace-pre-wrap break-words text-[15px] leading-relaxed text-gray-900">{lead.message}</p>}
                  {(answers.length > 0 || lead.preferred_date || address) && (
                    <dl className={`space-y-2.5 text-sm ${lead.message ? 'mt-3 border-t border-gray-100 pt-3' : ''}`}>
                      {address && <RequestField label={t('app.inbox.request.address', 'Address')} value={address} />}
                      {lead.preferred_date && (
                        <RequestField
                          label={t('app.inbox.request.when', 'Preferred')}
                          value={`${formatDay(String(lead.preferred_date).slice(0, 10), locale, { weekday: 'short', day: 'numeric', month: 'short' })}${
                            lead.preferred_time ? ` · ${lead.preferred_time}` : ''
                          }`}
                        />
                      )}
                      {answers.map((a, k) => (
                        <RequestField key={k} label={a.label} value={a.value} />
                      ))}
                    </dl>
                  )}
                  {!hasLiveOffers && (
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-gray-100 pt-3">
                      <p className="text-xs text-gray-500">{t('app.inbox.request.noOffer', 'No offer yet')}</p>
                      <button
                        type="button"
                        onClick={() => openBuilder()}
                        disabled={busy === 'builder'}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-accent-500 px-3.5 py-2 text-sm font-semibold text-white transition hover:bg-accent-600 disabled:opacity-50"
                      >
                        <DocumentPlusIcon className="h-4 w-4" />
                        {t('app.inbox.request.makeOffer', 'Make an offer')}
                      </button>
                    </div>
                  )}
                </div>
              )
            } else if (it.kind === 'msg') {
              const m = it.m
              if (m.kind === 'auto') {
                const open = !!openAuto[m.id]
                node = (
                  <div className="self-center text-center">
                    <button
                      type="button"
                      onClick={() => setOpenAuto(p => ({ ...p, [m.id]: !open }))}
                      className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs text-gray-400 hover:bg-gray-100 hover:text-gray-600"
                    >
                      <CheckCircleIcon className="h-3.5 w-3.5" />
                      {fill(t('app.inbox.autoReply', 'Auto-reply sent · {time}'), { time: time(m.created_at, locale) })}
                      <ChevronDownIcon className={`h-3 w-3 transition ${open ? 'rotate-180' : ''}`} />
                    </button>
                    {open && m.body && (
                      <p className="mx-auto mt-1.5 max-w-md whitespace-pre-wrap rounded-xl bg-white px-3 py-2 text-left text-xs leading-relaxed text-gray-500 ring-1 ring-gray-100">
                        {m.body}
                      </p>
                    )}
                  </div>
                )
              } else if (m.direction === 'in') {
                const full = !!openFull[m.id]
                node = (
                  <div className="max-w-[88%] self-start sm:max-w-[75%]">
                    <div className="rounded-2xl rounded-tl-md border border-gray-200 bg-white px-4 py-3 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
                      <p className="whitespace-pre-wrap break-words text-[15px] leading-relaxed text-gray-900">
                        {full && m.body_full ? m.body_full : m.body || <span className="italic text-gray-400">{t('app.inbox.emptyMessage', '(no text)')}</span>}
                      </p>
                      <Attachments m={m} />
                      {m.has_full && (
                        <button
                          type="button"
                          onClick={() => setOpenFull(p => ({ ...p, [m.id]: !full }))}
                          className="mt-2 text-xs font-medium text-gray-400 hover:text-gray-700"
                        >
                          {full ? t('app.inbox.hideFull', 'Hide full email') : t('app.inbox.showFull', 'Show full email')}
                        </button>
                      )}
                    </div>
                    <p className="mt-1 px-1 text-xs text-gray-400">
                      {time(m.created_at, locale)}
                      {m.channel === 'web' && ` · ${t('app.inbox.viaWeb', 'via reply page')}`}
                    </p>
                  </div>
                )
              } else {
                node = (
                  <div className="max-w-[88%] self-end sm:max-w-[75%]">
                    <div className="rounded-2xl rounded-tr-md bg-primary-500 px-4 py-3 text-white shadow-sm">
                      <p className="whitespace-pre-wrap break-words text-[15px] leading-relaxed">{m.body}</p>
                      <Attachments m={m} dark />
                    </div>
                    <p className="mt-1 px-1 text-right text-xs text-gray-400">
                      {m.email_status === 'failed' ? (
                        <span className="inline-flex items-center gap-1 font-medium text-rose-600">
                          <ExclamationTriangleIcon className="h-3.5 w-3.5" />
                          {t('app.inbox.failed', 'Not delivered')}
                        </span>
                      ) : m.email_status === 'blocked' ? (
                        <span className="font-medium text-amber-600">{t('app.inbox.blocked', 'Not emailed (demo or test address)')}</span>
                      ) : (
                        <>
                          {m.author_name ? `${m.author_name.split(/\s+/)[0]} · ` : ''}
                          {time(m.created_at, locale)}
                        </>
                      )}
                    </p>
                  </div>
                )
              }
            } else if (it.kind === 'offer') {
              node = (
                <div
                  id={`offer-card-${it.o.id}`}
                  className={`w-full max-w-md scroll-mt-6 rounded-2xl transition-shadow duration-700 ${it.client ? 'self-start' : 'self-end'} ${
                    highlight === it.o.id ? 'ring-4 ring-accent-200' : ''
                  }`}
                >
                  <OfferCard offer={it.o} money={money} clientName={lead.name} busy={busy === `offer-${it.o.id}`} actions={offerActions} />
                  <p className={`mt-1 px-1 text-xs text-gray-400 ${it.client ? '' : 'text-right'}`}>{time(it.at, locale)}</p>
                </div>
              )
            } else {
              const Icon = it.icon
              const inner = (
                <>
                  <Icon className="h-3.5 w-3.5" />
                  {it.text}
                  <span className="text-gray-300">·</span>
                  {ago(it.at, locale)}
                </>
              )
              node = it.onClick ? (
                <button type="button" onClick={it.onClick} className="inline-flex items-center gap-1.5 self-center rounded-full px-2.5 py-1 text-xs text-gray-500 hover:bg-gray-100 hover:text-gray-800">
                  {inner}
                </button>
              ) : (
                <p className="inline-flex items-center gap-1.5 self-center px-2.5 py-1 text-xs text-gray-400">{inner}</p>
              )
            }
            return (
              <Fragment key={it.kind === 'msg' ? `m-${it.m.id}` : it.kind === 'offer' ? `o-${it.o.id}` : it.kind === 'note' ? it.key : 'req'}>
                {divider}
                {node}
              </Fragment>
            )
          })}
          {items.length === 0 && (
            <p className="py-10 text-center text-sm text-gray-400">{t('app.inbox.emptyThread', 'Nothing here yet')}</p>
          )}
        </div>
      </div>

      {/* Composer */}
      <div className="border-t border-gray-100 bg-white p-3 sm:px-5">
        <div className="mx-auto max-w-3xl">
          <div className={`rounded-2xl border bg-white transition ${canEmail ? 'border-gray-200 focus-within:border-gray-400' : 'border-gray-100 bg-gray-50'}`}>
            <textarea
              ref={textRef}
              value={draft}
              onChange={e => setDraft(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault()
                  send()
                }
              }}
              rows={2}
              disabled={!canEmail || sending}
              placeholder={
                canEmail
                  ? fill(t('app.inbox.composer.placeholder', 'Write to {name}…'), { name: firstName || lead.name })
                  : lead.phone
                    ? fill(t('app.inbox.composer.noEmailPhone', 'No email on this request — call {phone}'), { phone: lead.phone })
                    : t('app.inbox.composer.noEmail', 'No email on this request')
              }
              className="block w-full resize-none rounded-2xl border-0 bg-transparent px-4 pt-3 text-[15px] leading-relaxed text-gray-900 placeholder:text-gray-400 focus:outline-none focus:ring-0 disabled:cursor-not-allowed"
            />
            <div className="flex items-center justify-between gap-2 px-2 pb-2 pt-1">
              <span className="hidden min-w-0 truncate pl-2 text-xs text-gray-400 sm:block">
                {canEmail ? t('app.inbox.composer.hint', 'Sent as an email with their request attached. Replies land here.') : ''}
              </span>
              <div className="ml-auto flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => openBuilder()}
                  disabled={busy === 'builder'}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3.5 py-2 text-sm font-semibold text-gray-800 transition hover:bg-gray-50 disabled:opacity-50"
                >
                  <DocumentPlusIcon className="h-4 w-4" />
                  {t('app.inbox.composer.makeOffer', 'Make offer')}
                </button>
                <button
                  type="button"
                  onClick={send}
                  disabled={!canEmail || !draft.trim() || sending}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-accent-500 px-4 py-2 text-sm font-semibold text-white transition hover:bg-accent-600 disabled:opacity-40"
                >
                  <PaperAirplaneIcon className="h-4 w-4" />
                  {sending ? t('app.inbox.composer.sending', 'Sending…') : t('app.inbox.composer.send', 'Send')}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {flash && (
        <div
          className={`fixed bottom-6 left-1/2 z-[80] -translate-x-1/2 rounded-full px-4 py-2 text-sm font-medium text-white shadow-lg ${
            flash.tone === 'error' ? 'bg-rose-600' : 'bg-gray-900'
          }`}
        >
          {flash.text}
        </div>
      )}

      {viewing && <OfferViewModal offer={viewing} onClose={() => setViewing(null)} />}
      {historyOf && <OfferHistoryModal offer={historyOf} onClose={() => setHistoryOf(null)} />}

      {sendOf && (
        <SendOfferDialog
          offer={sendOf}
          name={lead.name}
          fallbackEmail={lead.email}
          onClose={() => setSendOf(null)}
          onSent={offer => {
            setSendOf(null)
            onOfferSaved(offer)
            load()
            onChanged()
            refreshNotifications()
          }}
        />
      )}

      {builder && (
        <CreateOfferModal
          isOpen
          closeOnSave
          lockClient
          prefill={builder.prefill}
          existing={builder.existing || null}
          context={requestContext}
          onClose={() => {
            setBuilder(null)
            load()
            onChanged()
            refreshNotifications()
          }}
          onCreated={onOfferSaved}
        />
      )}

      {accepting && (
        <MarkAcceptedModal
          offer={accepting}
          onClose={() => setAccepting(null)}
          onDone={msg => {
            setAccepting(null)
            showFlash(msg)
            load()
            onChanged()
            refreshNotifications()
          }}
        />
      )}

      {jobModal && (
        <CreateJob
          isOpen
          onClose={() => setJobModal(null)}
          onJobCreated={async info => {
            const cb = jobModal.onCreated
            setJobModal(null)
            try {
              await cb(info)
            } catch (e: any) {
              showFlash(e?.message || t('app.inbox.error', 'Something went wrong'), 'error')
            }
          }}
          initialClientId={jobModal.clientId}
          initialNewClient={jobModal.newClient || null}
          lockClient={jobModal.lockClient !== false && !!jobModal.clientId}
          mode="job"
        />
      )}

      {mapOpen && (
        <MapOverlay
          target={{ label: lead.name, clientId: lead.client_id, address: lead.address, zip_code: lead.zip_code, city: lead.city }}
          onClose={() => setMapOpen(false)}
        />
      )}

      <ConfirmModal
        isOpen={!!confirm}
        title={confirm?.title || ''}
        description={confirm?.body}
        confirmLabel={confirm?.label}
        enableNotification={false}
        isSubmitting={busy === 'confirm'}
        onClose={() => setConfirm(null)}
        onConfirm={() => {
          const c = confirm
          if (!c) return
          run('confirm', async () => {
            await c.run()
            setConfirm(null)
          })
        }}
      />
    </Shell>
  )
}

function RequestField({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] font-medium uppercase tracking-wide text-gray-400">{label}</dt>
      <dd className="mt-0.5 whitespace-pre-wrap break-words text-gray-800">{value}</dd>
    </div>
  )
}

function words(value: string | null | undefined): string[] {
  return String(value || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9\u00c0-\u024f]+/g, ' ')
    .split(' ')
    .filter(Boolean)
}

/** Form answers that only repeat the name, message, contact details or address are dropped. */
function uniqueAnswers(
  answers: Array<{ label: string; value: string }>,
  known: Array<string | null | undefined>,
  address: string,
): Array<{ label: string; value: string }> {
  const keyOf = (v: string | null | undefined) => [...words(v)].sort().join(' ')
  const digits = (v: string | null | undefined) => String(v || '').replace(/\D/g, '')
  const knownKeys = new Set(known.map(keyOf).filter(Boolean))
  const knownDigits = known.map(digits).filter(d => d.length >= 6)
  const addressWords = new Set(words(address))
  const seen = new Set<string>()
  return answers.filter(a => {
    const value = String(a.value ?? '').trim()
    const w = words(value)
    const key = keyOf(value)
    if (!key || seen.has(key) || knownKeys.has(key)) return false
    seen.add(key)
    if (knownDigits.includes(digits(value))) return false
    return !(w.length >= 2 && w.every(x => addressWords.has(x)))
  })
}

function Shell({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={className || 'flex h-[calc(100dvh-150px)] min-h-[520px] flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.04)]'}>
      {children}
    </div>
  )
}

function IconLink({
  href,
  icon: Icon,
  label,
  external,
  className = '',
}: {
  href: string
  icon: React.ComponentType<{ className?: string }>
  label: string
  external?: boolean
  className?: string
}) {
  return (
    <a
      href={href}
      title={label}
      aria-label={label}
      {...(external ? { target: '_blank', rel: 'noreferrer' } : {})}
      className={`${className || 'flex'} h-9 w-9 items-center justify-center rounded-xl text-gray-500 hover:bg-gray-100 hover:text-gray-900`}
    >
      <Icon className="h-5 w-5" />
    </a>
  )
}

function MenuButton({ icon: Icon, label, onClick, danger }: { icon: React.ComponentType<{ className?: string }>; label: string; onClick: () => void; danger?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm ${danger ? 'text-rose-600 hover:bg-rose-50' : 'text-gray-700 hover:bg-gray-50'}`}
    >
      <Icon className="h-4 w-4 flex-shrink-0 opacity-70" />
      {label}
    </button>
  )
}

function Attachments({ m, dark }: { m: ThreadMessage; dark?: boolean }) {
  if (!m.attachments?.length) return null
  return (
    <div className="mt-2.5 flex flex-wrap gap-2">
      {m.attachments.map((a, i) =>
        a.type?.startsWith('image/') ? (
          <a key={i} href={a.url} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-xl ring-1 ring-black/5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={a.url} alt={a.name} className="h-28 w-auto max-w-[220px] object-cover" />
          </a>
        ) : (
          <a
            key={i}
            href={a.url}
            target="_blank"
            rel="noreferrer"
            className={`inline-flex max-w-full items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium ${
              dark ? 'bg-white/10 text-white hover:bg-white/20' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
            }`}
          >
            <PaperClipIcon className="h-3.5 w-3.5 flex-shrink-0" />
            <span className="truncate">{a.name}</span>
          </a>
        ),
      )}
    </div>
  )
}
