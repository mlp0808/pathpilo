'use client'

import { useEffect, useState } from 'react'
import { XMarkIcon, UserIcon, BuildingOffice2Icon, PlusIcon } from '@heroicons/react/24/outline'
import { apiUrl } from '../utils/api'
import AddressAutocomplete from './AddressAutocomplete'
import LocalityInputs from './LocalityInputs'
import { getCountryRule, DEFAULT_COUNTRY_CODE, type LocalityField } from '../config/countryRules'
import { getStoredCompanyCountryCode } from '../utils/companyCountry'
import { useAppI18n } from './I18nProvider'

interface Client {
  client_type: 'person' | 'company'
  name: string
  last_name?: string
  company_number?: string
  contact_name?: string
  country: string
  address: string
  zip_code: string
  city: string
  state: string
  lat?: number | null
  lng?: number | null
  email: string
  phone: string
  billing_address: string
  billing_zip_code: string
  billing_city: string
  billing_state: string
  billing_email: string
  billing_phone: string
}

interface AddClientModalProps {
  isOpen: boolean
  onClose: () => void
  onClientAdded: (clientId?: number) => void
  /** Prefill from a searched map location. */
  initialAddress?: string
  initialZip?: string
  initialCity?: string
  initialLat?: number | null
  initialLng?: number | null
}

const BILLING_KEY: Record<LocalityField, 'billing_zip_code' | 'billing_city' | 'billing_state'> = {
  zip: 'billing_zip_code',
  city: 'billing_city',
  state: 'billing_state',
}

const inputCls =
  'h-11 w-full rounded-lg border border-gray-200 bg-white px-3.5 text-base text-gray-900 placeholder-gray-400 transition-colors hover:border-gray-300 focus:border-gray-400 focus:outline-none focus:ring-2 focus:ring-gray-900/5 sm:text-sm'
const labelCls = 'mb-1.5 block text-xs font-medium text-gray-600'

const emptyClient = (): Client => ({
  client_type: 'person',
  name: '',
  last_name: '',
  company_number: '',
  contact_name: '',
  country: '',
  address: '',
  zip_code: '',
  city: '',
  state: '',
  lat: null,
  lng: null,
  email: '',
  phone: '',
  billing_address: '',
  billing_zip_code: '',
  billing_city: '',
  billing_state: '',
  billing_email: '',
  billing_phone: '',
})

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <h3 className="text-[11px] font-semibold uppercase tracking-wider text-gray-400">{title}</h3>
      {children}
    </section>
  )
}

export default function AddClientModal({
  isOpen,
  onClose,
  onClientAdded,
  initialAddress,
  initialZip,
  initialCity,
  initialLat = null,
  initialLng = null,
}: AddClientModalProps) {
  const { t } = useAppI18n()
  const userCountryCode = getStoredCompanyCountryCode() || DEFAULT_COUNTRY_CODE
  const countryRule = getCountryRule(userCountryCode)
  const [currentClient, setCurrentClient] = useState<Client>(emptyClient)
  const [separateBilling, setSeparateBilling] = useState(false)
  const [includeContactPerson, setIncludeContactPerson] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!isOpen) return
    setError('')
    setSeparateBilling(false)
    setIncludeContactPerson(false)
    setCurrentClient({
      ...emptyClient(),
      address: initialAddress || '',
      zip_code: initialZip || '',
      city: initialCity || '',
      lat: initialLat ?? null,
      lng: initialLng ?? null,
    })
  }, [isOpen, initialAddress, initialZip, initialCity, initialLat, initialLng])

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, value } = e.target
    setCurrentClient((prev) => ({ ...prev, [name]: value }))
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setIsSubmitting(true)
    setError('')
    try {
      const token = localStorage.getItem('token')
      const c = currentClient
      const clientData = {
        client_type: c.client_type,
        name: c.name,
        last_name: c.client_type === 'person' ? c.last_name : '',
        company_number: c.client_type === 'company' ? c.company_number : '',
        contact_name: c.client_type === 'company' && includeContactPerson ? c.contact_name : null,
        country: c.country,
        address: c.address,
        zip_code: c.zip_code,
        city: c.city,
        state: c.state,
        lat: c.lat || null,
        lng: c.lng || null,
        email: c.email,
        phone: c.phone,
        billing_address: separateBilling ? c.billing_address || null : null,
        billing_zip_code: separateBilling ? c.billing_zip_code || null : null,
        billing_city: separateBilling ? c.billing_city || null : null,
        billing_state: separateBilling ? c.billing_state || null : null,
        billing_email: separateBilling ? c.billing_email || null : null,
        billing_phone: separateBilling ? c.billing_phone || null : null,
      }
      const response = await fetch(apiUrl('/clients'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(clientData),
      })
      const data = await response.json()
      if (response.ok) {
        setCurrentClient(emptyClient())
        onClose()
        onClientAdded(data?.id ?? data?.client?.id)
      } else {
        setError(data.error || t('app.clients.add.errCreate'))
      }
    } catch (err) {
      setError(t('app.clients.add.errNetwork'))
      console.error('Client creation error:', err)
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleClose = () => {
    setCurrentClient(emptyClient())
    setError('')
    onClose()
  }

  if (!isOpen) return null

  const isCompany = currentClient.client_type === 'company'
  const setType = (client_type: Client['client_type']) => setCurrentClient((prev) => ({ ...prev, client_type }))

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 animate-backdrop-in sm:items-center sm:p-4" onClick={handleClose}>
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[94dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-xl bg-white shadow-xl animate-sheet-in-bottom sm:max-h-[90vh] sm:rounded-xl sm:animate-pop"
      >
        <div className="flex items-center justify-between gap-3 border-b border-gray-100 px-5 py-4">
          <h2 className="text-lg font-semibold text-gray-900">{t('app.clients.add.title', 'New client')}</h2>
          <button type="button" onClick={handleClose} className="-mr-1.5 rounded-md p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-600" aria-label={t('app.common.close', 'Close')}>
            <XMarkIcon className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-6 overflow-y-auto px-5 py-5">
          {error && <div className="rounded-lg bg-red-50 px-3 py-2.5 text-sm text-red-700">{error}</div>}

          <div className="grid grid-cols-2 gap-1 rounded-lg bg-gray-100 p-1" role="radiogroup" aria-label={t('app.clients.add.clientType')}>
            {([
              { id: 'person' as const, label: t('app.clients.add.privatePerson'), Icon: UserIcon },
              { id: 'company' as const, label: t('app.clients.add.company'), Icon: BuildingOffice2Icon },
            ]).map(({ id, label, Icon }) => {
              const active = currentClient.client_type === id
              return (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => setType(id)}
                  className={`flex h-9 items-center justify-center gap-2 rounded-md text-sm font-medium transition-colors ${
                    active ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-800'
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  {label}
                </button>
              )
            })}
          </div>

          <Section title={isCompany ? t('app.clients.add.sectionCompany', 'Company') : t('app.clients.add.sectionName', 'Name')}>
            {isCompany ? (
              <>
                <div className="grid gap-3 sm:grid-cols-[1.4fr_1fr]">
                  <div>
                    <label htmlFor="name" className={labelCls}>
                      {t('app.clients.add.companyName')}
                    </label>
                    <input id="name" name="name" value={currentClient.name} onChange={handleInputChange} required autoFocus className={inputCls} placeholder={t('app.clients.add.companyNamePlaceholder')} />
                  </div>
                  <div>
                    <label htmlFor="company_number" className={labelCls}>
                      {countryRule.companyNumberLabel} <span className="font-normal text-gray-400">({t('app.common.optional', 'optional')})</span>
                    </label>
                    <input id="company_number" name="company_number" value={currentClient.company_number} onChange={handleInputChange} className={inputCls} placeholder={countryRule.companyNumberPlaceholder} />
                  </div>
                </div>
                {includeContactPerson ? (
                  <div>
                    <label htmlFor="contact_name" className={labelCls}>
                      {t('app.clients.add.contactPersonName')}
                    </label>
                    <input id="contact_name" name="contact_name" value={currentClient.contact_name} onChange={handleInputChange} autoFocus className={inputCls} />
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setIncludeContactPerson(true)}
                    className="inline-flex items-center gap-1.5 text-sm font-medium text-gray-600 hover:text-gray-900"
                  >
                    <PlusIcon className="h-4 w-4" />
                    {t('app.clients.add.addContactPerson')}
                  </button>
                )}
              </>
            ) : (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="name" className={labelCls}>
                    {t('app.clients.add.firstName')}
                  </label>
                  <input id="name" name="name" value={currentClient.name} onChange={handleInputChange} required autoFocus className={inputCls} placeholder={t('app.clients.add.firstNamePlaceholder')} />
                </div>
                <div>
                  <label htmlFor="last_name" className={labelCls}>
                    {t('app.clients.add.lastName')}
                  </label>
                  <input id="last_name" name="last_name" value={currentClient.last_name} onChange={handleInputChange} className={inputCls} placeholder={t('app.clients.add.lastNamePlaceholder')} />
                </div>
              </div>
            )}
          </Section>

          <Section title={t('app.clients.add.sectionWhere', 'Where the work happens')}>
            <AddressAutocomplete
              address={currentClient.address}
              zip_code={currentClient.zip_code}
              city={currentClient.city}
              state={currentClient.state}
              lat={currentClient.lat}
              lng={currentClient.lng}
              onChange={(data) =>
                setCurrentClient((prev) => ({
                  ...prev,
                  address: data.address,
                  zip_code: data.zip_code,
                  city: data.city,
                  state: data.state ?? prev.state,
                  lat: data.lat ?? null,
                  lng: data.lng ?? null,
                }))
              }
              label=""
              inputClassName={inputCls}
              placeholder={t('app.clients.add.addressPlaceholder', 'Start typing the address')}
              countryCode={userCountryCode}
            />
          </Section>

          <Section title={t('app.clients.add.sectionContact', 'Contact')}>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="phone" className={labelCls}>
                  {t('app.clients.add.phone')}
                </label>
                <input id="phone" type="tel" name="phone" value={currentClient.phone} onChange={handleInputChange} autoComplete="off" className={inputCls} placeholder={t('app.clients.add.phonePlaceholder')} />
              </div>
              <div>
                <label htmlFor="email" className={labelCls}>
                  {t('app.clients.add.email', 'Email')}
                </label>
                <input id="email" type="email" name="email" value={currentClient.email} onChange={handleInputChange} autoComplete="off" className={inputCls} placeholder={t('app.clients.add.emailPlaceholder')} />
              </div>
            </div>
          </Section>

          <div className="rounded-lg border border-gray-200">
            <label className="flex cursor-pointer items-start gap-3 px-3.5 py-3">
              <input
                type="checkbox"
                checked={separateBilling}
                onChange={(e) => setSeparateBilling(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-gray-300 text-gray-900 accent-gray-900 focus:ring-gray-400"
              />
              <span className="min-w-0">
                <span className="block text-sm font-medium text-gray-900">{t('app.clients.add.differentBilling', 'Different billing information')}</span>
                <span className="block text-xs text-gray-500">
                  {t('app.clients.add.differentBillingHint', 'Send invoices and payment reminders to another address, email or phone.')}
                </span>
              </span>
            </label>
            {separateBilling && (
              <div className="space-y-3 border-t border-gray-100 px-3.5 pb-4 pt-3">
                <div>
                  <label htmlFor="billing_address" className={labelCls}>
                    {t('app.clients.add.billingAddress')}
                  </label>
                  <input id="billing_address" name="billing_address" value={currentClient.billing_address} onChange={handleInputChange} className={inputCls} placeholder={countryRule.address.streetPlaceholder} />
                </div>
                <LocalityInputs
                  countryCode={userCountryCode}
                  idPrefix="billing"
                  zip={currentClient.billing_zip_code}
                  city={currentClient.billing_city}
                  state={currentClient.billing_state}
                  onChange={(field: LocalityField, value) => setCurrentClient((prev) => ({ ...prev, [BILLING_KEY[field]]: value }))}
                  inputClassName={inputCls}
                  labelClassName={labelCls}
                />
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="billing_email" className={labelCls}>
                      {t('app.clients.add.billingEmail')}
                    </label>
                    <input id="billing_email" type="email" name="billing_email" value={currentClient.billing_email} onChange={handleInputChange} className={inputCls} placeholder={t('app.clients.add.billingEmailPlaceholder')} />
                  </div>
                  <div>
                    <label htmlFor="billing_phone" className={labelCls}>
                      {t('app.clients.add.billingPhone')}
                    </label>
                    <input id="billing_phone" type="tel" name="billing_phone" value={currentClient.billing_phone} onChange={handleInputChange} className={inputCls} />
                  </div>
                </div>
                <p className="text-xs text-gray-500">{t('app.clients.add.billingBlankHint', 'Leave a field empty to use the main details for it.')}</p>
              </div>
            )}
          </div>
        </div>

        <div className="flex gap-2 border-t border-gray-100 px-5 pb-[calc(0.75rem+var(--app-safe-bottom))] pt-3">
          <button
            type="button"
            onClick={handleClose}
            className="h-11 flex-1 rounded-lg border border-gray-200 text-sm font-medium text-gray-700 hover:bg-gray-50 sm:flex-none sm:px-5"
          >
            {t('app.clients.add.cancel')}
          </button>
          <button
            type="submit"
            disabled={isSubmitting || !currentClient.name.trim()}
            className="inline-flex h-11 flex-[2] items-center justify-center gap-2 rounded-lg bg-[#193434] text-sm font-semibold text-white hover:bg-[#244444] disabled:opacity-40 sm:ml-auto sm:flex-none sm:px-6"
          >
            {isSubmitting && <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" />}
            {isSubmitting ? t('app.clients.add.addingClient') : t('app.clients.add.addClient')}
          </button>
        </div>
      </form>
    </div>
  )
}
