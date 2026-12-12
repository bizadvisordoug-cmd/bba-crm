import { NextRequest, NextResponse } from 'next/server'
import { sendPasswordResetEmail } from '@/lib/password-reset'

export const dynamic = 'force-dynamic'

/**
 * The public "I forgot my password" endpoint.
 *
 * This replaces supabase.auth.resetPasswordForEmail(). That call hands the job
 * to Supabase's mailer, which builds the link from the project's Site URL
 * setting — a value that defaults to http://localhost:3000 and that nothing in
 * this repository controls. A reset link pointing at localhost is dead on
 * arrival for everyone except whoever happens to be running a dev server, and
 * the person reading the email has no way to tell what went wrong.
 *
 * Sending it ourselves means the link is built from the host the request came
 * in on. There is no setting to get wrong.
 */

/**
 * Per-address throttle. The window is small and the store is per-instance, so
 * this is a speed bump against someone hammering the form, not a security
 * boundary — Supabase rate-limits token generation on its own side as well.
 */
const RECENT = new Map<string, number[]>()
const WINDOW_MS = 15 * 60 * 1000
const MAX_PER_WINDOW = 3

function throttled(key: string): boolean {
  const now = Date.now()
  const hits = (RECENT.get(key) || []).filter(t => now - t < WINDOW_MS)
  if (hits.length >= MAX_PER_WINDOW) {
    RECENT.set(key, hits)
    return true
  }
  hits.push(now)
  RECENT.set(key, hits)
  // Keep the map from growing without bound on a long-lived instance.
  if (RECENT.size > 500) {
    for (const [k, v] of RECENT) {
      if (v.every(t => now - t >= WINDOW_MS)) RECENT.delete(k)
    }
  }
  return false
}

export async function POST(req: NextRequest) {
  let email = ''
  try {
    const body = await req.json()
    email = String(body?.email || '').trim().toLowerCase()
  } catch {
    // Fall through to the generic answer below.
  }

  // Everything past this point answers the same way whether or not the address
  // belongs to anyone. Saying "no such user" would turn this form into a way to
  // find out who has an account.
  const ok = NextResponse.json({ ok: true })

  if (!email || !email.includes('@')) return ok
  if (throttled(email)) return ok

  const result = await sendPasswordResetEmail({ email, origin: req.nextUrl.origin })

  if (!result.ok) {
    // Logged for the operator, not returned to the browser.
    console.error('[reset-password] send failed:', result.error)
  }

  return ok
}
