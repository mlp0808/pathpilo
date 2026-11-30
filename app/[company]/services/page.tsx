'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import {
  PlusIcon,
  MagnifyingGlassIcon,
  XMarkIcon,
  ClockIcon,
  Squares2X2Icon,
  ListBulletIcon,
  CurrencyDollarIcon,
  Cog6ToothIcon,
  ExclamationTriangleIcon,
  ReceiptPercentIcon,
  ChevronRightIcon,
  FolderPlusIcon,
} from '@heroicons/react/24/outline'
import AppLayout from '../../components/AppLayout'
import AddServiceModal from '../../components/AddServiceModal'
import EditServiceModal from '../../components/EditServiceModal'
import CreateItemGroupModal from '../../components/CreateItemGroupModal'
import ItemDetailSheet from '../../components/items/ItemDetailSheet'
import {
  type CatalogGroup,
  type CatalogItem,
  type ItemIssue,
  formatMinutes,
  groupFields,
  itemIssues,
} from '../../components/items/catalog'
import { apiUrl } from '../../utils/api'
import { formatMoney } from '../../config/countryRules'
import { useCompanyCountryCode } from '../../hooks/useCompanyCountryCode'
import { useAppI18n } from '../../components/I18nProvider'
import { requestGuidesRefresh } from '../../config/guideEvents'

type View = 'grid' | 'list'

const FIELD_ICONS = {
  price: CurrencyDollarIcon,
  duration: ClockIcon,
  quantity: Squares2X2Icon,
} as const

export default function ServicesPage() {
  const { t } = useAppI18n()
  const params = useParams() as { company?: string }
  const companySlug = params?.company
  const [groups, setGroups] = useState<CatalogGroup[]>([])
  const [searchTerm, setSearchTerm] = useState('')
  const [issueFilter, setIssueFilter] = useState<ItemIssue | null>(null)
  const [view, setView] = useState<View>('grid')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [addForGroup, setAddForGroup] = useState<CatalogGroup | null>(null)
  const [groupModal, setGroupModal] = useState<{ group: CatalogGroup | null } | null>(null)
  const [newItemMenu, setNewItemMenu] = useState(false)
  const [detailId, setDetailId] = useState<number | null>(null)
  const [editing, setEditing] = useState<{ item: CatalogItem; group: CatalogGroup } | null>(null)

  useEffect(() => {
    try {
      const saved = localStorage.getItem('items.view')
      if (saved === 'grid' || saved === 'list') setView(saved)
    } catch {}
  }, [])

  const changeView = (next: View) => {
    setView(next)
    try {
      localStorage.setItem('items.view', next)
    } catch {}
  }

  const fetchGroups = async () => {
    try {
      setLoading(true)
      const token = localStorage.getItem('token')
      const response = await fetch(apiUrl('/item-groups?include_items=true'), {
        headers: { Authorization: `Bearer ${token}` },
      })
      const data = await response.json()
      if (response.ok) {
        setGroups(data.groups || [])
        setError('')
      } else {
        setError(data.error || 'Failed to fetch item groups')
      }
    } catch {
      setError('Network error: Failed to fetch item groups')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    fetchGroups()
  }, [])

  const allItems = useMemo(() => groups.flatMap((g) => g.items || []), [groups])
  const fieldsByGroup = useMemo(() => new Map(groups.map((g) => [g.id, groupFields(g)])), [groups])
  const issuesById = useMemo(() => {
    const map = new Map<number, ItemIssue[]>()
    for (const item of allItems) map.set(item.id, itemIssues(item, fieldsByGroup.get(item.group_id) || []))
    return map
  }, [allItems, fieldsByGroup])

  const issueCounts = useMemo(() => {
    const counts: Record<ItemIssue, number> = { noPrice: 0, noDuration: 0, unused: 0 }
    issuesById.forEach((list) => list.forEach((i) => (counts[i] += 1)))
    return counts
  }, [issuesById])

  const maxRevenue = useMemo(() => Math.max(0, ...allItems.map((i) => i.revenue_12m || 0)), [allItems])

  const visibleGroups = useMemo(() => {
    const q = searchTerm.trim().toLowerCase()
    return groups
      .map((g) => ({
        group: g,
        items: (g.items || []).filter((item) => {
          if (q && !String(item.title || '').toLowerCase().includes(q) && !g.name.toLowerCase().includes(q)) return false
          if (issueFilter && !(issuesById.get(item.id) || []).includes(issueFilter)) return false
          return true
        }),
      }))
      .filter(({ group, items }) => (!q && !issueFilter) || items.length > 0 || (q && group.name.toLowerCase().includes(q)))
  }, [groups, searchTerm, issueFilter, issuesById])

  const detailItem = detailId != null ? allItems.find((i) => i.id === detailId) || null : null
  const filtering = !!searchTerm || !!issueFilter

  const startNewItem = () => {
    if (groups.length <= 1) {
      if (groups[0]) setAddForGroup(groups[0])
      return
    }
    setNewItemMenu((v) => !v)
  }

  const issueHints: { key: ItemIssue; text: string }[] = []
  if (issueCounts.noPrice > 0) {
    issueHints.push({
      key: 'noPrice',
      text: (issueCounts.noPrice === 1
        ? t('app.items.hintNoPriceOne', '1 item has no price')
        : t('app.items.hintNoPrice', '{n} items have no price')
      ).replace('{n}', String(issueCounts.noPrice)),
    })
  }
  if (issueCounts.noDuration > 0) {
    issueHints.push({
      key: 'noDuration',
      text: (issueCounts.noDuration === 1
        ? t('app.items.hintNoDurationOne', '1 item has no time on site')
        : t('app.items.hintNoDuration', '{n} items have no time on site')
      ).replace('{n}', String(issueCounts.noDuration)),
    })
  }
  if (issueCounts.unused > 0) {
    issueHints.push({
      key: 'unused',
      text: (issueCounts.unused === 1
        ? t('app.items.hintUnusedOne', '1 item has never been used')
        : t('app.items.hintUnused', '{n} items have never been used')
      ).replace('{n}', String(issueCounts.unused)),
    })
  }

  if (loading && groups.length === 0) {
    return (
      <AppLayout>
        <div className="flex h-64 items-center justify-center">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-accent-400 border-t-transparent" />
        </div>
      </AppLayout>
    )
  }

  return (
    <AppLayout>
      <div className="pb-8">
        <div className="mb-5 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-xl font-bold text-primary-500 sm:text-2xl">{t('app.nav.items', 'Items')}</h1>
            <p className="mt-0.5 max-w-xl text-xs text-gray-500 sm:text-sm">
              {t('app.items.subtitleCatalog', 'Everything you sell, priced once. Used on every job, subscription, offer and invoice.')}
            </p>
          </div>
          <div className="relative flex-shrink-0">
            <button
              type="button"
              onClick={startNewItem}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary-500 px-3 text-sm font-semibold text-white hover:bg-primary-700"
            >
              <PlusIcon className="h-4 w-4" strokeWidth={2.25} />
              {t('app.items.newItem', 'New item')}
            </button>
            {newItemMenu && (
              <>
                <div className="fixed inset-0 z-30" onClick={() => setNewItemMenu(false)} />
                <div className="absolute right-0 top-11 z-40 w-56 overflow-hidden rounded-lg border border-gray-200 bg-white py-1 shadow-xl">
                  <div className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-gray-400">
                    {t('app.items.addToGroup', 'Add to group')}
                  </div>
                  {groups.map((g) => (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => {
                        setNewItemMenu(false)
                        setAddForGroup(g)
                      }}
                      className="block w-full truncate px-3 py-2 text-left text-sm text-gray-800 hover:bg-gray-50"
                    >
                      {g.name}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>

        {error && (
          <div className="mb-5 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">
            {error}
            <button type="button" onClick={fetchGroups} className="ml-3 font-medium underline">
              {t('app.common.tryAgain', 'Try again')}
            </button>
          </div>
        )}

        <div className="mb-3 flex items-center gap-2">
          <div className="relative min-w-0 flex-1 sm:max-w-sm">
            <MagnifyingGlassIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
            <input
              type="text"
              placeholder={t('app.items.search', 'Search items…')}
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="h-10 w-full rounded-lg border border-gray-200 bg-white pl-9 pr-9 text-base placeholder-gray-400 focus:border-gray-400 focus:outline-none focus:ring-2 focus:ring-gray-900/5 sm:text-sm"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => setSearchTerm('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-gray-400 hover:text-gray-600"
                aria-label={t('app.common.clear', 'Clear')}
              >
                <XMarkIcon className="h-4 w-4" />
              </button>
            )}
          </div>
          <div className="flex h-10 flex-shrink-0 items-center rounded-lg border border-gray-200 bg-white p-0.5" role="group" aria-label={t('app.items.viewLabel', 'View')}>
            {([
              { id: 'grid' as const, Icon: Squares2X2Icon, label: t('app.items.viewGrid', 'Boxes') },
              { id: 'list' as const, Icon: ListBulletIcon, label: t('app.items.viewList', 'List') },
            ]).map(({ id, Icon, label }) => (
              <button
                key={id}
                type="button"
                onClick={() => changeView(id)}
                aria-pressed={view === id}
                title={label}
                aria-label={label}
                className={`flex h-full w-9 items-center justify-center rounded-md transition-colors ${
                  view === id ? 'bg-gray-900 text-white' : 'text-gray-500 hover:text-gray-900'
                }`}
              >
                <Icon className="h-[18px] w-[18px]" />
              </button>
            ))}
          </div>
        </div>

        {issueHints.length > 0 && (
          <div className="h-rail no-scrollbar -mx-4 mb-1 px-4 sm:mx-0 sm:px-0">
            <div className="inline-flex items-center gap-2">
              {issueHints.map((hint) => {
                const active = issueFilter === hint.key
                return (
                  <button
                    key={hint.key}
                    type="button"
                    onClick={() => setIssueFilter(active ? null : hint.key)}
                    className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                      active
                        ? 'border-gray-900 bg-gray-900 text-white'
                        : hint.key === 'unused'
                          ? 'border-gray-200 bg-white text-gray-600 hover:border-gray-300'
                          : 'border-amber-200 bg-amber-50 text-amber-800 hover:border-amber-300'
                    }`}
                  >
                    {hint.key !== 'unused' && <ExclamationTriangleIcon className="h-3.5 w-3.5" />}
                    {hint.text}
                    {active && <XMarkIcon className="h-3.5 w-3.5" />}
                  </button>
                )
              })}
            </div>
          </div>
        )}

        {visibleGroups.length === 0 && filtering && (
          <div className="mt-6 rounded-lg border border-dashed border-gray-200 py-10 text-center text-sm text-gray-500">
            {t('app.items.noMatches', 'No items match.')}
          </div>
        )}

        {visibleGroups.map(({ group, items }) => (
          <GroupSection
            key={group.id}
            group={group}
            items={items}
            view={view}
            filtered={filtering}
            maxRevenue={maxRevenue}
            issuesById={issuesById}
            onAdd={() => setAddForGroup(group)}
            onEditGroup={() => setGroupModal({ group })}
            onOpen={(item) => setDetailId(item.id)}
          />
        ))}

        {!filtering && (
          <div className="mt-8 border-t border-gray-200 pt-6">
            <button
              type="button"
              onClick={() => setGroupModal({ group: null })}
              className="flex w-full flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed border-gray-200 px-4 py-6 text-center text-gray-500 transition-colors hover:border-gray-300 hover:text-primary-500"
            >
              <FolderPlusIcon className="h-5 w-5" />
              <span className="text-sm font-semibold">{t('app.items.addNewGroup', 'Add a new item group')}</span>
              <span className="max-w-sm text-xs text-gray-400">
                {t('app.items.addNewGroupHint', 'For things you sell differently, like products with a quantity or materials.')}
              </span>
            </button>
          </div>
        )}

        <Link
          href={companySlug ? `/${companySlug}/settings/invoice-options` : '/settings/invoice-options'}
          className="mt-4 flex items-center gap-3 rounded-lg px-1 py-2 text-gray-500 transition-colors hover:text-primary-500"
        >
          <ReceiptPercentIcon className="h-[18px] w-[18px] flex-shrink-0" />
          <span className="min-w-0 flex-1 text-sm">
            <span className="font-medium text-gray-700">{t('app.items.feeTitle', 'Cancellation fee')}</span>
            <span className="text-gray-500"> · {t('app.items.feeMoved', 'Set up under Settings, Invoices.')}</span>
          </span>
          <ChevronRightIcon className="h-4 w-4 text-gray-300" />
        </Link>

        <AddServiceModal
          isOpen={!!addForGroup}
          onClose={() => setAddForGroup(null)}
          onServiceAdded={() => {
            fetchGroups()
            requestGuidesRefresh()
          }}
          groupId={addForGroup?.id ?? null}
          metaFields={addForGroup ? groupFields(addForGroup) : ['price', 'duration']}
          groupName={addForGroup?.name}
        />

        <EditServiceModal
          isOpen={!!editing}
          onClose={() => setEditing(null)}
          onServiceUpdated={fetchGroups}
          service={editing?.item ?? null}
          metaFields={editing ? groupFields(editing.group) : ['price', 'duration']}
          groupName={editing?.group.name}
        />

        <CreateItemGroupModal
          isOpen={!!groupModal}
          group={groupModal?.group ?? null}
          onClose={() => setGroupModal(null)}
          onCreated={fetchGroups}
        />

        <ItemDetailSheet
          item={editing ? null : detailItem}
          groups={groups}
          onClose={() => setDetailId(null)}
          onEdit={(item, group) => setEditing({ item, group })}
          onChanged={fetchGroups}
        />
      </div>
    </AppLayout>
  )
}

function useUsageLabel() {
  const { t } = useAppI18n()
  return (item: CatalogItem) => {
    const jobs = item.job_count || 0
    const subs = item.subscription_count || 0
    if (jobs + subs === 0) return null
    const parts = [(jobs === 1 ? t('app.items.tileJobsOne', '1 job') : t('app.items.tileJobs', '{n} jobs')).replace('{n}', jobs.toLocaleString())]
    if (subs > 0) parts.push(t('app.items.tileRecurring', '{n} recurring').replace('{n}', String(subs)))
    return parts.join(' · ')
  }
}

function GroupSection({
  group,
  items,
  view,
  filtered,
  maxRevenue,
  issuesById,
  onAdd,
  onEditGroup,
  onOpen,
}: {
  group: CatalogGroup
  items: CatalogItem[]
  view: View
  filtered: boolean
  maxRevenue: number
  issuesById: Map<number, ItemIssue[]>
  onAdd: () => void
  onEditGroup: () => void
  onOpen: (item: CatalogItem) => void
}) {
  const { t } = useAppI18n()
  const fields = groupFields(group)
  const fieldLabel: Record<string, string> = {
    price: t('app.items.fieldPrice', 'Price'),
    duration: t('app.items.fieldDuration', 'Duration'),
    quantity: t('app.items.fieldQuantity', 'Quantity'),
  }
  const total = group.items?.length ?? 0
  const addLabel =
    items.length === 0
      ? group.is_system
        ? t('app.items.addFirstService', 'Add your first service')
        : t('app.items.addFirstToGroup', 'Add the first item to {group}').replace('{group}', group.name)
      : t('app.items.addItem', 'Add item')

  return (
    <section className="mt-7">
      <div className="mb-2.5 flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <h2 className="truncate text-[15px] font-semibold text-gray-900">{group.name}</h2>
            <span className="text-xs tabular-nums text-gray-400">{total}</span>
            {group.is_system && (
              <span className="rounded bg-gray-100 px-1.5 py-px text-[10px] font-medium uppercase tracking-wide text-gray-500">
                {t('app.items.defaultGroup', 'Default')}
              </span>
            )}
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-gray-500" title={t('app.items.fieldsTooltip', 'Every item in this group has these fields')}>
            {fields.map((f) => {
              const Icon = FIELD_ICONS[f as keyof typeof FIELD_ICONS]
              return (
                <span key={f} className="inline-flex items-center gap-1">
                  {Icon && <Icon className="h-3.5 w-3.5 text-gray-400" />}
                  {fieldLabel[f] || f}
                </span>
              )
            })}
          </div>
        </div>
        <button
          type="button"
          onClick={onEditGroup}
          className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg text-gray-400 transition-colors hover:bg-white hover:text-gray-900"
          aria-label={t('app.items.groupSettings', 'Group settings')}
          title={t('app.items.groupSettings', 'Group settings')}
        >
          <Cog6ToothIcon className="h-5 w-5" />
        </button>
      </div>

      {view === 'grid' ? (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3 xl:grid-cols-4">
          {items.map((item) => (
            <ItemTile
              key={item.id}
              item={item}
              fields={fields}
              maxRevenue={maxRevenue}
              issues={issuesById.get(item.id) || []}
              onOpen={() => onOpen(item)}
            />
          ))}
          {!filtered && (
            <button
              type="button"
              onClick={onAdd}
              className={`flex min-h-[7.5rem] flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-gray-300 p-3 text-center text-gray-400 transition-colors hover:border-gray-400 hover:text-gray-900 ${
                items.length === 0 ? 'col-span-2 sm:col-span-3 xl:col-span-4' : ''
              }`}
            >
              <PlusIcon className="h-5 w-5" />
              <span className="text-sm font-medium">{addLabel}</span>
              {items.length === 0 && (
                <span className="max-w-xs text-xs text-gray-400">
                  {t('app.items.addFirstHint', 'Start with what you do most, like a standard visit. You can change the price any time.')}
                </span>
              )}
            </button>
          )}
        </div>
      ) : (
        <ItemList items={items} fields={fields} issuesById={issuesById} onOpen={onOpen} onAdd={filtered ? null : onAdd} addLabel={addLabel} />
      )}
    </section>
  )
}

function ItemTile({
  item,
  fields,
  maxRevenue,
  issues,
  onOpen,
}: {
  item: CatalogItem
  fields: string[]
  maxRevenue: number
  issues: ItemIssue[]
  onOpen: () => void
}) {
  const { t } = useAppI18n()
  const country = useCompanyCountryCode()
  const usage = useUsageLabel()(item)
  const share = maxRevenue > 0 ? Math.round(((item.revenue_12m || 0) / maxRevenue) * 100) : 0
  const noPrice = issues.includes('noPrice')
  const noDuration = issues.includes('noDuration')

  return (
    <button
      type="button"
      onClick={onOpen}
      className="group relative flex min-h-[7.5rem] flex-col overflow-hidden rounded-lg border border-gray-200 bg-white p-3 text-left transition-[border-color,box-shadow] hover:border-gray-300 hover:shadow-[0_1px_3px_rgba(0,0,0,0.06)] sm:p-3.5"
    >
      <span className="flex items-start gap-2">
        <span className="line-clamp-2 min-w-0 flex-1 text-[13px] font-medium leading-snug text-gray-900 sm:text-sm">{item.title}</span>
        {(noPrice || noDuration) && <span className="mt-1 h-1.5 w-1.5 flex-shrink-0 rounded-full bg-amber-500" aria-hidden />}
      </span>
      <span className="mt-auto pt-3">
        <span className={`block text-base font-semibold tabular-nums sm:text-[17px] ${noPrice ? 'text-amber-700' : 'text-gray-900'}`}>
          {formatMoney(Number(item.price) || 0, country)}
          {fields.includes('quantity') && <span className="ml-1 text-[11px] font-normal text-gray-400">/ {t('app.items.unit', 'unit')}</span>}
        </span>
        <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[11px] text-gray-500">
          {fields.includes('duration') && (
            <span className={noDuration ? 'font-medium text-amber-700' : ''}>
              {noDuration ? t('app.items.noTime', 'No time set') : formatMinutes(item.duration_minutes)}
            </span>
          )}
          {fields.includes('duration') && <span className="text-gray-300">·</span>}
          <span className={usage ? '' : 'text-gray-400'}>{usage || t('app.items.notUsedYet', 'Not used yet')}</span>
        </span>
      </span>
      {share > 0 && (
        <span className="absolute inset-x-0 bottom-0 h-0.5 bg-gray-100" aria-hidden>
          <span className="block h-full bg-gray-900/70" style={{ width: `${Math.max(3, share)}%` }} />
        </span>
      )}
    </button>
  )
}

function ItemList({
  items,
  fields,
  issuesById,
  onOpen,
  onAdd,
  addLabel,
}: {
  items: CatalogItem[]
  fields: string[]
  issuesById: Map<number, ItemIssue[]>
  onOpen: (item: CatalogItem) => void
  onAdd: (() => void) | null
  addLabel: string
}) {
  const { t } = useAppI18n()
  const country = useCompanyCountryCode()
  const usageLabel = useUsageLabel()
  const hasDuration = fields.includes('duration')
  const hasQuantity = fields.includes('quantity')

  return (
    <div className="overflow-hidden rounded-lg border border-gray-200 bg-white">
      {items.length > 0 && (
        <div className="hidden grid-cols-[minmax(0,1fr)_7rem_9rem_8rem_1rem] items-center gap-4 border-b border-gray-100 px-4 py-2 text-[11px] font-medium uppercase tracking-wide text-gray-400 md:grid">
          <span>{t('app.items.colName', 'Name')}</span>
          <span>{hasDuration ? t('app.items.timeOnSite', 'Time on site') : ''}</span>
          <span>{t('app.items.colUsedOn', 'Used on')}</span>
          <span className="text-right">{hasQuantity ? t('app.items.unitPrice', 'Unit price') : t('app.items.price', 'Price')}</span>
          <span />
        </div>
      )}
      <ul className="divide-y divide-gray-100">
        {items.map((item) => {
          const issues = issuesById.get(item.id) || []
          const noPrice = issues.includes('noPrice')
          const noDuration = issues.includes('noDuration')
          const usage = usageLabel(item)
          const duration = hasDuration ? (noDuration ? t('app.items.noTime', 'No time set') : formatMinutes(item.duration_minutes)) : null
          return (
            <li key={item.id}>
              <button
                type="button"
                onClick={() => onOpen(item)}
                className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-gray-50 md:grid md:grid-cols-[minmax(0,1fr)_7rem_9rem_8rem_1rem] md:gap-4"
              >
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <span className="truncate text-sm font-medium text-gray-900">{item.title}</span>
                    {(noPrice || noDuration) && <span className="h-1.5 w-1.5 flex-shrink-0 rounded-full bg-amber-500" aria-hidden />}
                  </span>
                  <span className="mt-0.5 block truncate text-xs text-gray-500 md:hidden">
                    {[duration, usage || t('app.items.notUsedYet', 'Not used yet')].filter(Boolean).join(' · ')}
                  </span>
                </span>
                <span className={`hidden text-sm md:block ${noDuration ? 'text-amber-700' : 'text-gray-600'}`}>{duration || ''}</span>
                <span className={`hidden truncate text-sm md:block ${usage ? 'text-gray-600' : 'text-gray-400'}`}>
                  {usage || t('app.items.notUsedYet', 'Not used yet')}
                </span>
                <span className={`flex-shrink-0 text-right text-sm font-semibold tabular-nums ${noPrice ? 'text-amber-700' : 'text-gray-900'}`}>
                  {formatMoney(Number(item.price) || 0, country)}
                </span>
                <ChevronRightIcon className="hidden h-4 w-4 text-gray-300 md:block" />
              </button>
            </li>
          )
        })}
        {onAdd && (
          <li>
            <button
              type="button"
              onClick={onAdd}
              className="flex w-full items-center gap-2 px-4 py-3 text-left text-sm font-medium text-gray-500 transition-colors hover:bg-gray-50 hover:text-gray-900"
            >
              <PlusIcon className="h-4 w-4" />
              {addLabel}
            </button>
          </li>
        )}
      </ul>
    </div>
  )
}
