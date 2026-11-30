'use client'

import React, { useEffect, useRef, useState } from 'react'
import { XMarkIcon } from '@heroicons/react/24/outline'
import { useAppI18n } from './I18nProvider'

interface ConfirmModalProps {
  isOpen: boolean
  title: string
  description?: string
  confirmLabel?: string
  cancelLabel?: string
  onClose: () => void
  onConfirm: (opts: { notify: boolean, message: string, subject: string, email?: string }) => void
  defaultMessage?: string | (() => string)
  defaultSubject?: string | (() => string)
  defaultEmail?: string
  enableNotification?: boolean
  isSubmitting?: boolean
  children?: React.ReactNode
  /** When this key changes while the modal is open, message & subject are refreshed from defaults (without resetting notify/email). Use for live-updating templates. */
  syncKey?: string
  tone?: 'default' | 'danger'
}

const inputClass =
  'w-full rounded-lg border border-gray-200 bg-white px-3 text-base text-gray-900 placeholder:text-gray-400 focus:border-gray-400 focus:outline-none sm:text-sm'

export default function ConfirmModal({
  isOpen,
  title,
  description,
  confirmLabel,
  cancelLabel,
  onClose,
  onConfirm,
  defaultMessage = '',
  defaultSubject = '',
  defaultEmail = '',
  enableNotification = true,
  isSubmitting = false,
  children,
  syncKey,
  tone = 'default',
}: ConfirmModalProps) {
  const { t } = useAppI18n()
  const confirmText = confirmLabel ?? t('app.common.confirm', 'Confirm')
  const cancelText = cancelLabel ?? t('app.common.cancel', 'Cancel')
  const [notify, setNotify] = useState(false)
  const [message, setMessage] = useState(typeof defaultMessage === 'function' ? (defaultMessage as () => string)() : defaultMessage)
  const [subject, setSubject] = useState(typeof defaultSubject === 'function' ? (defaultSubject as () => string)() : defaultSubject)
  const [email, setEmail] = useState(defaultEmail)

  const defaultMessageRef = useRef(defaultMessage)
  const defaultSubjectRef = useRef(defaultSubject)
  const defaultEmailRef = useRef(defaultEmail)
  defaultMessageRef.current = defaultMessage
  defaultSubjectRef.current = defaultSubject
  defaultEmailRef.current = defaultEmail

  const prevSyncKeyRef = useRef(syncKey)

  useEffect(() => {
    if (isOpen) {
      const msg = defaultMessageRef.current
      const subj = defaultSubjectRef.current
      const em = defaultEmailRef.current
      prevSyncKeyRef.current = syncKey
      setNotify(false)
      setMessage(typeof msg === 'function' ? (msg as () => string)() : (msg || ''))
      setSubject(typeof subj === 'function' ? (subj as () => string)() : (subj || ''))
      setEmail(em || '')
    }
  }, [isOpen]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!isOpen || syncKey === prevSyncKeyRef.current) return
    prevSyncKeyRef.current = syncKey
    const msg = defaultMessageRef.current
    const subj = defaultSubjectRef.current
    setMessage(typeof msg === 'function' ? (msg as () => string)() : (msg || ''))
    setSubject(typeof subj === 'function' ? (subj as () => string)() : (subj || ''))
  }, [isOpen, syncKey])

  useEffect(() => {
    if (!isOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSubmitting) onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [isOpen, isSubmitting, onClose])

  if (!isOpen) return null

  return (
    <div className="fixed inset-0 z-[60]">
      <div className="absolute inset-0 bg-black/40 animate-backdrop-in" onClick={() => !isSubmitting && onClose()} />
      <div className="pointer-events-none absolute inset-0 flex items-end justify-center sm:items-center sm:p-4">
        <div
          role="dialog"
          aria-modal="true"
          aria-label={title}
          className="pointer-events-auto flex max-h-[92dvh] w-full max-w-md flex-col overflow-hidden rounded-t-xl bg-white shadow-xl animate-sheet-in-bottom sm:max-h-[85vh] sm:rounded-xl sm:animate-pop"
        >
          <div className="flex items-start gap-3 px-5 pb-2 pt-4 sm:pt-5">
            <div className="min-w-0 flex-1">
              <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-gray-200 sm:hidden" />
              <h3 className="text-lg font-semibold tracking-tight text-gray-900">{title}</h3>
              {description && <p className="mt-1 text-sm text-gray-500">{description}</p>}
            </div>
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="-mr-1.5 -mt-0.5 hidden h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg text-gray-400 hover:bg-gray-100 hover:text-gray-700 sm:flex"
              aria-label={cancelText}
            >
              <XMarkIcon className="h-5 w-5" />
            </button>
          </div>

          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-5 pb-4 pt-2">
            {children}

            {enableNotification && (
              <div className="rounded-lg bg-gray-50 ring-1 ring-inset ring-gray-200/70">
                <label className="flex cursor-pointer items-center gap-3 px-3 py-3">
                  <span className="min-w-0 flex-1 text-sm font-medium text-gray-900">{t('app.modal.notifyCustomer', 'Notify customer')}</span>
                  <input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} className="peer sr-only" />
                  <span
                    aria-hidden
                    className="relative h-6 w-10 flex-shrink-0 rounded-full bg-gray-300 transition-colors after:absolute after:left-0.5 after:top-0.5 after:h-5 after:w-5 after:rounded-full after:bg-white after:shadow after:transition-transform peer-checked:bg-[#193434] peer-checked:after:translate-x-4 peer-focus-visible:ring-2 peer-focus-visible:ring-gray-400"
                  />
                </label>
                {notify && (
                  <div className="space-y-3 border-t border-gray-200/70 px-3 pb-3 pt-3">
                    <label className="block">
                      <span className="mb-1 block text-xs font-medium text-gray-600">{t('app.modal.sendTo', 'Send to')}</span>
                      <input
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="client@example.com"
                        className={`${inputClass} h-10`}
                      />
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-xs font-medium text-gray-600">{t('app.modal.subject', 'Subject')}</span>
                      <input
                        type="text"
                        value={subject}
                        onChange={(e) => setSubject(e.target.value)}
                        className={`${inputClass} h-10`}
                        placeholder={t('app.modal.subjectPlaceholder', 'Email subject...')}
                      />
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-xs font-medium text-gray-600">{t('app.modal.message', 'Message')}</span>
                      <textarea
                        value={message}
                        onChange={(e) => setMessage(e.target.value)}
                        rows={6}
                        className={`${inputClass} resize-none py-2.5 leading-relaxed`}
                        placeholder={t('app.modal.messagePlaceholder', 'Email message to customer...')}
                      />
                    </label>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 border-t border-gray-100 px-5 pb-[calc(0.75rem+var(--app-safe-bottom))] pt-3 sm:justify-end sm:pb-3">
            <button
              type="button"
              onClick={onClose}
              className="h-11 flex-1 rounded-lg border border-gray-200 px-4 text-sm font-semibold text-gray-700 transition-colors hover:bg-gray-50 sm:h-10 sm:flex-none"
              disabled={isSubmitting}
            >
              {cancelText}
            </button>
            <button
              type="button"
              onClick={() => onConfirm({ notify, message, subject, email: notify ? email : undefined })}
              disabled={isSubmitting}
              className={`flex h-11 flex-1 items-center justify-center gap-2 rounded-lg px-5 text-sm font-semibold text-white transition-colors disabled:opacity-50 sm:h-10 sm:flex-none ${
                tone === 'danger' ? 'bg-red-600 hover:bg-red-700' : 'bg-[#193434] hover:bg-[#244444]'
              }`}
            >
              {isSubmitting && <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />}
              {isSubmitting ? t('app.common.saving', 'Saving...') : confirmText}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
