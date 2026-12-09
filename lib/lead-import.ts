/**
 * Parsing and validating a row of an imported leads file.
 *
 * Deliberately free of imports so it can be exercised on its own: this is the
 * logic that decides whether a row reaches the database, and it is worth being
 * able to test without standing up React, Supabase or a signed-in session.
 * The caller supplies the accepted vocabularies rather than this module
 * reaching for them, for the same reason.
 */

export interface ParsedRow {
  business_name?: string
  owner_name?: string
  address?: string
  city?: string
  state?: string
  zip?: string
  owner_phone?: string
  business_phone?: string
  email?: string
  industry?: string
  monthly_processing_volume?: string
  current_processor?: string
  current_rate?: string
  pos_system?: string
  lead_source?: string
  referred_by?: string
  referral_bonus_amount?: string
  notes?: string
  _index: number
  _error?: string
}

/** The values the database's CHECK constraints will accept for each column. */
export interface ImportVocabulary {
  leadSources: readonly string[]
  posSystems: readonly string[]
}

/**
 * Check a cell against the values its column's CHECK constraint accepts.
 *
 * Postgres rejects the whole insert over one bad cell, so a row that looks
 * perfectly healthy in the preview can still take the batch down. Catching it
 * here means the row is flagged and skipped — with the allowed values named,
 * which is the part the user needs and the database error does not give.
 *
 * Matching ignores case and spacing so "cold call" and "ColdCall" are accepted
 * and corrected. A value that is merely unrecognised is NOT guessed at: mapping
 * "Door Knock" onto "Canvassing" would be putting words in the user's mouth.
 */
export function matchAllowed(
  value: string | undefined,
  allowed: readonly string[],
): { value?: string; error?: string } {
  if (!value) return {}
  const key = value.trim().toLowerCase().replace(/\s+/g, ' ')
  const hit = allowed.find(a => a.toLowerCase() === key)
  if (hit) return { value: hit }
  return { error: `"${value}" is not one of: ${allowed.join(', ')}` }
}

/** Strip the formatting a spreadsheet adds to a number: "$50,000" / "2.60%". */
function cleanNumeric(value: string, strip: RegExp): { value: string } | { error: true } {
  const cleaned = value.replace(strip, '').trim()
  if (cleaned && Number.isNaN(Number(cleaned))) return { error: true }
  return { value: cleaned }
}

export function normalizeRow(
  raw: Record<string, unknown>,
  index: number,
  vocab: ImportVocabulary,
): ParsedRow {
  const norm: Record<string, string> = {}
  for (const key of Object.keys(raw)) {
    norm[key.trim().toLowerCase()] = String(raw[key] ?? '').trim()
  }
  const row: ParsedRow = {
    business_name: norm['business_name'] || undefined,
    owner_name: norm['owner_name'] || undefined,
    address: norm['address'] || undefined,
    city: norm['city'] || undefined,
    state: norm['state'] || undefined,
    zip: norm['zip'] || undefined,
    owner_phone: norm['owner_phone'] || undefined,
    business_phone: norm['business_phone'] || undefined,
    email: norm['email'] || undefined,
    industry: norm['industry'] || undefined,
    monthly_processing_volume: norm['monthly_processing_volume'] || undefined,
    current_processor: norm['current_processor'] || undefined,
    current_rate: norm['current_rate'] || undefined,
    pos_system: norm['pos_system'] || undefined,
    lead_source: norm['lead_source'] || undefined,
    referred_by: norm['referred_by'] || undefined,
    referral_bonus_amount: norm['referral_bonus_amount'] || undefined,
    notes: norm['notes'] || undefined,
    _index: index,
  }

  const problems: string[] = []
  if (!row.business_name) problems.push('Missing business name')

  const source = matchAllowed(row.lead_source, vocab.leadSources)
  if (source.error) problems.push(`Lead source ${source.error}`)
  else row.lead_source = source.value

  const pos = matchAllowed(row.pos_system, vocab.posSystems)
  if (pos.error) problems.push(`POS system ${pos.error}`)
  else row.pos_system = pos.value

  // Rates arrive as "2.60%" as often as "2.6"; the column holds the number.
  if (row.current_rate) {
    const result = cleanNumeric(row.current_rate, /%/g)
    if ('error' in result) problems.push(`Current rate "${row.current_rate}" is not a number`)
    else row.current_rate = result.value
  }

  // Money columns tolerate "$50,000" the same way.
  for (const field of ['monthly_processing_volume', 'referral_bonus_amount'] as const) {
    const value = row[field]
    if (!value) continue
    const result = cleanNumeric(value, /[$,]/g)
    if ('error' in result) problems.push(`${field.replace(/_/g, ' ')} "${value}" is not a number`)
    else row[field] = result.value
  }

  if (problems.length > 0) row._error = problems.join('; ')
  return row
}
