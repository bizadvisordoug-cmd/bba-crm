import { NextRequest, NextResponse } from 'next/server'
import { createServerSupabaseClient } from '@/lib/supabase-server'
import { createAdminClient, sendAuthLinkEmail } from '@/lib/auth-email'

export const dynamic = 'force-dynamic'

/**
 * Creates a team member and emails them a link to choose their password.
 *
 * This used to call inviteUserByEmail, which creates the user AND sends
 * Supabase's own invite email. That email's link is built from the project's
 * Site URL — which defaults to http://localhost:3000 — so every invite pointed
 * somewhere the new hire could not reach, and nothing in this file suggested a
 * dashboard setting was involved. generateLink does the same creation without
 * sending, leaving the email to us and the link built from this host.
 */
export async function POST(req: NextRequest) {
  // Verify the caller is an admin
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data: profile } = await supabase
    .from('users')
    .select('role, name')
    .eq('id', user.id)
    .single()

  if (profile?.role !== 'owner' && profile?.role !== 'vp_operations') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const { name, email, role } = await req.json()
  if (!name || !email || !role) {
    return NextResponse.json({ error: 'name, email, and role are required' }, { status: 400 })
  }

  const admin = createAdminClient()
  if (!admin) {
    return NextResponse.json(
      { error: 'Server misconfiguration: missing SUPABASE_SERVICE_ROLE_KEY' },
      { status: 500 },
    )
  }

  // Creates the auth user and mints the invite token, without sending mail.
  const { data: link, error: linkError } = await admin.auth.admin.generateLink({
    type: 'invite',
    email,
    options: { data: { name, role } },
  })

  if (linkError || !link?.user?.id || !link?.properties?.hashed_token) {
    return NextResponse.json(
      { error: linkError?.message || 'Could not create that account' },
      { status: 400 },
    )
  }

  const authUserId = link.user.id

  // Insert the user profile row using the new auth user's ID
  const { data: newUser, error: dbError } = await admin
    .from('users')
    .insert({ id: authUserId, name, email, role, can_delete_leads: false })
    .select()
    .single()

  if (dbError) {
    // Best-effort cleanup: delete the auth user so the invite can be retried
    await admin.auth.admin.deleteUser(authUserId)
    return NextResponse.json({ error: dbError.message }, { status: 400 })
  }

  const sent = await sendAuthLinkEmail({
    admin,
    email,
    origin: req.nextUrl.origin,
    hashedToken: link.properties.hashed_token,
    type: 'invite',
    recipientName: name,
    sentBy: profile.name || 'An administrator',
  })

  if (!sent.ok) {
    // An account nobody can sign into is worse than no account: it occupies the
    // email address, so a retry would fail as a duplicate while the person
    // still has no way in. Undo it and report why.
    await admin.from('users').delete().eq('id', authUserId)
    await admin.auth.admin.deleteUser(authUserId)
    return NextResponse.json(
      { error: `${sent.error} The account was not created — try again once that is sorted.` },
      { status: sent.status },
    )
  }

  return NextResponse.json({ user: newUser })
}
