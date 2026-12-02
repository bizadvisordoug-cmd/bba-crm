import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * users.restricted_pos_systems, for the given users.
 *
 * The restrictive RLS policies on leads and pos_systems (migration 038) only
 * bind a signed-in session. Cron jobs connect with the service role, which
 * bypasses RLS by design, so anything that emails a person about a lead has to
 * apply the restriction itself or it will name a lead they cannot open.
 */
export async function getRestrictedPosByUser(
  supabase: SupabaseClient,
  userIds: string[]
): Promise<Record<string, string[]>> {
  const ids = [...new Set(userIds.filter(Boolean))]
  if (ids.length === 0) return {}

  const { data, error } = await supabase
    .from('users')
    .select('id, restricted_pos_systems')
    .in('id', ids)

  if (error) {
    // 42703 = undefined column: migration 038 has not been applied yet, so no
    // restriction exists to enforce. Anything else is a real failure, and
    // sending nothing beats sending a restricted lead, so it propagates.
    if (error.code === '42703') {
      console.warn('[lead-visibility] users.restricted_pos_systems missing — apply migration 038')
      return {}
    }
    console.error('[lead-visibility] Failed to read POS restrictions:', error)
    throw error
  }

  const map: Record<string, string[]> = {}
  for (const row of data ?? []) {
    map[row.id] = row.restricted_pos_systems ?? []
  }
  return map
}

/** Whether a lead on this POS system may be shown to a user with these restrictions. */
export function canSeePos(posSystem: string | null | undefined, restricted: string[] | undefined): boolean {
  if (!restricted || restricted.length === 0) return true
  if (!posSystem) return true
  return !restricted.includes(posSystem)
}
