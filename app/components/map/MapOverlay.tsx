'use client'

import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { useParams } from 'next/navigation'
import { MapPinIcon, XMarkIcon } from '@heroicons/react/24/outline'
import { useAppI18n } from '../I18nProvider'
import { useCompanyCountryCode } from '../../hooks/useCompanyCountryCode'
import { geocodeAddress } from '../../utils/dayRouteShared'

export type MapTarget = {
  label: string
  clientId?: number | null
  address?: string | null
  zip_code?: string | null
  city?: string | null
}

/** Our own map, opened over the current page so the user never leaves it. */
export default function MapOverlay({ target, onClose }: { target: MapTarget; onClose: () => void }) {
  const { t } = useAppI18n()
  const params = useParams()
  const slug = String(params?.company || '')
  const countryCode = useCompanyCountryCode()
  const [src, setSrc] = useState<string | null>(null)

  const place = [target.address, [target.zip_code, target.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')

  useEffect(() => {
    let cancelled = false
    const base = `/${slug}/map`
    if (target.clientId) {
      setSrc(`${base}?focus=client&clientId=${target.clientId}`)
      return
    }
    geocodeAddress(place, null, countryCode).then(coords => {
      if (cancelled) return
      const p = new URLSearchParams()
      if (coords) {
        p.set('focus', 'location')
        p.set('lat', coords.lat.toFixed(6))
        p.set('lng', coords.lng.toFixed(6))
        p.set('q', target.label || place)
        if (target.address) p.set('addr', target.address)
        if (target.zip_code) p.set('zip', target.zip_code)
        if (target.city) p.set('city', target.city)
      } else if (place) {
        p.set('q', place)
      }
      const qs = p.toString()
      setSrc(qs ? `${base}?${qs}` : base)
    })
    return () => {
      cancelled = true
    }
  }, [slug, target.clientId, target.label, target.address, target.zip_code, target.city, place, countryCode])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = prev
    }
  }, [onClose])

  return createPortal(
    <div className="fixed inset-0 z-[70] bg-black/50 p-2 backdrop-blur-sm animate-fadeIn sm:p-6" onClick={onClose}>
      <div
        className="relative flex h-full w-full flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
        onClick={e => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
      >
        <div className="flex items-center gap-3 border-b border-gray-100 px-4 py-3">
          <MapPinIcon className="h-5 w-5 flex-shrink-0 text-gray-400" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-gray-900">{target.label}</p>
            {place && <p className="truncate text-xs text-gray-500">{place}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-gray-100 text-gray-700 hover:bg-gray-200 hover:text-gray-900"
            aria-label={t('app.inbox.closeMap', 'Close map')}
            title={t('app.inbox.closeMap', 'Close map')}
          >
            <XMarkIcon className="h-6 w-6" />
          </button>
        </div>
        <div className="relative min-h-0 flex-1 bg-gray-50">
          {src ? (
            <iframe src={src} title={target.label} className="absolute inset-0 h-full w-full border-0" />
          ) : (
            <div className="flex h-full items-center justify-center">
              <div className="h-8 w-8 animate-spin rounded-full border-b-2 border-accent-500" />
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  )
}
