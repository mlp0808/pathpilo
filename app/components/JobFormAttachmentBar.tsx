'use client'

import { RefObject } from 'react'
import {
  UserIcon,
  ClockIcon,
  DocumentTextIcon,
  XMarkIcon,
  PlusIcon,
  LockClosedIcon,
} from '@heroicons/react/24/outline'

type UserRow = { id: number; first_name?: string; last_name?: string }

// Phones: plain icon + text chips on one left-aligned row; a filled value turns
// the icon green and the text dark. sm+: the roomier bordered pills.
const PILL_EMPTY =
  'inline-flex items-center gap-1.5 py-1 text-[13px] font-semibold text-gray-500 hover:text-primary-800 transition-all whitespace-nowrap sm:justify-center sm:px-3 sm:py-1.5 sm:bg-white sm:border sm:border-gray-200 sm:rounded-full sm:text-sm sm:text-gray-600 sm:shadow-sm sm:hover:shadow-md sm:hover:border-accent-300 sm:hover:bg-accent-50/30'
const PILL_FILLED =
  'inline-flex items-center gap-1.5 py-1 min-w-0 max-w-[10rem] transition-all group sm:gap-2 sm:px-3 sm:py-1.5 sm:max-w-xs sm:bg-gradient-to-r sm:from-accent-50 sm:to-accent-50/50 sm:border sm:border-accent-200/60 sm:rounded-full sm:shadow-sm sm:hover:shadow-md'
const PILL_LOCKED =
  'inline-flex items-center gap-1.5 py-1 min-w-0 max-w-[10rem] cursor-default sm:gap-2 sm:px-3 sm:py-1.5 sm:max-w-xs sm:bg-gray-50 sm:border sm:border-gray-200 sm:rounded-full sm:shadow-sm'

function Label({ long, short }: { long: string; short?: string }) {
  if (!short) return <span className="min-w-0 truncate">{long}</span>
  return (
    <>
      <span className="min-w-0 truncate sm:hidden">{short}</span>
      <span className="hidden sm:inline">{long}</span>
    </>
  )
}

export default function JobFormAttachmentBar({
  users,
  selectedUserId,
  onEmployeeClick,
  onClearEmployee,
  userTriggerRef,
  lockEmployee = false,
  anyEmployeeLabel = 'Any',
  jobTimeFrom,
  jobTimeTo,
  onTimeClick,
  onClearTime,
  jobNote,
  onNoteClick,
  onClearNote,
  assignEmployeeLabel,
  addTimeLabel,
  addNoteLabel,
  assignEmployeeShort,
  addTimeShort,
  addNoteShort,
}: {
  users: UserRow[]
  selectedUserId: number | null
  onEmployeeClick: () => void
  onClearEmployee: () => void
  userTriggerRef: RefObject<HTMLDivElement | null>
  /** When true, employee is fixed (route placement) — including "Any". */
  lockEmployee?: boolean
  anyEmployeeLabel?: string
  jobTimeFrom: string
  jobTimeTo: string
  onTimeClick: () => void
  onClearTime: () => void
  jobNote: string
  onNoteClick: () => void
  onClearNote: () => void
  assignEmployeeLabel: string
  addTimeLabel: string
  addNoteLabel: string
  /** Shorter labels used on phones so all three pills fit one row. */
  assignEmployeeShort?: string
  addTimeShort?: string
  addNoteShort?: string
}) {
  const selectedUser = users.find((u) => u.id === selectedUserId)
  const hasTime = !!(jobTimeFrom || jobTimeTo)
  const timeDisplay =
    jobTimeFrom && jobTimeTo
      ? `${jobTimeFrom} - ${jobTimeTo}`
      : jobTimeFrom || jobTimeTo || ''
  const hasNote = !!jobNote.trim()

  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-5 gap-y-1 sm:gap-2" role="toolbar" aria-label="Job attachments">
      {/* Employee */}
      <div ref={userTriggerRef} className="relative dropdown-container min-w-0 sm:flex-shrink-0">
        {lockEmployee ? (
          <div className={PILL_LOCKED} title={anyEmployeeLabel}>
            {selectedUserId && selectedUser ? (
              <>
                <div className="w-6 h-6 rounded-full bg-gradient-to-br from-accent-500 to-accent-600 flex items-center justify-center text-white text-xs font-semibold shadow-sm ring-2 ring-white/50 flex-shrink-0">
                  {selectedUser.first_name?.[0]}{selectedUser.last_name?.[0]}
                </div>
                <span className="text-[13px] sm:text-sm font-semibold text-primary-800 truncate">
                  {selectedUser.first_name} {selectedUser.last_name}
                </span>
              </>
            ) : (
              <>
                <UserIcon className="w-4 h-4 text-gray-400 flex-shrink-0" />
                <span className="text-[13px] sm:text-sm font-semibold text-gray-500 truncate">{anyEmployeeLabel}</span>
              </>
            )}
            <LockClosedIcon className="w-3.5 h-3.5 text-gray-400 flex-shrink-0" />
          </div>
        ) : selectedUserId && selectedUser ? (
          <div className={PILL_FILLED}>
            <button type="button" onClick={onEmployeeClick} className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1">
              <div className="w-5 h-5 sm:w-6 sm:h-6 rounded-full bg-gradient-to-br from-accent-500 to-accent-600 flex items-center justify-center text-white text-[9px] sm:text-xs font-semibold shadow-sm ring-2 ring-white/50 flex-shrink-0">
                {selectedUser.first_name?.[0]}{selectedUser.last_name?.[0]}
              </div>
              <span className="text-[13px] sm:text-sm font-semibold text-primary-800 truncate">
                <span className="sm:hidden">{selectedUser.first_name}</span>
                <span className="hidden sm:inline">{selectedUser.first_name} {selectedUser.last_name}</span>
              </span>
            </button>
            {users.length > 1 && (
              <button
                type="button"
                onClick={onClearEmployee}
                className="ml-0.5 p-0.5 rounded-full hover:bg-white/80 transition-colors flex-shrink-0"
                aria-label="Clear employee"
              >
                <XMarkIcon className="w-3.5 h-3.5 text-gray-500 hover:text-gray-700" />
              </button>
            )}
          </div>
        ) : (
          <button type="button" onClick={onEmployeeClick} className={PILL_EMPTY}>
            <UserIcon className="w-4 h-4 text-gray-400 flex-shrink-0" />
            <Label long={assignEmployeeLabel} short={assignEmployeeShort} />
            <PlusIcon className="hidden sm:block w-3 h-3 text-gray-400" />
          </button>
        )}
      </div>

      {/* Time */}
      <div className="relative min-w-0 sm:flex-shrink-0">
        {hasTime ? (
          <div className={PILL_FILLED}>
            <button type="button" onClick={onTimeClick} className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1">
              <ClockIcon className="w-4 h-4 text-accent-600 flex-shrink-0" />
              <span className="text-[13px] sm:text-sm font-semibold text-primary-800 truncate">{timeDisplay}</span>
            </button>
            <button
              type="button"
              onClick={onClearTime}
              className="ml-0.5 p-0.5 rounded-full hover:bg-white/80 transition-colors flex-shrink-0"
              aria-label="Clear time"
            >
              <XMarkIcon className="w-3.5 h-3.5 text-gray-500 hover:text-gray-700" />
            </button>
          </div>
        ) : (
          <button type="button" onClick={onTimeClick} className={PILL_EMPTY}>
            <ClockIcon className="w-4 h-4 text-gray-400 flex-shrink-0" />
            <Label long={addTimeLabel} short={addTimeShort} />
            <PlusIcon className="hidden sm:block w-3 h-3 text-gray-400" />
          </button>
        )}
      </div>

      {/* Note */}
      <div className="relative min-w-0 sm:flex-shrink-0">
        {hasNote ? (
          <div className={PILL_FILLED}>
            <button type="button" onClick={onNoteClick} className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1">
              <DocumentTextIcon className="w-4 h-4 text-accent-600 flex-shrink-0" />
              <span className="text-[13px] sm:text-sm font-semibold text-primary-800 truncate">
                {jobNote.length > 20 ? `${jobNote.substring(0, 20)}...` : jobNote}
              </span>
            </button>
            <button
              type="button"
              onClick={onClearNote}
              className="ml-0.5 p-0.5 rounded-full hover:bg-white/80 transition-colors flex-shrink-0"
              aria-label="Clear note"
            >
              <XMarkIcon className="w-3.5 h-3.5 text-gray-500 hover:text-gray-700" />
            </button>
          </div>
        ) : (
          <button type="button" onClick={onNoteClick} className={PILL_EMPTY}>
            <DocumentTextIcon className="w-4 h-4 text-gray-400 flex-shrink-0" />
            <Label long={addNoteLabel} short={addNoteShort} />
            <PlusIcon className="hidden sm:block w-3 h-3 text-gray-400" />
          </button>
        )}
      </div>
    </div>
  )
}
