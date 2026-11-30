'use client'

import ItemFormSheet from './items/ItemFormSheet'

interface AddServiceModalProps {
  isOpen: boolean
  onClose: () => void
  onServiceAdded: () => void
  /** Target item group (defaults to Services on the server if omitted). */
  groupId?: number | null
  /** Which catalog fields this group uses. */
  metaFields?: string[]
  groupName?: string
}

export default function AddServiceModal({
  isOpen,
  onClose,
  onServiceAdded,
  groupId = null,
  metaFields = ['price', 'duration'],
  groupName,
}: AddServiceModalProps) {
  return (
    <ItemFormSheet
      isOpen={isOpen}
      onClose={onClose}
      onSaved={onServiceAdded}
      groupId={groupId}
      groupName={groupName}
      metaFields={metaFields}
    />
  )
}
