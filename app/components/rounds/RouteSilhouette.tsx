'use client'

/**
 * Birdseye silhouette of a round: the ordered stops projected onto a small
 * stylised map tile. Not a real map — just enough shape that people
 * recognise "their" round at a glance. The backdrop (roads, park, water) is
 * seeded from the round id so a round always looks the same.
 */

import { useId, useMemo } from 'react'

export type LatLng = [number, number]

const VIEW = 100
const PAD = 15
/** Backdrop is drawn past the viewBox so non-square tiles (`meet`) never show an edge. */
const BLEED = 60

function seeded(seed: number) {
  let s = (Math.abs(Math.floor(seed)) % 2147483646) + 1
  return () => {
    s = (s * 16807) % 2147483647
    return (s - 1) / 2147483646
  }
}

/** Equirectangular projection fitted into the tile, aspect ratio preserved. */
function project(path: LatLng[]): [number, number][] {
  if (path.length === 0) return []
  const lat0 = path.reduce((sum, p) => sum + p[0], 0) / path.length
  const k = Math.cos((lat0 * Math.PI) / 180)
  const raw = path.map(([lat, lng]) => [lng * k, -lat] as [number, number])
  const xs = raw.map((p) => p[0])
  const ys = raw.map((p) => p[1])
  const minX = Math.min(...xs)
  const minY = Math.min(...ys)
  const w = Math.max(...xs) - minX
  const h = Math.max(...ys) - minY
  const span = Math.max(w, h)
  if (span < 1e-9) return raw.map(() => [VIEW / 2, VIEW / 2])
  const scale = (VIEW - PAD * 2) / span
  const ox = (VIEW - w * scale) / 2
  const oy = (VIEW - h * scale) / 2
  return raw.map(([x, y]) => [ox + (x - minX) * scale, oy + (y - minY) * scale])
}

/** Catmull-Rom through the points, as cubic béziers. */
function smoothPath(pts: [number, number][]): string {
  if (pts.length === 0) return ''
  if (pts.length < 3) return pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(2)},${p[1].toFixed(2)}`).join(' ')
  let d = `M${pts[0][0].toFixed(2)},${pts[0][1].toFixed(2)}`
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i]
    const p1 = pts[i]
    const p2 = pts[i + 1]
    const p3 = pts[i + 2] || p2
    const c1x = p1[0] + (p2[0] - p0[0]) / 6
    const c1y = p1[1] + (p2[1] - p0[1]) / 6
    const c2x = p2[0] - (p3[0] - p1[0]) / 6
    const c2y = p2[1] - (p3[1] - p1[1]) / 6
    d += ` C${c1x.toFixed(2)},${c1y.toFixed(2)} ${c2x.toFixed(2)},${c2y.toFixed(2)} ${p2[0].toFixed(2)},${p2[1].toFixed(2)}`
  }
  return d
}

function Backdrop({ seed, uid }: { seed: number; uid: string }) {
  const art = useMemo(() => {
    const rnd = seeded(seed * 7919 + 13)
    const roads: string[] = []
    const lanes: string[] = []
    const tilt = (rnd() - 0.5) * 18
    for (let i = 0; i < 5; i++) {
      const y = -38 + i * 34 + rnd() * 14
      const bend = (rnd() - 0.5) * 22
      roads.push(`M${-BLEED},${(y + tilt).toFixed(1)} Q50,${(y + bend).toFixed(1)} ${VIEW + BLEED},${(y - tilt).toFixed(1)}`)
    }
    for (let i = 0; i < 5; i++) {
      const x = -38 + i * 36 + rnd() * 12
      const bend = (rnd() - 0.5) * 20
      roads.push(`M${(x - tilt).toFixed(1)},${-BLEED} Q${(x + bend).toFixed(1)},50 ${(x + tilt).toFixed(1)},${VIEW + BLEED}`)
    }
    for (let i = 0; i < 9; i++) {
      const horizontal = rnd() > 0.5
      const a = -30 + rnd() * 160
      const b = a + (rnd() - 0.5) * 30
      lanes.push(
        horizontal
          ? `M${-BLEED},${a.toFixed(1)} L${VIEW + BLEED},${b.toFixed(1)}`
          : `M${a.toFixed(1)},${-BLEED} L${b.toFixed(1)},${VIEW + BLEED}`,
      )
    }
    const park = { cx: 15 + rnd() * 70, cy: 15 + rnd() * 70, rx: 9 + rnd() * 9, ry: 7 + rnd() * 7, rot: rnd() * 180 }
    const corner = Math.floor(rnd() * 4)
    const water = [
      'M-60,72 C20,62 30,82 40,160 L-60,160 Z',
      'M68,-60 C66,18 86,26 160,30 L160,-60 Z',
      'M160,62 C84,66 74,84 82,160 L160,160 Z',
      'M-60,30 C16,30 26,12 20,-60 L-60,-60 Z',
    ][corner]
    return { roads, lanes, park, water }
  }, [seed])

  return (
    <g>
      <rect x={-BLEED} y={-BLEED} width={VIEW + BLEED * 2} height={VIEW + BLEED * 2} fill={`url(#${uid}-ground)`} />
      <path d={art.water} fill="#d9e8ef" />
      <ellipse
        cx={art.park.cx}
        cy={art.park.cy}
        rx={art.park.rx}
        ry={art.park.ry}
        transform={`rotate(${art.park.rot.toFixed(1)} ${art.park.cx.toFixed(1)} ${art.park.cy.toFixed(1)})`}
        fill="#d8ecdf"
      />
      {art.lanes.map((d, i) => (
        <path key={`l${i}`} d={d} stroke="#ffffff" strokeOpacity={0.55} strokeWidth={0.8} fill="none" />
      ))}
      {art.roads.map((d, i) => (
        <path key={`r${i}`} d={d} stroke="#ffffff" strokeWidth={2.1} fill="none" strokeLinecap="round" />
      ))}
    </g>
  )
}

export default function RouteSilhouette({
  path,
  seed,
  variant = 'solid',
  className = '',
}: {
  path: LatLng[]
  seed: number
  /** `dashed` for drafts that are not on the calendar yet. */
  variant?: 'solid' | 'dashed'
  className?: string
}) {
  const uid = useId().replace(/:/g, '')
  const pts = useMemo(() => project(path), [path])
  const d = useMemo(() => smoothPath(pts), [pts])
  const start = pts[0]
  const end = pts[pts.length - 1]
  const distinctEnd = end && start && Math.hypot(end[0] - start[0], end[1] - start[1]) > 4
  const stopR = pts.length > 40 ? 1.1 : pts.length > 20 ? 1.4 : 1.8

  return (
    <svg viewBox={`0 0 ${VIEW} ${VIEW}`} preserveAspectRatio="xMidYMid meet" overflow="hidden" className={className} aria-hidden>
      <defs>
        <linearGradient id={`${uid}-ground`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#f1f5f2" />
          <stop offset="100%" stopColor="#e6ede8" />
        </linearGradient>
        <filter id={`${uid}-shadow`} x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation="1.6" />
        </filter>
      </defs>

      <Backdrop seed={seed} uid={uid} />

      {pts.length === 0 ? (
        <g>
          <circle cx={50} cy={50} r={14} fill="none" stroke="#193434" strokeOpacity={0.25} strokeWidth={1.2} strokeDasharray="3 2.5" />
          <circle cx={50} cy={50} r={2.4} fill="#193434" fillOpacity={0.3} />
        </g>
      ) : (
        <g>
          {pts.length > 1 && (
            <>
              <path d={d} fill="none" stroke="#193434" strokeOpacity={0.28} strokeWidth={4.5} filter={`url(#${uid}-shadow)`} transform="translate(0 1.4)" />
              <path d={d} fill="none" stroke="#ffffff" strokeWidth={5.2} strokeLinecap="round" strokeLinejoin="round" />
              <path
                d={d}
                fill="none"
                stroke="#193434"
                strokeOpacity={variant === 'dashed' ? 0.7 : 1}
                strokeWidth={2.3}
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeDasharray={variant === 'dashed' ? '3.2 2.6' : undefined}
              />
            </>
          )}
          {pts.slice(1, distinctEnd ? -1 : undefined).map(([x, y], i) => (
            <circle key={i} cx={x} cy={y} r={stopR} fill="#ffffff" stroke="#193434" strokeWidth={0.9} />
          ))}
          {distinctEnd && (
            <circle cx={end[0]} cy={end[1]} r={2.7} fill="#ffffff" stroke="#193434" strokeWidth={1.5} />
          )}
          <circle cx={start[0]} cy={start[1]} r={5.6} fill="#3DD57A" fillOpacity={0.22} />
          <circle cx={start[0]} cy={start[1]} r={3.3} fill="#3DD57A" stroke="#ffffff" strokeWidth={1.3} />
        </g>
      )}
    </svg>
  )
}
