import { useState, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { format } from 'date-fns'
import { toast } from 'sonner'
import Layout from '../components/Layout'
import {
  getQuotations, getQuotation, createQuotation, updateQuotation, archiveQuotation,
  requestQuotationApproval, approveQuotation, rejectQuotation,
  markQuotationClientRejected, reverseQuotationClientRejected,
} from '../api/quotations'
import { getCompanies, getSowTypes, getQuotationTemplateItems, getSuppliers, getSettings, getUsersByRole } from '../api/settings'
import { getMaterials, getMaterialTypes } from '../api/materials'
import { getInventoryRecords } from '../api/inventory'
import { getProjects } from '../api/projects'
import { usePermissions } from '../hooks/usePermissions'
import { QUOTATIONS_OPEN_TO_ALL } from '../config/permissions'
import { useAuth } from '../context/AuthContext'
import { formatCompanyAddress } from '../lib/company'
import { formatAddress, addresseeAddress } from '../lib/address'
import PeriodPicker from '../components/PeriodPicker'
import { periodRange, periodLabel } from '../lib/period'
import BOMTabsEditor, { allBomValid } from '../components/quotation/BOMTabsEditor'
import { calcBomTotal } from '../components/quotation/BOMEditor'
import SowEditor from '../components/quotation/SowEditor'
import TemplateChecklistEditor from '../components/quotation/TemplateChecklistEditor'
import CostTypeEditor, { FORM_SCOPES, VAT_RATE, calcAllScopeCostsTotal, calcQuoteDiscount, calcQuoteDirectCost, calcQuoteVat, calcQuoteGrandTotal, emptyCosting } from '../components/quotation/CostTypeEditor'
import { formatNumberDisplay, normalizeNumberInput, sanitizeNumberInput } from '../utils/numberInput'
import QuotePreview from '../components/quotation/QuotePreview'
import { buildQuotationIR } from '../lib/documents/buildQuotationIR'
import { downloadAsDocx } from '../lib/documents/toDocx'
import { downloadAsPdf, printPdf } from '../lib/documents/toPdf'
import { buildDocFileName } from '../lib/documents/fileName'
import { buildProjectPrefillFromQuotation } from '../lib/projectFromQuotation'
import {
  Plus, FileText, Eye, Download, CheckCircle, ArrowLeft, Pencil, Archive,
  Copy, Lock, Printer, Search, Send, ThumbsUp, ThumbsDown, AlertCircle, Briefcase,
  Clock, ChevronDown, ChevronUp, Link2, ListChecks, UserX, RotateCcw,
} from 'lucide-react'
import { apiErrorMessage } from '../utils/apiError'

const STEPS_SOLAR = [
  'Template & Company', 'Addressee', 'Solar Details', 'Scope of Works',
  'Bill of Materials', 'Costing', 'Other Notes and Exclusions', 'Payment Terms', 'Preview',
]
const STEPS_TRADITIONAL = [
  'Template & Company', 'Addressee', 'Scope of Works',
  'Bill of Materials', 'Costing', 'Other Notes and Exclusions', 'Payment Terms', 'Preview',
]

const EMPTY_QUOTE = {
  template_type: 'Traditional',
  quote_number: '',
  status: 'Draft',
  company_name: '',
  company_short_name: '',
  company_address: '',
  company_email: '',
  company_telephone_number: '',
  company_contact_number: '',
  company_pcab_license: '',
  company_letterhead_color: '',
  company_footer: '',
  company_payment_method: '',
  company_logo_url: '',
  addressee_name: '',
  addressee_address_line1: '',
  addressee_address_line2: '',
  addressee_city: '',
  addressee_state_province: '',
  addressee_postal_code: '',
  addressee_country: 'Philippines',
  attention_account_type: '',
  attention_salutation: '',
  attention_first_name: '',
  attention_last_name: '',
  subject: '',
  quotation_date: format(new Date(), 'yyyy-MM-dd'),
  signatory_name: '',
  signatory_title: '',
  signatory_signature_url: '',
  project_cost: 0,
  estimated_savings: 0,
  roi: '',
  system_size_kwp: 0,
  inverter_brand: '',
  battery_brand: '',
  panel_brand: '',
  scope_of_work_items: [],
  payment_term_items: [],
  other_items: [],
  discount_amount: '',
  include_vat: false,
  total_contract_cost: 0,
}

// The API returns discount_amount as e.g. "0.00" for a quote with none — show
// that as an empty field rather than a stray "0.00" the user has to clear.
const withDiscountField = (quote) => ({
  ...quote,
  discount_amount: Number(quote.discount_amount) > 0 ? String(Number(quote.discount_amount)) : '',
})

const STATUS_COLORS = {
  Draft: 'bg-amber-100 text-amber-700',
  Finalized: 'bg-emerald-100 text-emerald-700',
}

// A quotation counts as Stalled once its most recent approval request has sat
// with no decision (approved/disapproved/re-requested) for this many days.
const STALLED_DAYS = 14

function isQuoteStalled(q) {
  if (q.approval_status !== 'pending') return false
  const lastRequested = [...(q.approval_history || [])].reverse().find(h => h.action === 'requested')
  if (!lastRequested?.at) return false
  const daysSince = (Date.now() - new Date(lastRequested.at).getTime()) / (1000 * 60 * 60 * 24)
  return daysSince >= STALLED_DAYS
}

const inp = 'w-full px-3 py-2 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-gray-400'

const peso2 = (n) => Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })

function StepIndicator({ steps, current, onStepClick, canJump }) {
  return (
    <div className="flex items-center gap-1 flex-wrap mb-8">
      {steps.map((s, i) => (
        <span key={s} className="flex items-center gap-1">
          <span
            role={canJump ? 'button' : undefined}
            onClick={canJump ? () => onStepClick(i) : undefined}
            className={`flex items-center gap-1 text-xs font-medium px-3 py-1.5 rounded-full transition-colors ${canJump ? 'cursor-pointer hover:opacity-80' : ''} ${
              i === current ? 'bg-amber-500 text-white'
                : i < current ? 'bg-emerald-100 text-emerald-700'
                : 'bg-gray-100 text-gray-500'
            }`}>
            {i < current && <CheckCircle size={11} />}
            {i + 1}. {s}
          </span>
          {i < steps.length - 1 && <span className="w-3 h-px bg-gray-200 block" />}
        </span>
      ))}
    </div>
  )
}

function Field({ label, required, children }) {
  return (
    <div className="space-y-1.5">
      <label className="block text-sm font-medium text-gray-700">
        {label}{required && <span className="text-red-500 ml-1">*</span>}
      </label>
      {children}
    </div>
  )
}

// Every request/approve/reject round for a quotation, not just the latest —
// shown both in the builder and in the standalone Preview (the only view a
// non-owner approver reaches for a quote pending their decision).
function ApprovalHistoryPanel({ history = [] }) {
  const [show, setShow] = useState(false)
  if (!history?.length) return null
  return (
    <div className="mb-4 border border-gray-200 rounded-lg overflow-hidden print:hidden">
      <button onClick={() => setShow(v => !v)}
        className="w-full flex items-center justify-between px-4 py-2.5 bg-gray-50 hover:bg-gray-100 text-sm font-medium text-gray-700">
        <span className="flex items-center gap-2"><Clock size={14} /> Approval History ({history.length})</span>
        {show ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
      </button>
      {show && (
        <div className="divide-y divide-gray-100">
          {history.map((h, i) => (
            <div key={i} className="px-4 py-2.5 text-sm">
              <div className="flex items-center justify-between">
                <span className="text-gray-800">
                  {h.action === 'requested' && <>Requested by <strong>{h.by_name}</strong> → <strong>{h.to_name}</strong></>}
                  {h.action === 'approved' && <>Approved by <strong>{h.by_name}</strong></>}
                  {h.action === 'rejected' && <>Disapproved by <strong>{h.by_name}</strong></>}
                </span>
                <span className="text-xs text-gray-400 flex-shrink-0 ml-3">
                  {h.at && format(new Date(h.at), 'MMM d, yyyy h:mm a')}
                </span>
              </div>
              {h.action === 'rejected' && h.reason && (
                <p className="text-gray-500 mt-0.5">{h.reason}</p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

export default function Quotations() {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const { canWrite, canSeeNav } = usePermissions()
  const { isAdmin, hasRole, user } = useAuth()
  // Admin and Project Manager finalize directly; everyone else with quotations
  // access (currently Project Coordinator and Engineer) has to route through a PM.
  const canFinalizeDirectly = isAdmin() || hasRole('Project Manager')
  // Lets these roles step through a Finalized quotation's full builder (every
  // field disabled via isLocked) instead of only the flattened document Preview.
  const canViewFinalizedBuilder = isAdmin() || hasRole('Project Manager') || hasRole('Project Coordinator')
  const [view, setView] = useState('list')
  const [editingQuote, setEditingQuote] = useState(null)
  const [quoteData, setQuoteData] = useState(EMPTY_QUOTE)
  const [step, setStep] = useState(0)
  const [downloading, setDownloading] = useState(false)
  const [downloadingListId, setDownloadingListId] = useState(null)
  const [archiveConfirm, setArchiveConfirm] = useState(null)
  const [search, setSearch] = useState('')
  // Which period the list shows (by quotation date; default this year). A
  // view filter only: the full light list is still loaded, so search,
  // quote numbering and project checks keep seeing every quotation.
  const [period, setPeriod] = useState({ kind: 'year', anchor: new Date() })
  const [statusFilter, setStatusFilter] = useState('all')
  const [listTab, setListTab] = useState('all')
  const [sortBy, setSortBy] = useState('date_new')
  const [approvalModalOpen, setApprovalModalOpen] = useState(false)
  const [approvalTargetQuote, setApprovalTargetQuote] = useState(null)
  const [selectedApproverId, setSelectedApproverId] = useState('')
  const [rejectTarget, setRejectTarget] = useState(null)
  const [rejectReason, setRejectReason] = useState('')
  const [clientRejectTarget, setClientRejectTarget] = useState(null)
  const [clientRejectNote, setClientRejectNote] = useState('')

  const { data: quotations = [], isLoading } = useQuery({ queryKey: ['quotations'], queryFn: getQuotations })
  const { data: projectManagers = [] } = useQuery({ queryKey: ['usersByRole', 'Project Manager'], queryFn: () => getUsersByRole('Project Manager') })
  const { data: allProjects = [] } = useQuery({ queryKey: ['projects'], queryFn: getProjects })
  // Quote id -> the Project already created from it, if any — used to disable
  // "Create Project" and show which project a quote was handed off to.
  const projectByQuoteId = allProjects.reduce((map, p) => {
    if (p.source_quotation_id) map[p.source_quotation_id] = p
    return map
  }, {})
  const { data: companies = [] } = useQuery({ queryKey: ['companies'], queryFn: getCompanies })
  const { data: materials = [] } = useQuery({ queryKey: ['materials'], queryFn: getMaterials })
  const { data: materialTypes = [] } = useQuery({ queryKey: ['materialTypes'], queryFn: getMaterialTypes })
  const { data: inventoryRecords = [] } = useQuery({ queryKey: ['inventoryRecords'], queryFn: getInventoryRecords })
  const { data: suppliers = [] } = useQuery({ queryKey: ['suppliers'], queryFn: getSuppliers })
  const { data: settings = [] } = useQuery({ queryKey: ['settings'], queryFn: getSettings })
  const salutations = settings.filter(s => s.category === 'Salutation' && s.is_active && !s.archived)
  const { data: sowTypes = [] } = useQuery({ queryKey: ['sowTypes'], queryFn: getSowTypes })
  const { data: quotationTemplateItems = [] } = useQuery({ queryKey: ['quotationTemplateItems'], queryFn: () => getQuotationTemplateItems() })
  const otherNoteTemplates = quotationTemplateItems.filter(i => i.category === 'other_note')
  const paymentTermTemplates = quotationTemplateItems.filter(i => i.category === 'payment_term')
  const activeCompanies = companies.filter(c => c.is_active !== false)
  const activeMaterials = materials.filter(m => !m.archived)

  const createMutation = useMutation({
    mutationFn: createQuotation,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['quotations'] }),
  })
  const updateMutation = useMutation({
    mutationFn: updateQuotation,
    onSuccess: (_data, { id }) => {
      queryClient.invalidateQueries({ queryKey: ['quotations'] })
      queryClient.invalidateQueries({ queryKey: ['quotationImages', id] })
    },
  })

  // ── Logo / signature images ──────────────────────────────────
  // The list response leaves them out (they're ~95% of a quotation's size).
  // A saved quotation's images are fetched from GET /quotations/{id} only
  // when something needs them — preview, print, download, clone — and cached.
  // `imagesRef.known` tracks, per image, whether quoteData holds the real
  // value: until it does, saves leave that field out (the server keeps what
  // it has), so opening and saving a quotation can never blank its logo.
  const imagesRef = useRef({ quoteId: null, known: { logo: true, signature: true } })

  const fetchQuoteImages = (id) => queryClient.fetchQuery({
    queryKey: ['quotationImages', id],
    queryFn: async () => {
      const full = await getQuotation(id)
      return { company_logo_url: full.company_logo_url || '', signatory_signature_url: full.signatory_signature_url || '' }
    },
    staleTime: 5 * 60 * 1000,
  })

  // quote with its real images filled in (fetched if not already known)
  const withImages = async (quote) => {
    if (!quote?.id) return quote
    const { quoteId, known } = imagesRef.current
    if (quoteId === quote.id && known.logo && known.signature) return quote
    const imgs = await fetchQuoteImages(quote.id)
    const sameQuote = quoteId === quote.id
    return {
      ...quote,
      ...(sameQuote && known.logo ? {} : { company_logo_url: imgs.company_logo_url }),
      ...(sameQuote && known.signature ? {} : { signatory_signature_url: imgs.signatory_signature_url }),
    }
  }

  // Called whenever quoteData is set from a saved quotation: start loading its
  // images in the background and merge them in when they arrive.
  const startImageLoad = (id) => {
    imagesRef.current = { quoteId: id, known: { logo: false, signature: false } }
    fetchQuoteImages(id).then(imgs => {
      const cur = imagesRef.current
      if (cur.quoteId !== id) return
      setQuoteData(prev => ({
        ...prev,
        ...(cur.known.logo ? {} : { company_logo_url: imgs.company_logo_url }),
        ...(cur.known.signature ? {} : { signatory_signature_url: imgs.signatory_signature_url }),
      }))
      imagesRef.current = { quoteId: id, known: { logo: true, signature: true } }
    }).catch(() => {}) // a failed fetch just leaves them unknown, so saves still skip them
  }

  const markImagesKnown = () => { imagesRef.current = { quoteId: null, known: { logo: true, signature: true } } }

  // Save payload for an existing quotation: drop any image not yet loaded.
  const withoutUnknownImages = (data) => {
    const { known } = imagesRef.current
    const out = { ...data }
    if (!known.logo) delete out.company_logo_url
    if (!known.signature) delete out.signatory_signature_url
    return out
  }
  const archiveMutation = useMutation({
    mutationFn: archiveQuotation,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['quotations'] })
      setArchiveConfirm(null)
      toast.success('Quotation archived')
    },
    onError: () => toast.error('Failed to archive'),
  })
  const requestApprovalMutation = useMutation({
    mutationFn: requestQuotationApproval,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['quotations'] })
      setApprovalModalOpen(false)
      setApprovalTargetQuote(null)
      setSelectedApproverId('')
      toast.success('Approval requested')
    },
    onError: (err) => toast.error(apiErrorMessage(err, 'Failed to request approval')),
  })
  const approveMutation = useMutation({
    mutationFn: approveQuotation,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['quotations'] })
      toast.success('Quotation approved and finalized')
    },
    onError: (err) => toast.error(apiErrorMessage(err, 'Failed to approve')),
  })
  const rejectMutation = useMutation({
    mutationFn: rejectQuotation,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['quotations'] })
      setRejectTarget(null)
      setRejectReason('')
      toast.success('Quotation disapproved')
    },
    onError: (err) => toast.error(apiErrorMessage(err, 'Failed to disapprove')),
  })
  const clientRejectMutation = useMutation({
    mutationFn: markQuotationClientRejected,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['quotations'] })
      setClientRejectTarget(null)
      setClientRejectNote('')
      toast.success('Quotation marked as rejected by the client')
    },
    onError: (err) => toast.error(apiErrorMessage(err, 'Failed to mark as client-rejected')),
  })
  const reverseClientRejectMutation = useMutation({
    mutationFn: reverseQuotationClientRejected,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['quotations'] })
      toast.success('Client-rejected mark reversed')
    },
    onError: (err) => toast.error(apiErrorMessage(err, 'Failed to reverse')),
  })

  const steps = quoteData.template_type === 'Solar' ? STEPS_SOLAR : STEPS_TRADITIONAL
  const isPreviewStep = steps[step] === 'Preview'
  // Finalized is a one-way door for everyone, Admin included — no exceptions.
  // The only way to change a Finalized quote's content is to Clone it into a
  // new Draft and route that through approval.
  const isFinalizedLocked = editingQuote?.status === 'Finalized'
  // While an approval request is pending, content is frozen for everyone
  // except Admin and the specific PM assigned to approve it — matches the
  // backend, which grants those two the same exception so they can fix
  // something during review without bouncing it back to Draft first.
  const isAssignedPendingApprover = editingQuote?.approval_status === 'pending' && editingQuote?.approval_requested_to_id === user?.id
  const isPendingLocked = editingQuote?.approval_status === 'pending' && !isAdmin() && !isAssignedPendingApprover
  const isLocked = isFinalizedLocked || isPendingLocked
  // Downloads are only for the finished document — everyone, regardless of
  // role, has to wait until the quote is actually Finalized.
  const canDownloadQuote = quoteData.status === 'Finalized'
  // Matches the backend's _can_edit: Admin or the quote's creator — and,
  // while QUOTATIONS_OPEN_TO_ALL is on (temporary), anyone with Quotations
  // write access. A quote visible only because it's pending someone's
  // approval doesn't otherwise make them the owner.
  const isOwner = (q) => isAdmin() || (QUOTATIONS_OPEN_TO_ALL && canWrite('quotations')) || q.created_by_user_id === user?.id

  const set = (field, value) => setQuoteData(prev => ({ ...prev, [field]: value }))

  // BOM total is already folded into calcAllScopeCostsTotal (Supply of Materials
  // per scope type is auto-priced from that type's own BOM) — don't add it again here.
  // total_contract_cost is always stored as the final Total Cost: scope costs,
  // minus the optional discount, plus the optional VAT on what's left.
  const calcTotal = (data = quoteData) => calcQuoteGrandTotal(data)

  // What every save payload sends for money: discount as a real number (the
  // field is a string in state, and '' would fail the backend's Decimal
  // validation), the VAT flag as a real boolean, and the final total.
  const quoteFinancials = (data = quoteData) => ({
    discount_amount: calcQuoteDiscount(data),
    include_vat: !!data.include_vat,
    total_contract_cost: calcTotal(data),
  })

  // Auto-generate Q-YYYY-NNN based on existing quotations for the current year
  const generateQuoteNumber = () => {
    const year = new Date().getFullYear()
    const yearPrefix = `Q-${year}-`
    const nums = quotations
      .filter(q => q.quote_number?.startsWith(yearPrefix))
      .map(q => parseInt(q.quote_number.slice(yearPrefix.length)) || 0)
    const next = nums.length > 0 ? Math.max(...nums) + 1 : 1
    return `${yearPrefix}${String(next).padStart(3, '0')}`
  }

  const openBuilder = (quote = null) => {
    const base = quote ? withDiscountField({ ...EMPTY_QUOTE, ...quote }) : { ...EMPTY_QUOTE, quote_number: generateQuoteNumber() }
    setQuoteData(base)
    if (quote) startImageLoad(quote.id)
    else markImagesKnown()
    setEditingQuote(quote)
    setStep(0)
    setView('builder')
  }

  const handleClone = async (quote) => {
    // The clone is a new quotation, so it needs the original's real logo and
    // signature (the list row doesn't carry them).
    let source = quote
    try {
      source = await withImages(quote)
    } catch {
      toast.error("Couldn't load the quotation's logo and signature. Try again.")
      return
    }
    markImagesKnown()
    // eslint-disable-next-line no-unused-vars
    const { id, created_at, updated_at, ...rest } = source
    setQuoteData(withDiscountField({
      ...EMPTY_QUOTE,
      ...rest,
      status: 'Draft',
      quote_number: generateQuoteNumber(),
      quotation_date: format(new Date(), 'yyyy-MM-dd'),
    }))
    setEditingQuote(null)
    setStep(0)
    setView('builder')
  }

  // Pre-fills the Projects page's "New Project" form from this (already
  // Finalized) quotation — the user still reviews and saves it themselves,
  // nothing is created automatically here.
  const handleCreateProject = (quote) => {
    const prefillProject = buildProjectPrefillFromQuotation(quote)
    const approver = projectManagers.find(pm => pm.id === quote.approval_requested_to_id)
    navigate('/projects', {
      state: {
        prefillProject,
        prefillApproverFirstName: approver?.first_name || '',
        prefillApproverLastName: approver?.last_name || '',
      },
    })
  }

  const applyCompany = (companyId) => {
    const c = companies.find(co => String(co.id) === String(companyId))
    if (!c) return
    // A company's own logo/signature replace the quotation's on purpose, so
    // they're now known (and will be saved). If the company has none, the
    // quotation keeps its existing image, still loading or not.
    if (c.logo_url) imagesRef.current.known.logo = true
    if (c.signature_url) imagesRef.current.known.signature = true
    setQuoteData(prev => ({
      ...prev,
      company_name: c.company_name || prev.company_name,
      company_short_name: c.short_name || prev.company_short_name,
      company_address: formatCompanyAddress(c) || prev.company_address,
      company_email: c.email || prev.company_email,
      company_telephone_number: c.telephone_number || prev.company_telephone_number,
      company_contact_number: c.contact_number || prev.company_contact_number,
      company_pcab_license: c.pcab_license || prev.company_pcab_license,
      company_letterhead_color: c.letterhead_color || prev.company_letterhead_color,
      company_logo_url: c.logo_url || prev.company_logo_url,
      company_footer: c.footer_text || prev.company_footer,
      company_payment_method: c.payment_method || prev.company_payment_method,
      signatory_name: c.default_signatory || prev.signatory_name,
      signatory_title: c.signatory_position || prev.signatory_title,
      signatory_signature_url: c.signature_url || prev.signatory_signature_url,
    }))
  }

  const handleSaveDraft = async () => {
    const data = { ...quoteData, ...quoteFinancials(), status: 'Draft' }
    if (editingQuote) {
      await updateMutation.mutateAsync({ id: editingQuote.id, data: withoutUnknownImages(data) })
      toast.success('Draft saved')
    } else {
      const created = await createMutation.mutateAsync(data)
      setEditingQuote(created)
      toast.success('Draft saved')
    }
  }

  // A checked Cost Type row (other than Supply, costed via BOM instead) needs its cost filled in —
  // checked per scope type, since costing is not shared across the whole quotation
  const scopeCostValid = (quoteData.scope_of_work_items || []).every(t => {
    const costing = t.costing || {}
    return FORM_SCOPES.every(s => s.skipCost || !costing[`scope_${s.key}`] || costing[s.costField] !== '')
  })

  // A discount bigger than everything it's deducted from would print a
  // negative/zero contract cost. Checked at Costing (where the costs it's
  // measured against are actually entered) and again before finalizing.
  const discountTooLarge = calcQuoteDiscount(quoteData) > calcAllScopeCostsTotal(quoteData.scope_of_work_items || [])
  const DISCOUNT_TOO_LARGE_MSG = 'Discount can’t be more than the total scope cost'

  // Returns an error message if the given step has unfilled required fields
  const validateStep = (stepName) => {
    if (stepName === 'Addressee') {
      if (!quoteData.addressee_name?.trim()) return 'Client / Addressee Name is required'
      if (!quoteData.attention_account_type) return 'Type of Account is required'
      if (!quoteData.attention_salutation) return 'Salutation is required'
      if (!quoteData.attention_first_name?.trim()) return 'First Name is required'
      if (!quoteData.attention_last_name?.trim()) return 'Last Name is required'
      if (!quoteData.subject?.trim()) return 'Subject is required'
    }
    if (stepName === 'Costing' && !scopeCostValid) return 'Every checked Cost Type needs a Contract Cost'
    if (stepName === 'Costing' && discountTooLarge) return DISCOUNT_TOO_LARGE_MSG
    if (stepName === 'Bill of Materials' && !allBomValid(quoteData.scope_of_work_items)) return 'Every custom or manually priced material needs a Source, and every material needs a price greater than 0 (or confirm it’s really 0)'
    if (stepName === 'Payment Terms' && !(quoteData.payment_term_items?.length > 0)) return 'Select a Payment Term'
    return null
  }

  // Returns all missing required fields across the full quote
  const validateForFinalize = () => {
    const errors = []
    if (!quoteData.addressee_name?.trim()) errors.push('Client / Addressee Name is required')
    if (!quoteData.attention_account_type) errors.push('Type of Account is required')
    if (!quoteData.attention_salutation) errors.push('Salutation is required')
    if (!quoteData.attention_first_name?.trim()) errors.push('First Name is required')
    if (!quoteData.attention_last_name?.trim()) errors.push('Last Name is required')
    if (!quoteData.subject?.trim()) errors.push('Subject is required')
    if (!scopeCostValid) errors.push('Every checked Cost Type needs a Contract Cost')
    if (discountTooLarge) errors.push(DISCOUNT_TOO_LARGE_MSG)
    if (!allBomValid(quoteData.scope_of_work_items)) errors.push('Every custom or manually priced material needs a Source, and every material needs a price greater than 0 (or confirm it’s really 0)')
    if (!(quoteData.payment_term_items?.length > 0)) errors.push('Select a Payment Term')
    return errors
  }

  const handleNext = () => {
    const error = validateStep(steps[step])
    if (error) { toast.error(error); return }
    setStep(s => Math.min(s + 1, steps.length - 1))
  }

  // Jumping via the step indicator (not just Next) must run the same
  // per-step checks — otherwise clicking straight to a later step skips
  // right past an invalid Bill of Materials or Costing step unnoticed.
  // Going backward never skips anything, so it's left unvalidated.
  const handleStepJump = (targetStep) => {
    for (let s = step; s < targetStep; s++) {
      const error = validateStep(steps[s])
      if (error) { toast.error(error); return }
    }
    setStep(targetStep)
  }

  const handleFinalize = async () => {
    const errors = validateForFinalize()
    if (errors.length > 0) {
      errors.forEach(e => toast.error(e))
      return
    }
    const data = { ...quoteData, ...quoteFinancials(), status: 'Finalized' }
    if (editingQuote) {
      await updateMutation.mutateAsync({ id: editingQuote.id, data: withoutUnknownImages(data) })
    } else {
      await createMutation.mutateAsync(data)
    }
    toast.success('Quotation finalized')
    setView('list')
  }

  // Roles that can't finalize directly must route through a PM instead —
  // saves the current draft, then opens the approver picker.
  const handleRequestApproval = async () => {
    const errors = validateForFinalize()
    if (errors.length > 0) {
      errors.forEach(e => toast.error(e))
      return
    }
    const data = { ...quoteData, ...quoteFinancials() }
    let quote
    if (editingQuote) {
      quote = await updateMutation.mutateAsync({ id: editingQuote.id, data: withoutUnknownImages(data) })
    } else {
      quote = await createMutation.mutateAsync(data)
      setEditingQuote(quote)
    }
    setApprovalTargetQuote(quote)
    setApprovalModalOpen(true)
  }

  const submitApprovalRequest = () => {
    if (!selectedApproverId || !approvalTargetQuote) return
    requestApprovalMutation.mutate({ id: approvalTargetQuote.id, approver_user_id: Number(selectedApproverId) })
  }

  // Downloads are only ever reachable once the quote is already Finalized
  // (canDownloadQuote gates the buttons), so this just generates the file —
  // no save/finalize side effect needed here anymore.
  const handleDownload = async (fmt) => {
    setDownloading(true)
    try {
      const ir = buildQuotationIR(await withImages(quoteData))
      const fileName = buildDocFileName('Quotation', quoteData.addressee_name)
      if (fmt === 'pdf') await downloadAsPdf(ir, `${fileName}.pdf`)
      else await downloadAsDocx(ir, `${fileName}.docx`)
      toast.success('Downloaded')
    } catch {
      toast.error('Download failed')
    }
    setDownloading(false)
  }

  // Quick-download straight from the list row — no need to open the builder
  // first. The row has everything except the logo and signature images,
  // which withImages fetches for this one quotation.
  const handleListDownload = async (q) => {
    setDownloadingListId(q.id)
    try {
      const full = await withImages({ ...EMPTY_QUOTE, ...q })
      const ir = buildQuotationIR(full)
      const fileName = buildDocFileName('Quotation', full.addressee_name)
      await downloadAsPdf(ir, `${fileName}.pdf`)
      toast.success('Downloaded')
    } catch {
      toast.error('Download failed')
    }
    setDownloadingListId(null)
  }

  const activeQuotes = quotations.filter(q => !q.archived)

  // Only Admin/PM can ever be an assigned approver, so only they get the tab.
  const canReviewApprovals = isAdmin() || hasRole('Project Manager')
  const pendingApprovalQuotes = activeQuotes.filter(q =>
    q.approval_status === 'pending' && (isAdmin() || q.approval_requested_to_id === user?.id)
  )

  // The period applies only when browsing: a search looks through every
  // quotation (any date), and Pending Approval always shows everything waiting.
  const searchWords = search.toLowerCase().split(/[\s,]+/).filter(Boolean)
  const searching = searchWords.length > 0
  const periodApplies = !searching && listTab !== 'pendingApproval' && period.kind !== 'all'
  const shownRange = periodRange(period.kind, period.anchor)
  // quotation_date (what's printed on the quote); a quote without one falls back to when it was created
  const quoteDay = (q) => q.quotation_date || (q.created_at ? String(q.created_at).slice(0, 10) : null)

  const filteredQuotes = (listTab === 'pendingApproval' ? pendingApprovalQuotes : activeQuotes).filter(q => {
    // Every word typed must appear somewhere in the client, subject, quote
    // number or address (any order) — "ayala makati" finds "Ayala Ave…, Makati City".
    const haystack = [
      q.addressee_name, q.subject, q.quote_number,
      formatAddress(addresseeAddress(q)), q.addressee_address,
    ].filter(Boolean).join(' ').toLowerCase()
    const matchSearch = searchWords.every(w => haystack.includes(w))
    const matchStatus = statusFilter === 'all' || q.status === statusFilter
    const day = quoteDay(q)
    const matchPeriod = !periodApplies || (!!day && day >= shownRange.start && day <= shownRange.end)
    return matchSearch && matchStatus && matchPeriod
  })

  const sortedQuotes = [...filteredQuotes].sort((a, b) => {
    switch (sortBy) {
      case 'name_az': return (a.addressee_name || '').localeCompare(b.addressee_name || '')
      case 'name_za': return (b.addressee_name || '').localeCompare(a.addressee_name || '')
      case 'date_old': return new Date(a.quotation_date || 0) - new Date(b.quotation_date || 0)
      case 'date_new':
      default: return new Date(b.quotation_date || 0) - new Date(a.quotation_date || 0)
    }
  })

  // ── Step content ──────────────────────────────────────────────
  const renderStep = () => {
    const s = steps[step]

    if (s === 'Template & Company') return (
      <div className="space-y-6">
        {activeCompanies.length > 0 && !isLocked && (
          <div className="bg-amber-50 border border-amber-200 rounded-lg p-4">
            <label className="block text-sm font-semibold text-amber-800 mb-2">Quick-fill from Company</label>
            <select
              onChange={e => applyCompany(e.target.value)}
              className="w-full px-3 py-2 border border-amber-300 rounded-md text-sm bg-white focus:outline-none focus:ring-2 focus:ring-amber-400"
              defaultValue=""
            >
              <option value="" disabled>Choose a company to auto-fill branding…</option>
              {activeCompanies.map(c => (
                <option key={c.id} value={c.id}>{c.company_name}{c.short_name ? ` (${c.short_name})` : ''}</option>
              ))}
            </select>
          </div>
        )}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <Field label="Quote Number">
            <input value={quoteData.quote_number} onChange={e => set('quote_number', e.target.value)}
              placeholder="e.g. Q-2026-001" className={inp} disabled={isLocked} />
          </Field>
          <Field label="Quotation Date">
            <input type="date" value={quoteData.quotation_date} onChange={e => set('quotation_date', e.target.value)} className={inp} disabled={isLocked} />
          </Field>
          <Field label="Company Name">
            <input value={quoteData.company_name} onChange={e => set('company_name', e.target.value)} className={inp} disabled={isLocked} />
          </Field>
          <Field label="Short Name">
            <input value={quoteData.company_short_name} onChange={e => set('company_short_name', e.target.value)} className={inp} disabled={isLocked} />
          </Field>
          <Field label="Company Address">
            <input value={quoteData.company_address} onChange={e => set('company_address', e.target.value)} className={inp} disabled={isLocked} />
          </Field>
          <Field label="PCAB License">
            <input value={quoteData.company_pcab_license} onChange={e => set('company_pcab_license', e.target.value)} className={inp} disabled={isLocked} />
          </Field>
          <Field label="Email">
            <input value={quoteData.company_email} onChange={e => set('company_email', e.target.value)} className={inp} disabled={isLocked} />
          </Field>
          <Field label="Telephone Number(s)">
            <input value={quoteData.company_telephone_number} onChange={e => set('company_telephone_number', e.target.value)}
              placeholder="One per line" className={inp} disabled={isLocked} />
          </Field>
          <Field label="Cellphone Number(s)">
            <input value={quoteData.company_contact_number} onChange={e => set('company_contact_number', e.target.value)}
              placeholder="One per line" className={inp} disabled={isLocked} />
          </Field>
          <Field label="Footer Text">
            <input value={quoteData.company_footer} onChange={e => set('company_footer', e.target.value)}
              placeholder="e.g. Registered contractor…" className={inp} disabled={isLocked} />
          </Field>
          <Field label="Signatory Name">
            <input value={quoteData.signatory_name} onChange={e => set('signatory_name', e.target.value)} className={inp} disabled={isLocked} />
          </Field>
          <Field label="Signatory Title">
            <input value={quoteData.signatory_title} onChange={e => set('signatory_title', e.target.value)} className={inp} disabled={isLocked} />
          </Field>
          <div className="md:col-span-2">
            <Field label="Payment Method">
              <textarea value={quoteData.company_payment_method} onChange={e => set('company_payment_method', e.target.value)}
                rows={5} placeholder={'Cash, cheque, or bank deposit. Kindly remit payments to the following account:\nBank            :  Metropolitan Bank & Trust Company (METROBANK)\nAccount Name  :  Alfredo Y. Gomez Electrical Contractor\nAccount No.     :  306-7-306517020'}
                className={`${inp} resize-y font-mono`} disabled={isLocked} />
              <p className="text-xs text-gray-400 mt-1">Auto-filled from the selected company above; printed exactly as typed.</p>
            </Field>
          </div>
        </div>
      </div>
    )

    if (s === 'Addressee') return (
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <Field label="Client / Addressee Name" required>
          <input value={quoteData.addressee_name} onChange={e => set('addressee_name', e.target.value)}
            placeholder="Client or company name" className={inp} disabled={isLocked} />
        </Field>
        <div className="md:col-span-2">
          <Field label="Address">
            <div className="space-y-2">
              <input value={quoteData.addressee_address_line1} placeholder="Address Line 1 (street, barangay)"
                onChange={e => set('addressee_address_line1', e.target.value)} className={inp} disabled={isLocked} />
              <input value={quoteData.addressee_address_line2} placeholder="Address Line 2 (unit, floor — optional)"
                onChange={e => set('addressee_address_line2', e.target.value)} className={inp} disabled={isLocked} />
              <div className="grid grid-cols-2 gap-2">
                <input value={quoteData.addressee_city} placeholder="City"
                  onChange={e => set('addressee_city', e.target.value)} className={inp} disabled={isLocked} />
                <input value={quoteData.addressee_state_province} placeholder="State / Province"
                  onChange={e => set('addressee_state_province', e.target.value)} className={inp} disabled={isLocked} />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input value={quoteData.addressee_postal_code} placeholder="Postal Code"
                  onChange={e => set('addressee_postal_code', e.target.value)} className={inp} disabled={isLocked} />
                <input value={quoteData.addressee_country} placeholder="Country"
                  onChange={e => set('addressee_country', e.target.value)} className={inp} disabled={isLocked} />
              </div>
            </div>
          </Field>
        </div>
        <div className="md:col-span-2">
          <label className="block text-sm font-medium text-gray-700 mb-1.5">
            Through (Attention To)<span className="text-red-500 ml-1">*</span>
          </label>
          <div className="border border-gray-200 rounded-lg p-4 space-y-3">
            <div>
              <label className="block text-xs text-gray-500 mb-1.5">Type of Account</label>
              <div className="flex items-center gap-5">
                {['Company Owned', 'Personal'].map(opt => (
                  <label key={opt} className="flex items-center gap-1.5 text-sm text-gray-700 cursor-pointer">
                    <input type="radio" name="quote_account_type" value={opt} required
                      checked={quoteData.attention_account_type === opt}
                      onChange={e => set('attention_account_type', e.target.value)}
                      disabled={isLocked}
                      className="text-gray-900 focus:ring-gray-400" />
                    {opt}
                  </label>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs text-gray-500 mb-1">Salutation</label>
                <select required value={quoteData.attention_salutation}
                  onChange={e => set('attention_salutation', e.target.value)}
                  disabled={isLocked}
                  className={inp}>
                  <option value="">Select...</option>
                  {salutations.map(s => <option key={s.id} value={s.value}>{s.value}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs text-gray-500 mb-1">First Name</label>
                <input type="text" required value={quoteData.attention_first_name}
                  onChange={e => set('attention_first_name', e.target.value)}
                  disabled={isLocked} className={inp} />
              </div>
              <div>
                <label className="block text-xs text-gray-500 mb-1">Last Name</label>
                <input type="text" required value={quoteData.attention_last_name}
                  onChange={e => set('attention_last_name', e.target.value)}
                  disabled={isLocked} className={inp} />
              </div>
            </div>
          </div>
        </div>
        <div className="md:col-span-2">
          <Field label="Subject" required>
            <input value={quoteData.subject} onChange={e => set('subject', e.target.value)}
              placeholder="e.g. Electrical Installation — Main Building" className={inp} disabled={isLocked} />
          </Field>
        </div>
      </div>
    )

    if (s === 'Solar Details') return (
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <Field label="System Size (kWp)">
          <input type="number" value={quoteData.system_size_kwp} onChange={e => set('system_size_kwp', parseFloat(e.target.value) || 0)} className={inp} disabled={isLocked} />
        </Field>
        <Field label="Project Cost (₱)">
          <input type="number" value={quoteData.project_cost} onChange={e => set('project_cost', parseFloat(e.target.value) || 0)} className={inp} disabled={isLocked} />
        </Field>
        <Field label="Estimated Monthly Savings (₱)">
          <input type="number" value={quoteData.estimated_savings} onChange={e => set('estimated_savings', parseFloat(e.target.value) || 0)} className={inp} disabled={isLocked} />
        </Field>
        <Field label="Return on Investment">
          <input value={quoteData.roi} onChange={e => set('roi', e.target.value)} placeholder="e.g. 5 years" className={inp} disabled={isLocked} />
        </Field>
        <Field label="Inverter Brand">
          <input value={quoteData.inverter_brand} onChange={e => set('inverter_brand', e.target.value)} className={inp} disabled={isLocked} />
        </Field>
        <Field label="Battery Brand">
          <input value={quoteData.battery_brand} onChange={e => set('battery_brand', e.target.value)} className={inp} disabled={isLocked} />
        </Field>
        <Field label="Panel Brand">
          <input value={quoteData.panel_brand} onChange={e => set('panel_brand', e.target.value)} className={inp} disabled={isLocked} />
        </Field>
      </div>
    )

    if (s === 'Scope of Works') return (
      <div className="space-y-6">
        <SowEditor
          items={quoteData.scope_of_work_items}
          onChange={items => set('scope_of_work_items', items)}
          sowTypes={sowTypes}
          disabled={isLocked}
        />

        {/* Optional flat discount — a separate field rather than a scope type,
            since it has no sub-items, BOM, or cost categories of its own. Only
            offered once there's a Scope of Works table for it to appear in. */}
        {(quoteData.scope_of_work_items || []).length > 0 && (
          <div className="border border-gray-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-gray-800">
                Discount <span className="text-xs font-normal text-gray-400">(optional)</span>
              </p>
              <p className="text-xs text-gray-500 mt-0.5">
                Deducted from the total and shown as a DISCOUNT line in the Scope of Works table.
              </p>
            </div>
            <div className="relative w-48">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-gray-400">₱</span>
              <input
                type="text" inputMode="decimal" placeholder="0.00"
                value={formatNumberDisplay(quoteData.discount_amount)}
                disabled={isLocked}
                onChange={e => {
                  const sanitized = sanitizeNumberInput(e.target.value)
                  if (sanitized === null) return
                  set('discount_amount', sanitized)
                }}
                onBlur={() => set('discount_amount', normalizeNumberInput(quoteData.discount_amount))}
                className={`${inp} pl-7 text-right`} />
            </div>
          </div>
        )}
      </div>
    )

    if (s === 'Costing') return (
      (quoteData.scope_of_work_items || []).length === 0 ? (
        <div className="text-center py-8 text-gray-400 text-sm border border-dashed border-gray-200 rounded-lg">
          No Scope of Work types selected yet — go back to Scope of Works first.
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {quoteData.scope_of_work_items.map(t => (
              <CostTypeEditor
                key={t.sow_type_id}
                label={t.sow_type_name}
                data={t.costing || emptyCosting()}
                bomTotal={calcBomTotal(t.bom_items || [])}
                disabled={isLocked}
                onChange={(field, value) => setQuoteData(prev => ({
                  ...prev,
                  scope_of_work_items: prev.scope_of_work_items.map(x =>
                    x.sow_type_id !== t.sow_type_id ? x : { ...x, costing: { ...(x.costing || emptyCosting()), [field]: value } }
                  ),
                }))}
              />
            ))}
          </div>

          {/* Where the price is assembled, in order: subtotal → discount → Direct
              Cost → VAT (on Direct Cost, so the discount is always applied first)
              → Total Cost. VAT lives here because this is the one place every
              line it depends on is visible together. */}
          <div className="border border-gray-200 rounded-lg px-4 py-3 text-sm space-y-1.5 max-w-sm ml-auto">
            {calcQuoteDiscount(quoteData) > 0 && (
              <>
                <div className="flex justify-between text-gray-600">
                  <span>Subtotal</span>
                  <span className="tabular-nums">₱{peso2(calcAllScopeCostsTotal(quoteData.scope_of_work_items))}</span>
                </div>
                <div className="flex justify-between text-gray-600">
                  <span>Discount</span>
                  <span className={`tabular-nums ${discountTooLarge ? 'text-red-600 font-medium' : ''}`}>
                    −₱{peso2(calcQuoteDiscount(quoteData))}
                  </span>
                </div>
              </>
            )}
            <div className={`flex justify-between ${quoteData.include_vat ? 'text-gray-600' : 'font-semibold text-gray-900'} ${calcQuoteDiscount(quoteData) > 0 ? 'pt-1.5 border-t border-gray-100' : ''}`}>
              <span>Direct Cost</span>
              <span className="tabular-nums">₱{peso2(calcQuoteDirectCost(quoteData))}</span>
            </div>
            <div className="flex justify-between items-center text-gray-600">
              <label className={`flex items-center gap-2 ${isLocked ? 'cursor-not-allowed' : 'cursor-pointer'}`}>
                <input type="checkbox" checked={!!quoteData.include_vat} disabled={isLocked}
                  onChange={e => set('include_vat', e.target.checked)}
                  className="w-4 h-4 rounded accent-gray-800" />
                <span>Add VAT ({Math.round(VAT_RATE * 100)}%)</span>
              </label>
              {quoteData.include_vat && <span className="tabular-nums">₱{peso2(calcQuoteVat(quoteData))}</span>}
            </div>
            {quoteData.include_vat && (
              <div className="flex justify-between font-semibold text-gray-900 pt-1.5 border-t border-gray-100">
                <span>Total Cost</span>
                <span className="tabular-nums">₱{peso2(calcTotal())}</span>
              </div>
            )}
            {discountTooLarge && <p className="text-xs text-red-600">{DISCOUNT_TOO_LARGE_MSG}</p>}
          </div>
        </div>
      )
    )

    if (s === 'Bill of Materials') return (
      <BOMTabsEditor
        scopeOfWorkItems={quoteData.scope_of_work_items}
        onChange={(sowTypeId, items) => setQuoteData(prev => ({
          ...prev,
          scope_of_work_items: prev.scope_of_work_items.map(x =>
            x.sow_type_id !== sowTypeId ? x : { ...x, bom_items: items }
          ),
        }))}
        materials={activeMaterials}
        materialTypes={materialTypes}
        inventoryRecords={inventoryRecords}
        suppliers={suppliers}
        disabled={isLocked}
      />
    )

    if (s === 'Other Notes and Exclusions') return (
      <TemplateChecklistEditor items={quoteData.other_items} onChange={items => set('other_items', items)}
        templates={otherNoteTemplates} disabled={isLocked}
        emptyLabel="No notes/exclusions set up yet — add some in Settings first." />
    )

    if (s === 'Payment Terms') return (
      <div>
        <p className="text-xs text-gray-400 mb-3">Select one payment term. <span className="text-red-500">*</span> Required</p>
        <TemplateChecklistEditor items={quoteData.payment_term_items} onChange={items => set('payment_term_items', items)}
          templates={paymentTermTemplates} disabled={isLocked} singleSelect
          emptyLabel="No payment terms set up yet — add some in Settings first." />
      </div>
    )

    if (s === 'Preview') return (
      <QuotePreview quote={{ ...quoteData, total_contract_cost: calcTotal() }} />
    )
  }

  if (!canSeeNav('/quotations')) {
    return (
      <Layout>
        <div className="p-8 text-center text-gray-400">You don&apos;t have access to this page.</div>
      </Layout>
    )
  }

  // ── LIST VIEW ─────────────────────────────────────────────────
  if (view === 'list') return (
    <Layout>
      <div className="p-8">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">Quotations</h1>
            <p className="text-sm text-gray-500 mt-1">Create and manage project quotations</p>
          </div>
          {canWrite('quotations') && (
            <button onClick={() => openBuilder()}
              className="flex items-center gap-2 bg-gray-900 text-white px-4 py-2 rounded-md text-sm font-medium hover:bg-gray-700">
              <Plus size={16} /> New Quotation
            </button>
          )}
        </div>

        {/* Tabs — Pending My Approval only shown to Admin/PM, the only roles
            that can ever be an assigned approver */}
        {canReviewApprovals && (
          <div className="flex gap-1 mb-4 border-b border-gray-200">
            {[['all', 'All Quotations'], ['pendingApproval', `Pending Approval${pendingApprovalQuotes.length > 0 ? ` (${pendingApprovalQuotes.length})` : ''}`]].map(([val, label]) => (
              <button key={val} onClick={() => setListTab(val)}
                className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${listTab === val ? 'border-gray-900 text-gray-900' : 'border-transparent text-gray-500 hover:text-gray-700'}`}>
                {label}
              </button>
            ))}
          </div>
        )}

        {/* Search + filter bar */}
        <div className="flex gap-3 mb-4">
          <div className="relative flex-1">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
            <input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search by client, subject, quote number, or address (all dates)…"
              className="w-full pl-9 pr-3 py-2 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-gray-400"
            />
          </div>
          <select
            value={statusFilter}
            onChange={e => setStatusFilter(e.target.value)}
            className="px-3 py-2 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-gray-400"
          >
            <option value="all">All Statuses</option>
            <option value="Draft">Draft</option>
            <option value="Finalized">Finalized</option>
          </select>
          <select
            value={sortBy}
            onChange={e => setSortBy(e.target.value)}
            className="px-3 py-2 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-gray-400"
          >
            <option value="date_new">Date (Newest)</option>
            <option value="date_old">Date (Oldest)</option>
            <option value="name_az">Name (A → Z)</option>
            <option value="name_za">Name (Z → A)</option>
          </select>
        </div>

        {/* Period (by quotation date) — browsing only; search covers all dates */}
        {listTab !== 'pendingApproval' && (
          <div className="flex items-center gap-3 mb-4 flex-wrap">
            <PeriodPicker kind={period.kind} anchor={period.anchor} onChange={setPeriod} />
            {searching && period.kind !== 'all' && (
              <span className="text-xs text-gray-500 bg-gray-100 rounded px-2 py-1">Searching all dates</span>
            )}
          </div>
        )}

        {isLoading ? (
          <div className="space-y-3">
            {[1, 2, 3].map(i => <div key={i} className="h-20 bg-gray-100 rounded-lg animate-pulse" />)}
          </div>
        ) : activeQuotes.length === 0 ? (
          <div className="text-center py-20 text-gray-400">
            <FileText size={48} className="mx-auto mb-4 text-gray-300" />
            <p className="text-lg font-medium text-gray-600">No quotations yet</p>
            <p className="text-sm mt-1">Click &quot;New Quotation&quot; to create your first one.</p>
          </div>
        ) : filteredQuotes.length === 0 ? (
          <div className="text-center py-12 text-gray-400">
            <Search size={36} className="mx-auto mb-3 text-gray-300" />
            <p className="text-sm font-medium text-gray-500">
              {periodApplies ? `No quotations dated ${periodLabel(period.kind, period.anchor)}` : 'No quotations match your search'}
            </p>
            {periodApplies && <p className="text-xs mt-1">Use ◀ ▶ to see other periods, or search to look through all dates.</p>}
          </div>
        ) : (
          <div className="space-y-3">
            {sortedQuotes.map(q => (
              <div key={q.id} className="bg-white border border-gray-200 rounded-lg p-4 flex items-center justify-between gap-4 hover:shadow-sm transition-shadow">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-3 flex-wrap">
                    <span className="font-semibold text-gray-900">{q.addressee_name || 'Unnamed'}</span>
                    <span className="px-2 py-0.5 bg-gray-100 text-gray-600 rounded text-xs">{q.template_type}</span>
                    <span className={`px-2 py-0.5 rounded text-xs font-medium ${STATUS_COLORS[q.status] || 'bg-gray-100 text-gray-600'}`}>{q.status}</span>
                    {q.approval_status === 'pending' && (
                      <span className="px-2 py-0.5 bg-blue-100 text-blue-700 rounded text-xs font-medium">Pending Approval</span>
                    )}
                    {q.approval_status === 'pending' && isQuoteStalled(q) && (
                      <span className="px-2 py-0.5 bg-orange-100 text-orange-700 rounded text-xs font-medium">Stalled</span>
                    )}
                    {q.approval_status === 'rejected' && (
                      <span className="px-2 py-0.5 bg-red-100 text-red-700 rounded text-xs font-medium" title={q.approval_note || undefined}>Disapproved</span>
                    )}
                    {q.client_rejected && (
                      <span className="px-2 py-0.5 bg-gray-800 text-white rounded text-xs font-medium" title={q.client_rejected_note || 'Rejected by the client — not convertible into a Project'}>
                        Client Rejected
                      </span>
                    )}
                    {projectByQuoteId[q.id] && (
                      <button onClick={() => navigate(`/projects/${projectByQuoteId[q.id].id}`)}
                        className="px-2 py-0.5 bg-emerald-100 text-emerald-700 rounded text-xs font-medium hover:bg-emerald-200 flex items-center gap-1"
                        title={`View project "${projectByQuoteId[q.id].project_name}"`}>
                        <Link2 size={11} /> Project Created
                      </button>
                    )}
                    {q.quote_number && <span className="text-xs text-gray-400">#{q.quote_number}</span>}
                  </div>
                  <div className="text-sm text-gray-500 mt-1 flex flex-wrap gap-3">
                    {q.subject && <span>{q.subject}</span>}
                    {q.quotation_date && <span>{format(new Date(q.quotation_date + 'T00:00:00'), 'MMM d, yyyy')}</span>}
                    {q.total_contract_cost > 0 && (
                      <span className="font-medium text-gray-700">₱{Number(q.total_contract_cost).toLocaleString()}</span>
                    )}
                  </div>
                </div>
                <div className="flex gap-1 flex-shrink-0">
                  {q.approval_status === 'pending' && (isAdmin() || q.approval_requested_to_id === user?.id) && (
                    <>
                      <button onClick={() => approveMutation.mutate(q.id)} disabled={approveMutation.isPending}
                        className="p-1.5 rounded hover:bg-emerald-50 text-gray-400 hover:text-emerald-600 disabled:opacity-50" title="Approve & Finalize">
                        <ThumbsUp size={15} />
                      </button>
                      <button onClick={() => { setRejectTarget(q); setRejectReason('') }}
                        className="p-1.5 rounded hover:bg-red-50 text-gray-400 hover:text-red-600" title="Disapprove">
                        <ThumbsDown size={15} />
                      </button>
                    </>
                  )}
                  {canWrite('quotations') && isOwner(q) && (
                    q.status === 'Finalized' ? (
                      <span className="p-1.5 text-gray-300" title="Finalized — no longer editable. Clone it to make changes.">
                        <Lock size={15} />
                      </span>
                    ) : (
                      <button onClick={() => openBuilder(q)} className="p-1.5 rounded hover:bg-gray-100 text-gray-400 hover:text-gray-600" title="Edit">
                        <Pencil size={15} />
                      </button>
                    )
                  )}
                  {/* Assigned approver isn't the owner, so they have no other way into
                      the builder for a quote pending their own decision. */}
                  {!isOwner(q) && q.approval_status === 'pending' && q.approval_requested_to_id === user?.id && (
                    <button onClick={() => openBuilder(q)} className="p-1.5 rounded hover:bg-gray-100 text-gray-400 hover:text-gray-600" title="Edit (pending your approval)">
                      <Pencil size={15} />
                    </button>
                  )}
                  {q.status === 'Finalized' && canViewFinalizedBuilder && (
                    <button onClick={() => openBuilder(q)} className="p-1.5 rounded hover:bg-gray-100 text-gray-400 hover:text-gray-600"
                      title="View full builder (read-only) — Finalized, editing is disabled">
                      <ListChecks size={15} />
                    </button>
                  )}
                  {q.status === 'Finalized' && !q.client_rejected && !projectByQuoteId[q.id] && (isOwner(q) || hasRole('Project Manager')) && (
                    <button onClick={() => { setClientRejectTarget(q); setClientRejectNote('') }}
                      className="p-1.5 rounded hover:bg-gray-100 text-gray-400 hover:text-gray-800" title="Mark as Rejected by Client">
                      <UserX size={15} />
                    </button>
                  )}
                  {q.client_rejected && isAdmin() && (
                    <button onClick={() => reverseClientRejectMutation.mutate(q.id)} disabled={reverseClientRejectMutation.isPending}
                      className="p-1.5 rounded hover:bg-gray-100 text-gray-400 hover:text-gray-600 disabled:opacity-50" title="Reverse Client Rejected (Admin only)">
                      <RotateCcw size={15} />
                    </button>
                  )}
                  {canWrite('quotations') && (
                    <button onClick={() => handleClone(q)} className="p-1.5 rounded hover:bg-gray-100 text-gray-400 hover:text-gray-600" title="Clone / Duplicate">
                      <Copy size={15} />
                    </button>
                  )}
                  <button
                    onClick={() => { setQuoteData({ ...EMPTY_QUOTE, ...q }); startImageLoad(q.id); setView('preview') }}
                    className="p-1.5 rounded hover:bg-gray-100 text-gray-400 hover:text-gray-600" title="Preview">
                    <Eye size={15} />
                  </button>
                  {q.status === 'Finalized' && (
                    <button onClick={() => handleListDownload(q)} disabled={downloadingListId === q.id}
                      className="p-1.5 rounded hover:bg-gray-100 text-gray-400 hover:text-gray-600 disabled:opacity-50 disabled:cursor-wait"
                      title="Download PDF">
                      <Download size={15} />
                    </button>
                  )}
                  {q.status === 'Finalized' && !q.client_rejected && canWrite('projects') && !projectByQuoteId[q.id] && (
                    <button onClick={() => handleCreateProject(q)}
                      className="p-1.5 rounded hover:bg-emerald-50 text-gray-400 hover:text-emerald-600" title="Create Project from this Quotation">
                      <Briefcase size={15} />
                    </button>
                  )}
                  {canWrite('quotations') && isOwner(q) && (
                    <button onClick={() => setArchiveConfirm(q)} className="p-1.5 rounded hover:bg-gray-100 text-gray-400 hover:text-red-500" title="Archive">
                      <Archive size={15} />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Disapprove approval dialog */}
        {rejectTarget && (
          <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50">
            <div className="bg-white rounded-lg shadow-xl w-full max-w-sm m-4 p-6">
              <h3 className="text-lg font-semibold text-gray-900 mb-2">Disapprove Quotation</h3>
              <p className="text-sm text-gray-500 mb-3">
                Disapprove <strong>{rejectTarget.addressee_name || 'this quotation'}</strong> and send it back to Draft?
              </p>
              <label className="block text-xs font-medium text-gray-700 mb-1">Reason <span className="text-red-500">*</span></label>
              <textarea value={rejectReason} onChange={e => setRejectReason(e.target.value)} rows={3} autoFocus
                placeholder="Let the requester know what needs to change…"
                className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm mb-4 focus:outline-none focus:ring-2 focus:ring-gray-400" />
              <div className="flex justify-end gap-2">
                <button onClick={() => { setRejectTarget(null); setRejectReason('') }} className="px-4 py-2 text-sm border border-gray-300 rounded-md hover:bg-gray-50">Cancel</button>
                <button onClick={() => rejectMutation.mutate({ id: rejectTarget.id, reason: rejectReason.trim() })}
                  disabled={!rejectReason.trim() || rejectMutation.isPending}
                  className="flex items-center gap-2 px-4 py-2 text-sm bg-red-500 text-white rounded-md hover:bg-red-600 disabled:opacity-50">
                  <ThumbsDown size={14} /> Disapprove
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Mark as Rejected by Client dialog */}
        {clientRejectTarget && (
          <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50">
            <div className="bg-white rounded-lg shadow-xl w-full max-w-sm m-4 p-6">
              <h3 className="text-lg font-semibold text-gray-900 mb-2">Mark as Rejected by Client</h3>
              <p className="text-sm text-gray-500 mb-3">
                Mark <strong>{clientRejectTarget.addressee_name || 'this quotation'}</strong> as rejected by the client?
                This can&apos;t be converted into a Project afterward, and only an Admin can undo it.
              </p>
              <label className="block text-xs font-medium text-gray-700 mb-1">Reason (optional)</label>
              <textarea value={clientRejectNote} onChange={e => setClientRejectNote(e.target.value)} rows={3} autoFocus
                placeholder="e.g. went with another contractor, budget fell through…"
                className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm mb-4 focus:outline-none focus:ring-2 focus:ring-gray-400" />
              <div className="flex justify-end gap-2">
                <button onClick={() => { setClientRejectTarget(null); setClientRejectNote('') }} className="px-4 py-2 text-sm border border-gray-300 rounded-md hover:bg-gray-50">Cancel</button>
                <button onClick={() => clientRejectMutation.mutate({ id: clientRejectTarget.id, note: clientRejectNote.trim() })}
                  disabled={clientRejectMutation.isPending}
                  className="flex items-center gap-2 px-4 py-2 text-sm bg-gray-800 text-white rounded-md hover:bg-gray-900 disabled:opacity-50">
                  <UserX size={14} /> Mark Rejected
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Archive confirm dialog */}
        {archiveConfirm && (
          <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50">
            <div className="bg-white rounded-lg shadow-xl w-full max-w-sm m-4 p-6">
              <h3 className="text-lg font-semibold text-gray-900 mb-2">Archive Quotation</h3>
              <p className="text-sm text-gray-500 mb-6">Archive quotation for <strong>{archiveConfirm.addressee_name || 'this client'}</strong>?</p>
              <div className="flex justify-end gap-2">
                <button onClick={() => setArchiveConfirm(null)} className="px-4 py-2 text-sm border border-gray-300 rounded-md hover:bg-gray-50">Cancel</button>
                <button onClick={() => archiveMutation.mutate(archiveConfirm.id)}
                  className="flex items-center gap-2 px-4 py-2 text-sm bg-red-500 text-white rounded-md hover:bg-red-600">
                  <Archive size={14} /> Archive
                </button>
              </div>
            </div>
          </div>
        )}

      </div>
    </Layout>
  )

  // ── FULL PREVIEW (from list) ──────────────────────────────────
  if (view === 'preview') return (
    <Layout>
      <div className="p-8">
        <div className="mb-6 flex items-center gap-4 print:hidden">
          <button onClick={() => setView('list')} className="flex items-center gap-2 px-3 py-1.5 border border-gray-300 rounded-md text-sm hover:bg-gray-50">
            <ArrowLeft size={15} /> Back
          </button>
          {!canDownloadQuote && (
            <span className="text-xs text-gray-400">Print and downloads available once finalized</span>
          )}
          {canDownloadQuote && (
          <button
            onClick={() => withImages(quoteData).then(q => printPdf(buildQuotationIR(q))).catch(() => toast.error('Print failed — check your popup blocker'))}
            className="flex items-center gap-2 px-4 py-2 text-sm border border-gray-300 rounded-md hover:bg-gray-50">
            <Printer size={15} /> Print
          </button>
          )}
          {canDownloadQuote && (
          <button
            onClick={async () => {
              setDownloading(true)
              try {
                const ir = buildQuotationIR(await withImages(quoteData))
                await downloadAsDocx(ir, `${buildDocFileName('Quotation', quoteData.addressee_name)}.docx`)
              } catch {
                toast.error('Download failed')
              } finally {
                setDownloading(false)
              }
            }}
            disabled={downloading}
            className="flex items-center gap-2 px-4 py-2 text-sm border border-gray-300 rounded-md hover:bg-gray-50 disabled:opacity-50">
            <Download size={15} /> {downloading ? 'Generating…' : 'Download Word'}
          </button>
          )}
          {canDownloadQuote && (
          <button
            onClick={async () => {
              setDownloading(true)
              try {
                const ir = buildQuotationIR(await withImages(quoteData))
                await downloadAsPdf(ir, `${buildDocFileName('Quotation', quoteData.addressee_name)}.pdf`)
              } catch {
                toast.error('Download failed')
              } finally {
                setDownloading(false)
              }
            }}
            disabled={downloading}
            className="flex items-center gap-2 px-4 py-2 text-sm border border-gray-300 rounded-md hover:bg-gray-50 disabled:opacity-50">
            <Download size={15} /> {downloading ? 'Generating…' : 'Download PDF'}
          </button>
          )}
        </div>
        <ApprovalHistoryPanel history={quoteData.approval_history} />
        <QuotePreview quote={quoteData} />
      </div>
    </Layout>
  )

  // ── BUILDER VIEW ──────────────────────────────────────────────
  return (
    <Layout>
      <div className="p-8">
        {/* Builder header */}
        <div className="mb-6 flex items-center gap-3">
          <button onClick={() => setView('list')} className="flex items-center gap-2 px-3 py-1.5 border border-gray-300 rounded-md text-sm hover:bg-gray-50">
            <ArrowLeft size={15} /> Back
          </button>
          <h1 className="text-xl font-bold text-gray-900">
            {isLocked ? 'View Quotation' : editingQuote ? 'Edit Quotation' : 'New Quotation'}
          </h1>
          {editingQuote && (
            <span className={`px-2 py-0.5 rounded text-xs font-medium ${STATUS_COLORS[editingQuote.status] || 'bg-gray-100 text-gray-600'}`}>
              {editingQuote.status}
            </span>
          )}
        </div>

        {/* Finalized lock banner — reachable via the read-only builder view
            (Admin/PM/PC only, see canViewFinalizedBuilder), and kept as a
            defensive last line for any other path that ever reaches here. */}
        {isFinalizedLocked && (
          <div className="mb-4 flex items-center gap-2 bg-amber-50 border border-amber-200 rounded-lg px-4 py-3 text-amber-800">
            <Lock size={15} />
            <span className="text-sm font-medium">This quotation is Finalized — fields are read-only. Clone it to make changes.</span>
          </div>
        )}

        {/* Pending-approval lock banner — content is frozen for everyone
            except Admin and the assigned approver, so the approver's
            decision can never end up applying to different content than
            they reviewed. Admin/PM can also still Finalize directly below
            to bypass the request entirely. */}
        {isPendingLocked && (
          <div className="mb-4 flex items-center gap-2 bg-blue-50 border border-blue-200 rounded-lg px-4 py-3 text-blue-800">
            <Lock size={15} />
            <span className="text-sm font-medium">
              This quotation has a pending approval request — fields are read-only until the approver responds.
              {canFinalizeDirectly && ' You can still Finalize it directly below to bypass the request.'}
            </span>
          </div>
        )}

        {/* Editable-while-pending note — shown only to the two roles the
            backend actually exempts from the lock above. */}
        {editingQuote?.approval_status === 'pending' && !isPendingLocked && (
          <div className="mb-4 flex items-center gap-2 bg-blue-50 border border-blue-200 rounded-lg px-4 py-3 text-blue-800">
            <Clock size={15} />
            <span className="text-sm font-medium">
              This quotation has a pending approval request. As {isAssignedPendingApprover ? 'the assigned approver' : 'an Admin'}, you can still edit it before deciding.
            </span>
          </div>
        )}

        {/* Disapproval banner — shows why the assigned PM sent this back */}
        {quoteData.approval_status === 'rejected' && (
          <div className="mb-4 flex items-start gap-2 bg-red-50 border border-red-200 rounded-lg px-4 py-3">
            <AlertCircle size={15} className="text-red-500 flex-shrink-0 mt-0.5" />
            <div className="text-sm text-red-800">
              <span className="font-medium">This quotation was disapproved.</span>
              {quoteData.approval_note && <p className="text-red-700 mt-0.5">{quoteData.approval_note}</p>}
            </div>
          </div>
        )}

        {/* Client-rejected banner — a business outcome, distinct from the internal approval above */}
        {quoteData.client_rejected && (
          <div className="mb-4 flex items-start gap-2 bg-gray-100 border border-gray-300 rounded-lg px-4 py-3">
            <UserX size={15} className="text-gray-600 flex-shrink-0 mt-0.5" />
            <div className="text-sm text-gray-800">
              <span className="font-medium">This quotation was rejected by the client — it can no longer be converted into a Project.</span>
              {quoteData.client_rejected_note && <p className="text-gray-600 mt-0.5">{quoteData.client_rejected_note}</p>}
            </div>
          </div>
        )}

        <ApprovalHistoryPanel history={quoteData.approval_history} />

        <StepIndicator steps={steps} current={step} onStepClick={handleStepJump} canJump={!!editingQuote} />

        {/* Step card */}
        <div className="bg-white border border-gray-200 rounded-lg">
          <div className="px-6 py-4 border-b border-gray-100">
            <h2 className="text-base font-semibold text-gray-900">{steps[step]}</h2>
          </div>
          <div className="px-6 py-6">
            {renderStep()}
          </div>
        </div>

        {/* Navigation */}
        <div className="flex items-center justify-between mt-6">
          <button onClick={() => setStep(s => Math.max(s - 1, 0))} disabled={step === 0}
            className="flex items-center gap-2 px-4 py-2 text-sm border border-gray-300 rounded-md hover:bg-gray-50 disabled:opacity-40">
            <ArrowLeft size={15} /> Back
          </button>

          <div className="flex gap-3">
            {!isLocked && (
              <button onClick={handleSaveDraft} disabled={createMutation.isPending || updateMutation.isPending}
                className="px-4 py-2 text-sm border border-gray-300 rounded-md hover:bg-gray-50 disabled:opacity-50">
                Save Draft
              </button>
            )}

            {isPreviewStep ? (
              <>
                {!canDownloadQuote && (
                  <span className="text-xs text-gray-400 self-center">Downloads available once finalized</span>
                )}
                {canDownloadQuote && (
                <button onClick={() => handleDownload('docx')} disabled={downloading}
                  className="flex items-center gap-2 px-4 py-2 text-sm border border-blue-300 text-blue-700 rounded-md hover:bg-blue-50 disabled:opacity-50">
                  <Download size={15} /> {downloading ? 'Generating…' : 'Download Word'}
                </button>
                )}
                {canDownloadQuote && (
                <button onClick={() => handleDownload('pdf')} disabled={downloading}
                  className="flex items-center gap-2 px-4 py-2 text-sm border border-blue-300 text-blue-700 rounded-md hover:bg-blue-50 disabled:opacity-50">
                  <Download size={15} /> {downloading ? 'Generating…' : 'Download PDF'}
                </button>
                )}
                {canFinalizeDirectly ? (
                  // Deliberately gated on isFinalizedLocked, not isLocked — finalizing
                  // directly is exactly how Admin/PM supersede a pending approval
                  // request, so this must stay available while content is otherwise
                  // frozen for editing (isPendingLocked).
                  !isFinalizedLocked && (
                    <button onClick={handleFinalize} disabled={updateMutation.isPending || createMutation.isPending}
                      className="flex items-center gap-2 px-4 py-2 text-sm bg-emerald-600 text-white rounded-md hover:bg-emerald-700 disabled:opacity-50">
                      <CheckCircle size={15} /> Finalize Quote
                    </button>
                  )
                ) : !isLocked && (
                    <button onClick={handleRequestApproval} disabled={updateMutation.isPending || createMutation.isPending}
                      className="flex items-center gap-2 px-4 py-2 text-sm bg-emerald-600 text-white rounded-md hover:bg-emerald-700 disabled:opacity-50">
                      <Send size={15} /> Request Approval
                    </button>
                  )}
              </>
            ) : (
              <button onClick={handleNext}
                className="flex items-center gap-2 px-4 py-2 text-sm bg-amber-500 text-white rounded-md hover:bg-amber-600">
                Next →
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Request Approval — pick which PM should review this quote */}
      {approvalModalOpen && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50">
          <div className="bg-white rounded-lg shadow-xl w-full max-w-sm m-4 p-6">
            <h3 className="text-lg font-semibold text-gray-900 mb-2">Request Approval</h3>
            <p className="text-sm text-gray-500 mb-4">Select a Project Manager to review and approve this quotation.</p>
            {projectManagers.length === 0 ? (
              <p className="text-sm text-amber-600 mb-4">No active Project Manager accounts found — ask an Admin to set one up first.</p>
            ) : (
              <select value={selectedApproverId} onChange={e => setSelectedApproverId(e.target.value)}
                className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm mb-4 focus:outline-none focus:ring-2 focus:ring-gray-400">
                <option value="">Select a Project Manager...</option>
                {projectManagers.map(pm => (
                  <option key={pm.id} value={pm.id}>
                    {[pm.first_name, pm.last_name].filter(Boolean).join(' ') || pm.email}
                  </option>
                ))}
              </select>
            )}
            <div className="flex justify-end gap-2">
              <button onClick={() => { setApprovalModalOpen(false); setSelectedApproverId('') }}
                className="px-4 py-2 text-sm border border-gray-300 rounded-md hover:bg-gray-50">Cancel</button>
              <button onClick={submitApprovalRequest}
                disabled={!selectedApproverId || requestApprovalMutation.isPending}
                className="flex items-center gap-2 px-4 py-2 text-sm bg-emerald-600 text-white rounded-md hover:bg-emerald-700 disabled:opacity-50">
                <Send size={14} /> Send Request
              </button>
            </div>
          </div>
        </div>
      )}
    </Layout>
  )
}
