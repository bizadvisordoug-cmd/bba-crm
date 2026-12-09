import { createClient } from '@/lib/supabase'

/**
 * The values leads.pos_system will actually accept.
 *
 * This is the CHECK constraint from migration 001, not the pos_systems table —
 * the two can drift, because adding a row in Settings does not widen the
 * constraint. Anything writing pos_system straight to the database (the CSV
 * import) has to validate against this list, or the insert is rejected by
 * Postgres after the UI has already called the value fine.
 */
export const POS_SYSTEMS_ACCEPTED = [
  'Shift4 Dine', 'Stackably', 'Clover', 'Dejavoo', 'Spot On', 'Basic Terminal',
] as const

const FALLBACK_POS_SYSTEMS: string[] = [...POS_SYSTEMS_ACCEPTED]
let cachedSystems: string[] | null = null
let cachedForUser: string | null = null
let cacheTime = 0
const CACHE_DURATION = 5 * 60 * 1000 // 5 minutes

/**
 * The POS systems the signed-in user is allowed to work with.
 *
 * users.restricted_pos_systems hides a system from one person: leads using it
 * are already invisible to them through RLS, so offering it in a dropdown would
 * only let them file a lead they then cannot open. The same list is applied to
 * the fallback, or a failed fetch would hand back a restricted name.
 */
export async function getPOSSystems(): Promise<string[]> {
  const now = Date.now()
  const supabase = createClient()

  let userId: string | null = null
  let restricted: string[] = []
  try {
    const { data: { user } } = await supabase.auth.getUser()
    userId = user?.id ?? null
    if (userId) {
      const { data: profile } = await supabase
        .from('users')
        .select('restricted_pos_systems')
        .eq('id', userId)
        .single()
      restricted = profile?.restricted_pos_systems ?? []
    }
  } catch (err) {
    console.warn('Failed to read POS restrictions:', err)
  }

  const allowed = (names: string[]) => names.filter(n => !restricted.includes(n))

  // Cached per user, so switching accounts in one browser cannot reuse another
  // person's allowed list.
  if (cachedSystems && cachedForUser === userId && (now - cacheTime) < CACHE_DURATION) {
    return cachedSystems
  }

  try {
    const { data, error } = await supabase
      .from('pos_systems')
      .select('name')
      .eq('active', true)
      .order('display_order')

    if (!error && data && data.length > 0) {
      cachedSystems = allowed(data.map(row => row.name))
      cachedForUser = userId
      cacheTime = now
      return cachedSystems
    }
  } catch (err) {
    console.warn('Failed to fetch POS systems from database:', err)
  }

  // Fallback to hardcoded list if database fetch fails
  return allowed(FALLBACK_POS_SYSTEMS)
}

export function clearPOSSystemsCache() {
  cachedSystems = null
  cachedForUser = null
  cacheTime = 0
}
