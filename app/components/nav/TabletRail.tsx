'use client'

import { useEffect, useState } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import {
  ChevronDoubleLeftIcon,
  ChevronDoubleRightIcon,
  QuestionMarkCircleIcon,
} from '@heroicons/react/24/outline'
import { useAppI18n } from '../I18nProvider'
import { openGuidesPanel } from '../../config/guideEvents'
import { useAppNav, type AppNavItem } from './useAppNav'

/**
 * Tablet navigation (md → lg): an icon rail pinned left. The arrow unfolds a
 * labelled panel on top of the page, so the content never shifts.
 */
export default function TabletRail({ companySlug }: { companySlug: string }) {
  const { t } = useAppI18n()
  const pathname = usePathname()
  const nav = useAppNav(companySlug)
  const [expanded, setExpanded] = useState(false)

  useEffect(() => setExpanded(false), [pathname])

  useEffect(() => {
    if (!expanded) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExpanded(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [expanded])

  const dashboardHref = companySlug ? `/${companySlug}/dashboard` : '/dashboard'
  const helpLabel = t('app.sidebar.getHelp', 'Get help')
  const toggleLabel = expanded ? t('app.rail.collapse', 'Collapse menu') : t('app.rail.expand', 'Expand menu')

  return (
    <>
      {expanded && (
        <button
          type="button"
          aria-label={toggleLabel}
          onClick={() => setExpanded(false)}
          className="hidden md:block lg:hidden fixed inset-0 z-[54] cursor-default bg-gray-900/30 animate-backdrop-in"
        />
      )}

      <aside
        className={`hidden md:flex lg:hidden fixed inset-y-0 left-0 flex-col bg-[#1a2e2e] pt-safe pb-safe transition-[width,box-shadow] duration-200 ease-out ${
          expanded ? 'z-[55] w-60 shadow-2xl shadow-black/30' : 'z-30 w-16'
        }`}
      >
        <div className={`flex h-14 shrink-0 items-center ${expanded ? 'px-4' : 'justify-center'}`}>
          <Link href={dashboardHref} aria-label="PathPilo" className="flex items-center">
            {expanded ? (
              <Image src="/images/brand/logo-header-white.png" alt="PathPilo" width={130} height={40} className="h-6 w-auto" />
            ) : (
              <Image src="/images/brand/icon.png" alt="PathPilo" width={28} height={33} className="h-7 w-auto" />
            )}
          </Link>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto overflow-x-hidden px-2 py-2">
          {nav.map(item => (
            <RailLink key={item.key} item={item} expanded={expanded} />
          ))}
        </nav>

        <div className="shrink-0 space-y-1 border-t border-white/10 px-2 py-2">
          <button
            type="button"
            onClick={() => {
              setExpanded(false)
              openGuidesPanel()
            }}
            title={expanded ? undefined : helpLabel}
            className="flex h-11 w-full items-center gap-3 rounded-xl px-3 text-sm font-medium text-gray-300 transition-colors hover:bg-white/5 hover:text-white"
          >
            <QuestionMarkCircleIcon className="h-5 w-5 flex-shrink-0 text-accent-500" />
            {expanded && <span className="truncate">{helpLabel}</span>}
          </button>
          <button
            type="button"
            onClick={() => setExpanded(v => !v)}
            aria-expanded={expanded}
            aria-label={toggleLabel}
            title={toggleLabel}
            className="flex h-11 w-full items-center gap-3 rounded-xl px-3 text-sm font-medium text-gray-400 transition-colors hover:bg-white/5 hover:text-white"
          >
            {expanded ? (
              <ChevronDoubleLeftIcon className="h-5 w-5 flex-shrink-0" />
            ) : (
              <ChevronDoubleRightIcon className="h-5 w-5 flex-shrink-0" />
            )}
            {expanded && <span className="truncate">{toggleLabel}</span>}
          </button>
        </div>
      </aside>
    </>
  )
}

function RailLink({ item, expanded }: { item: AppNavItem; expanded: boolean }) {
  const Icon = item.icon
  return (
    <Link
      href={item.href}
      title={expanded ? undefined : item.name}
      aria-label={item.name}
      aria-current={item.active ? 'page' : undefined}
      className={`relative flex h-11 items-center gap-3 rounded-xl px-3 text-sm font-medium transition-colors ${
        item.active ? 'bg-white/10 text-white' : 'text-gray-300 hover:bg-white/5 hover:text-white'
      }`}
    >
      <Icon className={`h-5 w-5 flex-shrink-0 ${item.active ? 'text-white' : 'text-accent-500'}`} aria-hidden />
      {expanded && <span className="truncate">{item.name}</span>}
      {!!item.badge && item.badge > 0 && (
        expanded ? (
          <span className="ml-auto inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-accent-500 px-1.5 text-[10px] font-bold text-white">
            {item.badge > 99 ? '99+' : item.badge}
          </span>
        ) : (
          <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-accent-500 ring-2 ring-[#1a2e2e]" aria-hidden />
        )
      )}
    </Link>
  )
}
