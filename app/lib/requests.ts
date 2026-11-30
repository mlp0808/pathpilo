import { apiUrl } from '../utils/api'
import { todayYmd, type OfferChannel, type OfferDelivery, type OfferRecord, type OfferStatus } from './offers'

/** Mirrors threadRow() in api-server/routes/conversations.js. */
export type ThreadOffer = {
  id: number
  number: string
  status: OfferStatus
  delivery: OfferDelivery
  title: string | null
  total: number
  sent_at: string | null
  last_sent_at: string | null
  sent_via: OfferChannel | null
  sent_to: string | null
  version: number
  viewed_at: string | null
  accepted_at: string | null
  accepted_date: string | null
  declined_at: string | null
  decline_reason: string | null
  confirmed_at: string | null
  valid_until: string | null
  archived_at: string | null
  created_job_id: number | null
  job_status: string | null
  job_date: string | null
  created_at: string
}

export type UpdateKind = 'request' | 'message' | 'offer.accepted' | 'offer.declined'

export type Thread = {
  id: number
  name: string
  city: string
  address: string
  zip_code: string
  email: string
  phone: string
  source: string
  status: string
  archived: boolean
  client_id: number | null
  created_at: string
  activity_at: string
  update: 'new' | 'update' | null
  update_kind: UpdateKind | null
  update_at: string | null
  request_text: string
  last: { direction: 'in' | 'out'; kind: string; body: string; at: string } | null
  last_in: string | null
  offers: ThreadOffer[]
}

export type Attachment = { name: string; type: string; size: number; url: string }

export type ThreadMessage = {
  id: number
  direction: 'in' | 'out'
  kind: 'message' | 'auto'
  channel: 'email' | 'web' | 'app'
  body: string | null
  has_full: boolean
  body_full: string | null
  subject: string | null
  from_email: string | null
  author_name: string | null
  attachments: Attachment[]
  email_status: 'sent' | 'blocked' | 'failed' | null
  created_at: string
}

export type ThreadLead = {
  id: number
  name: string
  source: string
  status: string
  first_name: string | null
  last_name: string | null
  email: string | null
  phone: string | null
  address: string | null
  zip_code: string | null
  city: string | null
  message: string | null
  preferred_date: string | null
  preferred_time: string | null
  notes: string | null
  meta: { answers?: Array<{ label: string; value: string; type?: string }> } | null
  client_id: number | null
  created_at: string
}

export type ThreadDetail = {
  thread: Thread
  lead: ThreadLead
  previous_seen_at: string | null
  messages: ThreadMessage[]
  offers: OfferRecord[]
  revisions: OfferRevisionStamp[]
  reply_address: string | null
  web_reply_url: string
}

export type OfferRevisionStamp = {
  offer_id: number
  version: number
  emailed_to: string | null
  emailed_at: string | null
  channel: OfferChannel | null
  sent_at: string | null
  created_at: string
}

/** Accepted, declined and withdrawn offers can't change; a duplicate replaces them. */
export function offerLocked(o: Pick<ThreadOffer, 'status'>): boolean {
  return o.status === 'accepted' || o.status === 'declined' || o.status === 'revoked'
}

function authHeaders(json = false): HeadersInit {
  const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null
  return { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(json ? { 'Content-Type': 'application/json' } : {}) }
}

export class ApiError extends Error {
  data: any
  constructor(message: string, data: any) {
    super(message)
    this.data = data
  }
}

export async function api<T = any>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(apiUrl(path), { ...init, headers: authHeaders(!!init?.body) })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new ApiError(data?.error || 'Request failed', data)
  return data as T
}

export async function downloadOfferPdf(offer: Pick<OfferRecord, 'id' | 'number'>) {
  const res = await fetch(apiUrl(`/offers/${offer.id}/pdf`), { headers: authHeaders() })
  if (!res.ok) throw new Error('Could not build the PDF')
  const blob = await res.blob()
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `offer-${offer.number || offer.id}.pdf`
  document.body.appendChild(a)
  a.click()
  a.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 4000)
}

/** The address an offer would be emailed to, best first. */
export function offerEmail(o: Pick<OfferRecord, 'contact_email' | 'client_email' | 'sent_via' | 'sent_to'>): string {
  if (o.sent_via === 'email' && o.sent_to) return o.sent_to
  return (o.contact_email || o.client_email || '').trim()
}

/** The offer a thread is "about": the newest one that isn't withdrawn. */
export function currentOffer(t: Pick<Thread, 'offers'>): ThreadOffer | null {
  const live = t.offers.filter(o => o.status !== 'revoked')
  return live.length ? live[live.length - 1] : null
}

export function offerExpired(o: Pick<ThreadOffer, 'valid_until' | 'status'>): boolean {
  return o.status === 'sent' && !!o.valid_until && String(o.valid_until).slice(0, 10) < todayYmd()
}

export function needsConfirm(o: ThreadOffer | OfferRecord): boolean {
  return o.status === 'accepted' && !o.confirmed_at && !o.archived_at
}

/** Offers out: sent and waiting on the client. */
export function isOut(o: ThreadOffer): boolean {
  return o.status === 'sent' && !o.archived_at
}

export function initials(name: string): string {
  return name.split(/\s+/).map(p => p[0]).filter(Boolean).slice(0, 2).join('').toUpperCase() || '?'
}

export function inboxHref(slug: string, query = ''): string {
  return `${slug ? `/${slug}` : ''}/pipeline${query ? `?${query}` : ''}`
}
