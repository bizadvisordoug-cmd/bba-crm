'use client'

import { useState, useMemo, useEffect } from 'react'
import { useSearchParams } from 'next/navigation'
import { motion, AnimatePresence } from 'framer-motion'
import { Plus, Search, Filter, Trash2, Download, Upload, X } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/Button'
import { GlassCard } from '@/components/ui/GlassCard'
import { StageBadge, StatusBadge } from '@/components/ui/Badge'
import { Avatar } from '@/components/ui/Avatar'
import { LeadDrawer } from '@/components/crm/LeadDrawer'
import { LeadFormModal } from '@/components/crm/LeadFormModal'
import { LeadImportModal } from '@/components/crm/LeadImportModal'
import { BulkEditBar } from '@/components/crm/BulkEditBar'
import { formatDate, formatCurrency, isOverdue, PIPELINE_STAGES } from '@/lib/utils'
import { getPOSSystems } from '@/lib/pos-systems'
import type { Lead, PipelineStage, LeadStatus } from '@/types'

interface CRMClientProps {
  leads: Lead[]
  currentUserId: string
  isAdmin: boolean
  canDeleteLeads: boolean
  reps: { id: string; name: string; email: string }[]
}

export function CRMClient({ leads: initialLeads, currentUserId, isAdmin, canDeleteLeads, reps }: CRMClientProps) {
  const searchParams = useSearchParams()
  const [leads, setLeads] = useState<Lead[]>(initialLeads)
  const [search, setSearch] = useState('')
  const [filterRep, setFilterRep] = useState('')
  const [filterStage, setFilterStage] = useState('')
  const [filterStatus, setFilterStatus] = useState('')
  const [filterPOS, setFilterPOS] = useState('')
  const [posSystems, setPosSystems] = useState<string[]>([])
  const [selectedLead, setSelectedLead] = useState<Lead | null>(null)

  // The allowed POS list is per user, so it is fetched rather than imported
  useEffect(() => { getPOSSystems().then(setPosSystems) }, [])

  // Handle lead query parameter from URL
  useEffect(() => {
    const leadId = searchParams.get('lead')
    if (leadId) {
      const lead = leads.find(l => l.id === leadId)
      if (lead) {
        setSelectedLead(lead)
      }
    }
  }, [searchParams, leads])
  const [showAddModal, setShowAddModal] = useState(false)
  const [showImportModal, setShowImportModal] = useState(false)
  const [showFilters, setShowFilters] = useState(false)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [deleteInProgress, setDeleteInProgress] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [showExportMenu, setShowExportMenu] = useState(false)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [bulkNotice, setBulkNotice] = useState('')

  const filtered = useMemo(() => {
    return leads.filter(l => {
      const q = search.toLowerCase()
      if (q) {
        const businessMatch = (l.business_name || l.business?.business_name || '').toLowerCase().includes(q)
        const ownerMatch = (l.owner_name || l.owner?.name || '').toLowerCase().includes(q)
        const emailMatch = (l.email || '').toLowerCase().includes(q)
        if (!businessMatch && !ownerMatch && !emailMatch) return false
      }
      if (filterRep && l.assigned_rep_id !== filterRep) return false
      if (filterStage && l.pipeline_stage !== filterStage) return false
      if (filterStatus && l.status !== filterStatus) return false
      if (filterPOS && l.pos_system !== filterPOS) return false
      return true
    })
  }, [leads, search, filterRep, filterStage, filterStatus, filterPOS])

  // Selection is pruned to what is on screen whenever the filters change, so
  // "12 selected" always means twelve rows you can actually see. Carrying a
  // hidden selection across a filter change is how a bulk edit lands on rows
  // nobody looked at.
  useEffect(() => {
    const visible = new Set(filtered.map(l => l.id))
    setSelectedIds(prev => {
      const kept = prev.filter(id => visible.has(id))
      return kept.length === prev.length ? prev : kept
    })
  }, [filtered])

  const allVisibleSelected = filtered.length > 0 && selectedIds.length === filtered.length
  const someVisibleSelected = selectedIds.length > 0 && !allVisibleSelected

  const toggleAll = () => {
    setSelectedIds(allVisibleSelected ? [] : filtered.map(l => l.id))
  }

  const toggleOne = (id: string) => {
    setSelectedIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id])
  }

  const handleBulkApplied = (updated: Lead[], skipped: number) => {
    const byId = new Map(updated.map(l => [l.id, l]))
    setLeads(prev => prev.map(l => byId.get(l.id) || l))
    setSelectedIds([])
    setBulkNotice(
      skipped > 0
        ? `Updated ${updated.length}. ${skipped} skipped — not assigned to you.`
        : `Updated ${updated.length} lead${updated.length === 1 ? '' : 's'}.`,
    )
  }

  const handleBulkDeleted = (ids: string[], skipped: number) => {
    const gone = new Set(ids)
    setLeads(prev => prev.filter(l => !gone.has(l.id)))
    if (selectedLead && gone.has(selectedLead.id)) setSelectedLead(null)
    setSelectedIds([])
    setBulkNotice(
      skipped > 0
        ? `Deleted ${ids.length}. ${skipped} skipped — not assigned to you.`
        : `Deleted ${ids.length} lead${ids.length === 1 ? '' : 's'}.`,
    )
  }

  const handleLeadUpdate = (updated: Lead) => {
    setLeads(prev => prev.map(l => l.id === updated.id ? updated : l))
    setSelectedLead(updated)
  }

  const handleLeadCreate = (newLead: Lead) => {
    setLeads(prev => [newLead, ...prev])
    setShowAddModal(false)
  }

  const handleLeadsImport = (imported: Lead[]) => {
    setLeads(prev => [...imported, ...prev])
  }

  const downloadTemplate = () => {
    const headers = [
      'business_name', 'owner_name', 'address', 'city', 'state', 'zip',
      'owner_phone', 'business_phone', 'email', 'industry',
      'monthly_processing_volume', 'current_processor', 'current_rate',
      'pos_system', 'lead_source', 'referred_by', 'referral_bonus_amount', 'notes',
    ]
    const csv = headers.join(',') + '\n'
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'leads_template.csv'
    a.click()
    URL.revokeObjectURL(url)
  }

  const exportLeads = async (format: 'csv' | 'excel') => {
    setExporting(true)
    setShowExportMenu(false)
    try {
      const res = await fetch('/api/export/leads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ format, leadId: null }),
      })
      if (!res.ok) {
        const json = await res.json()
        alert(json.error || 'Export failed')
        return
      }
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      const ext = format === 'excel' ? 'xlsx' : 'csv'
      a.download = `leads_${new Date().toISOString().split('T')[0]}.${ext}`
      a.click()
      URL.revokeObjectURL(url)
    } catch (err) {
      alert('Export failed: ' + (err instanceof Error ? err.message : String(err)))
    } finally {
      setExporting(false)
    }
  }

  // Pure UI updater — called after deletion is already confirmed server-side
  const removeLeadFromState = (id: string) => {
    setLeads(prev => prev.filter(l => l.id !== id))
    if (selectedLead?.id === id) setSelectedLead(null)
    setConfirmDeleteId(null)
  }

  // Called from the table trash confirm button — hits the API then updates UI
  const deleteLeadFromTable = async (id: string) => {
    setDeleteInProgress(true)
    try {
      const res = await fetch(`/api/leads/${id}`, { method: 'DELETE' })
      if (!res.ok) {
        const json = await res.json()
        throw new Error(json.error || 'Delete failed')
      }
      removeLeadFromState(id)
    } catch (err) {
      console.error('[CRM] delete error:', err)
      setConfirmDeleteId(null)
    } finally {
      setDeleteInProgress(false)
    }
  }

  return (
    <div>
      <PageHeader
        title="CRM"
        subtitle={`${filtered.length} of ${leads.length} leads`}
        actions={
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" icon={<Download size={14} />} onClick={downloadTemplate}>
              Template
            </Button>
            <div className="relative">
              <Button
                variant="secondary"
                size="sm"
                icon={<Download size={14} />}
                onClick={() => setShowExportMenu(!showExportMenu)}
                loading={exporting}
              >
                Export
              </Button>
              {showExportMenu && (
                <div className="absolute top-full mt-1 right-0 bg-[var(--bg-secondary)] border border-white/[0.15] rounded-lg shadow-lg z-10">
                  <button
                    onClick={() => exportLeads('csv')}
                    className="block w-full text-left px-4 py-2 text-sm hover:bg-white/[0.08] first:rounded-t-lg"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    Export as CSV
                  </button>
                  <button
                    onClick={() => exportLeads('excel')}
                    className="block w-full text-left px-4 py-2 text-sm hover:bg-white/[0.08] last:rounded-b-lg"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    Export as Excel
                  </button>
                </div>
              )}
            </div>
            <Button variant="secondary" size="sm" icon={<Upload size={14} />} onClick={() => setShowImportModal(true)}>
              Import
            </Button>
            <Button variant="primary" size="sm" icon={<Plus size={15} />} onClick={() => setShowAddModal(true)}>
              Add Lead
            </Button>
          </div>
        }
      />

      {/* Search & filters */}
      <GlassCard animate={false} className="mb-6 p-4">
        <div className="flex flex-wrap gap-3">
          <div className="relative flex-1 min-w-48">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search by business, owner, email..."
              className="w-full h-9 pl-9 pr-4 rounded-xl text-sm bg-white/[0.04] border border-white/[0.08] text-white placeholder:text-gray-600 focus:outline-none focus:border-purple-500/50 transition-all"
            />
          </div>
          <Button
            variant="secondary"
            size="sm"
            icon={<Filter size={14} />}
            onClick={() => setShowFilters(!showFilters)}
          >
            Filters {(filterRep || filterStage || filterStatus || filterPOS) && (
              <span className="badge-purple text-[10px] px-1.5 py-0.5 rounded-full ml-1">
                {[filterRep, filterStage, filterStatus, filterPOS].filter(Boolean).length}
              </span>
            )}
          </Button>
        </div>

        <AnimatePresence>
          {showFilters && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              className="overflow-hidden"
            >
              <div className="flex flex-wrap gap-3 mt-3 pt-3 border-t border-white/[0.06]">
                {isAdmin && (
                  <select
                    value={filterRep}
                    onChange={e => setFilterRep(e.target.value)}
                    style={{ background: 'var(--bg-secondary)', color: 'var(--text-primary)', border: '1px solid var(--border-medium)', borderRadius: '8px', padding: '8px 12px', width: '100%', cursor: 'pointer', appearance: 'auto' }}
                  >
                    <option value="">All Reps</option>
                    {reps.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
                  </select>
                )}
                <select
                  value={filterStage}
                  onChange={e => setFilterStage(e.target.value)}
                  style={{ background: 'var(--bg-secondary)', color: 'var(--text-primary)', border: '1px solid var(--border-medium)', borderRadius: '8px', padding: '8px 12px', width: '100%', cursor: 'pointer', appearance: 'auto' }}
                >
                  <option value="">All Stages</option>
                  {PIPELINE_STAGES.map(s => <option key={s} value={s}>{s}</option>)}
                </select>
                <select
                  value={filterStatus}
                  onChange={e => setFilterStatus(e.target.value)}
                  style={{ background: 'var(--bg-secondary)', color: 'var(--text-primary)', border: '1px solid var(--border-medium)', borderRadius: '8px', padding: '8px 12px', width: '100%', cursor: 'pointer', appearance: 'auto' }}
                >
                  <option value="">All Statuses</option>
                  <option value="Prospect">Prospect</option>
                  <option value="Active Client">Active Client</option>
                  <option value="Previous Client">Previous Client</option>
                  <option value="Inactive">Inactive</option>
                </select>
                <select
                  value={filterPOS}
                  onChange={e => setFilterPOS(e.target.value)}
                  style={{ background: 'var(--bg-secondary)', color: 'var(--text-primary)', border: '1px solid var(--border-medium)', borderRadius: '8px', padding: '8px 12px', width: '100%', cursor: 'pointer', appearance: 'auto' }}
                >
                  <option value="">All Suggested POS</option>
                  {posSystems.map(s => <option key={s} value={s}>{s}</option>)}
                </select>
                {(filterRep || filterStage || filterStatus || filterPOS) && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => { setFilterRep(''); setFilterStage(''); setFilterStatus(''); setFilterPOS('') }}
                  >
                    Clear filters
                  </Button>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </GlassCard>

      {/* Table */}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[1000px]">
          <thead>
            <tr className="text-left text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
              <th className="pb-3 pl-2 pr-2 w-8">
                <input
                  type="checkbox"
                  checked={allVisibleSelected}
                  ref={el => { if (el) el.indeterminate = someVisibleSelected }}
                  onChange={toggleAll}
                  disabled={filtered.length === 0}
                  className="accent-purple-500 cursor-pointer disabled:cursor-default"
                  title={allVisibleSelected ? 'Clear selection' : 'Select all shown'}
                />
              </th>
              <th className="pb-3 pr-4">Owner</th>
              <th className="pb-3 pr-4">Business</th>
              <th className="pb-3 pr-4">Stage</th>
              <th className="pb-3 pr-4">Status</th>
              <th className="pb-3 pr-4">Suggested POS</th>
              <th className="pb-3 pr-4">Rep</th>
              <th className="pb-3 pr-4">Follow Up</th>
              <th className="pb-3 pr-4">Volume</th>
              <th className="pb-3 pr-4">Renewal</th>
              {canDeleteLeads && <th className="pb-3 w-8" />}
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.04]">
            {filtered.length === 0 && (
              <tr>
                <td colSpan={canDeleteLeads ? 11 : 10} className="py-16 text-center text-[var(--text-muted)] text-sm">
                  No leads found.{' '}
                  <button className="text-purple-400 hover:underline" onClick={() => setShowAddModal(true)}>
                    Add your first lead →
                  </button>
                </td>
              </tr>
            )}
            {filtered.map((lead, i) => {
              const overdue = lead.next_follow_up && isOverdue(lead.next_follow_up)
              return (
                <motion.tr
                  key={lead.id}
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: i * 0.02 }}
                  onClick={() => setSelectedLead(lead)}
                  className={`cursor-pointer transition-colors group ${
                    selectedIds.includes(lead.id) ? 'bg-purple-500/[0.08]' : 'hover:bg-white/[0.03]'
                  }`}
                >
                  <td className="py-3 pl-2 pr-2" onClick={e => e.stopPropagation()}>
                    <input
                      type="checkbox"
                      checked={selectedIds.includes(lead.id)}
                      onChange={() => toggleOne(lead.id)}
                      className="accent-purple-500 cursor-pointer"
                      aria-label={`Select ${lead.business?.business_name || lead.business_name || 'lead'}`}
                    />
                  </td>
                  <td className="py-3 pr-4">
                    <div className="flex items-center gap-2">
                      <Avatar name={lead.owner?.name || lead.owner_name || ''} size="sm" />
                      <span className="text-sm font-medium text-white">{lead.owner?.name || lead.owner_name || '—'}</span>
                    </div>
                  </td>
                  <td className="py-3 pr-4">
                    <span className="text-sm font-medium group-hover:text-purple-300 transition-colors" style={{ color: 'var(--text-primary)' }}>
                      {lead.business?.business_name || lead.business_name || '—'}
                    </span>
                  </td>
                  <td className="py-3 pr-4"><StageBadge stage={lead.pipeline_stage as any} /></td>
                  <td className="py-3 pr-4"><StatusBadge status={lead.status as any} /></td>
                  <td className="py-3 pr-4">
                    <span className="text-xs" style={{ color: 'var(--text-secondary)' }}>{lead.pos_system || '—'}</span>
                  </td>
                  <td className="py-3 pr-4">
                    {lead.assigned_rep ? (
                      <div className="flex items-center gap-2">
                        <Avatar name={(lead.assigned_rep as any).name} size="xs" />
                        <span className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                          {(lead.assigned_rep as any).name?.split(' ')[0]}
                        </span>
                      </div>
                    ) : <span className="text-xs text-[var(--text-muted)]">—</span>}
                  </td>
                  <td className="py-3 pr-4">
                    {lead.next_follow_up ? (
                      <span className={`text-xs font-medium ${overdue ? 'text-red-400' : 'text-[var(--text-secondary)]'}`}>
                        {overdue && '⚠ '}{formatDate(lead.next_follow_up)}
                      </span>
                    ) : <span className="text-xs text-[var(--text-muted)]">—</span>}
                  </td>
                  <td className="py-3 pr-4">
                    <span className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                      {formatCurrency(lead.monthly_processing_volume)}
                    </span>
                  </td>
                  <td className="py-3 pr-4">
                    {lead.contract_expiration ? (
                      <span className={`text-xs ${isOverdue(lead.contract_expiration) ? 'text-red-400' : 'text-[var(--text-secondary)]'}`}>
                        {formatDate(lead.contract_expiration)}
                      </span>
                    ) : <span className="text-xs text-[var(--text-muted)]">—</span>}
                  </td>
                  {canDeleteLeads && (isAdmin || lead.assigned_rep_id === currentUserId) && (
                    <td className="py-3" onClick={e => e.stopPropagation()}>
                      {confirmDeleteId === lead.id ? (
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs text-red-400 whitespace-nowrap">Delete?</span>
                          <button
                            onClick={() => deleteLeadFromTable(lead.id)}
                            disabled={deleteInProgress}
                            className="text-xs px-2 py-0.5 bg-red-600 hover:bg-red-500 disabled:opacity-50 text-on-accent rounded transition-colors"
                          >
                            Yes
                          </button>
                          <button
                            onClick={() => setConfirmDeleteId(null)}
                            className="text-xs px-2 py-0.5 bg-white/10 hover:bg-white/20 text-white rounded transition-colors"
                          >
                            No
                          </button>
                        </div>
                      ) : (
                        <button
                          onClick={() => setConfirmDeleteId(lead.id)}
                          className="opacity-0 group-hover:opacity-100 p-1.5 rounded-lg text-red-400 hover:text-red-300 hover:bg-red-500/10 transition-all"
                          title="Delete lead"
                        >
                          <Trash2 size={13} />
                        </button>
                      )}
                    </td>
                  )}
                </motion.tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {/* Bulk edit bar — only present when something is selected */}
      <AnimatePresence>
        {selectedIds.length > 0 && (
          <BulkEditBar
            selectedIds={selectedIds}
            reps={reps}
            posSystems={posSystems}
            canDeleteLeads={canDeleteLeads}
            onApplied={handleBulkApplied}
            onDeleted={handleBulkDeleted}
            onClear={() => setSelectedIds([])}
          />
        )}
      </AnimatePresence>

      {bulkNotice && (
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          className="fixed bottom-24 lg:bottom-6 left-1/2 -translate-x-1/2 z-50 glass-strong rounded-xl px-4 py-2.5 flex items-center gap-3 shadow-2xl"
        >
          <span className="text-sm text-white">{bulkNotice}</span>
          <button
            onClick={() => setBulkNotice('')}
            className="text-[var(--text-muted)] hover:text-white transition-colors"
          >
            <X size={14} />
          </button>
        </motion.div>
      )}

      {/* Lead drawer */}
      {selectedLead && (
        <LeadDrawer
          lead={selectedLead}
          open={!!selectedLead}
          onClose={() => setSelectedLead(null)}
          onUpdate={handleLeadUpdate}
          onDelete={removeLeadFromState}
          reps={reps}
          isAdmin={isAdmin}
          canDeleteLeads={canDeleteLeads}
          currentUserId={currentUserId}
        />
      )}

      {/* Add modal */}
      <LeadFormModal
        open={showAddModal}
        onClose={() => setShowAddModal(false)}
        onCreate={handleLeadCreate}
        reps={reps}
        currentUserId={currentUserId}
      />

      {/* Import modal */}
      <LeadImportModal
        open={showImportModal}
        onClose={() => setShowImportModal(false)}
        currentUserId={currentUserId}
        onImport={handleLeadsImport}
      />
    </div>
  )
}
