'use client'

import { useEffect, useState } from 'react'

/** True when the page runs inside an iframe (e.g. the map overlay), so app chrome can step aside. */
export function useIsEmbedded(): boolean {
  const [embedded, setEmbedded] = useState(false)
  useEffect(() => {
    try {
      setEmbedded(window.self !== window.top)
    } catch {
      setEmbedded(true)
    }
  }, [])
  return embedded
}
