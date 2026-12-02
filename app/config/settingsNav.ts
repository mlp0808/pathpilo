import type { ComponentType, SVGProps } from 'react'
import {
  UserIcon,
  BuildingOfficeIcon,
  CreditCardIcon,
  BellIcon,
  InboxIcon,
  PuzzlePieceIcon,
  DocumentTextIcon,
  ClockIcon,
  UserGroupIcon,
  TagIcon,
} from '@heroicons/react/24/outline'

export type SettingsNavItem = {
  name: string
  href: string
  icon: ComponentType<SVGProps<SVGSVGElement>>
  matchExtra?: string[]
  /** One line shown under the name on the settings overview. */
  description?: string
  /** Things people search for that live on this page (e.g. "VAT", "logo"). */
  keywords?: string[]
}

export type SettingsNavSection = {
  label: string
  items: SettingsNavItem[]
}

type TranslateFn = (key: string, fallback: string) => string

export function getSettingsBasePath(companySlug: string): string {
  return companySlug ? `/${companySlug}/settings` : '/settings'
}

function keywordList(value: string): string[] {
  return value.split(',').map((k) => k.trim()).filter(Boolean)
}

export function buildSettingsNavSections(
  t: TranslateFn,
  companySlug: string
): SettingsNavSection[] {
  const base = getSettingsBasePath(companySlug)

  return [
    {
      label: t('settings.sidebar.groupAccount', 'Account'),
      items: [
        {
          name: t('settings.sidebar.user', 'User'),
          href: `${base}/user`,
          icon: UserIcon,
          description: t('settings.hub.desc.user', 'Your name, email and app language'),
          keywords: keywordList(t('settings.hub.keywords.user', 'profile, name, email, language, Danish, English, role')),
        },
      ],
    },
    {
      label: t('settings.sidebar.groupCompany', 'Company'),
      items: [
        {
          name: t('settings.sidebar.business', 'Business'),
          href: `${base}/business`,
          icon: BuildingOfficeIcon,
          description: t('settings.hub.desc.business', 'Company details, address, logo and route start points'),
          keywords: keywordList(
            t(
              'settings.hub.keywords.business',
              'company name, address, country, time zone, CVR, company number, VAT number, logo, invoice contact details, phone, website, start address, end address, route start, company URL',
            ),
          ),
        },
        {
          name: t('settings.sidebar.workHours', 'Work hours'),
          href: `${base}/work-hours`,
          icon: ClockIcon,
          description: t('settings.hub.desc.workHours', 'Default working days and hours for your team'),
          keywords: keywordList(
            t('settings.hub.keywords.workHours', 'schedule, opening hours, start time, capacity, weekdays, weekend, employee hours'),
          ),
        },
        {
          name: t('settings.sidebar.leadForm', 'Lead form'),
          href: `${base}/leads-form`,
          icon: InboxIcon,
          description: t('settings.hub.desc.leadForm', 'Quote request form for your website'),
          keywords: keywordList(
            t('settings.hub.keywords.leadForm', 'leads, website form, embed, quote request, contact form, fields, share link'),
          ),
        },
        {
          name: t('settings.sidebar.invoices', 'Invoices'),
          href: `${base}/invoice-options`,
          icon: DocumentTextIcon,
          matchExtra: [
            `${base}/client-terms`,
            `${base}/clients`,
            `${base}/invoice-terms`,
            `${base}/invoices`,
          ],
          description: t('settings.hub.desc.invoices', 'Numbering, payment terms, VAT and getting paid'),
          keywords: keywordList(
            t(
              'settings.hub.keywords.invoices',
              'invoice number, due date, payment terms, VAT, tax, bank transfer, IBAN, account number, payment reminders, cancellation fee, invoice email',
            ),
          ),
        },
        {
          name: t('settings.sidebar.notifications', 'Notifications'),
          href: `${base}/notifications`,
          icon: BellIcon,
          description: t('settings.hub.desc.notifications', 'Automatic emails, SMS reminders and templates'),
          keywords: keywordList(
            t(
              'settings.hub.keywords.notifications',
              'messages, email, SMS, job reminder, booking confirmation, on the way, templates, reply-to',
            ),
          ),
        },
        {
          name: t('settings.sidebar.planAndBilling', 'Plan & billing'),
          href: `${base}/billing`,
          icon: CreditCardIcon,
          description: t('settings.hub.desc.billing', 'Your PathPilo plan, SMS bundle and receipts'),
          keywords: keywordList(
            t('settings.hub.keywords.billing', 'subscription, plan, upgrade, payment card, receipts, SMS bundle, trial, cancel'),
          ),
        },
      ],
    },
    {
      label: t('settings.sidebar.groupAddOns', 'Add-ons'),
      items: [
        {
          name: t('settings.sidebar.extensions', 'Extensions'),
          href: `${base}/extensions`,
          icon: PuzzlePieceIcon,
          description: t('settings.hub.desc.extensions', 'Optional add-ons and integrations'),
          keywords: keywordList(t('settings.hub.keywords.extensions', 'integrations, add-ons')),
        },
      ],
    },
  ]
}

/**
 * Pages that people often look for under Settings but that live in the main
 * app. Only shown on the settings overview.
 */
export function buildSettingsRelatedItems(t: TranslateFn, companySlug: string): SettingsNavItem[] {
  if (!companySlug) return []
  return [
    {
      name: t('app.nav.team', 'Team'),
      href: `/${companySlug}/team`,
      icon: UserGroupIcon,
      description: t('settings.hub.desc.team', 'Invite employees and manage roles'),
      keywords: keywordList(t('settings.hub.keywords.team', 'employees, staff, invite, users, roles, permissions')),
    },
    {
      name: t('app.nav.items', 'Items'),
      href: `/${companySlug}/services`,
      icon: TagIcon,
      description: t('settings.hub.desc.items', 'Services and prices you sell'),
      keywords: keywordList(t('settings.hub.keywords.items', 'services, products, prices, price list')),
    },
  ]
}

export function isSettingsNavItemActive(pathname: string, item: SettingsNavItem): boolean {
  const candidates = [item.href, ...(item.matchExtra ?? [])]
  return candidates.some((href) => pathname === href || pathname.startsWith(`${href}/`))
}
