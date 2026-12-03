/**
 * Field visits (check-ins).
 *
 * A visit is stored as a lead_notes row with note_type 'site_visit' plus the
 * coordinates the rep was standing at — see migration 040. These constants are
 * the single source of truth for the outcome values, which are also enforced by
 * a CHECK constraint on lead_notes.outcome; change one and you must change the
 * other.
 */

export type VisitOutcome =
  | 'spoke_with_owner'
  | 'owner_unavailable'
  | 'left_material'
  | 'not_interested'
  | 'callback_requested'
  | 'appointment_set'
  | 'closed_won'
  | 'business_closed'

export const VISIT_OUTCOMES: { value: VisitOutcome; label: string; tone: string }[] = [
  { value: 'spoke_with_owner',   label: 'Spoke with owner',  tone: 'badge-blue' },
  { value: 'owner_unavailable',  label: 'Owner not in',      tone: 'badge-gray' },
  { value: 'left_material',      label: 'Left info',         tone: 'badge-gray' },
  { value: 'callback_requested', label: 'Wants a callback',  tone: 'badge-purple' },
  { value: 'appointment_set',    label: 'Appointment set',   tone: 'badge-purple' },
  { value: 'closed_won',         label: 'Signed',            tone: 'badge-green' },
  { value: 'not_interested',     label: 'Not interested',    tone: 'badge-red' },
  { value: 'business_closed',    label: 'Business closed',   tone: 'badge-red' },
]

export function visitOutcomeLabel(outcome: string | null | undefined): string | null {
  if (!outcome) return null
  return VISIT_OUTCOMES.find(o => o.value === outcome)?.label ?? outcome
}

export interface FixedPosition {
  lat: number
  lng: number
  /** Radius of the 95% confidence circle, in metres, as the device reported it. */
  accuracy: number
}

export class PositionError extends Error {
  constructor(message: string, readonly code?: number) {
    super(message)
    this.name = 'PositionError'
  }
}

/**
 * The device's current position, as a promise.
 *
 * navigator.geolocation is callback-based and its error object is not an Error,
 * so every caller would otherwise repeat this wrapper and its message mapping.
 * The messages are written for a rep holding a phone, not for a console.
 */
export function getCurrentPosition(timeoutMs = 15_000): Promise<FixedPosition> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      reject(new PositionError('This browser cannot report your location.'))
      return
    }

    navigator.geolocation.getCurrentPosition(
      pos => resolve({
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        accuracy: pos.coords.accuracy,
      }),
      err => reject(new PositionError(
        err.code === err.PERMISSION_DENIED
          ? 'Location is blocked for this site. Allow it in your browser settings and try again.'
          : err.code === err.TIMEOUT
            ? 'Timed out finding your location. Try again somewhere with a clearer view of the sky.'
            : 'Could not determine your location.',
        err.code,
      )),
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 30_000 },
    )
  })
}

/** "±12 m" / "±1.4 km" — accuracy as a rep would read it. */
export function formatAccuracy(metres: number | null | undefined): string {
  if (metres == null) return ''
  return metres >= 1000
    ? `±${(metres / 1000).toFixed(1)} km`
    : `±${Math.round(metres)} m`
}
