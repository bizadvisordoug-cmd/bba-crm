import { createClient } from '@supabase/supabase-js'
import { createSmtpTransport } from './mailer'

/**
 * Mints a recovery link and emails it through the company's own SMTP.
 *
 * Both the admin "send a reset" button and the public "forgot password" form
 * come through here, so there is exactly one kind of reset link in existence.
 * That matters more than it sounds: Supabase's own mailer builds links from the
 * project's Site URL, which is a setting in a dashboard nobody looks at. When
 * it is wrong — and its default is http://localhost:3000 — every link it sends
 * points at a machine the recipient does not have. Generating the token here
 * and sending it ourselves means the link is built from the host the request
 * actually arrived on, and cannot drift.
 *
 * The link carries a token_hash rather than a PKCE code. A PKCE code is only
 * redeemable in the browser that asked for it, which no emailed link can
 * assume; a token_hash is verified against the server and works anywhere.
 */

export type SendResetResult =
  | { ok: true; sentTo: string }
  | { ok: false; status: number; error: string }

function adminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !serviceRoleKey) return null
  return createClient(url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
}

export async function sendPasswordResetEmail({
  email,
  origin,
  sentBy,
}: {
  email: string
  /** The host the request arrived on — the link is built against it. */
  origin: string
  /** Name of the admin who pressed Send, when one did. */
  sentBy?: string | null
}): Promise<SendResetResult> {
  const admin = adminClient()
  if (!admin) {
    return { ok: false, status: 500, error: 'Server misconfiguration: missing SUPABASE_SERVICE_ROLE_KEY' }
  }

  // generateLink mints the token without sending anything, so we control both
  // the wording and the destination.
  const { data: link, error: linkError } = await admin.auth.admin.generateLink({
    type: 'recovery',
    email,
  })

  if (linkError || !link?.properties?.hashed_token) {
    return {
      ok: false,
      status: 400,
      error: linkError?.message || 'Could not generate a reset link for that address',
    }
  }

  // Straight to the page that sets the password. The token is not spent by
  // loading that page — only by submitting the form — so a mail app that
  // pre-opens the link in the background does not burn it before the recipient
  // ever taps it.
  const resetUrl =
    `${origin}/auth/reset-password/confirm` +
    `?token_hash=${encodeURIComponent(link.properties.hashed_token)}&type=recovery`

  const { data: adminUsers } = await admin
    .from('users')
    .select('smtp_host, smtp_port, smtp_user, smtp_pass, smtp_ssl, email, name, role')
    .in('role', ['owner', 'vp_operations'])

  const sender = adminUsers?.find(u => u.smtp_host && u.smtp_user && u.smtp_pass)
  if (!sender) {
    return {
      ok: false,
      status: 400,
      error: 'No SMTP settings are configured. Add them under Settings → Email first.',
    }
  }

  const { data: target } = await admin
    .from('users')
    .select('name')
    .eq('email', email)
    .maybeSingle()

  const firstName = (target?.name || '').split(' ')[0] || 'there'
  const opener = sentBy
    ? `${sentBy} has sent you a link to set a new password for the CRM.`
    : `You asked to reset your CRM password. Here is your link.`
  const footer =
    'The link works for one hour and can only be used once. You can open it on any device — ' +
    'phone, tablet or computer.'

  try {
    const transport = createSmtpTransport(sender)
    await transport.sendMail({
      from: `"${sender.name || 'Breakthrough Business Advisors'}" <${sender.smtp_user}>`,
      to: email,
      subject: 'Reset your CRM password',
      text:
        `Hi ${firstName},\n\n` +
        `${opener}\n\n` +
        `${resetUrl}\n\n` +
        `${footer}\n\n` +
        `If you weren't expecting this, you can ignore this email — your current password still works.`,
      html:
        `<p>Hi ${firstName},</p>` +
        `<p>${opener}</p>` +
        `<p><a href="${resetUrl}" style="display:inline-block;padding:10px 18px;background:#7c3aed;color:#fff;border-radius:8px;text-decoration:none;font-weight:600">Set a new password</a></p>` +
        `<p style="font-size:12px;color:#666">Or paste this into your browser:<br>${resetUrl}</p>` +
        `<p style="font-size:12px;color:#666">${footer}</p>` +
        `<p style="font-size:12px;color:#666">If you weren't expecting this, you can ignore this email — your current password still works.</p>`,
    })
  } catch (err) {
    return {
      ok: false,
      status: 502,
      error: err instanceof Error ? `Could not send the email: ${err.message}` : 'Could not send the email',
    }
  }

  return { ok: true, sentTo: email }
}
