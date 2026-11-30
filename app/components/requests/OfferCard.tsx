'use client'

import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowDownTrayIcon,
  ArrowTopRightOnSquareIcon,
  CalendarDaysIcon,
  CheckCircleIcon,
  ClockIcon,
  DocumentDuplicateIcon,
  DocumentTextIcon,
  EllipsisHorizontalIcon,
  EyeIcon,
  PaperAirplaneIcon,
  PencilSquareIcon,
  XCircleIcon,
  XMarkIcon,
} from '@heroicons/react/24/outline'
import { CheckIcon } from '@heroicons/react/24/solid'
import { useAppI18n } from '../I18nProvider'
import OfferDocument from '../offers/OfferDocument'
import {
  formatDay,
  parseOfferList,
  todayYmd,
  type OfferDate,
  type OfferDocumentData,
  type OfferChannel,
  type OfferItem,
  type OfferRecord,
} from '../../lib/offers'
import { ago, fill } from '../../lib/pipeline'
import { api, downloadOfferPdf, offerEmail } from '../../lib/requests'
import { sentViaLabel, sentViaPhrase } from '../offers/SendOfferDialog'

export type OfferActions = {
  view: (o: OfferRecord) => void
  edit: (o: OfferRecord) => void
  send: (o: OfferRecord) => void
  extend: (o: OfferRecord) => void
  withdraw: (o: OfferRecord) => void
  confirm: (o: OfferRecord) => void
  schedule: (o: OfferRecord) => void
  markAccepted: (o: OfferRecord) => void
  duplicate: (o: OfferRecord) => void
  history: (o: OfferRecord) => void
  archive: () => void
}

export function isLockedOffer(o: Pick<OfferRecord, 'status'>) {
  return o.status === 'accepted' || o.status === 'declined' || o.status === 'revoked'
}

export type OfferRevision = {
  version: number
  emailed_to: string | null
  emailed_at: string | null
  channel: OfferChannel | null
  sent_at: string | null
  created_at: string
  document: OfferDocumentData
}

export { downloadOfferPdf }

function day(ymd: string | null | undefined, locale: string, long = false) {
  if (!ymd) return ''
  return formatDay(String(ymd).slice(0, 10), locale, long ? { weekday: 'long', day: 'numeric', month: 'long' } : undefined)
}

function isExpired(o: OfferRecord) {
  return o.status === 'sent' && !!o.valid_until && String(o.valid_until).slice(0, 10) < todayYmd()
}

function jobAlive(o: OfferRecord) {
  return !!o.created_job_id && !!o.job_status && o.job_status !== 'deleted' && o.job_status !== 'cancelled'
}

/** The offer as it stands now. Lives in the timeline at its latest client answer (or when it was sent). */
export function OfferCard({
  offer,
  money,
  clientName,
  busy,
  actions,
}: {
  offer: OfferRecord
  money: (n: number) => string
  clientName: string
  busy: boolean
  actions: OfferActions
}) {
  const { t, locale } = useAppI18n()
  const [menu, setMenu] = useState(false)
  const items = parseOfferList<OfferItem>(offer.items)
  const days = parseOfferList<OfferDate>(offer.proposed_dates)
  const accepted = offer.status === 'accepted'
  const declined = offer.status === 'declined'
  const draft = offer.status === 'draft'
  const expired = isExpired(offer)
  const pdf = offer.delivery === 'pdf'
  const firstName = clientName.split(/\s+/)[0] || clientName
  const version = Number(offer.version) || 1
  const sentAt = offer.last_sent_at || offer.sent_at || offer.created_at
  const locked = isLockedOffer(offer)

  const frame = accepted
    ? 'border-emerald-300 ring-4 ring-emerald-50'
    : declined
      ? 'border-rose-300 ring-4 ring-rose-50'
      : draft
        ? 'border-dashed border-gray-300'
        : 'border-gray-200'

  return (
    <div className={`w-full overflow-hidden rounded-2xl border bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] ${frame}`}>
      {/* State band — the first thing you read */}
      {accepted && (
        <div className="flex items-center gap-2 bg-emerald-50 px-4 py-2.5 text-sm font-semibold text-emerald-800">
          <CheckCircleIcon className="h-5 w-5 flex-shrink-0" />
          <span className="min-w-0 flex-1 truncate">
            {offer.confirmed_at
              ? fill(t('app.inbox.offer.booked', 'Booked · {date}'), { date: day(offer.job_date || offer.accepted_date, locale, true) || '—' })
              : offer.accepted_date
                ? fill(t('app.inbox.offer.acceptedFor', '{name} accepted · wants {date}'), { name: firstName, date: day(offer.accepted_date, locale, true) })
                : fill(t('app.inbox.offer.acceptedNoDay', '{name} accepted · no day picked'), { name: firstName })}
          </span>
        </div>
      )}
      {declined && (
        <div className="flex items-center gap-2 bg-rose-50 px-4 py-2.5 text-sm font-semibold text-rose-800">
          <XCircleIcon className="h-5 w-5 flex-shrink-0" />
          <span className="min-w-0 flex-1 truncate">{fill(t('app.inbox.offer.declinedBy', '{name} declined the offer'), { name: firstName })}</span>
        </div>
      )}

      <button type="button" onClick={() => actions.view(offer)} className="block w-full px-4 pb-3 pt-3.5 text-left transition hover:bg-gray-50/60">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-gray-400">
              <DocumentTextIcon className="h-3.5 w-3.5" />
              {t('app.inbox.offer.label', 'Offer')} #{offer.number}
              {pdf && <span className="rounded bg-gray-100 px-1 py-px text-[10px] text-gray-500">PDF</span>}
              {version > 1 && (
                <span className="rounded bg-amber-50 px-1 py-px text-[10px] text-amber-700 ring-1 ring-amber-200">
                  {fill(t('app.inbox.offer.version', 'v{n}'), { n: version })}
                </span>
              )}
            </p>
            {offer.title && <p className="mt-1 truncate text-[15px] font-semibold text-gray-900">{offer.title}</p>}
          </div>
          <p className="flex-shrink-0 text-lg font-bold tabular-nums text-gray-900">{money(Number(offer.total) || 0)}</p>
        </div>
        {items.length > 0 && (
          <ul className="mt-2 space-y-0.5 text-sm text-gray-600">
            {items.slice(0, 3).map((it, i) => (
              <li key={i} className="flex justify-between gap-3">
                <span className="truncate">{Number(it.quantity) !== 1 ? `${it.quantity} × ` : ''}{it.title}</span>
              </li>
            ))}
            {items.length > 3 && (
              <li className="text-xs text-gray-400">{fill(t('app.inbox.offer.more', '+{n} more'), { n: items.length - 3 })}</li>
            )}
          </ul>
        )}
        {days.length > 0 && (
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {days.map(d => {
              const chosen = accepted && offer.accepted_date && String(offer.accepted_date).slice(0, 10) === d.date
              return (
                <span
                  key={d.date}
                  className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold ${
                    chosen ? 'bg-emerald-600 text-white' : accepted || declined ? 'bg-gray-50 text-gray-400' : 'bg-gray-100 text-gray-700'
                  }`}
                >
                  {chosen && <CheckIcon className="h-3 w-3" />}
                  {day(d.date, locale)}
                </span>
              )
            })}
          </div>
        )}
      </button>

      {declined && offer.decline_reason && (
        <p className="mx-4 mb-3 rounded-xl bg-rose-50/60 px-3 py-2 text-sm italic text-rose-900">“{offer.decline_reason}”</p>
      )}

      {/* Status + actions */}
      <div className="flex flex-wrap items-center gap-2 border-t border-gray-100 px-4 py-2.5">
        {draft ? (
          <span className="flex min-w-0 flex-1 items-center gap-1.5 text-xs text-gray-500">
            <span className="truncate">{t('app.inbox.offer.draft', 'Draft · not sent yet')}</span>
            {!offerEmail(offer) && (
              <span className="flex-shrink-0 rounded-md bg-amber-50 px-1.5 py-px font-semibold text-amber-700 ring-1 ring-amber-200">
                {t('app.offers.noEmailChip', 'No email')}
              </span>
            )}
          </span>
        ) : (
          <span className="min-w-0 flex-1 truncate text-xs text-gray-500" title={sentViaLabel(t, offer.sent_via, offer.sent_to)}>
            {expired
              ? fill(t('app.inbox.offer.expired', 'Expired {date}'), { date: day(offer.valid_until, locale) })
              : [
                  sentViaLabel(t, offer.sent_via, offer.sent_to),
                  ago(sentAt, locale),
                  accepted || declined
                    ? null
                    : offer.viewed_at
                      ? fill(t('app.inbox.offer.openedAgo', 'opened {ago}'), { ago: ago(offer.viewed_at, locale) })
                      : t('app.inbox.offer.notOpenedYet', 'not opened yet'),
                ].filter(Boolean).join(' · ')}
          </span>
        )}

        {accepted && !offer.confirmed_at && (
          jobAlive(offer) ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => actions.confirm(offer)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-700 disabled:opacity-50"
            >
              <CheckIcon className="h-4 w-4" />
              {t('app.inbox.offer.confirm', 'Confirm booking')}
            </button>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => actions.schedule(offer)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-700 disabled:opacity-50"
            >
              <CalendarDaysIcon className="h-4 w-4" />
              {t('app.inbox.offer.schedule', 'Schedule job')}
            </button>
          )
        )}
        {declined && (
          <>
            <button type="button" onClick={actions.archive} className="rounded-xl px-3 py-2 text-sm font-medium text-gray-600 hover:bg-gray-100">
              {t('app.inbox.action.archive', 'Archive')}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => actions.duplicate(offer)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3.5 py-2 text-sm font-semibold text-gray-800 hover:bg-gray-50 disabled:opacity-50"
            >
              <DocumentDuplicateIcon className="h-4 w-4" />
              {t('app.inbox.offer.duplicate', 'Duplicate')}
            </button>
          </>
        )}
        {offer.status === 'sent' && (
          <button type="button" onClick={() => actions.edit(offer)} className="rounded-xl px-3 py-2 text-sm font-medium text-gray-600 hover:bg-gray-100">
            {t('app.inbox.offer.edit', 'Edit')}
          </button>
        )}
        {draft && (
          <>
            <button type="button" onClick={() => actions.edit(offer)} className="rounded-xl px-3 py-2 text-sm font-medium text-gray-600 hover:bg-gray-100">
              {t('app.inbox.offer.edit', 'Edit')}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => actions.send(offer)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-accent-500 px-3.5 py-2 text-sm font-semibold text-white hover:bg-accent-600 disabled:opacity-50"
            >
              <PaperAirplaneIcon className="h-4 w-4" />
              {t('app.offers.sendDots', 'Send…')}
            </button>
          </>
        )}
        {offer.status === 'sent' && expired && (
          <button type="button" disabled={busy} onClick={() => actions.extend(offer)} className="rounded-xl border border-gray-200 px-3 py-2 text-sm font-semibold text-gray-800 hover:bg-gray-50">
            {t('app.inbox.offer.extend', 'Extend 14 days')}
          </button>
        )}
        {offer.status === 'sent' && pdf && (
          <button
            type="button"
            disabled={busy}
            onClick={() => actions.markAccepted(offer)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800 hover:bg-emerald-100"
          >
            <CheckIcon className="h-4 w-4" />
            {t('app.inbox.offer.markAccepted', 'Mark accepted')}
          </button>
        )}

        <div className="relative">
          <button
            type="button"
            onClick={() => setMenu(v => !v)}
            className="flex h-9 w-9 items-center justify-center rounded-xl text-gray-500 hover:bg-gray-100 hover:text-gray-800"
            aria-label={t('app.inbox.more', 'More')}
          >
            <EllipsisHorizontalIcon className="h-5 w-5" />
          </button>
          {menu && (
            <>
              <div className="fixed inset-0 z-10" onClick={() => setMenu(false)} />
              <div className="absolute bottom-full right-0 z-20 mb-1 w-52 overflow-hidden rounded-xl border border-gray-200 bg-white py-1 shadow-xl">
                <MenuItem icon={EyeIcon} label={t('app.inbox.offer.view', 'View offer')} onClick={() => { setMenu(false); actions.view(offer) }} />
                <MenuItem
                  icon={ArrowDownTrayIcon}
                  label={t('app.inbox.offer.pdf', 'Download PDF')}
                  onClick={() => { setMenu(false); void downloadOfferPdf(offer) }}
                />
                {!locked && (
                  <MenuItem icon={PencilSquareIcon} label={t('app.inbox.offer.edit', 'Edit')} onClick={() => { setMenu(false); actions.edit(offer) }} />
                )}
                {offer.status === 'sent' && (
                  <MenuItem icon={PaperAirplaneIcon} label={t('app.inbox.offer.resendDots', 'Send again…')} onClick={() => { setMenu(false); actions.send(offer) }} />
                )}
                <MenuItem icon={DocumentDuplicateIcon} label={t('app.inbox.offer.duplicate', 'Duplicate')} onClick={() => { setMenu(false); actions.duplicate(offer) }} />
                {version > 1 && (
                  <MenuItem icon={ClockIcon} label={t('app.inbox.offer.history', 'Earlier versions')} onClick={() => { setMenu(false); actions.history(offer) }} />
                )}
                {offer.status === 'sent' && !pdf && (
                  <MenuItem icon={CheckIcon} label={t('app.inbox.offer.markAccepted', 'Mark accepted')} onClick={() => { setMenu(false); actions.markAccepted(offer) }} />
                )}
                {offer.status !== 'revoked' && (
                  <MenuItem icon={XMarkIcon} danger label={t('app.inbox.offer.withdraw', 'Withdraw offer')} onClick={() => { setMenu(false); actions.withdraw(offer) }} />
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

function MenuItem({ icon: Icon, label, onClick, danger }: { icon: React.ComponentType<{ className?: string }>; label: string; onClick: () => void; danger?: boolean }) {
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

/** Full offer as the client sees it, with PDF download. A saved version can be shown instead of the live one. */
export function OfferViewModal({
  offer,
  onClose,
  snapshot,
  subtitle,
  extra,
}: {
  offer: Pick<OfferRecord, 'id' | 'number' | 'token'>
  onClose: () => void
  snapshot?: OfferDocumentData
  subtitle?: string
  extra?: React.ReactNode
}) {
  const { t } = useAppI18n()
  const [doc, setDoc] = useState<OfferDocumentData | null>(snapshot || null)
  const [error, setError] = useState<string | null>(null)
  const [downloading, setDownloading] = useState(false)

  useEffect(() => {
    if (snapshot) return
    let alive = true
    api<{ document: OfferDocumentData }>(`/offers/${offer.id}`)
      .then(d => { if (alive) setDoc(d.document) })
      .catch(e => { if (alive) setError(e?.message || 'Could not load') })
    return () => { alive = false }
  }, [offer.id, snapshot])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  if (typeof document === 'undefined') return null
  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/50 backdrop-blur-sm sm:items-center sm:p-6" onClick={onClose}>
      <div className="flex max-h-[94dvh] w-full max-w-3xl flex-col overflow-hidden rounded-t-3xl bg-gray-50 shadow-2xl sm:rounded-3xl" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between gap-3 border-b border-gray-200 bg-white px-5 py-3">
          <div className="min-w-[6rem]">
            <p className="truncate text-sm font-semibold text-gray-900">{t('app.inbox.offer.label', 'Offer')} #{offer.number}</p>
            {subtitle && <p className="truncate text-xs text-gray-500">{subtitle}</p>}
          </div>
          <div className="flex flex-shrink-0 items-center gap-1.5">
            {extra}
            {!snapshot && (
              <button
                type="button"
                disabled={downloading}
                onClick={async () => {
                  setDownloading(true)
                  try { await downloadOfferPdf(offer) } finally { setDownloading(false) }
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3 py-1.5 text-sm font-semibold text-gray-800 hover:bg-gray-50 disabled:opacity-50"
              >
                <ArrowDownTrayIcon className="h-4 w-4" />
                PDF
              </button>
            )}
            {!snapshot && (
              <a
                href={`/o/${offer.token}?preview=1`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-sm font-medium text-gray-600 hover:bg-gray-100"
                title={t('app.inbox.offer.clientView', 'Open the client page')}
              >
                <ArrowTopRightOnSquareIcon className="h-4 w-4" />
              </a>
            )}
            <button type="button" onClick={onClose} className="flex h-9 w-9 items-center justify-center rounded-xl text-gray-500 hover:bg-gray-100" aria-label="Close">
              <XMarkIcon className="h-5 w-5" />
            </button>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
          {error ? (
            <p className="py-16 text-center text-sm text-rose-600">{error}</p>
          ) : doc ? (
            <OfferDocument data={doc} />
          ) : (
            <div className="h-[480px] animate-pulse rounded-2xl bg-white" />
          )}
        </div>
      </div>
    </div>,
    document.body,
  )
}

/** Every version the client could see, newest first. */
export function OfferHistoryModal({ offer, onClose }: { offer: Pick<OfferRecord, 'id' | 'number' | 'token'>; onClose: () => void }) {
  const { t, locale } = useAppI18n()
  const [revisions, setRevisions] = useState<OfferRevision[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [viewing, setViewing] = useState<OfferRevision | null>(null)

  useEffect(() => {
    let alive = true
    api<{ revisions: OfferRevision[] }>(`/offers/${offer.id}/revisions`)
      .then(d => { if (alive) setRevisions(d.revisions) })
      .catch(e => { if (alive) setError(e?.message || 'Could not load') })
    return () => { alive = false }
  }, [offer.id])

  useEffect(() => {
    if (viewing) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose, viewing])

  const stamp = (iso: string) =>
    new Date(iso).toLocaleString(locale === 'da' ? 'da-DK' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })

  if (typeof document === 'undefined') return null
  return createPortal(
    <>
      <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/50 backdrop-blur-sm sm:items-center sm:p-6" onClick={onClose}>
        <div className="w-full max-w-md overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl" onClick={e => e.stopPropagation()}>
          <div className="flex items-center justify-between gap-3 border-b border-gray-100 px-5 py-3.5">
            <p className="text-sm font-semibold text-gray-900">
              {fill(t('app.inbox.history.title', 'Versions of offer #{n}'), { n: offer.number })}
            </p>
            <button type="button" onClick={onClose} className="flex h-9 w-9 items-center justify-center rounded-xl text-gray-500 hover:bg-gray-100" aria-label="Close">
              <XMarkIcon className="h-5 w-5" />
            </button>
          </div>
          <div className="max-h-[60vh] overflow-y-auto p-2">
            {error ? (
              <p className="py-10 text-center text-sm text-rose-600">{error}</p>
            ) : !revisions ? (
              <div className="space-y-2 p-2">
                {[0, 1].map(i => <div key={i} className="h-14 animate-pulse rounded-xl bg-gray-50" />)}
              </div>
            ) : revisions.length === 0 ? (
              <p className="py-10 text-center text-sm text-gray-500">{t('app.inbox.history.none', 'No earlier versions')}</p>
            ) : (
              revisions.map((r, i) => (
                <button
                  key={r.version}
                  type="button"
                  onClick={() => setViewing(r)}
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left hover:bg-gray-50"
                >
                  <span className={`flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full text-xs font-bold ${i === 0 ? 'bg-primary-500 text-white' : 'bg-gray-100 text-gray-600'}`}>
                    v{r.version}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-gray-900">
                      {i === 0 ? t('app.inbox.history.current', 'Current version') : fill(t('app.inbox.history.version', 'Version {n}'), { n: r.version })}
                    </span>
                    <span className="block truncate text-xs text-gray-500">
                      {stamp(r.created_at)} ·{' '}
                      {r.emailed_to
                        ? fill(t('app.inbox.history.emailed', 'emailed to {email}'), { email: r.emailed_to })
                        : r.channel
                          ? sentViaPhrase(t, r.channel)
                          : t('app.inbox.history.linkOnly', 'on the link, not emailed')}
                    </span>
                  </span>
                  <EyeIcon className="h-4 w-4 flex-shrink-0 text-gray-400" />
                </button>
              ))
            )}
          </div>
        </div>
      </div>
      {viewing && (
        <OfferViewModal
          offer={offer}
          snapshot={viewing.document}
          subtitle={`${fill(t('app.inbox.history.version', 'Version {n}'), { n: viewing.version })} · ${stamp(viewing.created_at)}`}
          onClose={() => setViewing(null)}
        />
      )}
    </>,
    document.body,
  )
}

/** Client said yes by email or phone: record the day and book it. */
export function MarkAcceptedModal({
  offer,
  onClose,
  onDone,
}: {
  offer: OfferRecord
  onClose: () => void
  onDone: (msg: string) => void
}) {
  const { t, locale } = useAppI18n()
  const days = parseOfferList<OfferDate>(offer.proposed_dates)
  const [date, setDate] = useState<string>(days[0]?.date || '')
  const [custom, setCustom] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async () => {
    setBusy(true)
    setError(null)
    try {
      const res = await api<{ offer: OfferRecord }>(`/offers/${offer.id}/mark-accepted`, {
        method: 'POST',
        body: JSON.stringify({ date: date || null }),
      })
      if (date && res.offer.created_job_id) {
        await api(`/offers/${offer.id}/confirm`, { method: 'POST', body: '{}' })
        onDone(t('app.inbox.flash.booked', 'Booked — confirmation sent to the client'))
      } else {
        onDone(t('app.inbox.flash.accepted', 'Marked as accepted'))
      }
    } catch (e: any) {
      setError(e?.message || 'Something went wrong')
    } finally {
      setBusy(false)
    }
  }

  if (typeof document === 'undefined') return null
  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/50 backdrop-blur-sm sm:items-center sm:p-6" onClick={onClose}>
      <div className="w-full max-w-md rounded-t-3xl bg-white p-5 shadow-2xl sm:rounded-3xl sm:p-6" onClick={e => e.stopPropagation()}>
        <h3 className="text-lg font-bold text-gray-900">{t('app.inbox.accept.title', 'Which day did they pick?')}</h3>
        <p className="mt-1 text-sm text-gray-500">{t('app.inbox.accept.body', 'We book it and send the client a confirmation.')}</p>
        <div className="mt-4 space-y-2">
          {days.map(d => (
            <button
              key={d.date}
              type="button"
              onClick={() => { setDate(d.date); setCustom(false) }}
              className={`flex w-full items-center justify-between rounded-xl border px-3.5 py-3 text-left text-sm font-semibold transition ${
                date === d.date && !custom ? 'border-emerald-500 bg-emerald-50 text-emerald-900' : 'border-gray-200 text-gray-800 hover:border-gray-300'
              }`}
            >
              {formatDay(d.date, locale, { weekday: 'long', day: 'numeric', month: 'long' })}
              {date === d.date && !custom && <CheckIcon className="h-4 w-4 text-emerald-600" />}
            </button>
          ))}
          <button
            type="button"
            onClick={() => { setCustom(true); setDate(days.length ? '' : todayYmd()) }}
            className={`w-full rounded-xl border px-3.5 py-3 text-left text-sm font-semibold transition ${custom ? 'border-gray-900' : 'border-gray-200 text-gray-600 hover:border-gray-300'}`}
          >
            {t('app.inbox.accept.other', 'Another day')}
          </button>
          {custom && (
            <input
              type="date"
              value={date}
              min={todayYmd()}
              onChange={e => setDate(e.target.value)}
              className="w-full rounded-xl border border-gray-200 px-3.5 py-2.5 text-sm focus:border-gray-400 focus:outline-none focus:ring-0"
            />
          )}
          <button
            type="button"
            onClick={() => { setDate(''); setCustom(false) }}
            className={`w-full rounded-xl px-3.5 py-2 text-left text-xs font-medium ${!date && !custom ? 'text-gray-900 underline' : 'text-gray-500 hover:text-gray-800'}`}
          >
            {t('app.inbox.accept.noDay', 'No day yet — I’ll schedule it myself')}
          </button>
        </div>
        {error && <p className="mt-3 text-sm text-rose-600">{error}</p>}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-xl px-4 py-2.5 text-sm font-medium text-gray-600 hover:bg-gray-100">
            {t('app.inbox.cancel', 'Cancel')}
          </button>
          <button
            type="button"
            disabled={busy || (custom && !date)}
            onClick={submit}
            className="rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            {busy ? '…' : date ? t('app.inbox.accept.book', 'Accept and book') : t('app.inbox.accept.accept', 'Mark accepted')}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
