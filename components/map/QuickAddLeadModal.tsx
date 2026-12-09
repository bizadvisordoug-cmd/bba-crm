'use client'

import { useEffect, useState } from 'react'
import { MapPin, Plus, RefreshCw } from 'lucide-react'
import { Modal } from '@/components/ui/Modal'
import { Button } from '@/components/ui/Button'
import { Input, Select, Textarea } from '@/components/ui/Input'
import { createClient } from '@/lib/supabase'
import { reverseGeocode } from '@/lib/geocode'
import { describeError } from '@/lib/supabase-errors'
import { PIPELINE_STAGES, formatPhoneNumber, cn } from '@/lib/utils'
import { VISIT_OUTCOMES, formatAccuracy, type VisitOutcome } from '@/lib/visits'
import type { Lead } from '@/types'

// One unbroken literal on purpose: supabase-js parses the select string at the
// type level to infer the row shape, and a concatenated string widens to
// `string`, which collapses the result type to GenericStringError.
const LEAD_SELECT = '*, assigned_rep:users(id, name, email), owner:people(id, name, phone, email), business:businesses(id, owner_id, business_name, address, city, state, zip, industry)'

export interface DroppedPin {
  lat: number
  lng: number
  /** Present when the pin came from the device's GPS rather than a map tap. */
  accuracy?: number
  source: 'gps' | 'tap'
}

interface QuickAddLeadModalProps {
  open: boolean
  onClose: () => void
  pin: DroppedPin | null
  reps: { id: string; name: string }[]
  isAdmin: boolean
  currentUserId: string
  onCreate: (lead: Lead) => void
}

/**
 * Create a lead from a point on the map.
 *
 * Deliberately not a second copy of LeadFormModal: that form is two steps and
 * ~20 fields, which is the wrong shape for someone standing outside a business
 * with one hand free. This asks for the business name and nothing else, and
 * everything it can derive — coordinates, address, rep, stage — it fills in.
 *
 * The coordinates are authoritative and are never re-geocoded from the address.
 * A GPS fix at the door beats geocoding a street address, and editing the
 * address text must not drag the pin somewhere else.
 */
export function QuickAddLeadModal({
  open,
  onClose,
  pin,
  reps,
  isAdmin,
  currentUserId,
  onCreate,
}: QuickAddLeadModalProps) {
  const [businessName, setBusinessName] = useState('')
  const [ownerName, setOwnerName] = useState('')
  const [phone, setPhone] = useState('')
  const [stage, setStage] = useState<string>('New Lead')
  const [repId, setRepId] = useState(currentUserId)
  const [outcome, setOutcome] = useState<VisitOutcome | ''>('')
  const [note, setNote] = useState('')

  const [address, setAddress] = useState('')
  const [city, setCity] = useState('')
  const [stateCode, setStateCode] = useState('')
  const [zip, setZip] = useState('')
  const [addressLabel, setAddressLabel] = useState('')
  const [lookingUp, setLookingUp] = useState(false)

  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  // Reset on open, then fill the address in from the coordinates. The rep can
  // start typing the business name while this is still in flight.
  useEffect(() => {
    if (!open || !pin) {
      setBusinessName(''); setOwnerName(''); setPhone('')
      setStage('New Lead'); setRepId(currentUserId)
      setOutcome(''); setNote('')
      setAddress(''); setCity(''); setStateCode(''); setZip(''); setAddressLabel('')
      setError('')
      return
    }

    let cancelled = false
    setLookingUp(true)
    reverseGeocode(pin.lat, pin.lng)
      .then(parts => {
        if (cancelled) return
        setAddress(parts.address || '')
        setCity(parts.city || '')
        setStateCode(parts.state || '')
        setZip(parts.zip || '')
        setAddressLabel(parts.label || '')
      })
      .finally(() => { if (!cancelled) setLookingUp(false) })

    return () => { cancelled = true }
  }, [open, pin, currentUserId])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!pin || !businessName.trim()) return

    setSaving(true)
    setError('')
    try {
      const supabase = createClient()

      // Mirror LeadFormModal: real person/business rows, so a lead captured in
      // the field is a first-class record in the People and Businesses views
      // rather than one that only has the legacy text columns filled in.
      let ownerId: string | null = null
      if (ownerName.trim()) {
        const { data: person, error: personError } = await supabase
          .from('people')
          .insert({
            name: ownerName.trim(),
            phone: phone.trim() ? formatPhoneNumber(phone) : null,
          })
          .select('id')
          .single()
        if (personError) throw personError
        ownerId = person.id
      }

      const { data: business, error: businessError } = await supabase
        .from('businesses')
        .insert({
          owner_id: ownerId,
          business_name: businessName.trim(),
          address: address.trim() || null,
          city: city.trim() || null,
          state: stateCode.trim() || null,
          zip: zip.trim() || null,
        })
        .select('id')
        .single()
      if (businessError) throw businessError

      const { data: lead, error: leadError } = await supabase
        .from('leads')
        .insert({
          owner_id: ownerId,
          business_id: business.id,
          business_name: businessName.trim(),
          owner_name: ownerName.trim() || null,
          address: address.trim() || null,
          city: city.trim() || null,
          state: stateCode.trim() || null,
          zip: zip.trim() || null,
          owner_phone: phone.trim() ? formatPhoneNumber(phone) : null,
          assigned_rep_id: repId,
          pipeline_stage: stage,
          status: 'Prospect',
          lead_source: 'Cold Call',
          // Straight from the pin — no geocoding round-trip, and the lead shows
          // up on the map the moment it is saved.
          lat: pin.lat,
          lng: pin.lng,
        })
        .select(LEAD_SELECT)
        .single()
      if (leadError) throw leadError

      // An outcome means this was a real knock, not just a pin: record it as a
      // visit so it lands in the lead's timeline and sets last_contacted.
      if (outcome) {
        const label = VISIT_OUTCOMES.find(o => o.value === outcome)?.label ?? outcome
        const { error: visitError } = await supabase.from('lead_notes').insert({
          lead_id: lead.id,
          user_id: currentUserId,
          note_type: 'site_visit',
          outcome,
          visit_lat: pin.lat,
          visit_lng: pin.lng,
          visit_accuracy_m: pin.accuracy ?? null,
          content: note.trim() || label,
        })
        if (visitError) console.error('[QuickAddLead] visit insert failed:', visitError)
      } else if (note.trim()) {
        const { error: noteError } = await supabase.from('lead_notes').insert({
          lead_id: lead.id,
          user_id: currentUserId,
          note_type: 'other',
          content: note.trim(),
        })
        if (noteError) console.error('[QuickAddLead] note insert failed:', noteError)
      }

      await supabase.from('activity_log').insert({
        lead_id: lead.id,
        user_id: currentUserId,
        action: 'created lead',
        details: pin.source === 'gps'
          ? `Added from the map at the rep's location (${formatAccuracy(pin.accuracy)})`
          : 'Added from a point tapped on the map',
      })

      onCreate(lead as Lead)
      onClose()
    } catch (err: unknown) {
      setError(describeError(err, 'Failed to create the lead'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="New lead at this location" size="md">
      <form onSubmit={handleSubmit} className="space-y-5">
        {/* Where the pin is */}
        <div className="rounded-xl p-3 bg-white/[0.03] border border-white/[0.06] flex items-start gap-3">
          <MapPin size={16} className="text-purple-400 flex-shrink-0 mt-0.5" />
          <div className="flex-1 min-w-0">
            <p className="text-xs text-white">
              {pin?.source === 'gps' ? 'Your current location' : 'Point tapped on the map'}
              {pin?.accuracy != null && (
                <span style={{ color: 'var(--text-muted)' }}> {formatAccuracy(pin.accuracy)}</span>
              )}
            </p>
            <p className="text-[11px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
              {pin ? `${pin.lat.toFixed(5)}, ${pin.lng.toFixed(5)}` : '—'}
            </p>
            {lookingUp ? (
              <p className="text-[11px] mt-1 flex items-center gap-1.5" style={{ color: 'var(--text-muted)' }}>
                <RefreshCw size={10} className="animate-spin" /> Looking up the address…
              </p>
            ) : addressLabel ? (
              <p className="text-[11px] mt-1 leading-snug" style={{ color: 'var(--text-secondary)' }}>
                {addressLabel}
              </p>
            ) : null}
          </div>
        </div>

        <Input
          label="Business name"
          value={businessName}
          onChange={e => setBusinessName(e.target.value)}
          placeholder="Required"
          autoFocus
          required
        />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Input
            label="Owner name"
            value={ownerName}
            onChange={e => setOwnerName(e.target.value)}
            placeholder="If you got it"
          />
          <Input
            label="Phone"
            value={phone}
            onChange={e => setPhone(e.target.value)}
            placeholder="Optional"
            inputMode="tel"
          />
        </div>

        {/* Address — prefilled from the pin, editable, never moves the pin */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Input label="Address" value={address} onChange={e => setAddress(e.target.value)} className="sm:col-span-2" />
          <Input label="City" value={city} onChange={e => setCity(e.target.value)} />
          <div className="grid grid-cols-2 gap-3">
            <Input label="State" value={stateCode} onChange={e => setStateCode(e.target.value)} maxLength={2} />
            <Input label="ZIP" value={zip} onChange={e => setZip(e.target.value)} inputMode="numeric" />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Select
            label="Stage"
            value={stage}
            onChange={e => setStage(e.target.value)}
            options={PIPELINE_STAGES.map(s => ({ value: s, label: s }))}
          />
          {isAdmin && (
            <Select
              label="Assigned rep"
              value={repId}
              onChange={e => setRepId(e.target.value)}
              options={reps.map(r => ({ value: r.id, label: r.name }))}
            />
          )}
        </div>

        {/* Optional first visit */}
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wider mb-2" style={{ color: 'var(--text-muted)' }}>
            Log a visit now <span className="font-normal normal-case tracking-normal">(optional)</span>
          </h3>
          <div className="grid grid-cols-2 gap-2">
            {VISIT_OUTCOMES.map(o => (
              <button
                key={o.value}
                type="button"
                onClick={() => setOutcome(outcome === o.value ? '' : o.value)}
                className={cn(
                  'min-h-11 px-3 py-2 rounded-xl text-sm text-left transition-all duration-150 border',
                  outcome === o.value
                    ? 'border-purple-500/60 bg-purple-500/15 text-white'
                    : 'border-white/[0.08] bg-white/[0.03] text-[var(--text-secondary)] hover:bg-white/[0.06]'
                )}
              >
                <span className="leading-tight">{o.label}</span>
              </button>
            ))}
          </div>
        </div>

        <Textarea
          label="Notes (optional)"
          value={note}
          onChange={e => setNote(e.target.value)}
          placeholder="What you saw, who you spoke to, when to come back…"
          className="min-h-[80px]"
        />

        {error && (
          <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-sm text-red-400">
            {error}
          </div>
        )}

        <div className="flex gap-2 justify-end">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button
            type="submit"
            variant="primary"
            icon={<Plus size={14} />}
            loading={saving}
            disabled={!businessName.trim() || !pin}
          >
            Create lead
          </Button>
        </div>
      </form>
    </Modal>
  )
}
