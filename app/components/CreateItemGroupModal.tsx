'use client'

import { useEffect, useState } from 'react'
import { XMarkIcon, CurrencyDollarIcon, ClockIcon, Squares2X2Icon, CheckIcon, LockClosedIcon } from '@heroicons/react/24/outline'
import { apiUrl } from '../utils/api'
import { useAppI18n } from './I18nProvider'

interface EditableGroup {
  id: number
  name: string
  meta_fields: string[]
  item_count: number
  is_system?: boolean
}

interface CreateItemGroupModalProps {
  isOpen: boolean
  onClose: () => void
  onCreated: () => void
  /** When set, the modal edits this group instead of creating a new one. */
  group?: EditableGroup | null
}

export default function CreateItemGroupModal({ isOpen, onClose, onCreated, group = null }: CreateItemGroupModalProps) {
  const { t } = useAppI18n()
  const [name, setName] = useState('')
  const [meta, setMeta] = useState<string[]>(['price', 'quantity'])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const isSystem = !!group?.is_system

  useEffect(() => {
    if (!isOpen) return
    setName(group?.name ?? '')
    setMeta(group?.meta_fields?.length ? group.meta_fields : ['price', 'quantity'])
    setError('')
  }, [isOpen, group])

  if (!isOpen) return null

  const fieldOptions = [
    {
      key: 'price',
      label: t('app.items.fieldPrice', 'Price'),
      hint: t('app.items.fieldPriceHint', 'Always on. What the client pays.'),
      Icon: CurrencyDollarIcon,
      locked: true,
    },
    {
      key: 'duration',
      label: t('app.items.fieldDuration', 'Duration'),
      hint: t('app.items.fieldDurationHint', 'Time on site. Used to plan the day and routes.'),
      Icon: ClockIcon,
      locked: isSystem,
    },
    {
      key: 'quantity',
      label: t('app.items.fieldQuantity', 'Quantity'),
      hint: t('app.items.fieldQuantityHint', 'Sell several at once, like products or materials.'),
      Icon: Squares2X2Icon,
      locked: isSystem,
    },
  ]

  const toggleMeta = (key: string) => {
    if (key === 'price' || isSystem) return
    setMeta((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]))
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      const token = localStorage.getItem('token')
      const res = await fetch(apiUrl(group ? `/item-groups/${group.id}` : '/item-groups'), {
        method: group ? 'PUT' : 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(
          isSystem
            ? { name: name.trim() }
            : { name: name.trim(), meta_fields: meta.includes('price') ? meta : ['price', ...meta] },
        ),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Failed to save group')
      onCreated()
      onClose()
    } catch (err: any) {
      setError(err?.message || 'Failed to save group')
    } finally {
      setBusy(false)
    }
  }

  const removeGroup = async () => {
    if (!group) return
    if (!window.confirm(t('app.items.deleteGroupConfirm', 'Delete this group?'))) return
    setBusy(true)
    setError('')
    try {
      const token = localStorage.getItem('token')
      const res = await fetch(apiUrl(`/item-groups/${group.id}`), {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Failed to delete group')
      onCreated()
      onClose()
    } catch (err: any) {
      setError(err?.message || 'Failed to delete group')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 animate-backdrop-in sm:items-center sm:p-4" onClick={onClose}>
      <div
        className="w-full max-w-md rounded-t-xl bg-white p-5 pb-[calc(1.25rem+var(--app-safe-bottom))] shadow-xl animate-sheet-in-bottom sm:rounded-xl sm:p-6 sm:animate-pop"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-1 flex items-center justify-between">
          <h2 className="text-lg font-semibold text-gray-900">
            {group ? t('app.items.groupSettings', 'Group settings') : t('app.items.newGroup', 'New group')}
          </h2>
          <button type="button" onClick={onClose} className="rounded-md p-1.5 text-gray-500 hover:bg-gray-100">
            <XMarkIcon className="h-5 w-5" />
          </button>
        </div>
        <p className="mb-5 text-sm text-gray-500">
          {isSystem
            ? t('app.items.systemGroupExplain', 'This is your default group. You can rename it, but its fields stay price and duration.')
            : t(
                'app.items.groupExplain',
                'A group is a shelf for similar items. The fields you pick here are the fields every item in the group gets.',
              )}
        </p>
        <form onSubmit={submit} className="space-y-5">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-gray-600">
              {t('app.items.groupName', 'Group name')}
            </label>
            <input
              autoFocus={!group}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('app.items.groupNamePlaceholder', 'e.g. Products, Materials, Extras')}
              className="h-11 w-full rounded-lg border border-gray-200 px-3.5 text-base focus:border-gray-400 focus:outline-none focus:ring-2 focus:ring-gray-900/5 sm:text-sm"
              maxLength={80}
              required
            />
          </div>
          <div>
            <label className="mb-2 block text-xs font-medium text-gray-600">
              {t('app.items.metaFields', 'Fields on every item')}
            </label>
            <div className="divide-y divide-gray-100 overflow-hidden rounded-lg border border-gray-200">
              {fieldOptions
                .filter(({ key }) => !isSystem || meta.includes(key))
                .map(({ key, label, hint, Icon, locked }) => {
                  const on = meta.includes(key)
                  return (
                    <button
                      key={key}
                      type="button"
                      disabled={locked}
                      onClick={() => toggleMeta(key)}
                      className={`flex w-full items-center gap-3 px-3.5 py-3 text-left transition-colors ${locked ? 'cursor-default' : 'hover:bg-gray-50'}`}
                    >
                      <Icon className={`h-5 w-5 flex-shrink-0 ${on ? 'text-gray-900' : 'text-gray-400'}`} />
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-medium text-gray-900">{label}</span>
                        <span className="block text-xs text-gray-500">{hint}</span>
                      </span>
                      {locked ? (
                        <LockClosedIcon className="h-4 w-4 flex-shrink-0 text-gray-300" />
                      ) : (
                        <span
                          className={`flex h-5 w-5 flex-shrink-0 items-center justify-center rounded border ${
                            on ? 'border-gray-900 bg-gray-900 text-white' : 'border-gray-300'
                          }`}
                        >
                          {on && <CheckIcon className="h-3 w-3" strokeWidth={3} />}
                        </span>
                      )}
                    </button>
                  )
                })}
            </div>
          </div>
          {error && <p className="text-sm text-red-600">{error}</p>}
          <div className="flex items-center gap-2 pt-1">
            {group && !isSystem && (
              <button
                type="button"
                onClick={removeGroup}
                disabled={busy || group.item_count > 0}
                title={group.item_count > 0 ? t('app.items.deleteGroupBlocked', 'Move or archive the items first') : undefined}
                className="rounded-lg px-3 py-2 text-sm font-medium text-red-600 hover:bg-red-50 disabled:text-gray-300 disabled:hover:bg-transparent"
              >
                {t('app.items.deleteGroup', 'Delete group')}
              </button>
            )}
            <div className="flex-1" />
            <button type="button" onClick={onClose} className="rounded-lg px-3.5 py-2 text-sm text-gray-600 hover:bg-gray-100">
              {t('app.common.cancel', 'Cancel')}
            </button>
            <button
              type="submit"
              disabled={busy || !name.trim()}
              className="rounded-lg bg-[#193434] px-4 py-2 text-sm font-semibold text-white hover:bg-[#244444] disabled:opacity-40"
            >
              {busy
                ? t('app.common.saving', 'Saving…')
                : group
                  ? t('app.common.save', 'Save')
                  : t('app.items.createGroup', 'Create group')}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
