'use client'

import { useCallback, useEffect, useState } from 'react'
import { Crosshair, Check, MapPin, RefreshCw } from 'lucide-react'
import { Modal } from '@/components/ui/Modal'
import { Button } from '@/components/ui/Button'
import { Textarea } from '@/components/ui/Input'
import { createClient } from '@/lib/supabase'
import { describeError } from '@/lib/supabase-errors'
import { cn } from '@/lib/utils'
import {
  VISIT_OUTCOMES,
  getCurrentPosition,
  formatAccuracy,
  PositionError,
  type FixedPosition,
  type VisitOutcome,
} from '@/lib/visits'

interface LogVisitModalProps {
  open: boolean
  onClose: () => void
  leadId: string
  leadName: string
  currentUserId: string
  /** Called after a successful save, so the caller can refresh its own list. */
  onLogged?: () => void
}

/**
 * Check-in at a lead's location.
 *
 * Phone-first: the outcome buttons are full tap targets rather than a <select>,
 * because this gets used one-handed standing on a sidewalk.
 *
 * The location fix is optional by design. A rep inside a building with no GPS,
 * or one who has location blocked, must still be able to record that they went
 * there — refusing the save would just mean the visit never gets logged.
 */
export function LogVisitModal({
  open,
  onClose,
  leadId,
  leadName,
  currentUserId,
  onLogged,
}: LogVisitModalProps) {
  const [outcome, setOutcome] = useState<VisitOutcome | ''>('')
  const [note, setNote] = useState('')
  const [position, setPosition] = useState<FixedPosition | null>(null)
  const [locating, setLocating] = useState(false)
  const [geoError, setGeoError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')

  const locate = useCallback(async () => {
    setLocating(true)
    setGeoError(null)
    try {
      setPosition(await getCurrentPosition())
    } catch (err) {
      setPosition(null)
      setGeoError(err instanceof PositionError ? err.message : 'Could not determine your location.')
    } finally {
      setLocating(false)
    }
  }, [])

  // Start the fix as the modal opens — it is the slowest part of the
  // interaction, and it can finish while the rep is still choosing an outcome.
  useEffect(() => {
    if (!open) {
      setOutcome('')
      setNote('')
      setPosition(null)
      setGeoError(null)
      setSaveError('')
      return
    }
    locate()
  }, [open, locate])

  const handleSave = async () => {
    if (!outcome) return
    setSaving(true)
    setSaveError('')
    try {
      const supabase = createClient()
      const label = VISIT_OUTCOMES.find(o => o.value === outcome)?.label ?? outcome

      const { error } = await supabase.from('lead_notes').insert({
        lead_id: leadId,
        user_id: currentUserId,
        note_type: 'site_visit',
        outcome,
        // Both or neither — a CHECK constraint enforces the same thing.
        visit_lat: position?.lat ?? null,
        visit_lng: position?.lng ?? null,
        visit_accuracy_m: position?.accuracy ?? null,
        // content is NOT NULL, so the outcome stands in when nothing is typed.
        content: note.trim() || label,
      })
      if (error) throw error

      // Best-effort: the visit is already saved, and a failed audit row is not
      // worth making the rep retype the note for.
      const { error: logError } = await supabase.from('activity_log').insert({
        lead_id: leadId,
        user_id: currentUserId,
        action: 'logged a visit',
        details: position
          ? `${label} — ${position.lat.toFixed(5)}, ${position.lng.toFixed(5)} (${formatAccuracy(position.accuracy)})`
          : `${label} — no location recorded`,
      })
      if (logError) console.error('[LogVisitModal] activity log insert failed:', logError)

      onLogged?.()
      onClose()
    } catch (err: unknown) {
      setSaveError(describeError(err, 'Failed to log the visit'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={`Log a visit — ${leadName}`} size="md">
      <div className="space-y-5">
        {/* Location status */}
        <div className="rounded-xl p-3 bg-white/[0.03] border border-white/[0.06] flex items-center gap-3">
          <div className="flex-shrink-0">
            {locating
              ? <RefreshCw size={16} className="text-purple-400 animate-spin" />
              : position
                ? <MapPin size={16} className="text-emerald-400" />
                : <MapPin size={16} className="text-[var(--text-muted)]" />}
          </div>
          <div className="flex-1 min-w-0">
            {locating ? (
              <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>Finding your location…</p>
            ) : position ? (
              <>
                <p className="text-xs text-white">
                  Location captured <span className="text-[var(--text-muted)]">{formatAccuracy(position.accuracy)}</span>
                </p>
                <p className="text-[11px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
                  {position.lat.toFixed(5)}, {position.lng.toFixed(5)}
                </p>
              </>
            ) : (
              <p className="text-xs leading-snug" style={{ color: 'var(--text-secondary)' }}>
                {geoError || 'No location captured.'}{' '}
                <span style={{ color: 'var(--text-muted)' }}>You can still log the visit.</span>
              </p>
            )}
          </div>
          {!locating && (
            <Button variant="ghost" size="sm" icon={<Crosshair size={13} />} onClick={locate}>
              {position ? 'Redo' : 'Retry'}
            </Button>
          )}
        </div>

        {/* Outcome — the only required field */}
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wider mb-2" style={{ color: 'var(--text-muted)' }}>
            Outcome
          </h3>
          <div className="grid grid-cols-2 gap-2">
            {VISIT_OUTCOMES.map(o => (
              <button
                key={o.value}
                type="button"
                onClick={() => setOutcome(o.value)}
                className={cn(
                  'min-h-11 px-3 py-2 rounded-xl text-sm text-left transition-all duration-150',
                  'border flex items-center gap-2',
                  outcome === o.value
                    ? 'border-purple-500/60 bg-purple-500/15 text-white'
                    : 'border-white/[0.08] bg-white/[0.03] text-[var(--text-secondary)] hover:bg-white/[0.06]'
                )}
              >
                {outcome === o.value && <Check size={13} className="text-purple-300 flex-shrink-0" />}
                <span className="leading-tight">{o.label}</span>
              </button>
            ))}
          </div>
        </div>

        <Textarea
          label="Notes (optional)"
          value={note}
          onChange={e => setNote(e.target.value)}
          placeholder="What was said, who you spoke to, when to come back…"
          className="min-h-[90px]"
        />

        {saveError && (
          <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-sm text-red-400">
            {saveError}
          </div>
        )}

        <div className="flex gap-2 justify-end">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            icon={<Check size={14} />}
            loading={saving}
            disabled={!outcome}
            onClick={handleSave}
          >
            Log visit
          </Button>
        </div>
      </div>
    </Modal>
  )
}
