'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowDownTrayIcon,
  ChatBubbleLeftEllipsisIcon,
  ClipboardDocumentIcon,
  EnvelopeIcon,
  ExclamationTriangleIcon,
  HandRaisedIcon,
  PaperAirplaneIcon,
  ShareIcon,
  XMarkIcon,
} from '@heroicons/react/24/outline'
import { CheckIcon } from '@heroicons/react/24/solid'
import { useAppI18n } from '../I18nProvider'
import { offerPublicHref, type ManualChannel, type OfferChannel, type OfferRecord } from '../../lib/offers'
import { fill } from '../../lib/pipeline'
import { api, downloadOfferPdf, offerEmail } from '../../lib/requests'

type T = ReturnType<typeof useAppI18n>['t']

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** One line saying how the offer reached the client. */
export function sentViaLabel(t: T, via: OfferChannel | null | undefined, to?: string | null): string {
  switch (via) {
    case 'email':
      return to ? fill(t('app.offers.via.emailTo', 'Emailed to {to}'), { to }) : t('app.offers.via.email', 'Emailed')
    case 'sms':
      return t('app.offers.via.sms', 'Sent by text')
    case 'own_email':
      return t('app.offers.via.ownEmail', 'Sent from your own email')
    case 'in_person':
      return t('app.offers.via.inPerson', 'Given in person')
    case 'other':
      return t('app.offers.via.other', 'Sent another way')
    case 'link':
      return t('app.offers.via.link', 'Link shared')
    default:
      return t('app.offers.via.sent', 'Sent')
  }
}

/** The same, to follow a "·" mid-sentence. */
export function sentViaPhrase(t: T, via: OfferChannel | null | undefined, to?: string | null): string {
  const s = sentViaLabel(t, via, to)
  return s.charAt(0).toLowerCase() + s.slice(1)
}

export type SentInfo = { via: OfferChannel; to: string | null }

/**
 * Where an offer goes out. Email sends it from the app; "Send it yourself" hands over the
 * link or PDF and logs how it went, so the offer only counts as sent once it really is.
 */
export default function SendOfferDialog({
  offer,
  name,
  update = false,
  fallbackEmail,
  onClose,
  onSent,
}: {
  offer: OfferRecord
  name: string
  update?: boolean
  fallbackEmail?: string | null
  onClose: () => void
  onSent: (offer: OfferRecord, info: SentInfo) => void
}) {
  const { t } = useAppI18n()
  const firstName = name.split(/\s+/)[0] || name
  const known = offerEmail(offer) || (fallbackEmail || '').trim()
  const clientEmail = (offer.client_email || '').trim()
  const phone = (offer.contact_phone || offer.client_phone || '').trim()
  const link = offerPublicHref(offer)

  const [mode, setMode] = useState<'email' | 'manual'>('email')
  const [to, setTo] = useState(known)
  const [saveToClient, setSaveToClient] = useState(!clientEmail)
  const [channel, setChannel] = useState<ManualChannel>(phone ? 'sms' : 'own_email')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [used, setUsed] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  const email = to.trim()
  const valid = EMAIL_RE.test(email)
  const canSave = !!offer.client_id && valid && email.toLowerCase() !== clientEmail.toLowerCase()
  const canShare = typeof navigator !== 'undefined' && typeof (navigator as any).share === 'function'

  useEffect(() => {
    if (mode === 'email' && !known) requestAnimationFrame(() => inputRef.current?.focus())
  }, [mode, known])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      onClose()
    }
    // Capture so the builder underneath doesn't close on the same key.
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [onClose])

  const sendEmail = async () => {
    if (!valid || busy) return
    setBusy(true)
    setError(null)
    try {
      const d = await api<{ offer: OfferRecord; emailed: string }>(`/offers/${offer.id}/send`, {
        method: 'POST',
        body: JSON.stringify({ to: email, save_to_client: canSave && saveToClient }),
      })
      onSent(d.offer, { via: 'email', to: d.emailed || email })
    } catch (e: any) {
      setError(e?.message || t('app.offers.send.failed', 'The email could not be sent'))
    } finally {
      setBusy(false)
    }
  }

  const markSent = async () => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      const d = await api<{ offer: OfferRecord }>(`/offers/${offer.id}/mark-sent`, {
        method: 'POST',
        body: JSON.stringify({ channel, to: channel === 'sms' ? phone || null : null }),
      })
      onSent(d.offer, { via: channel, to: null })
    } catch (e: any) {
      setError(e?.message || t('app.inbox.error', 'Something went wrong'))
    } finally {
      setBusy(false)
    }
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link)
      setCopied(true)
      setUsed(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch { /* blocked */ }
  }

  const channels = useMemo<Array<[ManualChannel, string, React.ComponentType<{ className?: string }>]>>(
    () => [
      ['sms', t('app.offers.send.chSms', 'Text message'), ChatBubbleLeftEllipsisIcon],
      ['own_email', t('app.offers.send.chOwnEmail', 'My own email'), EnvelopeIcon],
      ['in_person', t('app.offers.send.chInPerson', 'In person or by phone'), HandRaisedIcon],
      ['other', t('app.offers.send.chOther', 'Another way'), ShareIcon],
    ],
    [t],
  )

  const tile = 'flex flex-1 flex-col items-center justify-center gap-1 rounded-xl border border-gray-200 bg-white py-2.5 text-xs font-semibold text-gray-700 transition hover:border-gray-300 hover:bg-gray-50'
  const smsHref = phone ? `sms:${phone.replace(/\s+/g, '')}?&body=${encodeURIComponent(link)}` : null

  if (typeof document === 'undefined') return null
  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/40 backdrop-blur-[2px] sm:items-center sm:p-6" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        className="flex max-h-[92dvh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 px-5 pb-3 pt-5">
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-gray-900">
              {update
                ? fill(t('app.offers.send.titleUpdate', 'Send the update of offer #{n}'), { n: offer.number })
                : fill(t('app.offers.send.title', 'Send offer #{n}'), { n: offer.number })}
            </h2>
            <p className="mt-0.5 truncate text-sm text-gray-500">{fill(t('app.offers.forName', 'For {name}'), { name })}</p>
          </div>
          <button type="button" onClick={onClose} className="-mr-1 flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl text-gray-400 hover:bg-gray-100 hover:text-gray-700" aria-label={t('app.offers.close', 'Close')}>
            <XMarkIcon className="h-5 w-5" />
          </button>
        </div>

        <div className="px-5">
          <div className="flex rounded-xl bg-gray-100 p-1 text-sm font-semibold" role="tablist">
            {([
              ['email', t('app.offers.send.tabEmail', 'Email')],
              ['manual', t('app.offers.send.tabManual', 'Send it yourself')],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={mode === key}
                onClick={() => { setMode(key); setError(null) }}
                className={`flex-1 rounded-lg px-3 py-1.5 transition ${mode === key ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-800'}`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-2 pt-4">
          {mode === 'email' ? (
            <>
              {!known && (
                <div className="mb-3 flex gap-2.5 rounded-xl bg-amber-50 px-3 py-2.5 text-sm text-amber-900 ring-1 ring-amber-200">
                  <ExclamationTriangleIcon className="mt-0.5 h-4 w-4 flex-shrink-0 text-amber-600" />
                  <span>
                    {fill(t('app.offers.send.noEmail', '{name} has no email yet. Add one to send it, or send it yourself.'), { name: firstName })}
                  </span>
                </div>
              )}
              <label className="block text-xs font-semibold uppercase tracking-wide text-gray-400" htmlFor="send-offer-to">
                {t('app.offers.send.to', 'To')}
              </label>
              <input
                id="send-offer-to"
                ref={inputRef}
                type="email"
                inputMode="email"
                autoComplete="off"
                value={to}
                onChange={e => { setTo(e.target.value); setError(null) }}
                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void sendEmail() } }}
                placeholder={t('app.offers.send.toPlaceholder', 'name@example.com')}
                className={`mt-1.5 w-full rounded-xl border px-3.5 py-2.5 text-[15px] text-gray-900 placeholder:text-gray-400 focus:outline-none focus:ring-0 ${
                  email && !valid ? 'border-rose-300 focus:border-rose-400' : 'border-gray-200 focus:border-gray-400'
                }`}
              />
              {email && !valid && (
                <p className="mt-1.5 text-xs font-medium text-rose-600">{t('app.offers.send.badEmail', 'That email address does not look right')}</p>
              )}
              {canSave && (
                <label className="mt-3 flex cursor-pointer items-start gap-2.5 text-sm text-gray-700">
                  <input
                    type="checkbox"
                    checked={saveToClient}
                    onChange={e => setSaveToClient(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-gray-300 text-accent-600 focus:ring-accent-500"
                  />
                  <span>
                    {clientEmail
                      ? fill(t('app.offers.send.replaceOnClient', 'Use this instead of {old} on {name}’s client card'), { old: clientEmail, name: firstName })
                      : fill(t('app.offers.send.saveOnClient', 'Save it on {name}’s client card'), { name: firstName })}
                  </span>
                </label>
              )}
              <p className="mt-3 text-xs leading-relaxed text-gray-500">
                {offer.delivery === 'pdf'
                  ? t('app.offers.send.whatPdf', 'They get an email with the offer attached as a PDF and can reply to accept.')
                  : t('app.offers.send.whatOnline', 'They get an email with a button to see the offer, pick a day and accept.')}
              </p>
            </>
          ) : (
            <>
              <p className="text-sm leading-relaxed text-gray-600">
                {t('app.offers.send.manualIntro', 'Share the link or PDF your own way. Then mark it as sent, so it shows as out and we can tell you when it is opened.')}
              </p>
              <div className="mt-3 flex items-center gap-2 rounded-xl border border-gray-200 bg-gray-50 p-1.5 pl-3.5">
                <span className="min-w-0 flex-1 truncate text-sm text-gray-600">{link.replace(/^https?:\/\//, '')}</span>
                <button
                  type="button"
                  onClick={copy}
                  className={`inline-flex flex-shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold transition ${copied ? 'bg-accent-500 text-white' : 'border border-gray-200 bg-white text-gray-800 hover:bg-gray-50'}`}
                >
                  {copied ? <CheckIcon className="h-4 w-4" /> : <ClipboardDocumentIcon className="h-4 w-4" />}
                  {copied ? t('app.offers.copied', 'Copied') : t('app.offers.copy', 'Copy')}
                </button>
              </div>
              <div className="mt-2 flex gap-2">
                {smsHref && (
                  <a href={smsHref} onClick={() => { setChannel('sms'); setUsed(true) }} className={tile}>
                    <ChatBubbleLeftEllipsisIcon className="h-5 w-5 text-accent-600" />
                    {t('app.offers.text', 'Text')}
                  </a>
                )}
                <button type="button" onClick={() => { setUsed(true); void downloadOfferPdf(offer).catch(() => setError(t('app.inbox.error', 'Something went wrong'))) }} className={tile}>
                  <ArrowDownTrayIcon className="h-5 w-5 text-accent-600" />
                  PDF
                </button>
                {canShare && (
                  <button
                    type="button"
                    onClick={() => {
                      setUsed(true)
                      void (navigator as any).share({ title: fill(t('app.offers.send.title', 'Send offer #{n}'), { n: offer.number }), url: link }).catch(() => {})
                    }}
                    className={tile}
                  >
                    <ShareIcon className="h-5 w-5 text-accent-600" />
                    {t('app.offers.share', 'Share')}
                  </button>
                )}
              </div>

              <p className="mt-5 text-xs font-semibold uppercase tracking-wide text-gray-400">{t('app.offers.send.how', 'How did you send it?')}</p>
              <div className="mt-2 grid grid-cols-2 gap-2" role="radiogroup">
                {channels.map(([key, label, Icon]) => (
                  <button
                    key={key}
                    type="button"
                    role="radio"
                    aria-checked={channel === key}
                    onClick={() => setChannel(key)}
                    className={`flex items-center gap-2 rounded-xl border px-3 py-2.5 text-left text-sm font-medium transition ${
                      channel === key ? 'border-gray-900 bg-gray-900 text-white' : 'border-gray-200 text-gray-700 hover:border-gray-300'
                    }`}
                  >
                    <Icon className={`h-4 w-4 flex-shrink-0 ${channel === key ? 'text-white' : 'text-gray-400'}`} />
                    <span className="min-w-0 truncate">{label}</span>
                  </button>
                ))}
              </div>
            </>
          )}
          {error && <p className="mt-3 text-sm font-medium text-rose-600">{error}</p>}
        </div>

        <div className="flex flex-col gap-2 border-t border-gray-100 px-5 py-4">
          {mode === 'email' ? (
            <button
              type="button"
              disabled={!valid || busy}
              onClick={() => void sendEmail()}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-accent-500 px-5 py-3 text-sm font-semibold text-white transition hover:bg-accent-600 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <PaperAirplaneIcon className="h-4 w-4" />
              <span className="min-w-0 truncate">
                {busy
                  ? t('app.offers.sending', 'Sending…')
                  : valid
                    ? fill(t('app.offers.send.sendTo', 'Send to {email}'), { email })
                    : t('app.offers.send.addEmail', 'Add an email to send')}
              </span>
            </button>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => void markSent()}
              className={`inline-flex w-full items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm font-semibold transition disabled:opacity-40 ${
                used ? 'bg-accent-500 text-white hover:bg-accent-600' : 'border border-gray-200 bg-white text-gray-900 hover:bg-gray-50'
              }`}
            >
              <CheckIcon className="h-4 w-4" />
              {busy ? '…' : t('app.offers.send.markSent', 'Mark as sent')}
            </button>
          )}
          <p className="text-center text-xs text-gray-400">
            {offer.status === 'draft'
              ? t('app.offers.send.staysDraft', 'Until you send it, it stays a draft.')
              : update
                ? t('app.offers.send.updateOut', 'The changes are already on their link. This lets them know.')
                : t('app.offers.send.alreadyOut', 'The client already has the link. This sends it again.')}
          </p>
        </div>
      </div>
    </div>,
    document.body,
  )
}
