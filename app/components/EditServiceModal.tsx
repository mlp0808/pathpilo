'use client'

import ItemFormSheet, { type ItemFormService } from './items/ItemFormSheet'

interface EditServiceModalProps {
  isOpen: boolean
  onClose: () => void
  onServiceUpdated: () => void
  service: ItemFormService | null
  metaFields?: string[]
  groupName?: string
}

export default function EditServiceModal({
  isOpen,
  onClose,
  onServiceUpdated,
  service,
  metaFields = ['price', 'duration'],
  groupName,
}: EditServiceModalProps) {
  return (
    <ItemFormSheet
      isOpen={isOpen && !!service}
      onClose={onClose}
      onSaved={onServiceUpdated}
      service={service}
      groupName={groupName}
      metaFields={metaFields}
    />
  )
}
