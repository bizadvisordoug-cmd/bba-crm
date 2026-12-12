import { NextRequest, NextResponse } from 'next/server'
import type { EmailOtpType } from '@supabase/supabase-js'
import { createServerSupabaseClient } from '@/lib/supabase-server'

export const dynamic = 'force-dynamic'

/**
 * Verifies a emailed auth token on the SERVER, then hands the browser a real
 * session cookie.
 *
 * This exists because the PKCE flow cannot survive an email. Requesting a reset
 * stores a code verifier in the requesting browser; `exchangeCodeForSession`
 * needs that verifier back. Tap the emailed link on a phone, or in the mail
 * app's own in-app browser, or on a different machine, and the verifier is not
 * there — the reset dies with "PKCE code verifier not found in storage", which
 * is both unfixable by the person reading it and not their fault.
 *
 * A token_hash carries no such baggage: it is verified against the server and
 * works from any browser on any device, which is the only assumption that
 * holds for a link sent by email.
 */
export async function GET(req: NextRequest) {
  const { searchParams, origin } = req.nextUrl
  const tokenHash = searchParams.get('token_hash')
  const type = (searchParams.get('type') || 'recovery') as EmailOtpType
  const next = searchParams.get('next') || '/auth/reset-password/confirm'

  const fail = (reason: string) =>
    NextResponse.redirect(
      new URL(`/auth/reset-password/confirm?error=${encodeURIComponent(reason)}`, origin),
    )

  if (!tokenHash) {
    return fail('That link is missing its security token. Please request a new one.')
  }

  const supabase = await createServerSupabaseClient()
  const { error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash })

  if (error) {
    // Expired and already-used links both land here; say so in plain words.
    return fail(
      /expired|invalid/i.test(error.message)
        ? 'That link has expired or has already been used. Reset links are good for one hour and one use.'
        : error.message,
    )
  }

  // verifyOtp set the session cookies on this response chain, so the page we
  // redirect to is already signed in and can simply set a new password.
  return NextResponse.redirect(new URL(`${next}?verified=1`, origin))
}
