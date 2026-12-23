'use client'

import { useState } from 'react'
import { motion } from 'framer-motion'
import { X, Check, Trash2, AlertCircle } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { PIPELINE_STAGES } from '@/lib/utils'
import type { Lead } from '@/types'

const SELECT_STYLE: React.CSSProperties = {
  background: 'var(--bg-secondary)',
  color: 'var(--text-primary)',
  border: '1px solid var(--border-medium)',
  borderRadius: '8px',
  padding: '6px 10px',
  fontSize: '13px',
  cursor: 'pointer',
  appearance: 'auto',
}

interface BulkEditBarProps {
  selectedIds: string[]
  reps: { id: string; name: string; email: string }[]
  posSystems: string[]
  canDeleteLeads: boolean
  onApplied: (updated: Lead[], skipped: number) => void
  onDeleted: (ids: string[], skipped: number) => void
  onClear: () => void
}

export function BulkEditBar({
  selectedIds,
  reps,
  posSystems,
  canDeleteLeads,
  onApplied,
  onDeleted,
  onClear,
}: BulkEditBarProps) {
  const [repId, setRepId] = useState('')
  const [stage, setStage] = useState('')
  const [status, setStatus] = useState('')
  const [followUp, setFollowUp] = useState('')
  const [pos, setPos] = useState('')
  const [fireTriggers, setFireTriggers] = useState(false)
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [error, setError] = useState('')

  const count = selectedIds.length
  const noun = `${count} lead${count === 1 ? '' : 's'}`

  const reset = () => {
    setRepId(''); setStage(''); setStatus(''); setFollowUp(''); setPos('')
    setFireTriggers(false); setError(''); setConfirmDelete(false)
  }

  // Only the controls you actually set are sent. Leaving one blank means
  // "leave this alone" rather than "clear it" — on a bulk write those two
  // readings are very far apart, and blanking a column across 40 rows by
  // accident is not something you can eyeball afterwards.
  const buildChanges = () => {
    const changes: Record<string, unknown> = {}
    if (repId) changes.assigned_rep_id = repId
    if (stage) changes.pipeline_stage = stage
    if (status) changes.status = status
    if (followUp) changes.next_follow_up = followUp
    if (pos) changes.pos_system = pos
    return changes
  }

  const apply = async () => {
    const changes = buildChanges()
    if (Object.keys(changes).length === 0) {
      setError('Set at least one field to change.')
      return
    }
    setError('')
    setSaving(true)
    try {
      const res = await fetch('/api/leads/bulk', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ leadIds: selectedIds, changes }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Bulk edit failed')

      const updated: Lead[] = json.updated || []

      // Stage automations are opt-in here, unlike a single edit. One click
      // moving forty leads could otherwise put forty emails in front of forty
      // real prospects, and there is no undo on a sent email.
      if (stage && fireTriggers) {
        await Promise.allSettled(
          updated.map(l =>
            fetch('/api/leads/execute-triggers', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ leadId: l.id, newStageName: stage }),
            }),
          ),
        )
      }

      onApplied(updated, json.skipped || 0)
      reset()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bulk edit failed')
    } finally {
      setSaving(false)
    }
  }

  const doDelete = async () => {
    setError('')
    setDeleting(true)
    try {
      const res = await fetch('/api/leads/bulk', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ leadIds: selectedIds }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Bulk delete failed')
      onDeleted(json.deleted || [], json.skipped || 0)
      reset()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bulk delete failed')
      setConfirmDelete(false)
    } finally {
      setDeleting(false)
    }
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 16 }}
      /* bottom-20 below lg clears MobileNav, which is fixed to the bottom at
         z-40. At bottom-4 the bar sits underneath it and the Apply button
         cannot be tapped at all on a phone. */
      className="sticky bottom-20 lg:bottom-4 z-40 mt-4"
    >
      <div className="glass-strong rounded-2xl p-3 shadow-2xl border border-purple-500/20">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-2 pr-2 mr-1 border-r border-white/[0.08]">
            <span className="badge-purple text-xs font-semibold px-2 py-1 rounded-lg whitespace-nowrap">
              {noun} selected
            </span>
            <button
              onClick={() => { reset(); onClear() }}
              className="p-1 rounded-lg text-[var(--text-muted)] hover:text-white hover:bg-white/[0.08] transition-colors"
              title="Clear selection"
            >
              <X size={14} />
            </button>
          </div>

          <select value={repId} onChange={e => setRepId(e.target.value)} style={SELECT_STYLE}>
            <option value="">Rep…</option>
            {reps.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>

          <select value={stage} onChange={e => setStage(e.target.value)} style={SELECT_STYLE}>
            <option value="">Stage…</option>
            {PIPELINE_STAGES.map(s => <option key={s} value={s}>{s}</option>)}
          </select>

          <select value={status} onChange={e => setStatus(e.target.value)} style={SELECT_STYLE}>
            <option value="">Status…</option>
            <option value="Prospect">Prospect</option>
            <option value="Active Client">Active Client</option>
            <option value="Previous Client">Previous Client</option>
            <option value="Inactive">Inactive</option>
          </select>

          <input
            type="date"
            value={followUp}
            onChange={e => setFollowUp(e.target.value)}
            title="Next follow-up"
            style={SELECT_STYLE}
          />

          <select value={pos} onChange={e => setPos(e.target.value)} style={SELECT_STYLE}>
            <option value="">Suggested POS…</option>
            {posSystems.map(s => <option key={s} value={s}>{s}</option>)}
          </select>

          <div className="flex-1" />

          {canDeleteLeads && (
            confirmDelete ? (
              <div className="flex items-center gap-1.5">
                <span className="text-xs text-red-400 whitespace-nowrap">Delete {noun}?</span>
                <button
                  onClick={doDelete}
                  disabled={deleting}
                  className="text-xs px-2.5 py-1 bg-red-600 hover:bg-red-500 disabled:opacity-50 text-on-accent rounded-lg transition-colors"
                >
                  {deleting ? 'Deleting…' : 'Yes, delete'}
                </button>
                <button
                  onClick={() => setConfirmDelete(false)}
                  className="text-xs px-2.5 py-1 bg-white/10 hover:bg-white/20 text-white rounded-lg transition-colors"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <Button
                variant="ghost"
                size="sm"
                icon={<Trash2 size={13} />}
                onClick={() => setConfirmDelete(true)}
                className="text-red-400 hover:text-red-300"
              >
                Delete
              </Button>
            )
          )}

          <Button
            variant="primary"
            size="sm"
            icon={<Check size={14} />}
            onClick={apply}
            loading={saving}
          >
            Apply to {noun}
          </Button>
        </div>

        {/* Only relevant once a stage is actually chosen. */}
        {stage && (
          <label className="flex items-center gap-2 mt-2.5 pt-2.5 border-t border-white/[0.06] cursor-pointer">
            <input
              type="checkbox"
              checked={fireTriggers}
              onChange={e => setFireTriggers(e.target.checked)}
              className="accent-purple-500"
            />
            <span className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              Also send the “{stage}” stage automation emails
              <span className="text-[var(--text-muted)]">
                {' '}— these can go to the customer, once per lead. Off unless you tick it.
              </span>
            </span>
          </label>
        )}

        {error && (
          <div className="flex items-center gap-2 mt-2.5 p-2 rounded-lg bg-red-500/10 border border-red-500/20 text-red-400 text-xs">
            <AlertCircle size={13} className="flex-shrink-0" />
            {error}
          </div>
        )}
      </div>
    </motion.div>
  )
}
