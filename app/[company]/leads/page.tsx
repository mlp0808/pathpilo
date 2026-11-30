'use client'

import { Suspense } from 'react'
import RequestsInbox from '@/app/components/requests/RequestsInbox'

export default function LeadsPage() {
  return (
    <Suspense fallback={null}>
      <RequestsInbox legacyKind="lead" />
    </Suspense>
  )
}
