'use client'

/**
 * "Who / where" field for creating work. Looks like the other pickers until
 * tapped, then becomes one search box: matching clients first, street
 * addresses last. Picking an address hands it back so the caller can ask for
 * the client's details with the location already filled in.
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import { MagnifyingGlassIcon, MapPinIcon, PlusIcon, UserCircleIcon, XMarkIcon } from '@heroicons/react/24/outline'
import { useAppI18n } from './I18nProvider'
import { fetchGeocodeSuggestions, parseMapboxFeature, type GeocodeFeature } from './map/useMapData'

export interface PickerClient {
  id: number
  client_type?: 'person' | 'company'
  name: string
  last_name?: string | null
  address?: string
  zip_code?: string
  city?: string
}

export interface PickedLocation {
  address: string
  zip_code: string
  city: string
  lat: number
  lng: number
  label: string
}

function clientName(c: PickerClient) {
  return c.client_type === 'company' ? c.name : `${c.name}${c.last_name ? ` ${c.last_name}` : ''}`.trim()
}

export default function ClientLocationPicker<C extends PickerClient>({
  clients,
  onPickClient,
  onPickLocation,
  onAddNew,
  onOpen,
}: {
  clients: C[]
  onPickClient: (client: C) => void
  onPickLocation: (loc: PickedLocation) => void
  onAddNew: (name?: string) => void
  /** Lets the parent scroll the field into view above the keyboard. */
  onOpen?: (el: HTMLElement) => void
}) {
  const { t } = useAppI18n()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [places, setPlaces] = useState<GeocodeFeature[]>([])
  const [loading, setLoading] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const q = query.trim()
  const needle = q.toLowerCase()

  const clientHits = useMemo(() => {
    const list = needle
      ? clients.filter(c => {
          const name = clientName(c).toLowerCase()
          const addr = `${c.address || ''} ${c.zip_code || ''} ${c.city || ''}`.toLowerCase()
          return name.includes(needle) || addr.includes(needle)
        })
      : clients
    return list.slice(0, needle ? 6 : 8)
  }, [clients, needle])

  useEffect(() => {
    if (q.length < 3) {
      setPlaces([])
      setLoading(false)
      return
    }
    setLoading(true)
    let cancelled = false
    const timer = window.setTimeout(async () => {
      const features = await fetchGeocodeSuggestions(q)
      if (cancelled) return
      setPlaces(features.slice(0, 5))
      setLoading(false)
    }, 250)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [q])

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent | TouchEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) close()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        close()
      }
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('touchstart', onDown)
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('touchstart', onDown)
      document.removeEventListener('keydown', onKey, true)
    }
  }, [open])

  const openPicker = () => {
    setOpen(true)
    requestAnimationFrame(() => {
      inputRef.current?.focus()
      if (rootRef.current) onOpen?.(rootRef.current)
    })
  }

  function close() {
    setOpen(false)
    setQuery('')
  }

  const noClients = clients.length === 0
  const nothingFound = q.length >= 3 && !loading && clientHits.length === 0 && places.length === 0

  if (!open) {
    return (
      <div ref={rootRef}>
        <button
          type="button"
          onClick={openPicker}
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-gray-300 px-4 py-3.5 text-sm font-medium text-gray-500 transition-colors hover:border-accent-400/80 hover:bg-accent-50/40 hover:text-accent-600"
        >
          <MagnifyingGlassIcon className="h-4 w-4 opacity-70" />
          {t('app.createJob.findClientOrAddress', 'Find a client or address')}
        </button>
      </div>
    )
  }

  return (
    <div ref={rootRef} className="overflow-hidden rounded-2xl border border-accent-400/70 bg-white shadow-sm ring-4 ring-accent-500/10">
      <div className="flex items-center gap-2.5 px-4">
        <MagnifyingGlassIcon className="h-[18px] w-[18px] flex-shrink-0 text-gray-400" />
        <input
          ref={inputRef}
          type="search"
          value={query}
          onChange={e => setQuery(e.target.value)}
          placeholder={t('app.createJob.findClientOrAddressPlaceholder', 'Name or street address')}
          className="min-w-0 flex-1 bg-transparent py-3.5 text-[15px] text-gray-900 placeholder-gray-400 outline-none sm:text-sm"
          autoComplete="off"
          enterKeyHint="search"
        />
        {loading ? (
          <span className="h-4 w-4 flex-shrink-0 animate-spin rounded-full border-2 border-gray-200 border-t-accent-500" />
        ) : (
          <button
            type="button"
            onClick={close}
            className="-mr-1.5 flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full text-gray-400 hover:bg-gray-100 hover:text-gray-600"
            aria-label={t('app.common.close', 'Close')}
          >
            <XMarkIcon className="h-4 w-4" />
          </button>
        )}
      </div>

      <div className="max-h-[min(52vh,360px)] overflow-y-auto overscroll-contain border-t border-gray-100">
        {noClients && !q && (
          <div className="px-4 py-5 text-center">
            <p className="text-sm font-semibold text-gray-900">{t('app.createJob.noClientsTitle', 'No clients yet')}</p>
            <p className="mt-1 text-xs text-gray-500">
              {t('app.createJob.noClientsHint', 'Type an address to start one, or add the client by hand.')}
            </p>
          </div>
        )}

        {clientHits.length > 0 && (
          <Section label={t('app.createJob.clientsHeading', 'Clients')}>
            {clientHits.map(c => (
              <Row
                key={c.id}
                icon={<UserCircleIcon className="h-5 w-5 text-accent-500" />}
                title={clientName(c)}
                subtitle={[c.address, c.zip_code, c.city].filter(Boolean).join(', ') || t('app.createJob.noAddress', 'No address')}
                onClick={() => {
                  close()
                  onPickClient(c)
                }}
              />
            ))}
          </Section>
        )}

        {places.length > 0 && (
          <Section label={t('app.createJob.addressesHeading', 'Addresses')} divided={clientHits.length > 0}>
            {places.map((f, i) => {
              const loc = parseMapboxFeature(f)
              return (
                <Row
                  key={`${f.place_name}-${i}`}
                  icon={<MapPinIcon className="h-5 w-5 text-gray-400" />}
                  title={loc.address || loc.label}
                  subtitle={[loc.zip_code, loc.city].filter(Boolean).join(' ') || f.place_name}
                  trailing={
                    <span className="flex-shrink-0 rounded-full bg-accent-50 px-2 py-0.5 text-[10px] font-semibold text-accent-700">
                      {t('app.createJob.newClientBadge', 'New client')}
                    </span>
                  }
                  onClick={() => {
                    close()
                    onPickLocation(loc)
                  }}
                />
              )
            })}
          </Section>
        )}

        {nothingFound && (
          <p className="px-4 py-4 text-center text-sm text-gray-500">{t('app.createJob.noMatches', 'No matches')}</p>
        )}
      </div>

      <button
        type="button"
        onClick={() => {
          const typed = q
          close()
          onAddNew(typed || undefined)
        }}
        className="flex w-full items-center gap-2 border-t border-gray-100 bg-gray-50/80 px-4 py-3 text-left text-sm font-semibold text-accent-700 transition-colors hover:bg-accent-50"
      >
        <PlusIcon className="h-4 w-4" />
        {q && clientHits.length === 0
          ? t('app.createJob.addClientNamed', 'Add "{name}" as a client').replace('{name}', q)
          : t('app.createJob.addNewClient', 'Add new client')}
      </button>
    </div>
  )
}

function Section({ label, divided = false, children }: { label: string; divided?: boolean; children: React.ReactNode }) {
  return (
    <div className={divided ? 'border-t border-gray-100' : ''}>
      <p className="px-4 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wide text-gray-400">{label}</p>
      <div className="pb-1.5">{children}</div>
    </div>
  )
}

function Row({
  icon,
  title,
  subtitle,
  trailing,
  onClick,
}: {
  icon: React.ReactNode
  title: string
  subtitle: string
  trailing?: React.ReactNode
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-gray-50 active:bg-gray-100"
    >
      <span className="flex-shrink-0">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold text-gray-900">{title}</span>
        <span className="block truncate text-xs text-gray-500">{subtitle}</span>
      </span>
      {trailing}
    </button>
  )
}
