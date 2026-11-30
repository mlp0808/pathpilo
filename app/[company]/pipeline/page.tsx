'use client'

import { Suspense } from 'react'
import RequestsInbox from '@/app/components/requests/RequestsInbox'

export default function PipelinePage() {
  return (
    <Suspense fallback={null}>
      <RequestsInbox />
    </Suspense>
  )
}
