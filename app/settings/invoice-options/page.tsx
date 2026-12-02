'use client'

import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { useAppI18n } from '../../components/I18nProvider'
import { apiUrl } from '../../utils/api'
import { useCompanyCountryCode } from '../../hooks/useCompanyCountryCode'
import {
  isBankTransferConfigComplete,
  bankSchemeFor,
  localBankCodeLabels,
  validateBankTransferForEnable,
  type BankTransferConfig,
} from '../../utils/bankTransfer'
import { BuildingLibraryIcon, CreditCardIcon, ChevronDownIcon } from '@heroicons/react/24/outline'
import { getCountryRule } from '../../config/countryRules'
import {
  InvoiceSendEmailCard,
  InvoiceDueReminderCard,
} from '../../components/settings/InvoiceEmailSettings'
import CancellationFeeSettings from '../../components/CancellationFeeSettings'
import {
  SettingsHeader,
  SettingsSection,
  SettingsRow,
  SettingsField,
  SettingsToggle,
  SettingsInput,
  SettingsTextarea,
  SettingsHint,
  SettingsErrorNote,
  SettingsSaveButton,
  SettingsScrollSaveBanner,
} from '../../components/settings/SettingsUI'

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

type InvoiceDefaults = {
  invoiceDefaultDueDays: number | ''
  invoiceDefaultPaymentTerms: string
  /** Digits only; may include leading zeros (e.g. "00001"). */
  invoiceNextNumber: string
  maxNumericInvoice: number
  invoiceNumberingConfigured: boolean
  /** null = not yet configured (use country default); true/false = explicit */
  invoiceVatEnabled: boolean | null
  /** null = not yet configured (use country default) */
  invoiceDefaultTaxRate: number | null
}

type PaymentConfig = BankTransferConfig & {
  [key: string]: unknown
}

interface PaymentOption {
  provider: string
  title: string
  description: string
  enabled: boolean
  capabilities: string[]
  config: PaymentConfig
}

type PaymentDraft = {
  enabled: boolean
  config: PaymentConfig
}

type SavableInvoiceDefaults = Pick<
  InvoiceDefaults,
  | 'invoiceDefaultDueDays'
  | 'invoiceDefaultPaymentTerms'
  | 'invoiceNextNumber'
  | 'invoiceVatEnabled'
  | 'invoiceDefaultTaxRate'
>


const DEFAULT_DUE_DAYS = 14


export default function InvoiceOptionsPage() {
  const { t } = useAppI18n()
  const countryCode = useCompanyCountryCode()

  const [defaultsLoading, setDefaultsLoading] = useState(true)
  const [defaultsSaving, setDefaultsSaving] = useState(false)
  const [defaultsError, setDefaultsError] = useState('')
  const savedDefaultsRef = useRef<SavableInvoiceDefaults>({
    invoiceDefaultDueDays: DEFAULT_DUE_DAYS,
    invoiceDefaultPaymentTerms: '',
    invoiceNextNumber: '',
    invoiceVatEnabled: null,
    invoiceDefaultTaxRate: null,
  })
  const [form, setForm] = useState<InvoiceDefaults>({
    invoiceDefaultDueDays: DEFAULT_DUE_DAYS,
    invoiceDefaultPaymentTerms: '',
    invoiceNextNumber: '',
    maxNumericInvoice: 0,
    invoiceNumberingConfigured: false,
    invoiceVatEnabled: null,
    invoiceDefaultTaxRate: null,
  })
  const [expandBankTransfer, setExpandBankTransfer] = useState(false)

  const [paymentLoading, setPaymentLoading] = useState(true)
  const [paymentError, setPaymentError] = useState('')
  const [paymentOptions, setPaymentOptions] = useState<PaymentOption[]>([])
  const [paymentDrafts, setPaymentDrafts] = useState<Record<string, PaymentDraft>>({})

  const defaultsDirty = useMemo(() => {
    const saved = savedDefaultsRef.current
    return (
      form.invoiceDefaultDueDays !== saved.invoiceDefaultDueDays ||
      form.invoiceDefaultPaymentTerms !== saved.invoiceDefaultPaymentTerms ||
      form.invoiceNextNumber !== saved.invoiceNextNumber ||
      form.invoiceVatEnabled !== saved.invoiceVatEnabled ||
      form.invoiceDefaultTaxRate !== saved.invoiceDefaultTaxRate
    )
  }, [form.invoiceDefaultDueDays, form.invoiceDefaultPaymentTerms, form.invoiceNextNumber, form.invoiceVatEnabled, form.invoiceDefaultTaxRate])

  const paymentDirty = useMemo(() => {
    return paymentOptions.some((opt) => {
      const draft = paymentDrafts[opt.provider]
      if (!draft) return false
      return (
        draft.enabled !== opt.enabled ||
        JSON.stringify(draft.config || {}) !== JSON.stringify(opt.config || {})
      )
    })
  }, [paymentOptions, paymentDrafts])

  const hasUnsavedChanges = defaultsDirty || paymentDirty

  const loadDefaults = useCallback(async () => {
    setDefaultsError('')
    try {
      const token = localStorage.getItem('token')
      if (!token) {
        setDefaultsError(t('settings.invoices.notSignedIn', 'Not signed in'))
        setDefaultsLoading(false)
        return
      }
      const res = await fetch(apiUrl('/companies/invoice-defaults'), {
        headers: { Authorization: `Bearer ${token}` },
      })
      const data = await res.json()
      if (!res.ok) {
        setDefaultsError(data.error || t('settings.invoices.errLoad', 'Failed to load invoice settings'))
        setDefaultsLoading(false)
        return
      }
      if (data.defaults) {
        const nextNumberRaw = data.defaults.invoiceNextNumber
        const dueDaysRaw = data.defaults.invoiceDefaultDueDays
        const maxIssued = data.defaults.maxNumericInvoice ?? 0
        const realityConfigured = Number(nextNumberRaw) > 1 || Number(maxIssued) > 0
        const configured = realityConfigured
          ? true
          : typeof data.defaults.invoiceNumberingConfigured === 'boolean'
            ? data.defaults.invoiceNumberingConfigured
            : false
        // Keep as digit string so leading zeros ("00001") survive the round-trip.
        const nextNumber =
          nextNumberRaw != null && String(nextNumberRaw).trim() !== ''
            ? String(nextNumberRaw).replace(/\D/g, '')
            : ''
        const dueDays =
          dueDaysRaw != null && Number.isFinite(Number(dueDaysRaw))
            ? Number(dueDaysRaw)
            : DEFAULT_DUE_DAYS
        const vatEnabled = data.defaults.invoiceVatEnabled ?? null
        const taxRate = data.defaults.invoiceDefaultTaxRate ?? null
        // API already fills empty DB terms with the standard starter template.
        const terms = String(data.defaults.invoiceDefaultPaymentTerms ?? '')
        setForm({
          invoiceDefaultDueDays: dueDays,
          invoiceDefaultPaymentTerms: terms,
          invoiceNextNumber: nextNumber,
          maxNumericInvoice: maxIssued,
          invoiceNumberingConfigured: configured,
          invoiceVatEnabled: vatEnabled,
          invoiceDefaultTaxRate: taxRate,
        })
        savedDefaultsRef.current = {
          invoiceDefaultDueDays: dueDays,
          invoiceDefaultPaymentTerms: terms,
          invoiceNextNumber: nextNumber,
          invoiceVatEnabled: vatEnabled,
          invoiceDefaultTaxRate: taxRate,
        }
      }
    } catch {
      setDefaultsError(t('settings.invoices.errNetwork', 'Network error'))
    } finally {
      setDefaultsLoading(false)
    }
  }, [t])

  const loadPaymentOptions = useCallback(async () => {
    setPaymentError('')
    try {
      const token = localStorage.getItem('token')
      if (!token) {
        setPaymentLoading(false)
        return
      }
      const res = await fetch(apiUrl('/integrations'), {
        headers: { Authorization: `Bearer ${token}` },
      })
      const data = await res.json()
      if (!res.ok) {
        setPaymentError(data.error || t('settings.invoices.payment.errLoad', 'Failed to load payment options'))
        setPaymentLoading(false)
        return
      }
      const all: PaymentOption[] = Array.isArray(data.integrations) ? data.integrations : []
      const filtered = all.filter(
        (opt) => Array.isArray(opt.capabilities) && opt.capabilities.includes('invoice_payment'),
      )
      setPaymentOptions(filtered)
      setPaymentDrafts(
        Object.fromEntries(
          filtered.map((opt) => [opt.provider, { enabled: opt.enabled, config: { ...(opt.config || {}) } }]),
        ),
      )
    } catch {
      setPaymentError(t('settings.invoices.errNetwork', 'Network error'))
    } finally {
      setPaymentLoading(false)
    }
  }, [t])

  useEffect(() => {
    loadDefaults()
    loadPaymentOptions()
  }, [loadDefaults, loadPaymentOptions])

  const handleSaveAll = async (): Promise<boolean> => {
    setDefaultsSaving(true)
    setDefaultsError('')
    setPaymentError('')
    try {
      const token = localStorage.getItem('token')
      if (!token) return false

      if (defaultsDirty) {
        const dueDaysToSave =
          form.invoiceDefaultDueDays === '' ? DEFAULT_DUE_DAYS : form.invoiceDefaultDueDays
        const payload: Record<string, unknown> = {
          invoiceDefaultPaymentTerms: form.invoiceDefaultPaymentTerms,
          invoiceDefaultDueDays: dueDaysToSave,
        }
        if (form.invoiceNextNumber !== '') {
          payload.invoiceNextNumber = form.invoiceNextNumber
        }
        if (form.invoiceVatEnabled !== savedDefaultsRef.current.invoiceVatEnabled) {
          payload.invoiceVatEnabled = form.invoiceVatEnabled
        }
        if (form.invoiceDefaultTaxRate !== savedDefaultsRef.current.invoiceDefaultTaxRate) {
          payload.invoiceDefaultTaxRate = form.invoiceDefaultTaxRate
        }

        const res = await fetch(apiUrl('/companies/invoice-defaults'), {
          method: 'PUT',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        })
        const data = await res.json()
        if (!res.ok) {
          setDefaultsError(data.error || t('settings.invoices.errSave', 'Failed to save'))
          return false
        }
        const nextSaved: SavableInvoiceDefaults = {
          invoiceDefaultDueDays: dueDaysToSave,
          invoiceDefaultPaymentTerms: form.invoiceDefaultPaymentTerms,
          invoiceNextNumber: form.invoiceNextNumber,
          invoiceVatEnabled: form.invoiceVatEnabled,
          invoiceDefaultTaxRate: form.invoiceDefaultTaxRate,
        }
        savedDefaultsRef.current = nextSaved
        if (data.defaults) {
          const savedNext =
            data.defaults.invoiceNextNumber != null && String(data.defaults.invoiceNextNumber).trim() !== ''
              ? String(data.defaults.invoiceNextNumber).replace(/\D/g, '')
              : nextSaved.invoiceNextNumber
          const savedDue =
            data.defaults.invoiceDefaultDueDays != null
              ? Number(data.defaults.invoiceDefaultDueDays)
              : nextSaved.invoiceDefaultDueDays
          const savedVat = data.defaults.invoiceVatEnabled ?? nextSaved.invoiceVatEnabled
          const savedRate =
            data.defaults.invoiceDefaultTaxRate != null ? Number(data.defaults.invoiceDefaultTaxRate) : nextSaved.invoiceDefaultTaxRate
          setForm((prev) => ({
            ...prev,
            ...data.defaults,
            invoiceNextNumber: savedNext,
            invoiceDefaultDueDays: savedDue,
            invoiceVatEnabled: savedVat,
            invoiceDefaultTaxRate: savedRate,
            invoiceNumberingConfigured: true,
          }))
          savedDefaultsRef.current = {
            invoiceDefaultDueDays: savedDue,
            invoiceDefaultPaymentTerms:
              data.defaults.invoiceDefaultPaymentTerms ?? nextSaved.invoiceDefaultPaymentTerms,
            invoiceNextNumber: savedNext,
            invoiceVatEnabled: savedVat,
            invoiceDefaultTaxRate: savedRate,
          }
        } else {
          setForm((prev) => ({ ...prev, invoiceNumberingConfigured: true }))
        }
      }

      for (const opt of paymentOptions) {
        const draft = paymentDrafts[opt.provider]
        if (!draft) continue
        const isDirty =
          draft.enabled !== opt.enabled ||
          JSON.stringify(draft.config || {}) !== JSON.stringify(opt.config || {})
        if (!isDirty) continue

        if (opt.provider === 'bank_transfer' && draft.enabled) {
          const bankErr = validateBankTransferForEnable(draft.config || {}, countryCode)
          if (bankErr) {
            setExpandBankTransfer(true)
            setPaymentError(bankErr)
            return false
          }
        }

        const res = await fetch(apiUrl(`/integrations/${opt.provider}/config`), {
          method: 'PUT',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ enabled: draft.enabled, config: draft.config }),
        })
        const data = await res.json()
        if (!res.ok) {
          setPaymentError(data.error || t('settings.invoices.payment.failedSave', 'Failed to save'))
          return false
        }
        setPaymentOptions((prev) =>
          prev.map((row) =>
            row.provider === opt.provider
              ? { ...row, enabled: data.integration.enabled, config: data.integration.config || {} }
              : row,
          ),
        )
      }
    } catch {
      setDefaultsError(t('settings.invoices.errNetwork', 'Network error'))
      return false
    } finally {
      setDefaultsSaving(false)
    }
    return true
  }

  const handleDiscardAll = () => {
    setForm((prev) => ({ ...prev, ...savedDefaultsRef.current }))
    setPaymentDrafts(
      Object.fromEntries(
        paymentOptions.map((opt) => [
          opt.provider,
          { enabled: opt.enabled, config: { ...(opt.config || {}) } },
        ]),
      ),
    )
    setDefaultsError('')
    setPaymentError('')
  }

  const updatePaymentDraft = (provider: string, patch: Partial<PaymentDraft>) => {
    setPaymentDrafts((prev) => {
      const current = prev[provider] ?? { enabled: false, config: {} }
      return {
        ...prev,
        [provider]: {
          enabled: patch.enabled ?? current.enabled,
          config: patch.config ? { ...current.config, ...patch.config } : current.config,
        },
      }
    })
  }

  if (defaultsLoading) {
    return (
      <div className="p-6 flex justify-center py-24">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-gray-300 border-t-gray-900" />
      </div>
    )
  }

  const saveLabel = t('settings.invoices.saveChanges', 'Save changes')
  const savingLabel = t('settings.invoices.saving', 'Saving…')

  return (
    <div className="pb-16 pt-2 sm:px-6 sm:py-8">
      <div className="mx-auto max-w-2xl">
        <SettingsHeader
          title={t('settings.invoices.title', 'Invoices')}
          description={t(
            'settings.invoices.introActive',
            'Configure how invoices are numbered and sent, then set up how clients pay you and get reminded.',
          )}
          action={
            <SettingsSaveButton
              dirty={hasUnsavedChanges}
              saving={defaultsSaving}
              onSave={() => {
                void handleSaveAll()
              }}
              label={saveLabel}
              savingLabel={savingLabel}
            />
          }
        />

        {defaultsError && (
          <div className="mb-4">
            <SettingsErrorNote>{defaultsError}</SettingsErrorNote>
          </div>
        )}

        <form onSubmit={(e) => { e.preventDefault(); handleSaveAll() }}>
          <SettingsSection
            title={t('settings.invoices.numbering.section', 'Invoice numbering')}
            description={t(
              'settings.invoices.numbering.sectionHelp',
              'Choose the first invoice number your account will use. Every new invoice after that counts up automatically, so you never have to assign numbers by hand.',
            )}
          >
            <SettingsRow
              htmlFor="next-invoice-number"
              title={t('settings.invoices.numbering.next', 'Next invoice number')}
              description={t(
                'settings.invoices.numbering.subtitle',
                'The number on your very next invoice. Leading zeros are kept (e.g. 00001 → 00002 → 00003). If you are moving from another system, set this one step above your highest existing number.',
              )}
              control={
                <SettingsInput
                  id="next-invoice-number"
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  autoComplete="off"
                  className="w-28 text-right tabular-nums"
                  value={form.invoiceNextNumber}
                  placeholder="—"
                  onChange={(e) => {
                    const digits = e.target.value.replace(/\D/g, '').slice(0, 18)
                    setForm((f) => ({ ...f, invoiceNextNumber: digits }))
                  }}
                />
              }
            />
            {!form.invoiceNumberingConfigured && (
              <SettingsHint>
                {t(
                  'settings.invoices.numbering.required',
                  'You must save a starting number before anyone can create an invoice. If you already have invoices elsewhere, pick a number that does not overlap.',
                )}
              </SettingsHint>
            )}
            {form.invoiceNextNumber.length > 1 && form.invoiceNextNumber.startsWith('0') && (
              <SettingsHint>
                {t(
                  'settings.invoices.numbering.leadingZerosHint',
                  'Leading zeros will be kept on every invoice number until the count grows past this length.',
                )}
              </SettingsHint>
            )}
            {form.maxNumericInvoice > 0 && (
              <SettingsHint>
                {t('settings.invoices.numbering.warnPrefix', 'Highest number already in use:')}{' '}
                {form.maxNumericInvoice}.{' '}
                {t('settings.invoices.numbering.warnSuffix', 'Choose a next number that is not already taken.')}
              </SettingsHint>
            )}
          </SettingsSection>

          <SettingsSection
            title={t('settings.invoices.terms.section', 'Payment terms & due date')}
            description={t(
              'settings.invoices.terms.sectionHelp',
              'Set how long clients have to pay and the standard wording that appears on every invoice. You can still override the text on individual invoices when needed.',
            )}
          >
            <SettingsRow
              htmlFor="due-days"
              title={t('settings.invoices.due.title', 'Default due day')}
              description={t(
                'settings.invoices.due.subtitle',
                'How many days after the invoice date the client has to pay. Defaults to 14 days if left unchanged. This date is used in your payment terms and on the invoice itself.',
              )}
              control={
                <SettingsInput
                  id="due-days"
                  type="number"
                  min={1}
                  max={3650}
                  className="w-24 text-right"
                  value={form.invoiceDefaultDueDays}
                  placeholder={String(DEFAULT_DUE_DAYS)}
                  onChange={(e) => {
                    const raw = e.target.value
                    if (!raw) {
                      setForm((f) => ({ ...f, invoiceDefaultDueDays: '' }))
                      return
                    }
                    const parsed = parseInt(raw, 10)
                    setForm((f) => ({
                      ...f,
                      invoiceDefaultDueDays: Number.isFinite(parsed) && parsed >= 1 ? parsed : '',
                    }))
                  }}
                />
              }
            />
            <SettingsField
              title={t('settings.invoices.terms.title', 'Default payment terms')}
              description={t(
                'settings.invoices.terms.subtitle',
                'The legal or practical text printed on every invoice — for example late fees, bank details in prose, or how to reference the payment.',
              )}
            >
              <SettingsTextarea
                rows={6}
                value={form.invoiceDefaultPaymentTerms}
                onChange={(e) => setForm((f) => ({ ...f, invoiceDefaultPaymentTerms: e.target.value }))}
                placeholder={t(
                  'settings.invoices.terms.placeholder',
                  'Payment is due no later than {due_date}. Please use invoice number {invoice_number} as the payment reference.\n\nIf payment is not received by the due date, we reserve the right to charge interest on overdue amounts in accordance with applicable law, and to recover reasonable costs of collection.',
                )}
              />
              <SettingsHint>
                {t('settings.invoices.terms.placeholdersHint', 'Available placeholders:')}{' '}
                <code className="rounded bg-gray-100 px-1">{'{due_date}'}</code>,{' '}
                <code className="rounded bg-gray-100 px-1">{'{invoice_date}'}</code>,{' '}
                <code className="rounded bg-gray-100 px-1">{'{invoice_number}'}</code>,{' '}
                <code className="rounded bg-gray-100 px-1">{'{overdue_days}'}</code>.
              </SettingsHint>
            </SettingsField>
          </SettingsSection>

          {/* ── VAT / Tax settings ──────────────────────────────────────── */}
          {(() => {
            const countryRule = getCountryRule(countryCode)
            const countryDefaultRate = countryRule.defaultTaxRate
            const vatOn = form.invoiceVatEnabled !== false
            return (
              <SettingsSection
                title={t('settings.invoices.vat.section', 'Tax / VAT')}
                description={t(
                  'settings.invoices.vat.sectionHelp',
                  'Controls whether VAT is shown on invoices and what rate is used. Changing this only affects new invoices — existing ones keep their original rate.',
                )}
              >
                <SettingsRow
                  htmlFor="vat-toggle"
                  title={t('settings.invoices.vat.enabled', 'Charge VAT')}
                  description={t(
                    'settings.invoices.vat.enabledHelp',
                    'When on, a tax line is added to every invoice. Turn this off if you are VAT-exempt.',
                  )}
                  control={
                    <SettingsToggle
                      id="vat-toggle"
                      checked={vatOn}
                      onChange={(v) =>
                        setForm((f) => ({
                          ...f,
                          invoiceVatEnabled: v,
                          // When turning VAT back on, default to country rate if no custom rate set
                          invoiceDefaultTaxRate:
                            v && f.invoiceDefaultTaxRate == null ? countryDefaultRate : f.invoiceDefaultTaxRate,
                        }))
                      }
                    />
                  }
                />
                {vatOn && (
                  <SettingsRow
                    htmlFor="vat-rate"
                    title={t('settings.invoices.vat.rate', 'Default VAT rate')}
                    description={t(
                      'settings.invoices.vat.rateHelp',
                      `Standard rate for your country is ${countryDefaultRate}%. You can still override the rate on individual invoices.`,
                    )}
                    control={
                      <div className="flex items-center gap-1.5">
                        <SettingsInput
                          id="vat-rate"
                          type="number"
                          min={0}
                          max={100}
                          step={0.01}
                          className="w-20 text-right"
                          value={
                            form.invoiceDefaultTaxRate != null
                              ? form.invoiceDefaultTaxRate
                              : countryDefaultRate
                          }
                          onChange={(e) => {
                            const raw = e.target.value
                            if (!raw) {
                              setForm((f) => ({ ...f, invoiceDefaultTaxRate: null }))
                              return
                            }
                            const parsed = parseFloat(raw)
                            setForm((f) => ({
                              ...f,
                              invoiceDefaultTaxRate: isNaN(parsed) ? null : Math.min(100, Math.max(0, parsed)),
                            }))
                          }}
                        />
                        <span className="text-sm text-gray-500">%</span>
                      </div>
                    }
                  />
                )}
              </SettingsSection>
            )
          })()}

          <div className="mt-16">
            <InvoiceSendEmailCard />
          </div>
        </form>

        <SettingsSection
          title={t('settings.invoices.gettingPaid.section', 'Getting paid')}
          description={t(
            'settings.invoices.gettingPaid.sectionHelp',
            'How clients pay you and automatic reminders when payment is coming due.',
          )}
        >
          {paymentError && (
            <div className="mb-3">
              <SettingsErrorNote>{paymentError}</SettingsErrorNote>
            </div>
          )}
          {paymentLoading ? (
            <div className="flex justify-center py-6">
              <div className="h-6 w-6 animate-spin rounded-full border-2 border-gray-300 border-t-gray-900" />
            </div>
          ) : paymentOptions.length === 0 ? (
            <p className="py-4 text-sm text-gray-500">
              {t('settings.invoices.payment.empty', 'No payment options available yet.')}
            </p>
          ) : (
            <div>
              {paymentOptions.map((opt) => (
                <PaymentOptionRow
                  key={opt.provider}
                  option={opt}
                  draft={
                    paymentDrafts[opt.provider] ?? {
                      enabled: opt.enabled,
                      config: opt.config || {},
                    }
                  }
                  onDraftChange={(patch) => updatePaymentDraft(opt.provider, patch)}
                  expandRequested={opt.provider === 'bank_transfer' && expandBankTransfer}
                  countryCode={countryCode}
                  t={t}
                />
              ))}
            </div>
          )}

          <div className="mt-8 pt-6 border-t border-gray-100">
            <InvoiceDueReminderCard />
          </div>
        </SettingsSection>

        <CancellationFeeSettings />
      </div>

      <SettingsScrollSaveBanner
        dirty={hasUnsavedChanges}
        saving={defaultsSaving}
        onSave={() => {
          void handleSaveAll()
        }}
        onDiscard={handleDiscardAll}
        label={saveLabel}
        savingLabel={savingLabel}
        unsavedLabel={t('settings.invoices.unsaved', 'You have unsaved changes')}
        discardLabel={t('settings.invoices.discard', 'Discard')}
      />
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// PaymentOptionRow — a single payment provider, with toggle + inline config.
// No box: label on the left, toggle/setup on the right, config below a divider.
// ─────────────────────────────────────────────────────────────────────────────

function PaymentOptionRow({
  option,
  draft,
  onDraftChange,
  invalid = false,
  expandRequested = false,
  countryCode,
  t,
}: {
  option: PaymentOption
  draft: PaymentDraft
  onDraftChange: (patch: Partial<PaymentDraft>) => void
  invalid?: boolean
  expandRequested?: boolean
  countryCode: string
  t: (key: string, fallback: string) => string
}) {
  const [expanded, setExpanded] = useState(false)
  const bankScheme = bankSchemeFor(countryCode)

  useEffect(() => {
    if (expandRequested) setExpanded(true)
  }, [expandRequested])

  const isBankTransfer = option.provider === 'bank_transfer'

  const canEnable = useMemo(() => {
    if (!isBankTransfer) return true
    return isBankTransferConfigComplete(draft.config || {}, countryCode)
  }, [isBankTransfer, draft.config, countryCode])

  const bankEnableHint = useMemo(() => {
    if (!isBankTransfer || !draft.enabled || canEnable) return null
    return validateBankTransferForEnable(draft.config || {}, countryCode)
  }, [isBankTransfer, draft.enabled, canEnable, draft.config, countryCode])

  const ProviderIcon = providerIconFor(option.provider)

  return (
    <div
      className={`border-b border-gray-100 last:border-b-0 ${invalid ? 'rounded-lg ring-2 ring-red-400/80 ring-inset -mx-1 px-1' : ''}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3.5 sm:flex-nowrap sm:gap-6">
        <div className="flex min-w-0 flex-1 basis-48 items-start gap-3 sm:basis-auto sm:max-w-[60%]">
          <ProviderIcon className="mt-0.5 h-5 w-5 flex-shrink-0 text-gray-400" />
          <div className="min-w-0">
            <p className="text-sm font-medium text-gray-800">{option.title}</p>
            <p className="mt-0.5 text-[13px] leading-relaxed text-gray-500">{option.description}</p>
          </div>
        </div>

        <div className="ml-auto flex flex-shrink-0 items-center gap-3 sm:ml-8">
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            aria-expanded={expanded}
            className="inline-flex items-center gap-1 text-[13px] font-medium text-accent-700 hover:text-accent-800"
          >
            {expanded
              ? t('settings.invoices.payment.close', 'Close')
              : t('settings.invoices.payment.edit', 'Edit')}
            <ChevronDownIcon
              className={`h-4 w-4 transition-transform ${expanded ? 'rotate-180' : ''}`}
            />
          </button>
          <SettingsToggle
            checked={draft.enabled}
            onChange={(v) => onDraftChange({ enabled: v })}
            label={
              draft.enabled
                ? t('settings.invoices.payment.disable', 'Disable')
                : t('settings.invoices.payment.enable', 'Enable')
            }
          />
        </div>
      </div>

      {expanded && (
        <div className="-mx-3 mb-3 space-y-4 rounded-md bg-gray-50 px-4 py-4">
          {isBankTransfer && (
            <>
              <SettingsHint>
                {bankScheme === 'gb'
                  ? t(
                      'settings.invoices.payment.ukHelp',
                      'UK bank transfers use a 6-digit sort code (e.g. 12-34-56) and a 6–10 digit account number. IBAN is optional.',
                    )
                  : bankScheme === 'us'
                    ? t(
                        'settings.invoices.payment.usHelp',
                        'US bank transfers (ACH / wire) use your 9-digit routing number and your account number.',
                      )
                    : bankScheme === 'dk'
                      ? t(
                          'settings.invoices.payment.dkHelp',
                          'Danish clients pay with reg. no. and account number. Add an IBAN too if you have clients abroad.',
                        )
                      : bankScheme === 'local'
                        ? t(
                            'settings.invoices.payment.localHelp',
                            'Enter your bank details exactly as your clients need to type them. They are printed on your invoices.',
                          )
                        : t(
                            'settings.invoices.payment.euHelp',
                            'Clients will see these details on your invoices when they pay by bank transfer.',
                          )}
              </SettingsHint>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field
                  label={t('settings.invoices.payment.accountHolder', 'Account holder')}
                  required
                  value={String(draft.config.accountHolder || '')}
                  onChange={(v) => onDraftChange({ config: { accountHolder: v } })}
                />
                {bankScheme === 'us' ? (
                  <>
                    <Field
                      label={t('settings.invoices.payment.routingNumber', 'Routing number')}
                      required
                      placeholder="021000021"
                      value={String(draft.config.registrationNumber || '')}
                      onChange={(v) => onDraftChange({ config: { registrationNumber: v } })}
                    />
                    <Field
                      label={t('settings.invoices.payment.accountNumber', 'Account number')}
                      required
                      placeholder="000123456789"
                      value={String(draft.config.accountNumber || '')}
                      onChange={(v) => onDraftChange({ config: { accountNumber: v } })}
                    />
                  </>
                ) : bankScheme === 'dk' ? (
                  <>
                    <Field
                      label={t('settings.invoices.payment.regNumber', 'Reg. no.')}
                      placeholder="1234"
                      value={String(draft.config.registrationNumber || '')}
                      onChange={(v) => onDraftChange({ config: { registrationNumber: v } })}
                    />
                    <Field
                      label={t('settings.invoices.payment.accountNumber', 'Account number')}
                      placeholder="1234567890"
                      value={String(draft.config.accountNumber || '')}
                      onChange={(v) => onDraftChange({ config: { accountNumber: v } })}
                    />
                    <Field
                      label={t('settings.invoices.payment.ibanOptional', 'IBAN (optional)')}
                      placeholder="DK50 0040 0440 1162 43"
                      value={String(draft.config.iban || '')}
                      onChange={(v) => onDraftChange({ config: { iban: v } })}
                    />
                  </>
                ) : bankScheme === 'local' ? (
                  <>
                    <Field
                      label={localBankCodeLabels(countryCode).label}
                      placeholder={localBankCodeLabels(countryCode).placeholder}
                      value={String(draft.config.registrationNumber || '')}
                      onChange={(v) => onDraftChange({ config: { registrationNumber: v } })}
                    />
                    <Field
                      label={t('settings.invoices.payment.accountNumber', 'Account number')}
                      required
                      value={String(draft.config.accountNumber || '')}
                      onChange={(v) => onDraftChange({ config: { accountNumber: v } })}
                    />
                  </>
                ) : bankScheme === 'gb' ? (
                  <>
                    <Field
                      label={t('settings.invoices.payment.sortCode', 'Sort code')}
                      required
                      placeholder="12-34-56"
                      value={String(draft.config.registrationNumber || '')}
                      onChange={(v) => onDraftChange({ config: { registrationNumber: v } })}
                    />
                    <Field
                      label={t('settings.invoices.payment.accountNumber', 'Account number')}
                      required
                      placeholder="12345678"
                      value={String(draft.config.accountNumber || '')}
                      onChange={(v) => onDraftChange({ config: { accountNumber: v } })}
                    />
                    <Field
                      label={t('settings.invoices.payment.ibanOptional', 'IBAN (optional)')}
                      value={String(draft.config.iban || '')}
                      onChange={(v) => onDraftChange({ config: { iban: v } })}
                    />
                  </>
                ) : (
                  <>
                    <Field
                      label={t('settings.invoices.payment.iban', 'IBAN')}
                      required
                      value={String(draft.config.iban || '')}
                      onChange={(v) => onDraftChange({ config: { iban: v } })}
                    />
                    <Field
                      label={t('settings.invoices.payment.regNumber', 'Registration number')}
                      value={String(draft.config.registrationNumber || '')}
                      onChange={(v) => onDraftChange({ config: { registrationNumber: v } })}
                    />
                    <Field
                      label={t('settings.invoices.payment.accountNumber', 'Account number')}
                      value={String(draft.config.accountNumber || '')}
                      onChange={(v) => onDraftChange({ config: { accountNumber: v } })}
                    />
                  </>
                )}
              </div>
            </>
          )}

          {bankEnableHint && <SettingsHint>{bankEnableHint}</SettingsHint>}
        </div>
      )}
    </div>
  )
}

function Field({
  label,
  value,
  onChange,
  required,
  placeholder,
}: {
  label: string
  value: string
  onChange: (v: string) => void
  required?: boolean
  placeholder?: string
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-gray-700">
        {label}
        {required && <span className="ml-0.5 text-gray-400">*</span>}
      </span>
      <SettingsInput
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  )
}

function providerIconFor(provider: string) {
  if (provider === 'bank_transfer') return BuildingLibraryIcon
  return CreditCardIcon
}
