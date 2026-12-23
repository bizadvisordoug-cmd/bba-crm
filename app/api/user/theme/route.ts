import { NextRequest, NextResponse } from 'next/server'
import { createServerSupabaseClient } from '@/lib/supabase-server'
import { isTheme, THEME_COOKIE } from '@/lib/theme'

export const dynamic = 'force-dynamic'

/** Saves one person's light/dark choice against their own account. */
export async function PATCH(req: NextRequest) {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await req.json().catch(() => null)
  const theme = (body as { theme?: unknown })?.theme
  if (!isTheme(theme)) {
    return NextResponse.json({ error: 'theme must be "dark" or "light"' }, { status: 400 })
  }

  const { error } = await supabase
    .from('users')
    .update({ theme })
    .eq('id', user.id)

  if (error) return NextResponse.json({ error: error.message }, { status: 400 })

  const res = NextResponse.json({ ok: true, theme })
  // Mirrored into a cookie so the next page load paints the right colours
  // before any JavaScript or database call has run.
  res.cookies.set(THEME_COOKIE, theme, {
    path: '/',
    maxAge: 60 * 60 * 24 * 365,
    sameSite: 'lax',
  })
  return res
}
