'use client'

import { useCallback, useEffect, useMemo, useRef, useState, useLayoutEffect, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { ClockIcon, ChevronDownIcon } from '@heroicons/react/24/outline'
import { useAppI18n } from '../I18nProvider'

export const ITEM_H = 40
const VISIBLE = 5
const HOURS = Array.from({ length: 13 }, (_, i) => i)
const MINUTE_STEP = 5
const PRESETS = [15, 30, 45, 60, 90, 120, 180, 240]

export function durationLabel(total: number, t: (k: any, f: string) => string) {
  const v = Math.max(0, Math.round(total))
  const h = Math.floor(v / 60)
  const m = v % 60
  const hs = t('app.duration.hShort', '{n} h').replace('{n}', String(h))
  const ms = t('app.duration.minShort', '{n} min').replace('{n}', String(m))
  if (h && m) return `${hs} ${ms}`
  if (h) return hs
  return ms
}

export function minuteSteps(current: number) {
  const list = Array.from({ length: 60 / MINUTE_STEP }, (_, i) => i * MINUTE_STEP)
  if (!list.includes(current)) list.push(current)
  return list.sort((a, b) => a - b)
}

/** Scroll-snapping wheel. Tapping the centred value (or typing a digit) switches it to a number input. */
export function Wheel({
  values,
  value,
  onChange,
  format,
  label,
  max,
}: {
  values: number[]
  value: number
  onChange: (v: number) => void
  format: (v: number) => string
  label: string
  max: number
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const startEdit = () => {
    setDraft(String(value))
    setEditing(true)
  }
  const commit = () => {
    const n = parseInt(draft, 10)
    if (Number.isFinite(n)) onChange(Math.min(max, Math.max(0, n)))
    setEditing(false)
  }
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null)
  const fromScroll = useRef(false)
  const index = Math.max(0, values.indexOf(value))

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    if (fromScroll.current) {
      fromScroll.current = false
      return
    }
    el.scrollTop = index * ITEM_H
  }, [index])

  const onScroll = () => {
    if (settle.current) clearTimeout(settle.current)
    settle.current = setTimeout(() => {
      const el = ref.current
      if (!el) return
      const i = Math.min(values.length - 1, Math.max(0, Math.round(el.scrollTop / ITEM_H)))
      if (values[i] !== value) {
        fromScroll.current = true
        onChange(values[i])
      }
    }, 90)
  }

  const step = (dir: 1 | -1) => {
    const i = Math.min(values.length - 1, Math.max(0, index + dir))
    onChange(values[i])
  }

  return (
    <div className="relative flex-1">
      <div
        ref={ref}
        onScroll={onScroll}
        tabIndex={0}
        role="spinbutton"
        aria-label={label}
        aria-valuenow={value}
        aria-valuetext={format(value)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault()
            step(1)
          } else if (e.key === 'ArrowUp') {
            e.preventDefault()
            step(-1)
          } else if (e.key === 'Enter' || /^\d$/.test(e.key)) {
            e.preventDefault()
            setDraft(/^\d$/.test(e.key) ? e.key : String(value))
            setEditing(true)
          }
        }}
        className="no-scrollbar relative snap-y snap-mandatory overflow-y-scroll overscroll-contain focus:outline-none"
        style={{
          height: ITEM_H * VISIBLE,
          paddingTop: ITEM_H * 2,
          paddingBottom: ITEM_H * 2,
          maskImage: 'linear-gradient(to bottom, transparent, black 30%, black 70%, transparent)',
          WebkitMaskImage: 'linear-gradient(to bottom, transparent, black 30%, black 70%, transparent)',
        }}
      >
        {values.map((v) => (
          <button
            key={v}
            type="button"
            tabIndex={-1}
            onClick={() => (v === value ? startEdit() : onChange(v))}
            title={v === value ? label : undefined}
            className={`flex w-full snap-center items-center justify-center text-lg tabular-nums transition-colors ${
              v === value ? 'font-semibold text-gray-900' : 'text-gray-400'
            }`}
            style={{ height: ITEM_H }}
          >
            {format(v)}
          </button>
        ))}
      </div>
      {editing && (
        <input
          autoFocus
          data-duration-edit
          inputMode="numeric"
          pattern="[0-9]*"
          aria-label={label}
          value={draft}
          onChange={(e) => setDraft(e.target.value.replace(/\D/g, '').slice(0, 3))}
          onFocus={(e) => e.currentTarget.select()}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              commit()
            } else if (e.key === 'Escape') {
              e.preventDefault()
              setEditing(false)
            }
          }}
          className="absolute inset-x-1 z-[2] rounded-md border-2 border-gray-900 bg-white text-center text-lg font-semibold tabular-nums text-gray-900 outline-none"
          style={{ top: ITEM_H * 2, height: ITEM_H }}
        />
      )}
    </div>
  )
}

/** Grey well with the highlighted centre band that wheels sit in. */
export function WheelWell({ children }: { children: ReactNode }) {
  return (
    <div className="relative flex items-stretch rounded-lg bg-gray-50 px-2">
      <span
        aria-hidden
        className="pointer-events-none absolute inset-x-2 rounded-md bg-white shadow-sm ring-1 ring-gray-200"
        style={{ top: ITEM_H * 2, height: ITEM_H }}
      />
      {children}
    </div>
  )
}

export function WheelUnit({ children, className = 'w-12' }: { children: ReactNode; className?: string }) {
  return <span className={`pointer-events-none relative z-[1] flex items-center text-sm font-medium text-gray-500 ${className}`}>{children}</span>
}

export function PresetChips<T extends string | number>({
  options,
  value,
  onPick,
  format,
  wrap,
}: {
  options: T[]
  value: T
  onPick: (v: T) => void
  format: (v: T) => string
  wrap: boolean
}) {
  return (
    <div className={`flex gap-1.5 pb-3 ${wrap ? 'flex-wrap' : 'no-scrollbar -mx-1 overflow-x-auto px-1'}`}>
      {options.map((p) => (
        <button
          key={String(p)}
          type="button"
          onClick={() => onPick(p)}
          className={`flex-shrink-0 rounded-md border px-2.5 py-1.5 text-xs font-medium tabular-nums transition-colors ${
            value === p ? 'border-gray-900 bg-gray-900 text-white' : 'border-gray-200 text-gray-700 hover:border-gray-300'
          }`}
        >
          {format(p)}
        </button>
      ))}
    </div>
  )
}

export function PickerFooter({ onClear, onDone }: { onClear: () => void; onDone: () => void }) {
  const { t } = useAppI18n()
  return (
    <div className="mt-3 flex items-center justify-between gap-3">
      <button
        type="button"
        onClick={onClear}
        className="rounded-md px-2 py-1.5 text-sm font-medium text-gray-500 hover:bg-gray-100 hover:text-gray-800"
      >
        {t('app.common.clear', 'Clear')}
      </button>
      <button
        type="button"
        onClick={onDone}
        className="rounded-lg bg-[#193434] px-4 py-2 text-sm font-semibold text-white hover:bg-[#244444]"
      >
        {t('app.common.done', 'Done')}
      </button>
    </div>
  )
}

function useIsPhone() {
  const [isPhone, setIsPhone] = useState(false)
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 639px)')
    const sync = () => setIsPhone(mq.matches)
    sync()
    mq.addEventListener('change', sync)
    return () => mq.removeEventListener('change', sync)
  }, [])
  return isPhone
}

const stop = (e: { stopPropagation: () => void }) => e.stopPropagation()

/**
 * Bottom sheet on phones, anchored popover from sm up. Pointer events are stopped at the
 * portal root so host modals with outside-click handlers stay open.
 */
export function PickerShell({
  open,
  onClose,
  anchorRef,
  title,
  summary,
  height = 370,
  children,
}: {
  open: boolean
  onClose: () => void
  anchorRef: RefObject<HTMLElement | null>
  title: string
  summary?: ReactNode
  height?: number
  children: (opts: { wide: boolean }) => ReactNode
}) {
  const isPhone = useIsPhone()
  const [pos, setPos] = useState<{ top: number; left: number; width: number } | null>(null)

  const place = useCallback(() => {
    const el = anchorRef.current
    if (!el) return
    const r = el.getBoundingClientRect()
    const width = Math.max(300, Math.min(r.width, 360))
    const above = r.bottom + height + 12 > window.innerHeight && r.top > height + 12
    const left = Math.min(Math.max(8, r.left), window.innerWidth - width - 8)
    setPos({ top: above ? r.top - height - 6 : r.bottom + 6, left, width })
  }, [anchorRef, height])

  useEffect(() => {
    if (!open || isPhone) return
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [open, isPhone, place])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if ((e.target as HTMLElement | null)?.dataset?.durationEdit !== undefined) return
        e.stopPropagation()
        onClose()
      }
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [open, onClose])

  if (!open || typeof document === 'undefined') return null

  return createPortal(
    isPhone ? (
      <div
        className="fixed inset-0 z-[200] flex items-end bg-black/40 animate-backdrop-in"
        onClick={(e) => {
          e.stopPropagation()
          onClose()
        }}
        onMouseDown={stop}
        onPointerDown={stop}
      >
        <div
          role="dialog"
          aria-label={title}
          className="w-full rounded-t-xl bg-white px-4 pb-[calc(0.5rem+var(--app-safe-bottom))] pt-3 shadow-xl animate-sheet-in-bottom"
          onClick={stop}
        >
          <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-gray-200" />
          <div className="mb-3 flex items-baseline justify-between">
            <span className="text-base font-semibold text-gray-900">{title}</span>
            {summary != null && <span className="text-sm font-medium tabular-nums text-gray-500">{summary}</span>}
          </div>
          <div className="pb-4">{children({ wide: false })}</div>
        </div>
      </div>
    ) : (
      <>
        <div
          className="fixed inset-0 z-[200]"
          onClick={(e) => {
            e.stopPropagation()
            onClose()
          }}
          onMouseDown={stop}
          onPointerDown={stop}
        />
        {pos && (
          <div
            role="dialog"
            aria-label={title}
            onClick={stop}
            onMouseDown={stop}
            onPointerDown={stop}
            className="fixed z-[201] rounded-xl border border-gray-200 bg-white p-3 shadow-xl animate-pop"
            style={{ top: pos.top, left: pos.left, width: pos.width }}
          >
            {children({ wide: true })}
          </div>
        )}
      </>
    ),
    document.body,
  )
}

function Picker({
  value,
  onChange,
  onDone,
  wrapPresets = false,
}: {
  value: number
  onChange: (v: number) => void
  onDone: () => void
  wrapPresets?: boolean
}) {
  const { t } = useAppI18n()
  const hours = Math.floor(value / 60)
  const minutes = value % 60
  const hourValues = useMemo(() => (hours > HOURS[HOURS.length - 1] ? [...HOURS, hours] : HOURS), [hours])
  const minuteValues = useMemo(() => minuteSteps(minutes), [minutes])

  return (
    <div>
      <PresetChips options={PRESETS} value={value} onPick={onChange} format={(p) => durationLabel(p, t)} wrap={wrapPresets} />
      <WheelWell>
        <Wheel
          values={hourValues}
          value={hours}
          onChange={(h) => onChange(h * 60 + minutes)}
          format={(v) => String(v)}
          label={t('app.duration.hours', 'Hours')}
          max={23}
        />
        <WheelUnit>{t('app.duration.hUnit', 'hours')}</WheelUnit>
        <Wheel
          values={minuteValues}
          value={minutes}
          onChange={(m) => onChange(hours * 60 + m)}
          format={(v) => String(v).padStart(2, '0')}
          label={t('app.duration.minutes', 'Minutes')}
          max={59}
        />
        <WheelUnit className="w-10">{t('app.duration.minUnit', 'min')}</WheelUnit>
      </WheelWell>
      <PickerFooter onClear={() => onChange(0)} onDone={onDone} />
    </div>
  )
}

/** One field for a duration in minutes: wheel picker in a bottom sheet on phones, popover on larger screens. */
export default function DurationField({
  value,
  onChange,
  label,
  placeholder,
  id,
  variant = 'field',
  disabled = false,
  className = '',
}: {
  value: number
  onChange: (minutes: number) => void
  label?: string
  placeholder?: string
  id?: string
  /** `chip` is a compact inline trigger for rows (job tasks, subscription lines). */
  variant?: 'field' | 'chip'
  disabled?: boolean
  className?: string
}) {
  const { t } = useAppI18n()
  const buttonRef = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  const hasValue = value > 0
  const title = label || t('app.duration.title', 'Time on site')

  return (
    <>
      <button
        ref={buttonRef}
        id={id}
        type="button"
        onClick={(e) => {
          e.stopPropagation()
          if (!disabled) setOpen((v) => !v)
        }}
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={variant === 'chip' ? title : undefined}
        className={
          variant === 'chip'
            ? `inline-flex h-7 items-center gap-1 rounded-md border bg-white px-2 text-xs font-medium tabular-nums transition-colors disabled:opacity-50 ${
                open ? 'border-gray-400 ring-2 ring-gray-900/5' : 'border-gray-200 hover:border-gray-300'
              } ${hasValue ? 'text-gray-800' : 'text-gray-400'} ${className}`
            : `flex h-11 w-full items-center gap-2.5 rounded-lg border bg-white px-3.5 text-left text-base transition-colors disabled:opacity-50 sm:text-sm ${
                open ? 'border-gray-400 ring-2 ring-gray-900/5' : 'border-gray-200 hover:border-gray-300'
              } ${className}`
        }
      >
        {variant === 'chip' ? (
          <>
            <ClockIcon className="h-3.5 w-3.5 flex-shrink-0 text-gray-400" />
            {hasValue ? durationLabel(value, t) : placeholder || '—'}
          </>
        ) : (
          <>
            <ClockIcon className="h-[18px] w-[18px] flex-shrink-0 text-gray-400" />
            <span className={`min-w-0 flex-1 truncate tabular-nums ${hasValue ? 'font-medium text-gray-900' : 'text-gray-400'}`}>
              {hasValue ? durationLabel(value, t) : placeholder || t('app.duration.placeholder', 'Set time on site')}
            </span>
            <ChevronDownIcon className={`h-4 w-4 flex-shrink-0 text-gray-400 transition-transform ${open ? 'rotate-180' : ''}`} />
          </>
        )}
      </button>

      <PickerShell open={open} onClose={close} anchorRef={buttonRef} title={title} summary={durationLabel(value, t)}>
        {({ wide }) => <Picker value={value} onChange={onChange} onDone={close} wrapPresets={wide} />}
      </PickerShell>
    </>
  )
}
