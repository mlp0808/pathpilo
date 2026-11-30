'use client'

import { useEffect } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { inboxHref } from '@/app/lib/requests'

/** Offers are read, edited and sent from their conversation; old links land there. */
export default function OfferDetailRedirect() {
  const params = useParams<{ company?: string; id?: string }>()
  const router = useRouter()

  useEffect(() => {
    const id = String(params?.id || '')
    router.replace(inboxHref(String(params?.company || ''), /^\d+$/.test(id) ? `offer=${id}` : 'view=offers'))
  }, [params?.company, params?.id, router])

  return null
}
