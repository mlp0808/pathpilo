'use client'

import { useEffect, useRef } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { Squares2X2Icon } from '@heroicons/react/24/outline'
import { useAppI18n } from '../I18nProvider'
import type { MessageKey } from '../../i18n'
import {
  buildSettingsNavSections,
  getSettingsBasePath,
  isSettingsNavItemActive,
} from '../../config/settingsNav'

/**
 * Phone/tablet switcher above every settings page: a way back to the full
 * overview plus one chip per page. Desktop uses the settings sidebar instead.
 */
export default function SettingsMobileNav() {
  const { t } = useAppI18n()
  const tr = (key: string, fallback: string) => t(key as MessageKey, fallback)
  const pathname = usePathname() || ''
  const pathParts = pathname.split('/').filter(Boolean)
  const companySlug = pathParts[0] !== 'settings' ? pathParts[0] || '' : ''
  const base = getSettingsBasePath(companySlug)
  const items = buildSettingsNavSections(tr, companySlug).flatMap((s) => s.items)
  const scrollerRef = useRef<HTMLDivElement>(null)
  const activeRef = useRef<HTMLAnchorElement>(null)
  const onOverview = pathname === base || pathname === `${base}/`

  useEffect(() => {
    const scroller = scrollerRef.current
    const active = activeRef.current
    if (!scroller || !active) return
    scroller.scrollLeft = active.offsetLeft - scroller.clientWidth / 2 + active.clientWidth / 2
  }, [pathname])

  if (onOverview) return null

  const chip =
    'inline-flex flex-shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 py-1.5 text-[13px] font-medium transition-colors'

  return (
    <nav aria-label={tr('settings.sidebar.title', 'Settings')} className="-mx-4 mb-3 sm:-mx-6 lg:hidden">
      <div ref={scrollerRef} className="no-scrollbar flex items-center gap-2 overflow-x-auto px-4 pb-1 sm:px-6">
        <Link href={base} className={`${chip} border-gray-200 bg-gray-50 text-gray-700 hover:bg-gray-100`}>
          <Squares2X2Icon className="h-4 w-4 text-gray-500" aria-hidden />
          {tr('settings.hub.allSettings', 'All settings')}
        </Link>
        <span className="h-5 w-px flex-shrink-0 bg-gray-200" aria-hidden />
        {items.map((item) => {
          const active = isSettingsNavItemActive(pathname, item)
          return (
            <Link
              key={item.href}
              ref={active ? activeRef : undefined}
              href={item.href}
              aria-current={active ? 'page' : undefined}
              className={`${chip} ${
                active
                  ? 'border-gray-900 bg-gray-900 text-white'
                  : 'border-gray-200 bg-white text-gray-600 hover:border-gray-300 hover:text-gray-900'
              }`}
            >
              {item.name}
            </Link>
          )
        })}
      </div>
    </nav>
  )
}
