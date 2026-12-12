import { NextRequest, NextResponse } from 'next/server'
import { createServerSupabaseClient } from '@/lib/supabase-server'
import { createClient } from '@supabase/supabase-js'
import { sendPasswordResetEmail } from '@/lib/password-reset'

export const dynamic = 'force-dynamic'

/**
 * Sends a password reset link to one team member, on an admin's behalf.
 *
 * Errors are reported back in full here, unlike the public form: the caller is
 * a known admin who needs to know whether the mail actually went out.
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

  const result = await sendPasswordResetEmail({
    email: target.email,
    // The origin the admin is actually using, so a reset sent from the custom
    // domain does not drop the recipient on the vercel.app one.
    origin: req.nextUrl.origin,
    sentBy: caller.name || 'An administrator',
  })

  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status })
  }

  return NextResponse.json({ ok: true, sentTo: result.sentTo })
}
