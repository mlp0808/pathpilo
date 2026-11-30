'use client'

import { useState, useEffect, useRef, useLayoutEffect, useMemo } from 'react'
import { createPortal } from 'react-dom'
import { XMarkIcon, PlusIcon, UserIcon, DocumentTextIcon, CalendarDaysIcon, ArrowLeftIcon, ArrowPathIcon, CubeIcon } from '@heroicons/react/24/outline'
import { apiUrl } from '../utils/api'
import { formatMoney, getCountryRule } from '../config/countryRules'
import { useCompanyCountryCode } from '../hooks/useCompanyCountryCode'
import ConfirmModal from './ConfirmModal'
import AddClientInlineForm, {
  guestClientFromLocation,
  generateGuestClientName,
  initialNewClientData,
  type NewClientData,
} from './AddClientInlineForm'
import TimePicker from './TimePicker'
import { useAppI18n } from './I18nProvider'
import {
  ClientStandardNotesPicker,
  type ClientStandardNoteRow,
} from './ClientStandardNotesPicker'
import InlineServiceCreateSheet, { type InlineServiceCreateResult } from './InlineServiceCreateSheet'
import DashedPickerTrigger, { DashedPickerHistoryButton } from './DashedPickerTrigger'
import JobFormAttachmentBar from './JobFormAttachmentBar'
import DurationField from './items/DurationField'
import ClientLocationPicker from './ClientLocationPicker'
import { SchedulePanel } from './SubscriptionPanels'
import {
  todayYmdLocal,
  firstOccurrenceOnOrAfterAnchor,
} from '../utils/subscriptionHelpers'

const MOBILE_CREATE_JOB_MQ = '(max-width: 1023px)'
const CREATE_JOB_DROPDOWN_MAX_HEIGHT = 240
const CREATE_JOB_DROPDOWN_GAP = 8

function isMobileCreateJobViewport() {
  return typeof window !== 'undefined' && window.matchMedia(MOBILE_CREATE_JOB_MQ).matches
}

function getVisualViewportTop() {
  return window.visualViewport?.offsetTop ?? 0
}

function getVisualViewportBottom() {
  const vv = window.visualViewport
  if (!vv) return window.innerHeight
  return vv.offsetTop + vv.height
}

function scrollCreateJobSheetForKeyboard(
  scrollEl: HTMLDivElement | null,
  triggerEl: HTMLElement,
  dropdownMaxHeight = CREATE_JOB_DROPDOWN_MAX_HEIGHT,
) {
  if (!scrollEl || !isMobileCreateJobViewport()) return

  const adjust = () => {
    const visibleBottom = getVisualViewportBottom()
    const rect = triggerEl.getBoundingClientRect()
    const neededBottom = rect.bottom + CREATE_JOB_DROPDOWN_GAP + dropdownMaxHeight
    if (neededBottom > visibleBottom) {
      scrollEl.scrollTop += neededBottom - visibleBottom
    }
  }

  adjust()
  requestAnimationFrame(adjust)
  window.setTimeout(adjust, 100)
  window.setTimeout(adjust, 350)
}

function getFixedDropdownPlacement(rect: DOMRect, maxHeight = CREATE_JOB_DROPDOWN_MAX_HEIGHT) {
  const gap = CREATE_JOB_DROPDOWN_GAP
  const visibleTop = getVisualViewportTop()
  const visibleBottom = getVisualViewportBottom()
  const spaceBelow = visibleBottom - rect.bottom - gap
  const spaceAbove = rect.top - visibleTop - gap

  if (spaceBelow >= 120 || spaceBelow >= spaceAbove) {
    return {
      top: rect.bottom + gap,
      left: rect.left,
      width: rect.width,
      maxHeight: Math.max(120, Math.min(maxHeight, spaceBelow)),
    }
  }

  const height = Math.max(120, Math.min(maxHeight, spaceAbove))
  return {
    top: Math.max(visibleTop + gap, rect.top - gap - height),
    left: rect.left,
    width: rect.width,
    maxHeight: height,
  }
}

function formatJobDateLines(dateStr: string, locale: 'en' | 'da') {
  const raw = dateStr.split('T')[0]
  const [y, m, d] = raw.split('-').map(Number)
  if (!y || !m || !d) return { primary: raw, secondary: '' }
  const date = new Date(y, m - 1, d)
  const loc = locale === 'da' ? 'da-DK' : 'en-US'
  const today = new Date()
  const isToday =
    date.getFullYear() === today.getFullYear() &&
    date.getMonth() === today.getMonth() &&
    date.getDate() === today.getDate()
  return {
    primary: date.toLocaleDateString(loc, { weekday: 'long', day: 'numeric', month: 'long' }),
    secondary: isToday
      ? (locale === 'da' ? 'I dag' : 'Today')
      : date.toLocaleDateString(loc, { year: 'numeric' }),
  }
}

function bindDropdownRectTracking(el: HTMLElement, onRect: (rect: DOMRect) => void) {
  const update = () => onRect(el.getBoundingClientRect())
  update()
  window.addEventListener('resize', update)
  const vv = window.visualViewport
  vv?.addEventListener('resize', update)
  vv?.addEventListener('scroll', update)
  return () => {
    window.removeEventListener('resize', update)
    vv?.removeEventListener('resize', update)
    vv?.removeEventListener('scroll', update)
  }
}

// Calendar View Component
interface CalendarViewProps {
  selectedDate: string
  onDateSelect: (date: string) => void
  selectedUserId: number | null
  selectedServices: SelectedService[]
  selectedClient: Client | null
  jobType: 'new' | 'redo'
  selectedPastJob: PastJob | null
  locale: 'en' | 'da'
  t: (key: string, fallback?: string) => string
}

function CalendarView({ selectedDate, onDateSelect, selectedUserId, selectedServices, selectedClient, jobType, selectedPastJob, locale, t }: CalendarViewProps) {
  const [currentMonth, setCurrentMonth] = useState(new Date())
  const [userWorkHours, setUserWorkHours] = useState<any>(null)
  const [existingJobs, setExistingJobs] = useState<any[]>([])
  
  const today = new Date()
  const year = currentMonth.getFullYear()
  const month = currentMonth.getMonth()
  
  useEffect(() => {
    if (selectedUserId) {
      fetchUserWorkHours()
      fetchExistingJobs()
    } else {
      setUserWorkHours(null)
      setExistingJobs([])
    }
  }, [selectedUserId, currentMonth])
  
  const fetchUserWorkHours = async () => {
    if (!selectedUserId) return
    try {
      const token = localStorage.getItem('token')
      const response = await fetch(apiUrl(`/work-hours/${selectedUserId}`), {
        headers: { 'Authorization': `Bearer ${token}` }
      })
      const data = await response.json()
      if (response.ok) {
        setUserWorkHours(data.workHours)
      }
    } catch (error) {
      console.error('Error fetching user work hours:', error)
    }
  }
  
  const fetchExistingJobs = async () => {
    if (!selectedUserId) return
    try {
      const token = localStorage.getItem('token')
      const startDate = new Date(year, month, 1).toISOString().split('T')[0]
      const endDate = new Date(year, month + 1, 0).toISOString().split('T')[0]
      
      const response = await fetch(apiUrl(`/jobs?start_date=${startDate}&end_date=${endDate}`), {
        headers: { 'Authorization': `Bearer ${token}` }
      })
      const data = await response.json()
      if (response.ok) {
        const userJobs = data.jobs.filter((job: any) => job.assigned_user_id === selectedUserId)
        setExistingJobs(userJobs)
      }
    } catch (error) {
      console.error('Error fetching existing jobs:', error)
    }
  }
  
  const getTotalJobDuration = () => {
    if (jobType === 'redo' && selectedPastJob) {
      return selectedPastJob.total_duration || 0
    }
      return selectedServices.reduce((total, service) => {
        return total + (service.customDuration || service.duration_minutes)
      }, 0)
  }
  
  const getDayOfWeek = (date: Date) => date.getDay()
  
  const getWorkHoursForDay = (dayOfWeek: number) => {
    if (!userWorkHours) return 0
    const dayMap = {
      0: 'sunday_hours', 1: 'monday_hours', 2: 'tuesday_hours', 3: 'wednesday_hours',
      4: 'thursday_hours', 5: 'friday_hours', 6: 'saturday_hours'
    }
    return userWorkHours[dayMap[dayOfWeek as keyof typeof dayMap] || 'monday_hours'] || 0
  }
  
  const getJobsForDate = (date: Date) => {
    const dateStr = date.toISOString().split('T')[0]
    return existingJobs.filter(job => {
      const jobDate = new Date(job.scheduled_date).toISOString().split('T')[0]
      return jobDate === dateStr
    })
  }
  
  const getExistingJobsDuration = (date: Date) => {
    return getJobsForDate(date).reduce((total, job) => total + (job.total_duration || 0), 0)
  }
  
  const isDateAvailable = (day: number) => {
    if (!selectedUserId) return false
    if (jobType === 'new' && selectedServices.length === 0) return false
    if (jobType === 'redo' && !selectedPastJob) return false
    
    const date = new Date(year, month, day)
    const workHours = getWorkHoursForDay(getDayOfWeek(date))
    const workMinutes = workHours * 60
    const existingJobsMinutes = getExistingJobsDuration(date)
    const newJobMinutes = getTotalJobDuration()
    
    return (workMinutes - existingJobsMinutes) >= newJobMinutes
  }
  
  const firstDay = new Date(year, month, 1)
  const lastDay = new Date(year, month + 1, 0)
  const daysInMonth = lastDay.getDate()
  const startingDayOfWeek = firstDay.getDay()
  
  const days = []
  for (let i = 0; i < startingDayOfWeek; i++) days.push(null)
  for (let day = 1; day <= daysInMonth; day++) days.push(day)
  
  const dateLocale = locale === 'da' ? 'da-DK' : 'en-US'
  
  const handleDateClick = (day: number) => {
    const dateString = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    onDateSelect(dateString)
  }
  
  const isSelected = (day: number) => {
    if (!selectedDate) return false
    const dateString = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    return dateString === selectedDate
  }
  
  const isToday = (day: number) => {
    const date = new Date(year, month, day)
    return date.toDateString() === today.toDateString()
  }
  
  const isPast = (day: number) => {
    const date = new Date(year, month, day)
    return date < today
  }
  
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <button onClick={() => setCurrentMonth(new Date(year, month - 1, 1))} className="p-2 hover:bg-gray-100 rounded-lg transition-colors">
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
          </svg>
        </button>
        <h3 className="text-lg font-medium text-gray-900">{new Date(year, month, 1).toLocaleDateString(dateLocale, { month: 'long', year: 'numeric' })}</h3>
        <button onClick={() => setCurrentMonth(new Date(year, month + 1, 1))} className="p-2 hover:bg-gray-100 rounded-lg transition-colors">
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
          </svg>
        </button>
      </div>
      
      <div className="grid grid-cols-7 gap-1">
        {[0, 1, 2, 3, 4, 5, 6].map((day) => (
          <div key={day} className="text-center text-xs font-medium text-gray-500 py-2">{new Date(2024, 0, day + 7).toLocaleDateString(dateLocale, { weekday: 'short' })}</div>
        ))}
      </div>
      
      <div className="grid grid-cols-7 gap-1">
        {days.map((day, index) => (
          <div key={index} className="aspect-square">
            {day ? (
              <button
                onClick={() => handleDateClick(day)}
                className={`w-full h-full text-xs rounded transition-colors ${
                  isSelected(day) ? 'bg-blue-600 text-white font-semibold'
                  : isToday(day) ? 'bg-blue-100 text-blue-600 font-semibold'
                  : isPast(day) ? 'text-gray-300 cursor-not-allowed'
                  : isDateAvailable(day) ? 'bg-green-100 text-green-700 hover:bg-green-200 font-medium'
                    : 'text-gray-700 hover:bg-gray-100'
                }`}
                disabled={isPast(day)}
                title={isDateAvailable(day) 
                    ? `Available: ${getWorkHoursForDay(getDayOfWeek(new Date(year, month, day)))}h - ${getExistingJobsDuration(new Date(year, month, day)) / 60}h used = ${(getWorkHoursForDay(getDayOfWeek(new Date(year, month, day))) * 60 - getExistingJobsDuration(new Date(year, month, day))) / 60}h remaining`
                    : selectedUserId && ((jobType === 'new' && selectedServices.length > 0) || (jobType === 'redo' && selectedPastJob))
                    ? `Not enough time: Need ${getTotalJobDuration() / 60}h, have ${(getWorkHoursForDay(getDayOfWeek(new Date(year, month, day))) * 60 - getExistingJobsDuration(new Date(year, month, day))) / 60}h available`
                    : ''
                }
              >
                {day}
              </button>
            ) : null}
          </div>
        ))}
      </div>
      
      {selectedDate && (
        <div className="mt-4 border-t border-gray-200 pt-4">
          <div className="flex items-center space-x-2 mb-3">
            <div className="w-4 h-4 bg-blue-100 rounded flex items-center justify-center">
              <span className="text-xs text-blue-600">📋</span>
            </div>
            <h4 className="text-sm font-medium text-gray-700">
              Jobs for {new Date(selectedDate).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}
            </h4>
          </div>
          
          <div className="space-y-2 max-h-40 overflow-y-auto">
            {getJobsForDate(new Date(selectedDate)).map((job) => (
              <div key={job.id} className={`flex items-center justify-between p-2 rounded-lg border ${
                job.status === 'cancelled'
                  ? 'bg-gray-100 border-gray-300 opacity-60'
                  : 'bg-gray-50 border-gray-200'
              }`}>
                <div className="flex-1 min-w-0">
                  <div className={`text-xs font-medium truncate ${
                    job.status === 'cancelled' ? 'text-gray-600' : 'text-gray-900'
                  }`}>
                    {job.name}{job.last_name ? ` ${job.last_name}` : ''}
                    {job.status === 'cancelled' && (
                      <span className="ml-2 inline-flex items-center px-1.5 py-0.5 rounded text-xs font-medium bg-red-100 text-red-800">
                        {t('app.jobsPage.cancelled', 'Cancelled')}
                      </span>
                    )}
                  </div>
                  <div className={`text-xs truncate ${
                    job.status === 'cancelled' ? 'text-gray-400' : 'text-gray-500'
                  }`}>
                    {job.personal_address ? `${job.personal_address}, ${job.personal_city}` : t('app.createJob.noAddress', 'No address')}
                  </div>
                </div>
                <div className={`text-xs font-medium ml-2 ${
                  job.status === 'cancelled' ? 'text-gray-400' : 'text-gray-600'
                }`}>
                  {Math.round(job.total_duration / 60)}h
                </div>
              </div>
            ))}
            
            {selectedUserId && selectedClient && ((jobType === 'new' && selectedServices.length > 0) || (jobType === 'redo' && selectedPastJob)) && (
              <div className="flex items-center justify-between p-2 bg-blue-50 rounded-lg border-2 border-blue-200 border-dashed">
                <div className="flex items-center space-x-2 flex-1 min-w-0">
                  <div className="w-2 h-2 bg-blue-500 rounded-full"></div>
                  <div className="flex-1 min-w-0">
                    <div className="text-xs font-medium text-blue-900 truncate">
                      {selectedClient.name}{selectedClient.last_name ? ` ${selectedClient.last_name}` : ''}
                    </div>
                    <div className="text-xs text-blue-600 truncate">
                      {selectedClient.address ? `${selectedClient.address}${selectedClient.city ? `, ${selectedClient.city}` : ''}` : t('app.createJob.noAddress', 'No address')}
                    </div>
                  </div>
                </div>
                <div className="text-xs text-blue-700 font-medium ml-2">{Math.round(getTotalJobDuration() / 60)}h</div>
              </div>
            )}
            
            {getJobsForDate(new Date(selectedDate)).length === 0 && (!selectedUserId || !selectedClient || 
              (jobType === 'new' && selectedServices.length === 0) || (jobType === 'redo' && !selectedPastJob)) && (
              <div className="text-xs text-gray-500 text-center py-2">{t('app.createJob.noJobsThisDate', 'No jobs scheduled for this date')}</div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

interface Service {
  id: number
  title: string
  price: number
  duration_minutes: number
  default_quantity?: number
  group_id?: number | null
  group_name?: string | null
  group_meta_fields?: string[] | null
}

interface Client {
  id: number
  client_type?: 'person' | 'company'
  name: string
  last_name?: string | null
  company_number?: string
  address?: string
  zip_code?: string
  city?: string
  email?: string
  phone?: string
  personal_city?: string
  personal_email?: string
  personal_phone?: string
}

interface PastJob {
  id: number
  title?: string | null
  scheduled_date?: string | null
  created_at?: string | null
  status: string
  service_count?: number
  total_duration?: number
  total_price?: number
  services?: Array<{
    id?: number
    service_id?: number | null
    service_title?: string | null
    custom_title?: string | null
    title?: string | null
    price?: number
    custom_price?: number | null
    duration_minutes?: number
    custom_duration_minutes?: number | null
    quantity?: number
  }>
}

interface User {
  id: number
  first_name: string
  last_name: string
  email: string
  role: string
}

interface SelectedService {
  id: number
  title: string
  price: number
  duration_minutes: number
  customPrice: string
  customDuration: number
  quantity: number
  hasQuantity?: boolean
  hasDuration?: boolean
  isCustom?: boolean
  customTitle?: string
  group_meta_fields?: string[]
}

interface CreateJobProps {
  isOpen: boolean
  onClose: () => void
  onJobCreated?: (info?: {
    scheduledDate?: string | null
    assignedUserId?: number | null
    jobId?: number
    clientId?: number | null
  }) => void
  initialDate?: string | null
  initialAssignedUserId?: number | null
  mode?: 'job' | 'subscription'
  initialClientId?: number
  lockClient?: boolean
  /**
   * When adding a job onto a route/round: date + employee are fixed to the
   * route placement (including null = "Any") and cannot be changed mid-create.
   */
  lockSchedule?: boolean
  /** Start the "new client" flow with these fields prefilled (e.g. picked a map location). */
  initialNewClient?: {
    name?: string
    last_name?: string
    email?: string
    phone?: string
    address?: string
    zip_code?: string
    city?: string
    lat?: number | null
    lng?: number | null
  } | null
}

export default function CreateJob({ isOpen, onClose, onJobCreated, initialDate, initialAssignedUserId, mode = 'job', initialClientId, lockClient = false, lockSchedule = false, initialNewClient }: CreateJobProps) {
  const { t, locale } = useAppI18n()
  const companyCountryCode = useCompanyCountryCode()
  const companyCurrency = getCountryRule(companyCountryCode).defaultCurrency
  const [services, setServices] = useState<Service[]>([])
  const [clients, setClients] = useState<Client[]>([])
  const [users, setUsers] = useState<User[]>([])
  const [selectedServices, setSelectedServices] = useState<SelectedService[]>([])
  const [selectedClient, setSelectedClient] = useState<Client | null>(null)
  const [isEditingClient, setIsEditingClient] = useState(false)
  const [editingClientData, setEditingClientData] = useState({
    client_type: 'person' as 'person' | 'company',
    name: '',
    last_name: '',
    company_number: '',
    address: '',
    zip_code: '',
    city: '',
    email: '',
    phone: ''
  })
  const [selectedUserId, setSelectedUserId] = useState<number | null>(null)
  const [showServiceDropdown, setShowServiceDropdown] = useState(false)
  const [showServiceCreateSheet, setShowServiceCreateSheet] = useState(false)
  const [inlineSvcTitle, setInlineSvcTitle] = useState('')
  const [inlineSvcPrice, setInlineSvcPrice] = useState('')
  const [inlineSvcDuration, setInlineSvcDuration] = useState('60')
  const [inlineSvcSave, setInlineSvcSave] = useState(true)
  const [inlineSvcBusy, setInlineSvcBusy] = useState(false)
  const [inlineSvcError, setInlineSvcError] = useState('')
  const [svcEmptyStep, setSvcEmptyStep] = useState<'closed' | 'prompt' | 'form'>('closed')
  const [showClientDropdown, setShowClientDropdown] = useState(false)
  const [showUserDropdown, setShowUserDropdown] = useState(false)
  const [serviceSearch, setServiceSearch] = useState('')
  const [clientSearch, setClientSearch] = useState('')
  const [showTimeModal, setShowTimeModal] = useState(false)
  const [pendingTimeFrom, setPendingTimeFrom] = useState('')
  const [pendingTimeTo, setPendingTimeTo] = useState('')
  const [isTimeRangeMode, setIsTimeRangeMode] = useState(false)
  const [jobDate, setJobDate] = useState('')
  const [jobTimeFrom, setJobTimeFrom] = useState('')
  const [jobTimeTo, setJobTimeTo] = useState('')
  const [jobNote, setJobNote] = useState('')
  const [showNoteInput, setShowNoteInput] = useState(false)
  const [clientStandardNotes, setClientStandardNotes] = useState<ClientStandardNoteRow[]>([])
  const [clientStandardNotesLoading, setClientStandardNotesLoading] = useState(false)
  const [clientStandardNotesError, setClientStandardNotesError] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [createdJobId, setCreatedJobId] = useState<number | null>(null)

  // Refs and portal positions for job-only dropdowns (so they escape overflow-hidden)
  const createJobScrollRef = useRef<HTMLDivElement>(null)
  const clientDropdownTriggerRef = useRef<HTMLDivElement>(null)
  const serviceDropdownTriggerRef = useRef<HTMLDivElement>(null)
  const userDropdownTriggerRef = useRef<HTMLDivElement>(null)
  const clientSearchInputRef = useRef<HTMLInputElement>(null)
  const serviceSearchInputRef = useRef<HTMLInputElement>(null)
  const jobDateInputRef = useRef<HTMLInputElement>(null)
  const [clientDropdownRect, setClientDropdownRect] = useState<DOMRect | null>(null)
  const [serviceDropdownRect, setServiceDropdownRect] = useState<DOMRect | null>(null)
  const [userDropdownRect, setUserDropdownRect] = useState<DOMRect | null>(null)

  // Subscription state
  const [recurrenceType, setRecurrenceType] = useState<'weekly' | 'monthly'>('weekly')
  const [dayOfWeek, setDayOfWeek] = useState<number>(1) // Monday
  const [dayOfMonth, setDayOfMonth] = useState<number>(1)
  const [intervalValue, setIntervalValue] = useState<number>(1)
  const [intervalWeeks, setIntervalWeeks] = useState(1)
  const [intervalMonths, setIntervalMonths] = useState(1)
  const [customInterval, setCustomInterval] = useState('')
  const [startAsap, setStartAsap] = useState(true)
  const [customStartingDate, setCustomStartingDate] = useState('')
  /** Job modal: details form ↔ recurring schedule slide. */
  const [jobFormSlide, setJobFormSlide] = useState<'details' | 'schedule'>('details')
  const [expandedSections, setExpandedSections] = useState({ client: true, job: false, schedule: false, recurring: false })
  const [jobType, setJobType] = useState<'new' | 'redo'>('new')
  const [editingPrice, setEditingPrice] = useState<number | null>(null)
  const [editingDuration, setEditingDuration] = useState<number | null>(null)
  const [editingTitle, setEditingTitle] = useState<number | null>(null)
  const [pastJobs, setPastJobs] = useState<PastJob[]>([])
  const [selectedPastJob, setSelectedPastJob] = useState<PastJob | null>(null)
  const [showServiceHistory, setShowServiceHistory] = useState(false)
  const [pastJobsLoading, setPastJobsLoading] = useState(false)
  const serviceHistoryTriggerRef = useRef<HTMLDivElement>(null)
  const [serviceHistoryRect, setServiceHistoryRect] = useState<DOMRect | null>(null)
  const [isAddingNewClient, setIsAddingNewClient] = useState(false)
  const [newClientData, setNewClientData] = useState<NewClientData>({ ...initialNewClientData })
  
  const toggleSection = (section: 'client' | 'job' | 'schedule' | 'recurring') => {
    setExpandedSections(prev => {
      // Only allow one section open at a time
      const newState = { client: false, job: false, schedule: false, recurring: false }
      // If clicking the currently open section, close it. Otherwise, open the clicked section
      newState[section] = !prev[section]
      return newState
    })
  }
  
  // Auto-close client section and open job section only when an existing client is selected (not when adding new)
  useEffect(() => {
    if (selectedClient && !isAddingNewClient && expandedSections.client) {
      setExpandedSections({ client: false, job: true, schedule: false, recurring: false })
    }
  }, [selectedClient])

  // Set initial state based on mode
  useEffect(() => {
    if (mode === 'subscription') {
      setExpandedSections({ client: true, job: false, schedule: false, recurring: false })
    } else {
      setExpandedSections({ client: true, job: false, schedule: false, recurring: false })
    }
  }, [mode])
  
  // Don't auto-close job section when services are added - user may want to add more
  
  useEffect(() => {
    if (isOpen) {
      fetchServices()
      fetchClients()
      fetchUsers()
    }
  }, [isOpen])

  // Reset form only when the modal opens — never while it's open.
  // Parents often pass a fresh `initialNewClient={{...}}` on every render
  // (map hover/overlays); depending on that object would wipe typed name fields.
  const wasOpenRef = useRef(false)
  useEffect(() => {
    const justOpened = isOpen && !wasOpenRef.current
    wasOpenRef.current = isOpen
    if (!justOpened) return

      setJobDate(initialDate ? String(initialDate).split('T')[0] : '')
      setJobTimeFrom('')
      setJobTimeTo('')
      setJobNote('')
      setShowNoteInput(false)
      setSelectedServices([])
      setSelectedClient(null) // will be overridden by fetchClients if initialClientId is set
      setSelectedUserId(typeof initialAssignedUserId === 'number' ? initialAssignedUserId : null)
      setServiceSearch('')
      setClientSearch('')
      setCreatedJobId(null)
      setJobFormSlide('details')
      setRecurrenceType('weekly')
      setDayOfWeek(1)
      setDayOfMonth(1)
      setIntervalValue(1)
      setIntervalWeeks(1)
      setIntervalMonths(1)
      setCustomInterval('')
      setStartAsap(true)
      setCustomStartingDate('')
      setExpandedSections(initialClientId
        ? { client: false, job: true, schedule: false, recurring: false }
        : { client: true, job: false, schedule: false, recurring: false })
      setJobType('new')
      setSelectedPastJob(null)
      setPastJobs([])
      setShowServiceHistory(false)
      setEditingPrice(null)
      setEditingDuration(null)
      // Map location without a client → guest (Guest#…) so a job can be
      // scheduled without filling contact details. Name acts like a placeholder.
      if (initialNewClient && !initialClientId) {
        setIsAddingNewClient(true)
        setNewClientData(guestClientFromLocation(initialNewClient))
        setExpandedSections({ client: true, job: false, schedule: false, recurring: false })
      } else {
        setIsAddingNewClient(false)
        setNewClientData({ ...initialNewClientData })
      }
  }, [isOpen, initialDate, initialAssignedUserId, initialClientId, initialNewClient, lockSchedule, mode])

  
  useEffect(() => {
    const clientId = selectedClient?.id
    if (clientId && clientId > 0) {
      fetchPastJobs(clientId)
    } else {
      setPastJobs([])
      setSelectedPastJob(null)
      setShowServiceHistory(false)
    }
  }, [selectedClient?.id])

  useEffect(() => {
    if (!showServiceHistory) {
      setServiceHistoryRect(null)
      return
    }
    const update = () => {
      if (serviceHistoryTriggerRef.current) {
        setServiceHistoryRect(serviceHistoryTriggerRef.current.getBoundingClientRect())
      }
    }
    update()
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [showServiceHistory])

  useEffect(() => {
    if (!showServiceHistory) return
    const onDoc = (e: MouseEvent) => {
      const t = e.target as Node
      if (serviceHistoryTriggerRef.current?.contains(t)) return
      const portal = document.querySelector('[data-service-history-menu="1"]')
      if (portal?.contains(t)) return
      setShowServiceHistory(false)
    }
    document.addEventListener('mousedown', onDoc)
    return () => document.removeEventListener('mousedown', onDoc)
  }, [showServiceHistory])

  useEffect(() => {
    if (!showNoteInput || !selectedClient?.id || selectedClient.id < 1) {
      setClientStandardNotes([])
      setClientStandardNotesLoading(false)
      setClientStandardNotesError(null)
      return
    }
    let cancelled = false
    setClientStandardNotesLoading(true)
    setClientStandardNotesError(null)
    const token = localStorage.getItem('token')
    fetch(apiUrl(`/clients/${selectedClient.id}/secure-notes`), {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}))
        if (cancelled) return
        if (res.ok && Array.isArray(data.notes)) {
          setClientStandardNotes(
            data.notes.map((n: { id: number; note: string }) => ({
              id: n.id,
              note: typeof n.note === 'string' ? n.note : '',
            })),
          )
        } else {
          setClientStandardNotes([])
          setClientStandardNotesError(
            typeof data.error === 'string' ? data.error : 'Could not load client notes',
          )
        }
      })
      .catch(() => {
        if (!cancelled) {
          setClientStandardNotes([])
          setClientStandardNotesError('Network error')
        }
      })
      .finally(() => {
        if (!cancelled) setClientStandardNotesLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [showNoteInput, selectedClient?.id])

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Element
      if (!target.closest('.dropdown-container') && !target.closest('[data-time-picker]')) {
        setShowServiceDropdown(false)
        setShowClientDropdown(false)
        setShowUserDropdown(false)
      }
    }
    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside)
      return () => document.removeEventListener('mousedown', handleClickOutside)
    }
  }, [isOpen])

  // Measure dropdown trigger rects for portaling (job-only) so dropdowns escape overflow-hidden
  useLayoutEffect(() => {
    if (!showClientDropdown || !clientDropdownTriggerRef.current) {
      setClientDropdownRect(null)
      return
    }
    const el = clientDropdownTriggerRef.current
    return bindDropdownRectTracking(el, setClientDropdownRect)
  }, [showClientDropdown])
  useLayoutEffect(() => {
    if (!showServiceDropdown || !serviceDropdownTriggerRef.current) {
      setServiceDropdownRect(null)
      return
    }
    const el = serviceDropdownTriggerRef.current
    return bindDropdownRectTracking(el, setServiceDropdownRect)
  }, [showServiceDropdown])
  useEffect(() => {
    if (!showClientDropdown || !clientDropdownTriggerRef.current) return
    const scroll = () => {
      if (clientDropdownTriggerRef.current) {
        scrollCreateJobSheetForKeyboard(createJobScrollRef.current, clientDropdownTriggerRef.current)
      }
    }
    scroll()
    const vv = window.visualViewport
    vv?.addEventListener('resize', scroll)
    return () => vv?.removeEventListener('resize', scroll)
  }, [showClientDropdown])
  useEffect(() => {
    if (!showServiceDropdown || !serviceDropdownTriggerRef.current) return
    const scroll = () => {
      if (serviceDropdownTriggerRef.current) {
        scrollCreateJobSheetForKeyboard(createJobScrollRef.current, serviceDropdownTriggerRef.current)
      }
    }
    scroll()
    const vv = window.visualViewport
    vv?.addEventListener('resize', scroll)
    return () => vv?.removeEventListener('resize', scroll)
  }, [showServiceDropdown])
  useLayoutEffect(() => {
    if (!showUserDropdown || !userDropdownTriggerRef.current) {
      setUserDropdownRect(null)
      return
    }
    const el = userDropdownTriggerRef.current
    const update = () => setUserDropdownRect(el.getBoundingClientRect())
    update()
    window.addEventListener('resize', update)
    const vv = window.visualViewport
    vv?.addEventListener('resize', update)
    vv?.addEventListener('scroll', update)
    return () => {
      window.removeEventListener('resize', update)
      vv?.removeEventListener('resize', update)
      vv?.removeEventListener('scroll', update)
    }
  }, [showUserDropdown])

  const fetchServices = async () => {
    try {
      const token = localStorage.getItem('token')
      const response = await fetch(apiUrl('/services'), {
        headers: { 'Authorization': `Bearer ${token}` }
      })
      const data = await response.json()
      if (response.ok) setServices(data.services || [])
    } catch (error) {
      console.error('Error fetching services:', error)
    }
  }

  const fetchClients = async () => {
    try {
      const token = localStorage.getItem('token')
      const response = await fetch(apiUrl('/clients'), {
        headers: { 'Authorization': `Bearer ${token}` }
      })
      const data = await response.json()
      if (response.ok) {
        const fetched: Client[] = data.clients || []
        setClients(fetched)
        if (initialClientId) {
          const match = fetched.find(c => c.id === initialClientId)
          if (match) {
            setSelectedClient(match)
            const missingAddress = !String(match.address || '').trim()
            if (missingAddress && !lockClient) {
              setIsEditingClient(true)
              setEditingClientData({
                client_type: match.client_type || 'person',
                name: match.name || '',
                last_name: match.last_name || '',
                company_number: match.company_number || '',
                address: match.address || '',
                zip_code: match.zip_code || '',
                city: match.city || '',
                email: match.email || '',
                phone: match.phone || '',
              })
              setExpandedSections({ client: true, job: false, schedule: false, recurring: false })
            } else {
              setExpandedSections({ client: false, job: true, schedule: false, recurring: false })
            }
          }
        }
      }
    } catch (error) {
      console.error('Error fetching clients:', error)
    }
  }

  const fetchUsers = async () => {
    try {
      const token = localStorage.getItem('token')
      const response = await fetch(apiUrl('/users'), {
        headers: { 'Authorization': `Bearer ${token}` }
      })
      const data = await response.json()
      if (response.ok) {
        const fetchedUsers = data.users || []
        setUsers(fetchedUsers)
        if (fetchedUsers.length === 1) {
          // Only auto-select if we don't already have a prefilled/selected user
          setSelectedUserId((prev) => (prev ? prev : fetchedUsers[0].id))
        }
      }
    } catch (error) {
      console.error('Error fetching users:', error)
    }
  }

  const fetchPastJobs = async (clientId: number) => {
    try {
      setPastJobsLoading(true)
      const token = localStorage.getItem('token')
      const response = await fetch(apiUrl(`/clients/${clientId}/jobs`), {
        headers: { 'Authorization': `Bearer ${token}` }
      })
      const data = await response.json()
      if (response.ok) {
        const jobs = (Array.isArray(data.jobs) ? data.jobs : []).filter(
          (j: PastJob) => Array.isArray(j.services) && j.services.length > 0,
        )
        setPastJobs(jobs)
      } else {
        setPastJobs([])
      }
    } catch (error) {
      console.error('Error fetching past jobs:', error)
      setPastJobs([])
    } finally {
      setPastJobsLoading(false)
    }
  }

  const recentClientJobs = useMemo(() => pastJobs.slice(0, 5), [pastJobs])

  const applyPastJobServices = (job: PastJob) => {
    const mapped: SelectedService[] = (job.services || []).map((s, i) => {
      const isCustom = s.service_id == null
      const title = String(s.service_title || s.title || s.custom_title || 'Service').trim() || 'Service'
      const price = Number(s.price ?? s.custom_price ?? 0) || 0
      const duration = Number(s.duration_minutes ?? s.custom_duration_minutes ?? 0) || 0
      const qty = Number(s.quantity) > 0 ? Number(s.quantity) : 1
      return {
        id: s.service_id && s.service_id > 0 ? Number(s.service_id) : -(Date.now() + i),
        title,
        price,
        duration_minutes: duration,
        customPrice: String(price),
        customDuration: duration,
        quantity: qty,
        hasQuantity: qty !== 1,
        hasDuration: duration > 0,
        isCustom,
        customTitle: isCustom ? title : undefined,
      }
    })
    setSelectedServices(mapped)
    setShowServiceHistory(false)
    setShowServiceDropdown(false)
    setServiceSearch('')
  }

  const formatPastJobDate = (job: PastJob) => {
    const raw = job.scheduled_date || job.created_at
    if (!raw) return ''
    const d = new Date(String(raw).slice(0, 10) + 'T12:00:00')
    if (isNaN(d.getTime())) return String(raw).slice(0, 10)
    return d.toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
  }

  const addService = (service: Service) => {
    const meta = Array.isArray(service.group_meta_fields) ? service.group_meta_fields : ['price', 'duration']
    const hasQuantity = meta.includes('quantity')
    const hasDuration = meta.includes('duration')
    const qty = hasQuantity
      ? (Number(service.default_quantity) > 0 ? Number(service.default_quantity) : 1)
      : 1
    setSelectedServices([...selectedServices, {
      ...service,
      customPrice: service.price.toString(),
      customDuration: hasDuration ? service.duration_minutes : 0,
      quantity: qty,
      hasQuantity,
      hasDuration,
      group_meta_fields: meta,
    }])
    setServiceSearch('')
    setShowServiceDropdown(false)
  }

  const handleInlineServiceCreated = (result: InlineServiceCreateResult) => {
    if (result.kind === 'catalog') {
      const svc: Service = {
        id: result.service.id,
        title: result.service.title,
        price: result.service.price,
        duration_minutes: result.service.duration_minutes,
      }
      setServices((prev) => {
        if (prev.some((x) => x.id === svc.id)) {
          return prev.map((x) => (x.id === svc.id ? svc : x))
        }
        return [...prev, svc].sort((a, b) => a.title.localeCompare(b.title))
      })
      addService(svc)
      return
    }
    const tempId = -Date.now()
    setSelectedServices((prev) => [
      ...prev,
      {
        id: tempId,
        title: result.title,
        price: result.price,
        duration_minutes: result.durationMinutes,
        customPrice: String(result.price),
        customDuration: result.durationMinutes,
        quantity: 1,
        hasQuantity: false,
        hasDuration: true,
        isCustom: true,
        customTitle: result.title,
      },
    ])
    setServiceSearch('')
    setShowServiceDropdown(false)
  }

  const submitInlineService = async () => {
    const trimmed = inlineSvcTitle.trim()
    if (!trimmed) { setInlineSvcError(t('app.inlineService.errName', 'Enter a service name.')); return }
    const p = parseFloat(String(inlineSvcPrice).replace(',', '.'))
    const d = parseInt(String(inlineSvcDuration).replace(/\D/g, ''), 10)
    if (!Number.isFinite(p) || p < 0) { setInlineSvcError(t('app.inlineService.errPrice', 'Enter a valid price.')); return }
    if (!Number.isFinite(d) || d < 1) { setInlineSvcError(t('app.inlineService.errDuration', 'Enter duration in minutes (at least 1).')); return }
    setInlineSvcError('')
    if (inlineSvcSave) {
      setInlineSvcBusy(true)
      try {
        const token = localStorage.getItem('token')
        const res = await fetch(apiUrl('/services'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ title: trimmed, price: p, duration_minutes: d }),
        })
        const data = await res.json()
        if (!res.ok || !data.service?.id) { setInlineSvcError(data.error || t('app.services.errCreate', 'Failed to create service')); return }
        handleInlineServiceCreated({ kind: 'catalog', service: { id: data.service.id, title: data.service.title || trimmed, price: Number(data.service.price) || p, duration_minutes: Number(data.service.duration_minutes) || d } })
      } catch { setInlineSvcError(t('app.services.errNetworkCreate', 'Network error: Failed to create service')) }
      finally { setInlineSvcBusy(false) }
    } else {
      handleInlineServiceCreated({ kind: 'adhoc', title: trimmed, price: p, durationMinutes: d })
    }
    setInlineSvcTitle(''); setInlineSvcPrice(''); setInlineSvcDuration('60'); setInlineSvcSave(false)
  }

  const openServiceCreateSheet = () => {
    setShowServiceDropdown(false)
    setShowServiceCreateSheet(true)
  }

  const openServicePicker = () => {
    setShowServiceHistory(false)
    setShowServiceDropdown(true)
    requestAnimationFrame(() => {
      serviceSearchInputRef.current?.focus()
      if (serviceDropdownTriggerRef.current) {
        scrollCreateJobSheetForKeyboard(createJobScrollRef.current, serviceDropdownTriggerRef.current)
      }
    })
  }

  const openDatePicker = () => {
    const input = jobDateInputRef.current
    if (!input) return
    if (typeof input.showPicker === 'function') {
      try {
        input.showPicker()
        return
      } catch {
        // Falls through — older iOS only opens the picker on focus.
      }
    }
    input.focus()
    input.click()
  }

  const jobDateOnly = jobDate ? String(jobDate).split('T')[0] : ''
  const jobDateDisplay = jobDateOnly ? formatJobDateLines(jobDateOnly, locale) : null

  const pricePerVisit = useMemo(
    () => selectedServices.reduce((sum, s) => {
      const unit = parseFloat(String(s.customPrice)) || Number(s.price) || 0
      const qty = s.hasQuantity ? (Number(s.quantity) || 1) : 1
      return sum + unit * qty
    }, 0),
    [selectedServices],
  )
  const durationPerVisit = useMemo(
    () => selectedServices.reduce((sum, s) => {
      if (s.hasDuration === false) return sum
      return sum + (Number(s.customDuration) || Number(s.duration_minutes) || 0)
    }, 0),
    [selectedServices],
  )
  const visitsPerYear = useMemo(() => {
    if (recurrenceType === 'monthly') return Math.round(12 / Math.max(1, intervalMonths))
    return Math.round(52 / Math.max(1, intervalWeeks))
  }, [recurrenceType, intervalMonths, intervalWeeks])
  const revenuePerYear = useMemo(() => pricePerVisit * visitsPerYear, [pricePerVisit, visitsPerYear])

  const effectiveStartingDate = useMemo(
    () => (startAsap ? todayYmdLocal() : customStartingDate),
    [startAsap, customStartingDate],
  )
  const firstVisitYmd = useMemo(() => {
    const anchor = startAsap ? todayYmdLocal() : customStartingDate.trim()
    if (!anchor) return ''
    return firstOccurrenceOnOrAfterAnchor(
      anchor,
      recurrenceType,
      dayOfWeek,
      intervalWeeks,
      dayOfMonth,
      intervalMonths,
    )
  }, [startAsap, customStartingDate, recurrenceType, dayOfWeek, intervalWeeks, dayOfMonth, intervalMonths])
  const startingDateForApi = useMemo(
    () => (startAsap ? firstVisitYmd : customStartingDate.trim()),
    [startAsap, firstVisitYmd, customStartingDate],
  )

  const canOpenRecurringSlide = !!(
    (selectedClient || (isAddingNewClient && newClientData.name.trim()))
    && selectedServices.length > 0
  )

  const openRecurringSlide = () => {
    if (!canOpenRecurringSlide) return
    const anchor = jobDateOnly || todayYmdLocal()
    const [y, m, d] = anchor.split('-').map(Number)
    const parsed = y && m && d ? new Date(y, m - 1, d) : new Date()
    setDayOfWeek(parsed.getDay())
    setDayOfMonth(Math.min(28, parsed.getDate()))
    if (jobDateOnly && jobDateOnly > todayYmdLocal()) {
      setStartAsap(false)
      setCustomStartingDate(jobDateOnly)
    } else {
      setStartAsap(true)
      setCustomStartingDate(jobDateOnly || todayYmdLocal())
    }
    setJobFormSlide('schedule')
  }

  const removeService = (serviceId: number) => {
    setSelectedServices(selectedServices.filter(s => s.id !== serviceId))
  }

  const updateService = (
    serviceId: number,
    field: 'customPrice' | 'customDuration' | 'quantity',
    value: string | number,
  ) => {
    setSelectedServices(selectedServices.map(s =>
      s.id === serviceId ? { ...s, [field]: value } : s
    ))
  }

  const applyClientStandardNote = (text: string) => {
    setJobNote((prev) => {
      const p = prev.trim()
      if (!p) return text
      return `${p}\n\n${text}`
    })
  }
  
  const handleSubmitJob = async () => {
    const createAsSubscription = mode === 'subscription' || jobFormSlide === 'schedule'
    const hasValidServices = jobType === 'new' ? selectedServices.length > 0 : true
    // Route/round: date+employee may be "Any" (null). Scheduling / subscriptions still require them.
    const scheduleOk = createAsSubscription
      ? !!(startAsap ? firstVisitYmd : customStartingDate.trim())
      : (lockSchedule || (selectedUserId != null && !!jobDate))
    if (!scheduleOk || !hasValidServices || (jobType === 'redo' && !selectedPastJob)) {
      return
    }
    
    // If adding new client, we need to validate the form
    if (isAddingNewClient && !newClientData.name.trim()) {
      return
    }

    // Jobs need a street address for the schedule and routing.
    const addressForJob = isAddingNewClient
      ? String(newClientData.address || '').trim()
      : isEditingClient
        ? String(editingClientData.address || '').trim()
        : String(selectedClient?.address || newClientData.address || '').trim()
    if (!addressForJob) {
      alert(t('app.createJob.errAddressRequired', 'Add an address before creating a job'))
      if (!lockClient) {
        setExpandedSections((prev) => ({ ...prev, client: true }))
        if (selectedClient && !isAddingNewClient) {
          setIsEditingClient(true)
          setEditingClientData({
            client_type: selectedClient.client_type || 'person',
            name: selectedClient.name || '',
            last_name: selectedClient.last_name || '',
            company_number: selectedClient.company_number || '',
            address: selectedClient.address || '',
            zip_code: selectedClient.zip_code || '',
            city: selectedClient.city || '',
            email: selectedClient.email || '',
            phone: selectedClient.phone || '',
          })
        }
      }
      return
    }

    // If the address was just typed in edit mode, save the client before creating the job.
    if (!isAddingNewClient && selectedClient && isEditingClient && addressForJob !== String(selectedClient.address || '').trim()) {
      try {
        const token = localStorage.getItem('token')
        const saveRes = await fetch(apiUrl(`/clients/${selectedClient.id}`), {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            client_type: editingClientData.client_type,
            name: editingClientData.name,
            last_name: editingClientData.last_name,
            company_number: editingClientData.company_number || null,
            address: editingClientData.address || null,
            zip_code: editingClientData.zip_code || null,
            city: editingClientData.city || null,
            email: editingClientData.email || null,
            phone: editingClientData.phone || null,
          }),
        })
        const saveData = await saveRes.json()
        if (!saveRes.ok) {
          alert(saveData.error || t('app.createJob.errAddressRequired', 'Add an address before creating a job'))
          return
        }
        setSelectedClient(saveData.client)
        setIsEditingClient(false)
      } catch {
        alert(t('app.createJob.errAddressRequired', 'Add an address before creating a job'))
        return
      }
    }
    
    // If not adding new client, we need a selected client
    if (!isAddingNewClient && !selectedClient) {
      return
    }
    
    try {
      setIsSubmitting(true)
      const token = localStorage.getItem('token')
      
      let clientId = selectedClient?.id
      
      // Create new client if in "add new client" mode OR selectedClient has temp id from "Save & Select Client"
      const needsClientCreation = isAddingNewClient || (selectedClient && (selectedClient.id === -1 || !selectedClient.id))
        if (needsClientCreation) {
        const dataToUse = isAddingNewClient ? newClientData : { ...newClientData, ...selectedClient }
        const clientResponse = await fetch(apiUrl('/clients'), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`
          },
          body: JSON.stringify({
            client_type: dataToUse.client_type,
            name: dataToUse.name,
            last_name: dataToUse.last_name || null,
            company_number: dataToUse.company_number || null,
            address: dataToUse.address || null,
            zip_code: dataToUse.zip_code || null,
            city: dataToUse.city || null,
            state: dataToUse.state || null,
            lat: dataToUse.lat ?? null,
            lng: dataToUse.lng ?? null,
            email: dataToUse.email || null,
            phone: dataToUse.phone || null
          })
        })
        
        const clientData = await clientResponse.json()
        
        if (!clientResponse.ok) {
          console.error('Error creating client:', clientData.error)
          alert(`Error creating client: ${clientData.error || 'Unknown error'}`)
      return
    }

        clientId = clientData.client.id
      }
      
      if (createAsSubscription) {
        const startDate = startingDateForApi || (jobDate ? jobDate.split('T')[0] : null)
        if (!startDate) {
          alert(t('app.subscription.errStartingDateRequired', 'Please set a starting date'))
          setIsSubmitting(false)
          return
        }
        const clientName = selectedClient
          ? (selectedClient.client_type === 'company'
              ? selectedClient.name
              : `${selectedClient.name}${selectedClient.last_name ? ` ${selectedClient.last_name}` : ''}`.trim())
          : (newClientData.name || '')
        const serviceTitle = selectedServices[0]?.isCustom
          ? (selectedServices[0].customTitle?.trim() || selectedServices[0].title)
          : selectedServices[0]?.title
        const subscriptionTitle = (serviceTitle && String(serviceTitle).trim())
          || (clientName ? `${clientName}` : t('app.subscription.fallbackTitle', 'Subscription'))

        const intervalForApi = recurrenceType === 'monthly' ? intervalMonths : intervalWeeks
        const subscriptionData = {
          title: subscriptionTitle,
          client_id: clientId,
          assigned_user_id: selectedUserId || null,
          services: selectedServices.map(service => (
            service.isCustom
              ? {
                  custom_title: (service.customTitle && service.customTitle.trim().length > 0) ? service.customTitle : 'Custom task',
                  custom_price: parseFloat(service.customPrice) || 0,
                  custom_duration: service.customDuration || 0,
                  quantity: service.hasQuantity ? (Number(service.quantity) || 1) : 1,
                }
              : {
            service_id: service.id,
            custom_price: parseFloat(service.customPrice) || service.price,
            custom_duration: service.customDuration,
            quantity: service.hasQuantity ? (Number(service.quantity) || 1) : 1,
                }
          )),
          starting_date: startDate,
          recurrence_type: recurrenceType,
          day_of_week: recurrenceType === 'weekly'
            ? dayOfWeek
            : new Date(`${startDate}T12:00:00`).getDay(),
          day_of_month: recurrenceType === 'monthly' ? dayOfMonth : null,
          interval_value: intervalForApi > 0 ? intervalForApi : intervalValue,
          scheduled_time_from: jobTimeFrom && jobTimeFrom.trim() !== '' ? jobTimeFrom : null,
          scheduled_time_to: jobTimeTo && jobTimeTo.trim() !== '' ? jobTimeTo : null,
          note: jobNote.trim() || null
        }

        const response = await fetch(apiUrl('/subscriptions'), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`
          },
          body: JSON.stringify(subscriptionData)
        })

        const data = await response.json()

        if (response.ok) {
          onJobCreated?.({
            scheduledDate: startDate,
            assignedUserId: selectedUserId,
            clientId: clientId != null ? Number(clientId) : null,
          })
          onClose()
        } else {
          console.error('Error creating subscription:', data.error)
          alert(`Error creating subscription: ${data.error || 'Unknown error'}`)
        }
      } else {
        // Create regular job — null date/employee = "Any" (draft / unplaced)
        const jobData = {
          title: '',
          client_id: clientId,
          assigned_user_id: selectedUserId == null ? null : Number(selectedUserId),
          services: jobType === 'new' ? selectedServices.map(service => (
            service.isCustom
              ? {
                  custom_title: (service.customTitle && service.customTitle.trim().length > 0) ? service.customTitle : 'Custom task',
                  custom_price: parseFloat(service.customPrice) || 0,
                  custom_duration: service.customDuration || 0,
                  quantity: service.hasQuantity ? (Number(service.quantity) || 1) : 1,
                }
              : {
            service_id: service.id,
            custom_price: parseFloat(service.customPrice) || service.price,
            custom_duration: service.customDuration,
            quantity: service.hasQuantity ? (Number(service.quantity) || 1) : 1,
                }
          )) : (selectedPastJob?.services?.map(service => ({
            service_id: service.service_id,
            custom_price: service.custom_price,
            custom_duration: service.custom_duration_minutes,
            quantity: 1,
          })) || []),
          scheduled_date: jobDate && String(jobDate).trim() !== ''
            ? String(jobDate).split('T')[0]
            : null,
          scheduled_time_from: jobTimeFrom && jobTimeFrom.trim() !== '' ? jobTimeFrom : null,
          scheduled_time_to: jobTimeTo && jobTimeTo.trim() !== '' ? jobTimeTo : null,
          note: jobNote.trim() || null
        }

        const response = await fetch(apiUrl('/jobs'), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`
          },
          body: JSON.stringify(jobData)
        })

        const data = await response.json()

        if (response.ok) {
          setCreatedJobId(data.job.id)
          await onJobCreated?.({
            scheduledDate: jobData.scheduled_date,
            assignedUserId: selectedUserId,
            jobId: data.job?.id != null ? Number(data.job.id) : undefined,
            clientId: clientId != null ? Number(clientId) : null,
          })
          onClose()
        } else {
          console.error('Error creating job:', data.error)
          alert(`Error creating job: ${data.error || 'Unknown error'}`)
        }
      }
    } catch (error) {
      console.error('Error creating job:', error)
    } finally {
      setIsSubmitting(false)
    }
  }

  const filteredServices = services.filter(service =>
    service.title.toLowerCase().includes(serviceSearch.toLowerCase())
  )

  const filteredClients = clients.filter(client => {
    const searchTerm = clientSearch.toLowerCase()
    const name = client.client_type === 'company'
      ? client.name
      : `${client.name}${client.last_name ? ` ${client.last_name}` : ''}`.trim()
    const address = client.address || ''

    return name.toLowerCase().includes(searchTerm) ||
           address.toLowerCase().includes(searchTerm) ||
           (client.email && client.email.toLowerCase().includes(searchTerm))
  })

  if (!isOpen) return null

  // Modern sheet: one-time jobs + subscription create (mandatory schedule step).
  if (mode === 'job' || mode === 'subscription') {
    const isSubscriptionFlow = mode === 'subscription'
    const onScheduleSlide = jobFormSlide === 'schedule'
    return (
      <>
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center z-50 sm:p-4 animate-fadeIn" onClick={onClose}>
          <div className="bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl max-w-2xl w-full h-[calc(100dvh-var(--app-safe-top)-0.75rem)] sm:h-auto sm:max-h-[98vh] sm:min-h-[780px] flex flex-col overflow-hidden animate-sheet-in-bottom sm:animate-slideDown pb-safe" onClick={e => e.stopPropagation()}>
            <div className="sm:hidden flex justify-center pt-2.5" aria-hidden>
              <span className="h-1.5 w-10 rounded-full bg-gray-200" />
            </div>
            <div className="flex items-center justify-between px-5 pt-2 pb-4 sm:p-6 border-b border-gray-100 bg-gradient-to-r from-white to-primary-50/30">
              <div className="flex items-start gap-3 min-w-0">
                {onScheduleSlide && (
                  <button
                    type="button"
                    onClick={() => setJobFormSlide('details')}
                    className="mt-0.5 w-10 h-10 bg-white rounded-xl flex items-center justify-center hover:bg-gray-50 transition-all duration-200 shadow-sm border border-gray-200 hover:border-gray-300 hover:shadow-md flex-shrink-0"
                    aria-label={t('app.createJob.back', 'Back')}
                  >
                    <ArrowLeftIcon className="w-5 h-5 text-gray-600" />
                  </button>
                )}
                <div className="space-y-0.5 min-w-0">
                  <h2 className="text-xl sm:text-2xl font-bold text-primary-800 tracking-tight truncate">
                    {onScheduleSlide
                      ? t('app.createJob.makeRecurringTitle', 'Make recurring')
                      : isSubscriptionFlow
                        ? t('app.quickAdd.subscription', 'New subscription')
                        : t('app.jobs.create.title')}
                  </h2>
                  <p className="text-sm text-gray-500 font-medium">
                    {onScheduleSlide
                      ? t('app.createJob.makeRecurringSubtitle', 'Choose how often this job should repeat')
                      : isSubscriptionFlow
                        ? t('app.createJob.subscriptionSubtitle', 'Add client and services, then set the schedule')
                        : t('app.createJob.subtitle', 'Schedule a one-time job')}
                  </p>
                </div>
              </div>
              <button onClick={onClose} className="w-10 h-10 bg-white rounded-xl flex items-center justify-center hover:bg-gray-50 transition-all duration-200 ease-out shadow-sm border border-gray-200 hover:border-gray-300 hover:shadow-md group flex-shrink-0">
                <XMarkIcon className="w-5 h-5 text-gray-500 group-hover:text-gray-700 transition-colors" />
              </button>
            </div>

            <div className="relative flex-1 min-h-0 overflow-hidden bg-gradient-to-b from-white to-gray-50/50">
              <div
                className="absolute inset-0 flex transition-transform duration-300 ease-out will-change-transform"
                style={{
                  width: '200%',
                  transform: onScheduleSlide ? 'translateX(-50%)' : 'translateX(0)',
                }}
              >
                {/* ── Slide 1: job details (unchanged layout) ── */}
                <div className="w-1/2 h-full min-h-0 flex flex-col overflow-hidden">
              <div ref={createJobScrollRef} className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 pt-5 pb-4 sm:px-6 sm:pt-6">
              {/* Client */}
              <div className="space-y-4 pb-2">
                {selectedClient ? (
                  <div className="flex items-center gap-3 bg-white rounded-xl border border-gray-200/80 p-3.5 shadow-sm">
                    <div className="w-10 h-10 rounded-xl bg-primary-50 border border-primary-100 flex items-center justify-center flex-shrink-0">
                      <UserIcon className="w-5 h-5 text-primary-700" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-semibold text-gray-900 truncate">
                        {selectedClient.client_type === 'company' ? selectedClient.name : `${selectedClient.name}${selectedClient.last_name ? ` ${selectedClient.last_name}` : ''}`.trim()}
                      </div>
                      <div className="text-xs text-gray-500 mt-0.5 truncate">
                        {selectedClient.address && selectedClient.city ? `${selectedClient.address}, ${selectedClient.city}` : 'No address'}
                      </div>
                    </div>
                    <button type="button" onClick={() => { setSelectedClient(null); setClientSearch('') }} className="text-gray-400 hover:text-gray-600 p-1.5 rounded-lg hover:bg-gray-100 flex-shrink-0">
                      <XMarkIcon className="w-4 h-4" />
                    </button>
                  </div>
                ) : isAddingNewClient ? (
                    <AddClientInlineForm
                      data={newClientData}
                      onChange={setNewClientData}
                      countryCode={companyCountryCode}
                      onSave={() => {
                        if (newClientData.name.trim()) {
                          setSelectedClient({
                            id: -1,
                            name: newClientData.name,
                            last_name: newClientData.last_name,
                            client_type: newClientData.client_type,
                            address: newClientData.address,
                            zip_code: newClientData.zip_code,
                            city: newClientData.city,
                          })
                          setIsAddingNewClient(false)
                        }
                      }}
                      onCancel={() => {
                        setIsAddingNewClient(false)
                        if (initialNewClient && !initialClientId) {
                          setNewClientData(guestClientFromLocation(initialNewClient))
                        } else {
                          setNewClientData({ ...initialNewClientData, name: generateGuestClientName() })
                        }
                      }}
                      saveLabel={t('app.createJob.saveSelectClient', 'Continue')}
                    />
                ) : (
                  <ClientLocationPicker
                    clients={clients}
                    onOpen={(el) => scrollCreateJobSheetForKeyboard(createJobScrollRef.current, el, 0)}
                    onPickClient={(client) => setSelectedClient(client)}
                    onPickLocation={(loc) => {
                      setNewClientData(guestClientFromLocation({
                        address: loc.address || loc.label,
                        zip_code: loc.zip_code,
                        city: loc.city,
                        lat: loc.lat,
                        lng: loc.lng,
                      }))
                      setIsAddingNewClient(true)
                    }}
                    onAddNew={(name) => {
                      setNewClientData({ ...initialNewClientData, name: name || generateGuestClientName() })
                      setIsAddingNewClient(true)
                    }}
                  />
                )}
              </div>

              {/* Services */}
              <div className="space-y-4 pt-3 border-t border-gray-100/60">
                    {selectedServices.length > 0 && (
                      <div className="space-y-2">
                        {selectedServices.map((service) => (
                          <div key={service.id} className="flex items-center justify-between gap-2 p-4 bg-gradient-to-r from-white to-accent-50/20 rounded-xl border border-accent-200/30 shadow-sm">
                            <div className="text-sm font-semibold text-primary-800 min-w-0 truncate">
                              {service.isCustom ? (service.customTitle?.trim() || service.title) : service.title}
                            </div>
                            <div className="flex items-center gap-2 flex-shrink-0">
                              {service.hasQuantity && (
                                <>
                                  <input
                                    type="number"
                                    min={0.001}
                                    step="any"
                                    value={service.quantity}
                                    onChange={e => updateService(service.id, 'quantity', parseFloat(e.target.value) || 1)}
                                    className="w-14 px-2 py-1 text-xs border border-gray-200 rounded-lg focus:ring-2 focus:ring-accent-500/20"
                                    title="Quantity"
                                  />
                                  <span className="text-xs text-gray-400">×</span>
                                </>
                              )}
                              <input type="number" value={typeof service.customPrice === 'string' ? service.customPrice : service.price} onChange={e => updateService(service.id, 'customPrice', e.target.value)} className="w-16 px-2 py-1 text-xs border border-gray-200 rounded-lg focus:ring-2 focus:ring-accent-500/20" />
                              <span className="text-xs text-gray-500 tabular-nums">{companyCurrency}</span>
                              {service.hasDuration !== false && (
                                <DurationField
                                  variant="chip"
                                  value={Number(service.customDuration ?? service.duration_minutes) || 0}
                                  onChange={(m) => updateService(service.id, 'customDuration', m)}
                                  label={service.title}
                                />
                              )}
                              <button type="button" onClick={() => removeService(service.id)} className="p-1.5 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg"><XMarkIcon className="w-4 h-4" /></button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                    {services.length === 0 && selectedServices.length === 0 ? (
                      /* No catalog services yet — show inline create fields directly */
                      <div className="space-y-3">
                        {selectedClient && selectedClient.id > 0 && (
                          <div ref={serviceHistoryTriggerRef} className="flex justify-end">
                            <DashedPickerHistoryButton
                              onClick={() => setShowServiceHistory((v) => !v)}
                              active={showServiceHistory}
                              loading={pastJobsLoading}
                              label={t('app.createJob.pastJobs', 'Reuse past job services')}
                            />
                          </div>
                        )}
                      {svcEmptyStep === 'closed' ? (
                        <DashedPickerTrigger onClick={() => setSvcEmptyStep('prompt')}>
                          {t('app.createJob.addServices', 'Add services')}
                        </DashedPickerTrigger>
                      ) : svcEmptyStep === 'prompt' ? (
                        <div className="rounded-2xl border border-gray-200 bg-white px-5 py-6 text-center shadow-sm">
                          <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-accent-50">
                            <CubeIcon className="h-5 w-5 text-accent-600" />
                          </span>
                          <p className="mt-3 text-sm font-semibold text-gray-900">
                            {t('app.createJob.noServicesTitle', 'No services yet')}
                          </p>
                          <p className="mx-auto mt-1 max-w-xs text-xs leading-relaxed text-gray-500">
                            {t('app.createJob.noServicesBody', 'A service is what you charge for, like a window clean. Create one now and it is ready for next time.')}
                          </p>
                          <div className="mt-4 flex justify-center gap-2">
                            <button
                              type="button"
                              onClick={() => setSvcEmptyStep('closed')}
                              className="rounded-xl px-4 py-2.5 text-sm font-medium text-gray-600 hover:bg-gray-100"
                            >
                              {t('app.common.cancel', 'Cancel')}
                            </button>
                            <button
                              type="button"
                              onClick={() => { setInlineSvcSave(true); setSvcEmptyStep('form') }}
                              className="inline-flex items-center gap-1.5 rounded-xl bg-accent-500 px-4 py-2.5 text-sm font-semibold text-white shadow-sm shadow-accent-500/25 hover:bg-accent-600"
                            >
                              <PlusIcon className="h-4 w-4" />
                              {t('app.createJob.createService', 'Create service')}
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
                          <div className="flex items-center justify-between px-4 pt-4">
                            <p className="text-sm font-semibold text-gray-900">{t('app.inlineService.title', 'New service')}</p>
                            <button
                              type="button"
                              onClick={() => { setSvcEmptyStep('closed'); setInlineSvcError('') }}
                              className="-mr-1.5 rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-600"
                              aria-label={t('app.common.cancel', 'Cancel')}
                            >
                              <XMarkIcon className="h-4 w-4" />
                            </button>
                          </div>
                          <div className="space-y-3.5 px-4 pb-4 pt-3">
                            {inlineSvcError && (
                              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{inlineSvcError}</div>
                            )}
                            <label className="block">
                              <span className="mb-1.5 block text-xs font-medium text-gray-500">{t('app.inlineService.name', 'Name')}</span>
                              <input
                                type="text"
                                value={inlineSvcTitle}
                                onChange={e => { setInlineSvcTitle(e.target.value); if (inlineSvcError) setInlineSvcError('') }}
                                placeholder={t('app.services.placeholderTitle', 'e.g. Window Cleaning')}
                                className="w-full rounded-xl border border-gray-200 bg-white px-3.5 py-2.5 text-base text-gray-900 placeholder-gray-400 focus:border-accent-500 focus:outline-none focus:ring-2 focus:ring-accent-500/20 sm:text-sm"
                                autoFocus
                              />
                            </label>
                            <div className="grid grid-cols-2 gap-3">
                              <label className="block">
                                <span className="mb-1.5 block text-xs font-medium text-gray-500">{t('app.subscription.price', 'Price')}</span>
                                <span className="relative block">
                                  <input
                                    type="text"
                                    inputMode="decimal"
                                    value={inlineSvcPrice}
                                    onChange={e => setInlineSvcPrice(e.target.value.replace(/[^\d.,]/g, ''))}
                                    placeholder="0"
                                    className="w-full rounded-xl border border-gray-200 bg-white py-2.5 pl-3.5 pr-12 text-base tabular-nums text-gray-900 placeholder-gray-400 focus:border-accent-500 focus:outline-none focus:ring-2 focus:ring-accent-500/20 sm:text-sm"
                                  />
                                  <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-medium text-gray-400">{companyCurrency}</span>
                                </span>
                              </label>
                              <label className="block">
                                <span className="mb-1.5 block text-xs font-medium text-gray-500">{t('app.createJob.duration', 'Duration')}</span>
                                <DurationField
                                  value={parseInt(inlineSvcDuration, 10) || 0}
                                  onChange={(m) => setInlineSvcDuration(m ? String(m) : '')}
                                  label={t('app.createJob.duration', 'Duration')}
                                />
                              </label>
                            </div>
                            <button
                              type="button"
                              role="switch"
                              aria-checked={inlineSvcSave}
                              onClick={() => setInlineSvcSave(v => !v)}
                              className="flex w-full items-center gap-3 rounded-xl bg-gray-50 px-3.5 py-3 text-left"
                            >
                              <span className="min-w-0 flex-1">
                                <span className="block text-sm font-semibold text-gray-900">{t('app.createJob.saveServiceTitle', 'Save to my services')}</span>
                                <span className="block text-xs text-gray-500">
                                  {inlineSvcSave
                                    ? t('app.createJob.saveServiceOn', 'Ready to pick on any job')
                                    : t('app.createJob.saveServiceOff', 'Only used on this job')}
                                </span>
                              </span>
                              <span className={`relative h-6 w-10 flex-shrink-0 rounded-full transition-colors ${inlineSvcSave ? 'bg-accent-500' : 'bg-gray-300'}`}>
                                <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${inlineSvcSave ? 'translate-x-[18px]' : 'translate-x-0.5'}`} />
                              </span>
                            </button>
                          </div>
                          <div className="flex gap-2 border-t border-gray-100 bg-gray-50/70 px-4 py-3">
                            <button
                              type="button"
                              onClick={() => { setSvcEmptyStep('closed'); setInlineSvcError('') }}
                              className="rounded-xl px-4 py-2.5 text-sm font-medium text-gray-600 hover:bg-gray-100"
                            >
                              {t('app.common.cancel', 'Cancel')}
                            </button>
                            <button
                              type="button"
                              onClick={() => void submitInlineService()}
                              disabled={inlineSvcBusy || !inlineSvcTitle.trim()}
                              className="flex-1 rounded-xl bg-accent-500 py-2.5 text-sm font-semibold text-white shadow-sm shadow-accent-500/25 transition-colors hover:bg-accent-600 disabled:opacity-40"
                            >
                              {inlineSvcBusy
                                ? t('app.services.adding', 'Adding...')
                                : t('app.inlineService.addService', 'Add service')}
                            </button>
                          </div>
                        </div>
                      )}
                      </div>
                    ) : (
                      /* Has catalog services (or already picked one) — show normal search picker */
                      <>
                        <div className="relative" ref={serviceHistoryTriggerRef}>
                          <div className="relative dropdown-container" ref={serviceDropdownTriggerRef}>
                            {showServiceDropdown || serviceSearch ? (
                              <input
                                ref={serviceSearchInputRef}
                                type="text"
                                value={serviceSearch}
                                onChange={e => { setServiceSearch(e.target.value); setShowServiceDropdown(true) }}
                                onFocus={() => {
                                  setShowServiceDropdown(true)
                                  if (serviceDropdownTriggerRef.current) {
                                    scrollCreateJobSheetForKeyboard(createJobScrollRef.current, serviceDropdownTriggerRef.current)
                                  }
                                }}
                                placeholder={t('app.createJob.searchServices', 'Search for services...')}
                                className="w-full px-4 py-3.5 border border-gray-200 rounded-2xl focus:ring-2 focus:ring-accent-500/20 focus:border-accent-500 text-sm bg-white shadow-sm hover:border-gray-300"
                              />
                            ) : (
                              <DashedPickerTrigger
                                onClick={openServicePicker}
                                size={selectedServices.length > 0 ? 'md' : 'lg'}
                                trailing={
                                  selectedClient && selectedClient.id > 0 ? (
                                    <DashedPickerHistoryButton
                                      onClick={() => {
                                        setShowServiceHistory((v) => !v)
                                        setShowServiceDropdown(false)
                                      }}
                                      active={showServiceHistory}
                                      loading={pastJobsLoading}
                                      label={t('app.createJob.pastJobs', 'Reuse past job services')}
                                    />
                                  ) : undefined
                                }
                              >
                                {t('app.createJob.addServices', 'Add services')}
                              </DashedPickerTrigger>
                            )}
                          </div>
                        </div>
                        {typeof document !== 'undefined' && showServiceDropdown && serviceDropdownRect && createPortal(
                          <div
                            className="dropdown-container bg-white border border-gray-200 rounded-2xl shadow-2xl overflow-y-auto"
                            style={{ position: 'fixed', zIndex: 9999, ...getFixedDropdownPlacement(serviceDropdownRect) }}
                          >
                            {services.filter(s => s.title.toLowerCase().includes(serviceSearch.toLowerCase()) && !selectedServices.find(x => x.id === s.id)).map((service) => {
                              const meta = Array.isArray(service.group_meta_fields) ? service.group_meta_fields : ['price', 'duration']
                              const bits = [formatMoney(Number(service.price) || 0, companyCountryCode)]
                              if (meta.includes('quantity')) bits.push(`qty ${service.default_quantity ?? 1}`)
                              if (meta.includes('duration') && Number(service.duration_minutes) > 0) {
                                bits.push(`${service.duration_minutes} ${t('app.createJob.minutesUnit', 'min')}`)
                              }
                              return (
                              <button key={service.id} type="button" onClick={() => addService(service)} className="w-full px-4 py-3 text-left hover:bg-accent-50/50 border-b border-gray-100">
                                <div className="text-sm font-semibold text-primary-800">{service.title}</div>
                                <div className="text-xs text-gray-500">
                                  {service.group_name ? `${service.group_name} · ` : ''}{bits.join(' · ')}
                                </div>
                              </button>
                              )
                            })}
                            <button
                              type="button"
                              onClick={openServiceCreateSheet}
                              className="w-full px-4 py-3 text-left hover:bg-accent-50 border-t border-gray-200 bg-gray-50 sticky bottom-0"
                            >
                              <div className="text-sm font-semibold text-accent-600 flex items-center gap-2">
                                <PlusIcon className="w-4 h-4" />
                                {t('app.inlineService.createNew', 'Create new service')}
                              </div>
                            </button>
                          </div>,
                          document.body
                        )}
                      </>
                    )}
                    {typeof document !== 'undefined' &&
                      showServiceHistory &&
                      serviceHistoryRect &&
                      createPortal(
                        <div
                          data-service-history-menu="1"
                          className="overflow-hidden rounded-2xl border border-gray-200/90 bg-white shadow-2xl shadow-gray-900/10"
                          style={{
                            position: 'fixed',
                            zIndex: 9999,
                            ...getFixedDropdownPlacement(serviceHistoryRect, 360),
                            maxHeight: 420,
                          }}
                        >
                          <div className="border-b border-gray-100 bg-gradient-to-br from-gray-50 via-white to-accent-50/30 px-4 py-3">
                            <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-gray-400">
                              {t('app.createJob.pastJobsEyebrow', 'From earlier jobs')}
                            </p>
                            <p className="mt-0.5 text-sm font-semibold text-gray-900">
                              {t('app.createJob.pastJobsTitle', 'Copy services from a past visit')}
                            </p>
                          </div>
                          <div className="max-h-[340px] overflow-y-auto p-2">
                            {pastJobsLoading ? (
                              <div className="px-3 py-8 text-center text-sm text-gray-400">
                                {t('app.common.loading', 'Loading...')}
                              </div>
                            ) : recentClientJobs.length === 0 ? (
                              <div className="px-3 py-8 text-center text-sm text-gray-500">
                                {t('app.createJob.pastJobsEmpty', 'No earlier jobs with services for this client yet.')}
                              </div>
                            ) : (
                              recentClientJobs.map((job) => {
                                const jobServices = job.services || []
                                const total = Number(job.total_price) || jobServices.reduce((sum, s) => {
                                  const q = Number(s.quantity) > 0 ? Number(s.quantity) : 1
                                  return sum + (Number(s.price) || 0) * q
                                }, 0)
                                return (
                                  <button
                                    key={job.id}
                                    type="button"
                                    onClick={() => applyPastJobServices(job)}
                                    className="group mb-1.5 w-full rounded-xl border border-transparent bg-white px-3 py-3 text-left transition-all hover:border-accent-200 hover:bg-accent-50/40 last:mb-0"
                                  >
                                    <div className="flex items-start justify-between gap-3">
                                      <div className="min-w-0">
                                        <p className="text-sm font-semibold text-gray-900">
                                          {formatPastJobDate(job) || t('app.createJob.pastJobNoDate', 'Earlier job')}
                                        </p>
                                        <ul className="mt-1.5 space-y-1">
                                          {jobServices.slice(0, 4).map((s, i) => {
                                            const title = s.service_title || s.title || s.custom_title || 'Service'
                                            const qty = Number(s.quantity) > 0 ? Number(s.quantity) : 1
                                            const price = Number(s.price) || 0
                                            return (
                                              <li key={`${job.id}-${i}`} className="flex items-baseline justify-between gap-3 text-xs text-gray-600">
                                                <span className="min-w-0 truncate">
                                                  {qty !== 1 ? <span className="text-gray-400">{qty} × </span> : null}
                                                  {title}
                                                </span>
                                                <span className="flex-none tabular-nums text-gray-500">
                                                  {formatMoney(price * qty, companyCountryCode)}
                                                </span>
                                              </li>
                                            )
                                          })}
                                          {jobServices.length > 4 && (
                                            <li className="text-[11px] text-gray-400">
                                              +{jobServices.length - 4} {t('app.createJob.moreServices', 'more')}
                                            </li>
                                          )}
                                        </ul>
                                      </div>
                                      <div className="flex-none text-right">
                                        <p className="text-sm font-bold tabular-nums text-gray-900">
                                          {formatMoney(total, companyCountryCode)}
                                        </p>
                                        <p className="mt-1 text-[10px] font-semibold uppercase tracking-wide text-accent-600 opacity-0 transition-opacity group-hover:opacity-100">
                                          {t('app.createJob.useThese', 'Use these')}
                                        </p>
                                      </div>
                                    </div>
                                  </button>
                                )
                              })
                            )}
                          </div>
                        </div>,
                        document.body
                      )}
              </div>
              </div>

              {/* Date + optional Make recurring — one-time jobs only */}
              {!isSubscriptionFlow && (
              <div className="hidden flex-shrink-0 px-6 py-4 border-t border-gray-200/80 bg-gray-50/40 sm:block">
                <div className="flex items-stretch gap-2.5">
                  <div className="flex-1 min-w-0">
                {lockSchedule ? (
                  <div className="flex items-center gap-3 bg-gray-50 rounded-xl border border-gray-200 p-3.5 h-full">
                    <div className="w-10 h-10 rounded-xl bg-gray-100 border border-gray-200 flex items-center justify-center flex-shrink-0">
                      <CalendarDaysIcon className="w-5 h-5 text-gray-500" />
                    </div>
                    <div className="flex-1 min-w-0">
                      {jobDateOnly && jobDateDisplay ? (
                        <>
                          <div className="text-sm font-semibold text-gray-900">{jobDateDisplay.primary}</div>
                          <div className="text-xs text-gray-500 mt-0.5">{jobDateDisplay.secondary}</div>
                        </>
                      ) : (
                        <>
                          <div className="text-sm font-semibold text-gray-500">
                            {t('app.routePlanner.anyDate', 'Any')}
                          </div>
                          <div className="text-xs text-gray-400 mt-0.5">
                            {t('app.createJob.lockedToRoute', 'Locked to this route')}
                          </div>
                        </>
                      )}
                    </div>
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 flex-shrink-0">
                      {t('app.createJob.locked', 'Locked')}
                    </div>
                  </div>
                ) : jobDateOnly && jobDateDisplay ? (
                  <button
                    type="button"
                    onClick={openDatePicker}
                    className="flex w-full items-center gap-3 bg-white rounded-xl border border-gray-200/80 p-3.5 shadow-sm h-full text-left hover:border-gray-300 transition-colors"
                  >
                    <div className="w-10 h-10 rounded-xl bg-accent-50 border border-accent-100 flex items-center justify-center flex-shrink-0">
                      <CalendarDaysIcon className="w-5 h-5 text-accent-600" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-semibold text-gray-900">{jobDateDisplay.primary}</div>
                      <div className="text-xs text-gray-500 mt-0.5">{jobDateDisplay.secondary}</div>
                    </div>
                    <span
                      role="button"
                      tabIndex={0}
                      onClick={(e) => {
                        e.stopPropagation()
                        setJobDate('')
                        requestAnimationFrame(openDatePicker)
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault()
                          e.stopPropagation()
                          setJobDate('')
                          requestAnimationFrame(openDatePicker)
                        }
                      }}
                      className="text-gray-400 hover:text-gray-600 p-1.5 rounded-lg hover:bg-gray-100 flex-shrink-0"
                      aria-label={t('app.createJob.clearDate', 'Clear date')}
                    >
                      <XMarkIcon className="w-4 h-4" />
                    </span>
                  </button>
                ) : (
                  <DashedPickerTrigger onClick={openDatePicker}>
                    {t('app.createJob.selectDate', 'Select date')}
                  </DashedPickerTrigger>
                )}
                  </div>
                  {!lockSchedule && (
                    <button
                      type="button"
                      onClick={openRecurringSlide}
                      disabled={!canOpenRecurringSlide || isSubmitting}
                      title={
                        canOpenRecurringSlide
                          ? t('app.createJob.makeRecurring', 'Make recurring')
                          : t('app.createJob.makeRecurringNeedDetails', 'Add a client and service first')
                      }
                      className="flex-shrink-0 inline-flex flex-col items-center justify-center gap-1 px-3.5 min-w-[5.5rem] rounded-xl border border-gray-200 bg-white text-primary-800 hover:bg-primary-50 hover:border-primary-200 disabled:opacity-40 disabled:cursor-not-allowed transition-all duration-200 shadow-sm"
                    >
                      <ArrowPathIcon className="w-[18px] h-[18px]" />
                      <span className="text-[11px] font-semibold leading-tight text-center">
                        {t('app.createJob.makeRecurringShort', 'Recurring')}
                      </span>
                    </button>
                  )}
                </div>
              </div>
              )}
                </div>

                {/* ── Slide 2: recurring schedule ── */}
                <div className="w-1/2 h-full min-h-0 flex flex-col overflow-hidden">
                  <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 pt-5 pb-6 sm:px-6 space-y-4">
                    <SchedulePanel
                      variant="job"
                      effectiveStartingDate={effectiveStartingDate}
                      firstVisitYmd={firstVisitYmd}
                      startAsap={startAsap}
                      onStartAsapChange={setStartAsap}
                      customStartingDate={customStartingDate}
                      onCustomStartingDateChange={setCustomStartingDate}
                      recurrenceType={recurrenceType}
                      onRecurrenceTypeChange={setRecurrenceType}
                      dayOfWeek={dayOfWeek}
                      onDayOfWeekChange={setDayOfWeek}
                      intervalWeeks={intervalWeeks}
                      onIntervalWeeksChange={(n) => { setIntervalWeeks(n); setIntervalValue(n) }}
                      customInterval={customInterval}
                      onCustomIntervalChange={setCustomInterval}
                      dayOfMonth={dayOfMonth}
                      onDayOfMonthChange={setDayOfMonth}
                      intervalMonths={intervalMonths}
                      onIntervalMonthsChange={(n) => { setIntervalMonths(n); setIntervalValue(n) }}
                      pricePerVisit={pricePerVisit}
                      durationPerVisit={durationPerVisit}
                      visitsPerYear={visitsPerYear}
                      revenuePerYear={revenuePerYear}
                      countryCode={companyCountryCode}
                      forecastTitle={
                        selectedServices
                          .map((s) => (s.customTitle || s.title || '').trim())
                          .filter(Boolean)
                          .join(', ') ||
                        (isSubscriptionFlow
                          ? t('app.subscription.newSubscription', 'New subscription')
                          : t('app.createJob.untitledJob', 'Untitled job'))
                      }
                      forecastTimeFrom={jobTimeFrom}
                      forecastTimeTo={jobTimeTo}
                      forecastUser={
                        selectedUserId
                          ? users.find((u) => u.id === selectedUserId) ?? null
                          : null
                      }
                    />
                  </div>
                </div>
              </div>
            </div>

            <div className="flex-shrink-0 border-t border-gray-100 bg-white shadow-[0_-8px_24px_rgba(15,23,42,0.05)] sm:shadow-none">
            {!isSubscriptionFlow && (
              <input
                ref={jobDateInputRef}
                type="date"
                value={jobDateOnly}
                onChange={(e) => setJobDate(e.target.value)}
                className="sr-only"
                tabIndex={-1}
                aria-hidden
              />
            )}
            <div className="flex flex-col gap-2 px-4 pt-3 pb-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3 sm:px-6 sm:py-4">
              {/* Phones: date + extras + save in one compact block */}
              {!isSubscriptionFlow && !onScheduleSlide && (
                <div className="flex min-w-0 items-center gap-3 sm:hidden">
                  {lockSchedule ? (
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                      <CalendarDaysIcon className="h-5 w-5 flex-shrink-0 text-gray-400" />
                      <span className="min-w-0 truncate text-[15px] font-semibold text-gray-600">
                        {jobDateDisplay ? jobDateDisplay.primary : t('app.routePlanner.anyDate', 'Any')}
                      </span>
                      <span className="flex-shrink-0 text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                        {t('app.createJob.locked', 'Locked')}
                      </span>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={openDatePicker}
                      className="flex min-w-0 flex-1 items-center gap-2 py-1 text-left"
                    >
                      <CalendarDaysIcon className={`h-5 w-5 flex-shrink-0 ${jobDateOnly ? 'text-accent-600' : 'text-gray-400'}`} />
                      {jobDateOnly && jobDateDisplay ? (
                        <span className="min-w-0 truncate text-[15px] font-semibold text-gray-900">
                          {jobDateDisplay.primary}
                          <span className="ml-1.5 text-[13px] font-medium text-gray-500">{jobDateDisplay.secondary}</span>
                        </span>
                      ) : (
                        <span className="text-[15px] font-semibold text-gray-500">{t('app.createJob.selectDate', 'Select date')}</span>
                      )}
                    </button>
                  )}
                  {!lockSchedule && (
                    <button
                      type="button"
                      onClick={openRecurringSlide}
                      disabled={!canOpenRecurringSlide || isSubmitting}
                      className="inline-flex flex-shrink-0 items-center gap-1 py-1 text-[13px] font-semibold text-primary-700 disabled:opacity-40"
                    >
                      <ArrowPathIcon className="h-4 w-4" />
                      {t('app.createJob.makeRecurringShort', 'Recurring')}
                    </button>
                  )}
                </div>
              )}
              <JobFormAttachmentBar
                assignEmployeeShort={t('app.createJob.employeeShort', 'Employee')}
                addTimeShort={t('app.createJob.timeShort', 'Time')}
                addNoteShort={t('app.createJob.noteShort', 'Note')}
                users={users}
                selectedUserId={selectedUserId}
                lockEmployee={lockSchedule}
                anyEmployeeLabel={t('app.routePlanner.anyEmployee', 'Any')}
                onEmployeeClick={() => {
                  if (lockSchedule) return
                  if (!selectedUserId || users.length > 1) setShowUserDropdown((v) => !v)
                }}
                onClearEmployee={() => {
                  if (lockSchedule) return
                  setSelectedUserId(null)
                }}
                userTriggerRef={userDropdownTriggerRef}
                jobTimeFrom={jobTimeFrom}
                jobTimeTo={jobTimeTo}
                onTimeClick={() => {
                  setPendingTimeFrom(jobTimeFrom)
                  setPendingTimeTo(jobTimeTo)
                  setIsTimeRangeMode(!!jobTimeTo)
                  setShowTimeModal(true)
                }}
                onClearTime={() => { setJobTimeFrom(''); setJobTimeTo('') }}
                jobNote={jobNote}
                onNoteClick={() => setShowNoteInput(true)}
                onClearNote={() => { setJobNote(''); setShowNoteInput(false) }}
                assignEmployeeLabel={t('app.createJob.assignEmployee', 'Assign employee')}
                addTimeLabel={t('app.createJob.addTime', 'Add time')}
                addNoteLabel={t('app.createJob.addNote', 'Add note')}
              />
              <div className="mt-1 flex items-center gap-2 sm:mt-0 sm:flex-shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    if (isSubscriptionFlow && !onScheduleSlide) {
                      openRecurringSlide()
                      return
                    }
                    void handleSubmitJob()
                  }}
                  disabled={
                    onScheduleSlide
                      ? (
                          (!selectedClient && !isAddingNewClient)
                          || selectedServices.length === 0
                          || !(startAsap ? !!firstVisitYmd : !!customStartingDate.trim())
                          || isSubmitting
                        )
                      : isSubscriptionFlow
                        ? (!canOpenRecurringSlide || isSubmitting)
                        : (
                            (!selectedClient && !isAddingNewClient)
                            || selectedServices.length === 0
                            || (!lockSchedule && (!selectedUserId || !jobDate))
                            || isSubmitting
                          )
                  }
                  className="w-full sm:w-auto flex-shrink-0 px-8 py-3.5 sm:py-3 bg-accent-500 text-white text-[15px] sm:text-sm font-semibold rounded-2xl sm:rounded-xl hover:bg-accent-600 disabled:opacity-40 disabled:cursor-not-allowed transition-all duration-200 shadow-lg shadow-accent-500/20"
                >
                  {isSubmitting
                    ? (onScheduleSlide
                        ? t('app.subscription.creating', 'Creating...')
                        : t('app.jobs.create.creating'))
                    : onScheduleSlide
                      ? (isSubscriptionFlow
                          ? t('app.subscription.create', 'Create subscription')
                          : t('app.createJob.createRecurring', 'Create recurring'))
                      : isSubscriptionFlow
                        ? t('app.createJob.continueToSchedule', 'Continue')
                        : t('app.jobs.create.createJob')}
                </button>
              </div>
            </div>
            </div>
          </div>
        </div>
        {typeof document !== 'undefined' && showUserDropdown && userDropdownRect && createPortal(
          <div
            className="dropdown-container bg-white border border-gray-200 rounded-2xl shadow-2xl min-w-[220px] max-h-60 overflow-y-auto"
            style={{
              position: 'fixed',
              left: userDropdownRect.left,
              bottom: window.innerHeight - userDropdownRect.top + 6,
              zIndex: 9999,
            }}
          >
            {users.map((u) => (
              <button
                key={u.id}
                type="button"
                onClick={() => { setSelectedUserId(u.id); setShowUserDropdown(false) }}
                className="w-full px-4 py-3 text-left hover:bg-accent-50/50 transition-colors flex items-center gap-3 border-b border-gray-100 last:border-b-0"
              >
                <div className="w-8 h-8 rounded-full bg-gradient-to-br from-accent-500 to-accent-600 flex items-center justify-center text-white text-xs font-semibold">
                  {u.first_name?.[0]}{u.last_name?.[0]}
                </div>
                <div className="text-sm font-semibold text-primary-800">{u.first_name} {u.last_name}</div>
              </button>
            ))}
          </div>,
          document.body
        )}
        {/* Time modal — portal so it escapes the backdrop's onClick and the card's CSS transform stacking context */}
        {typeof document !== 'undefined' && createPortal(
          <ConfirmModal isOpen={showTimeModal} onClose={() => setShowTimeModal(false)} onConfirm={() => { setJobTimeFrom(pendingTimeFrom); setJobTimeTo(isTimeRangeMode ? pendingTimeTo : ''); setShowTimeModal(false) }} title={t('app.createJob.setTime', 'Set Time')} description={t('app.createJob.setTimeDesc', 'Set the scheduled time for this job')} confirmLabel={t('app.createJob.saveTime', 'Save Time')}>
            <div className="space-y-3">
              <div className="flex items-center space-x-1 bg-gray-100 rounded p-0.5">
                <button type="button" onClick={() => { setIsTimeRangeMode(false); setPendingTimeTo('') }} className={`flex-1 py-1.5 px-2 text-xs font-medium rounded ${!isTimeRangeMode ? 'bg-white text-gray-900' : 'text-gray-600 hover:text-gray-900'}`}>{t('app.createJob.singleTime', 'Single Time')}</button>
                <button type="button" onClick={() => { setIsTimeRangeMode(true); if (!pendingTimeTo && pendingTimeFrom) setPendingTimeTo(pendingTimeFrom) }} className={`flex-1 py-1.5 px-2 text-xs font-medium rounded ${isTimeRangeMode ? 'bg-white text-gray-900' : 'text-gray-600 hover:text-gray-900'}`}>{t('app.createJob.timeRange', 'Time Range')}</button>
              </div>
            {!isTimeRangeMode ? (
              <TimePicker label={t('app.createJob.timeLabel', 'Time')} value={pendingTimeFrom} onChange={setPendingTimeFrom} placeholder={t('app.createJob.timeExample', 'e.g. 09:00')} />
            ) : (
              <div className="space-y-3">
                <TimePicker label={t('app.createJob.fromLabel', 'From')} value={pendingTimeFrom} onChange={setPendingTimeFrom} placeholder={t('app.createJob.timeExample', 'e.g. 09:00')} />
                <TimePicker label={t('app.createJob.toLabel', 'To')} value={pendingTimeTo} onChange={setPendingTimeTo} disabled={!pendingTimeFrom} minTime={pendingTimeFrom} placeholder={t('app.createJob.timeExampleEnd', 'e.g. 17:00')} />
              </div>
            )}
              <div className="pt-3 border-t border-gray-100"><button type="button" onClick={() => { setPendingTimeFrom(''); setPendingTimeTo(''); setShowTimeModal(false) }} className="w-full py-2 px-3 text-xs font-medium text-gray-600 hover:text-gray-900 rounded hover:bg-gray-100">{t('app.createJob.clear', 'Clear')}</button></div>
            </div>
          </ConfirmModal>
        , document.body)}
        {/* Note modal — also via portal for the same reason */}
        {typeof document !== 'undefined' && createPortal(
          <ConfirmModal isOpen={showNoteInput} onClose={() => setShowNoteInput(false)} onConfirm={() => setShowNoteInput(false)} title={t('app.createJob.addNote', 'Add Note')} description={t('app.createJob.addNoteDesc', 'Add a note to this job')} confirmLabel={t('app.createJob.saveNote', 'Save Note')} enableNotification={false}>
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-primary-700 mb-2">{t('app.createJob.note', 'Note')}</label>
                <textarea value={jobNote} onChange={e => setJobNote(e.target.value)} placeholder={t('app.createJob.notePlaceholder', 'Enter a note for this job...')} rows={5} className="w-full px-4 py-3 border border-gray-200 rounded-xl focus:ring-2 focus:ring-accent-500/20 focus:border-accent-500 text-sm resize-none bg-white shadow-sm" />
              </div>
              <ClientStandardNotesPicker
                clientId={selectedClient?.id}
                loading={clientStandardNotesLoading}
                error={clientStandardNotesError}
                notes={clientStandardNotes}
                onUse={applyClientStandardNote}
                t={t}
              />
            </div>
          </ConfirmModal>
        , document.body)}
        <InlineServiceCreateSheet
          isOpen={showServiceCreateSheet}
          scope="job"
          onClose={() => setShowServiceCreateSheet(false)}
          onComplete={handleInlineServiceCreated}
        />
      </>
    )
  }

  return (
    <>
      <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-40 animate-fadeIn" onClick={onClose} />
      <div className="fixed right-0 top-0 h-full w-[520px] bg-white shadow-2xl z-50 flex flex-col animate-slideInRight">
        <div className="relative bg-gradient-to-r from-gray-50 to-white border-b border-gray-200 px-6 py-5">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold text-gray-900">{t('app.createJob.title', 'Create New Job')}</h2>
          <button
            onClick={onClose}
              className="w-9 h-9 bg-white rounded-lg flex items-center justify-center hover:bg-gray-100 transition-all duration-200 ease-out shadow-sm border border-gray-200 hover:shadow-md"
          >
              <XMarkIcon className="w-5 h-5 text-gray-600" />
          </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-1">
          {/* Client Section */}
          <div>
            {/* Summary view when client is selected or new client is being added */}
            {(selectedClient || (isAddingNewClient && newClientData.name.trim())) && !expandedSections.client && (
                <button
                type="button"
                onClick={() => !lockClient && toggleSection('client')}
                className={`w-full flex items-center justify-between py-3 px-2 transition-colors duration-150 ease-out rounded ${lockClient ? 'cursor-default' : 'hover:bg-gray-50'}`}
              >
                <div className="flex-1 min-w-0 text-left">
                  <div className="text-sm font-medium text-gray-900 truncate">
                    {selectedClient
                      ? (selectedClient.client_type === 'company'
                          ? selectedClient.name
                          : `${selectedClient.name}${selectedClient.last_name ? ` ${selectedClient.last_name}` : ''}`.trim()
                        )
                      : (newClientData.client_type === 'company'
                          ? newClientData.name
                          : `${newClientData.name}${newClientData.last_name ? ` ${newClientData.last_name}` : ''}`.trim()
                        )
                    }
                  </div>
                  <div className="text-xs text-gray-500 truncate mt-0.5">
                    {selectedClient
                      ? (selectedClient.address ? `${selectedClient.address}, ${selectedClient.city}` : t('app.createJob.noAddress', 'No address'))
                      : (newClientData.address ? `${newClientData.address}, ${newClientData.city}` : t('app.createJob.noAddress', 'No address'))
                    }
                  </div>
                </div>
                {!lockClient && (
                  <svg className="w-4 h-4 text-gray-400 ml-2 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                  </svg>
                )}
                </button>
              )}
              
            {/* Expanded view — hidden when client is locked */}
            {expandedSections.client && !lockClient && (
              <div>
                <div className="py-3 space-y-4 animate-slideDown">
                  {selectedClient ? (
                    <div className="space-y-4">
                      <div className="flex items-center justify-between pb-2 border-b border-gray-100">
                      <h3 className="text-sm font-medium text-gray-900">{t('app.createJob.clientInformation', 'Client Information')}</h3>
                        <div className="flex items-center space-x-2">
                          <button
                            onClick={() => {
                              if (!isEditingClient) {
                                // Entering edit mode - populate with current client data
                                setEditingClientData({
                                  client_type: selectedClient.client_type || 'person',
                                  name: selectedClient.name || '',
                                  last_name: selectedClient.last_name || '',
                                  company_number: selectedClient.company_number || '',
                                  address: selectedClient.address || '',
                                  zip_code: selectedClient.zip_code || '',
                                  city: selectedClient.city || '',
                                  email: selectedClient.email || '',
                                  phone: selectedClient.phone || ''
                                });
                              }
                              setIsEditingClient(!isEditingClient);
                            }}
                            className="text-xs text-blue-600 hover:text-blue-700 transition-colors duration-150 ease-out"
                          >
                            {isEditingClient ? t('app.common.cancel') : t('settings.user.edit', 'Edit')}
                          </button>
                          <button
                            onClick={() => { setSelectedClient(null); setClientSearch(''); setIsEditingClient(false) }}
                            className="text-gray-400 hover:text-gray-600 transition-colors duration-150 ease-out p-1 rounded hover:bg-gray-100"
                          >
                            <XMarkIcon className="w-4 h-4" />
                          </button>
                        </div>
            </div>
                      {/* Client Type Selector (only in edit mode) */}
                      {isEditingClient && (
                        <div>
                          <label className="block text-xs text-gray-500 mb-1.5">{t('app.createJob.clientType', 'Client Type')}</label>
                          <div className="flex bg-gray-100 rounded p-0.5">
                            <button
                              type="button"
                              onClick={() => setEditingClientData({ ...editingClientData, client_type: 'person' })}
                              className={`flex-1 py-1.5 px-3 text-xs font-medium rounded transition-colors duration-150 ease-out ${
                                editingClientData.client_type === 'person' ? 'bg-white text-gray-900' : 'text-gray-600 hover:text-gray-900'
                              }`}
                            >
                              {t('app.createJob.privatePerson', 'Private Person')}
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingClientData({ ...editingClientData, client_type: 'company' })}
                              className={`flex-1 py-1.5 px-3 text-xs font-medium rounded transition-colors duration-150 ease-out ${
                                editingClientData.client_type === 'company' ? 'bg-white text-gray-900' : 'text-gray-600 hover:text-gray-900'
                              }`}
                            >
                              {t('app.createJob.company', 'Company')}
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Company fields (only show when editing and it's a company) */}
                      {isEditingClient && editingClientData.client_type === 'company' && (
                        <div className="space-y-3">
                          <div>
                            <label className="block text-xs text-gray-500 mb-1.5">{t('app.createJob.companyName', 'Company Name')}</label>
                            <input
                              type="text"
                              value={editingClientData.name}
                              onChange={(e) => setEditingClientData({ ...editingClientData, name: e.target.value })}
                              className="w-full px-3 py-2 border border-gray-200 rounded focus:ring-1 focus:ring-blue-500 focus:border-blue-500 transition-all duration-150 ease-out text-sm bg-white"
                            />
                          </div>
                          <div>
                            <label className="block text-xs text-gray-500 mb-1.5">{t('app.createJob.companyNumber', 'Company Number')}</label>
                            <input
                              type="text"
                              value={editingClientData.company_number}
                              onChange={(e) => setEditingClientData({ ...editingClientData, company_number: e.target.value })}
                              className="w-full px-3 py-2 border border-gray-200 rounded focus:ring-1 focus:ring-blue-500 focus:border-blue-500 transition-all duration-150 ease-out text-sm bg-white"
                            />
                          </div>
                        </div>
                      )}

                      {/* Person fields (only show when editing and it's a person) */}
                      {isEditingClient && editingClientData.client_type === 'person' && (
                        <div className="grid grid-cols-2 gap-3">
                          <div>
                            <label className="block text-xs text-gray-500 mb-1.5">{t('settings.user.firstName')}</label>
                            <input
                              type="text"
                              value={editingClientData.name}
                              onChange={(e) => setEditingClientData({ ...editingClientData, name: e.target.value })}
                              className="w-full px-3 py-2 border border-gray-200 rounded focus:ring-1 focus:ring-blue-500 focus:border-blue-500 transition-all duration-150 ease-out text-sm bg-white"
                            />
                          </div>
                          <div>
                            <label className="block text-xs text-gray-500 mb-1.5">{t('settings.user.lastName')}</label>
                            <input
                              type="text"
                              value={editingClientData.last_name}
                              onChange={(e) => setEditingClientData({ ...editingClientData, last_name: e.target.value })}
                              className="w-full px-3 py-2 border border-gray-200 rounded focus:ring-1 focus:ring-blue-500 focus:border-blue-500 transition-all duration-150 ease-out text-sm bg-white"
                            />
                          </div>
                        </div>
                      )}

                      {/* Display fields (non-editable view) */}
                      {!isEditingClient && (
                        <>
                          {selectedClient.client_type === 'company' ? (
                            <div className="space-y-2">
                              <div className="text-sm font-medium text-gray-900">{selectedClient.name}</div>
                              {selectedClient.company_number && (
                                <div className="text-xs text-gray-500">CVR: {selectedClient.company_number}</div>
                              )}
                            </div>
                          ) : (
                            <div className="text-sm font-medium text-gray-900">
                              {selectedClient.name}{selectedClient.last_name ? ` ${selectedClient.last_name}` : ''}
                            </div>
                          )}
                        </>
                      )}

                      {/* Address fields (show in both view and edit modes) */}
                      <div>
                        <label className="block text-xs text-gray-500 mb-1.5">{t('app.createJob.address', 'Address')}</label>
                        <input
                          type="text"
                          value={isEditingClient ? editingClientData.address : (selectedClient.address || '')}
                          onChange={(e) => isEditingClient && setEditingClientData({ ...editingClientData, address: e.target.value })}
                          disabled={!isEditingClient}
                          className={`w-full px-3 py-2 border border-gray-200 rounded text-sm transition-all duration-150 ease-out ${
                            isEditingClient
                              ? 'focus:ring-1 focus:ring-blue-500 focus:border-blue-500 bg-white'
                              : 'bg-gray-50 text-gray-700 cursor-not-allowed'
                          }`}
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs text-gray-500 mb-1.5">{t('app.createJob.zipCode', 'Zip Code')}</label>
                          <input
                            type="text"
                            value={isEditingClient ? editingClientData.zip_code : (selectedClient.zip_code || '')}
                            onChange={(e) => isEditingClient && setEditingClientData({ ...editingClientData, zip_code: e.target.value })}
                            disabled={!isEditingClient}
                            className={`w-full px-3 py-2 border border-gray-200 rounded text-sm transition-all duration-150 ease-out ${
                              isEditingClient
                                ? 'focus:ring-1 focus:ring-blue-500 focus:border-blue-500 bg-white'
                                : 'bg-gray-50 text-gray-700 cursor-not-allowed'
                            }`}
                          />
                        </div>
                        <div>
                          <label className="block text-xs text-gray-500 mb-1.5">{t('app.createJob.city', 'City')}</label>
                          <input
                            type="text"
                            value={isEditingClient ? editingClientData.city : (selectedClient.city || '')}
                            onChange={(e) => isEditingClient && setEditingClientData({ ...editingClientData, city: e.target.value })}
                            disabled={!isEditingClient}
                            className={`w-full px-3 py-2 border border-gray-200 rounded text-sm transition-all duration-150 ease-out ${
                              isEditingClient
                                ? 'focus:ring-1 focus:ring-blue-500 focus:border-blue-500 bg-white'
                                : 'bg-gray-50 text-gray-700 cursor-not-allowed'
                            }`}
                          />
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs text-gray-500 mb-1.5">{t('settings.user.email')}</label>
                          <input
                            type="email"
                            value={isEditingClient ? editingClientData.email : (selectedClient.email || '')}
                            onChange={(e) => isEditingClient && setEditingClientData({ ...editingClientData, email: e.target.value })}
                            disabled={!isEditingClient}
                            className={`w-full px-3 py-2 border border-gray-200 rounded text-sm transition-all duration-150 ease-out ${
                              isEditingClient
                                ? 'focus:ring-1 focus:ring-blue-500 focus:border-blue-500 bg-white'
                                : 'bg-gray-50 text-gray-700 cursor-not-allowed'
                            }`}
                          />
                        </div>
                        <div>
                          <label className="block text-xs text-gray-500 mb-1.5">{t('app.createJob.phone', 'Phone')}</label>
                          <input
                            type="tel"
                            value={isEditingClient ? editingClientData.phone : (selectedClient.phone || '')}
                            onChange={(e) => isEditingClient && setEditingClientData({ ...editingClientData, phone: e.target.value })}
                            disabled={!isEditingClient}
                            className={`w-full px-3 py-2 border border-gray-200 rounded text-sm transition-all duration-150 ease-out ${
                              isEditingClient
                                ? 'focus:ring-1 focus:ring-blue-500 focus:border-blue-500 bg-white'
                                : 'bg-gray-50 text-gray-700 cursor-not-allowed'
                            }`}
                          />
                        </div>
                      </div>

                      {isEditingClient && (
                        <div className="pt-2">
                          <button
                            type="button"
                            onClick={async () => {
                              // Save the edited client
                              try {
                                const token = localStorage.getItem('token')
                                const response = await fetch(apiUrl(`/clients/${selectedClient.id}`), {
                                  method: 'PUT',
                                  headers: {
                                    'Content-Type': 'application/json',
                                    'Authorization': `Bearer ${token}`
                                  },
                                  body: JSON.stringify({
                                    client_type: editingClientData.client_type,
                                    name: editingClientData.name,
                                    last_name: editingClientData.last_name,
                                    company_number: editingClientData.company_number || null,
                                    address: editingClientData.address || null,
                                    zip_code: editingClientData.zip_code || null,
                                    city: editingClientData.city || null,
                                    email: editingClientData.email || null,
                                    phone: editingClientData.phone || null,
                                  })
                                })

                                const data = await response.json()

                                if (response.ok) {
                                  // Update the selected client with new data
                                  setSelectedClient(data.client)
                                  setIsEditingClient(false)
                                  // Move to next step (services)
                                  setExpandedSections({ client: false, job: true, schedule: false, recurring: false })
                                } else {
                                  console.error('Failed to update client:', data.error)
                                }
                              } catch (error) {
                                console.error('Error updating client:', error)
                              }
                            }}
                            disabled={
                              !editingClientData.name.trim()
                            }
                            className="w-full px-4 py-2 bg-blue-600 text-white text-sm font-medium rounded hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors duration-150 ease-out"
                          >
                            {t('app.createJob.saveChangesContinue', 'Save Changes & Continue')}
                          </button>
                        </div>
                      )}
                    </div>
                  ) : isAddingNewClient ? (
                      <AddClientInlineForm
                        data={newClientData}
                        onChange={setNewClientData}
                        countryCode={companyCountryCode}
                        onSave={() => {
                          if (newClientData.name.trim()) {
                            setSelectedClient({
                              id: -1,
                              name: newClientData.name,
                              last_name: newClientData.last_name,
                              client_type: newClientData.client_type,
                              address: newClientData.address,
                              zip_code: newClientData.zip_code,
                              city: newClientData.city,
                            })
                            setIsAddingNewClient(false)
                            setExpandedSections({ client: false, job: true, schedule: false, recurring: false })
                          }
                        }}
                        onCancel={() => {
                          setIsAddingNewClient(false)
                          if (initialNewClient && !initialClientId) {
                            setNewClientData(guestClientFromLocation(initialNewClient))
                          } else {
                            setNewClientData({ ...initialNewClientData, name: generateGuestClientName() })
                          }
                        }}
                        saveLabel={t('app.createJob.saveSelectClient', 'Continue')}
                      />
                  ) : (
                    <div className="space-y-3">
                      <h3 className="text-sm font-medium text-gray-900 pb-2 border-b border-gray-100">{t('app.createJob.selectClient', 'Select Client')}</h3>
                  <div className="relative dropdown-container">
                    <input
                      type="text"
                      value={clientSearch}
                          onChange={(e) => { setClientSearch(e.target.value); setShowClientDropdown(true) }}
                      onFocus={() => setShowClientDropdown(true)}
                      placeholder={t('app.createJob.searchClient', 'Search for a client...')}
                          className="w-full px-3 py-2 border border-gray-200 rounded focus:ring-1 focus:ring-blue-500 focus:border-blue-500 transition-all duration-150 ease-out text-sm bg-white"
                    />
                    {showClientDropdown && (
                          <div className="absolute top-full left-0 right-0 mt-1 bg-white border border-gray-200 rounded shadow-lg z-50 max-h-60 overflow-y-auto animate-fadeIn">
                        {filteredClients.length > 0 ? (
                              <>
                                {filteredClients.map((client) => (
                            <button
                              key={client.id}
                                    onClick={() => { setSelectedClient(client); setClientSearch(''); setShowClientDropdown(false) }}
                                    className="w-full px-3 py-2 text-left hover:bg-gray-50 border-b border-gray-100 transition-colors duration-150 ease-out"
                                  >
                                    <div className="text-sm font-medium text-gray-900">
                                      {client.client_type === 'company'
                                        ? client.name
                                        : `${client.name}${client.last_name ? ` ${client.last_name}` : ''}`.trim()
                                      }
                                    </div>
                                    <div className="text-xs text-gray-500 mt-0.5">
                                {client.address ? `${client.address}, ${client.city}` : t('app.createJob.noAddress', 'No address')}
                              </div>
                            </button>
                                ))}
                                <button
                                  onClick={() => { setIsAddingNewClient(true); setNewClientData({ ...initialNewClientData, name: generateGuestClientName() }); setShowClientDropdown(false); setClientSearch('') }}
                                  className="w-full px-3 py-2 text-left hover:bg-accent-50 border-t border-gray-200 bg-gray-50 transition-colors duration-150 ease-out sticky bottom-0"
                                >
                                  <div className="text-sm font-medium text-accent-600 flex items-center">
                                    <svg className="w-4 h-4 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                                    </svg>
                                    Add new client
                                  </div>
                                </button>
                              </>
                            ) : (
                              <>
                                <div className="px-3 py-2 text-sm text-gray-500">No clients found</div>
                                <button
                                  onClick={() => { setIsAddingNewClient(true); setNewClientData({ ...initialNewClientData, name: generateGuestClientName() }); setShowClientDropdown(false); setClientSearch('') }}
                                  className="w-full px-3 py-2 text-left hover:bg-accent-50 border-t border-gray-200 bg-gray-50 transition-colors duration-150 ease-out"
                                >
                                  <div className="text-sm font-medium text-accent-600 flex items-center">
                                    <svg className="w-4 h-4 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                                    </svg>
                                    Add new client
                          </div>
                                </button>
                              </>
                        )}
                      </div>
                    )}
                      </div>
                  </div>
                )}
              </div>
            </div>
          )}
          </div>
          
          {/* Job Section */}
          <div>
            {/* Summary view when job is complete */}
            {((selectedClient || isAddingNewClient) && ((jobType === 'new' && selectedServices.length > 0) || (jobType === 'redo' && selectedPastJob))) && !expandedSections.job && (
              <button
                type="button"
                onClick={() => toggleSection('job')}
                className="w-full flex items-center justify-between py-3 px-2 transition-colors duration-150 ease-out hover:bg-gray-50 rounded"
              >
                <div className="flex-1 min-w-0 text-left">
                  <div className="text-sm font-medium text-gray-900">
                    {jobType === 'new' 
                      ? `${selectedServices.length} service${selectedServices.length > 1 ? 's' : ''} selected`
                      : 'Re-do job selected'
                    }
                  </div>
                  {jobType === 'new' && (
                    <div className="text-xs text-gray-500 truncate mt-0.5">
                      {selectedServices.map(s => s.title).join(', ')}
                    </div>
                  )}
                </div>
                <svg className="w-4 h-4 text-gray-400 ml-2 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                </svg>
              </button>
            )}
            
            {/* Collapsed view when client is selected but no services yet */}
            {(selectedClient || isAddingNewClient) && !((jobType === 'new' && selectedServices.length > 0) || (jobType === 'redo' && selectedPastJob)) && !expandedSections.job && (
              <button
                type="button"
                onClick={() => toggleSection('job')}
                className="w-full flex items-center justify-between py-3 px-2 transition-colors duration-150 ease-out hover:bg-gray-50 rounded"
              >
                <div className="text-sm font-medium text-gray-500">Job</div>
                <svg className="w-4 h-4 text-gray-400 ml-2 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                </svg>
              </button>
            )}
            
            {/* Placeholder when no client selected */}
            {!selectedClient && !isAddingNewClient && !expandedSections.job && (
              <button
                type="button"
                disabled
                className="w-full flex items-center justify-between py-3 px-2 opacity-50 cursor-not-allowed rounded"
              >
                <div className="text-sm font-medium text-gray-400">Job (select client first)</div>
                <svg className="w-4 h-4 text-gray-400 ml-2 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                </svg>
              </button>
            )}
            
            {/* Expanded view */}
            {expandedSections.job && (
              <div>
                <div className="py-3 space-y-4 animate-slideDown">
                  <h3 className="text-sm font-medium text-gray-900 pb-2 border-b border-gray-100">Job Details</h3>
                  {!selectedClient && !isAddingNewClient ? (
                    <div className="text-sm text-gray-500 text-center py-4">
                      Please select or add a client first
                    </div>
                  ) : (
                    <>
                  <div className="flex items-center space-x-1 bg-gray-100 rounded p-0.5">
                <button
                  type="button"
                  onClick={() => setJobType('new')}
                      className={`flex-1 py-1.5 px-3 text-xs font-medium rounded transition-colors duration-150 ease-out ${
                    jobType === 'new' 
                          ? 'bg-white text-gray-900' 
                          : 'text-gray-600 hover:text-gray-900'
                  }`}
                >
                  New Job
                </button>
                <button
                  type="button"
                  onClick={() => setJobType('redo')}
                      className={`flex-1 py-1.5 px-3 text-xs font-medium rounded transition-colors duration-150 ease-out ${
                    jobType === 'redo' 
                          ? 'bg-white text-gray-900' 
                          : 'text-gray-600 hover:text-gray-900'
                  }`}
                >
                  Re-do Job
                </button>
              </div>

              {jobType === 'redo' && (
                <div className="space-y-2">
                  {pastJobs.length > 0 ? (
                        <div className="space-y-1 max-h-64 overflow-y-auto">
                      {pastJobs.map((job) => (
                        <button
                          key={job.id}
                          type="button"
                          onClick={() => setSelectedPastJob(job)}
                              className={`w-full text-left p-2.5 rounded border transition-colors duration-150 ease-out ${
                            selectedPastJob?.id === job.id
                              ? 'border-blue-500 bg-blue-50'
                              : 'border-gray-200 bg-white hover:bg-gray-50'
                          }`}
                        >
                          <div className="text-sm font-medium text-gray-900">
                            {job.service_count || 0} service{(job.service_count || 0) !== 1 ? 's' : ''} • {job.total_duration || 0}min • {job.total_price || 0}kr
                          </div>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className="text-center py-8 text-gray-500">
                          <div className="text-sm">No past jobs found</div>
                          <div className="text-xs mt-1 text-gray-400">Past jobs for this client will appear here</div>
                    </div>
                  )}
                </div>
              )}

              {jobType === 'new' && (
                    <div className="space-y-3">
                      <div>
                        <label className="block text-xs text-gray-500 mb-1.5">Services</label>
                <div className="relative dropdown-container">
                  <input
                    type="text"
                    value={serviceSearch}
                            onChange={(e) => { setServiceSearch(e.target.value); setShowServiceDropdown(true) }}
                    onFocus={() => setShowServiceDropdown(true)}
                    placeholder="Search for services..."
                            className="w-full px-3 py-2 border border-gray-200 rounded focus:ring-1 focus:ring-blue-500 focus:border-blue-500 transition-all duration-150 ease-out text-sm bg-white"
                  />
                  {showServiceDropdown && (
                            <div className="absolute top-full left-0 right-0 mt-1 bg-white border border-gray-200 rounded shadow-lg z-50 max-h-60 overflow-y-auto animate-fadeIn">
                      {filteredServices.length > 0 ? (
                              <>
                                {filteredServices.map((service) => {
                                  const meta = Array.isArray(service.group_meta_fields) ? service.group_meta_fields : ['price', 'duration']
                                  const bits = [formatMoney(Number(service.price) || 0, companyCountryCode)]
                                  if (meta.includes('quantity')) bits.push(`qty ${service.default_quantity ?? 1}`)
                                  if (meta.includes('duration') && Number(service.duration_minutes) > 0) {
                                    bits.push(`${service.duration_minutes}min`)
                                  }
                                  return (
                          <button
                            key={service.id}
                            onClick={() => addService(service)}
                                    className="w-full px-3 py-2 text-left hover:bg-gray-50 border-b border-gray-100 transition-colors duration-150 ease-out"
                                  >
                                    <div className="text-sm font-medium text-gray-900">{service.title}</div>
                                    <div className="text-xs text-gray-500 mt-0.5">
                                      {service.group_name ? `${service.group_name} · ` : ''}{bits.join(' · ')}
                                    </div>
                                  </button>
                                  )
                                })}
                                <button
                                  type="button"
                                  onClick={openServiceCreateSheet}
                                  className="w-full px-3 py-2 text-left hover:bg-blue-50 border-t border-gray-200 bg-gray-50 transition-colors duration-150 ease-out sticky bottom-0"
                                >
                                  <div className="text-sm font-medium text-blue-600 flex items-center">
                                    <PlusIcon className="w-4 h-4 mr-2" />
                                    {t('app.inlineService.createNew', 'Create new service')}
                                  </div>
                                </button>
                              </>
                              ) : (
                              <>
                                <div className="px-3 py-2 text-sm text-gray-500">No services found</div>
                                <button
                                  type="button"
                                  onClick={openServiceCreateSheet}
                                  className="w-full px-3 py-2 text-left hover:bg-blue-50 border-t border-gray-200 bg-gray-50 transition-colors duration-150 ease-out"
                                >
                                  <div className="text-sm font-medium text-blue-600 flex items-center">
                                    <PlusIcon className="w-4 h-4 mr-2" />
                                    {t('app.inlineService.createNew', 'Create new service')}
                                  </div>
                                </button>
                              </>
                      )}
                    </div>
                  )}
                        </div>
                </div>

                {selectedServices.length > 0 && (
                        <div className="space-y-1.5">
                    {selectedServices.map((service) => (
                            <div key={service.id} className="flex items-center justify-between p-2.5 bg-gray-50 rounded border border-gray-200">
                        <div className="flex-1 min-w-0">
                                <div className="text-sm font-medium text-gray-900">
                                  {service.isCustom ? (
                                    editingTitle === service.id ? (
                                      <input
                                        type="text"
                                        placeholder="Task title"
                                        defaultValue={service.customTitle || ''}
                                        onBlur={(e) => {
                                          const value = e.target.value.trim()
                                          setSelectedServices(prev =>
                                            prev.map(s => s.id === service.id ? { ...s, customTitle: value, title: value || '(custom task)' } : s)
                                          )
                                          setEditingTitle(null)
                                        }}
                                        onKeyPress={(e) => e.key === 'Enter' && (e.currentTarget.blur())}
                                        className="text-sm text-blue-600 bg-white border border-blue-300 rounded px-1.5 py-0.5 w-full max-w-[220px]"
                                        autoFocus
                                      />
                                    ) : (
                                      <button onClick={() => setEditingTitle(service.id)} className="text-left text-sm text-blue-600 underline cursor-pointer bg-transparent border-none hover:text-blue-700 transition-colors">
                                        {service.customTitle && service.customTitle.trim().length > 0 ? service.customTitle : '(custom task)'}
                                      </button>
                                    )
                                  ) : (
                                    service.title
                                  )}
                          </div>
                        </div>
                              <div className="flex items-center space-x-3 ml-3">
                                {service.hasQuantity && (
                                  <div className="flex items-center space-x-1.5">
                                    <span className="text-xs text-gray-500">Qty:</span>
                                    <input
                                      type="number"
                                      min={0.001}
                                      step="any"
                                      value={service.quantity}
                                      onChange={(e) => updateService(service.id, 'quantity', parseFloat(e.target.value) || 1)}
                                      className="text-xs text-blue-600 bg-white border border-blue-300 rounded px-1.5 py-0.5 w-14"
                                    />
                                  </div>
                                )}
                                <div className="flex items-center space-x-1.5">
                            <span className="text-xs text-gray-500">Price:</span>
                            {editingPrice === service.id ? (
                              <>
                                <input
                                  type="number"
                                  defaultValue={service.customPrice}
                                  onBlur={(e) => { updateService(service.id, 'customPrice', e.target.value); setEditingPrice(null) }}
                                  onKeyPress={(e) => e.key === 'Enter' && (e.currentTarget.blur())}
                                  className="text-xs text-blue-600 bg-white border border-blue-300 rounded px-1.5 py-0.5 w-16"
                                  autoFocus
                                />
                                <span className="text-xs text-gray-500">{companyCurrency}</span>
                              </>
                            ) : (
                              <button onClick={() => setEditingPrice(service.id)} className="text-xs text-blue-600 underline cursor-pointer bg-transparent border-none hover:text-blue-700 transition-colors">
                                {formatMoney(
                                  (parseFloat(String(service.customPrice)) || 0) * (service.hasQuantity ? (Number(service.quantity) || 1) : 1),
                                  companyCountryCode,
                                )}
                              </button>
                            )}
                          </div>
                                {service.hasDuration !== false && (
                                <div className="flex items-center space-x-1.5">
                            <DurationField
                              variant="chip"
                              value={Number(service.customDuration) || 0}
                              onChange={(m) => updateService(service.id, 'customDuration', m)}
                              label={service.title}
                            />
                          </div>
                                )}
                                <button onClick={() => removeService(service.id)} className="text-gray-400 hover:text-red-600 transition-colors duration-150 ease-out p-1 rounded hover:bg-red-50 ml-1">
                                  <XMarkIcon className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              )}

              {selectedServices.length > 0 && (
                <div className="pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      // Move to next step (schedule)
                      setExpandedSections({ client: false, job: false, schedule: true, recurring: false })
                    }}
                    className="w-full px-4 py-2 bg-blue-600 text-white text-sm font-medium rounded hover:bg-blue-700 transition-colors duration-150 ease-out"
                  >
                    Continue to Schedule
                  </button>
                </div>
              )}
                    </>
                  )}
                </div>
            </div>
          )}
          </div>
          
          {/* Schedule Section */}
          <div>
            {/* Summary view when schedule is complete */}
            {!expandedSections.schedule && (
              <button
                type="button"
                onClick={() => toggleSection('schedule')}
                disabled={!selectedClient && !isAddingNewClient}
                className={`w-full flex items-center justify-between py-3 px-2 transition-colors duration-150 ease-out rounded ${
                  !selectedClient && !isAddingNewClient 
                    ? 'opacity-50 cursor-not-allowed' 
                    : 'hover:bg-gray-50'
                }`}
              >
                <div className="flex-1 min-w-0 text-left">
                  {jobDate ? (
                    <>
                      <div className="text-sm font-medium text-gray-900">
                        {new Date(jobDate).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}
                  </div>
                      {selectedUserId && (
                        <div className="text-xs text-gray-500 truncate mt-0.5">
                          {users.find(u => u.id === selectedUserId)?.first_name} {users.find(u => u.id === selectedUserId)?.last_name}
                          {jobTimeFrom && ` • ${jobTimeFrom}${jobTimeTo ? ` - ${jobTimeTo}` : ''}`}
                </div>
                      )}
                    </>
                  ) : (
                    <div className={`text-sm font-medium ${!selectedClient && !isAddingNewClient ? 'text-gray-400' : 'text-gray-500'}`}>
                      {!selectedClient && !isAddingNewClient ? 'Schedule (select client first)' : 'Schedule'}
                    </div>
                  )}
                </div>
                <svg className="w-4 h-4 text-gray-400 ml-2 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                </svg>
              </button>
            )}
              
            {/* Expanded view */}
            {expandedSections.schedule && (
              <div>
                <div className="py-3 space-y-4 animate-slideDown">
                  <h3 className="text-sm font-medium text-gray-900 pb-2 border-b border-gray-100">Schedule</h3>
                  {!selectedClient && !isAddingNewClient ? (
                    <div className="text-sm text-gray-500 text-center py-4">
                      Please select or add a client first
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <div>
                        <label className="block text-xs text-gray-500 mb-1.5">Assign to User</label>
                {users.length === 1 ? (
                          <div className="w-full px-3 py-2 border border-gray-200 rounded bg-gray-50 text-gray-700 text-sm">
                    {users[0].first_name} {users[0].last_name} ({users[0].role})
                  </div>
                ) : (
                  <select
                    value={selectedUserId || ''}
                    onChange={(e) => setSelectedUserId(parseInt(e.target.value))}
                            className="w-full px-3 py-2 border border-gray-200 rounded focus:ring-1 focus:ring-blue-500 focus:border-blue-500 transition-all duration-150 ease-out text-sm bg-white"
                  >
                    <option value="">Select a user...</option>
                    {users.map(user => (
                      <option key={user.id} value={user.id}>
                        {user.first_name} {user.last_name} ({user.role})
                      </option>
                    ))}
                  </select>
                )}
              </div>

                    <div className="space-y-3">
                </div>
                
              <div>
                <label className="block text-xs text-gray-500 mb-1.5">
                  {mode === 'subscription' ? 'Starting Date *' : 'Date *'}
                </label>
                <input
                  type="date"
                  value={jobDate}
                  onChange={(e) => setJobDate(e.target.value)}
                  className="w-full px-3 py-2 border border-gray-200 rounded focus:ring-1 focus:ring-blue-500 focus:border-blue-500 transition-all duration-150 ease-out text-sm bg-white"
                  required
                />
              </div>

              {(jobTimeFrom || jobTimeTo) && (
                <div className="flex items-center gap-2 px-3 py-2 bg-gray-50 border border-gray-200 rounded text-sm text-gray-700">
                  <svg className="w-4 h-4 text-gray-400 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                  </svg>
                  <span>{jobTimeFrom && jobTimeTo ? `${jobTimeFrom} – ${jobTimeTo}` : jobTimeFrom || jobTimeTo}</span>
                </div>
              )}

                  <div className="space-y-2 pt-2">
                {!showNoteInput ? (
                  jobNote.trim() ? (
                    <div className="flex items-center justify-between p-2 bg-blue-50 border border-blue-200 rounded">
                      <div className="flex items-center space-x-2">
                        <svg className="w-4 h-4 text-blue-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                        </svg>
                        <span className="text-sm text-blue-700 font-medium">Note added</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowNoteInput(true)}
                        className="text-xs text-blue-600 hover:text-blue-700 transition-colors duration-150 ease-out"
                      >
                        Edit
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setShowNoteInput(true)}
                          className="w-full flex items-center justify-center px-3 py-2 bg-gray-50 text-gray-700 border border-gray-200 rounded hover:bg-gray-100 transition-colors duration-150 ease-out text-sm"
                    >
                          Add Note
                    </button>
                  )
                ) : (
                  <div className="space-y-2">
                    <textarea
                      value={jobNote}
                      onChange={(e) => setJobNote(e.target.value)}
                      placeholder="Add a note for this job..."
                          className="w-full px-3 py-2 border border-gray-200 rounded focus:ring-1 focus:ring-blue-500 focus:border-blue-500 transition-all duration-150 ease-out text-sm resize-none bg-white"
                      rows={3}
                          style={{ minHeight: '70px', maxHeight: '100px' }}
                    />
                    <ClientStandardNotesPicker
                      clientId={selectedClient?.id}
                      loading={clientStandardNotesLoading}
                      error={clientStandardNotesError}
                      notes={clientStandardNotes}
                      onUse={applyClientStandardNote}
                      t={t}
                    />
                    <div className="flex justify-end space-x-2">
                      <button
                        type="button"
                            onClick={() => { setJobNote(''); setShowNoteInput(false) }}
                            className="px-3 py-1.5 text-xs font-medium text-gray-600 hover:text-gray-900 transition-colors duration-150 ease-out rounded hover:bg-gray-100"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowNoteInput(false)}
                            className="px-3 py-1.5 text-xs font-medium bg-blue-600 text-white rounded hover:bg-blue-700 transition-colors duration-150 ease-out"
                      >
                        Save Note
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Show create button after all required steps are complete */}
          {(() => {
            const hasBasicRequirements = jobDate && selectedUserId && selectedClient && (jobType === 'new' ? selectedServices.length > 0 : selectedPastJob);
            const hasRecurringSettings = mode !== 'subscription' || (recurrenceType && intervalValue > 0 && ((recurrenceType === 'weekly' && dayOfWeek !== null) || (recurrenceType === 'monthly' && dayOfMonth !== null)));

            return hasBasicRequirements && hasRecurringSettings && (
              <div className="pt-2">
                <button
                  type="button"
                  onClick={handleSubmitJob}
                  disabled={isSubmitting}
                  className="w-full px-4 py-2 bg-blue-600 text-white text-sm font-medium rounded hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors duration-150 ease-out"
                >
                  {isSubmitting ? (mode === 'subscription' ? 'Creating Subscription...' : 'Creating Job...') : (mode === 'subscription' ? 'Create Subscription' : 'Create Job')}
                </button>
              </div>
            );
          })()}
                </div>
              </div>
          )}

          {/* Recurring Step - Only for subscriptions */}
          {mode === 'subscription' && (
            <div className="border-t border-gray-100">
              <button
                type="button"
                onClick={() => toggleSection('recurring')}
                className={`w-full flex items-center justify-between p-3 hover:bg-gray-50 transition-colors duration-150 ease-out ${
                  expandedSections.recurring ? 'bg-blue-50' : ''
                }`}
                disabled={!selectedClient && !isAddingNewClient}
              >
                <div className="flex items-center">
                  <div>
                    <div className="text-sm font-medium text-gray-900">Recurring Settings</div>
                    <div className="text-xs text-gray-500">
                      {recurrenceType === 'weekly'
                        ? `Every ${intervalValue} week${intervalValue > 1 ? 's' : ''} on ${['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][dayOfWeek]}`
                        : `Every ${intervalValue} month${intervalValue > 1 ? 's' : ''} on the ${dayOfMonth}${dayOfMonth === 1 ? 'st' : dayOfMonth === 2 ? 'nd' : dayOfMonth === 3 ? 'rd' : 'th'}`
                      }
                    </div>
                  </div>
                </div>
                <svg className="w-4 h-4 text-gray-400 ml-2 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                </svg>
              </button>

              {/* Expanded view */}
              {expandedSections.recurring && (
                <div>
                  <div className="py-3 space-y-4 animate-slideDown px-3">
                    <h3 className="text-sm font-medium text-gray-900 pb-2 border-b border-gray-100">Recurring Settings</h3>

                    {!selectedClient && !isAddingNewClient ? (
                      <div className="text-sm text-gray-500 text-center py-4">
                        Please select or add a client first
                      </div>
                    ) : (
                      <div className="space-y-4">
                        {/* Recurrence Type */}
                        <div>
                          <label className="block text-xs text-gray-500 mb-2">Recurrence Type</label>
                          <div className="grid grid-cols-2 gap-2">
                            <button
                              type="button"
                              onClick={() => setRecurrenceType('weekly')}
                              className={`px-3 py-2 text-sm font-medium rounded border transition-colors ${
                                recurrenceType === 'weekly'
                                  ? 'bg-blue-50 border-blue-300 text-blue-700'
                                  : 'bg-white border-gray-200 text-gray-700 hover:bg-gray-50'
                              }`}
                            >
                              Weekly
                            </button>
                            <button
                              type="button"
                              onClick={() => setRecurrenceType('monthly')}
                              className={`px-3 py-2 text-sm font-medium rounded border transition-colors ${
                                recurrenceType === 'monthly'
                                  ? 'bg-blue-50 border-blue-300 text-blue-700'
                                  : 'bg-white border-gray-200 text-gray-700 hover:bg-gray-50'
                              }`}
                            >
                              Monthly
                            </button>
                          </div>
                        </div>

                        {/* Weekly Settings */}
                        {recurrenceType === 'weekly' && (
                          <div className="space-y-3">
                            <div>
                              <label className="block text-xs text-gray-500 mb-2">Day of Week</label>
                              <select
                                value={dayOfWeek}
                                onChange={(e) => setDayOfWeek(parseInt(e.target.value))}
                                className="w-full px-3 py-2 border border-gray-200 rounded focus:ring-1 focus:ring-blue-500 focus:border-blue-500 transition-all duration-150 ease-out text-sm bg-white"
                              >
                                <option value={0}>Sunday</option>
                                <option value={1}>Monday</option>
                                <option value={2}>Tuesday</option>
                                <option value={3}>Wednesday</option>
                                <option value={4}>Thursday</option>
                                <option value={5}>Friday</option>
                                <option value={6}>Saturday</option>
                              </select>
                            </div>
                            <div>
                              <label className="block text-xs text-gray-500 mb-2">Every X Weeks</label>
                              <input
                                type="number"
                                min="1"
                                max="52"
                                value={intervalValue}
                                onChange={(e) => setIntervalValue(parseInt(e.target.value) || 1)}
                                className="w-full px-3 py-2 border border-gray-200 rounded focus:ring-1 focus:ring-blue-500 focus:border-blue-500 transition-all duration-150 ease-out text-sm"
                                placeholder="1"
                              />
                            </div>
                          </div>
                        )}

                        {/* Monthly Settings */}
                        {recurrenceType === 'monthly' && (
                          <div className="space-y-3">
                            <div>
                              <label className="block text-xs text-gray-500 mb-2">Day of Month</label>
                              <select
                                value={dayOfMonth}
                                onChange={(e) => setDayOfMonth(parseInt(e.target.value))}
                                className="w-full px-3 py-2 border border-gray-200 rounded focus:ring-1 focus:ring-blue-500 focus:border-blue-500 transition-all duration-150 ease-out text-sm bg-white"
                              >
                                {Array.from({ length: 31 }, (_, i) => i + 1).map(day => (
                                  <option key={day} value={day}>
                                    {day}{day === 1 ? 'st' : day === 2 ? 'nd' : day === 3 ? 'rd' : 'th'}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div>
                              <label className="block text-xs text-gray-500 mb-2">Every X Months</label>
                              <input
                                type="number"
                                min="1"
                                max="12"
                                value={intervalValue}
                                onChange={(e) => setIntervalValue(parseInt(e.target.value) || 1)}
                                className="w-full px-3 py-2 border border-gray-200 rounded focus:ring-1 focus:ring-blue-500 focus:border-blue-500 transition-all duration-150 ease-out text-sm"
                                placeholder="1"
                              />
                            </div>
                          </div>
                        )}

                        {/* Preview */}
                        <div className="bg-gray-50 rounded p-3">
                          <div className="text-xs text-gray-500 mb-1">Preview</div>
                          <div className="text-sm text-gray-700">
                            {recurrenceType === 'weekly'
                              ? `Every ${intervalValue} week${intervalValue > 1 ? 's' : ''} on ${['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][dayOfWeek]}`
                              : `Every ${intervalValue} month${intervalValue > 1 ? 's' : ''} on the ${dayOfMonth}${dayOfMonth === 1 ? 'st' : dayOfMonth === 2 ? 'nd' : dayOfMonth === 3 ? 'rd' : 'th'}`
                            }
                          </div>
                          {jobDate && (
                            <div className="text-xs text-gray-500 mt-1">
                              Starts: {new Date(jobDate).toLocaleDateString()}
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {createdJobId && (
            <div className="text-center space-y-3 py-6 animate-fadeIn">
              <div className="w-16 h-16 bg-green-100 rounded-full flex items-center justify-center mx-auto">
                <svg className="w-8 h-8 text-green-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                </svg>
              </div>
              <div>
                <h3 className="text-lg font-semibold text-gray-900 mb-1">Job Created Successfully!</h3>
                <p className="text-sm text-gray-600">The job has been scheduled and assigned.</p>
              </div>
            </div>
          )}
        </div>

        {/* Time Modal — rendered via portal so it escapes the slideout's CSS transform stacking context */}
        {typeof document !== 'undefined' && createPortal(
        <ConfirmModal
          isOpen={showTimeModal}
          onClose={() => setShowTimeModal(false)}
          onConfirm={(data) => {
            setJobTimeFrom(pendingTimeFrom)
            setJobTimeTo(isTimeRangeMode ? pendingTimeTo : '')
            setShowTimeModal(false)
          }}
          title="Set Time"
          description="Set the scheduled time for this job"
          confirmLabel="Save Time"
        >
          <div className="space-y-3">
            <div className="flex items-center space-x-1 bg-gray-100 rounded p-0.5">
              <button
                type="button"
                onClick={() => {
                  setIsTimeRangeMode(false)
                  setPendingTimeTo('')
                }}
                className={`flex-1 py-1.5 px-2 text-xs font-medium rounded transition-colors duration-150 ease-out ${
                  !isTimeRangeMode ? 'bg-white text-gray-900' : 'text-gray-600 hover:text-gray-900'
                }`}
              >
                Single Time
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsTimeRangeMode(true)
                  if (!pendingTimeTo && pendingTimeFrom) setPendingTimeTo(pendingTimeFrom)
                }}
                className={`flex-1 py-1.5 px-2 text-xs font-medium rounded transition-colors duration-150 ease-out ${
                  isTimeRangeMode ? 'bg-white text-gray-900' : 'text-gray-600 hover:text-gray-900'
                }`}
              >
                Time Range
              </button>
            </div>

            <div className="space-y-3">
              {!isTimeRangeMode ? (
                <TimePicker label="Time" value={pendingTimeFrom} onChange={setPendingTimeFrom} placeholder="e.g. 09:00" />
              ) : (
                <>
                  <TimePicker label="From" value={pendingTimeFrom} onChange={setPendingTimeFrom} placeholder="e.g. 09:00" />
                  <TimePicker label="To" value={pendingTimeTo} onChange={setPendingTimeTo} disabled={!pendingTimeFrom} minTime={pendingTimeFrom} placeholder="e.g. 17:00" />
                </>
              )}
            </div>

            <div className="pt-3 border-t border-gray-100">
              <div className="flex space-x-2">
                <button
                  type="button"
                  onClick={() => {
                    setPendingTimeFrom('')
                    setPendingTimeTo('')
                    setShowTimeModal(false)
                  }}
                  className="flex-1 py-2 px-3 text-xs font-medium text-gray-600 hover:text-gray-900 transition-colors duration-150 ease-out rounded hover:bg-gray-100"
                >
                  Clear
                </button>
              </div>
            </div>
          </div>
        </ConfirmModal>
        , document.body)}

      </div>
      <InlineServiceCreateSheet
        isOpen={showServiceCreateSheet}
        scope="job"
        onClose={() => setShowServiceCreateSheet(false)}
        onComplete={handleInlineServiceCreated}
      />
    </>
  )
}
