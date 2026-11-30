'use client'

import { ReactNode, RefObject, useEffect, useRef, useState } from 'react'

const PEEK = 92
const FLICK = 0.45

/**
 * The map's side panel. From lg up it is the static 400px left column; below
 * that the same element becomes a bottom sheet over the map with a drag handle
 * and its own scroll area. Resizing changes the height (not a translate) so the
 * panels inside can always scroll to their last row.
 */
export default function MapPanelSheet({
  children,
  topRef,
  onHeightChange,
  focusMode = false,
  bottomPad,
  aboveHandle,
}: {
  children: ReactNode
  /** Floating top bar; the fully expanded sheet stops just below it. */
  topRef: RefObject<HTMLElement | null>
  onHeightChange?: (px: number) => void
  /** A focused tool (e.g. building a round) owns the bottom edge instead of the map actions. */
  focusMode?: boolean
  /** Space kept free under the sheet content (floating map actions + safe area), phones only. */
  bottomPad?: string
  /** Floats just above the sheet's top edge on phones (e.g. client tab dots). */
  aboveHandle?: ReactNode
}) {
  const sheetRef = useRef<HTMLDivElement>(null)
  const [avail, setAvail] = useState(0)
  const [snap, setSnap] = useState(1)
  const [dragH, setDragH] = useState<number | null>(null)
  const drag = useRef<{ startY: number; startH: number; lastY: number; lastT: number; v: number; moved: boolean } | null>(null)

  useEffect(() => {
    const sheet = sheetRef.current
    if (!sheet) return
    const measure = () => {
      const bottom = sheet.getBoundingClientRect().bottom
      const top = topRef.current?.getBoundingClientRect().bottom
        ?? sheet.parentElement?.getBoundingClientRect().top
        ?? 0
      setAvail(Math.max(PEEK, Math.round(bottom - top - 10)))
    }
    measure()
    const ro = new ResizeObserver(measure)
    if (sheet.parentElement) ro.observe(sheet.parentElement)
    if (topRef.current) ro.observe(topRef.current)
    return () => ro.disconnect()
  }, [topRef, focusMode])

  const snaps = [PEEK, Math.max(PEEK, Math.round(avail * 0.5)), avail]
  const settledH = avail ? snaps[snap] : null
  const height = dragH ?? settledH

  useEffect(() => {
    if (settledH != null) onHeightChange?.(settledH)
  }, [settledH, onHeightChange])

  const nearest = (h: number) => {
    let best = 0
    snaps.forEach((s, i) => { if (Math.abs(h - s) < Math.abs(h - snaps[best])) best = i })
    return best
  }

  const onPointerDown = (e: React.PointerEvent) => {
    if (!avail || height == null) return
    drag.current = { startY: e.clientY, startH: height, lastY: e.clientY, lastT: performance.now(), v: 0, moved: false }
    try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId) } catch { /* ignore */ }
  }

  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d) return
    const dy = e.clientY - d.startY
    if (!d.moved && Math.abs(dy) < 4) return
    d.moved = true
    let h = d.startH - dy
    if (h > avail) h = avail + (h - avail) * 0.3
    if (h < PEEK) h = PEEK - (PEEK - h) * 0.3
    const now = performance.now()
    if (now > d.lastT) d.v = (e.clientY - d.lastY) / (now - d.lastT)
    d.lastY = e.clientY
    d.lastT = now
    setDragH(h)
  }

  const endDrag = () => {
    const d = drag.current
    drag.current = null
    if (!d) return
    if (!d.moved) {
      // Tap on the handle steps the sheet up, and back to half from full.
      setSnap(s => (s >= 2 ? 1 : s + 1))
      return
    }
    const h = dragH ?? settledH ?? 0
    let target = nearest(h)
    if (d.v > FLICK) {
      const below = snaps.map((s, i) => (s < h - 1 ? i : -1)).filter(i => i >= 0)
      target = below.length ? below[below.length - 1] : 0
    } else if (d.v < -FLICK) {
      const above = snaps.findIndex(s => s > h + 1)
      target = above >= 0 ? above : 2
    }
    setSnap(target)
    setDragH(null)
  }

  return (
    <>
    {aboveHandle && height != null && (
      <div
        className="pointer-events-none absolute inset-x-0 z-[33] flex justify-center lg:hidden"
        style={{
          bottom: height + 8,
          transition: dragH == null ? 'bottom 0.32s cubic-bezier(0.22, 1, 0.36, 1)' : 'none',
        }}
      >
        <div className="pointer-events-auto">{aboveHandle}</div>
      </div>
    )}
    <div
      ref={sheetRef}
      className={`absolute inset-x-0 bottom-0 ${focusMode ? 'z-[37] pb-safe' : 'z-[32]'} flex flex-col overflow-hidden rounded-t-[26px] bg-gray-50 shadow-[0_-10px_40px_rgba(15,30,22,0.18)] lg:static lg:z-auto lg:order-1 lg:!h-full lg:w-[400px] lg:flex-shrink-0 lg:rounded-none lg:border-r lg:border-gray-200 lg:pb-0 lg:shadow-none`}
      style={{
        height: height ?? '45%',
        transition: dragH == null ? 'height 0.32s cubic-bezier(0.22, 1, 0.36, 1)' : 'none',
      }}
    >
      <div
        role="button"
        aria-label="Drag to resize"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        className="flex h-7 flex-shrink-0 cursor-grab touch-none select-none items-center justify-center active:cursor-grabbing lg:hidden"
      >
        <span className="h-1.5 w-11 rounded-full bg-gray-300" />
      </div>
      <div
        className="flex min-h-0 flex-1 flex-col overscroll-contain lg:!pb-0"
        style={!focusMode && bottomPad ? { paddingBottom: bottomPad, transition: 'padding-bottom 0.25s ease-out' } : undefined}
      >
        {children}
      </div>
    </div>
    </>
  )
}
