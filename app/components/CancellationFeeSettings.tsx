'use client'

import { useEffect, useState } from 'react'
import { apiUrl } from '../utils/api'
import { formatMoney } from '../config/countryRules'
import { useCompanyCountryCode } from '../hooks/useCompanyCountryCode'
import { useAppI18n } from './I18nProvider'
import { requestGuidesRefresh } from '../config/guideEvents'
import {
  SettingsSection,
  SettingsRow,
  SettingsToggle,
  SettingsInput,
  SettingsButton,
  SettingsErrorNote,
} from './settings/SettingsUI'

type FeeSettings = {
  enabled: boolean
  title: string
  price: number
  service_id: number | null
}

/**
 * Cancellation fee, shown as a section on the Invoices settings page. The fee
 * is backed by a hidden system item, so it can be added to a cancelled job and
 * invoiced like any other line.
 */
export default function CancellationFeeSettings() {
  const { t } = useAppI18n()
  const country = useCompanyCountryCode()
  const [settings, setSettings] = useState<FeeSettings | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [draftTitle, setDraftTitle] = useState('Cancellation fee')
  const [draftPrice, setDraftPrice] = useState('0')
  const [draftEnabled, setDraftEnabled] = useState(false)
  const [dirty, setDirty] = useState(false)

  const load = async () => {
    try {
      setLoading(true)
      setError('')
      const token = localStorage.getItem('token')
      const res = await fetch(apiUrl('/services/cancellation-fee'), {
        headers: { Authorization: `Bearer ${token}` },
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Failed to load')
      const fee = data.cancellationFee as FeeSettings
      setSettings(fee)
      setDraftEnabled(!!fee.enabled)
      setDraftTitle(fee.title || 'Cancellation fee')
      setDraftPrice(String(fee.price ?? 0))
      setDirty(false)
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Failed to load cancellation fee')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [])

  const persist = async (next: { enabled: boolean; title: string; price: number }) => {
    try {
      setSaving(true)
      setError('')
      const token = localStorage.getItem('token')
      const res = await fetch(apiUrl('/services/cancellation-fee'), {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          enabled: next.enabled,
          title: next.title.trim() || 'Cancellation fee',
          price: next.price,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Failed to save')
      const fee = data.cancellationFee as FeeSettings
      setSettings(fee)
      setDraftEnabled(!!fee.enabled)
      setDraftTitle(fee.title || 'Cancellation fee')
      setDraftPrice(String(fee.price ?? 0))
      setDirty(false)
      requestGuidesRefresh()
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Failed to save')
      if (settings) setDraftEnabled(!!settings.enabled)
    } finally {
      setSaving(false)
    }
  }

  const parsedPrice = () => {
    const price = parseFloat(draftPrice)
    return Number.isFinite(price) && price >= 0 ? price : 0
  }

  const toggleEnabled = (enabled: boolean) => {
    setDraftEnabled(enabled)
    void persist({ enabled, title: draftTitle, price: parsedPrice() })
  }

  const saveEdits = () => {
    const price = parseFloat(draftPrice)
    if (Number.isNaN(price) || price < 0) {
      setError(t('app.items.feeInvalidPrice', 'Enter a valid fee amount'))
      return
    }
    void persist({ enabled: draftEnabled, title: draftTitle, price })
  }

  return (
    <SettingsSection
      title={t('app.items.feeTitle', 'Cancellation fee')}
      description={t(
        'app.items.feeHintSettings',
        'Charge a fixed fee when a client cancels too late. When you cancel a job you can add the fee, and it is invoiced like any other line.',
      )}
      action={
        dirty ? (
          <SettingsButton onClick={saveEdits} disabled={saving}>
            {saving ? t('app.common.saving', 'Saving…') : t('app.common.save', 'Save')}
          </SettingsButton>
        ) : undefined
      }
    >
      {loading && !settings ? (
        <div className="flex justify-center py-6">
          <div className="h-6 w-6 animate-spin rounded-full border-2 border-gray-300 border-t-gray-900" />
        </div>
      ) : (
        <>
          <SettingsRow
            title={t('app.items.feeOffer', 'Offer a cancellation fee')}
            description={
              draftEnabled
                ? t('app.items.feeOnHint', 'Shown as an option whenever a job is cancelled.')
                : t('app.items.feeOffHint', 'Turned off. Cancelled jobs are never charged.')
            }
            control={
              <SettingsToggle
                checked={draftEnabled}
                onChange={toggleEnabled}
                disabled={saving}
                label={t('app.items.feeTitle', 'Cancellation fee')}
              />
            }
          />
          <SettingsRow
            htmlFor="cancellation-fee-title"
            stack
            title={t('app.items.feeName', 'Fee name')}
            description={t('app.items.feeNameHint', 'The line text your client sees on the invoice.')}
            control={
              <SettingsInput
                id="cancellation-fee-title"
                type="text"
                value={draftTitle}
                onChange={(e) => {
                  setDraftTitle(e.target.value)
                  setDirty(true)
                }}
                className="w-full sm:w-56"
              />
            }
          />
          <SettingsRow
            htmlFor="cancellation-fee-price"
            title={t('app.items.feeAmount', 'Amount')}
            description={formatMoney(parsedPrice(), country)}
            control={
              <SettingsInput
                id="cancellation-fee-price"
                type="number"
                inputMode="decimal"
                min="0"
                step="0.01"
                value={draftPrice}
                onChange={(e) => {
                  setDraftPrice(e.target.value)
                  setDirty(true)
                }}
                className="w-28 sm:w-32"
              />
            }
          />
        </>
      )}
      {error && (
        <div className="mt-3">
          <SettingsErrorNote>{error}</SettingsErrorNote>
        </div>
      )}
    </SettingsSection>
  )
}
