'use client'

import Link from 'next/link'
import { Bars3Icon } from '@heroicons/react/24/outline'
import { useAppI18n } from '../I18nProvider'
import QuickAddMenu from '../QuickAddMenu'
import { useAppNav, type AppNavItem } from './useAppNav'

/**
 * Thumb-reach tab bar for phones: menu, schedule, create, clients, map.
 * Hidden from md up, where the rail / sidebar take over.
 */
export default function MobileBottomNav({
  companySlug,
  onOpenMenu,
  menuOpen,
}: {
  companySlug: string
  onOpenMenu: () => void
  menuOpen: boolean
}) {
  const { t } = useAppI18n()
  const nav = useAppNav(companySlug)
  const pick = (key: AppNavItem['key']) => nav.find(n => n.key === key)!
  // Sections that only live in the menu still surface their attention count on it.
  const menuBadge = nav
    .filter(n => !['jobs', 'clients', 'map'].includes(n.key))
    .reduce((sum, n) => sum + (n.badge || 0), 0)

  return (
    <nav
      aria-label={t('app.mobileNav.label', 'Main')}
      className="md:hidden fixed inset-x-0 bottom-0 z-40 border-t border-gray-900/[0.06] bg-white/90 pb-safe backdrop-blur-xl"
    >
      <div className="mx-auto grid h-16 max-w-md grid-cols-5 items-center px-2">
        <TabButton
          label={t('app.mobileNav.tabMenu', 'Menu')}
          icon={Bars3Icon}
          active={menuOpen}
          badge={menuBadge}
          onClick={onOpenMenu}
        />
        <TabLink item={pick('jobs')} />
        <QuickAddMenu companySlug={companySlug} variant="fab" />
        <TabLink item={pick('clients')} />
        <TabLink item={pick('map')} />
      </div>
    </nav>
  )
}

function TabInner({
  label,
  icon: Icon,
  active,
  badge,
}: {
  label: string
  icon: AppNavItem['icon']
  active: boolean
  badge?: number
}) {
  return (
    <>
      <span
        className={`relative flex h-8 w-14 items-center justify-center rounded-full transition-colors duration-200 ${
          active ? 'bg-accent-500/10 text-accent-600' : 'text-gray-500'
        }`}
      >
        <Icon className="h-6 w-6" aria-hidden />
        {!!badge && badge > 0 && (
          <span className="absolute right-2 top-0 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent-500 px-1 text-[9px] font-bold text-white">
            {badge > 9 ? '9+' : badge}
          </span>
        )}
      </span>
      <span className={`mt-0.5 text-[10.5px] leading-none ${active ? 'font-semibold text-gray-900' : 'font-medium text-gray-500'}`}>
        {label}
      </span>
    </>
  )
}

function TabLink({ item }: { item: AppNavItem }) {
  return (
    <Link
      href={item.href}
      aria-current={item.active ? 'page' : undefined}
      className="flex flex-col items-center justify-center py-1 active:scale-95 transition-transform"
    >
      <TabInner label={item.name} icon={item.icon} active={item.active} badge={item.badge} />
    </Link>
  )
}

function TabButton({
  label,
  icon,
  active,
  badge,
  onClick,
}: {
  label: string
  icon: AppNavItem['icon']
  active: boolean
  badge?: number
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex flex-col items-center justify-center py-1 active:scale-95 transition-transform"
    >
      <TabInner label={label} icon={icon} active={active} badge={badge} />
    </button>
  )
}
