/**
 * Turning a failed Supabase call into something a person can act on.
 *
 * The trap this exists for: PostgREST errors arrive as plain objects
 * ({ message, details, hint, code }), not Error instances. The common
 * `err instanceof Error ? err.message : 'Something failed'` therefore always
 * takes the false branch and shows the generic string, throwing away the one
 * sentence that said what was actually wrong. Use describeError instead.
 */

interface PostgrestLikeError {
  message?: string
  details?: string
  hint?: string
  code?: string
}

function isPostgrestLike(err: unknown): err is PostgrestLikeError {
  return typeof err === 'object' && err !== null && ('message' in err || 'code' in err)
}

/**
 * `leads_lead_source_check` → `lead source`.
 *
 * Postgres names a column constraint <table>_<column>_check by default, which
 * is the only clue the error carries about which field was rejected — the
 * message itself just quotes the constraint name.
 */
function columnFromConstraint(detailText: string): string | null {
  const match = detailText.match(/"([a-z_]+)_([a-z_]+)_check"/)
  if (!match) return null
  return match[2].replace(/_/g, ' ')
}

/** Plain-English rendering of the Postgres error codes this app actually hits. */
function explainCode(err: PostgrestLikeError): string | null {
  const raw = `${err.message ?? ''} ${err.details ?? ''}`

  switch (err.code) {
    case '23514': {
      const column = columnFromConstraint(raw)
      return column
        ? `The ${column} value isn't one of the ones this field accepts.`
        : 'One of the values isn\'t one of the ones its field accepts.'
    }
    case '23505':
      return 'That record already exists.'
    case '23503':
      return 'This refers to a record that no longer exists.'
    case '22003':
      return 'A number is too large for the field it goes in.'
    case '22P02':
      return 'A value is the wrong type for its field — usually text where a number belongs.'
    case '22007':
    case '22008':
      return 'A date could not be read. Use YYYY-MM-DD.'
    case '42703':
      return 'This build expects a database column that does not exist yet — a migration is unapplied.'
    case 'PGRST204':
      return 'This build expects a database column that does not exist yet — a migration is unapplied.'
    case '42501':
      return 'You do not have permission to do that.'
    default:
      return null
  }
}

/**
 * A message worth showing the user.
 *
 * `fallback` is used only when the error carries nothing at all, which in
 * practice means a network failure rather than a rejected query.
 */
export function describeError(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) return err.message

  if (isPostgrestLike(err)) {
    const explained = explainCode(err)
    // Keep Postgres's own sentence alongside the explanation: the explanation
    // says what kind of problem it is, the original often says which value.
    const parts = [explained, err.message, err.details].filter(Boolean)
    const seen = new Set<string>()
    const unique = parts.filter(p => (seen.has(p!) ? false : (seen.add(p!), true)))
    if (unique.length > 0) return unique.join(' ')
  }

  if (typeof err === 'string' && err) return err
  return fallback
}
