'use client'

import React, { useState, useEffect, useCallback, useRef } from 'react'
import { useRouter, useParams } from 'next/navigation'
import { XMarkIcon, UserIcon, CalendarIcon, ClockIcon, CheckIcon, EllipsisHorizontalIcon, EnvelopeIcon, PhoneIcon, MapPinIcon, LockClosedIcon, PencilIcon, ArrowRightIcon, ArrowPathIcon, ChatBubbleLeftRightIcon, PlusIcon, TrashIcon, MagnifyingGlassIcon } from '@heroicons/react/24/outline'
import {
  automationChannelFromKey,
  formatAutomationEta,
} from '../utils/automationEta'
import { apiUrl } from '../utils/api'
import { formatMoney, getCountryRule } from '../config/countryRules'
import { useCompanyCountryCode } from '../hooks/useCompanyCountryCode'
import ConfirmModal from './ConfirmModal'
import PendingBookingBanner from './pipeline/PendingBookingBanner'
import TimePicker from './TimePicker'
import DurationField from './items/DurationField'
import AddressAutocomplete from './AddressAutocomplete'
import { getEmailTemplate } from '../utils/emailTemplates'
import { useAppI18n } from './I18nProvider'
import { requestGuidesRefresh } from '@/app/config/guideEvents'
import {
  estimateArrivalForJob,
  parsePgIdArray,
  parsePgNumberArray,
  weekdayIndexFromDateStr,
  workDayStartFromHours,
} from '../utils/estimateJobArrival'

/** List/API responses sometimes return job id as string; normalize for fetches and automation badges. */
function parseJobId(id: unknown): number | null {
  if (typeof id === 'number' && Number.isFinite(id)) return id
  if (typeof id === 'string' && /^\d+$/.test(id.trim())) return parseInt(id.trim(), 10)
  return null
}

/** Client first name: API uses `clients.name`; some list payloads use `first_name`. */
function clientFirstNameFromJob(job: any): string {
  if (!job) return ''
  // Try all common field names the API may use for the client's first/personal name
  const v = job.client_first_name ?? job.first_name ?? job.name ?? job.client_name
  return v != null && String(v).trim() ? String(v).trim() : ''
}

function clientLastNameFromJob(job: any): string {
  if (!job) return ''
  const v = job.client_last_name ?? job.last_name
  return v != null ? String(v).trim() : ''
}

interface NoteInputProps {
  jobId: number
  onNoteAdded: () => void
  onCancel?: () => void
}

function NoteInput({ jobId, onNoteAdded, onCancel }: NoteInputProps) {
  const { t } = useAppI18n()
  const [noteContent, setNoteContent] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault()

    if (!noteContent.trim()) {
      setError(t('app.jobView.noteRequired'))
      return
    }

    setIsSubmitting(true)
    setError(null)

    try {
      const token = localStorage.getItem('token')
      const response = await fetch(apiUrl(`/jobs/${jobId}/notes`), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ content: noteContent.trim() })
      })

      if (!response.ok) {
        const errorData = await response.json()
        throw new Error(errorData.error || t('app.jobView.noteErr'))
      }

      setNoteContent('')
      onNoteAdded()
    } catch (err) {
      setError(err instanceof Error ? err.message : t('app.jobView.noteErr'))
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-2">
      <textarea
        value={noteContent}
        onChange={(e) => setNoteContent(e.target.value)}
        placeholder={t('app.jobView.notePlaceholder')}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            void handleSubmit()
          }
        }}
        rows={3}
        autoFocus
        className="w-full resize-none rounded-lg border border-gray-200 bg-white px-3 py-2.5 text-base text-gray-900 placeholder:text-gray-400 focus:border-gray-400 focus:outline-none sm:text-sm"
      />
      <div className="flex justify-end items-center gap-3">
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="h-8 rounded-md px-2.5 text-xs font-semibold text-gray-600 hover:bg-gray-100"
          >
            {t('app.common.cancel')}
          </button>
        )}
        <button
          type="submit"
          disabled={isSubmitting || !noteContent.trim()}
          className="h-8 rounded-md bg-[#193434] px-3 text-xs font-semibold text-white hover:bg-[#244444] disabled:opacity-40"
        >
          {isSubmitting ? t('app.jobView.savingNote') : t('app.jobView.saveNote')}
        </button>
      </div>
      {error && <div className="text-xs text-red-600">{error}</div>}
    </form>
  )
}

const jobNoteCardBase = 'rounded-lg text-sm leading-relaxed text-gray-800'
const jobNoteCardEmpty = 'border border-dashed border-gray-300 bg-white'
const jobNoteCardFilled = 'bg-amber-50/70 ring-1 ring-inset ring-amber-200/80'

function resizeJobNoteTextarea(el: HTMLTextAreaElement | null) {
  if (!el) return
  el.style.height = 'auto'
  el.style.height = `${Math.min(Math.max(el.scrollHeight, 72), 200)}px`
}

function jobNoteCardClass(hasContent: boolean) {
  return `${jobNoteCardBase} ${hasContent ? jobNoteCardFilled : jobNoteCardEmpty}`
}

interface JobNoteCardProps {
  jobId: number | null
  jobNoteText: string
  canEdit: boolean
  onSaveJobNote: (text: string, jobId: number) => Promise<void>
  // When set, the card mounts directly in editing mode for that job id.
  // Used after a subscription job is materialized so the user lands straight
  // in the textarea without a second click.
  autoStartEditingForJobId?: number | null
  onAutoStartConsumed?: () => void
}

function JobNoteCard({ jobId, jobNoteText, canEdit, onSaveJobNote, autoStartEditingForJobId, onAutoStartConsumed }: JobNoteCardProps) {
  const { t } = useAppI18n()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(jobNoteText)
  const [displayNote, setDisplayNote] = useState(jobNoteText)
  const [saving, setSaving] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  const savedText = displayNote.trim()
  const hasSavedNote = savedText.length > 0
  const showFilledStyle = hasSavedNote || draft.trim().length > 0

  useEffect(() => {
    setDisplayNote(jobNoteText)
    setDraft(jobNoteText)
    setEditing(false)
  }, [jobId])

  // Open directly in edit mode when the parent flags an auto-start for this
  // exact job id (e.g. right after materialization). The flag is consumed
  // so it only fires once per detach.
  useEffect(() => {
    if (
      canEdit &&
      jobId != null &&
      autoStartEditingForJobId != null &&
      autoStartEditingForJobId === jobId
    ) {
      setEditing(true)
      onAutoStartConsumed?.()
    }
  }, [canEdit, jobId, autoStartEditingForJobId, onAutoStartConsumed])

  useEffect(() => {
    if (!editing && jobNoteText.trim()) {
      setDisplayNote(jobNoteText)
    }
  }, [jobNoteText, editing])

  useEffect(() => {
    if (editing) {
      resizeJobNoteTextarea(textareaRef.current)
      textareaRef.current?.focus()
    }
  }, [editing])

  const startEditing = () => {
    if (!canEdit || jobId == null) return
    setDraft(displayNote)
    setEditing(true)
  }

  const cancelEditing = () => {
    setDraft(displayNote)
    setEditing(false)
  }

  const saveDraft = async () => {
    if (jobId == null) {
      alert(t('app.jobView.noteErr', 'Could not save note'))
      return
    }
    const trimmed = draft.trim()
    if (trimmed === displayNote.trim()) {
      setEditing(false)
      return
    }
    const previousDisplay = displayNote
    setDisplayNote(trimmed)
    setDraft(trimmed)
    setEditing(false)
    setSaving(true)
    try {
      await onSaveJobNote(trimmed, jobId)
    } catch (err) {
      setDisplayNote(previousDisplay)
      setDraft(trimmed)
      setEditing(true)
      alert(err instanceof Error ? err.message : t('app.jobView.noteErr', 'Could not save note'))
    } finally {
      setSaving(false)
    }
  }

  if (!canEdit) {
    if (!hasSavedNote) return null
    return (
      <div className={`${jobNoteCardClass(true)} px-3 py-2.5 whitespace-pre-wrap min-h-[3rem]`}>
        {savedText}
      </div>
    )
  }

  if (!editing) {
    if (!hasSavedNote) {
      return (
        <button
          type="button"
          onClick={startEditing}
          className={`${jobNoteCardClass(false)} w-full text-left px-3 py-2.5 min-h-[3rem] cursor-text hover:border-gray-400 transition-colors`}
        >
          <span className="text-gray-400">{t('app.jobView.jobDescriptionPlaceholder')}</span>
        </button>
      )
    }
    return (
      <button
        type="button"
        onClick={startEditing}
        className={`${jobNoteCardClass(true)} w-full text-left px-3 py-2.5 min-h-[3rem] cursor-text hover:bg-amber-50 transition-colors whitespace-pre-wrap`}
      >
        {savedText}
      </button>
    )
  }

  return (
    <div className={`${jobNoteCardClass(showFilledStyle)} px-3 py-2`}>
      <textarea
        ref={textareaRef}
        value={draft}
        onChange={(e) => {
          setDraft(e.target.value)
          resizeJobNoteTextarea(e.target)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            void saveDraft()
          }
          if (e.key === 'Escape') {
            cancelEditing()
          }
        }}
        placeholder={t('app.jobView.jobDescriptionPlaceholder')}
        rows={3}
        className="w-full bg-transparent text-base text-gray-800 placeholder:text-gray-400 focus:outline-none resize-none sm:text-sm leading-relaxed min-h-[4.5rem] max-h-[12.5rem]"
      />
      <div className="flex justify-end items-center gap-3 mt-1.5">
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={cancelEditing}
          disabled={saving}
          className="h-8 rounded-md px-2.5 text-xs font-semibold text-gray-600 hover:bg-gray-100 disabled:opacity-40"
        >
          {t('app.common.cancel')}
        </button>
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => void saveDraft()}
          disabled={saving}
          className="h-8 rounded-md bg-[#193434] px-3 text-xs font-semibold text-white hover:bg-[#244444] disabled:opacity-40"
        >
          {saving ? t('app.jobView.savingNote') : t('app.jobView.saveNote')}
        </button>
      </div>
    </div>
  )
}

interface JobViewSlideoutProps {
  isOpen: boolean
  onClose: () => void
  job: any
  onJobUpdated?: (meta?: { jobId?: number | string; scheduledDate?: string | null }) => void
  /** When true (e.g. route planner), assignee change is not sent to API; parent handles it on Save & apply */
  deferAssigneeToParent?: boolean
  /** Called when user confirms a new assignee and deferAssigneeToParent is true */
  onAssigneeChange?: (jobId: number, newUserId: number) => void
  /** Other jobs merged into the same visit (same client + day + employee). */
  visitSiblings?: any[]
  /** Open one of the merged sibling jobs instead. */
  onOpenSibling?: (job: any) => void
  /** Round planner: take this stop off the round without deleting the job. */
  onRemoveFromRound?: () => void
}

function visitJobSourceLabel(src: any, t: (key: any, fallback?: string) => string): string {
  const roundId = src?.round_template_id != null ? Number(src.round_template_id) : null
  if (src?.round_template_name) return String(src.round_template_name)
  if (roundId != null) {
    return t('app.jobView.sourceRound', 'Round #{{id}}').replace('{{id}}', String(roundId))
  }
  if (src?.library_round_id != null || src?.round_id != null) {
    const rid = Number(src.library_round_id ?? src.round_id)
    if (Number.isFinite(rid)) {
      return t('app.jobView.sourceRound', 'Round #{{id}}').replace('{{id}}', String(rid))
    }
  }
  if (src?.recurring_job_id != null) {
    return t('app.jobView.sourceSubscription', 'Subscription #{{id}}').replace(
      '{{id}}',
      String(src.recurring_job_id),
    )
  }
  return t('app.jobView.sourceOneOff', 'One-off')
}

function AutomationBadgePopover({
  label,
  title,
  desc,
  sendAtFormatted,
  automationKey,
  jobId,
  sendAtLabel,
  cancelLabel,
  cancellingLabel,
  channel = 'email',
  onCancelled,
}: {
  label: string
  title: string
  desc: string
  sendAtFormatted: string
  automationKey: string
  jobId: number
  sendAtLabel: string
  cancelLabel: string
  cancellingLabel: string
  channel?: 'email' | 'sms'
  onCancelled: () => void
}) {
  const [open, setOpen] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clearClose = () => {
    if (closeTimerRef.current != null) {
      clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
  }

  const scheduleClose = () => {
    clearClose()
    closeTimerRef.current = setTimeout(() => setOpen(false), 200)
  }

  const handleEnter = () => {
    clearClose()
    setOpen(true)
  }

  const handleCancel = async (e: React.MouseEvent) => {
    e.stopPropagation()
    setCancelling(true)
    try {
      const token = localStorage.getItem('token')
      await fetch(`/api/jobs/${jobId}/automation-cancel/${automationKey}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      })
      onCancelled()
    } catch {
      // silently ignore; badge will disappear on next poll if already cancelled
    } finally {
      setCancelling(false)
      setOpen(false)
    }
  }

  const isSms = channel === 'sms'

  return (
    <div className="relative" onMouseEnter={handleEnter} onMouseLeave={scheduleClose} onClick={() => setOpen((v) => !v)}>
      <span
        className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium cursor-pointer select-none ${
          isSms
            ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
            : 'border-violet-200 bg-violet-50 text-violet-800'
        }`}
      >
        {isSms ? (
          <ChatBubbleLeftRightIcon className="h-3 w-3 shrink-0" aria-hidden />
        ) : (
          <EnvelopeIcon className="h-3 w-3 shrink-0" aria-hidden />
        )}
        <ArrowRightIcon className="h-3 w-3 shrink-0 opacity-70" aria-hidden />
        <span>{label}</span>
      </span>
      {open && (
        <div
          className="absolute bottom-full left-0 mb-1 z-50 w-64 rounded-lg border border-gray-200 bg-white shadow-lg p-3 text-left"
          onMouseEnter={handleEnter}
          onMouseLeave={scheduleClose}
        >
          <p className="text-xs font-semibold text-gray-900 mb-1">{title}</p>
          <p className="text-xs text-gray-500 mb-2 leading-relaxed">{desc}</p>
          {sendAtFormatted && (
            <p
              className={`text-[11px] font-medium mb-3 ${
                isSms ? 'text-emerald-700' : 'text-violet-700'
              }`}
            >
              {sendAtLabel}: {sendAtFormatted}
            </p>
          )}
          <button
            onClick={handleCancel}
            disabled={cancelling}
            className="w-full rounded-md border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-100 disabled:opacity-50 transition-colors"
          >
            {cancelling ? cancellingLabel : cancelLabel}
          </button>
        </div>
      )}
    </div>
  )
}

interface JobLog {
  id: number
  action: string
  description: string
  notification_subject?: string | null
  notification_message?: string | null
  notification_email?: string | null
  note_content?: string | null
  created_at: string
  first_name?: string | null
  last_name?: string | null
}

interface MoveJobModalProps {
  isOpen: boolean
  onClose: () => void
  onConfirm: (opts: { newDate: string, notify: boolean, subject?: string, message?: string, email?: string }) => void
  oldDate: string
  newDate: string
  customerName: string
  customerEmail?: string
}

function MoveJobModal({ isOpen, onClose, onConfirm, oldDate, newDate, customerName, customerEmail }: MoveJobModalProps) {
  const { t, locale } = useAppI18n()
  const dateLocale = locale === 'da' ? 'da-DK' : 'en-GB'
  const [notifyCustomer, setNotifyCustomer] = useState(false)
  const [message, setMessage] = useState('')
  const [selectedDate, setSelectedDate] = useState<string>('')
  const [subject, setSubject] = useState('')
  const [email, setEmail] = useState(customerEmail || '')

  useEffect(() => {
    if (isOpen) {
      // Get current user from localStorage
      const userStr = localStorage.getItem('user')
      let userName = t('app.jobView.yourTeam')
      if (userStr) {
        try {
          const user = JSON.parse(userStr)
          if (user.firstName && user.lastName) {
            userName = `${user.firstName} ${user.lastName}`
          }
        } catch (e) {
          // Ignore parse errors
        }
      }

      const formatDateDisplay = (dateString: string) => {
        const date = new Date(dateString + 'T00:00:00')
        return date.toLocaleDateString(dateLocale, {
          day: '2-digit',
          month: '2-digit',
          year: 'numeric'
        })
      }

      const oldDateFormatted = formatDateDisplay(oldDate)
      const initialNew = newDate || oldDate
      const newDateFormatted = formatDateDisplay(initialNew)

      setSelectedDate(initialNew)

      // Default subject
      setSubject(`Appointment date updated (${oldDateFormatted} → ${newDateFormatted})`)

      const defaultMessage = `Dear ${customerName},

I wanted to let you know that your appointment has been rescheduled.

Previously: ${oldDateFormatted}
New date: ${newDateFormatted}

If the new date does not work for you, please let us know and we will find an alternative.

Kind regards,
${userName}`

      setMessage(defaultMessage)
      setNotifyCustomer(false)
      setEmail(customerEmail || '')
    }
  }, [isOpen, oldDate, newDate, customerName, customerEmail])

  if (!isOpen) return null

  const formatDateDisplay = (dateString: string) => {
    const date = new Date(dateString + 'T00:00:00')
    return date.toLocaleDateString(dateLocale, {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric'
    })
  }

  return (
    <>
      <div className="fixed inset-0 bg-black bg-opacity-50 z-50" onClick={onClose} />
      <div className="fixed inset-0 flex items-center justify-center z-50 p-4">
        <div className="bg-white rounded-xl shadow-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
          <div className="p-6 border-b border-gray-200">
            <h3 className="text-xl font-semibold text-gray-900">{t('app.jobView.moveJobTitle')}</h3>
            <p className="text-sm text-gray-600 mt-1">{t('app.jobView.moveJobSubtitle')}</p>
          </div>

          <div className="p-6 space-y-6">
            {/* Date Selection */}
            <div className="space-y-3 bg-gray-50 rounded-lg p-6">
              <div className="grid grid-cols-2 gap-6 items-end">
                <div className="text-center">
                  <div className="text-xs font-medium text-gray-500 uppercase tracking-wide mb-2">{t('app.jobView.currentDate')}</div>
                  <div className="text-2xl font-bold text-gray-900">{formatDateDisplay(oldDate)}</div>
                </div>
                <div>
                  <label className="block text-xs text-gray-500 mb-1.5">{t('app.jobView.newDate')}</label>
                  <input
                    type="date"
                    value={selectedDate}
                    onChange={(e) => setSelectedDate(e.target.value)}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 text-sm"
                  />
                </div>
              </div>
            </div>

            {/* Notify Customer Option */}
            <div className="space-y-4">
              <label className="flex items-center space-x-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={notifyCustomer}
                  onChange={(e) => setNotifyCustomer(e.target.checked)}
                  className="w-5 h-5 text-blue-600 border-gray-300 rounded focus:ring-blue-500"
                />
                <div>
                  <span className="text-sm font-medium text-gray-900">{t('app.jobView.notifyCustomer')}</span>
                </div>
              </label>

              {notifyCustomer && (
                <div className="space-y-2">
                  <label className="block text-sm font-medium text-gray-700">{t('app.jobView.sendTo')}</label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={t('app.jobView.emailPlaceholder')}
                    className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 text-sm text-gray-900"
                  />
                  <label className="block text-sm font-medium text-gray-700">
                    {t('app.jobView.emailSubject')}
                  </label>
                  <input
                    type="text"
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 text-sm text-gray-900"
                    placeholder={t('app.jobView.subjectPlaceholder')}
                  />
                  <label className="block text-sm font-medium text-gray-700">
                    {t('app.jobView.emailMessage')}
                  </label>
                  <textarea
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    rows={8}
                    className="w-full px-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 text-sm text-gray-900 resize-none"
                    placeholder={t('app.jobView.messagePlaceholder')}
                  />
                </div>
              )}
            </div>
          </div>

          <div className="p-6 border-t border-gray-200 bg-gray-50 flex space-x-3">
            <button
              onClick={onClose}
              className="flex-1 px-4 py-2.5 border border-gray-300 rounded-lg text-gray-700 font-medium hover:bg-white transition-colors"
            >
              {t('app.common.cancel')}
            </button>
            <button
              onClick={() => onConfirm({ newDate: selectedDate || oldDate, notify: notifyCustomer, subject: notifyCustomer ? subject : undefined, message: notifyCustomer ? message : undefined, email: notifyCustomer ? email : undefined })}
              className="flex-1 px-4 py-2.5 bg-blue-600 text-white rounded-lg font-medium hover:bg-blue-700 transition-colors shadow-sm"
            >
              {notifyCustomer ? t('app.jobView.sendAndMove') : t('app.jobView.proceedMove')}
            </button>
          </div>
        </div>

        {/* Footer actions are handled in the main slideout, not in this modal */}
      </div>
    </>
  )
}

export default function JobViewSlideout({ isOpen, onClose, job, onJobUpdated, deferAssigneeToParent, onAssigneeChange, visitSiblings, onOpenSibling, onRemoveFromRound }: JobViewSlideoutProps) {
  const { t, locale } = useAppI18n()
  const router = useRouter()
  const params = useParams()
  const companySlugFromRoute = (params as any)?.company as string | undefined
  const [jobDetails, setJobDetails] = useState<any>(null)
  const [loading, setLoading] = useState(false)
  const [bookingConfirmed, setBookingConfirmed] = useState(false)
  useEffect(() => setBookingConfirmed(false), [job?.id])
  const [editingAddress, setEditingAddress] = useState(false)
  const [addrDraft, setAddrDraft] = useState<{ address: string; zip_code: string; city: string; lat?: number | null; lng?: number | null }>({ address: '', zip_code: '', city: '' })
  const [addrSaving, setAddrSaving] = useState(false)
  const [showCancelModal, setShowCancelModal] = useState(false)
  // Always start checked — cancel flow should charge the fee unless the user opts out.
  const [chargeCancellationFee, setChargeCancellationFee] = useState(true)
  const chargeCancellationFeeRef = useRef(true)
  const [cancellationFeeSettings, setCancellationFeeSettings] = useState<{
    enabled: boolean
    title: string
    price: number
  } | null>(null)
  const cancellationFeeSettingsRef = useRef<{
    enabled: boolean
    title: string
    price: number
  } | null>(null)
  const [jobLogs, setJobLogs] = useState<JobLog[]>([])
  const [logsLoading, setLogsLoading] = useState(false)
  const [showMoveModal, setShowMoveModal] = useState(false)
  const [pendingNewDate, setPendingNewDate] = useState<string | null>(null)
  const [moveTemplate, setMoveTemplate] = useState<{ subject: string; message: string }>({ subject: '', message: '' })
  const [showTimeModal, setShowTimeModal] = useState(false)
  const [pendingTimeFrom, setPendingTimeFrom] = useState<string>('')
  const [pendingTimeTo, setPendingTimeTo] = useState<string>('')
  const [isTimeRangeEdit, setIsTimeRangeEdit] = useState<boolean>(false)
  const [timeTemplate, setTimeTemplate] = useState<{ subject: string; message: string }>({ subject: '', message: '' })
  const [showAssigneeModal, setShowAssigneeModal] = useState(false)
  const [users, setUsers] = useState<any[]>([])
  const [pendingAssignee, setPendingAssignee] = useState<number | ''>('')
  const [assigneeTemplate, setAssigneeTemplate] = useState<{ subject: string; message: string }>({ subject: '', message: '' })
  const [showDeleteModal, setShowDeleteModal] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)
  const [cancelTemplate, setCancelTemplate] = useState<{ subject: string; message: string }>({ subject: '', message: '' })
  const [showOptionsMenu, setShowOptionsMenu] = useState(false)
  const [expandedLogIds, setExpandedLogIds] = useState<Set<number>>(new Set())
  const [slideEntered, setSlideEntered] = useState(false)
  const [clientContact, setClientContact] = useState<{ email?: string; phone?: string } | null>(null)
  const [showNoteInput, setShowNoteInput] = useState(false)
  const [activeDetailTab, setActiveDetailTab] = useState<'tasks' | 'history'>('tasks')
  const [updatingServiceId, setUpdatingServiceId] = useState<number | null>(null)
  /** Edit tasks: local draft of service lines before save. */
  const [editingTasks, setEditingTasks] = useState(false)
  const [taskDrafts, setTaskDrafts] = useState<Array<{
    key: string
    id?: number
    service_id?: number | null
    title: string
    custom_price: number
    custom_duration_minutes: number
    quantity: number
    status: string
    isNew?: boolean
    removed?: boolean
  }>>([])
  const [catalogServices, setCatalogServices] = useState<Array<{
    id: number
    title: string
    price: number
    duration_minutes: number
    default_quantity?: number
    group_meta_fields?: string[] | null
  }>>([])
  const [showAddTaskPicker, setShowAddTaskPicker] = useState(false)
  const [addTaskSearch, setAddTaskSearch] = useState('')
  const [savingTasks, setSavingTasks] = useState(false)
  /** Full job payloads (with services) for merged visit siblings. */
  const [siblingDetailsById, setSiblingDetailsById] = useState<Record<string, any>>({})
  const [invoiceSummary, setInvoiceSummary] = useState<{ id: number; status: string; invoice_number?: string | null } | null>(null)
  const [primaryActionBusy, setPrimaryActionBusy] = useState(false)
  // After a projected job is materialized inline, we briefly flag the note
  // card so it opens directly into edit mode — saves the user an extra click.
  const [autoStartNoteJobId, setAutoStartNoteJobId] = useState<number | null>(null)
  // Inline edit state for client email / phone in the slideout header.
  const [editingClientField, setEditingClientField] = useState<'email' | 'phone' | null>(null)
  const [clientFieldDraft, setClientFieldDraft] = useState('')
  const [clientFieldSaving, setClientFieldSaving] = useState(false)
  const [automationBadges, setAutomationBadges] = useState<{
    pending: { key: string; sendAt: string; phase: string }[]
    serverNow: string
  } | null>(null)
  /** Route-based arrival clock (HH:MM), independent of agreed time. */
  const [routeArrivalEst, setRouteArrivalEst] = useState<string | null>(null)
  const [clockOffsetMs, setClockOffsetMs] = useState(0)
  const [automationBadgeTick, setAutomationBadgeTick] = useState(0)
  const companyCountryCode = useCompanyCountryCode()

  const fetchAutomationBadges = useCallback(async (jobId: number) => {
    try {
      const token = localStorage.getItem('token')
      const response = await fetch(apiUrl(`/jobs/${jobId}/automation-badges`), {
        headers: { Authorization: `Bearer ${token}` },
      })
      if (!response.ok) {
        setAutomationBadges(null)
        return
      }
      const data = await response.json()
      setAutomationBadges(data)
      const serverNow = Date.parse(data.serverNow)
      if (!Number.isNaN(serverNow)) {
        setClockOffsetMs(serverNow - Date.now())
      }
    } catch {
      setAutomationBadges(null)
    }
  }, [])

  const updateServiceStatus = async (jobId: number, serviceId: number, status: 'scheduled' | 'completed' | 'cancelled') => {
    setUpdatingServiceId(serviceId)
    try {
      const token = localStorage.getItem('token')
      const res = await fetch(apiUrl(`/jobs/${jobId}/services/${serviceId}/status`), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ status }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Failed to update')
      const patchServices = (services: any[] | undefined) =>
        (services || []).map((s: any) =>
          s.id === serviceId
            ? {
                ...s,
                status: data.service?.status ?? status,
                completed_at:
                  data.service?.completed_at
                  ?? (status === 'completed' ? new Date().toISOString() : null),
                is_completed: (data.service?.status ?? status) === 'completed',
              }
            : s,
        )
      setJobDetails((prev: any) => {
        if (!prev || Number(prev.id) !== jobId) return prev
        return {
          ...prev,
          status: data.job?.status ?? prev.status,
          services: patchServices(prev.services),
        }
      })
      setSiblingDetailsById((prev) => {
        const key = String(jobId)
        const row = prev[key]
        if (!row) return prev
        return {
          ...prev,
          [key]: {
            ...row,
            status: data.job?.status ?? row.status,
            services: patchServices(row.services),
          },
        }
      })
      // Refresh logs so the change appears in the activity log
      fetchJobLogs(jobId)
      onJobUpdated?.()
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Failed to update service status')
    } finally {
      setUpdatingServiceId(null)
    }
  }

  // Slide-in animation: start off-screen, then translate in
  useEffect(() => {
    if (isOpen) {
      setSlideEntered(false)
      const id = requestAnimationFrame(() => {
        requestAnimationFrame(() => setSlideEntered(true))
      })
      return () => cancelAnimationFrame(id)
    }
  }, [isOpen])

  useEffect(() => {
    if (isOpen) {
      setActiveDetailTab('tasks')
      setShowNoteInput(false)
      setEditingTasks(false)
      setTaskDrafts([])
      setShowAddTaskPicker(false)
      setAddTaskSearch('')
    }
  }, [isOpen, job?.id])

  const saveJobNote = useCallback(
    async (text: string, explicitJobId: number) => {
      const jobId = explicitJobId
      const trimmed = text.trim()
      setJobDetails((prev: any) => {
        const base = prev || job
        return base ? { ...base, note: trimmed } : prev
      })
      const token = localStorage.getItem('token')
      const res = await fetch(apiUrl(`/jobs/${jobId}`), {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ note: trimmed }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(
          typeof data.error === 'string' ? data.error : 'Failed to save note',
        )
      }
      const savedNoteFromApi =
        typeof data.job?.note === 'string' ? data.job.note : trimmed
      setJobDetails((prev: any) => {
        const base = prev || job
        return base ? { ...base, note: savedNoteFromApi } : prev
      })
      onJobUpdated?.()
    },
    [jobDetails, job, onJobUpdated],
  )

  // Load users when slideout opens with an assigned job so we can show assignee name (list/single-job APIs don't return first/last name)
  const assignedUserId = (jobDetails || job)?.assigned_user_id
  useEffect(() => {
    if (!isOpen || !job) return
    if (assignedUserId && users.length === 0) fetchUsers()
  }, [isOpen, job?.id, assignedUserId])

  // Fetch client email/phone when job has client_id but no contact on job
  useEffect(() => {
    const cid = (jobDetails || job)?.client_id
    const hasEmail = (jobDetails || job)?.client_email || (jobDetails || job)?.email || (jobDetails || job)?.client?.email
    const hasPhone = (jobDetails || job)?.client_phone || (jobDetails || job)?.phone || (jobDetails || job)?.client?.phone
    if (!cid || (hasEmail && hasPhone)) {
      setClientContact(null)
      return
    }
    let cancelled = false
    const run = async () => {
      try {
        const token = localStorage.getItem('token')
        const res = await fetch(apiUrl(`/clients/${cid}`), { headers: { Authorization: `Bearer ${token}` } })
        const data = await res.json()
        if (cancelled || !res.ok) return
        const c = data.client || data
        setClientContact({ email: c.email || undefined, phone: c.phone || undefined })
      } catch {
        if (!cancelled) setClientContact(null)
      }
    }
    run()
    return () => { cancelled = true }
  }, [(jobDetails || job)?.client_id, (jobDetails || job)?.client_email, (jobDetails || job)?.client_phone, (jobDetails || job)?.email, (jobDetails || job)?.phone])

  const handleCancelJob = async () => {
    if (jobDetails || job) {
      const jobData = jobDetails || job
      const jobDate = (jobData as any).scheduled_date
        ? new Date((jobData as any).scheduled_date + 'T00:00:00').toLocaleDateString('en-GB', {
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
          })
        : ''
      const timeFrom = (jobData as any).scheduled_time_from ? String((jobData as any).scheduled_time_from).substring(0, 5) : ''
      const timeTo = (jobData as any).scheduled_time_to ? String((jobData as any).scheduled_time_to).substring(0, 5) : ''
      let userName = 'Our team'
      try {
        const u = JSON.parse(localStorage.getItem('user') || '{}')
        if (u.first_name && u.last_name) {
          userName = `${u.first_name} ${u.last_name}`
        } else if (u.firstName && u.lastName) {
          userName = `${u.firstName} ${u.lastName}`
        }
      } catch {}

      const template = await getEmailTemplate('cancel_job', {
        clientName: `${clientFirstNameFromJob(jobData)} ${clientLastNameFromJob(jobData)}`.trim() || (jobData as any).client_name || '',
        clientFirstName: clientFirstNameFromJob(jobData),
        clientLastName: clientLastNameFromJob(jobData),
        jobDate: jobDate,
        jobTimeFrom: timeFrom,
        jobTimeTo: timeTo,
        jobAddress: (jobData as any).address || (jobData as any).personal_address || '',
        jobCity: (jobData as any).city || (jobData as any).personal_city || '',
        jobServices: Array.isArray((jobData as any).services)
          ? (jobData as any).services.map((s: any) => s.title || s.service_name || '').filter(Boolean).join(', ')
          : '',
        userName: userName,
        companyName: (jobData as any).company_name || '',
      })
      setCancelTemplate(template)
    }
    // Load fee policy so the cancel modal can offer charge / waive.
    // Default the charge checkbox ON whenever a fee is configured.
    try {
      const token = localStorage.getItem('token')
      const res = await fetch(apiUrl('/services/cancellation-fee'), {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      })
      const data = await res.json().catch(() => ({}))
      if (res.ok && data.cancellationFee) {
        const nextSettings = {
          enabled: !!data.cancellationFee.enabled,
          title: data.cancellationFee.title || 'Cancellation fee',
          price: Number(data.cancellationFee.price) || 0,
        }
        setCancellationFeeSettings(nextSettings)
        cancellationFeeSettingsRef.current = nextSettings
        const shouldOfferFee = nextSettings.enabled && nextSettings.price > 0
        setChargeCancellationFee(shouldOfferFee)
        chargeCancellationFeeRef.current = shouldOfferFee
      } else {
        setCancellationFeeSettings(null)
        cancellationFeeSettingsRef.current = null
        setChargeCancellationFee(true)
        chargeCancellationFeeRef.current = true
      }
    } catch {
      setCancellationFeeSettings(null)
      cancellationFeeSettingsRef.current = null
      setChargeCancellationFee(true)
      chargeCancellationFeeRef.current = true
    }
    setShowCancelModal(true)
  }

  const confirmCancelJob = async ({ notify, message, subject }: { notify: boolean, message: string, subject: string }) => {
    if (parseJobId(currentJob?.id) == null) return

    const feeSettings = cancellationFeeSettingsRef.current
    const chargeFee = !!(
      feeSettings?.enabled &&
      (feeSettings.price || 0) > 0 &&
      chargeCancellationFeeRef.current
    )

    try {
      setIsDeleting(true)
      const token = localStorage.getItem('token')
      const response = await fetch(apiUrl(`/jobs/${parseJobId(currentJob.id)}/status`), {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          status: 'cancelled',
          notify_customer: notify,
          notification_subject: notify ? subject : undefined,
          notification_message: notify ? message : undefined,
          charge_cancellation_fee: chargeFee,
        })
      })

      if (!response.ok) {
        const errorData = await response.json()
        throw new Error(errorData.error || 'Failed to cancel job')
      }

      onJobUpdated?.()
      onClose()
    } catch (error) {
      console.error('Error cancelling job:', error)
      alert('Failed to cancel job. Please try again.')
    } finally {
      setIsDeleting(false)
      setShowCancelModal(false)
    }
  }

  const handleDeleteJob = async () => {
    // Always materialize first if needed — the detach modal already showed
    // the user what's happening, so just complete the flow gracefully here.
    const jobId = await ensureRealJobId()
    if (jobId == null) return

    setShowDeleteModal(true)
  }

  const confirmDeleteJob = async () => {
    const jobId = parseJobId((jobDetails || job)?.id)
    if (jobId == null) return
    try {
      setIsDeleting(true)
      const token = localStorage.getItem('token')
      const response = await fetch(apiUrl(`/jobs/${jobId}`), {
        method: 'DELETE',
        headers: {
          'Authorization': `Bearer ${token}`
        }
      })

      if (!response.ok) {
        const errorData = await response.json()
        throw new Error(errorData.error || 'Failed to delete job')
      }

      setShowDeleteModal(false)
      onRemoveFromRound?.()
      onJobUpdated?.()
      onClose()
    } catch (error) {
      console.error('Error deleting job:', error)
      alert('Failed to delete job. Please try again.')
    } finally {
      setIsDeleting(false)
    }
  }

  // Inline edit for client email / phone in the slideout header. These are
  // stored on the client record (not the job), so changes apply across every
  // job the client has — that's intentional. The slideout is a fast path so
  // the user doesn't have to navigate to the client profile.
  const startEditClientField = (field: 'email' | 'phone') => {
    const cj = jobDetails || job
    const value =
      field === 'email'
        ? cj?.client_email || cj?.email || cj?.client?.email || clientContact?.email || ''
        : cj?.client_phone || cj?.phone || cj?.client?.phone || clientContact?.phone || ''
    setClientFieldDraft(String(value || ''))
    setEditingClientField(field)
  }

  const cancelEditClientField = () => {
    setEditingClientField(null)
    setClientFieldDraft('')
  }

  const saveClientField = async () => {
    const cj = jobDetails || job
    const field = editingClientField
    if (!cj?.client_id || !field) return
    const value = clientFieldDraft.trim()
    setClientFieldSaving(true)
    try {
      const token = localStorage.getItem('token')
      await fetch(apiUrl(`/clients/${cj.client_id}`), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ [field]: value || null }),
      })
      // Optimistic local update across both job + cached client contact so
      // the header reflects the change without needing a refetch.
      setJobDetails((prev: any) => {
        const base = prev || cj
        if (!base) return prev
        if (field === 'email') {
          return { ...base, client_email: value || null, email: value || null }
        }
        return { ...base, client_phone: value || null, phone: value || null }
      })
      setClientContact((prev) => ({
        email: field === 'email' ? value || undefined : prev?.email,
        phone: field === 'phone' ? value || undefined : prev?.phone,
      }))
      setEditingClientField(null)
      setClientFieldDraft('')
      onJobUpdated?.()
    } catch (e) {
      alert(e instanceof Error ? e.message : t('app.jobView.errSaveClient', 'Could not save'))
    } finally {
      setClientFieldSaving(false)
    }
  }

  const handleSaveAddress = async () => {
    const cj = jobDetails || job
    if (!cj?.client_id || !addrDraft.lat || !addrDraft.lng) return
    setAddrSaving(true)
    try {
      const token = localStorage.getItem('token')
      // Update client address + verified coordinates
      await fetch(apiUrl(`/clients/${cj.client_id}`), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
        body: JSON.stringify({
          address: addrDraft.address,
          zip_code: addrDraft.zip_code,
          city: addrDraft.city,
          lat: addrDraft.lat,
          lng: addrDraft.lng,
        }),
      })
      // Update job's cached coordinates for the route planner
      await fetch(apiUrl(`/jobs/${cj.id}/coordinates`), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
        body: JSON.stringify({ lat: addrDraft.lat, lng: addrDraft.lng }),
      })
      // Update local state immediately
      setJobDetails((prev: any) => ({
        ...(prev || cj),
        address: addrDraft.address,
        zip_code: addrDraft.zip_code,
        city: addrDraft.city,
        lat: addrDraft.lat,
        lng: addrDraft.lng,
      }))
      setEditingAddress(false)
      onJobUpdated?.()
    } catch (e) {
      console.error('Failed to save address', e)
    } finally {
      setAddrSaving(false)
    }
  }

  const currentJob = jobDetails || job
  const isCompleted = currentJob?.status === 'completed' || currentJob?.status === 'sub_completed'
  const isSubCompleted = currentJob?.status === 'sub_completed'
  const isProjectedJob = !!(currentJob?.is_projected || (typeof currentJob?.id === 'string' && currentJob.id.startsWith('subscription-')))
  const invoiceIdOnJob = typeof currentJob?.invoice_id === 'number' ? (currentJob.invoice_id as number) : null
  const isLocked = !!invoiceIdOnJob

  // Any edit on a subscription-generated (virtual) job instantly materializes
  // it into a real standalone job, then runs the user's action. Past visits
  // and future visits stay tied to the subscription as scheduled.
  // The header banner already explains this; no confirmation prompt.
  // The action receives the freshly materialized job id so callers that need
  // it right now (e.g. flagging "open the note for editing") don't have to
  // wait for React to flush stale `jobDetails`.
  const requestDetachOrRun = useCallback(
    async (action: (newJobId?: number) => Promise<void> | void) => {
      if (!isProjectedJob) {
        await action()
        return
      }
      const newId = await ensureRealJobId()
      if (newId == null) return
      await action(newId)
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isProjectedJob],
  )

  // Fetch invoice summary when job is linked to an invoice
  useEffect(() => {
    if (!invoiceIdOnJob) {
      setInvoiceSummary(null)
      return
    }
    let cancelled = false
    const run = async () => {
      try {
        const token = localStorage.getItem('token')
        const res = await fetch(apiUrl(`/invoices/${invoiceIdOnJob}`), {
          headers: { Authorization: `Bearer ${token}` },
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok || cancelled) return
        const inv = data.invoice || data
        if (!inv) return
        setInvoiceSummary({
          id: inv.id,
          status: inv.status,
          invoice_number: inv.invoice_number ?? null,
        })
      } catch {
        if (!cancelled) setInvoiceSummary(null)
      }
    }
    run()
    return () => {
      cancelled = true
    }
  }, [invoiceIdOnJob])

  // Pending automated email badges (footer); server returns sendAt — countdown updates client-side
  useEffect(() => {
    const jid = parseJobId(currentJob?.id)
    if (!isOpen || jid == null || isProjectedJob) {
      setAutomationBadges(null)
      return
    }
    let cancelled = false
    const run = () => {
      if (!cancelled) fetchAutomationBadges(jid)
    }
    run()
    const id = setInterval(run, 30000)
    return () => {
      cancelled = true
      clearInterval(id)
    }
  }, [isOpen, currentJob?.id, isProjectedJob, fetchAutomationBadges])

  useEffect(() => {
    if (!automationBadges?.pending?.length) return
    const id = setInterval(() => setAutomationBadgeTick((x) => x + 1), 1000)
    return () => clearInterval(id)
  }, [automationBadges?.pending?.length])

  // Derived job status for display (scheduled, completed, cancelled, sub completed, invoice draft, invoiced)
  const computeStatusMeta = () => {
    if (!currentJob) return null
    const baseStatus = (currentJob.status as string) || 'scheduled'
    const hasInvoice = !!invoiceIdOnJob

    if (hasInvoice) {
      const invStatus = invoiceSummary?.status || 'draft'
      if (invStatus === 'draft') {
        return {
          key: 'invoice-draft',
          label: 'Invoice draft',
          className: 'bg-purple-100 text-purple-800 border border-purple-200',
        }
      }
      return {
        key: 'invoiced',
        label: 'Invoiced',
        className: 'bg-blue-100 text-blue-800 border border-blue-200',
      }
    }

    if (baseStatus === 'deleted') {
      return {
        key: 'deleted',
        label: 'Deleted',
        className: 'bg-gray-200 text-gray-700 border border-gray-300',
      }
    }
    if (baseStatus === 'cancelled') {
      return {
        key: 'cancelled',
        label: 'Cancelled',
        className: 'bg-red-100 text-red-800 border border-red-200',
      }
    }
    if (isSubCompleted) {
      return {
        key: 'sub_completed',
        label: 'Sub completed',
        className: 'bg-amber-100 text-amber-800 border border-amber-200',
      }
    }
    if (baseStatus === 'completed') {
      return {
        key: 'completed',
        label: 'Completed',
        className: 'bg-emerald-100 text-emerald-800 border border-emerald-200',
      }
    }

    return {
      key: 'scheduled',
      label: 'Scheduled',
      className: 'bg-gray-100 text-gray-700 border border-gray-200',
    }
  }
  const statusMeta = computeStatusMeta()

  // Close options menu when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (showOptionsMenu && !(event.target as Element).closest('.options-menu')) {
        setShowOptionsMenu(false)
      }
    }

    if (showOptionsMenu) {
      document.addEventListener('mousedown', handleClickOutside)
      return () => document.removeEventListener('mousedown', handleClickOutside)
    }
  }, [showOptionsMenu])

  const getProjectedMeta = (): { subscriptionId: number; occurrence: number } | null => {
    const subId = typeof currentJob?.recurring_job_id === 'number' ? currentJob.recurring_job_id : null
    const occ = typeof currentJob?.recurring_occurrence === 'number' ? currentJob.recurring_occurrence : null
    if (subId && occ) return { subscriptionId: subId, occurrence: occ }

    // Fallback: parse virtual id format: subscription-<subId>-<occ>
    if (typeof currentJob?.id === 'string' && currentJob.id.startsWith('subscription-')) {
      const parts = currentJob.id.split('-')
      if (parts.length >= 3) {
        const parsedSubId = parseInt(parts[1], 10)
        const parsedOcc = parseInt(parts[2], 10)
        if (Number.isFinite(parsedSubId) && Number.isFinite(parsedOcc)) {
          return { subscriptionId: parsedSubId, occurrence: parsedOcc }
        }
      }
    }
    return null
  }

  const ensureRealJobId = async (): Promise<number | null> => {
    const parsed = parseJobId(currentJob?.id)
    if (parsed != null) return parsed

    if (!isProjectedJob) {
      alert('Invalid job id. Please refresh the page and try again.')
      return null
    }

    const meta = getProjectedMeta()
    if (!meta) {
      alert('Could not resolve this subscription occurrence. Please refresh the page and try again.')
      return null
    }

    try {
      const token = localStorage.getItem('token')
      const response = await fetch(
        apiUrl(`/subscriptions/${meta.subscriptionId}/occurrences/${meta.occurrence}/materialize`),
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            // create it on the computed date first; move/cancel/etc can happen after
            scheduled_date: currentJob?.scheduled_date || undefined
          })
        }
      )
      const data = await response.json().catch(() => ({}))
      if (!response.ok) {
        const msg = data.details
          ? `${data.error || 'Failed to create real job'}: ${data.details}`
          : (data.error || 'Failed to create real job')
        throw new Error(msg)
      }

      const jobId = data.jobId
      if (typeof jobId !== 'number') throw new Error('Invalid jobId returned from server')

      // Update local state so future actions are treated as real.
      if (jobDetails) {
        setJobDetails({
          ...jobDetails,
          id: jobId,
          is_projected: false,
          recurring_job_id: meta.subscriptionId,
          recurring_occurrence: meta.occurrence
        })
      } else {
        setJobDetails({
          ...(currentJob || {}),
          id: jobId,
          is_projected: false,
          recurring_job_id: meta.subscriptionId,
          recurring_occurrence: meta.occurrence
        })
      }

      // Refresh full details/logs now that it exists.
      if ((currentJob as any)?.client_id) {
        fetchJobDetails({ ...(currentJob || {}), id: jobId })
      } else {
        fetchJobLogs(jobId)
      }
      if (onJobUpdated) onJobUpdated()

      return jobId
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Unknown error'
      alert('Failed to create real job from subscription: ' + msg)
      return null
    }
  }

  const toggleCompletion = async () => {
    if (isLocked) {
      alert('This job is already part of an invoice and cannot be changed.')
      return
    }
    const jobId = await ensureRealJobId()
    if (!jobId) return
    try {
      const token = localStorage.getItem('token')
      const newStatus = isCompleted ? 'scheduled' : 'completed'

      const response = await fetch(apiUrl(`/jobs/${jobId}/status`), {
        method: 'PUT',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ status: newStatus })
      })

      const data = await response.json().catch(() => ({}))
      if (!response.ok) {
        throw new Error(data.error || 'Failed to update job status')
      }

      // Update local state
      if (jobDetails) {
        setJobDetails({ ...jobDetails, status: newStatus })
      }

      // Refresh logs so completion/uncompletion is visible
      fetchJobLogs(jobId)

      // Notify parent so calendar/list refreshes if needed
      if (onJobUpdated) {
        onJobUpdated()
      }
      requestGuidesRefresh()
    } catch (error) {
      console.error('Failed to toggle job completion:', error)
      alert('Failed to update job completion status')
    }
  }

  /** Forward action: complete remaining (non-cancelled) tasks — same as mobile Complete. */
  const completeJobForward = async () => {
    if (isLocked || primaryActionBusy) return
    setPrimaryActionBusy(true)
    try {
      const jobId = await ensureRealJobId()
      if (!jobId) return
      const token = localStorage.getItem('token')
      const response = await fetch(apiUrl(`/jobs/${jobId}/complete-remaining`), {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) {
        throw new Error(data.error || 'Failed to complete job')
      }
      // Refresh job + services quietly (avoid full-panel loading flash).
      try {
        const detailRes = await fetch(apiUrl(`/jobs/${jobId}`), {
          headers: { Authorization: `Bearer ${token}` },
        })
        const detailData = await detailRes.json().catch(() => ({}))
        if (detailRes.ok && detailData.job) {
          setJobDetails(detailData.job)
        } else if (data.job) {
          setJobDetails((prev: any) => ({ ...(prev || {}), ...data.job }))
        }
      } catch {
        if (data.job) setJobDetails((prev: any) => ({ ...(prev || {}), ...data.job }))
      }
      fetchJobLogs(jobId)
      onJobUpdated?.()
      requestGuidesRefresh()
    } catch (error) {
      console.error('Failed to complete job:', error)
      alert(error instanceof Error ? error.message : 'Failed to complete job')
    } finally {
      setPrimaryActionBusy(false)
    }
  }

  const openInvoiceForJob = (jobIdOverride?: number) => {
    if (invoiceIdOnJob) {
      const slug = companySlugFromRoute || ''
      const isDraft = String(invoiceSummary?.status || 'draft').toLowerCase() === 'draft'
      if (isDraft) {
        if (slug) router.push(`/${slug}/invoices/new?draft=${invoiceIdOnJob}`)
        else router.push(`/invoices/new?draft=${invoiceIdOnJob}`)
      } else if (slug) {
        router.push(`/${slug}/invoices/${invoiceIdOnJob}`)
      } else {
        router.push(`/invoices/${invoiceIdOnJob}`)
      }
      return
    }
    const jobId = jobIdOverride ?? parseJobId(currentJob?.id)
    if (jobId == null) return
    const slug = companySlugFromRoute || ''
    const clientId = currentJob?.client_id
    const qs = new URLSearchParams({ jobIds: String(jobId) })
    if (clientId != null) qs.set('clientId', String(clientId))
    if (slug) router.push(`/${slug}/invoices/new?${qs.toString()}`)
    else router.push(`/invoices/new?${qs.toString()}`)
  }

  type PrimaryAction =
    | { kind: 'complete'; label: string }
    | { kind: 'create_invoice'; label: string }
    | { kind: 'view_invoice'; label: string }
    | null

  const primaryAction: PrimaryAction = (() => {
    if (!currentJob) return null
    const base = String(currentJob.status || 'scheduled')
    if (base === 'cancelled' || base === 'deleted') return null
    if (invoiceIdOnJob) {
      return {
        kind: 'view_invoice',
        label: t('app.jobView.action.viewInvoice', 'View invoice'),
      }
    }
    if (isCompleted) {
      return {
        kind: 'create_invoice',
        label: t('app.jobView.action.createInvoice', 'Create invoice'),
      }
    }
    return {
      kind: 'complete',
      label: t('app.jobView.action.complete', 'Complete'),
    }
  })()

  const runPrimaryAction = () => {
    if (!primaryAction || primaryActionBusy) return
    if (primaryAction.kind === 'complete') {
      void requestDetachOrRun(() => completeJobForward())
      return
    }
    if (primaryAction.kind === 'create_invoice') {
      void requestDetachOrRun((newJobId) => {
        openInvoiceForJob(newJobId)
      })
      return
    }
    if (primaryAction.kind === 'view_invoice') {
      openInvoiceForJob()
    }
  }

  // Fetch subscription services for projected jobs
  const fetchProjectedJobDetails = async (jobData: any) => {
    if (!jobData?.recurring_job_id) {
      // No subscription ID, keep existing data
      return
    }

    try {
      setLoading(true)
      const token = localStorage.getItem('token')
      
      // Fetch subscription with services
      const subscriptionResponse = await fetch(apiUrl(`/clients/${jobData.client_id}/subscriptions`), {
        headers: {
          'Authorization': `Bearer ${token}`
        }
      })
      
      const subscriptionData = await subscriptionResponse.json()
      
      if (subscriptionResponse.ok && subscriptionData.subscriptions) {
        const subscription = subscriptionData.subscriptions.find((s: any) => s.id === jobData.recurring_job_id)
        
        if (subscription && subscription.services) {
          // Fetch assigned user info if we have assigned_user_id
          let assignedUserFirstName = ''
          let assignedUserLastName = ''
          
          if (jobData.assigned_user_id) {
            try {
              const usersResponse = await fetch(apiUrl('/users'), {
                headers: {
                  'Authorization': `Bearer ${token}`
                }
              })
              const usersData = await usersResponse.json()
              if (usersResponse.ok && usersData.users) {
                const assignedUser = usersData.users.find((u: any) => u.id === jobData.assigned_user_id)
                if (assignedUser) {
                  assignedUserFirstName = assignedUser.first_name || ''
                  assignedUserLastName = assignedUser.last_name || ''
                }
              }
            } catch (error) {
              console.error('Error fetching assigned user:', error)
            }
          }
          
          // Combine job data with subscription services
          setJobDetails({
            ...jobData,
            services: subscription.services.map((s: any) => ({
              service_id: s.service_id,
              title: s.title,
              custom_price: s.custom_price,
              custom_duration_minutes: s.custom_duration_minutes
            })),
            assigned_user_first_name: assignedUserFirstName || subscription.assigned_user_first_name || jobData.assigned_user_first_name || '',
            assigned_user_last_name: assignedUserLastName || subscription.assigned_user_last_name || jobData.assigned_user_last_name || ''
          })
        }
        // If subscription not found, keep existing data
      }
      // If fetch fails, keep existing data
    } catch (error) {
      console.error('Error fetching projected job details:', error)
      // On error, keep existing data
    } finally {
      setLoading(false)
    }
  }

  // Fetch users for assignee change
  const fetchUsers = async () => {
    try {
      const token = localStorage.getItem('token')
      const response = await fetch(apiUrl('/users'), {
        headers: { 'Authorization': `Bearer ${token}` }
      })
      const data = await response.json()
      if (response.ok) setUsers(data.users || [])
    } catch (error) {
      console.error('Error fetching users:', error)
    }
  }

  // Fetch job logs
  const fetchJobLogs = async (jobId: number | string) => {
    const nid = parseJobId(jobId)
    if (nid == null) return

    try {
      setLogsLoading(true)
      const token = localStorage.getItem('token')
      
      const response = await fetch(apiUrl(`/jobs/${nid}/logs`), {
        headers: {
          'Authorization': `Bearer ${token}`
        }
      })
      
      const data = await response.json()
      
      if (response.ok && data.logs) {
        setJobLogs(data.logs)
        fetchAutomationBadges(nid)
      }
    } catch (error) {
      console.error('Error fetching job logs:', error)
      setJobLogs([])
    } finally {
      setLogsLoading(false)
    }
  }

  const companyCurrency = getCountryRule(companyCountryCode).defaultCurrency

  const applyServicesPayload = useCallback((jobId: number, data: {
    services?: any[]
    total_price?: number
    total_duration?: number
    job?: any
  }) => {
    setJobDetails((prev: any) => {
      if (!prev || Number(prev.id) !== Number(jobId)) return prev
      return {
        ...prev,
        ...(data.job ? { status: data.job.status ?? prev.status, title: data.job.title ?? prev.title } : {}),
        services: data.services ?? prev.services,
        total_price: data.total_price ?? prev.total_price,
        total_duration: data.total_duration ?? prev.total_duration,
      }
    })
  }, [])

  const startEditingTasks = useCallback((servicesOverride?: any[]) => {
    const primary = jobDetails || job
    const services = servicesOverride ?? primary?.services ?? primary?.job_services ?? []
    setTaskDrafts(
      services.map((s: any) => ({
        key: s.id != null ? `id-${s.id}` : `tmp-${Math.random().toString(36).slice(2)}`,
        id: s.id,
        service_id: s.service_id ?? null,
        title: s.title || s.service_title || s.service_name || s.custom_title || 'Task',
        custom_price: Number(s.custom_price ?? s.price) || 0,
        custom_duration_minutes: Number(s.custom_duration_minutes ?? s.duration_minutes) || 0,
        quantity: Number(s.quantity) > 0 ? Number(s.quantity) : 1,
        status: s.status || (s.is_completed ? 'completed' : 'scheduled'),
      })),
    )
    setEditingTasks(true)
    setShowAddTaskPicker(false)
    setAddTaskSearch('')
    // Prefetch catalog for the add picker
    void (async () => {
      try {
        const token = localStorage.getItem('token')
        const res = await fetch(apiUrl('/services'), {
          headers: { Authorization: `Bearer ${token}` },
        })
        const data = await res.json().catch(() => ({}))
        if (res.ok) setCatalogServices(data.services || [])
      } catch {
        setCatalogServices([])
      }
    })()
  }, [jobDetails, job])

  const beginEditTasks = useCallback(async (newJobId?: number) => {
    // After materializing a projected job, reload lines so drafts use real job_services ids.
    if (newJobId != null) {
      try {
        const token = localStorage.getItem('token')
        const res = await fetch(apiUrl(`/jobs/${newJobId}`), {
          headers: { Authorization: `Bearer ${token}` },
        })
        const data = await res.json().catch(() => ({}))
        if (res.ok && data.job) {
          setJobDetails({
            ...data.job,
            services: data.job.services || [],
            total_price: data.job.total_price,
            total_duration: data.job.total_duration,
          })
          startEditingTasks(data.job.services || [])
          return
        }
      } catch { /* fall through */ }
    }
    startEditingTasks()
  }, [startEditingTasks])

  const cancelEditingTasks = useCallback(() => {
    setEditingTasks(false)
    setTaskDrafts([])
    setShowAddTaskPicker(false)
    setAddTaskSearch('')
  }, [])

  const updateTaskDraft = useCallback((
    key: string,
    field: 'title' | 'custom_price' | 'custom_duration_minutes' | 'quantity',
    value: string | number,
  ) => {
    setTaskDrafts((prev) =>
      prev.map((row) => (row.key === key ? { ...row, [field]: value } : row)),
    )
  }, [])

  const markTaskRemoved = useCallback((key: string) => {
    setTaskDrafts((prev) =>
      prev
        .map((row) => {
          if (row.key !== key) return row
          if (row.isNew) return null
          return { ...row, removed: true }
        })
        .filter(Boolean) as typeof prev,
    )
  }, [])

  const addCatalogTask = useCallback((svc: {
    id: number
    title: string
    price: number
    duration_minutes: number
    default_quantity?: number
    group_meta_fields?: string[] | null
  }) => {
    const meta = Array.isArray(svc.group_meta_fields) ? svc.group_meta_fields : ['price', 'duration']
    const hasQty = meta.includes('quantity')
    const qty = hasQty
      ? (Number(svc.default_quantity) > 0 ? Number(svc.default_quantity) : 1)
      : 1
    setTaskDrafts((prev) => [
      ...prev,
      {
        key: `new-${Date.now()}-${svc.id}`,
        service_id: svc.id,
        title: svc.title,
        custom_price: Number(svc.price) || 0,
        custom_duration_minutes: meta.includes('duration') ? (Number(svc.duration_minutes) || 0) : 0,
        quantity: qty,
        status: 'scheduled',
        isNew: true,
      },
    ])
    setShowAddTaskPicker(false)
    setAddTaskSearch('')
  }, [])

  const addCustomTask = useCallback(() => {
    setTaskDrafts((prev) => [
      ...prev,
      {
        key: `new-custom-${Date.now()}`,
        service_id: null,
        title: '',
        custom_price: 0,
        custom_duration_minutes: 30,
        quantity: 1,
        status: 'scheduled',
        isNew: true,
      },
    ])
    setShowAddTaskPicker(false)
    setAddTaskSearch('')
  }, [])

  const saveTaskEdits = useCallback(async () => {
    setSavingTasks(true)
    try {
      const jobId = await ensureRealJobId()
      if (!jobId) throw new Error('Could not open job for editing')

      const token = localStorage.getItem('token')
      const headers = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      }

      // Snapshot original lines to detect changes
      const original = (jobDetails?.services || job?.services || job?.job_services || []) as any[]
      const byId = new Map(original.map((s: any) => [Number(s.id), s]))

      let lastPayload: any = null

      for (const row of taskDrafts) {
        if (row.removed && row.id != null) {
          const res = await fetch(apiUrl(`/jobs/${jobId}/services/${row.id}`), {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${token}` },
          })
          const data = await res.json().catch(() => ({}))
          if (!res.ok) throw new Error(data.error || 'Failed to remove task')
          lastPayload = data
          continue
        }
        if (row.removed) continue

        if (row.isNew || row.id == null) {
          const title = String(row.title || '').trim()
          if (!title && !row.service_id) throw new Error('New tasks need a title')
          const body = row.service_id
            ? {
                service_id: row.service_id,
                custom_price: Number(row.custom_price) || 0,
                custom_duration_minutes: Number(row.custom_duration_minutes) || 0,
                quantity: Number(row.quantity) > 0 ? Number(row.quantity) : 1,
              }
            : {
                custom_title: title || 'Custom task',
                custom_price: Number(row.custom_price) || 0,
                custom_duration_minutes: Number(row.custom_duration_minutes) || 0,
                quantity: Number(row.quantity) > 0 ? Number(row.quantity) : 1,
              }
          const res = await fetch(apiUrl(`/jobs/${jobId}/services`), {
            method: 'POST',
            headers,
            body: JSON.stringify(body),
          })
          const data = await res.json().catch(() => ({}))
          if (!res.ok) throw new Error(data.error || 'Failed to add task')
          lastPayload = data
          continue
        }

        const prev = byId.get(Number(row.id))
        if (!prev) continue
        const prevPrice = Number(prev.custom_price ?? prev.price) || 0
        const prevDur = Number(prev.custom_duration_minutes ?? prev.duration_minutes) || 0
        const prevQty = Number(prev.quantity) > 0 ? Number(prev.quantity) : 1
        const nextPrice = Number(row.custom_price) || 0
        const nextDur = Number(row.custom_duration_minutes) || 0
        const nextQty = Number(row.quantity) > 0 ? Number(row.quantity) : 1
        const titleChanged =
          !row.service_id
          && String(row.title || '').trim() !== String(prev.custom_title || prev.title || prev.service_name || '').trim()

        if (
          prevPrice === nextPrice
          && prevDur === nextDur
          && prevQty === nextQty
          && !titleChanged
        ) continue

        const body: Record<string, unknown> = {
          custom_price: nextPrice,
          custom_duration_minutes: nextDur,
          quantity: nextQty,
        }
        if (titleChanged) body.custom_title = String(row.title || '').trim()

        const res = await fetch(apiUrl(`/jobs/${jobId}/services/${row.id}`), {
          method: 'PATCH',
          headers,
          body: JSON.stringify(body),
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(data.error || 'Failed to update task')
        lastPayload = data
      }

      if (lastPayload?.services) {
        applyServicesPayload(jobId, lastPayload)
      } else {
        // No changes persisted — still refresh from server for safety
        const res = await fetch(apiUrl(`/jobs/${jobId}`), {
          headers: { Authorization: `Bearer ${token}` },
        })
        const data = await res.json().catch(() => ({}))
        if (res.ok && data.job) {
          setJobDetails((prev: any) => ({
            ...(prev || {}),
            ...data.job,
            services: data.job.services || prev?.services,
            total_price: data.job.total_price ?? prev?.total_price,
            total_duration: data.job.total_duration ?? prev?.total_duration,
          }))
        }
      }

      fetchJobLogs(jobId)
      onJobUpdated?.({ jobId })
      setEditingTasks(false)
      setTaskDrafts([])
      setShowAddTaskPicker(false)
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Failed to save tasks')
    } finally {
      setSavingTasks(false)
    }
  }, [ensureRealJobId, jobDetails, job, taskDrafts, applyServicesPayload, onJobUpdated])


  // Helper function to update time template
  const updateTimeTemplate = async (newTimeFrom: string, newTimeTo: string, isRange: boolean) => {
    if (!(jobDetails || job)) return

    const jobData = jobDetails || job
    const oldTimeFrom = jobData.scheduled_time_from ? String(jobData.scheduled_time_from).substring(0, 5) : ''
    const oldTimeTo = jobData.scheduled_time_to ? String(jobData.scheduled_time_to).substring(0, 5) : ''

    // Use "Not set" when there was no previous time
    const oldTimeFromDisplay = oldTimeFrom || 'Not set'
    const oldTimeToDisplay = oldTimeTo || 'Not set'
    const oldTime = oldTimeFrom && oldTimeTo ? `${oldTimeFrom} - ${oldTimeTo}` : (oldTimeFrom || oldTimeTo || 'Not set')
    const newTime = newTimeFrom && newTimeTo ? `${newTimeFrom} - ${newTimeTo}` : (newTimeFrom || newTimeTo || 'Not set')

    const jobDate = (jobData as any).scheduled_date
      ? new Date((jobData as any).scheduled_date + 'T00:00:00').toLocaleDateString('en-GB', {
          day: '2-digit', month: '2-digit', year: 'numeric',
        })
      : ''

    let userName = 'Our team'
    try {
      const u = JSON.parse(localStorage.getItem('user') || '{}')
      if (u.first_name && u.last_name) userName = `${u.first_name} ${u.last_name}`
      else if (u.firstName && u.lastName) userName = `${u.firstName} ${u.lastName}`
    } catch {}

    const template = await getEmailTemplate('change_time', {
      clientName: `${clientFirstNameFromJob(jobData)} ${clientLastNameFromJob(jobData)}`.trim() || (jobData as any).client_name || '',
      clientFirstName: clientFirstNameFromJob(jobData),
      clientLastName: clientLastNameFromJob(jobData),
      jobDate,
      jobTime: oldTime,
      jobOldTime: oldTime,
      jobNewTime: newTime,
      jobTimeFrom: oldTimeFromDisplay,
      jobTimeTo: oldTimeToDisplay,
      jobOldTimeFrom: oldTimeFromDisplay,
      jobOldTimeTo: oldTimeToDisplay,
      jobNewTimeFrom: newTimeFrom || 'Not set',
      jobNewTimeTo: newTimeTo || 'Not set',
      userName,
      companyName: (jobData as any).company_name || '',
    })

    setTimeTemplate(template)
  }

  // Open time modal
  const openTimeModal = async () => {
    const initialTimeFrom = (jobDetails || job)?.scheduled_time_from ? String((jobDetails || job).scheduled_time_from).substring(0,5) : ''
    const initialTimeTo = (jobDetails || job)?.scheduled_time_to ? String((jobDetails || job).scheduled_time_to).substring(0,5) : ''
    setPendingTimeFrom(initialTimeFrom)
    setPendingTimeTo(initialTimeTo)
    setIsTimeRangeEdit(!!((jobDetails || job)?.scheduled_time_to))
    
    // Fetch email template with initial values
    if (jobDetails || job) {
      await updateTimeTemplate(initialTimeFrom, initialTimeTo, !!initialTimeTo)
    }
    
    setShowTimeModal(true)
  }

  const handleConfirmTime = async ({ notify, message, subject }: { notify: boolean, message: string, subject: string }) => {
    const jobId = await ensureRealJobId()
    if (!jobId) return
    try {
      const token = localStorage.getItem('token')
      let finalMessage = message
      if (notify && (!finalMessage || !finalMessage.trim())) {
        const oldRange = formatTimeRange((jobDetails || job)?.scheduled_time_from, (jobDetails || job)?.scheduled_time_to) || 'unspecified'
        const newRange = ((pendingTimeFrom || pendingTimeTo) ? (pendingTimeFrom && pendingTimeTo ? `${pendingTimeFrom} - ${pendingTimeTo}` : (pendingTimeFrom || pendingTimeTo)) : 'unspecified')
        let userName = 'Our team'
        try {
          const u = JSON.parse(localStorage.getItem('user') || '{}')
          if (u.firstName && u.lastName) userName = `${u.firstName} ${u.lastName}`
        } catch {}
        finalMessage = `Dear ${clientFirstNameFromJob(jobDetails || job) || 'customer'},\n\nI wanted to let you know that the time of your appointment has been updated.\n\nPreviously: ${oldRange}\nNew time: ${newRange}\n\nIf the new time does not suit you, please reply and we will arrange another time.\n\nKind regards,\n${userName}`
      }
      const response = await fetch(apiUrl(`/jobs/${jobId}/time`), {
        method: 'PUT',
        headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scheduled_time_from: pendingTimeFrom || null,
          scheduled_time_to: pendingTimeTo || null,
          notifyCustomer: notify,
          notification_message: notify ? finalMessage : undefined,
          notification_subject: notify ? (subject || `Appointment time updated`) : undefined
        })
      })
      if (!response.ok) {
        const err = await response.json().catch(() => ({}))
        throw new Error(err.details || err.error || 'Failed to update time')
      }
      if (jobDetails) {
        setJobDetails({ ...jobDetails, scheduled_time_from: pendingTimeFrom || null, scheduled_time_to: pendingTimeTo || null })
      }
      fetchJobLogs(jobId)
      setShowTimeModal(false)
      if (onJobUpdated) onJobUpdated()
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Unknown error'
      alert('Failed to update time: ' + msg)
    }
  }

  // Open assignee modal
  const openAssigneeModal = async () => {
    setPendingAssignee((jobDetails || job)?.assigned_user_id || '')
    
    // Fetch email template
    if (jobDetails || job) {
      const jobData = jobDetails || job
      const oldEmployeeName = (jobData as any).assigned_user_first_name && (jobData as any).assigned_user_last_name
        ? `${(jobData as any).assigned_user_first_name} ${(jobData as any).assigned_user_last_name}`
        : 'our team member'
      
      // New employee will be selected by user, but we can prepare template
      // We'll update it when user selects
      let userName = 'Our team'
      try {
        const u = JSON.parse(localStorage.getItem('user') || '{}')
        if (u.first_name && u.last_name) {
          userName = `${u.first_name} ${u.last_name}`
        } else if (u.firstName && u.lastName) {
          userName = `${u.firstName} ${u.lastName}`
        }
      } catch {}
      
      const template = await getEmailTemplate('change_employee', {
        clientName: `${clientFirstNameFromJob(jobData)} ${clientLastNameFromJob(jobData)}`.trim() || (jobData as any).client_name || '',
        clientFirstName: clientFirstNameFromJob(jobData),
        clientLastName: clientLastNameFromJob(jobData),
        employeeName: oldEmployeeName,
        employeeOldName: oldEmployeeName,
        employeeNewName: 'another team member', // Will be updated when user selects
        userName: userName,
        companyName: (jobData as any).company_name || ''
      })
      
      setAssigneeTemplate(template)
    }
    
    setShowAssigneeModal(true)
    if (users.length === 0) fetchUsers()
  }

  const handleConfirmAssignee = async ({ notify, message, subject }: { notify: boolean, message: string, subject: string }) => {
    const jobId = await ensureRealJobId()
    if (!jobId || pendingAssignee === '') return
    const newUserId = Number(pendingAssignee)

    if (deferAssigneeToParent && onAssigneeChange) {
      // Route planner: don't call API; parent will persist on Save & apply
      const selectedUser = users.find(u => u.id === pendingAssignee)
      if (jobDetails) {
        setJobDetails({
          ...jobDetails,
          assigned_user_id: newUserId,
          assigned_user_first_name: selectedUser?.first_name || jobDetails.assigned_user_first_name,
          assigned_user_last_name: selectedUser?.last_name || jobDetails.assigned_user_last_name
        })
      }
      setShowAssigneeModal(false)
      onAssigneeChange(jobId, newUserId)
      return
    }

    try {
      const token = localStorage.getItem('token')
      let finalMessage = message
      if (notify && (!finalMessage || !finalMessage.trim())) {
        const selectedUser = users.find(u => u.id === pendingAssignee)
        const oldPerson = `${(jobDetails || job)?.assigned_user_first_name || ''} ${(jobDetails || job)?.assigned_user_last_name || ''}`.trim() || 'our team member'
        const newPerson = selectedUser ? `${selectedUser.first_name} ${selectedUser.last_name}` : 'another team member'
        let userName = 'Our team'
        try {
          const u = JSON.parse(localStorage.getItem('user') || '{}')
          if (u.firstName && u.lastName) userName = `${u.firstName} ${u.lastName}`
        } catch {}
        finalMessage = `Dear ${clientFirstNameFromJob(jobDetails || job) || 'customer'},\n\nI wanted to inform you that your appointment will be handled by a different team member.\n\nPreviously: ${oldPerson}\nNew: ${newPerson}\n\nIf you have any questions, feel free to reply to this email.\n\nKind regards,\n${userName}`
      }
      const response = await fetch(apiUrl(`/jobs/${jobId}/assignee`), {
        method: 'PUT',
        headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          assigned_user_id: pendingAssignee,
          notifyCustomer: notify,
          notification_message: notify ? finalMessage : undefined,
          notification_subject: notify ? (subject || `Appointment contact updated`) : undefined
        })
      })
      if (!response.ok) {
        const err = await response.json().catch(() => ({}))
        throw new Error(err.details || err.error || 'Failed to update assignee')
      }
      const selectedUser = users.find(u => u.id === pendingAssignee)
      if (jobDetails) {
        setJobDetails({
          ...jobDetails,
          assigned_user_id: pendingAssignee,
          assigned_user_first_name: selectedUser?.first_name || jobDetails.assigned_user_first_name,
          assigned_user_last_name: selectedUser?.last_name || jobDetails.assigned_user_last_name
        })
      }
      fetchJobLogs(jobId)
      setShowAssigneeModal(false)
      if (onJobUpdated) onJobUpdated()
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Unknown error'
      alert('Failed to update assignee: ' + msg)
    }
  }

  // Fetch job details for real jobs (use GET /jobs/:id to get full job with service statuses)
  const fetchJobDetails = async (jobData: any) => {
    const nid = parseJobId(jobData?.id)
    if (nid == null) return

    try {
      setLoading(true)
      const token = localStorage.getItem('token')
      const response = await fetch(apiUrl(`/jobs/${nid}`), {
        headers: { Authorization: `Bearer ${token}` },
      })
      const data = await response.json()

      if (response.ok && data.job) {
        setJobDetails((prev: any) => {
          const next = data.job
          const prevNote =
            typeof prev?.note === 'string' ? prev.note.trim() : ''
          const nextNote =
            typeof next?.note === 'string' ? next.note.trim() : ''
          if (prevNote && !nextNote) {
            return { ...next, note: prev.note }
          }
          return next
        })
        fetchAutomationBadges(nid)
        fetchJobLogs(data.job.id ?? nid)
      }
    } catch (error) {
      console.error('Failed to fetch job details', error)
    } finally {
      setLoading(false)
    }
  }

  // Initialize job details when modal opens
  useEffect(() => {
    if (isOpen && job) {
      // Always initialize with the job prop first, so we have data to display
      const initialJobData = {
        ...job,
        services: job.services || [],
        assigned_user_first_name: job.assigned_user_first_name || '',
        assigned_user_last_name: job.assigned_user_last_name || ''
      }
      setJobDetails(initialJobData)
      
      // Check if this is a projected job (from subscriptions)
      const isProjectedJob = job.is_projected || (typeof job.id === 'string' && job.id.startsWith('subscription-'))
      
      if (isProjectedJob) {
        // Don't eagerly materialize on open — the user needs to see the
        // "From a subscription" banner first. Materialization now happens
        // lazily on the first actual edit (handled by requestDetachOrRun).
        fetchProjectedJobDetails(initialJobData)
      } else if (parseJobId(job.id) != null) {
        // For real jobs, fetch full details with service statuses from GET /jobs/:id (id may be string from list API)
        fetchJobDetails(initialJobData)
      } else {
        setLoading(false)
      }
    } else if (!isOpen) {
      // Reset when closed
      setJobDetails(null)
      setSiblingDetailsById({})
      setJobLogs([])
      setLoading(false)
      setLogsLoading(false)
      setRouteArrivalEst(null)
    }
  }, [
    isOpen,
    job?.id,
    job?.is_projected,
    job?.recurring_job_id,
    job?.recurring_occurrence,
    job?.scheduled_date
  ])

  // Load each merged sibling's services so the Tasks tab can list every job
  // at this stop (no header banner).
  useEffect(() => {
    if (!isOpen || !Array.isArray(visitSiblings) || visitSiblings.length === 0) {
      setSiblingDetailsById({})
      return
    }
    let cancelled = false
    const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null
    ;(async () => {
      const next: Record<string, any> = {}
      await Promise.all(
        visitSiblings.map(async (sib) => {
          const key = String(sib?.id ?? '')
          if (!key) return
          try {
            const res = await fetch(apiUrl(`/jobs/${encodeURIComponent(String(sib.id))}`), {
              headers: token ? { Authorization: `Bearer ${token}` } : {},
            })
            const data = await res.json().catch(() => ({}))
            if (res.ok && data?.job) {
              next[key] = data.job
            } else {
              next[key] = { ...sib, services: sib.services || [] }
            }
          } catch {
            next[key] = { ...sib, services: sib.services || [] }
          }
        }),
      )
      if (!cancelled) setSiblingDetailsById(next)
    })()
    return () => {
      cancelled = true
    }
  }, [
    isOpen,
    // Re-fetch when the sibling set changes (ids), not on unrelated list churn.
    Array.isArray(visitSiblings)
      ? visitSiblings.map((s) => String(s?.id ?? '')).join(',')
      : '',
  ])

  // Route-based arrival estimate from planned package order + drive legs + prior durations.
  useEffect(() => {
    if (!isOpen || !job) {
      setRouteArrivalEst(null)
      return
    }
    const current = jobDetails || job
    const dateStr = current?.scheduled_date ? String(current.scheduled_date).slice(0, 10) : null
    const userId = current?.assigned_user_id != null ? Number(current.assigned_user_id) : null
    if (!dateStr || userId == null || !Number.isFinite(userId)) {
      setRouteArrivalEst(null)
      return
    }

    let cancelled = false
    const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null
    const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {}

    ;(async () => {
      try {
        const [routesRes, hoursRes, jobsRes] = await Promise.all([
          fetch(apiUrl(`/daily-routes?start_date=${dateStr}&end_date=${dateStr}`), { headers }),
          fetch(apiUrl(`/work-hours/${userId}`), { headers }),
          fetch(apiUrl(`/jobs?start_date=${dateStr}&end_date=${dateStr}`), { headers }),
        ])

        const routesData = routesRes.ok ? await routesRes.json().catch(() => null) : null
        const hoursData = hoursRes.ok ? await hoursRes.json().catch(() => null) : null
        const jobsData = jobsRes.ok ? await jobsRes.json().catch(() => null) : null
        if (cancelled) return

        const dayIndex = weekdayIndexFromDateStr(dateStr)
        const dayStart = workDayStartFromHours(hoursData?.workHours, dayIndex)

        const routeRow = (routesData?.routes || []).find((r: any) => {
          if (Number(r.user_id) !== userId) return false
          if (String(r.scheduled_date).slice(0, 10) !== dateStr) return false
          const ids = parsePgIdArray(r.job_ids)
          return ids.some((id) => String(id) === String(current.id))
        }) || (routesData?.routes || []).find((r: any) => {
          if (Number(r.user_id) !== userId) return false
          return String(r.scheduled_date).slice(0, 10) === dateStr
        })
        const routeJobIds = routeRow ? parsePgIdArray(routeRow.job_ids) : null
        const routeLegMinutes = routeRow ? parsePgNumberArray(routeRow.leg_minutes) : null

        const dayJobs = ((jobsData?.jobs || []) as any[]).filter((j) => {
          if (Number(j.assigned_user_id) !== userId) return false
          if (j.status === 'cancelled' || j.status === 'deleted') return false
          const jd = j.scheduled_date ? String(j.scheduled_date).slice(0, 10) : ''
          return jd === dateStr
        })

        const est = estimateArrivalForJob({
          job: current,
          dayJobs,
          dayStart,
          routeJobIds,
          routeLegMinutes,
        })
        if (!cancelled) setRouteArrivalEst(est)
      } catch {
        if (!cancelled) setRouteArrivalEst(null)
      }
    })()

    return () => {
      cancelled = true
    }
  }, [
    isOpen,
    job?.id,
    jobDetails?.scheduled_date,
    jobDetails?.assigned_user_id,
    jobDetails?.estimated_duration,
    job?.scheduled_date,
    job?.assigned_user_id,
  ])

  const formatDate = (dateString: string) => {
    if (!dateString) return 'No date'
    const date = new Date(dateString + 'T00:00:00')
    return date.toLocaleDateString('en-US', { 
      month: 'short',
      day: 'numeric',
      year: 'numeric'
    })
  }

  const formatTime = (timeString: string) => {
    if (!timeString) return null
    // Remove seconds if present (e.g., "18:00:00" -> "18:00")
    return timeString.substring(0, 5)
  }

  const formatTimeRange = (fromTime: string, toTime: string) => {
    if (!fromTime && !toTime) return null
    if (!fromTime) return formatTime(toTime)
    if (!toTime) return formatTime(fromTime)
    return `${formatTime(fromTime)} - ${formatTime(toTime)}`
  }

  // Address: "88 Innovation Blvd" or "88 Innovation Blvd • 2400 København" to match design
  const formatAddress = (job: any) => {
    const addr = job.address || job.personal_address
    const zipCity = [job.zip_code || job.personal_zip_code, job.city || job.personal_city].filter(Boolean).join(' ')
    const parts: string[] = []
    if (addr) parts.push(addr)
    if (zipCity) parts.push(zipCity)
    return parts.join(' • ') || 'No address'
  }

  const formatFullDate = (dateString: string) => {
    if (!dateString) return 'No date'
    const d = new Date(dateString + 'T00:00:00')
    return d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
  }

  const formatDuration = (minutes: number) => {
    if (!minutes) return '0m'
    const hours = Math.floor(minutes / 60)
    const mins = minutes % 60
    if (hours > 0) {
      return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`
    }
    return `${mins}m`
  }

  const formatPrice = (price: number) => formatMoney(price || 0, companyCountryCode)

  const formatLogTime = (dateString: string) => {
    const date = new Date(dateString)
    return date.toLocaleTimeString('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    })
  }

  const formatLogDateTime = (dateString: string) => {
    const date = new Date(dateString)
    const time = date.toLocaleTimeString('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    })
    const dateFormatted = date.toLocaleDateString('en-GB', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric'
    })
    return `${time} - ${dateFormatted}`
  }

  const getUserDisplayName = (log: JobLog) => {
    if (log.first_name && log.last_name) {
      return `${log.first_name} ${log.last_name}`
    }
    return 'System'
  }

  const handleDateChange = async (newDate: string) => {
    const currentDate = (jobDetails || job)?.scheduled_date
    setPendingNewDate(newDate || currentDate || '')
    
    // Fetch email template
    if (jobDetails || job) {
      const jobData = jobDetails || job
      const oldDate = new Date((jobData as any).scheduled_date + 'T00:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' })
      const newDateFormatted = new Date((newDate || currentDate || '') + 'T00:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' })
      
      let userName = 'Our team'
      try {
        const u = JSON.parse(localStorage.getItem('user') || '{}')
        if (u.first_name && u.last_name) {
          userName = `${u.first_name} ${u.last_name}`
        } else if (u.firstName && u.lastName) {
          userName = `${u.firstName} ${u.lastName}`
        }
      } catch {}
      
      const tf = (jobData as any).scheduled_time_from ? String((jobData as any).scheduled_time_from).substring(0, 5) : ''
      const tt = (jobData as any).scheduled_time_to ? String((jobData as any).scheduled_time_to).substring(0, 5) : ''
      const template = await getEmailTemplate('change_date', {
        clientName: `${clientFirstNameFromJob(jobData)} ${clientLastNameFromJob(jobData)}`.trim() || (jobData as any).client_name || '',
        clientFirstName: clientFirstNameFromJob(jobData),
        clientLastName: clientLastNameFromJob(jobData),
        jobDate: oldDate,
        jobOldDate: oldDate,
        jobNewDate: newDateFormatted,
        jobTimeFrom: tf,
        jobTimeTo: tt,
        jobTimeRange: tf && tt ? `${tf} - ${tt}` : tf || tt || '',
        userName: userName,
        companyName: (jobData as any).company_name || ''
      })
      
      setMoveTemplate(template)
    }
    
    setShowMoveModal(true)
  }

  const handleConfirmMove = async (opts: { notify: boolean, subject: string, message: string, email?: string }) => {
    const { notify, subject, message, email: notificationEmail } = opts
    // Get newDate from pendingNewDate state (set when date input changes)
    const newDate = pendingNewDate || (jobDetails || job)?.scheduled_date
    const jobId = await ensureRealJobId()
    if (!newDate || !jobId) return

    try {
      const token = localStorage.getItem('token')
      const response = await fetch(apiUrl(`/jobs/${jobId}/move`), {
        method: 'PUT',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ 
          new_date: newDate,
          notify_customer: notify,
          notification_message: notify ? message : null,
          notification_subject: notify ? subject : null,
          notification_email: notify && notificationEmail ? notificationEmail : null
        })
      })

      if (response.ok) {
        // Update local state
        if (jobDetails) {
          setJobDetails({ ...jobDetails, scheduled_date: newDate })
        }
        // Refresh logs to show the move entry
        fetchJobLogs(jobId)
        setShowMoveModal(false)
        setPendingNewDate(null)
        // Notify parent to refresh jobs list
        if (onJobUpdated) {
          onJobUpdated({ jobId, scheduledDate: newDate })
        }
      } else {
        let errorMessage = 'Unknown error'
        try {
          const errorData = await response.json()
          errorMessage = errorData.error || errorData.details || errorMessage
        } catch (e) {
          errorMessage = `HTTP ${response.status}: ${response.statusText}`
        }
        console.error('Failed to move job:', errorMessage)
        alert('Failed to move job: ' + errorMessage)
      }
    } catch (error: unknown) {
      console.error('Error moving job:', error)
      const errorMessage = error instanceof Error ? error.message : 'Unknown error'
      console.error('Error details:', {
        message: errorMessage,
        stack: error instanceof Error ? error.stack : undefined
      })
      alert('Network error: Failed to move job - ' + (errorMessage || 'Check console for details'))
    }
  }

  if (!isOpen) return null

  const cj: any = jobDetails || job
  const dateLocale = locale === 'da' ? 'da-DK' : 'en-GB'
  const realJobId = parseJobId(currentJob?.id)
  const clientName =
    [cj?.first_name || cj?.name, cj?.last_name].filter(Boolean).join(' ') || t('app.jobView.unknownClient')
  const clientPhone: string = cj?.client_phone || cj?.phone || cj?.client?.phone || clientContact?.phone || ''
  const clientEmail: string = cj?.client_email || cj?.email || cj?.client?.email || clientContact?.email || ''
  const hasAddress = !!cj && !!(cj.address || cj.personal_address || cj.zip_code || cj.city || cj.personal_city)
  const addressText = hasAddress ? formatAddress(cj) : ''
  const mapsHref =
    cj?.lat != null && cj?.lng != null
      ? `https://www.google.com/maps/dir/?api=1&destination=${cj.lat},${cj.lng}`
      : hasAddress
        ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(addressText.replace(' • ', ', '))}`
        : null
  const agreedTime = formatTimeRange(cj?.scheduled_time_from, cj?.scheduled_time_to)
  const isCancelledJob = String(cj?.status || '') === 'cancelled'
  const assigneeName = (() => {
    const first = cj?.assigned_user_first_name
    const last = cj?.assigned_user_last_name
    if (first || last) return `${first || ''} ${last || ''}`.trim()
    const aid = cj?.assigned_user_id
    if (aid && users.length > 0) {
      const u = users.find((x: any) => Number(x.id) === Number(aid))
      if (u) return `${u.first_name || ''} ${u.last_name || ''}`.trim()
    }
    return ''
  })()
  const initials = (name: string) =>
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase())
      .join('')
  const scheduledDay = cj?.scheduled_date ? String(cj.scheduled_date).slice(0, 10) : ''
  const relativeDay = (d: string) => {
    const a = new Date(`${d}T00:00:00`)
    const today = new Date()
    today.setHours(0, 0, 0, 0)
    const diff = Math.round((a.getTime() - today.getTime()) / 86400000)
    if (diff === 0) return t('app.jobView.today', 'Today')
    if (diff === 1) return t('app.jobView.tomorrow', 'Tomorrow')
    if (diff === -1) return t('app.jobView.yesterday', 'Yesterday')
    if (diff > 1) return t('app.jobView.inDays', 'In {n} days').replace('{n}', String(diff))
    return t('app.jobView.daysAgo', '{n} days ago').replace('{n}', String(-diff))
  }
  const formatLogWhen = (s: string) => {
    const d = new Date(s)
    const time = d.toLocaleTimeString(dateLocale, { hour: '2-digit', minute: '2-digit', hour12: false })
    if (d.toDateString() === new Date().toDateString()) return time
    return `${d.toLocaleDateString(dateLocale, { day: 'numeric', month: 'short' })} · ${time}`
  }
  const quickAction = (
    href: string | null,
    Icon: React.ComponentType<{ className?: string }>,
    label: string,
    external = false,
  ) =>
    href ? (
      <a
        href={href}
        target={external ? '_blank' : undefined}
        rel={external ? 'noopener noreferrer' : undefined}
        className="flex flex-col items-center gap-1 rounded-lg bg-gray-50 py-2.5 text-xs font-medium text-gray-700 ring-1 ring-inset ring-gray-200/70 transition-colors hover:bg-gray-100 active:bg-gray-200/70"
      >
        <Icon className="h-5 w-5 text-gray-600" />
        {label}
      </a>
    ) : (
      <span
        aria-disabled
        className="flex flex-col items-center gap-1 rounded-lg bg-gray-50 py-2.5 text-xs font-medium text-gray-400 ring-1 ring-inset ring-gray-200/50"
      >
        <Icon className="h-5 w-5 text-gray-300" />
        {label}
      </span>
    )
  const contactField = (field: 'email' | 'phone', value: string, Icon: React.ComponentType<{ className?: string }>) =>
    editingClientField === field ? (
      <input
        autoFocus
        type={field === 'email' ? 'email' : 'tel'}
        value={clientFieldDraft}
        onChange={(e) => setClientFieldDraft(e.target.value)}
        onBlur={saveClientField}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            void saveClientField()
          }
          if (e.key === 'Escape') cancelEditClientField()
        }}
        disabled={clientFieldSaving}
        placeholder={
          field === 'email'
            ? t('app.jobView.emailPlaceholder', 'email@example.com')
            : t('app.jobView.phonePlaceholder', '+45 12 34 56 78')
        }
        className="h-8 min-w-0 flex-1 rounded-md border border-gray-300 bg-white px-2 text-base text-gray-900 focus:border-gray-500 focus:outline-none sm:text-sm"
      />
    ) : (
      <button
        type="button"
        onClick={() => startEditClientField(field)}
        className="inline-flex min-w-0 items-center gap-1.5 rounded-md py-0.5 text-left text-sm text-gray-600 hover:text-gray-900"
        title={field === 'email' ? t('app.jobView.editEmailTitle', 'Click to edit email') : t('app.jobView.editPhoneTitle', 'Click to edit phone')}
      >
        <Icon className="h-4 w-4 flex-shrink-0 text-gray-400" />
        {value ? (
          <span className="truncate">{value}</span>
        ) : (
          <span className="text-gray-400">
            {field === 'email' ? t('app.jobView.addEmail', 'Add email') : t('app.jobView.addPhone', 'Add phone')}
          </span>
        )}
      </button>
    )
  const pickAssignee = async (newAssigneeId: number) => {
    setPendingAssignee(newAssigneeId)
    if (!cj) return
    const oldEmployeeName =
      cj.assigned_user_first_name && cj.assigned_user_last_name
        ? `${cj.assigned_user_first_name} ${cj.assigned_user_last_name}`
        : 'our team member'
    const sel = users.find((u) => u.id === newAssigneeId)
    const newEmployeeName = sel ? `${sel.first_name} ${sel.last_name}` : 'another team member'
    let userName = 'Our team'
    try {
      const u = JSON.parse(localStorage.getItem('user') || '{}')
      if (u.first_name && u.last_name) userName = `${u.first_name} ${u.last_name}`
      else if (u.firstName && u.lastName) userName = `${u.firstName} ${u.lastName}`
    } catch {}
    const template = await getEmailTemplate('change_employee', {
      clientName: `${clientFirstNameFromJob(cj)} ${clientLastNameFromJob(cj)}`.trim() || 'Customer',
      clientFirstName: clientFirstNameFromJob(cj),
      clientLastName: clientLastNameFromJob(cj),
      employeeName: newEmployeeName,
      employeeOldName: oldEmployeeName,
      employeeNewName: newEmployeeName,
      userName,
      companyName: cj.company_name || '',
    })
    setAssigneeTemplate(template)
  }
  const menuItem =
    'flex w-full items-center gap-3 rounded-md px-3 py-3 text-left text-[15px] text-gray-800 hover:bg-gray-50 disabled:opacity-40 sm:py-2 sm:text-sm'

  return (
    <>
      <div
        className={`fixed inset-0 z-40 bg-black/40 transition-opacity duration-300 ${slideEntered ? 'opacity-100' : 'opacity-0'}`}
        onClick={onClose}
      />

      <div
        className={`fixed right-0 top-0 z-50 flex h-full w-full flex-col overflow-hidden bg-white shadow-2xl transition-transform duration-300 ease-out sm:max-w-[min(520px,85vw)] ${
          slideEntered ? 'translate-x-0' : 'translate-x-full'
        }`}
      >
        <div className="flex items-center gap-2 border-b border-gray-100 px-3 pb-2 pt-[calc(0.5rem+var(--app-safe-top))] sm:px-4">
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-900"
            aria-label={t('app.jobView.close')}
          >
            <XMarkIcon className="h-5 w-5" />
          </button>
          <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto">
            {statusMeta && (
              <span className={`inline-flex flex-shrink-0 items-center rounded-md px-2 py-0.5 text-xs font-semibold ${statusMeta.className}`}>
                {t(`app.jobView.status.${statusMeta.key}` as any, statusMeta.label)}
              </span>
            )}
            {isCancelledJob && (
              <span className="inline-flex flex-shrink-0 items-center rounded-md bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800">
                {(() => {
                  const fee = Number(cj?.cancellation_fee_amount ?? cj?.estimated_price ?? cj?.total_price ?? 0) || 0
                  return fee > 0
                    ? t('app.jobView.feeAmount', 'Fee {amount}').replace('{amount}', formatPrice(fee))
                    : t('app.jobView.noCancellationFee', 'No fee')
                })()}
              </span>
            )}
            {isProjectedJob && (
              <span className="inline-flex flex-shrink-0 items-center gap-1 rounded-md bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-600">
                <ArrowPathIcon className="h-3 w-3" />
                {t('app.jobView.subscriptionChip', 'Subscription')}
              </span>
            )}
            {isLocked && (
              <span className="inline-flex flex-shrink-0 items-center gap-1 rounded-md bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-600">
                <LockClosedIcon className="h-3 w-3" />
                {t('app.jobView.invoicedChip', 'Invoiced')}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => setShowOptionsMenu(!showOptionsMenu)}
            className="options-menu flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-900"
            title={t('app.jobView.options', 'Options')}
            aria-label={t('app.jobView.options', 'Options')}
          >
            <EllipsisHorizontalIcon className="h-5 w-5" />
          </button>
        </div>

        {showOptionsMenu && (
          <>
            <div
              className="absolute inset-0 z-[55] bg-black/30 animate-backdrop-in sm:bg-transparent"
              onClick={() => setShowOptionsMenu(false)}
              aria-hidden
            />
            <div className="options-menu absolute inset-x-0 bottom-0 z-[56] rounded-t-xl bg-white p-2 pb-[calc(0.5rem+var(--app-safe-bottom))] shadow-xl animate-sheet-in-bottom sm:inset-x-auto sm:bottom-auto sm:right-3 sm:top-[calc(3.25rem+var(--app-safe-top))] sm:w-60 sm:rounded-lg sm:border sm:border-gray-200 sm:p-1 sm:animate-pop">
              <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-gray-200 sm:hidden" />
              {!isLocked && !isCancelledJob && (
                <>
                  <button
                    type="button"
                    className={menuItem}
                    onClick={() => {
                      setShowOptionsMenu(false)
                      requestDetachOrRun(() => toggleCompletion())
                    }}
                  >
                    <CheckIcon className="h-5 w-5 text-gray-400 sm:h-4 sm:w-4" />
                    {isCompleted ? t('app.jobView.markScheduled', 'Mark as scheduled') : t('app.jobView.markCompleted', 'Mark as completed')}
                  </button>
                  <button
                    type="button"
                    className={menuItem}
                    onClick={() => {
                      setShowOptionsMenu(false)
                      if (scheduledDay) requestDetachOrRun(() => handleDateChange(scheduledDay))
                    }}
                  >
                    <CalendarIcon className="h-5 w-5 text-gray-400 sm:h-4 sm:w-4" />
                    {t('app.jobView.moveDate', 'Move to another day')}
                  </button>
                  <button
                    type="button"
                    className={menuItem}
                    onClick={() => {
                      setShowOptionsMenu(false)
                      requestDetachOrRun(openTimeModal)
                    }}
                  >
                    <ClockIcon className="h-5 w-5 text-gray-400 sm:h-4 sm:w-4" />
                    {t('app.jobView.setAgreedTime', 'Set agreed time')}
                  </button>
                  <button
                    type="button"
                    className={menuItem}
                    onClick={() => {
                      setShowOptionsMenu(false)
                      requestDetachOrRun(openAssigneeModal)
                    }}
                  >
                    <UserIcon className="h-5 w-5 text-gray-400 sm:h-4 sm:w-4" />
                    {t('app.jobView.changeAssignee', 'Change team member')}
                  </button>
                  <div className="my-1 border-t border-gray-100" />
                </>
              )}
              {onRemoveFromRound && (
                <button
                  type="button"
                  className={menuItem}
                  onClick={() => {
                    setShowOptionsMenu(false)
                    if (confirm(t('app.jobView.removeFromRoundConfirm', 'Remove this stop from the round?'))) onRemoveFromRound()
                  }}
                >
                  <ArrowRightIcon className="h-5 w-5 text-gray-400 sm:h-4 sm:w-4" />
                  {t('app.jobView.removeFromRound', 'Remove from round')}
                </button>
              )}
              <button
                type="button"
                className={menuItem}
                disabled={isDeleting || isLocked || isCancelledJob}
                onClick={() => {
                  setShowOptionsMenu(false)
                  if (!isLocked) requestDetachOrRun(() => handleCancelJob())
                }}
              >
                <XMarkIcon className="h-5 w-5 text-gray-400 sm:h-4 sm:w-4" />
                {t('app.jobView.cancelJob', 'Cancel job')}
              </button>
              <button
                type="button"
                className={`${menuItem} text-red-600 hover:bg-red-50`}
                disabled={isDeleting || isLocked}
                onClick={() => {
                  setShowOptionsMenu(false)
                  if (!isLocked) requestDetachOrRun(() => handleDeleteJob())
                }}
              >
                <TrashIcon className="h-5 w-5 text-red-400 sm:h-4 sm:w-4" />
                {t('app.jobView.deleteKeepCalendar', 'Delete (keep on calendar)')}
              </button>
            </div>
          </>
        )}

        <div className="flex-1 overflow-y-auto overscroll-contain">
          {loading && !cj ? (
            <div className="flex h-40 items-center justify-center">
              <div className="h-6 w-6 animate-spin rounded-full border-2 border-gray-300 border-t-gray-900" />
            </div>
          ) : cj ? (
            <div className="px-4 pb-8 pt-4 sm:px-5">
              <button
                type="button"
                onClick={() => {
                  if (cj?.client_id) router.push(companySlugFromRoute ? `/${companySlugFromRoute}/clients/${cj.client_id}` : `/clients/${cj.client_id}`)
                }}
                className="group block max-w-full text-left"
              >
                <h2 className="truncate text-xl font-semibold tracking-tight text-gray-900 group-hover:underline">{clientName}</h2>
              </button>

              {editingAddress ? (
                <div className="mt-2 space-y-3 rounded-lg border border-gray-200 bg-white p-3">
                  <AddressAutocomplete
                    address={addrDraft.address}
                    zip_code={addrDraft.zip_code}
                    city={addrDraft.city}
                    lat={addrDraft.lat}
                    lng={addrDraft.lng}
                    onChange={(d) => setAddrDraft(d)}
                    placeholder={t('app.jobView.searchAddress')}
                  />
                  {!addrDraft.lat && addrDraft.address.length > 0 && (
                    <p className="text-xs text-amber-700">{t('app.jobView.selectAddressHint')}</p>
                  )}
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setEditingAddress(false)}
                      className="h-9 rounded-lg px-3 text-sm font-medium text-gray-600 hover:bg-gray-100"
                    >
                      {t('app.common.cancel')}
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveAddress}
                      disabled={addrSaving || !addrDraft.lat || !addrDraft.lng}
                      className="h-9 rounded-lg bg-[#193434] px-4 text-sm font-semibold text-white hover:bg-[#244444] disabled:opacity-40"
                    >
                      {addrSaving ? t('app.common.saving') : t('app.jobView.saveAddress')}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="mt-0.5 flex items-start gap-1">
                  <span className="min-w-0 flex-1 text-sm text-gray-500">
                    {hasAddress ? addressText : <span className="italic text-gray-400">{t('app.jobView.noAddressSet')}</span>}
                  </span>
                  {!isLocked && (
                    <button
                      type="button"
                      onClick={() =>
                        requestDetachOrRun(() => {
                          setAddrDraft({
                            address: cj?.address || '',
                            zip_code: cj?.zip_code || '',
                            city: cj?.city || '',
                            lat: cj?.lat ?? null,
                            lng: cj?.lng ?? null,
                          })
                          setEditingAddress(true)
                        })
                      }
                      className="-mt-0.5 flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-md text-gray-400 hover:bg-gray-100 hover:text-gray-700"
                      title={t('app.jobView.editAddress')}
                      aria-label={t('app.jobView.editAddress')}
                    >
                      <PencilIcon className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              )}

              <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1">
                {contactField('phone', clientPhone, PhoneIcon)}
                {contactField('email', clientEmail, EnvelopeIcon)}
              </div>

              <div className="mt-4 grid grid-cols-4 gap-2">
                {quickAction(clientPhone ? `tel:${clientPhone.replace(/\s+/g, '')}` : null, PhoneIcon, t('app.jobView.call', 'Call'))}
                {quickAction(clientPhone ? `sms:${clientPhone.replace(/\s+/g, '')}` : null, ChatBubbleLeftRightIcon, t('app.jobView.sms', 'SMS'))}
                {quickAction(clientEmail ? `mailto:${clientEmail}` : null, EnvelopeIcon, t('app.jobView.emailAction', 'Email'))}
                {quickAction(mapsHref, MapPinIcon, t('app.jobView.directions', 'Directions'), true)}
              </div>

              <div className="mt-4 space-y-2 empty:hidden">
                {cj?.booking_status === 'pending' && cj?.offer_id && !bookingConfirmed && (
                  <PendingBookingBanner
                    offerId={Number(cj.offer_id)}
                    onConfirmed={() => {
                      setBookingConfirmed(true)
                      onJobUpdated?.({ jobId: cj?.id })
                    }}
                  />
                )}
                {isLocked && (
                  <div className="flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2.5 text-xs text-amber-800 ring-1 ring-inset ring-amber-200">
                    <LockClosedIcon className="mt-0.5 h-4 w-4 flex-shrink-0" />
                    <div className="min-w-0">
                      <span className="font-semibold">{t('app.jobView.lockedTitle')}</span> {t('app.jobView.lockedDesc')}
                      {invoiceSummary && (
                        <>
                          {' '}
                          <button type="button" onClick={() => openInvoiceForJob()} className="font-semibold underline">
                            {t('app.jobView.invoicePrefix')} {invoiceSummary.invoice_number || `#${invoiceSummary.id}`}
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                )}
                {isProjectedJob && (
                  <div className="flex items-start gap-2 rounded-lg bg-gray-50 px-3 py-2.5 text-xs text-gray-600 ring-1 ring-inset ring-gray-200/70">
                    <ArrowPathIcon className="mt-0.5 h-4 w-4 flex-shrink-0 text-gray-400" />
                    <div className="min-w-0">
                      {t('app.jobView.fromSubscriptionShort', 'One visit from a subscription. Changes here only affect this date.')}
                      {typeof currentJob?.client_id === 'number' && (
                        <>
                          {' '}
                          <button
                            type="button"
                            onClick={() => router.push(`/clients/${currentJob.client_id}?tab=subscriptions`)}
                            className="font-semibold text-gray-900 underline"
                          >
                            {t('app.jobView.openSubscription', 'Open subscription')}
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                )}
              </div>

              <div className="mt-4 grid grid-cols-3 divide-x divide-gray-200/70 overflow-hidden rounded-lg bg-gray-50 ring-1 ring-inset ring-gray-200/70">
                <button
                  type="button"
                  disabled={isLocked || !scheduledDay}
                  onClick={() => requestDetachOrRun(() => handleDateChange(scheduledDay))}
                  className="flex min-w-0 flex-col items-start gap-0.5 px-3 py-3 text-left transition-colors hover:bg-gray-100 disabled:cursor-default disabled:hover:bg-transparent"
                >
                  <span className="text-[11px] font-medium uppercase tracking-wide text-gray-400">{t('app.jobView.dateLabel', 'Date')}</span>
                  <span className="w-full truncate text-[15px] font-semibold text-gray-900">
                    {scheduledDay
                      ? new Date(`${scheduledDay}T00:00:00`).toLocaleDateString(dateLocale, { weekday: 'short', day: 'numeric', month: 'short' })
                      : t('app.jobView.noDate')}
                  </span>
                  {scheduledDay && <span className="text-xs text-gray-500">{relativeDay(scheduledDay)}</span>}
                </button>
                <button
                  type="button"
                  disabled={isLocked}
                  onClick={() => requestDetachOrRun(openTimeModal)}
                  className="flex min-w-0 flex-col items-start gap-0.5 px-3 py-3 text-left transition-colors hover:bg-gray-100 disabled:cursor-default disabled:hover:bg-transparent"
                  title={routeArrivalEst ? t('app.jobView.routeArrivalEstTitle', 'Estimated arrival from route order and drive time') : undefined}
                >
                  <span className="text-[11px] font-medium uppercase tracking-wide text-gray-400">{t('app.jobView.arrivalLabel', 'Arrival')}</span>
                  <span className="w-full truncate text-[15px] font-semibold tabular-nums text-gray-900">
                    {routeArrivalEst ? `~${routeArrivalEst}` : agreedTime || t('app.jobView.anyTime', 'Any time')}
                  </span>
                  {routeArrivalEst && agreedTime ? (
                    <span
                      title={t('app.jobView.agreedShort', 'Agreed {time}').replace('{time}', agreedTime)}
                      className="max-w-full truncate rounded border border-gray-200 bg-white px-1 text-[10px] font-medium tabular-nums leading-4 text-gray-500"
                    >
                      {agreedTime.replace(/\s*-\s*/, '–')}
                    </span>
                  ) : (
                    <span className="text-xs text-gray-500">
                      {routeArrivalEst
                        ? t('app.jobView.estimated', 'Estimated')
                        : agreedTime
                          ? t('app.jobView.agreedTime', 'Agreed time')
                          : t('app.jobView.noRouteYet', 'No route yet')}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  disabled={isLocked}
                  onClick={() => requestDetachOrRun(openAssigneeModal)}
                  className="flex min-w-0 flex-col items-start gap-0.5 px-3 py-3 text-left transition-colors hover:bg-gray-100 disabled:cursor-default disabled:hover:bg-transparent"
                >
                  <span className="text-[11px] font-medium uppercase tracking-wide text-gray-400">{t('app.jobView.assignedLabel', 'Assigned')}</span>
                  {assigneeName ? (
                    <span className="flex w-full min-w-0 items-center gap-1.5">
                      <span className="flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full bg-[#193434] text-[9px] font-semibold text-white">
                        {initials(assigneeName)}
                      </span>
                      <span className="truncate text-[15px] font-semibold text-gray-900">{assigneeName.split(' ')[0]}</span>
                    </span>
                  ) : (
                    <span className="text-[15px] font-semibold text-gray-400">{t('app.jobView.unassigned')}</span>
                  )}
                  <span className="text-xs text-gray-500">{isLocked ? '\u00a0' : t('app.jobView.tapToChange', 'Tap to change')}</span>
                </button>
              </div>

              <div className="mt-4">
                {(() => {
                  const jobNoteText = String(cj?.note ?? '').trim()
                  if (isProjectedJob && !isLocked) {
                    return (
                      <button
                        type="button"
                        onClick={() =>
                          requestDetachOrRun(async (newJobId) => {
                            const id = newJobId ?? parseJobId(cj?.id)
                            if (id != null) setAutoStartNoteJobId(id)
                          })
                        }
                        className={`${jobNoteCardClass(!!jobNoteText)} block min-h-[3rem] w-full px-3 py-2.5 text-left transition-colors hover:bg-gray-50`}
                      >
                        {jobNoteText ? (
                          <span className="whitespace-pre-wrap">{jobNoteText}</span>
                        ) : (
                          <span className="text-gray-400">{t('app.jobView.jobDescriptionPlaceholder')}</span>
                        )}
                      </button>
                    )
                  }
                  return (
                    <JobNoteCard
                      key={realJobId ?? 'no-job'}
                      jobId={realJobId}
                      jobNoteText={jobNoteText}
                      canEdit={!isLocked && realJobId != null}
                      onSaveJobNote={saveJobNote}
                      autoStartEditingForJobId={autoStartNoteJobId}
                      onAutoStartConsumed={() => setAutoStartNoteJobId(null)}
                    />
                  )
                })()}
              </div>

              <div className="mt-5 flex items-center gap-5 border-b border-gray-200">
                {(['tasks', 'history'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setActiveDetailTab(tab)}
                    className={`-mb-px border-b-2 pb-2 text-sm font-semibold transition-colors ${
                      activeDetailTab === tab ? 'border-gray-900 text-gray-900' : 'border-transparent text-gray-500 hover:text-gray-800'
                    }`}
                  >
                    {tab === 'tasks' ? t('app.jobView.tasks') : t('app.jobView.tabHistory')}
                  </button>
                ))}
              </div>

              {activeDetailTab === 'tasks' && (
                <div className="pt-3">
                  {(() => {
                    const primary = cj
                    const sections: Array<{ key: string; source: any; services: any[]; isPrimary: boolean }> = [
                      {
                        key: String(primary?.id ?? 'primary'),
                        source: primary,
                        services: primary?.services || primary?.job_services || [],
                        isPrimary: true,
                      },
                    ]
                    if (Array.isArray(visitSiblings)) {
                      for (const sib of visitSiblings) {
                        const key = String(sib?.id ?? '')
                        if (!key) continue
                        const detail = siblingDetailsById[key] || sib
                        sections.push({
                          key,
                          source: detail,
                          services: detail?.services || detail?.job_services || [],
                          isPrimary: false,
                        })
                      }
                    }
                    const showSectionTitles = sections.length > 1
                    const visibleDrafts = taskDrafts.filter((d) => !d.removed)
                    const allSvcs = editingTasks ? visibleDrafts : sections.flatMap((sec) => sec.services)
                    const totalTasks = allSvcs.length
                    const completedCount = editingTasks
                      ? visibleDrafts.filter((s) => s.status === 'completed').length
                      : allSvcs.filter((s: any) => s.status === 'completed').length
                    const totalDuration = editingTasks
                      ? visibleDrafts.reduce((sum, s) => sum + (Number(s.custom_duration_minutes) || 0), 0)
                      : sections.reduce((sum, sec) => {
                          const fromJob = sec.source?.total_duration
                          if (fromJob != null && Number.isFinite(Number(fromJob))) return sum + Number(fromJob)
                          return (
                            sum +
                            sec.services.reduce(
                              (s: number, svc: any) => s + (Number(svc.custom_duration_minutes ?? svc.duration_minutes) || 0),
                              0,
                            )
                          )
                        }, 0)
                    const totalPrice = editingTasks
                      ? visibleDrafts.reduce((sum, s) => {
                          const unit = Number(s.custom_price) || 0
                          const qty = Number(s.quantity) > 0 ? Number(s.quantity) : 1
                          return sum + unit * qty
                        }, 0)
                      : sections.reduce((sum, sec) => {
                          const fromJob = sec.source?.total_price
                          if (fromJob != null && Number.isFinite(Number(fromJob))) return sum + Number(fromJob)
                          return (
                            sum +
                            sec.services.reduce((s: number, svc: any) => {
                              const unit = Number(svc.custom_price ?? svc.price) || 0
                              const qty = Number(svc.quantity) > 0 ? Number(svc.quantity) : 1
                              return s + unit * qty
                            }, 0)
                          )
                        }, 0)
                    const canEditServices = !isLocked
                    const filteredCatalog = catalogServices.filter(
                      (s) => !addTaskSearch.trim() || s.title.toLowerCase().includes(addTaskSearch.trim().toLowerCase()),
                    )

                    const renderServiceRow = (s: any, sectionJobId: number | null, sectionIsPrimary: boolean) => {
                      const serviceStatus = (s.status || (s.is_completed ? 'completed' : 'scheduled')) as string
                      const isServiceCompleted = serviceStatus === 'completed'
                      const isServiceCancelled = serviceStatus === 'cancelled'
                      const isUpdating = updatingServiceId === s.id
                      const canMutate = canEditServices && !!s.id && sectionJobId != null
                      const runMutation = async (nextStatus: 'scheduled' | 'completed' | 'cancelled') => {
                        if (!s?.id || sectionJobId == null) return
                        if (sectionIsPrimary) {
                          const jobId = await ensureRealJobId()
                          if (!jobId) return
                          updateServiceStatus(jobId, s.id, nextStatus)
                          return
                        }
                        updateServiceStatus(sectionJobId, s.id, nextStatus)
                      }
                      const handleCheckClick = async () => {
                        if (!canMutate) return
                        const next = s.status === 'completed' ? 'scheduled' : s.status === 'cancelled' ? 'scheduled' : 'completed'
                        if (sectionIsPrimary) requestDetachOrRun(() => runMutation(next))
                        else await runMutation(next)
                      }
                      const handleCancelClick = async () => {
                        if (!canMutate) return
                        const next = s.status === 'cancelled' ? 'scheduled' : 'cancelled'
                        if (sectionIsPrimary) requestDetachOrRun(() => runMutation(next))
                        else await runMutation(next)
                      }
                      const mins = Number(s.custom_duration_minutes ?? s.duration_minutes) || 0
                      return (
                        <div
                          key={`${sectionJobId ?? 'x'}-${s.service_id || s.id}`}
                          className={`flex items-center gap-3 rounded-lg px-3 py-2.5 ring-1 ring-inset transition-colors ${
                            isServiceCancelled ? 'bg-red-50/70 ring-red-100' : 'bg-gray-50 ring-gray-200/70'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => void handleCheckClick()}
                            disabled={!canMutate || isUpdating}
                            className={`flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full border-2 transition-colors disabled:opacity-50 ${
                              isServiceCancelled
                                ? 'border-red-300 bg-white text-red-500'
                                : isServiceCompleted
                                  ? 'border-accent-500 bg-accent-500 text-white'
                                  : 'border-gray-300 bg-white text-transparent hover:border-gray-400'
                            }`}
                            title={
                              isServiceCancelled
                                ? t('app.jobView.undoCancel')
                                : isServiceCompleted
                                  ? t('app.jobsPage.markNotCompleted')
                                  : t('app.jobsPage.markCompleted')
                            }
                          >
                            {isServiceCancelled ? <XMarkIcon className="h-3.5 w-3.5" strokeWidth={2.5} /> : <CheckIcon className="h-3.5 w-3.5" strokeWidth={2.5} />}
                          </button>
                          <div className="min-w-0 flex-1">
                            <div
                              className={`truncate text-sm font-medium ${
                                isServiceCancelled ? 'text-red-700 line-through' : isServiceCompleted ? 'text-gray-500' : 'text-gray-900'
                              }`}
                            >
                              {s.title || s.service_title || s.service_name || t('app.jobView.task')}
                              {Number(s.quantity) > 0 && Number(s.quantity) !== 1 && (
                                <span className="ml-1 font-normal tabular-nums text-gray-400">×{Number(s.quantity)}</span>
                              )}
                            </div>
                            {mins > 0 && <div className="text-xs tabular-nums text-gray-500">{formatDuration(mins)}</div>}
                          </div>
                          <div className={`flex-shrink-0 text-sm font-medium tabular-nums ${isServiceCancelled ? 'text-red-600' : 'text-gray-900'}`}>
                            {formatPrice((Number(s.custom_price ?? s.price) || 0) * (Number(s.quantity) > 0 ? Number(s.quantity) : 1))}
                          </div>
                          {canMutate &&
                            (isServiceCancelled ? (
                              <button
                                type="button"
                                onClick={() => void handleCancelClick()}
                                disabled={isUpdating}
                                className="flex-shrink-0 rounded-md px-2 py-1 text-xs font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50"
                              >
                                {t('app.jobView.undo')}
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => void handleCancelClick()}
                                disabled={isUpdating}
                                className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-md text-gray-400 hover:bg-gray-200/70 hover:text-red-600 disabled:opacity-50"
                                title={t('app.jobView.cancelTask', 'Cancel task')}
                                aria-label={t('app.jobView.cancelTask', 'Cancel task')}
                              >
                                <XMarkIcon className="h-4 w-4" />
                              </button>
                            ))}
                        </div>
                      )
                    }

                    return (
                      <>
                        <div className="mb-3 flex items-center gap-3">
                          <p className="min-w-0 flex-1 truncate text-xs tabular-nums text-gray-500">
                            {totalTasks > 0 ? (
                              <>
                                <span className="font-semibold text-gray-900">
                                  {t('app.jobView.tasksProgress')
                                    .replace('{{done}}', String(completedCount))
                                    .replace('{{total}}', String(totalTasks || 0))}
                                </span>
                                <span className="mx-1.5 text-gray-300">·</span>
                                {formatDuration(totalDuration)}
                                <span className="mx-1.5 text-gray-300">·</span>
                                {formatPrice(totalPrice)}
                              </>
                            ) : (
                              t('app.jobView.noTasks')
                            )}
                          </p>
                          {canEditServices &&
                            (editingTasks ? (
                              <div className="flex flex-shrink-0 items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={cancelEditingTasks}
                                  disabled={savingTasks}
                                  className="h-8 rounded-md px-2.5 text-xs font-semibold text-gray-600 hover:bg-gray-100"
                                >
                                  {t('app.common.cancel', 'Cancel')}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => requestDetachOrRun(() => void saveTaskEdits())}
                                  disabled={savingTasks}
                                  className="h-8 rounded-md bg-[#193434] px-3 text-xs font-semibold text-white hover:bg-[#244444] disabled:opacity-50"
                                >
                                  {savingTasks ? t('app.common.saving', 'Saving…') : t('app.common.save', 'Save')}
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => requestDetachOrRun((newId) => void beginEditTasks(newId))}
                                className="inline-flex h-8 flex-shrink-0 items-center gap-1.5 rounded-md border border-gray-200 bg-white px-2.5 text-xs font-semibold text-gray-700 hover:bg-gray-50"
                              >
                                <PencilIcon className="h-3.5 w-3.5" />
                                {t('app.jobView.editTasks', 'Edit tasks')}
                              </button>
                            ))}
                        </div>

                        {editingTasks ? (
                          <div className="space-y-2">
                            {visibleDrafts.map((row) => (
                              <div key={row.key} className="space-y-2.5 rounded-lg border border-gray-200 bg-white p-3">
                                <div className="flex items-center gap-2">
                                  <input
                                    type="text"
                                    value={row.title}
                                    onChange={(e) => updateTaskDraft(row.key, 'title', e.target.value)}
                                    disabled={!!row.service_id && !row.isNew}
                                    className="h-9 min-w-0 flex-1 rounded-md border border-gray-200 px-2.5 text-base font-medium text-gray-900 focus:border-gray-400 focus:outline-none disabled:border-transparent disabled:bg-transparent disabled:px-0 sm:text-sm"
                                    placeholder={t('app.jobView.taskTitle', 'Task title')}
                                  />
                                  <button
                                    type="button"
                                    onClick={() => markTaskRemoved(row.key)}
                                    className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-md text-gray-400 hover:bg-red-50 hover:text-red-600"
                                    title={t('app.jobView.removeTask', 'Remove task')}
                                    aria-label={t('app.jobView.removeTask', 'Remove task')}
                                  >
                                    <TrashIcon className="h-4 w-4" />
                                  </button>
                                </div>
                                <div className="flex flex-wrap items-center gap-2">
                                  <label className="inline-flex h-7 items-center gap-1 rounded-md border border-gray-200 bg-white pl-2 text-xs text-gray-500">
                                    {t('app.jobView.qtyShort', 'Qty')}
                                    <input
                                      type="number"
                                      inputMode="decimal"
                                      min={0.001}
                                      step="any"
                                      value={row.quantity}
                                      onChange={(e) => updateTaskDraft(row.key, 'quantity', parseFloat(e.target.value) || 1)}
                                      className="h-full w-12 rounded-r-md bg-transparent px-1 text-xs font-medium tabular-nums text-gray-900 focus:outline-none"
                                    />
                                  </label>
                                  <label className="inline-flex h-7 items-center gap-1 rounded-md border border-gray-200 bg-white pl-2 text-xs text-gray-500">
                                    {companyCurrency}
                                    <input
                                      type="number"
                                      inputMode="decimal"
                                      min={0}
                                      step="0.01"
                                      value={row.custom_price}
                                      onChange={(e) => updateTaskDraft(row.key, 'custom_price', parseFloat(e.target.value) || 0)}
                                      className="h-full w-16 rounded-r-md bg-transparent px-1 text-xs font-medium tabular-nums text-gray-900 focus:outline-none"
                                    />
                                  </label>
                                  <DurationField
                                    variant="chip"
                                    value={Number(row.custom_duration_minutes) || 0}
                                    onChange={(m) => updateTaskDraft(row.key, 'custom_duration_minutes', m)}
                                  />
                                  <span className="ml-auto text-sm font-semibold tabular-nums text-gray-900">
                                    {formatPrice((Number(row.custom_price) || 0) * (Number(row.quantity) > 0 ? Number(row.quantity) : 1))}
                                  </span>
                                </div>
                              </div>
                            ))}

                            {showAddTaskPicker ? (
                              <div className="overflow-hidden rounded-lg border border-gray-200 bg-white">
                                <div className="flex items-center gap-2 border-b border-gray-100 px-3">
                                  <MagnifyingGlassIcon className="h-4 w-4 flex-shrink-0 text-gray-400" />
                                  <input
                                    type="text"
                                    value={addTaskSearch}
                                    onChange={(e) => setAddTaskSearch(e.target.value)}
                                    placeholder={t('app.jobView.searchItems', 'Search items…')}
                                    className="h-10 min-w-0 flex-1 bg-transparent text-base outline-none sm:text-sm"
                                    autoFocus
                                  />
                                  <button
                                    type="button"
                                    onClick={() => setShowAddTaskPicker(false)}
                                    className="flex h-7 w-7 items-center justify-center rounded-md text-gray-400 hover:bg-gray-100"
                                    aria-label={t('app.common.close', 'Close')}
                                  >
                                    <XMarkIcon className="h-4 w-4" />
                                  </button>
                                </div>
                                <div className="max-h-56 overflow-y-auto">
                                  {filteredCatalog.map((svc) => (
                                    <button
                                      key={svc.id}
                                      type="button"
                                      onClick={() => addCatalogTask(svc)}
                                      className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-gray-50"
                                    >
                                      <span className="min-w-0 flex-1">
                                        <span className="block truncate text-sm font-medium text-gray-900">{svc.title}</span>
                                        {Number(svc.duration_minutes) > 0 && (
                                          <span className="block text-xs text-gray-500">{formatDuration(Number(svc.duration_minutes))}</span>
                                        )}
                                      </span>
                                      <span className="text-sm tabular-nums text-gray-700">{formatPrice(Number(svc.price) || 0)}</span>
                                    </button>
                                  ))}
                                  {filteredCatalog.length === 0 && (
                                    <p className="px-3 py-3 text-xs text-gray-500">{t('app.jobView.noItemsFound', 'No items found')}</p>
                                  )}
                                </div>
                                <button
                                  type="button"
                                  onClick={addCustomTask}
                                  className="flex w-full items-center gap-2 border-t border-gray-100 bg-gray-50 px-3 py-2.5 text-left text-sm font-semibold text-gray-800 hover:bg-gray-100"
                                >
                                  <PlusIcon className="h-4 w-4" />
                                  {t('app.jobView.customTask', 'Custom task')}
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setShowAddTaskPicker(true)}
                                className="flex h-11 w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-gray-300 text-sm font-semibold text-gray-700 hover:border-gray-400 hover:bg-gray-50"
                              >
                                <PlusIcon className="h-4 w-4" />
                                {t('app.jobView.addTask', 'Add task')}
                              </button>
                            )}
                          </div>
                        ) : totalTasks > 0 ? (
                          <div className="space-y-4">
                            {sections.map((sec) => {
                              const sectionJobId = parseJobId(sec.source?.id)
                              return (
                                <div key={sec.key}>
                                  {showSectionTitles && (
                                    <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-gray-400">
                                      {visitJobSourceLabel(sec.source, t)}
                                    </p>
                                  )}
                                  {sec.services.length > 0 ? (
                                    <div className="space-y-1.5">{sec.services.map((s: any) => renderServiceRow(s, sectionJobId, sec.isPrimary))}</div>
                                  ) : showSectionTitles ? (
                                    <p className="py-2 text-sm text-gray-500">{t('app.jobView.noTasks')}</p>
                                  ) : null}
                                </div>
                              )
                            })}
                          </div>
                        ) : null}
                      </>
                    )
                  })()}
                </div>
              )}

              {activeDetailTab === 'history' && (
                <div className="pt-4">
                  {realJobId != null && !isProjectedJob && !isLocked && (
                    <div className="mb-4">
                      {showNoteInput ? (
                        <NoteInput
                          jobId={realJobId}
                          onNoteAdded={() => {
                            fetchJobLogs(realJobId)
                            setShowNoteInput(false)
                          }}
                          onCancel={() => setShowNoteInput(false)}
                        />
                      ) : (
                        <button
                          type="button"
                          onClick={() => setShowNoteInput(true)}
                          className="flex h-10 w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-gray-300 text-sm font-medium text-gray-600 hover:border-gray-400 hover:bg-gray-50"
                        >
                          <PlusIcon className="h-4 w-4" />
                          {t('app.jobView.addLogNote')}
                        </button>
                      )}
                    </div>
                  )}
                  {logsLoading ? (
                    <div className="flex justify-center py-6">
                      <div className="h-4 w-4 animate-spin rounded-full border-2 border-gray-300 border-t-gray-900" />
                    </div>
                  ) : jobLogs.length > 0 ? (
                    <ol className="relative space-y-3 pl-5 before:absolute before:bottom-2 before:left-[5px] before:top-2 before:w-px before:bg-gray-200">
                      {jobLogs.map((log) => {
                        const mainText =
                          log.note_content ||
                          log.description ||
                          (log.notification_subject ? `${t('app.jobView.notificationPrefix', 'Notification')}: ${log.notification_subject}` : null) ||
                          (log.notification_email ? t('app.jobView.notificationSent', 'Notification sent') : null) ||
                          t('app.jobView.update', 'Update')
                        const isInvoiceLog = log.action === 'invoice-draft' || log.action === 'invoice-sent'
                        const isMaterializedLog = log.action === 'materialized'
                        let invoiceIdFromDescription: number | null = null
                        if (isInvoiceLog && typeof log.description === 'string') {
                          const match = log.description.match(/\/invoices\/(\d+)/)
                          if (match) {
                            const parsed = parseInt(match[1], 10)
                            if (Number.isFinite(parsed)) invoiceIdFromDescription = parsed
                          }
                        }
                        const subId = typeof cj?.recurring_job_id === 'number' ? cj.recurring_job_id : null
                        const clientIdForSub = typeof cj?.client_id === 'number' ? cj.client_id : null
                        const baseText = isMaterializedLog
                          ? t('app.jobView.createdBySubscription', 'Created by subscription')
                          : isInvoiceLog
                            ? log.action === 'invoice-draft'
                              ? t('app.jobView.invoiceDraftCreated', 'Invoice draft created')
                              : t('app.jobView.invoiceSent', 'Invoice sent')
                            : mainText
                        const hasMessage =
                          !log.description && !log.note_content && (log.notification_message || log.notification_email || log.notification_subject)
                        const expanded = expandedLogIds.has(log.id)
                        return (
                          <li key={log.id} className="relative">
                            <span
                              className={`absolute -left-5 top-2 h-[11px] w-[11px] rounded-full ring-[3px] ring-white ${
                                log.note_content ? 'bg-amber-400' : 'bg-gray-900'
                              }`}
                            />
                            <div className="rounded-lg bg-gray-50 px-3 py-2.5 ring-1 ring-inset ring-gray-200/70">
                              <div className="text-[11px] tabular-nums text-gray-400">
                                {formatLogWhen(log.created_at)}
                                {getUserDisplayName(log) && ` · ${getUserDisplayName(log)}`}
                              </div>
                              <div className="mt-0.5 whitespace-pre-wrap text-sm leading-relaxed text-gray-800">
                                {baseText}
                                {isMaterializedLog && subId != null && clientIdForSub != null && (
                                  <>
                                    {' '}
                                    <button
                                      type="button"
                                      onClick={() => router.push(`/clients/${clientIdForSub}?tab=subscriptions`)}
                                      className="font-semibold text-gray-900 underline"
                                    >
                                      {t('app.jobView.viewSubscription', 'View subscription')}
                                    </button>
                                  </>
                                )}
                                {isInvoiceLog && invoiceIdFromDescription && (
                                  <>
                                    {' '}
                                    <button
                                      type="button"
                                      onClick={() =>
                                        router.push(
                                          companySlugFromRoute
                                            ? `/${companySlugFromRoute}/invoices/${invoiceIdFromDescription}`
                                            : `/invoices/${invoiceIdFromDescription}`,
                                        )
                                      }
                                      className="font-semibold text-gray-900 underline"
                                    >
                                      {t('app.jobView.openInvoice', 'Open invoice')}
                                    </button>
                                  </>
                                )}
                              </div>
                              {hasMessage && (
                                <button
                                  type="button"
                                  className="mt-2 block w-full space-y-1 text-left text-xs text-gray-600"
                                  onClick={() =>
                                    setExpandedLogIds((prev) => {
                                      const next = new Set(prev)
                                      if (next.has(log.id)) next.delete(log.id)
                                      else next.add(log.id)
                                      return next
                                    })
                                  }
                                >
                                  {log.notification_email && (
                                    <span className="block">
                                      <span className="text-gray-400">{t('app.jobView.toLabel', 'To')}:</span> {log.notification_email}
                                    </span>
                                  )}
                                  {log.notification_subject && (
                                    <span className="block">
                                      <span className="text-gray-400">{t('app.modal.subject', 'Subject')}:</span> {log.notification_subject}
                                    </span>
                                  )}
                                  {log.notification_message && (
                                    <span
                                      className={`relative block overflow-hidden whitespace-pre-wrap rounded-md bg-white p-2 ring-1 ring-inset ring-gray-200 ${expanded ? '' : 'max-h-[110px]'}`}
                                      style={
                                        expanded
                                          ? undefined
                                          : {
                                              maskImage: 'linear-gradient(to bottom, black 70%, transparent 100%)',
                                              WebkitMaskImage: 'linear-gradient(to bottom, black 70%, transparent 100%)',
                                            }
                                      }
                                    >
                                      {log.notification_message}
                                    </span>
                                  )}
                                  {!expanded && log.notification_message && (
                                    <span className="block text-[11px] font-medium text-gray-500">{t('app.jobView.showFullMessage', 'Show full message')}</span>
                                  )}
                                </button>
                              )}
                            </div>
                          </li>
                        )
                      })}
                    </ol>
                  ) : (
                    <p className="py-4 text-center text-sm text-gray-500">{t('app.jobView.noTimeline')}</p>
                  )}
                </div>
              )}

              {realJobId != null && !isProjectedJob && automationBadges?.pending && automationBadges.pending.length > 0 && (
                <div className="mt-6">
                  <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-gray-400">
                    {t('app.jobView.scheduledMessages', 'Scheduled messages')}
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {(() => {
                      void automationBadgeTick
                      const soon = t('app.jobView.automationSoon')
                      return automationBadges.pending.map((b) => {
                        const sendAtMs = Date.parse(b.sendAt)
                        const ms = sendAtMs - (Date.now() + clockOffsetMs)
                        const label = !Number.isFinite(sendAtMs) || !Number.isFinite(ms) || ms <= 0 ? soon : formatAutomationEta(ms, soon)
                        const channel = automationChannelFromKey(b.key)
                        const title =
                          b.key === 'email_job_created'
                            ? t('app.jobView.automationBookingTitle')
                            : b.key === 'sms_on_the_way'
                              ? t('app.automation.smsOnTheWay', 'On the way SMS')
                              : b.key === 'sms_day_before'
                                ? t('app.automation.smsDayBefore', 'Day-before SMS')
                                : t('app.jobView.automationReminderTitle')
                        const desc =
                          b.key === 'email_job_created'
                            ? t('app.jobView.automationBookingDesc')
                            : b.key === 'sms_on_the_way'
                              ? t('app.automation.smsOnTheWayDesc', 'Automated SMS when the technician is on the way.')
                              : b.key === 'sms_day_before'
                                ? t('app.automation.smsDayBeforeDesc', 'Automated SMS reminder before the visit.')
                                : t('app.jobView.automationReminderDesc')
                        const sendAtFormatted = Number.isFinite(sendAtMs)
                          ? `${new Date(sendAtMs).toLocaleTimeString(dateLocale, { hour: '2-digit', minute: '2-digit' })} · ${new Date(sendAtMs).toLocaleDateString(dateLocale, { day: 'numeric', month: 'short' })}`
                          : ''
                        return (
                          <AutomationBadgePopover
                            key={b.key}
                            label={label}
                            title={title}
                            desc={desc}
                            sendAtFormatted={sendAtFormatted}
                            automationKey={b.key}
                            jobId={realJobId}
                            channel={channel}
                            sendAtLabel={t('app.jobView.automationSendingAt')}
                            cancelLabel={t('app.jobView.automationCancelSend')}
                            cancellingLabel={t('app.jobView.automationCancelling')}
                            onCancelled={() => {
                              setAutomationBadges((prev) => (prev ? { ...prev, pending: prev.pending.filter((p) => p.key !== b.key) } : prev))
                            }}
                          />
                        )
                      })
                    })()}
                  </div>
                </div>
              )}

              {realJobId != null && (
                <p className="mt-8 text-center text-[11px] tabular-nums text-gray-400">
                  {t('app.jobView.jobNumber', 'Job #{id}').replace('{id}', String(realJobId))}
                </p>
              )}
            </div>
          ) : (
            <div className="py-10 text-center text-sm text-gray-500">{t('app.jobView.failedToLoad', 'Failed to load job details')}</div>
          )}
        </div>

        {cj && primaryAction && (
          <div className="border-t border-gray-100 bg-white px-4 pb-[calc(0.75rem+var(--app-safe-bottom))] pt-3 sm:px-5">
            <button
              type="button"
              onClick={runPrimaryAction}
              disabled={primaryActionBusy}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-[#193434] text-[15px] font-semibold text-white transition-colors hover:bg-[#244444] active:bg-[#0f2424] disabled:opacity-60"
            >
              {primaryAction.kind === 'complete' && !primaryActionBusy && <CheckIcon className="h-5 w-5" strokeWidth={2.25} />}
              {primaryActionBusy && primaryAction.kind === 'complete' ? t('app.jobView.action.completing', 'Completing…') : primaryAction.label}
              {primaryAction.kind !== 'complete' && <ArrowRightIcon className="h-4 w-4" />}
            </button>
          </div>
        )}
      </div>

      <ConfirmModal
        isOpen={showMoveModal && !!cj}
        onClose={() => {
          setShowMoveModal(false)
          setPendingNewDate(null)
        }}
        onConfirm={handleConfirmMove}
        title={t('app.jobView.moveTitle', 'Move to another day')}
        confirmLabel={t('app.jobView.moveConfirm', 'Move job')}
        enableNotification={true}
        syncKey={moveTemplate.subject + '|' + moveTemplate.message}
        defaultEmail={clientEmail || cj?.client_billing_email || cj?.client_personal_email || ''}
        defaultSubject={moveTemplate.subject || (() => {
          if (!cj) return 'Appointment Date Changed'
          const oldDate = new Date(cj.scheduled_date + 'T00:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' })
          const newDate = new Date((pendingNewDate || cj.scheduled_date) + 'T00:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' })
          return `Appointment date updated (${oldDate} → ${newDate})`
        })()}
        defaultMessage={moveTemplate.message || (() => {
          if (!cj) return ''
          const oldDate = new Date(cj.scheduled_date + 'T00:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' })
          const newDate = new Date((pendingNewDate || cj.scheduled_date) + 'T00:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' })
          const name = `${clientFirstNameFromJob(cj)} ${clientLastNameFromJob(cj)}`.trim() || 'there'
          const company = (cj.company_name && String(cj.company_name).trim()) || 'Our team'
          return `Dear ${name},

Your appointment with ${company} has been rescheduled.

• Previous date: ${oldDate}
• New date: ${newDate}

If the new date does not work for you, reply to this email and we will help.

Best regards,
${company}`
        })()}
      >
        {cj && (() => {
          const fromDay = scheduledDay
          const toDay = (pendingNewDate || fromDay).slice(0, 10)
          const longDay = (d: string) =>
            d ? new Date(`${d}T00:00:00`).toLocaleDateString(dateLocale, { weekday: 'short', day: 'numeric', month: 'short' }) : '—'
          const shift = (days: number) => {
            const d = new Date(`${fromDay || new Date().toISOString().slice(0, 10)}T00:00:00`)
            d.setDate(d.getDate() + days)
            return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
          }
          const options: Array<{ label: string; value: string }> = [
            { label: t('app.jobView.shiftDay', '+1 day'), value: shift(1) },
            { label: t('app.jobView.shiftWeek', '+1 week'), value: shift(7) },
            { label: t('app.jobView.shiftTwoWeeks', '+2 weeks'), value: shift(14) },
            { label: t('app.jobView.shiftBack', '−1 day'), value: shift(-1) },
          ]
          return (
            <div className="space-y-3">
              <div className="flex items-center gap-3 rounded-lg bg-gray-50 px-3 py-3 ring-1 ring-inset ring-gray-200/70">
                <div className="min-w-0 flex-1">
                  <div className="text-[11px] font-medium uppercase tracking-wide text-gray-400">{t('app.jobView.fromLabel', 'From')}</div>
                  <div className="truncate text-sm font-medium text-gray-500 line-through decoration-gray-300">{longDay(fromDay)}</div>
                </div>
                <ArrowRightIcon className="h-4 w-4 flex-shrink-0 text-gray-400" />
                <div className="min-w-0 flex-1">
                  <div className="text-[11px] font-medium uppercase tracking-wide text-gray-400">{t('app.jobView.toLabelDate', 'To')}</div>
                  <div className="truncate text-sm font-semibold text-gray-900">{longDay(toDay)}</div>
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {options.map((o) => (
                  <button
                    key={o.label}
                    type="button"
                    onClick={() => void handleDateChange(o.value)}
                    className={`rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                      toDay === o.value ? 'border-gray-900 bg-gray-900 text-white' : 'border-gray-200 text-gray-700 hover:border-gray-300'
                    }`}
                  >
                    {o.label}
                  </button>
                ))}
              </div>
              <label className="block">
                <span className="mb-1.5 block text-xs font-medium text-gray-600">{t('app.jobView.pickDate', 'Pick a date')}</span>
                <input
                  type="date"
                  value={toDay}
                  onChange={(e) => {
                    if (e.target.value) void handleDateChange(e.target.value)
                  }}
                  className="h-11 w-full rounded-lg border border-gray-200 bg-white px-3 text-base text-gray-900 focus:border-gray-400 focus:outline-none sm:text-sm"
                />
              </label>
            </div>
          )
        })()}
      </ConfirmModal>

      <ConfirmModal
        isOpen={showDeleteModal}
        onClose={() => setShowDeleteModal(false)}
        onConfirm={() => void confirmDeleteJob()}
        title={t('app.jobView.deleteTitle', 'Delete job')}
        confirmLabel={t('app.jobView.deleteConfirm', 'Delete job')}
        cancelLabel={t('app.jobView.keepJob', 'Keep job')}
        tone="danger"
        enableNotification={false}
        isSubmitting={isDeleting}
      >
        <div className="rounded-lg bg-gray-50 px-3 py-2.5 ring-1 ring-inset ring-gray-200/70">
          <div className="text-sm font-semibold text-gray-900">{clientName}</div>
          <div className="text-xs text-gray-500">
            {scheduledDay
              ? new Date(`${scheduledDay}T00:00:00`).toLocaleDateString(dateLocale, { weekday: 'long', day: 'numeric', month: 'long' })
              : t('app.jobView.noDate')}
          </div>
        </div>
        <p className="text-sm text-gray-600">
          {t('app.jobView.deleteDesc', 'It is removed from the schedule and route planning. The client is not notified.')}
        </p>
      </ConfirmModal>

      <ConfirmModal
        isOpen={showTimeModal}
        onClose={() => {
          setShowTimeModal(false)
          setTimeTemplate({ subject: '', message: '' })
        }}
        onConfirm={handleConfirmTime}
        title={t('app.jobView.timeTitle', 'Agreed time')}
        description={t('app.jobView.timeDesc', 'The time you promised the client. Leave empty if any time works.')}
        confirmLabel={t('app.common.save', 'Save')}
        syncKey={timeTemplate.subject + '|' + timeTemplate.message}
        defaultEmail={clientEmail}
        defaultSubject={timeTemplate.subject || (() => {
          const oldRange = formatTimeRange(cj?.scheduled_time_from, cj?.scheduled_time_to) || 'Not set'
          const newRange = pendingTimeFrom && pendingTimeTo ? `${pendingTimeFrom} - ${pendingTimeTo}` : pendingTimeFrom || pendingTimeTo || 'Not set'
          return `Appointment time updated (${oldRange} → ${newRange})`
        })()}
        defaultMessage={timeTemplate.message || (() => {
          const oldRange = formatTimeRange(cj?.scheduled_time_from, cj?.scheduled_time_to) || 'Not set'
          const newRange = pendingTimeFrom && pendingTimeTo ? `${pendingTimeFrom} - ${pendingTimeTo}` : pendingTimeFrom || pendingTimeTo || 'Not set'
          let userName = 'Our team'
          try {
            const u = JSON.parse(localStorage.getItem('user') || '{}')
            if (u.firstName && u.lastName) userName = `${u.firstName} ${u.lastName}`
          } catch {}
          const clientFirst = clientFirstNameFromJob(cj) || 'there'
          return `Dear ${clientFirst},

I wanted to let you know that the time of your appointment has been updated.

Previously: ${oldRange}
New time: ${newRange}

If the new time does not suit you, please reply and we will arrange another time.

Kind regards,
${userName}`
        })()}
      >
        <div className="space-y-3">
          {routeArrivalEst && (
            <div className="flex items-center gap-2 rounded-lg bg-gray-50 px-3 py-2 text-xs text-gray-600 ring-1 ring-inset ring-gray-200/70">
              <ClockIcon className="h-4 w-4 flex-shrink-0 text-gray-400" />
              {t('app.jobView.routeEstimateHint', 'Route estimate: arrives ~{time}').replace('{time}', routeArrivalEst)}
            </div>
          )}
          <div className="grid grid-cols-2 gap-1 rounded-lg bg-gray-100 p-1">
            {[false, true].map((range) => (
              <button
                key={String(range)}
                type="button"
                onClick={async () => {
                  if (range === isTimeRangeEdit) return
                  setIsTimeRangeEdit(range)
                  if (range) {
                    if (!pendingTimeTo && pendingTimeFrom) setPendingTimeTo(pendingTimeFrom)
                    if (cj) await updateTimeTemplate(pendingTimeFrom, pendingTimeTo || pendingTimeFrom, true)
                  } else {
                    setPendingTimeTo('')
                    if (cj) await updateTimeTemplate(pendingTimeFrom, '', false)
                  }
                }}
                className={`h-9 rounded-md text-sm font-medium transition-colors ${
                  isTimeRangeEdit === range ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-600 hover:text-gray-900'
                }`}
              >
                {range ? t('app.jobView.timeWindow', 'Time window') : t('app.jobView.exactTime', 'Exact time')}
              </button>
            ))}
          </div>
          {!isTimeRangeEdit ? (
            <TimePicker
              label={t('app.jobView.timeLabelShort', 'Time')}
              value={pendingTimeFrom}
              onChange={async (val) => {
                setPendingTimeFrom(val)
                if (cj) await updateTimeTemplate(val, pendingTimeTo, false)
              }}
            />
          ) : (
            <div className="grid grid-cols-2 gap-3">
              <TimePicker
                label={t('app.jobView.fromLabel', 'From')}
                value={pendingTimeFrom}
                onChange={async (val) => {
                  setPendingTimeFrom(val)
                  if (cj) await updateTimeTemplate(val, pendingTimeTo, true)
                }}
              />
              <TimePicker
                label={t('app.jobView.toLabelDate', 'To')}
                value={pendingTimeTo}
                onChange={async (val) => {
                  setPendingTimeTo(val)
                  if (cj) await updateTimeTemplate(pendingTimeFrom, val, true)
                }}
                disabled={!pendingTimeFrom}
                minTime={pendingTimeFrom}
              />
            </div>
          )}
          {(pendingTimeFrom || pendingTimeTo) && (
            <button
              type="button"
              onClick={async () => {
                setPendingTimeFrom('')
                setPendingTimeTo('')
                if (cj) await updateTimeTemplate('', '', isTimeRangeEdit)
              }}
              className="text-xs font-medium text-gray-500 underline hover:text-gray-800"
            >
              {t('app.jobView.clearTime', 'Remove agreed time')}
            </button>
          )}
        </div>
      </ConfirmModal>

      <ConfirmModal
        isOpen={showAssigneeModal}
        onClose={() => {
          setShowAssigneeModal(false)
          setAssigneeTemplate({ subject: '', message: '' })
        }}
        onConfirm={handleConfirmAssignee}
        title={t('app.jobView.assigneeTitle', 'Team member')}
        confirmLabel={t('app.common.save', 'Save')}
        syncKey={assigneeTemplate.subject + '|' + assigneeTemplate.message}
        defaultEmail={clientEmail}
        defaultSubject={assigneeTemplate.subject || (() => {
          const oldPerson = `${cj?.assigned_user_first_name || ''} ${cj?.assigned_user_last_name || ''}`.trim() || 'our team member'
          const sel = users.find((u) => u.id === pendingAssignee)
          const newPerson = sel ? `${sel.first_name} ${sel.last_name}` : 'another team member'
          return `Appointment will be handled by ${newPerson} (was ${oldPerson})`
        })()}
        defaultMessage={assigneeTemplate.message || (() => {
          let currentUserName = 'Our team'
          try {
            const u = JSON.parse(localStorage.getItem('user') || '{}')
            if (u.firstName && u.lastName) currentUserName = `${u.firstName} ${u.lastName}`
          } catch {}
          const oldPerson = `${cj?.assigned_user_first_name || ''} ${cj?.assigned_user_last_name || ''}`.trim() || 'our team member'
          const sel = users.find((u) => u.id === pendingAssignee)
          const newPerson = sel ? `${sel.first_name} ${sel.last_name}` : 'another team member'
          return `Dear ${cj?.first_name || 'customer'},

I wanted to inform you that your appointment will be handled by a different team member.

Previously: ${oldPerson}
New: ${newPerson}

If you have any questions, feel free to reply to this email.

Kind regards,
${currentUserName}`
        })()}
      >
        <div className="-mx-1 max-h-[45vh] space-y-1.5 overflow-y-auto px-1 py-0.5">
          {users.map((u) => {
            const name = `${u.first_name || ''} ${u.last_name || ''}`.trim() || u.email || `#${u.id}`
            const selected = pendingAssignee === u.id
            const isCurrent = Number(cj?.assigned_user_id) === Number(u.id)
            return (
              <button
                key={u.id}
                type="button"
                onClick={() => void pickAssignee(u.id)}
                className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left ring-1 ring-inset transition-colors ${
                  selected ? 'bg-gray-900 text-white ring-gray-900' : 'bg-gray-50 text-gray-900 ring-gray-200/70 hover:bg-gray-100'
                }`}
              >
                <span
                  className={`flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
                    selected ? 'bg-white text-gray-900' : 'bg-[#193434] text-white'
                  }`}
                >
                  {initials(name)}
                </span>
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{name}</span>
                {isCurrent && (
                  <span className={`text-[11px] font-medium ${selected ? 'text-white/70' : 'text-gray-400'}`}>
                    {t('app.jobView.currentAssignee', 'Current')}
                  </span>
                )}
                {selected && <CheckIcon className="h-4 w-4 flex-shrink-0" strokeWidth={2.5} />}
              </button>
            )
          })}
          {users.length === 0 && <p className="py-4 text-center text-sm text-gray-500">{t('app.jobView.noTeam', 'No team members found')}</p>}
        </div>
      </ConfirmModal>

      <ConfirmModal
        isOpen={showCancelModal}
        onClose={() => {
          setShowCancelModal(false)
          setCancelTemplate({ subject: '', message: '' })
          setChargeCancellationFee(true)
          chargeCancellationFeeRef.current = true
        }}
        onConfirm={confirmCancelJob}
        title={t('app.jobView.cancelTitle', 'Cancel job')}
        description={t('app.jobView.cancelDesc', 'The visit is marked as cancelled and stays in the history.')}
        confirmLabel={t('app.jobView.cancelConfirm', 'Cancel job')}
        cancelLabel={t('app.jobView.keepJob', 'Keep job')}
        tone="danger"
        defaultEmail={clientEmail}
        defaultSubject={cancelTemplate.subject || `Job Cancelled: ${currentJob?.title || 'Job'}`}
        defaultMessage={cancelTemplate.message || (() => {
          const jobData = jobDetails || currentJob
          let userName = 'Our team'
          try {
            const u = JSON.parse(localStorage.getItem('user') || '{}')
            if (u.firstName && u.lastName) userName = `${u.firstName} ${u.lastName}`
          } catch {}
          return `Dear ${(jobData as any)?.first_name || 'customer'},

We regret to inform you that your job "${jobData?.title || 'scheduled job'}" has been cancelled.

If you would like to reschedule or have any questions, please don't hesitate to contact us.

Kind regards,
${userName}`
        })()}
      >
        {cancellationFeeSettings?.enabled && (cancellationFeeSettings.price || 0) > 0 && (
          <label className="flex cursor-pointer items-start gap-3 rounded-lg bg-amber-50 px-3 py-3 ring-1 ring-inset ring-amber-200">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 rounded border-gray-300 accent-amber-700"
              checked={chargeCancellationFee}
              onChange={(e) => {
                const next = e.target.checked
                setChargeCancellationFee(next)
                chargeCancellationFeeRef.current = next
              }}
            />
            <span className="min-w-0">
              <span className="block text-sm font-semibold text-gray-900">
                {t('app.jobView.chargeFee', 'Charge {title}').replace('{title}', cancellationFeeSettings.title || t('app.jobView.cancellationFee', 'cancellation fee'))}
              </span>
              <span className="mt-0.5 block text-xs text-gray-600">
                {t('app.jobView.chargeFeeDesc', '{amount} — added as an invoiceable fee for this date').replace(
                  '{amount}',
                  formatMoney(cancellationFeeSettings.price, companyCountryCode),
                )}
              </span>
            </span>
          </label>
        )}
      </ConfirmModal>
    </>
  )
}
