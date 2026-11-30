'use client'

import { useEffect, useRef, useState } from 'react'
import { LockClosedIcon, PlusIcon, PencilIcon, TrashIcon } from '@heroicons/react/24/outline'
import { apiUrl } from '../../utils/api'
import { useAppI18n } from '../I18nProvider'

type ClientNote = {
  id: number
  note: string
  updatedAt: string | null
  createdAt?: string | null
}

export default function ClientNotesCard({
  clientId,
  readOnly = false,
  variant = 'card',
}: {
  clientId: string | number
  readOnly?: boolean
  variant?: 'card' | 'section'
}) {
  const { t, locale } = useAppI18n()
  const dateLocale = locale === 'da' ? 'da-DK' : 'en-GB'
  const [notes, setNotes] = useState<ClientNote[]>([])
  const [loading, setLoading] = useState(true)
  const [editingId, setEditingId] = useState<number | 'new' | null>(null)
  const [draft, setDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  const starters = [
    t('app.clientNotes.starterCode', 'Door code: '),
    t('app.clientNotes.starterKey', 'Key: '),
    t('app.clientNotes.starterParking', 'Parking: '),
    t('app.clientNotes.starterPets', 'Pets: '),
    t('app.clientNotes.starterCall', 'Call before arriving'),
  ]

  const load = async () => {
    setLoading(true)
    setError(null)
    try {
      const token = localStorage.getItem('token')
      const res = await fetch(apiUrl(`/clients/${clientId}/secure-notes`), {
        headers: { Authorization: `Bearer ${token}` },
      })
      const data = await res.json().catch(() => ({}))
      if (res.ok && Array.isArray(data.notes)) setNotes(data.notes)
      else {
        setNotes([])
        setError(data.error || t('app.clientNotes.errLoad', 'Could not load notes'))
      }
    } catch {
      setNotes([])
      setError(t('app.clientNotes.errLoad', 'Could not load notes'))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (clientId) void load()
  }, [clientId])

  const startEdit = (id: number | 'new', text: string) => {
    setEditingId(id)
    setDraft(text)
    setError(null)
    requestAnimationFrame(() => {
      const el = textareaRef.current
      if (!el) return
      el.focus()
      el.setSelectionRange(text.length, text.length)
    })
  }

  const cancel = () => {
    setEditingId(null)
    setDraft('')
    setError(null)
  }

  const save = async () => {
    if (editingId === null || saving) return
    if (!draft.trim()) {
      setError(t('app.clientNotes.errEmpty', 'Write something first'))
      return
    }
    setSaving(true)
    setError(null)
    try {
      const token = localStorage.getItem('token')
      const isNew = editingId === 'new'
      const res = await fetch(
        apiUrl(isNew ? `/clients/${clientId}/secure-notes` : `/clients/${clientId}/secure-notes/${editingId}`),
        {
          method: isNew ? 'POST' : 'PUT',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ note: draft }),
        },
      )
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'save failed')
      cancel()
      await load()
    } catch {
      setError(t('app.clientNotes.errSave', 'Could not save the note'))
    } finally {
      setSaving(false)
    }
  }

  const remove = async (id: number) => {
    if (!window.confirm(t('app.clientNotes.deleteConfirm', 'Delete this note?'))) return
    setError(null)
    try {
      const token = localStorage.getItem('token')
      const res = await fetch(apiUrl(`/clients/${clientId}/secure-notes/${id}`), {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      })
      if (!res.ok) throw new Error('delete failed')
      if (editingId === id) cancel()
      await load()
    } catch {
      setError(t('app.clientNotes.errDelete', 'Could not delete the note'))
    }
  }

  const composer = (
    <div className="mt-3">
      <textarea
        ref={textareaRef}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        rows={4}
        placeholder={t('app.clientNotes.placeholder', 'Door code, keys, pets, where to park, what to watch out for…')}
        className="w-full resize-none rounded-lg border border-amber-200 bg-white p-3 text-base text-gray-800 placeholder-gray-400 focus:border-amber-300 focus:outline-none focus:ring-2 focus:ring-amber-200 sm:text-sm"
      />
      {editingId === 'new' && !draft && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {starters.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => startEdit('new', s)}
              className="rounded-md bg-white px-2.5 py-1 text-xs font-medium text-amber-800 ring-1 ring-inset ring-amber-200 hover:bg-amber-100"
            >
              {s.trim()}
            </button>
          ))}
        </div>
      )}
      {error && <p className="mt-2 text-xs text-red-600">{error}</p>}
      <div className="mt-2 flex justify-end gap-2">
        <button type="button" onClick={cancel} disabled={saving} className="rounded-lg px-3 py-2 text-sm font-medium text-gray-600 hover:bg-white/70">
          {t('app.common.cancel', 'Cancel')}
        </button>
        <button
          type="button"
          onClick={save}
          disabled={saving}
          className="rounded-lg bg-[#193434] px-4 py-2 text-sm font-semibold text-white hover:bg-[#244444] disabled:opacity-60"
        >
          {saving ? t('app.common.saving', 'Saving…') : t('app.common.save', 'Save')}
        </button>
      </div>
    </div>
  )

  return (
    <div className={variant === 'section' ? 'bg-amber-50/60 px-4 py-4 sm:px-5' : 'rounded-lg border border-amber-200/70 bg-amber-50/70 p-4 sm:p-5'}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-primary-500">{t('app.clientNotes.title', 'Notes for the team')}</h3>
          <p className="mt-0.5 flex items-center gap-1 text-[11px] text-amber-800/70">
            <LockClosedIcon className="h-3 w-3" />
            {t('app.clientNotes.encrypted', 'Encrypted. Only your team can read them.')}
          </p>
        </div>
        {!readOnly && !loading && editingId === null && notes.length > 0 && (
          <button
            type="button"
            onClick={() => startEdit('new', '')}
            className="inline-flex flex-shrink-0 items-center gap-1 rounded-md bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 ring-1 ring-inset ring-amber-200 hover:bg-amber-100"
          >
            <PlusIcon className="h-3.5 w-3.5" />
            {t('app.clientNotes.add', 'Add note')}
          </button>
        )}
      </div>

      {loading ? (
        <div className="mt-3 h-12 animate-pulse rounded-lg bg-white/60" />
      ) : (
        <>
          {notes.length > 0 && (
            <ul className="mt-3 space-y-2">
              {notes.map((n) =>
                editingId === n.id ? (
                  <li key={n.id}>{composer}</li>
                ) : (
                  <li key={n.id} className="group rounded-lg bg-white px-3.5 py-3 shadow-[0_1px_0_rgba(0,0,0,0.03)]">
                    <p className="whitespace-pre-wrap break-words text-[14px] leading-relaxed text-gray-800">{n.note}</p>
                    <div className="mt-1.5 flex items-center justify-between gap-2">
                      <span className="text-[11px] text-gray-400">
                        {n.updatedAt
                          ? t('app.clientNotes.updated', 'Updated {date}').replace(
                              '{date}',
                              new Date(n.updatedAt).toLocaleDateString(dateLocale, { day: 'numeric', month: 'short', year: 'numeric' }),
                            )
                          : ''}
                      </span>
                      {!readOnly && editingId === null && (
                        <span className="flex gap-1">
                          <button
                            type="button"
                            onClick={() => startEdit(n.id, n.note)}
                            className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-primary-500"
                            aria-label={t('app.clientNotes.edit', 'Edit note')}
                          >
                            <PencilIcon className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => remove(n.id)}
                            className="rounded-lg p-1.5 text-gray-400 hover:bg-red-50 hover:text-red-600"
                            aria-label={t('app.clientNotes.delete', 'Delete note')}
                          >
                            <TrashIcon className="h-4 w-4" />
                          </button>
                        </span>
                      )}
                    </div>
                  </li>
                ),
              )}
            </ul>
          )}

          {editingId === 'new' ? (
            composer
          ) : notes.length === 0 && !readOnly ? (
            <button
              type="button"
              onClick={() => startEdit('new', '')}
              className="mt-3 flex w-full items-center gap-3 rounded-lg border border-dashed border-amber-300 bg-white/60 px-4 py-3.5 text-left hover:border-amber-300 hover:bg-white"
            >
              <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-800">
                <PlusIcon className="h-5 w-5" />
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-amber-900">{t('app.clientNotes.emptyTitle', 'Add a note for whoever visits')}</span>
                <span className="block text-xs text-amber-800/70">{t('app.clientNotes.emptyHint', 'Door code, keys, pets, parking. Add them to a job note with one tap when you book.')}</span>
              </span>
            </button>
          ) : null}

          {editingId === null && error && <p className="mt-2 text-xs text-red-600">{error}</p>}
        </>
      )}
    </div>
  )
}
