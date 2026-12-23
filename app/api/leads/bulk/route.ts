import { NextRequest, NextResponse } from 'next/server'
import { createServerSupabaseClient } from '@/lib/supabase-server'
import { PIPELINE_STAGES } from '@/lib/utils'

export const dynamic = 'force-dynamic'

/** The same embed the CRM page uses, so updated rows drop straight into state. */
const LEAD_SELECT =
  '*, assigned_rep:users(id, name, email), owner:people(id, name, phone, email), business:businesses(id, owner_id, business_name, address, city, state, zip, industry)'

/**
 * Only these columns can be set in bulk.
 *
 * A whitelist rather than a filter on the incoming object: a bulk write is the
 * one place where a stray field is multiplied by however many rows are
 * selected, so an unrecognised key is rejected outright instead of being
 * quietly dropped. Being told "you cannot bulk-edit that" beats believing a
 * change applied when it did not.
 */
const EDITABLE = ['assigned_rep_id', 'pipeline_stage', 'status', 'next_follow_up', 'pos_system'] as const
type EditableField = typeof EDITABLE[number]

const STATUSES = ['Prospect', 'Active Client', 'Previous Client', 'Inactive']

function validate(changes: Record<string, unknown>): string | null {
  const keys = Object.keys(changes)
  if (keys.length === 0) return 'No changes were supplied.'

  const unknown = keys.filter(k => !EDITABLE.includes(k as EditableField))
  if (unknown.length) return `These fields cannot be bulk-edited: ${unknown.join(', ')}`

  if ('pipeline_stage' in changes && !PIPELINE_STAGES.includes(changes.pipeline_stage as never)) {
    return `"${changes.pipeline_stage}" is not a pipeline stage.`
  }
  if ('status' in changes && !STATUSES.includes(changes.status as string)) {
    return `"${changes.status}" is not a lead status.`
  }
  // next_follow_up and pos_system are free-form; null clears them.
  return null
}

async function authorize(supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>) {
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }

  const { data: profile } = await supabase
    .from('users')
    .select('role, can_delete_leads')
    .eq('id', user.id)
    .single()

  return {
    user,
    isAdmin: profile?.role === 'owner' || profile?.role === 'vp_operations',
    canDeleteLeads: profile?.can_delete_leads === true,
  }
}

/**
 * Narrows a requested set of ids to the ones this caller may act on.
 *
 * Returned separately from the write so the response can say how many were
 * left out. Silently updating 12 of 20 and reporting success would leave the
 * user believing all 20 changed.
 */
async function permittedIds(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  leadIds: string[],
  isAdmin: boolean,
  userId: string,
) {
  const q = supabase.from('leads').select('id').in('id', leadIds)
  if (!isAdmin) q.eq('assigned_rep_id', userId)
  const { data, error } = await q
  if (error) return { error: error.message, ids: [] as string[] }
  return { error: null, ids: (data || []).map(r => r.id) }
}

function readIds(body: unknown): string[] | null {
  const ids = (body as { leadIds?: unknown })?.leadIds
  if (!Array.isArray(ids) || ids.length === 0) return null
  return ids.filter((id): id is string => typeof id === 'string')
}

/** Applies one set of changes to many leads. */
export async function PATCH(req: NextRequest) {
  const supabase = await createServerSupabaseClient()
  const auth = await authorize(supabase)
  if ('error' in auth && auth.error) return auth.error
  const { user, isAdmin } = auth as { user: { id: string }; isAdmin: boolean }

  const body = await req.json().catch(() => null)
  const leadIds = readIds(body)
  if (!leadIds) return NextResponse.json({ error: 'leadIds must be a non-empty array' }, { status: 400 })

  const changes = (body as { changes?: Record<string, unknown> })?.changes || {}
  const invalid = validate(changes)
  if (invalid) return NextResponse.json({ error: invalid }, { status: 400 })

  const permitted = await permittedIds(supabase, leadIds, isAdmin, user.id)
  if (permitted.error) return NextResponse.json({ error: permitted.error }, { status: 400 })
  if (permitted.ids.length === 0) {
    return NextResponse.json(
      { error: 'None of those leads are assigned to you.' },
      { status: 403 },
    )
  }

  const { data, error } = await supabase
    .from('leads')
    .update(changes)
    .in('id', permitted.ids)
    .select(LEAD_SELECT)

  if (error) return NextResponse.json({ error: error.message }, { status: 400 })

  return NextResponse.json({
    updated: data || [],
    skipped: leadIds.length - permitted.ids.length,
  })
}

/** Deletes many leads, under the same rules as deleting one. */
export async function DELETE(req: NextRequest) {
  const supabase = await createServerSupabaseClient()
  const auth = await authorize(supabase)
  if ('error' in auth && auth.error) return auth.error
  const { user, isAdmin, canDeleteLeads } = auth as {
    user: { id: string }; isAdmin: boolean; canDeleteLeads: boolean
  }

  if (!isAdmin && !canDeleteLeads) {
    return NextResponse.json({ error: 'You do not have permission to delete leads.' }, { status: 403 })
  }

  const body = await req.json().catch(() => null)
  const leadIds = readIds(body)
  if (!leadIds) return NextResponse.json({ error: 'leadIds must be a non-empty array' }, { status: 400 })

  const permitted = await permittedIds(supabase, leadIds, isAdmin, user.id)
  if (permitted.error) return NextResponse.json({ error: permitted.error }, { status: 400 })
  if (permitted.ids.length === 0) {
    return NextResponse.json(
      { error: 'You can only delete leads that are assigned to you.' },
      { status: 403 },
    )
  }

  const { error } = await supabase.from('leads').delete().in('id', permitted.ids)
  if (error) return NextResponse.json({ error: error.message }, { status: 400 })

  return NextResponse.json({
    deleted: permitted.ids,
    skipped: leadIds.length - permitted.ids.length,
  })
}
