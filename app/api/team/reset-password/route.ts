import { NextRequest, NextResponse } from 'next/server'
import { createServerSupabaseClient } from '@/lib/supabase-server'
import { createClient } from '@supabase/supabase-js'
import { createSmtpTransport } from '@/lib/mailer'

export const dynamic = 'force-dynamic'

/**
 * Sends a password reset link to one team member, on an admin's behalf.
 *
 * The link is built from a token_hash and points at /auth/confirm, NOT at the
 * PKCE flow the self-service page uses. That is the whole point: an admin
 * sending a reset has no way to make the recipient open the link in any
 * particular browser, so the link has to work from any of them.
 *
 * It is sent through the company's own SMTP rather than Supabase's mailer, so
 * it arrives from the same address as everything else the CRM sends and is not
 * subject to the project's transactional email quota.
 */
export async function POST(req: NextRequest) {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data: caller } = await supabase
    .from('users')
    .select('role, name')
    .eq('id', user.id)
    .single()

  if (caller?.role !== 'owner' && caller?.role !== 'vp_operations') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const { userId } = await req.json()
  if (!userId) return NextResponse.json({ error: 'userId is required' }, { status: 400 })

  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!serviceRoleKey) {
    return NextResponse.json(
      { error: 'Server misconfiguration: missing SUPABASE_SERVICE_ROLE_KEY' },
      { status: 500 },
    )
  }

  const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })

  const { data: target, error: targetError } = await admin
    .from('users')
    .select('id, name, email')
    .eq('id', userId)
    .single()

  if (targetError || !target?.email) {
    return NextResponse.json({ error: 'That team member has no email address on file' }, { status: 400 })
  }

  // generateLink mints the token without sending anything, so we control both
  // the wording and the destination.
  const { data: link, error: linkError } = await admin.auth.admin.generateLink({
    type: 'recovery',
    email: target.email,
  })

  if (linkError || !link?.properties?.hashed_token) {
    return NextResponse.json(
      { error: linkError?.message || 'Could not generate a reset link for that address' },
      { status: 400 },
    )
  }

  // Built against the origin the admin is actually using, so a reset sent from
  // the custom domain does not drop the recipient on the vercel.app one.
  const resetUrl =
    `${req.nextUrl.origin}/auth/confirm` +
    `?token_hash=${encodeURIComponent(link.properties.hashed_token)}&type=recovery`

  const { data: adminUsers } = await admin
    .from('users')
    .select('smtp_host, smtp_port, smtp_user, smtp_pass, smtp_ssl, email, name, role')
    .in('role', ['owner', 'vp_operations'])

  const sender = adminUsers?.find(u => u.smtp_host && u.smtp_user && u.smtp_pass)
  if (!sender) {
    return NextResponse.json(
      { error: 'No SMTP settings are configured. Add them under Settings → Email first.' },
      { status: 400 },
    )
  }

  const firstName = (target.name || '').split(' ')[0] || 'there'

  try {
    const transport = createSmtpTransport(sender)
    await transport.sendMail({
      from: `"${sender.name || 'Breakthrough Business Advisors'}" <${sender.smtp_user}>`,
      to: target.email,
      subject: 'Reset your CRM password',
      text:
        `Hi ${firstName},\n\n` +
        `${caller.name || 'An administrator'} has sent you a link to set a new password for the CRM.\n\n` +
        `${resetUrl}\n\n` +
        `The link works for one hour and can only be used once. You can open it on any device.\n\n` +
        `If you weren't expecting this, you can ignore this email — your current password still works.`,
      html:
        `<p>Hi ${firstName},</p>` +
        `<p>${caller.name || 'An administrator'} has sent you a link to set a new password for the CRM.</p>` +
        `<p><a href="${resetUrl}" style="display:inline-block;padding:10px 18px;background:#7c3aed;color:#fff;border-radius:8px;text-decoration:none;font-weight:600">Set a new password</a></p>` +
        `<p style="font-size:12px;color:#666">Or paste this into your browser:<br>${resetUrl}</p>` +
        `<p style="font-size:12px;color:#666">The link works for one hour and can only be used once. You can open it on any device.</p>` +
        `<p style="font-size:12px;color:#666">If you weren't expecting this, you can ignore this email — your current password still works.</p>`,
    })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? `Could not send the email: ${err.message}` : 'Could not send the email' },
      { status: 502 },
    )
  }

  return NextResponse.json({ ok: true, sentTo: target.email })
}
