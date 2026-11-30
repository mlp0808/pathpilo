'use client'

import { useEffect, useRef, useState } from 'react'
import { useParams } from 'next/navigation'
import { PaperClipIcon } from '@heroicons/react/24/outline'
import { apiUrl, resolveAssetUrl } from '@/app/utils/api'

type Data = {
  company: { name: string; logoUrl: string; countryCode: string | null; email: string; phone: string }
  firstName: string
  request: { createdAt: string; text: string; address: string }
  messages: Array<{
    id: number
    direction: 'in' | 'out'
    kind: 'message' | 'auto'
    body: string | null
    author: string | null
    attachments: Array<{ name: string; type: string; url: string }>
    createdAt: string
  }>
  offers: Array<{ number: string; status: string; url: string; sentAt: string }>
}

const UI = {
  en: {
    hi: 'Hi',
    lead: 'Here is your conversation with',
    request: 'Your request',
    you: 'You',
    offer: 'Offer',
    openOffer: 'Open offer',
    placeholder: 'Write your reply…',
    send: 'Send reply',
    sending: 'Sending…',
    sent: 'Sent — they’ll get back to you.',
    notFound: 'This link is no longer active.',
    notFoundBody: 'Reply to the email you received instead.',
  },
  da: {
    hi: 'Hej',
    lead: 'Her er din samtale med',
    request: 'Din forespørgsel',
    you: 'Dig',
    offer: 'Tilbud',
    openOffer: 'Åbn tilbud',
    placeholder: 'Skriv dit svar…',
    send: 'Send svar',
    sending: 'Sender…',
    sent: 'Sendt — de vender tilbage til dig.',
    notFound: 'Linket er ikke længere aktivt.',
    notFoundBody: 'Svar i stedet på den mail, du har modtaget.',
  },
}

function when(iso: string, da: boolean) {
  return new Date(iso).toLocaleString(da ? 'da-DK' : 'en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}

export default function PublicReplyPage() {
  const params = useParams()
  const token = typeof params?.token === 'string' ? params.token : ''
  const [data, setData] = useState<Data | null>(null)
  const [missing, setMissing] = useState(false)
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [justSent, setJustSent] = useState(false)
  const endRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let alive = true
    fetch(apiUrl(`/public/conversations/${encodeURIComponent(token)}`), { credentials: 'omit' })
      .then(async res => {
        if (!res.ok) throw new Error('missing')
        return res.json()
      })
      .then(d => { if (alive) setData(d) })
      .catch(() => { if (alive) setMissing(true) })
    return () => { alive = false }
  }, [token])

  const da = (data?.company.countryCode || '').toUpperCase() === 'DK'
  const L = da ? UI.da : UI.en

  const send = async () => {
    const body = draft.trim()
    if (!body || sending || !data) return
    setSending(true)
    setError(null)
    try {
      const res = await fetch(apiUrl(`/public/conversations/${encodeURIComponent(token)}/reply`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d?.error || 'Could not send')
      setData({
        ...data,
        messages: [...data.messages, { id: d.id, direction: 'in', kind: 'message', body, author: null, attachments: [], createdAt: d.createdAt || new Date().toISOString() }],
      })
      setDraft('')
      setJustSent(true)
      window.setTimeout(() => endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }), 50)
    } catch (e: any) {
      setError(e?.message || 'Could not send')
    } finally {
      setSending(false)
    }
  }

  if (missing) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#f4f7f5] p-6">
        <div className="w-full max-w-md rounded-2xl bg-white p-8 text-center shadow-lg ring-1 ring-black/5">
          <p className="text-lg font-semibold text-slate-900">{UI.en.notFound}</p>
          <p className="mt-2 text-sm text-slate-600">{UI.en.notFoundBody}</p>
        </div>
      </main>
    )
  }

  if (!data) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#f4f7f5]">
        <div className="h-10 w-10 animate-spin rounded-full border-2 border-[#193434]/15 border-t-[#3DD57A]" />
      </main>
    )
  }

  const logo = resolveAssetUrl(data.company.logoUrl)
  const timeline = [
    ...data.messages.filter(m => m.kind !== 'auto').map(m => ({ type: 'msg' as const, at: m.createdAt, m })),
    ...data.offers.map(o => ({ type: 'offer' as const, at: o.sentAt, o })),
  ].sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime())

  return (
    <main className="min-h-screen bg-[#f4f7f5] pb-12">
      <div className="mx-auto max-w-xl px-3 pt-6 sm:px-6 sm:pt-10">
        <header className="flex items-center gap-3 px-1">
          {logo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logo} alt={data.company.name} className="h-10 w-auto max-w-[140px] object-contain" />
          ) : (
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#193434] text-sm font-bold text-white">
              {data.company.name.slice(0, 1).toUpperCase()}
            </span>
          )}
          <div className="min-w-0">
            <p className="truncate text-base font-bold text-[#193434]">{data.company.name}</p>
            <p className="truncate text-xs text-gray-500">{[data.company.phone, data.company.email].filter(Boolean).join(' · ')}</p>
          </div>
        </header>

        <p className="mt-6 px-1 text-sm text-gray-600">
          {L.hi}{data.firstName ? ` ${data.firstName}` : ''} — {L.lead} {data.company.name}.
        </p>

        <div className="mt-4 space-y-3">
          <div className="rounded-2xl bg-white p-4 ring-1 ring-black/5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-gray-400">
              {L.request} · {when(data.request.createdAt, da)}
            </p>
            {data.request.text && <p className="mt-1.5 whitespace-pre-wrap text-sm text-gray-800">{data.request.text}</p>}
            {data.request.address && <p className="mt-1 text-sm text-gray-500">{data.request.address}</p>}
          </div>

          {timeline.map(item =>
            item.type === 'offer' ? (
              <a
                key={`o-${item.o.number}`}
                href={item.o.url}
                className="flex items-center justify-between gap-3 rounded-2xl bg-white p-4 ring-1 ring-black/5 transition hover:ring-[#193434]/30"
              >
                <span className="text-sm font-semibold text-gray-900">
                  {L.offer} #{item.o.number}
                </span>
                <span className="text-sm font-semibold text-[#1f7a46]">{L.openOffer} →</span>
              </a>
            ) : (
              <div key={`m-${item.m.id}`} className={item.m.direction === 'in' ? 'ml-10' : 'mr-10'}>
                <div className={`rounded-2xl px-4 py-3 ${item.m.direction === 'in' ? 'bg-[#193434] text-white' : 'bg-white text-gray-900 ring-1 ring-black/5'}`}>
                  <p className="whitespace-pre-wrap break-words text-[15px] leading-relaxed">{item.m.body}</p>
                  {item.m.attachments.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {item.m.attachments.map((a, i) => (
                        <a key={i} href={a.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-lg bg-black/5 px-2 py-1 text-xs font-medium">
                          <PaperClipIcon className="h-3.5 w-3.5" />
                          {a.name}
                        </a>
                      ))}
                    </div>
                  )}
                </div>
                <p className={`mt-1 px-1 text-xs text-gray-400 ${item.m.direction === 'in' ? 'text-right' : ''}`}>
                  {item.m.direction === 'in' ? L.you : item.m.author || data.company.name} · {when(item.m.createdAt, da)}
                </p>
              </div>
            ),
          )}
          <div ref={endRef} />
        </div>

        <div className="mt-6 rounded-2xl bg-white p-3 ring-1 ring-black/5">
          <textarea
            value={draft}
            onChange={e => { setDraft(e.target.value); setJustSent(false) }}
            rows={4}
            placeholder={L.placeholder}
            className="block w-full resize-none border-0 bg-transparent px-1 text-[15px] text-gray-900 placeholder:text-gray-400 focus:outline-none focus:ring-0"
          />
          <div className="mt-2 flex items-center justify-between gap-3">
            <span className="text-xs text-gray-500">{error ? <span className="text-red-600">{error}</span> : justSent ? L.sent : ''}</span>
            <button
              type="button"
              onClick={send}
              disabled={!draft.trim() || sending}
              className="rounded-xl bg-[#3DD57A] px-4 py-2.5 text-sm font-semibold text-[#0f2a1c] transition hover:brightness-95 disabled:opacity-40"
            >
              {sending ? L.sending : L.send}
            </button>
          </div>
        </div>
      </div>
    </main>
  )
}
