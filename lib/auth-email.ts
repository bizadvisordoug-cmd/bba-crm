import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { createSmtpTransport } from './mailer'

/**
 * Every auth email the CRM sends — password resets and team invites alike.
 *
 * None of it goes through Supabase's mailer. That mailer builds links from the
 * project's Site URL, a dashboard setting this repository does not control and
 * whose default is http://localhost:3000. When it is wrong, every link it sends
 * points at a machine the recipient does not have, the recipient has no way to
 * tell what went wrong, and nothing in the codebase hints that a setting is
 * involved. Generating the token here and sending it ourselves means the link
 * is built from the host the request actually arrived on. There is no setting
 * left to get wrong.
 *
 * Links carry a token_hash rather than a PKCE code. A PKCE code is only
 * redeemable in the browser that asked for it, which no emailed link can
 * assume; a token_hash is verified against the server and works anywhere.
 */

export type AuthEmailResult =
  | { ok: true; sentTo: string }
  | { ok: false; status: number; error: string }

/** The kinds of link we mint. Both land on the set-a-password page. */
export type AuthLinkType = 'recovery' | 'invite'

export function createAdminClient(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !serviceRoleKey) return null
  return createClient(url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
}

/**
 * Where an emailed token is spent.
 *
 * Straight to the page that sets the password — NOT to a route that redeems
 * the token on sight. The token is good for one use, and loading a URL is not
 * evidence a person did anything: mail clients prefetch links to build
 * previews, security products fetch them to scan, and a phone's in-app browser
 * can load one and then hand it to the real browser, which loads it again.
 * Whichever arrives first would burn it, and the recipient would be told their
 * link had "already been used" by them, seconds earlier, invisibly.
 */
function linkFor(origin: string, hashedToken: string, type: AuthLinkType): string {
  return (
    `${origin}/auth/reset-password/confirm` +
    `?token_hash=${encodeURIComponent(hashedToken)}&type=${type}`
  )
}

/** The first admin with usable SMTP settings. Senders are stored per user. */
async function findSender(admin: SupabaseClient) {
  const { data: adminUsers } = await admin
    .from('users')
    .select('smtp_host, smtp_port, smtp_user, smtp_pass, smtp_ssl, email, name, role')
    .in('role', ['owner', 'vp_operations'])
  return adminUsers?.find(u => u.smtp_host && u.smtp_user && u.smtp_pass) || null
}

const SHARED_FOOTER =
  'You can open it on any device — phone, tablet or computer.'

/**
 * Sends a link that has already been minted.
 *
 * Separate from minting because the invite flow needs the created user's id
 * before it can decide whether sending is even appropriate.
 */
export async function sendAuthLinkEmail({
  admin,
  email,
  origin,
  hashedToken,
  type,
  recipientName,
  sentBy,
}: {
  admin: SupabaseClient
  email: string
  origin: string
  hashedToken: string
  type: AuthLinkType
  recipientName?: string | null
  sentBy?: string | null
}): Promise<AuthEmailResult> {
  const sender = await findSender(admin)
  if (!sender) {
    return {
      ok: false,
      status: 400,
      error: 'No SMTP settings are configured. Add them under Settings → Email first.',
    }
  }

  const url = linkFor(origin, hashedToken, type)
  const firstName = (recipientName || '').split(' ')[0] || 'there'
  const invited = type === 'invite'

  const subject = invited
    ? 'Your Breakthrough Business Advisors CRM account'
    : 'Reset your CRM password'

  const opener = invited
    ? `${sentBy || 'An administrator'} has set up a CRM account for you. Choose a password and you're in.`
    : sentBy
      ? `${sentBy} has sent you a link to set a new password for the CRM.`
      : 'You asked to reset your CRM password. Here is your link.'

  const cta = invited ? 'Choose your password' : 'Set a new password'

  const expiry = invited
    ? `The link is good for 24 hours and can only be used once. ${SHARED_FOOTER}`
    : `The link works for one hour and can only be used once. ${SHARED_FOOTER}`

  const closer = invited
    ? `If you weren't expecting this, you can ignore this email.`
    : `If you weren't expecting this, you can ignore this email — your current password still works.`

  try {
    const transport = createSmtpTransport(sender)
    await transport.sendMail({
      from: `"${sender.name || 'Breakthrough Business Advisors'}" <${sender.smtp_user}>`,
      to: email,
      subject,
      text: `Hi ${firstName},\n\n${opener}\n\n${url}\n\n${expiry}\n\n${closer}`,
      html:
        `<p>Hi ${firstName},</p>` +
        `<p>${opener}</p>` +
        `<p><a href="${url}" style="display:inline-block;padding:10px 18px;background:#7c3aed;color:#fff;border-radius:8px;text-decoration:none;font-weight:600">${cta}</a></p>` +
        `<p style="font-size:12px;color:#666">Or paste this into your browser:<br>${url}</p>` +
        `<p style="font-size:12px;color:#666">${expiry}</p>` +
        `<p style="font-size:12px;color:#666">${closer}</p>`,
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

/** Mints a recovery token for an existing account and emails it. */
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
}): Promise<AuthEmailResult> {
  const admin = createAdminClient()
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

  const { data: target } = await admin
    .from('users')
    .select('name')
    .eq('email', email)
    .maybeSingle()

  return sendAuthLinkEmail({
    admin,
    email,
    origin,
    hashedToken: link.properties.hashed_token,
    type: 'recovery',
    recipientName: target?.name,
    sentBy,
  })
}
