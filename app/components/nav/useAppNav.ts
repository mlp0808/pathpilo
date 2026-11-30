'use client'

import { usePathname } from 'next/navigation'
import {
  ArrowPathRoundedSquareIcon,
  ClipboardDocumentListIcon,
  CubeIcon,
  DocumentTextIcon,
  HomeIcon,
  InboxIcon,
  MapPinIcon,
  UserGroupIcon,
  UsersIcon,
} from '@heroicons/react/24/outline'
import { useAppI18n } from '../I18nProvider'
import { useNotifications } from '../../hooks/useNotifications'

export type AppNavKey =
  | 'dashboard'
  | 'jobs'
  | 'map'
  | 'recurring'
  | 'clients'
  | 'invoices'
  | 'pipeline'
  | 'team'
  | 'items'

export interface AppNavItem {
  key: AppNavKey
  name: string
  href: string
  icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean }>
  badge?: number
  proOnly?: boolean
  active: boolean
}

/** Main app sections, shared by the tablet rail and the phone tab bar. */
export function useAppNav(companySlug: string): AppNavItem[] {
  const { t } = useAppI18n()
  const pathname = usePathname() || ''
  const { attention } = useNotifications()
  const base = companySlug ? `/${companySlug}` : ''

  const raw: Array<Omit<AppNavItem, 'active'> & { match?: string[] }> = [
    { key: 'dashboard', name: t('app.nav.dashboard', 'Dashboard'), href: `${base}/dashboard`, icon: HomeIcon },
    { key: 'jobs', name: t('app.nav.jobs', 'Schedule'), href: `${base}/jobs`, icon: ClipboardDocumentListIcon },
    { key: 'map', name: t('app.nav.map', 'Map'), href: `${base}/map`, icon: MapPinIcon },
    {
      key: 'recurring',
      name: t('app.nav.recurring', 'Recurring'),
      href: `${base}/recurring/subscriptions`,
      icon: ArrowPathRoundedSquareIcon,
      match: [`${base}/recurring`],
    },
    { key: 'clients', name: t('app.nav.clients', 'Clients'), href: `${base}/clients`, icon: UserGroupIcon },
    { key: 'invoices', name: t('app.nav.invoices', 'Invoices'), href: `${base}/invoices`, icon: DocumentTextIcon },
    {
      key: 'pipeline',
      name: t('app.nav.pipeline', 'Pipeline'),
      href: `${base}/pipeline`,
      icon: InboxIcon,
      badge: attention.leads + attention.offers + attention.bookings,
      match: [`${base}/leads`, `${base}/offers`],
    },
    { key: 'team', name: t('app.nav.team', 'Team'), href: `${base}/team`, icon: UsersIcon, proOnly: true },
    { key: 'items', name: t('app.nav.items', 'Items'), href: `${base}/services`, icon: CubeIcon },
  ]

  return raw.map(({ match, ...item }) => ({
    ...item,
    active:
      pathname === item.href ||
      pathname.startsWith(`${item.href}/`) ||
      !!match?.some(m => pathname === m || pathname.startsWith(`${m}/`)),
  }))
}
