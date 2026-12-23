'use client'

import { useState, useEffect, useCallback } from 'react'
import { createClient } from '@/lib/supabase'
import { Input, Select } from '@/components/ui/Input'
import { SearchableSelect } from '@/components/ui/SearchableSelect'
import { Avatar } from '@/components/ui/Avatar'
import { describeError } from '@/lib/supabase-errors'
import { formatPhoneNumber } from '@/lib/utils'
import { Star, Trash2, Plus, X, Phone, Mail } from 'lucide-react'

// Mirrors the CHECK constraint on business_contacts.role — migration 044.
// Adding one here without widening that constraint first makes the save fail.
export const CONTACT_ROLES = ['Owner', 'Manager', 'Partner', 'Hostess', 'Bartender', 'Server', 'Other'] as const
export type ContactRole = (typeof CONTACT_ROLES)[number]

const ROLE_OPTIONS = CONTACT_ROLES.map(r => ({ value: r, label: r }))

type ContactPerson = { id: string; name: string; phone: string | null; email: string | null }

export type BusinessContact = {
  id: string
  person_id: string
  role: ContactRole
  role_other: string | null
  is_primary: boolean
  person: ContactPerson | null
}

const SELECT =
  'id, person_id, role, role_other, is_primary, person:people(id, name, phone, email)'

const EMPTY_FORM = {
  mode: 'select' as 'select' | 'create',
  person_id: '',
  name: '',
  phone: '',
  email: '',
  role: 'Manager' as ContactRole,
  role_other: '',
}

/** What to call a contact: the free-text label when there is one, else the role. */
function roleLabel(c: BusinessContact) {
  return c.role === 'Other' && c.role_other?.trim() ? c.role_other.trim() : c.role
}

interface Props {
  businessId?: string | null
  businessName?: string | null
}

export function BusinessContactsSection({ businessId, businessName }: Props) {
  const [contacts, setContacts] = useState<BusinessContact[]>([])
  const [people, setPeople] = useState<ContactPerson[]>([])
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [adding, setAdding] = useState(false)
  const [form, setForm] = useState(EMPTY_FORM)

  const load = useCallback(async () => {
    if (!businessId) {
      setContacts([])
      return
    }
    setLoading(true)
    setError('')
    const supabase = createClient()
    const { data, error: err } = await supabase
      .from('business_contacts')
      .select(SELECT)
      .eq('business_id', businessId)
      .order('is_primary', { ascending: false })
      .order('created_at', { ascending: true })
    if (err) setError(describeError(err, 'Could not load contacts'))
    else setContacts((data || []) as unknown as BusinessContact[])
    setLoading(false)
  }, [businessId])

  useEffect(() => {
    load()
  }, [load])

  // The existing-person list is only needed once the add form is open.
  useEffect(() => {
    if (!adding || people.length) return
    const loadPeople = async () => {
      const supabase = createClient()
      const { data } = await supabase.from('people').select('id, name, phone, email').order('name')
      setPeople((data || []) as ContactPerson[])
    }
    loadPeople()
  }, [adding, people.length])

  const resetForm = () => {
    setForm(EMPTY_FORM)
    setAdding(false)
    setError('')
  }

  const handleAdd = async () => {
    if (!businessId) return
    setError('')

    if (form.mode === 'select' && !form.person_id) {
      setError('Pick a person, or switch to adding a new one')
      return
    }
    if (form.mode === 'create' && !form.name.trim()) {
      setError('Give the new contact a name')
      return
    }

    setBusy(true)
    const supabase = createClient()
    try {
      let personId = form.person_id

      if (form.mode === 'create') {
        const { data: person, error: personErr } = await supabase
          .from('people')
          .insert({
            name: form.name.trim(),
            phone: form.phone.trim() ? formatPhoneNumber(form.phone.trim()) : null,
            email: form.email.trim() || null,
          })
          .select('id, name, phone, email')
          .single()
        if (personErr) throw personErr
        personId = person.id
      }

      const { error: linkErr } = await supabase.from('business_contacts').insert({
        business_id: businessId,
        person_id: personId,
        role: form.role,
        // The database rejects a label on any role but Other, so drop it here
        // rather than letting a stale box send one.
        role_other: form.role === 'Other' && form.role_other.trim() ? form.role_other.trim() : null,
        // First contact on a business becomes the primary one, so there is
        // always somebody to ask for.
        is_primary: contacts.length === 0,
      })
      if (linkErr) throw linkErr

      // Keep the older single-owner column coherent: if this business had no
      // owner recorded and an Owner has just been named, adopt them. The
      // People page and the CRM list still read that column.
      if (form.role === 'Owner') {
        const { data: biz } = await supabase
          .from('businesses')
          .select('owner_id')
          .eq('id', businessId)
          .single()
        if (biz && !biz.owner_id) {
          await supabase.from('businesses').update({ owner_id: personId }).eq('id', businessId)
        }
      }

      resetForm()
      await load()
    } catch (err: unknown) {
      setError(describeError(err, 'Could not add that contact'))
    } finally {
      setBusy(false)
    }
  }

  const handleRoleChange = async (contact: BusinessContact, role: ContactRole) => {
    setBusy(true)
    setError('')
    const supabase = createClient()
    const { error: err } = await supabase
      .from('business_contacts')
      .update({ role, role_other: role === 'Other' ? contact.role_other : null })
      .eq('id', contact.id)
    if (err) setError(describeError(err, 'Could not change that role'))
    else await load()
    setBusy(false)
  }

  const handleOtherLabel = async (contact: BusinessContact, label: string) => {
    setBusy(true)
    const supabase = createClient()
    const { error: err } = await supabase
      .from('business_contacts')
      .update({ role_other: label.trim() || null })
      .eq('id', contact.id)
    if (err) setError(describeError(err, 'Could not save that label'))
    else await load()
    setBusy(false)
  }

  const handleMakePrimary = async (contact: BusinessContact) => {
    if (!businessId) return
    setBusy(true)
    setError('')
    const supabase = createClient()
    // Clear the old primary first: a partial unique index allows only one per
    // business, so setting the new one first would be rejected.
    const { error: clearErr } = await supabase
      .from('business_contacts')
      .update({ is_primary: false })
      .eq('business_id', businessId)
    if (clearErr) {
      setError(describeError(clearErr, 'Could not change the main contact'))
      setBusy(false)
      return
    }
    const { error: setErr } = await supabase
      .from('business_contacts')
      .update({ is_primary: true })
      .eq('id', contact.id)
    if (setErr) setError(describeError(setErr, 'Could not change the main contact'))
    await load()
    setBusy(false)
  }

  const handleRemove = async (contact: BusinessContact) => {
    setBusy(true)
    setError('')
    const supabase = createClient()
    // Unlinks the person from this business. The person record is untouched —
    // they may well be a contact somewhere else.
    const { error: err } = await supabase.from('business_contacts').delete().eq('id', contact.id)
    if (err) {
      setError(describeError(err, 'Could not remove that contact'))
      setBusy(false)
      return
    }
    // Removing the main contact would otherwise leave a business with people
    // on it but nobody to ask for, so the next one inherits the badge.
    if (contact.is_primary) {
      const next = contacts.find(c => c.id !== contact.id)
      if (next) await supabase.from('business_contacts').update({ is_primary: true }).eq('id', next.id)
    }
    await load()
    setBusy(false)
  }

  if (!businessId) {
    return (
      <section>
        <h3 className="text-xs font-semibold uppercase tracking-wider mb-3" style={{ color: 'var(--text-muted)' }}>
          People at this business
        </h3>
        <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
          Attach a business to this lead and its contacts can be kept here.
        </p>
      </section>
    )
  }

  return (
    <section>
      <div className="flex items-center justify-between mb-3">
        <h3 className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
          People at {businessName || 'this business'}
        </h3>
        {!adding && (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="flex items-center gap-1 text-[11px] text-purple-400 hover:text-purple-300 transition-colors"
          >
            <Plus size={12} /> Add contact
          </button>
        )}
      </div>

      {loading ? (
        <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Loading…</p>
      ) : contacts.length === 0 && !adding ? (
        <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
          Nobody recorded here yet — add the owner, the manager, whoever answers the phone.
        </p>
      ) : (
        <div className="space-y-2">
          {contacts.map(c => (
            <div key={c.id} className="flex items-start gap-3 p-3 rounded-lg" style={{ background: 'var(--surface-fainter)', border: '1px solid var(--border-subtle)' }}>
              <Avatar name={c.person?.name || '?'} size="sm" />
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-medium" style={{ color: 'var(--text-primary)' }}>
                    {c.person?.name || 'Unknown'}
                  </span>
                  {c.is_primary && (
                    <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded-full badge-purple">
                      <Star size={9} /> Main contact
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1">
                  {c.person?.phone && (
                    <a href={`tel:${c.person.phone}`} className="inline-flex items-center gap-1 text-[11px] hover:text-purple-400 transition-colors" style={{ color: 'var(--text-secondary)' }}>
                      <Phone size={10} /> {c.person.phone}
                    </a>
                  )}
                  {c.person?.email && (
                    <a href={`mailto:${c.person.email}`} className="inline-flex items-center gap-1 text-[11px] hover:text-purple-400 transition-colors truncate" style={{ color: 'var(--text-secondary)' }}>
                      <Mail size={10} /> {c.person.email}
                    </a>
                  )}
                  {!c.person?.phone && !c.person?.email && (
                    <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>No phone or email on file</span>
                  )}
                </div>

                <div className="flex items-center gap-2 mt-2">
                  <Select
                    value={c.role}
                    onChange={e => handleRoleChange(c, e.target.value as ContactRole)}
                    disabled={busy}
                    options={ROLE_OPTIONS}
                    className="w-32"
                  />
                  {c.role === 'Other' && (
                    <Input
                      defaultValue={c.role_other || ''}
                      placeholder="e.g. Head chef"
                      disabled={busy}
                      onBlur={e => {
                        if ((e.target.value.trim() || null) !== (c.role_other || null)) {
                          handleOtherLabel(c, e.target.value)
                        }
                      }}
                      className="!py-1 !text-[11px] w-32"
                    />
                  )}
                  {/* Only worth showing for a custom label — against the five
                      fixed roles it would just repeat the dropdown. */}
                  {c.role === 'Other' && c.role_other?.trim() && (
                    <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>{roleLabel(c)}</span>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-1 flex-shrink-0">
                {!c.is_primary && (
                  <button
                    type="button"
                    title="Make main contact"
                    disabled={busy}
                    onClick={() => handleMakePrimary(c)}
                    className="p-1.5 rounded-lg transition-colors hover:bg-purple-500/10 text-[var(--text-muted)] hover:text-purple-400"
                  >
                    <Star size={13} />
                  </button>
                )}
                <button
                  type="button"
                  title="Remove from this business"
                  disabled={busy}
                  onClick={() => handleRemove(c)}
                  className="p-1.5 rounded-lg transition-colors hover:bg-red-500/10 text-[var(--text-muted)] hover:text-red-400"
                >
                  <Trash2 size={13} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {adding && (
        <div className="mt-3 p-3 rounded-lg space-y-3" style={{ background: 'var(--surface-fainter)', border: '1px solid var(--border-subtle)' }}>
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>New contact</span>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setForm(f => ({ ...f, mode: f.mode === 'select' ? 'create' : 'select' }))}
                className="text-[11px] text-purple-400 hover:text-purple-300 transition-colors"
              >
                {form.mode === 'select' ? '+ Someone new' : '← Pick existing'}
              </button>
              <button type="button" onClick={resetForm} className="text-[var(--text-muted)] hover:text-red-400 transition-colors">
                <X size={14} />
              </button>
            </div>
          </div>

          {form.mode === 'select' ? (
            <SearchableSelect
              value={form.person_id}
              onChange={v => setForm(f => ({ ...f, person_id: v }))}
              options={people.map(p => ({ value: p.id, label: p.name }))}
              placeholder="Search people…"
            />
          ) : (
            <div className="grid grid-cols-3 gap-2">
              <Input label="Name *" value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} />
              <Input label="Phone" value={form.phone} onChange={e => setForm(f => ({ ...f, phone: e.target.value }))} />
              <Input label="Email" type="email" value={form.email} onChange={e => setForm(f => ({ ...f, email: e.target.value }))} />
            </div>
          )}

          <div className="grid grid-cols-2 gap-2">
            <Select
              label="Role"
              value={form.role}
              onChange={e => setForm(f => ({ ...f, role: e.target.value as ContactRole }))}
              options={ROLE_OPTIONS}
            />
            {form.role === 'Other' && (
              <Input
                label="What do they do?"
                value={form.role_other}
                placeholder="e.g. Head chef"
                onChange={e => setForm(f => ({ ...f, role_other: e.target.value }))}
              />
            )}
          </div>

          <div className="flex justify-end gap-2">
            <button type="button" onClick={resetForm} className="px-3 py-1.5 text-xs rounded-lg transition-colors" style={{ color: 'var(--text-secondary)' }}>
              Cancel
            </button>
            <button
              type="button"
              onClick={handleAdd}
              disabled={busy}
              className="px-3 py-1.5 text-xs rounded-lg bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-on-accent transition-colors"
            >
              {busy ? 'Adding…' : 'Add contact'}
            </button>
          </div>
        </div>
      )}

      {error && <p className="text-xs text-red-400 mt-2">{error}</p>}
    </section>
  )
}
