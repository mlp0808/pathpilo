'use client'

import { Suspense, useEffect } from 'react'
import { useParams, useRouter, useSearchParams } from 'next/navigation'
import RequestsInbox from '@/app/components/requests/RequestsInbox'

/** Offers live in their request threads; the bare route opens "Offers out". */
function OffersRedirect() {
  const search = useSearchParams()
  const router = useRouter()
  const params = useParams<{ company?: string }>()
  const bare = !search.get('id') && !search.get('offer') && !search.get('lead') && search.get('new') !== '1'

  useEffect(() => {
    if (bare) router.replace(`${params?.company ? `/${params.company}` : ''}/pipeline?view=offers`)
  }, [bare, router, params?.company])

  return bare ? null : <RequestsInbox legacyKind="offer" />
}

export default function OffersPage() {
  return (
    <Suspense fallback={null}>
      <OffersRedirect />
    </Suspense>
  )
}
