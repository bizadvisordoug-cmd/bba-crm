import { NextRequest, NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'

/**
 * Hands an emailed auth token to the page that uses it, WITHOUT spending it.
 *
 * It used to verify the token here and redirect with a session already set.
 * That is one round trip faster and it is wrong, because a recovery token is
 * good for exactly one use and a GET is not a reliable signal that a human
 * asked for anything. Mail apps and link scanners open URLs in the background
 * to render previews and check for malware; a phone's in-app browser may load
 * the link and then hand it to the real browser, which loads it again. Each of
 * those is a GET, and the first one to arrive burns the token. The recipient
 * then taps their link and is told it has "already been used" — by them,
 * seconds earlier, without their knowledge.
 *
 * So nothing is verified here. The token travels to the set-password page and
 * is spent at the moment the new password is submitted, which only a person
 * can do.
 *
 * Kept as a route because links already in flight point at it, and because
 * Supabase's own email templates are addressed here.
 */
export async function GET(req: NextRequest) {
  const { searchParams, origin } = req.nextUrl
  const tokenHash = searchParams.get('token_hash')
  const type = searchParams.get('type') || 'recovery'
  const next = searchParams.get('next') || '/auth/reset-password/confirm'

  if (!tokenHash) {
    const reason = 'That link is missing its security token. Please request a new one.'
    return NextResponse.redirect(
      new URL(`/auth/reset-password/confirm?error=${encodeURIComponent(reason)}`, origin),
    )
  }

  const target = new URL(next, origin)
  target.searchParams.set('token_hash', tokenHash)
  target.searchParams.set('type', type)
  return NextResponse.redirect(target)
}
