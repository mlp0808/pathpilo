'use client'

import { Suspense, useState, useEffect, useRef, useCallback, useMemo } from 'react'
import {
  PencilIcon,
  CheckCircleIcon,
  ExclamationTriangleIcon,
  PhotoIcon,
  TrashIcon,
} from '@heroicons/react/24/outline'
import { apiUrl, resolveAssetUrl } from '../../utils/api'
import { useAppI18n } from '../../components/I18nProvider'
import {
  LOGO_ACCEPT_ATTR,
  validateLogoFile,
  mapLogoServerError,
  type LogoUploadError,
} from '../../utils/logoUpload'
import {
  getCountryRule,
  isSupportedCountry,
  stateName,
  type LocalityField,
} from '../../config/countryRules'
import CountrySelect from '../../components/setup/CountrySelect'
import { rememberCompanyCountryCode } from '../../utils/companyCountry'
import { getDefaultTimezoneForCountry, getTimezoneSelectOptions } from '../../config/companyTimezones'
import {
  SettingsHeader,
  SettingsSection,
  SettingsRow,
  SettingsLabel,
  SettingsInput,
  SettingsButton,
  SettingsHint,
  SettingsSavedNote,
  SettingsErrorNote,
  SettingsSaveButton,
  SettingsScrollSaveBanner,
} from '../../components/settings/SettingsUI'
import RouteLocationsSettings from '../../components/settings/RouteLocationsSettings'
import { isDemoWorkspace } from '../../utils/demoSession'

const selectClass =
  'w-full sm:w-56 rounded-md border border-gray-200 bg-white px-2.5 py-2 sm:py-1.5 text-base sm:text-sm text-gray-900 focus:border-gray-400 focus:outline-none disabled:cursor-not-allowed disabled:bg-gray-50 disabled:text-gray-500'
const rightInput = 'w-full sm:w-56 sm:text-right'

interface CompanyProfile {
  id: number
  name: string
  slug: string
  country: string
  countryCode: string
  /** IANA timezone; persisted choice for the company */
  timezone: string
  cvrNumber: string
  /** VAT registration number — separate from company registration number (cvrNumber). */
  vatNumber: string
  address: string
  city: string
  zipCode: string
  /** State / region code; only used by countries with states (US). */
  state: string
  /** Contact details rendered on every invoice. Hidden if empty. */
  email: string
  phone: string
  website: string
  /** Public URL path to the company logo (set via the upload endpoint). */
  logoUrl: string
}

type SlugStatus = 'idle' | 'checking' | 'available' | 'taken' | 'invalid'

function slugify(value: string) {
  return value.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
}

export default function BusinessSettingsPage() {
  const { t } = useAppI18n()
  const [isEditing, setIsEditing] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [formData, setFormData] = useState<CompanyProfile>({
    id: 0,
    name: '',
    slug: '',
    country: '',
    countryCode: 'DK',
    timezone: getDefaultTimezoneForCountry('DK'),
    cvrNumber: '',
    vatNumber: '',
    address: '',
    city: '',
    zipCode: '',
    state: '',
    email: '',
    phone: '',
    website: '',
    logoUrl: '',
  })

  // Slug-change state (its own separate section)
  const [slugInput, setSlugInput] = useState('')
  const [slugStatus, setSlugStatus] = useState<SlugStatus>('idle')
  const [slugError, setSlugError] = useState('')
  const [slugSuccess, setSlugSuccess] = useState('')
  const [slugLoading, setSlugLoading] = useState(false)
  const [showSlugWarning, setShowSlugWarning] = useState(false)
  const slugDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    const fetchCompanyProfile = async () => {
      try {
        const token = localStorage.getItem('token')
        const response = await fetch(apiUrl('/companies/profile'), {
          headers: { Authorization: `Bearer ${token}` },
        })
        if (!response.ok) throw new Error('Failed to fetch company profile')
        const data = await response.json()
        const c = data.company
        setFormData({
          id: c.id || 0,
          name: c.name || '',
          slug: c.slug || '',
          country: c.country || '',
          countryCode: c.countryCode || 'DK',
          timezone:
            c.timezone ||
            c.effectiveTimezone ||
            getDefaultTimezoneForCountry(c.countryCode || 'DK'),
          cvrNumber: c.cvrNumber || '',
          vatNumber: c.vatNumber || '',
          address: c.address || '',
          city: c.city || '',
          zipCode: c.zipCode || '',
          state: c.state || '',
          email: c.email || '',
          phone: c.phone || '',
          website: c.website || '',
          logoUrl: c.logoUrl || '',
        })
        setSlugInput(c.slug || '')
      } catch (err) {
        console.error('Error fetching company profile:', err)
      }
    }
    fetchCompanyProfile()
  }, [])

  // Debounced slug availability check
  const checkSlugAvailability = useCallback(
    (value: string) => {
      if (slugDebounceRef.current) clearTimeout(slugDebounceRef.current)

      const normalized = slugify(value)
      if (!normalized || normalized.length < 2) {
        setSlugStatus(normalized.length === 0 ? 'idle' : 'invalid')
        return
      }
      if (normalized === formData.slug) {
        setSlugStatus('idle')
        return
      }

      setSlugStatus('checking')
      slugDebounceRef.current = setTimeout(async () => {
        try {
          const token = localStorage.getItem('token')
          const res = await fetch(
            apiUrl(`/companies/check-slug?slug=${encodeURIComponent(normalized)}&excludeId=${formData.id}`),
            { headers: { Authorization: `Bearer ${token}` } }
          )
          const data = await res.json()
          setSlugStatus(data.available ? 'available' : 'taken')
        } catch {
          setSlugStatus('idle')
        }
      }, 400)
    },
    [formData.slug, formData.id]
  )

  const handleSlugInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value
    setSlugInput(raw)
    setSlugError('')
    setSlugSuccess('')
    checkSlugAvailability(raw)
  }

  const handleSaveSlug = async () => {
    const normalized = slugify(slugInput)
    if (!normalized || normalized.length < 2) {
      setSlugError(t('settings.business.slug.invalidInput', 'Please enter a valid URL slug (letters, numbers and dashes only, min 2 characters).'))
      return
    }
    if (normalized === formData.slug) {
      setSlugError(t('settings.business.slug.alreadyCurrent', 'That is already your current URL.'))
      return
    }
    if (slugStatus === 'taken') {
      setSlugError(t('settings.business.slug.takenChooseAnother', 'That URL is already taken. Choose another.'))
      return
    }

    setSlugLoading(true)
    setSlugError('')
    setSlugSuccess('')
    try {
      const token = localStorage.getItem('token')
      const res = await fetch(apiUrl('/companies/slug'), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ slug: normalized }),
      })
      const data = await res.json()
      if (!res.ok) {
        setSlugError(data.error || t('settings.business.slug.errUpdateUrl', 'Failed to update URL'))
        return
      }

      // Update token + localStorage
      localStorage.setItem('token', data.token)
      const existingUser = JSON.parse(localStorage.getItem('user') || '{}')
      localStorage.setItem('user', JSON.stringify({
        ...existingUser,
        id: data.user.id,
        firstName: data.user.firstName,
        lastName: data.user.lastName,
        email: data.user.email,
        languageCode: data.user.languageCode || existingUser.languageCode || 'en',
        role: data.user.role,
        companyId: data.user.companyId,
        companyName: data.user.companyName,
        companies: data.user.companies || [],
        activeCompany: data.user.activeCompany || null,
      }))

      setFormData(prev => ({ ...prev, slug: normalized }))
      setSlugStatus('idle')
      setShowSlugWarning(false)
      setSlugSuccess(t('settings.business.slug.updatedRedirecting', 'Company URL updated! Redirecting...'))

      // Hard-navigate to the new slug
      setTimeout(() => {
        window.location.href = `/${normalized}/settings/business`
      }, 1200)
    } catch {
      setSlugError(t('settings.business.slug.errNetwork', 'Network error. Please try again.'))
    } finally {
      setSlugLoading(false)
    }
  }

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, value } = e.target
    setFormData(prev => ({ ...prev, [name]: value }))
  }

  const handleSelectChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const { name, value } = e.target
    setFormData(prev => ({ ...prev, [name]: value }))
  }

  const handleCountryCodeChange = (nextCode: string) => {
    const nextRule = getCountryRule(nextCode)
    setFormData(prev => ({
      ...prev,
      countryCode: nextCode,
      country: nextRule.countryName || prev.country || '',
      timezone: getDefaultTimezoneForCountry(nextCode),
      state: nextRule.address.states?.some(([code]) => code === prev.state) ? prev.state : '',
    }))
  }

  // Logo upload state. The upload endpoint persists immediately, independent
  // of the main "Save" flow, because it's a multipart upload with its own
  // server-side validation.
  const logoInputRef = useRef<HTMLInputElement | null>(null)
  const [logoUploading, setLogoUploading] = useState(false)
  const [logoError, setLogoError] = useState<LogoUploadError | null>(null)
  const [demoLocked, setDemoLocked] = useState(false)

  useEffect(() => {
    setDemoLocked(isDemoWorkspace())
  }, [])

  const handleLogoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (demoLocked) return
    const file = e.target.files?.[0]
    if (!file) return
    setLogoError(null)
    const clientErr = validateLogoFile(file, t)
    if (clientErr) {
      setLogoError(clientErr)
      e.target.value = ''
      return
    }
    setLogoUploading(true)
    try {
      const token = localStorage.getItem('token')
      const fd = new FormData()
      fd.append('logo', file)
      const res = await fetch(apiUrl('/companies/profile/logo'), {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: fd,
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Upload failed')
      setFormData((prev) => ({ ...prev, logoUrl: data.logoUrl || '' }))
    } catch (err) {
      setLogoError(
        mapLogoServerError(
          err instanceof Error ? err.message : 'Upload failed',
          t,
        ),
      )
    } finally {
      setLogoUploading(false)
      if (e.target) e.target.value = ''
    }
  }

  const handleLogoDelete = async () => {
    if (demoLocked || !formData.logoUrl) return
    setLogoError(null)
    setLogoUploading(true)
    try {
      const token = localStorage.getItem('token')
      const res = await fetch(apiUrl('/companies/profile/logo'), {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(data.error || 'Delete failed')
      }
      setFormData((prev) => ({ ...prev, logoUrl: '' }))
    } catch (err) {
      setLogoError(
        mapLogoServerError(
          err instanceof Error ? err.message : 'Failed to delete logo',
          t,
        ),
      )
    } finally {
      setLogoUploading(false)
    }
  }

  const handleSave = async () => {
    setLoading(true)
    setError('')
    setSuccess('')
    try {
      const token = localStorage.getItem('token')
      const response = await fetch(apiUrl('/companies/profile'), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ ...formData }),
      })

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}))
        throw new Error(errorData.error || 'Failed to update company profile')
      }

      rememberCompanyCountryCode(formData.countryCode, formData.id)
      setSuccess(t('settings.business.updateSuccess', 'Company profile updated successfully!'))
      setIsEditing(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update company profile')
    } finally {
      setLoading(false)
    }
  }

  const handleCancel = () => {
    setIsEditing(false)
    setError('')
    setSuccess('')
    window.location.reload()
  }

  const slugChanged = slugify(slugInput) !== formData.slug && slugify(slugInput).length >= 2
  const canSaveSlug = slugChanged && (slugStatus === 'available' || slugStatus === 'idle')

  const appBase = typeof window !== 'undefined' ? window.location.origin : 'https://app.vevago.com'
  const countryRule = getCountryRule(formData.countryCode)
  const tzSelect = useMemo(() => getTimezoneSelectOptions(formData.countryCode), [formData.countryCode])

  const readOrInput = (name: string, type = 'text', placeholder?: string) =>
    isEditing ? (
      <SettingsInput
        type={type}
        name={name}
        value={(formData as any)[name]}
        onChange={handleInputChange}
        className={rightInput}
        placeholder={placeholder}
      />
    ) : (
      <span className="text-sm text-gray-600">{(formData as any)[name] || '—'}</span>
    )

  const renderLocalityRow = (field: LocalityField) => {
    if (field === 'state') {
      return (
        <SettingsRow stack={isEditing}
          key={field}
          title={countryRule.address.stateLabel || t('settings.business.state', 'State')}
          control={
            isEditing ? (
              <select name="state" value={formData.state} onChange={handleSelectChange} className={selectClass}>
                <option value="">{t('settings.business.selectState', 'Select…')}</option>
                {countryRule.address.states?.map(([code, name]) => (
                  <option key={code} value={code}>{name}</option>
                ))}
              </select>
            ) : (
              <span className="text-sm text-gray-600">{stateName(formData.countryCode, formData.state) || '—'}</span>
            )
          }
        />
      )
    }
    if (field === 'zip') {
      return (
        <SettingsRow stack={isEditing}
          key={field}
          title={countryRule.address.postalLabel}
          control={readOrInput('zipCode', 'text', isEditing ? countryRule.address.postalPlaceholder : '')}
        />
      )
    }
    return (
      <SettingsRow stack={isEditing}
        key={field}
        title={countryRule.address.cityLabel || t('settings.business.city', 'City')}
        control={readOrInput('city', 'text', isEditing ? countryRule.address.cityPlaceholder : '')}
      />
    )
  }

  const saveLabel = t('settings.business.save', 'Save changes')
  const savingLabel = t('settings.business.saving', 'Saving...')

  return (
    <div className="mx-auto w-full max-w-2xl pb-16 pt-2 sm:px-6 sm:py-8">
      <SettingsHeader
        title={t('settings.business.title', 'Business Settings')}
        description={t('settings.business.subtitle', 'Manage your company information.')}
        action={
          isEditing ? (
            <div className="flex items-center gap-2">
              <SettingsButton variant="secondary" className="h-8 px-2.5 text-[13px]" onClick={handleCancel}>
                {t('settings.business.cancel', 'Cancel')}
              </SettingsButton>
              <SettingsSaveButton
                dirty
                saving={loading}
                onSave={() => {
                  void handleSave()
                }}
                label={saveLabel}
                savingLabel={savingLabel}
              />
            </div>
          ) : (
            <SettingsSaveButton dirty={false} onSave={() => {}} label={saveLabel} />
          )
        }
      />

      {success && <div className="mb-4"><SettingsSavedNote>{success}</SettingsSavedNote></div>}
      {error && <div className="mb-4"><SettingsErrorNote>{error}</SettingsErrorNote></div>}

      {/* ── Company Information ── */}
      <SettingsSection
        title={t('settings.business.companyInformation', 'Company Information')}
        action={
          !isEditing ? (
            <SettingsButton variant="edit" onClick={() => setIsEditing(true)}>
              <PencilIcon className="h-4 w-4" />
              {t('settings.user.edit', 'Edit')}
            </SettingsButton>
          ) : undefined
        }
      >
        <SettingsRow stack={isEditing} title={t('settings.business.companyName', 'Company Name')} control={readOrInput('name')} />
        <SettingsRow stack={isEditing}
          title={t('settings.business.country', 'Country')}
          description={
            isEditing
              ? t(
                  'settings.business.countryHelp',
                  'Sets your currency, default tax, address format and map search area.',
                )
              : undefined
          }
          control={
            isEditing ? (
              <CountrySelect
                value={isSupportedCountry(formData.countryCode) ? formData.countryCode : ''}
                onChange={handleCountryCodeChange}
              />
            ) : (
              <span className="text-sm text-gray-600">
                {isSupportedCountry(formData.countryCode)
                  ? `${countryRule.flag} ${countryRule.countryName}`
                  : formData.country || formData.countryCode || '—'}
              </span>
            )
          }
        />
        <SettingsRow stack={isEditing}
          title={countryRule.companyNumberLabel || t('settings.business.companyNumber', 'Company Number')}
          control={readOrInput('cvrNumber', 'text', isEditing ? countryRule.companyNumberPlaceholder : '')}
        />
        {/* VAT number — for countries where it differs from the company number
            (e.g. UK: Companies House number above, GB123456789 here). */}
        {(formData.vatNumber || (isEditing && countryRule.showVatNumber)) && (
          <SettingsRow stack={isEditing}
            title={countryRule.vatNumberLabel || t('settings.business.vatNumber', 'VAT Number')}
            description={
              formData.countryCode === 'GB'
                ? t('settings.business.vatNumberHelpGB', 'Your HMRC VAT registration number (e.g. GB123456789). Leave blank if you are not VAT registered.')
                : t('settings.business.vatNumberHelp', 'Your VAT registration number. Leave blank if you are not VAT registered.')
            }
            control={readOrInput('vatNumber', 'text', isEditing ? countryRule.vatNumberPlaceholder : '')}
          />
        )}
        <SettingsRow stack={isEditing}
          title={t('settings.business.timezone', 'Time zone')}
          description={t(
            'settings.business.timezoneHelp',
            'Used for automated emails and “start of day” scheduling. Defaults from your country; change if your business operates in a different zone.'
          )}
          control={
            isEditing ? (
              <select name="timezone" value={formData.timezone} onChange={handleSelectChange} className={selectClass}>
                <optgroup label={t('settings.business.timezoneSuggested', 'Suggested for your country')}>
                  {tzSelect.suggested.map((opt) => (
                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                  ))}
                </optgroup>
                {tzSelect.otherZones.length > 0 && (
                  <optgroup label={t('settings.business.timezoneAll', 'All time zones')}>
                    {tzSelect.otherZones.map((z) => (
                      <option key={z} value={z}>{z}</option>
                    ))}
                  </optgroup>
                )}
              </select>
            ) : (
              <span className="text-sm text-gray-600">{formData.timezone || '—'}</span>
            )
          }
        />
        <SettingsRow stack={isEditing}
          title={t('settings.business.address', 'Address')}
          control={readOrInput('address', 'text', isEditing ? countryRule.address.streetPlaceholder : '')}
        />
        {countryRule.address.order.map(renderLocalityRow)}
      </SettingsSection>

      {/* ── Contact details on invoices ── */}
      <SettingsSection
        title={t('settings.business.invoiceContact.title', 'Contact details on invoices')}
        description={t(
          'settings.business.invoiceContact.help',
          'Shown on every invoice you send. Empty fields are hidden \u2014 only fill in what you want clients to see.',
        )}
      >
        <SettingsRow stack={isEditing}
          title={t('settings.business.invoiceContact.email', 'Contact email')}
          control={readOrInput('email', 'email', isEditing ? 'hello@yourcompany.com' : '')}
        />
        <SettingsRow stack={isEditing}
          title={t('settings.business.invoiceContact.phone', 'Contact phone')}
          control={readOrInput('phone', 'tel', isEditing ? countryRule.phonePlaceholder : '')}
        />
        <SettingsRow stack={isEditing}
          title={t('settings.business.invoiceContact.website', 'Website')}
          control={readOrInput('website', 'url', isEditing ? 'https://yourcompany.com' : '')}
        />
      </SettingsSection>

      {/* ── Route locations (default + per person) ── */}
      <Suspense fallback={null}>
        <RouteLocationsSettings />
      </Suspense>

      {/* ── Company Logo ── */}
      <SettingsSection
        title={t('settings.business.logo.title', 'Company logo')}
        description={t(
          'settings.business.logo.help',
          'Shown at the top of every invoice. PNG, JPG or WEBP \u2014 max 4 MB. Transparent backgrounds look best.',
        )}
      >
        <div className="flex flex-col items-start gap-6 sm:flex-row">
          <div className="flex-shrink-0">
            <div className="flex h-40 w-40 items-center justify-center overflow-hidden rounded-xl border border-dashed border-gray-300 bg-gray-50">
              {formData.logoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={resolveAssetUrl(formData.logoUrl) ?? formData.logoUrl}
                  alt={t('settings.business.logo.preview', 'Company logo preview')}
                  className="max-h-full max-w-full object-contain"
                />
              ) : (
                <div className="px-3 text-center">
                  <PhotoIcon className="mx-auto h-10 w-10 text-gray-300" />
                  <p className="mt-1 text-xs text-gray-400">
                    {t('settings.business.logo.empty', 'No logo yet')}
                  </p>
                </div>
              )}
            </div>
          </div>
          <div className="flex-1 space-y-3">
            {demoLocked ? (
              <SettingsHint>
                {t(
                  'settings.business.logo.demoLocked',
                  'Demo workspaces use the PathPilo logo. Upload your own after you create a real account.',
                )}
              </SettingsHint>
            ) : (
              <>
                <div className="flex flex-wrap gap-2">
                  <SettingsButton
                    variant="primary"
                    onClick={() => logoInputRef.current?.click()}
                    disabled={logoUploading}
                  >
                    <PhotoIcon className="h-4 w-4" />
                    {logoUploading
                      ? t('settings.business.logo.uploading', 'Uploading...')
                      : formData.logoUrl
                        ? t('settings.business.logo.replace', 'Replace logo')
                        : t('settings.business.logo.upload', 'Upload logo')}
                  </SettingsButton>
                  {formData.logoUrl && (
                    <button
                      type="button"
                      onClick={handleLogoDelete}
                      disabled={logoUploading}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-red-600 transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <TrashIcon className="h-4 w-4" />
                      {t('settings.business.logo.delete', 'Remove')}
                    </button>
                  )}
                  <input
                    ref={logoInputRef}
                    type="file"
                    accept={LOGO_ACCEPT_ATTR}
                    onChange={handleLogoSelect}
                    className="hidden"
                  />
                </div>
                {logoError && (
                  <div
                    className="rounded-lg border border-red-200 bg-red-50 px-4 py-3"
                    role="alert"
                  >
                    <p className="text-sm font-semibold text-red-900">{logoError.title}</p>
                    <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-red-800">
                      {logoError.details.map((line) => (
                        <li key={line}>{line}</li>
                      ))}
                    </ul>
                  </div>
                )}
                <SettingsHint>
                  {t(
                    'settings.business.logo.formatsHint',
                    'PNG, JPG, or WEBP — max 4 MB. Wide rectangular logos (around 400 × 100 px) work best on invoices.',
                  )}
                </SettingsHint>
              </>
            )}
          </div>
        </div>
      </SettingsSection>

      {/* ── Company URL ── */}
      <SettingsSection
        title={t('settings.business.slug.title', 'Company URL')}
        description={t('settings.business.slug.help', 'This is the URL slug for your workspace. It is independent of your company name - you can rename your company without changing it.')}
      >
        <div className="space-y-5">
          {/* Current URL preview */}
          <div className="select-all break-all rounded-lg bg-gray-50 px-4 py-3 font-mono text-sm text-gray-600">
            <span className="text-gray-400">{appBase}/</span>
            <span className="font-semibold text-gray-900">{formData.slug}</span>
            <span className="text-gray-400">/dashboard</span>
          </div>

          {/* Input */}
          <div>
            <SettingsLabel>{t('settings.business.slug.newLabel', 'New URL slug')}</SettingsLabel>
            <div className="relative">
              <input
                type="text"
                value={slugInput}
                onChange={handleSlugInputChange}
                placeholder={formData.slug}
                className={`w-full rounded-lg border px-4 py-2.5 pr-10 font-mono text-sm transition-colors focus:outline-none focus:ring-2 ${
                  slugStatus === 'available'
                    ? 'border-accent-400 focus:ring-accent-500/20'
                    : slugStatus === 'taken' || slugStatus === 'invalid'
                    ? 'border-red-400 focus:ring-red-500/20'
                    : 'border-gray-300 focus:border-gray-900 focus:ring-gray-900/10'
                }`}
              />
              <div className="absolute right-3 top-1/2 -translate-y-1/2">
                {slugStatus === 'checking' && (
                  <div className="h-4 w-4 animate-spin rounded-full border-2 border-gray-300 border-t-gray-900" />
                )}
                {slugStatus === 'available' && <CheckCircleIcon className="h-5 w-5 text-accent-500" />}
                {slugStatus === 'taken' && <ExclamationTriangleIcon className="h-5 w-5 text-red-500" />}
              </div>
            </div>

            {/* Status messages */}
            <div className="mt-1.5 text-xs">
              {slugStatus === 'available' && (
                <span className="font-medium text-accent-600">{t('settings.business.slug.available', 'That URL is available')}</span>
              )}
              {slugStatus === 'taken' && (
                <span className="font-medium text-red-600">{t('settings.business.slug.taken', 'That URL is already taken')}</span>
              )}
              {slugStatus === 'invalid' && (
                <span className="text-red-600">{t('settings.business.slug.validation', 'Use only letters, numbers and dashes (min 2 characters)')}</span>
              )}
              {slugStatus === 'idle' && slugInput && slugify(slugInput) === formData.slug && (
                <span className="text-gray-400">{t('settings.business.slug.alreadyCurrent', 'That is already your current URL')}</span>
              )}
            </div>

            {/* Preview of new URL */}
            {slugChanged && slugify(slugInput).length >= 2 && (
              <div className="mt-2 break-all rounded-lg bg-gray-50 px-3 py-2 font-mono text-xs text-gray-500">
                {t('settings.business.slug.preview', 'New URL:')} <span className="font-semibold text-gray-900">{appBase}/{slugify(slugInput)}/dashboard</span>
              </div>
            )}
          </div>

          {/* Change button */}
          {slugChanged && !showSlugWarning && (
            <SettingsButton
              variant="primary"
              className="w-full"
              onClick={() => setShowSlugWarning(true)}
              disabled={slugStatus === 'taken' || slugStatus === 'invalid' || slugStatus === 'checking'}
            >
              {t('settings.business.slug.changeBtn', 'Change company URL')}
            </SettingsButton>
          )}

          {showSlugWarning && (
            <div className="space-y-3 rounded-lg border border-gray-200 bg-gray-50 p-4">
              <div className="flex items-start gap-3">
                <ExclamationTriangleIcon className="mt-0.5 h-5 w-5 flex-shrink-0 text-gray-400" />
                <div>
                  <p className="text-sm font-semibold text-gray-900">{t('settings.business.slug.confirmTitle', 'Are you sure?')}</p>
                  <p className="mt-1 text-sm text-gray-500">
                    {t('settings.business.slug.confirmBody', 'Changing your company URL will break all existing bookmarks and shared links. There is no redirect - the old URL simply stops working. Make sure to update any links you have shared.')}
                  </p>
                </div>
              </div>
              <div className="flex gap-3 pt-1">
                <SettingsButton variant="secondary" className="flex-1" onClick={() => setShowSlugWarning(false)}>
                  {t('settings.business.cancel', 'Cancel')}
                </SettingsButton>
                <SettingsButton
                  variant="primary"
                  className="flex-1"
                  onClick={handleSaveSlug}
                  disabled={slugLoading || !canSaveSlug}
                >
                  {slugLoading ? t('settings.business.saving', 'Saving...') : t('settings.business.slug.confirmBtn', 'Yes, change it')}
                </SettingsButton>
              </div>
            </div>
          )}

          {slugError && <SettingsErrorNote>{slugError}</SettingsErrorNote>}
          {slugSuccess && <SettingsSavedNote>{slugSuccess}</SettingsSavedNote>}
        </div>
      </SettingsSection>

      <SettingsScrollSaveBanner
        dirty={isEditing}
        saving={loading}
        onSave={() => {
          void handleSave()
        }}
        onDiscard={isEditing ? handleCancel : undefined}
        label={saveLabel}
        savingLabel={savingLabel}
        unsavedLabel={t('settings.invoices.unsaved', 'You have unsaved changes')}
        discardLabel={t('settings.business.cancel', 'Cancel')}
      />
    </div>
  )
}
