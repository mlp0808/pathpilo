'use client'

import { useEffect, useState } from 'react'
import { XMarkIcon, ChevronDownIcon, MinusIcon, PlusIcon } from '@heroicons/react/24/outline'
import { apiUrl } from '../../utils/api'
import { getCountryRule } from '../../config/countryRules'
import { useCompanyCountryCode } from '../../hooks/useCompanyCountryCode'
import { useAppI18n } from '../I18nProvider'
import DurationField from './DurationField'

export type ItemFormService = {
  id: number
  title: string
  price: number | string
  duration_minutes: number
  default_quantity?: number | string
  bookkeeping_account?: string | null
}

const inputCls =
  'h-11 w-full rounded-lg border border-gray-200 bg-white px-3.5 text-base text-gray-900 placeholder-gray-400 transition-colors hover:border-gray-300 focus:border-gray-400 focus:outline-none focus:ring-2 focus:ring-gray-900/5 sm:text-sm'

/** Create or edit a catalog item. Fields follow the group's meta fields. */
export default function ItemFormSheet({
  isOpen,
  onClose,
  onSaved,
  service = null,
  groupId = null,
  groupName,
  metaFields = ['price', 'duration'],
}: {
  isOpen: boolean
  onClose: () => void
  onSaved: () => void
  service?: ItemFormService | null
  groupId?: number | null
  groupName?: string
  metaFields?: string[]
}) {
  const { t } = useAppI18n()
  const country = useCompanyCountryCode()
  const currency = getCountryRule(country).defaultCurrency
  const hasDuration = metaFields.includes('duration')
  const hasQuantity = metaFields.includes('quantity')
  const editing = !!service

  const [title, setTitle] = useState('')
  const [price, setPrice] = useState('')
  const [minutes, setMinutes] = useState(0)
  const [quantity, setQuantity] = useState('1')
  const [account, setAccount] = useState('')
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!isOpen) return
    setTitle(service?.title ?? '')
    setPrice(service ? String(service.price ?? '') : '')
    setMinutes(service ? Number(service.duration_minutes) || 0 : 0)
    setQuantity(String(service?.default_quantity ?? 1))
    setAccount(service?.bookkeeping_account || '')
    setAdvancedOpen(!!service?.bookkeeping_account)
    setError('')
  }, [isOpen, service])

  if (!isOpen) return null

  const stepQty = (dir: 1 | -1) => {
    const n = parseFloat(quantity) || 0
    const next = Math.max(1, Math.round((n + dir) * 1000) / 1000)
    setQuantity(String(next))
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const qty = hasQuantity ? parseFloat(quantity) : 1
    if (hasQuantity && (!Number.isFinite(qty) || qty <= 0)) {
      setError(t('app.items.invalidQty', 'Quantity must be a positive number'))
      return
    }
    const priceNum = parseFloat(price.replace(',', '.'))
    if (!Number.isFinite(priceNum) || priceNum < 0) {
      setError(t('app.items.invalidPrice', 'Enter a price, 0 or more'))
      return
    }
    setBusy(true)
    setError('')
    try {
      const token = localStorage.getItem('token')
      const body: Record<string, unknown> = {
        title: title.trim(),
        price: priceNum,
        duration_minutes: hasDuration ? minutes : 0,
        bookkeeping_account: account.trim() || null,
      }
      if (hasQuantity || !editing) body.default_quantity = hasQuantity ? qty : 1
      if (!editing && groupId != null) body.group_id = groupId
      const res = await fetch(apiUrl(editing ? `/services/${service!.id}` : '/services'), {
        method: editing ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(
          data.error ||
            (editing ? t('app.services.errUpdate', 'Failed to update service') : t('app.services.errCreate', 'Failed to create service')),
        )
        return
      }
      onSaved()
      onClose()
    } catch {
      setError(
        editing
          ? t('app.services.errNetworkUpdate', 'Network error: Failed to update service')
          : t('app.services.errNetworkCreate', 'Network error: Failed to create service'),
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 animate-backdrop-in sm:items-center sm:p-4" onClick={onClose}>
      <form
        onSubmit={submit}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-t-xl bg-white shadow-xl animate-sheet-in-bottom sm:max-h-[90vh] sm:rounded-xl sm:animate-pop"
      >
        <div className="flex items-start justify-between gap-3 px-5 pb-2 pt-5">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold text-gray-900">
              {editing ? t('app.items.editItem', 'Edit item') : t('app.items.newItem', 'New item')}
            </h2>
            {groupName && <p className="mt-0.5 truncate text-xs text-gray-500">{groupName}</p>}
          </div>
          <button type="button" onClick={onClose} className="-mr-1.5 rounded-md p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-600">
            <XMarkIcon className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 pb-5 pt-2">
          {error && <div className="rounded-lg bg-red-50 px-3 py-2.5 text-sm text-red-700">{error}</div>}

          <div>
            <label htmlFor="item-title" className="mb-1.5 block text-xs font-medium text-gray-600">
              {t('app.items.itemName', 'Name')}
            </label>
            <input
              id="item-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
              autoFocus={!editing}
              className={inputCls}
              placeholder={hasQuantity ? t('app.items.namePhProduct', 'e.g. Window soap 1 L') : t('app.items.namePhService', 'e.g. Window cleaning, outside')}
            />
          </div>

          <div className={`grid gap-4 ${hasQuantity || hasDuration ? 'sm:grid-cols-2' : ''}`}>
            <div>
              <label htmlFor="item-price" className="mb-1.5 block text-xs font-medium text-gray-600">
                {hasQuantity ? t('app.items.unitPrice', 'Unit price') : t('app.items.price', 'Price')}
              </label>
              <div className="relative">
                <input
                  id="item-price"
                  type="text"
                  inputMode="decimal"
                  value={price}
                  onChange={(e) => setPrice(e.target.value.replace(/[^0-9.,]/g, ''))}
                  required
                  className={`${inputCls} pr-14 tabular-nums`}
                  placeholder="0"
                />
                <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-sm font-medium text-gray-400">{currency}</span>
              </div>
            </div>

            {hasQuantity && (
              <div>
                <label htmlFor="item-qty" className="mb-1.5 block text-xs font-medium text-gray-600">
                  {t('app.items.defaultQty', 'Default quantity')}
                </label>
                <div className="flex h-11 items-stretch overflow-hidden rounded-lg border border-gray-200">
                  <button type="button" onClick={() => stepQty(-1)} className="flex w-11 items-center justify-center text-gray-500 hover:bg-gray-50" aria-label="-1">
                    <MinusIcon className="h-4 w-4" />
                  </button>
                  <input
                    id="item-qty"
                    type="text"
                    inputMode="decimal"
                    value={quantity}
                    onChange={(e) => setQuantity(e.target.value.replace(/[^0-9.,]/g, '').replace(',', '.'))}
                    className="min-w-0 flex-1 border-x border-gray-200 text-center text-base font-medium tabular-nums focus:outline-none sm:text-sm"
                  />
                  <button type="button" onClick={() => stepQty(1)} className="flex w-11 items-center justify-center text-gray-500 hover:bg-gray-50" aria-label="+1">
                    <PlusIcon className="h-4 w-4" />
                  </button>
                </div>
              </div>
            )}

            {hasDuration && (
              <div className={hasQuantity ? 'sm:col-span-2' : ''}>
                <label htmlFor="item-duration" className="mb-1.5 block text-xs font-medium text-gray-600">
                  {t('app.items.timeOnSite', 'Time on site')}
                </label>
                <DurationField id="item-duration" value={minutes} onChange={setMinutes} label={t('app.items.timeOnSite', 'Time on site')} />
              </div>
            )}
          </div>

          <div className="border-t border-gray-100 pt-1">
            <button
              type="button"
              onClick={() => setAdvancedOpen((v) => !v)}
              aria-expanded={advancedOpen}
              className="flex w-full items-center justify-between py-2.5 text-left text-sm font-medium text-gray-700 hover:text-gray-900"
            >
              {t('app.items.advanced', 'Advanced')}
              <ChevronDownIcon className={`h-4 w-4 text-gray-400 transition-transform ${advancedOpen ? 'rotate-180' : ''}`} />
            </button>
            {advancedOpen && (
              <div className="pb-1 pt-1">
                <label htmlFor="item-account" className="mb-1.5 block text-xs font-medium text-gray-600">
                  {t('app.services.bookkeepingAccount', 'Bookkeeping account')}
                </label>
                <input
                  id="item-account"
                  value={account}
                  onChange={(e) => setAccount(e.target.value)}
                  maxLength={32}
                  className={inputCls}
                  placeholder={t('app.items.accountPh', 'e.g. 1010')}
                />
                <p className="mt-1.5 text-xs text-gray-500">
                  {t('app.items.accountHint', 'Used when invoices are exported to your accounting system.')}
                </p>
              </div>
            )}
          </div>
        </div>

        <div className="flex gap-2 border-t border-gray-100 bg-white px-5 pb-[calc(0.75rem+var(--app-safe-bottom))] pt-3">
          <button
            type="button"
            onClick={onClose}
            className="h-11 flex-1 rounded-lg border border-gray-200 text-sm font-medium text-gray-700 hover:bg-gray-50 sm:flex-none sm:px-5"
          >
            {t('app.common.cancel', 'Cancel')}
          </button>
          <button
            type="submit"
            disabled={busy || !title.trim()}
            className="h-11 flex-[2] rounded-lg bg-[#193434] text-sm font-semibold text-white hover:bg-[#244444] disabled:opacity-40 sm:ml-auto sm:flex-none sm:px-6"
          >
            {busy
              ? t('app.common.saving', 'Saving…')
              : editing
                ? t('app.common.save', 'Save')
                : t('app.items.addItem', 'Add item')}
          </button>
        </div>
      </form>
    </div>
  )
}
