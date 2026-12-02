'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { ChevronRightIcon, MagnifyingGlassIcon, XMarkIcon } from '@heroicons/react/24/outline'
import { useAppI18n } from '../I18nProvider'
import type { MessageKey } from '../../i18n'
import {
  buildSettingsNavSections,
  buildSettingsRelatedItems,
  getSettingsBasePath,
  type SettingsNavItem,
} from '../../config/settingsNav'
import { SettingsHeader } from './SettingsUI'

/** Desktop already lists every page in the settings sidebar, so it opens straight on "User". */
const DESKTOP_QUERY = '(min-width: 1024px)'

function normalize(value: string) {
  return value.toLocaleLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
}

type Match = { item: SettingsNavItem; hit?: string }

function matchItem(item: SettingsNavItem, query: string): Match | null {
  if (!query) return { item }
  if (normalize(item.name).includes(query) || normalize(item.description || '').includes(query)) {
    return { item }
  }
  const hit = item.keywords?.find((k) => normalize(k).includes(query))
  return hit ? { item, hit } : null
}

export default function SettingsHub() {
  const { t } = useAppI18n()
  const tr = (key: string, fallback: string) => t(key as MessageKey, fallback)
  const router = useRouter()
  const pathname = usePathname() || ''
  const pathParts = pathname.split('/').filter(Boolean)
  const companySlug = pathParts[0] !== 'settings' ? pathParts[0] || '' : ''
  const base = getSettingsBasePath(companySlug)

  const [ready, setReady] = useState(false)
  const [query, setQuery] = useState('')

  useEffect(() => {
    if (window.matchMedia(DESKTOP_QUERY).matches) {
      router.replace(`${base}/user`)
      return
    }
    setReady(true)
  }, [router, base])

  const sections = useMemo(() => {
    const groups = buildSettingsNavSections(tr, companySlug)
    const related = buildSettingsRelatedItems(tr, companySlug)
    if (related.length) {
      groups.push({ label: tr('settings.hub.groupRelated', 'Also in the app'), items: related })
    }
    return groups
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t, companySlug])

  const q = normalize(query.trim())
  const filtered = sections
    .map((section) => ({
      label: section.label,
      matches: section.items.map((item) => matchItem(item, q)).filter((m): m is Match => m !== null),
    }))
    .filter((section) => section.matches.length > 0)

  if (!ready) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center">
        <div className="inline-block h-8 w-8 animate-spin rounded-full border-2 border-gray-300 border-t-gray-900" />
      </div>
    )
  }

  return (
    <div className="mx-auto w-full max-w-2xl pb-16 pt-2 sm:px-6 sm:py-8">
      <SettingsHeader
        title={tr('settings.sidebar.title', 'Settings')}
        description={tr('settings.hub.subtitle', 'Set up how PathPilo works for you and your company.')}
      />

      <div className="relative">
        <MagnifyingGlassIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={tr('settings.hub.searchPlaceholder', 'Search settings, e.g. VAT, logo, SMS')}
          aria-label={tr('settings.hub.searchLabel', 'Search settings')}
          className="w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-9 pr-9 text-base text-gray-900 placeholder:text-gray-400 focus:border-gray-400 focus:outline-none sm:text-sm [&::-webkit-search-cancel-button]:hidden"
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery('')}
            className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700"
            aria-label={tr('settings.hub.clearSearch', 'Clear search')}
          >
            <XMarkIcon className="h-4 w-4" />
          </button>
        )}
      </div>

      {filtered.length === 0 ? (
        <div className="py-14 text-center">
          <p className="text-sm font-medium text-gray-900">
            {tr('settings.hub.noResults', 'No settings match “{query}”').replace('{query}', query.trim())}
          </p>
          <p className="mx-auto mt-1 max-w-xs text-[13px] text-gray-500">
            {tr('settings.hub.noResultsHint', 'Try another word, or browse the full list.')}
          </p>
          <button
            type="button"
            onClick={() => setQuery('')}
            className="mt-3 text-[13px] font-medium text-accent-700 hover:text-accent-800"
          >
            {tr('settings.hub.showAll', 'Show all settings')}
          </button>
        </div>
      ) : (
        filtered.map((section) => (
          <section key={section.label} className="mt-7">
            <h2 className="mb-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-gray-400">{section.label}</h2>
            <ul>
              {section.matches.map(({ item, hit }) => {
                const Icon = item.icon
                return (
                  <li key={item.href} className="border-b border-gray-100 last:border-b-0">
                    <Link
                      href={item.href}
                      className="-mx-2 flex items-center gap-3 rounded-lg px-2 py-3 transition-colors hover:bg-gray-50 active:bg-gray-100"
                    >
                      <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-gray-50 ring-1 ring-inset ring-gray-200/70">
                        <Icon className="h-[18px] w-[18px] text-gray-700" aria-hidden />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-[15px] font-medium text-gray-900">{item.name}</span>
                        {hit ? (
                          <span className="mt-0.5 block text-[13px] leading-snug text-accent-700">
                            {tr('settings.hub.foundHere', 'Includes: {topic}').replace('{topic}', hit)}
                          </span>
                        ) : item.description ? (
                          <span className="mt-0.5 block text-[13px] leading-snug text-gray-500">{item.description}</span>
                        ) : null}
                      </span>
                      <ChevronRightIcon className="h-4 w-4 flex-shrink-0 text-gray-300" aria-hidden />
                    </Link>
                  </li>
                )
              })}
            </ul>
          </section>
        ))
      )}
    </div>
  )
}
