import { redirect } from 'next/navigation'
import { createServerSupabaseClient } from '@/lib/supabase-server'
import { Sidebar } from '@/components/layout/Sidebar'
import { MobileNav } from '@/components/layout/MobileNav'
import { AmbientBackground } from '@/components/ui/AmbientBackground'
import { ThemeProvider } from '@/components/ui/ThemeProvider'
import { normalizeTheme } from '@/lib/theme'

export const dynamic = 'force-dynamic'

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    redirect('/auth/login')
  }

  // Asking PostgREST for a column that does not exist fails the whole row, not
  // just that field — so if this ships before migration 042 runs, a single
  // combined select would return null and blank the sidebar. The fallback
  // keeps the app fully usable in that window; only the theme is lost, and it
  // falls back to the dark it has always been.
  //
  // Both select strings are written out in full rather than composed from a
  // shared constant: supabase-js reads the literal to infer the row type, and
  // a concatenated string widens to `string` and collapses the result type.
  const withTheme = await supabase
    .from('users')
    .select('name, email, role, avatar_url, theme')
    .eq('id', user.id)
    .single()

  const withoutTheme = withTheme.error
    ? await supabase
        .from('users')
        .select('name, email, role, avatar_url')
        .eq('id', user.id)
        .single()
    : null

  const profile = withoutTheme ? withoutTheme.data : withTheme.data
  const theme = normalizeTheme(withTheme.error ? undefined : withTheme.data?.theme)

  return (
    <ThemeProvider initial={theme}>
      <div className="flex min-h-screen" style={{ background: 'var(--bg-primary)' }}>
        <AmbientBackground />
        <Sidebar user={profile} />
        {/* Spacer that mirrors the fixed sidebar width so main content is never under it */}
        <div className="hidden lg:block flex-shrink-0" style={{ width: '15rem' }} />
        <MobileNav />
        <main className="relative z-10 flex-1 min-w-0 min-h-screen pb-24 lg:pb-0">
          <div className="max-w-screen-2xl mx-auto p-6 lg:p-8">
            {children}
          </div>
        </main>
      </div>
    </ThemeProvider>
  )
}
