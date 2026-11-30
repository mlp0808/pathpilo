'use client'

import { useEffect, useState } from 'react'
import {
  XMarkIcon,
  ClockIcon,
  Squares2X2Icon,
  PencilSquareIcon,
  ArchiveBoxIcon,
  ExclamationTriangleIcon,
} from '@heroicons/react/24/outline'
import { apiUrl } from '../../utils/api'
import { formatMoney } from '../../config/countryRules'
import { useCompanyCountryCode } from '../../hooks/useCompanyCountryCode'
import { useAppI18n } from '../I18nProvider'
import { type CatalogGroup, type CatalogItem, formatMinutes, groupFields, itemIssues } from './catalog'

export default function ItemDetailSheet({
  item,
  groups,
  onClose,
  onEdit,
  onChanged,
}: {
  item: CatalogItem | null
  groups: CatalogGroup[]
  onClose: () => void
  onEdit: (item: CatalogItem, group: CatalogGroup) => void
  onChanged: () => void
}) {
  const { t, locale } = useAppI18n()
  const country = useCompanyCountryCode()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    setError('')
  }, [item?.id])

  if (!item) return null
  const groupIndex = Math.max(0, groups.findIndex((g) => g.id === item.group_id))
  const group = groups[groupIndex]
  if (!group) return null
  const fields = groupFields(group)
  const issues = itemIssues(item, fields)
  const jobs = item.job_count || 0
  const upcoming = item.upcoming_count || 0
  const subs = item.subscription_count || 0
  const dateLocale = locale === 'da' ? 'da-DK' : 'en-GB'
  const lastUsed = item.last_used_date
    ? new Date(`${item.last_used_date}T12:00:00`).toLocaleDateString(dateLocale, { day: 'numeric', month: 'short', year: 'numeric' })
    : null

  const story: string[] = []
  if (jobs > 0) {
    story.push(
      (upcoming > 0
        ? t('app.items.storyJobsUpcoming', 'Booked on {jobs} jobs, {upcoming} of them still coming up.')
        : t('app.items.storyJobs', 'Booked on {jobs} jobs.'))
        .replace('{jobs}', String(jobs))
        .replace('{upcoming}', String(upcoming)),
    )
  }
  if (subs > 0) {
    story.push(
      (subs === 1
        ? t('app.items.storySubsOne', 'Part of 1 active subscription, so it is booked again automatically.')
        : t('app.items.storySubs', 'Part of {n} active subscriptions, so it is booked again automatically.')
      ).replace('{n}', String(subs)),
    )
  }
  if (!story.length) {
    story.push(t('app.items.storyUnused', 'Not used yet. Pick it when you create a job, a subscription or an offer.'))
  }

  const moveTo = async (groupId: number) => {
    if (groupId === item.group_id) return
    setBusy(true)
    setError('')
    try {
      const token = localStorage.getItem('token')
      const res = await fetch(apiUrl(`/services/${item.id}`), {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ group_id: groupId }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Failed to move item')
      onChanged()
    } catch (e: any) {
      setError(e?.message || 'Failed to move item')
    } finally {
      setBusy(false)
    }
  }

  const archive = async () => {
    if (
      !window.confirm(
        t('app.items.archiveConfirm', 'Archive this item? It disappears from pickers. Past jobs and invoices keep showing it.'),
      )
    )
      return
    setBusy(true)
    setError('')
    try {
      const token = localStorage.getItem('token')
      const res = await fetch(apiUrl(`/services/${item.id}`), {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Failed to archive item')
      onChanged()
      onClose()
    } catch (e: any) {
      setError(e?.message || 'Failed to archive item')
    } finally {
      setBusy(false)
    }
  }

  const stats = [
    { label: t('app.items.statJobs', 'Jobs'), value: jobs.toLocaleString() },
    { label: t('app.items.statUpcoming', 'Coming up'), value: upcoming.toLocaleString() },
    { label: t('app.items.statSubscriptions', 'Subscriptions'), value: subs.toLocaleString() },
    { label: t('app.items.statRevenue', 'Revenue, 12 mo.'), value: formatMoney(item.revenue_12m || 0, country) },
  ]

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center sm:p-4" onClick={onClose}>
      <div
        className="max-h-[92dvh] w-full overflow-y-auto rounded-t-xl bg-white pb-safe shadow-xl animate-sheet-in-bottom sm:max-w-md sm:rounded-xl sm:animate-pop"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
      >
        <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-gray-200 sm:hidden" />
        <div className="p-5 sm:p-6">
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <span className={"inline-flex items-center gap-1.5 rounded-md bg-gray-100 px-2 py-0.5 text-[11px] font-semibold text-gray-600"}>
                                {group.name}
              </span>
              <h2 className="mt-2 text-lg font-bold leading-snug text-primary-500">{item.title}</h2>
            </div>
            <button type="button" onClick={onClose} className="-mr-1 rounded-lg p-1.5 text-gray-400 hover:bg-gray-100">
              <XMarkIcon className="h-5 w-5" />
            </button>
          </div>

          <div className="mt-4 flex flex-wrap items-end gap-x-5 gap-y-2">
            <div>
              <div className="text-2xl font-bold tabular-nums text-primary-500">{formatMoney(Number(item.price) || 0, country)}</div>
              {fields.includes('quantity') && (
                <div className="text-[11px] text-gray-500">{t('app.items.perUnit', 'per unit')}</div>
              )}
            </div>
            {fields.includes('duration') && (
              <span className="inline-flex items-center gap-1 pb-1 text-sm text-gray-600">
                <ClockIcon className="h-4 w-4 text-gray-400" />
                {formatMinutes(item.duration_minutes)}
              </span>
            )}
            {fields.includes('quantity') && (
              <span className="inline-flex items-center gap-1 pb-1 text-sm text-gray-600">
                <Squares2X2Icon className="h-4 w-4 text-gray-400" />
                {t('app.items.defaultQty', 'Default {n}').replace('{n}', String(Number(item.default_quantity) || 1))}
              </span>
            )}
          </div>

          {issues.filter((i) => i !== 'unused').length > 0 && (
            <div className="mt-4 space-y-1.5">
              {issues.includes('noPrice') && (
                <p className="flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-[13px] text-amber-800">
                  <ExclamationTriangleIcon className="mt-0.5 h-4 w-4 flex-shrink-0" />
                  {t('app.items.issueNoPriceOne', 'No price yet, so it is invoiced at 0.')}
                </p>
              )}
              {issues.includes('noDuration') && (
                <p className="flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-[13px] text-amber-800">
                  <ExclamationTriangleIcon className="mt-0.5 h-4 w-4 flex-shrink-0" />
                  {t('app.items.issueNoDurationOne', 'No time on site, so the day plan cannot tell how long the job takes.')}
                </p>
              )}
            </div>
          )}

          <div className="mt-5 grid grid-cols-2 gap-2">
            {stats.map((s) => (
              <div key={s.label} className="rounded-lg bg-gray-50 px-3 py-2.5">
                <div className="text-[11px] font-medium text-gray-500">{s.label}</div>
                <div className="mt-0.5 text-base font-bold tabular-nums text-primary-500">{s.value}</div>
              </div>
            ))}
          </div>
          <div className="mt-3 space-y-1 text-[13px] leading-snug text-gray-600">
            {story.map((line) => (
              <p key={line}>{line}</p>
            ))}
            {lastUsed && (
              <p className="text-gray-400">{t('app.items.lastDone', 'Last done {date}').replace('{date}', lastUsed)}</p>
            )}
          </div>

          {groups.length > 1 && (
            <label className="mt-5 block">
              <span className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wide text-gray-500">
                {t('app.items.groupLabel', 'Group')}
              </span>
              <select
                value={item.group_id}
                disabled={busy}
                onChange={(e) => void moveTo(Number(e.target.value))}
                className="w-full rounded-lg border border-gray-200 bg-white px-3 py-2.5 text-base text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#193434]/15 sm:text-sm"
              >
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </label>
          )}

          {error && <p className="mt-3 text-sm text-red-600">{error}</p>}

          <div className="mt-5 flex gap-2">
            <button
              type="button"
              onClick={() => onEdit(item, group)}
              className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-[#193434] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#244444]"
            >
              <PencilSquareIcon className="h-4 w-4" />
              {t('app.items.editItem', 'Edit item')}
            </button>
            <button
              type="button"
              onClick={archive}
              disabled={busy}
              className="flex items-center justify-center gap-2 rounded-lg border border-gray-200 px-4 py-2.5 text-sm font-medium text-gray-600 hover:bg-gray-50 disabled:opacity-50"
            >
              <ArchiveBoxIcon className="h-4 w-4" />
              {t('app.items.archive', 'Archive')}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
