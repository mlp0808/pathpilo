'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import dynamic from 'next/dynamic'
import {
  ArrowDownTrayIcon,
  ChatBubbleLeftRightIcon,
  ClockIcon,
  DocumentDuplicateIcon,
  MagnifyingGlassIcon,
  PaperAirplaneIcon,
  PencilSquareIcon,
} from '@heroicons/react/24/outline'
import ConfirmModal from '../ConfirmModal'
import { useAppI18n } from '../I18nProvider'
import OfferStatusPill from '../offers/OfferStatusPill'
import SendOfferDialog, { sentViaLabel } from '../offers/SendOfferDialog'
import { todayYmd, type OfferRecord } from '../../lib/offers'
import { fill } from '../../lib/pipeline'
import { api, offerEmail } from '../../lib/requests'
import { downloadOfferPdf, isLockedOffer, OfferHistoryModal, OfferViewModal } from './OfferCard'

const CreateOfferModal = dynamic(() => import('../offers/CreateOfferModal'), { ssr: false })

type StatusFilter = 'all' | 'draft' | 'waiting' | 'accepted' | 'declined' | 'expired' | 'revoked'
type Range = 'any' | '30' | '90' | 'year' | 'lastYear'

const DAY = 86400000

function isExpired(o: OfferRecord) {
  return o.status === 'sent' && !!o.valid_until && String(o.valid_until).slice(0, 10) < todayYmd()
}

function matchesStatus(o: OfferRecord, f: StatusFilter) {
  switch (f) {
    case 'all':
      return true
    case 'waiting':
      return o.status === 'sent' && !isExpired(o)
    case 'expired':
      return isExpired(o)
    default:
      return o.status === f
  }
}

function sentOrCreated(o: OfferRecord) {
  return o.sent_at || o.created_at || ''
}

function inRange(o: OfferRecord, r: Range) {
  if (r === 'any') return true
  const at = new Date(sentOrCreated(o))
  const now = new Date()
  if (r === '30') return now.getTime() - at.getTime() <= 30 * DAY
  if (r === '90') return now.getTime() - at.getTime() <= 90 * DAY
  if (r === 'year') return at.getFullYear() === now.getFullYear()
  return at.getFullYear() === now.getFullYear() - 1
}

function haystack(o: OfferRecord) {
  return [`#${o.number}`, o.number, o.recipient_name, o.contact_name, o.title, o.address, o.city, o.zip_code, o.contact_email, o.client_email]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
}

/** Every offer ever made, as documents: find one, read it, download it, or jump to its conversation. */
export default function OffersTab({
  money,
  reloadKey,
  onOpenConversation,
  onChanged,
}: {
  money: (n: number) => string
  reloadKey: unknown
  onOpenConversation: (leadId: number, offerId: number) => void
  onChanged: () => void
}) {
  const { t, locale } = useAppI18n()
  const [offers, setOffers] = useState<OfferRecord[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState<StatusFilter>('all')
  const [range, setRange] = useState<Range>('any')
  const [viewing, setViewing] = useState<OfferRecord | null>(null)
  const [historyOf, setHistoryOf] = useState<OfferRecord | null>(null)
  const [editing, setEditing] = useState<OfferRecord | null>(null)
  const [sendOf, setSendOf] = useState<OfferRecord | null>(null)
  const [busyId, setBusyId] = useState<number | null>(null)
  const [replace, setReplace] = useState<{ old: OfferRecord; next: OfferRecord } | null>(null)
  const [withdrawing, setWithdrawing] = useState(false)

  const load = useCallback(() => {
    api<{ offers: OfferRecord[] }>('/offers?all=1')
      .then(d => {
        setOffers(d.offers || [])
        setError(null)
      })
      .catch(e => setError(e?.message || 'Could not load'))
  }, [])

  useEffect(() => {
    load()
  }, [load, reloadKey])

  const q = query.trim().toLowerCase()
  const scoped = useMemo(() => (offers || []).filter(o => inRange(o, range) && (!q || haystack(o).includes(q))), [offers, range, q])
  const rows = useMemo(() => scoped.filter(o => matchesStatus(o, status)), [scoped, status])
  const counts = useMemo(() => {
    const c: Record<StatusFilter, number> = { all: 0, draft: 0, waiting: 0, accepted: 0, declined: 0, expired: 0, revoked: 0 }
    for (const o of scoped) {
      c.all++
      for (const f of ['draft', 'waiting', 'accepted', 'declined', 'expired', 'revoked'] as StatusFilter[]) {
        if (matchesStatus(o, f)) c[f]++
      }
    }
    return c
  }, [scoped])
  const sum = rows.filter(o => o.status !== 'revoked').reduce((s, o) => s + (Number(o.total) || 0), 0)

  const filters: Array<{ id: StatusFilter; label: string }> = [
    { id: 'all', label: t('app.inbox.offers.filter.all', 'All') },
    { id: 'draft', label: t('app.inbox.offers.filter.draft', 'Drafts') },
    { id: 'waiting', label: t('app.inbox.offers.filter.waiting', 'Waiting') },
    { id: 'accepted', label: t('app.inbox.offers.filter.accepted', 'Accepted') },
    { id: 'declined', label: t('app.inbox.offers.filter.declined', 'Declined') },
    { id: 'expired', label: t('app.inbox.offers.filter.expired', 'Expired') },
    { id: 'revoked', label: t('app.inbox.offers.filter.revoked', 'Withdrawn') },
  ]

  const date = (iso: string | null | undefined) =>
    iso ? new Date(iso).toLocaleDateString(locale === 'da' ? 'da-DK' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'

  const duplicate = async (o: OfferRecord) => {
    setBusyId(o.id)
    try {
      const d = await api<{ offer: OfferRecord }>(`/offers/${o.id}/duplicate`, { method: 'POST', body: '{}' })
      setViewing(null)
      setEditing(d.offer)
    } catch (e: any) {
      setError(e?.message || 'Could not duplicate')
    } finally {
      setBusyId(null)
    }
  }

  const onSaved = (offer: OfferRecord) => {
    if (offer.status !== 'sent' || !offer.replaces_offer_id) return
    const old = (offers || []).find(o => o.id === offer.replaces_offer_id && o.status !== 'revoked')
    if (old) setReplace({ old, next: offer })
  }

  const openConversation = (o: OfferRecord) => {
    if (!o.lead_id) return
    setViewing(null)
    onOpenConversation(o.lead_id, o.id)
  }

  const btn = 'inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-sm font-semibold transition disabled:opacity-50'

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="shrink-0 border-b border-gray-100 px-4 pb-3 sm:px-5">
        <div className="flex flex-wrap items-center gap-1.5">
          {filters.map(f => {
            const on = status === f.id
            const n = counts[f.id]
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setStatus(f.id)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold transition ${
                  on ? 'bg-primary-500 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                }`}
              >
                {f.label}
                {offers && (f.id === 'all' || n > 0) && <span className={on ? 'text-white/80' : 'text-gray-400'}>{n}</span>}
              </button>
            )
          })}
        </div>
        <div className="mt-3 flex gap-2">
          <div className="relative min-w-0 flex-1">
            <MagnifyingGlassIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
            <input
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder={t('app.inbox.offers.search', 'Search client, offer #, title or address')}
              className="w-full rounded-xl border border-gray-200 bg-white py-2 pl-9 pr-3 text-sm placeholder:text-gray-400 focus:border-gray-400 focus:outline-none focus:ring-0"
            />
          </div>
          <select
            value={range}
            onChange={e => setRange(e.target.value as Range)}
            className="shrink-0 rounded-xl border border-gray-200 bg-white py-2 pl-3 pr-8 text-sm text-gray-700 focus:border-gray-400 focus:outline-none focus:ring-0"
            aria-label={t('app.inbox.offers.range', 'Sent')}
          >
            <option value="any">{t('app.inbox.offers.range.any', 'Any time')}</option>
            <option value="30">{t('app.inbox.offers.range.30', 'Last 30 days')}</option>
            <option value="90">{t('app.inbox.offers.range.90', 'Last 3 months')}</option>
            <option value="year">{t('app.inbox.offers.range.year', 'This year')}</option>
            <option value="lastYear">{t('app.inbox.offers.range.lastYear', 'Last year')}</option>
          </select>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-auto">
        {error && <p className="m-3 rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</p>}
        {!offers ? (
          <div className="space-y-px p-2">
            {[0, 1, 2, 3, 4].map(i => (
              <div key={i} className="h-[52px] animate-pulse rounded-xl bg-gray-50" />
            ))}
          </div>
        ) : rows.length === 0 ? (
          <p className="px-5 py-10 text-center text-sm text-gray-400">
            {offers.length === 0
              ? t('app.inbox.offers.empty', 'No offers yet')
              : t('app.inbox.offers.noMatch', 'No offers match')}
          </p>
        ) : (
          <table className="w-full table-fixed text-sm">
            <thead className="sticky top-0 z-[1] bg-white text-left text-[11px] font-semibold uppercase tracking-wider text-gray-400 shadow-[0_1px_0_#f3f4f6]">
              <tr>
                <th className="w-[5.5rem] px-4 py-2 sm:px-5">{t('app.inbox.offers.col.number', 'Offer')}</th>
                <th className="px-2 py-2">{t('app.inbox.offers.col.client', 'Client')}</th>
                <th className="hidden px-2 py-2 md:table-cell">{t('app.inbox.offers.col.title', 'Title')}</th>
                <th className="w-28 px-2 py-2 text-right">{t('app.inbox.offers.col.total', 'Total')}</th>
                <th className="w-28 px-3 py-2">{t('app.inbox.offers.col.status', 'Status')}</th>
                <th className="hidden w-28 px-2 py-2 lg:table-cell">{t('app.inbox.offers.col.sent', 'Sent')}</th>
                <th className="hidden w-28 px-2 py-2 xl:table-cell">{t('app.inbox.offers.col.answered', 'Answered')}</th>
                <th className="w-[5.5rem] px-4 py-2 sm:px-5" />
              </tr>
            </thead>
            <tbody>
              {rows.map(o => {
                const withdrawn = o.status === 'revoked'
                const answered = o.status === 'accepted' ? o.accepted_at : o.status === 'declined' ? o.declined_at : null
                const version = Number(o.version) || 1
                return (
                  <tr
                    key={o.id}
                    data-thread-row=""
                    onClick={() => setViewing(o)}
                    className={`cursor-pointer border-b border-gray-100 transition hover:bg-gray-50 ${withdrawn ? 'text-gray-400' : 'text-gray-700'}`}
                  >
                    <td className="px-4 py-2.5 sm:px-5">
                      <span className={`font-semibold tabular-nums ${withdrawn ? 'line-through' : 'text-gray-900'}`}>#{o.number}</span>
                      {version > 1 && <span className="ml-1 text-[10px] font-semibold text-amber-700">v{version}</span>}
                    </td>
                    <td className="px-2 py-2.5">
                      <p className={`truncate font-medium ${withdrawn ? '' : 'text-gray-900'}`}>{o.recipient_name || o.contact_name || '—'}</p>
                      {o.city && <p className="truncate text-xs text-gray-400">{o.city}</p>}
                    </td>
                    <td className="hidden truncate px-2 py-2.5 md:table-cell">{o.title || '—'}</td>
                    <td className={`px-2 py-2.5 text-right font-semibold tabular-nums ${withdrawn ? '' : 'text-gray-900'}`}>{money(Number(o.total) || 0)}</td>
                    <td className="px-3 py-2.5">
                      {isExpired(o) ? (
                        <span className="inline-flex items-center rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-700">
                          {t('app.inbox.offers.filter.expired', 'Expired')}
                        </span>
                      ) : (
                        <OfferStatusPill offer={o} />
                      )}
                    </td>
                    <td className="hidden max-w-[11rem] px-2 py-2 lg:table-cell">
                      {o.sent_at ? (
                        <>
                          <span className="block truncate tabular-nums">{date(o.last_sent_at || o.sent_at)}</span>
                          <span className="block truncate text-[11px] text-gray-400" title={sentViaLabel(t, o.sent_via, o.sent_to)}>
                            {sentViaLabel(t, o.sent_via, o.sent_to)}
                          </span>
                        </>
                      ) : o.status === 'draft' ? (
                        <span className="flex items-center gap-1.5">
                          <span className="text-gray-400">{t('app.inbox.offers.notSent', 'Not sent')}</span>
                          {!offerEmail(o) && (
                            <span className="rounded-md bg-amber-50 px-1.5 py-px text-[10px] font-semibold text-amber-700 ring-1 ring-amber-200">
                              {t('app.offers.noEmailChip', 'No email')}
                            </span>
                          )}
                        </span>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="hidden truncate px-2 py-2.5 tabular-nums xl:table-cell">{date(answered)}</td>
                    <td className="px-4 py-2.5 sm:px-5">
                      <div className="flex justify-end gap-0.5">
                        <button
                          type="button"
                          onClick={e => {
                            e.stopPropagation()
                            void downloadOfferPdf(o)
                          }}
                          className="flex h-8 w-8 items-center justify-center rounded-lg text-gray-400 hover:bg-gray-100 hover:text-gray-800"
                          title={t('app.inbox.offer.pdf', 'Download PDF')}
                          aria-label={t('app.inbox.offer.pdf', 'Download PDF')}
                        >
                          <ArrowDownTrayIcon className="h-4 w-4" />
                        </button>
                        {o.lead_id && (
                          <button
                            type="button"
                            onClick={e => {
                              e.stopPropagation()
                              openConversation(o)
                            }}
                            className="flex h-8 w-8 items-center justify-center rounded-lg text-gray-400 hover:bg-gray-100 hover:text-gray-800"
                            title={t('app.inbox.offers.openConversation', 'Open conversation')}
                            aria-label={t('app.inbox.offers.openConversation', 'Open conversation')}
                          >
                            <ChatBubbleLeftRightIcon className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>

      {offers && rows.length > 0 && (
        <div className="shrink-0 border-t border-gray-100 px-4 py-2 text-xs text-gray-500 sm:px-5">
          {fill(t('app.inbox.offers.summary', '{n} offers · {total}'), { n: rows.length, total: money(sum) })}
        </div>
      )}

      {viewing && (
        <OfferViewModal
          offer={viewing}
          subtitle={[viewing.recipient_name || viewing.contact_name, viewing.title].filter(Boolean).join(' · ')}
          onClose={() => setViewing(null)}
          extra={
            <>
              {(Number(viewing.version) || 1) > 1 && (
                <button
                  type="button"
                  onClick={() => setHistoryOf(viewing)}
                  className={`${btn} text-gray-600 hover:bg-gray-100`}
                  title={t('app.inbox.offer.history', 'Earlier versions')}
                >
                  <ClockIcon className="h-4 w-4" />
                </button>
              )}
              {!isLockedOffer(viewing) && (
                <button
                  type="button"
                  onClick={() => {
                    setEditing(viewing)
                    setViewing(null)
                  }}
                  className={`${btn} text-gray-600 hover:bg-gray-100`}
                  title={t('app.inbox.offer.edit', 'Edit')}
                >
                  <PencilSquareIcon className="h-4 w-4" />
                  <span className="hidden md:inline">{t('app.inbox.offer.edit', 'Edit')}</span>
                </button>
              )}
              <button
                type="button"
                disabled={busyId === viewing.id}
                onClick={() => duplicate(viewing)}
                className={`${btn} text-gray-600 hover:bg-gray-100`}
                title={t('app.inbox.offer.duplicate', 'Duplicate')}
              >
                <DocumentDuplicateIcon className="h-4 w-4" />
                <span className="hidden md:inline">{t('app.inbox.offer.duplicate', 'Duplicate')}</span>
              </button>
              {viewing.status === 'sent' && (
                <button
                  type="button"
                  onClick={() => { setSendOf(viewing); setViewing(null) }}
                  className={`${btn} text-gray-600 hover:bg-gray-100`}
                  title={t('app.inbox.offer.resendDots', 'Send again…')}
                  aria-label={t('app.inbox.offer.resendDots', 'Send again…')}
                >
                  <PaperAirplaneIcon className="h-4 w-4" />
                </button>
              )}
              {viewing.status === 'draft' && (
                <button type="button" onClick={() => { setSendOf(viewing); setViewing(null) }} className={`${btn} bg-accent-500 text-white hover:bg-accent-600`}>
                  <PaperAirplaneIcon className="h-4 w-4" />
                  {t('app.offers.sendDots', 'Send…')}
                </button>
              )}
              {viewing.lead_id && (
                <button
                  type="button"
                  onClick={() => openConversation(viewing)}
                  className={`${btn} ${viewing.status === 'draft' ? 'border border-gray-200 bg-white text-gray-800 hover:bg-gray-50' : 'bg-accent-500 text-white hover:bg-accent-600'}`}
                  title={t('app.inbox.offers.openConversation', 'Open conversation')}
                >
                  <ChatBubbleLeftRightIcon className="h-4 w-4" />
                  <span className={viewing.status === 'draft' ? 'hidden' : 'hidden sm:inline'}>{t('app.inbox.offers.openConversation', 'Open conversation')}</span>
                </button>
              )}
            </>
          }
        />
      )}

      {historyOf && <OfferHistoryModal offer={historyOf} onClose={() => setHistoryOf(null)} />}

      {sendOf && (
        <SendOfferDialog
          offer={sendOf}
          name={sendOf.recipient_name || sendOf.contact_name || ''}
          onClose={() => setSendOf(null)}
          onSent={offer => {
            setSendOf(null)
            onSaved(offer)
            load()
            onChanged()
          }}
        />
      )}

      {editing && (
        <CreateOfferModal
          isOpen
          closeOnSave
          lockClient
          existing={editing}
          onClose={() => {
            setEditing(null)
            load()
            onChanged()
          }}
          onCreated={onSaved}
        />
      )}

      <ConfirmModal
        isOpen={!!replace}
        title={replace ? fill(t('app.inbox.confirmReplace', 'Withdraw offer #{n}?'), { n: replace.old.number }) : ''}
        description={replace ? fill(t('app.inbox.confirmReplaceBody', 'Offer #{new} replaces it. The client can no longer use the old one.'), { new: replace.next.number }) : ''}
        confirmLabel={t('app.inbox.offer.withdraw', 'Withdraw offer')}
        enableNotification={false}
        isSubmitting={withdrawing}
        onClose={() => setReplace(null)}
        onConfirm={async () => {
          if (!replace) return
          setWithdrawing(true)
          try {
            await api(`/offers/${replace.old.id}`, { method: 'DELETE' })
            setReplace(null)
            load()
            onChanged()
          } catch (e: any) {
            setError(e?.message || 'Could not withdraw')
          } finally {
            setWithdrawing(false)
          }
        }}
      />
    </div>
  )
}
