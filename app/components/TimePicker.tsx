'use client'

import { useCallback, useMemo, useRef, useState } from 'react'
import { ClockIcon, ChevronDownIcon } from '@heroicons/react/24/outline'
import { useAppI18n } from './I18nProvider'
import { PickerFooter, PickerShell, PresetChips, Wheel, WheelUnit, WheelWell, minuteSteps } from './items/DurationField'

interface TimePickerProps {
  value: string
  onChange: (value: string) => void
  disabled?: boolean
  placeholder?: string
  className?: string
  label?: string
  minTime?: string
}

const HOURS = Array.from({ length: 24 }, (_, i) => i)
const PRESETS = ['07:00', '08:00', '09:00', '10:00', '12:00', '14:00', '16:00']

function toMinutes(v: string | undefined): number | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(v || '')
  if (!m) return null
  const total = parseInt(m[1], 10) * 60 + parseInt(m[2], 10)
  return total >= 0 && total < 24 * 60 ? total : null
}

function toClock(total: number) {
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

/**
 * Clock-time field using the same wheel picker as durations. The value is only
 * committed on Done / dismiss, so callers that save on change fire once.
 */
export default function TimePicker({
  value,
  onChange,
  disabled = false,
  placeholder,
  className = '',
  label,
  minTime,
}: TimePickerProps) {
  const { t } = useAppI18n()
  const buttonRef = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState(480)
  const [touched, setTouched] = useState(false)
  const min = toMinutes(minTime)
  const current = toMinutes(value)

  const openPicker = () => {
    if (disabled) return
    setDraft(current ?? (min != null ? Math.min(min + 60, 23 * 60 + 55) : 480))
    setTouched(false)
    setOpen(true)
  }

  const commit = useCallback(
    (total: number) => {
      const safe = min != null && total <= min ? Math.min(min + 30, 23 * 60 + 55) : total
      const next = toClock(safe)
      if (next !== value) onChange(next)
      setOpen(false)
    },
    [min, onChange, value],
  )

  const dismiss = useCallback(() => {
    if (touched) commit(draft)
    else setOpen(false)
  }, [touched, commit, draft])

  const update = (total: number) => {
    setDraft(total)
    setTouched(true)
  }

  const hours = Math.floor(draft / 60)
  const minutes = draft % 60
  const minuteValues = useMemo(() => minuteSteps(minutes), [minutes])
  const title = label || t('app.timePicker.title', 'Time')

  return (
    <div className={className}>
      {label && <span className="mb-1.5 block text-xs font-medium text-gray-600">{label}</span>}
      <button
        ref={buttonRef}
        type="button"
        onClick={(e) => {
          e.stopPropagation()
          if (open) dismiss()
          else openPicker()
        }}
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        className={`flex h-11 w-full items-center gap-2.5 rounded-lg border bg-white px-3.5 text-left text-base transition-colors disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm ${
          open ? 'border-gray-400 ring-2 ring-gray-900/5' : 'border-gray-200 hover:border-gray-300'
        }`}
      >
        <ClockIcon className="h-[18px] w-[18px] flex-shrink-0 text-gray-400" />
        <span className={`min-w-0 flex-1 truncate tabular-nums ${current != null ? 'font-medium text-gray-900' : 'text-gray-400'}`}>
          {current != null ? toClock(current) : placeholder || t('app.timePicker.placeholder', 'Pick a time')}
        </span>
        <ChevronDownIcon className={`h-4 w-4 flex-shrink-0 text-gray-400 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      <PickerShell open={open} onClose={dismiss} anchorRef={buttonRef} title={title} summary={toClock(draft)}>
        {({ wide }) => (
          <div>
            <PresetChips
              options={PRESETS}
              value={toClock(draft)}
              onPick={(p) => commit(toMinutes(p) ?? draft)}
              format={(p) => p}
              wrap={wide}
            />
            <WheelWell>
              <Wheel
                values={HOURS}
                value={hours}
                onChange={(h) => update(h * 60 + minutes)}
                format={(v) => String(v).padStart(2, '0')}
                label={t('app.duration.hours', 'Hours')}
                max={23}
              />
              <WheelUnit className="w-6 justify-center text-lg text-gray-900">:</WheelUnit>
              <Wheel
                values={minuteValues}
                value={minutes}
                onChange={(m) => update(hours * 60 + m)}
                format={(v) => String(v).padStart(2, '0')}
                label={t('app.duration.minutes', 'Minutes')}
                max={59}
              />
            </WheelWell>
            {min != null && draft <= min && (
              <p className="mt-2 text-xs text-amber-700">
                {t('app.timePicker.afterStart', 'Must be after {time}').replace('{time}', toClock(min))}
              </p>
            )}
            <PickerFooter
              onClear={() => {
                if (value) onChange('')
                setOpen(false)
              }}
              onDone={() => commit(draft)}
            />
          </div>
        )}
      </PickerShell>
    </div>
  )
}
