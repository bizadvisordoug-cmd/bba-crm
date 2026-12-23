'use client'

import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import { THEME_COOKIE, type Theme } from '@/lib/theme'

interface ThemeContextValue {
  theme: Theme
  setTheme: (t: Theme) => void
  toggle: () => void
  saving: boolean
}

const ThemeContext = createContext<ThemeContextValue | null>(null)

export function useTheme() {
  const ctx = useContext(ThemeContext)
  if (!ctx) throw new Error('useTheme must be used inside <ThemeProvider>')
  return ctx
}

function writeCookie(theme: Theme) {
  document.cookie = `${THEME_COOKIE}=${theme}; path=/; max-age=${60 * 60 * 24 * 365}; samesite=lax`
}

/**
 * Holds the signed-in person's light/dark choice.
 *
 * `initial` comes from their row in public.users, which is the real answer —
 * it follows them to whatever device they sign in on. The cookie the pre-paint
 * script reads is only a mirror of it, so the first thing this does on mount
 * is make the document and the cookie agree with the account. That matters on
 * a shared or second device, where the cookie may be stale or absent.
 *
 * The switch applies instantly and saves in the background. If the save fails
 * the choice is rolled back rather than left looking applied — a preference
 * that silently forgets itself by the next sign-in is worse than one that
 * visibly refused.
 */
export function ThemeProvider({
  initial,
  children,
}: {
  initial: Theme
  children: React.ReactNode
}) {
  const [theme, setThemeState] = useState<Theme>(initial)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', initial)
    writeCookie(initial)
  }, [initial])

  const setTheme = useCallback(async (next: Theme) => {
    const previous = theme
    setThemeState(next)
    document.documentElement.setAttribute('data-theme', next)
    writeCookie(next)
    setSaving(true)
    try {
      const res = await fetch('/api/user/theme', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ theme: next }),
      })
      if (!res.ok) throw new Error('save failed')
    } catch {
      setThemeState(previous)
      document.documentElement.setAttribute('data-theme', previous)
      writeCookie(previous)
    } finally {
      setSaving(false)
    }
  }, [theme])

  const toggle = useCallback(() => {
    setTheme(theme === 'dark' ? 'light' : 'dark')
  }, [theme, setTheme])

  return (
    <ThemeContext.Provider value={{ theme, setTheme, toggle, saving }}>
      {children}
    </ThemeContext.Provider>
  )
}

/** The switch itself. Lives in the sidebar and in Settings. */
export function ThemeToggle({ className = '' }: { className?: string }) {
  const { theme, toggle, saving } = useTheme()
  const isDark = theme === 'dark'

  return (
    <button
      type="button"
      onClick={toggle}
      disabled={saving}
      aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
      title={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
      className={`relative inline-flex items-center h-6 w-11 rounded-full transition-colors disabled:opacity-60 ${
        isDark ? 'bg-white/[0.12]' : 'bg-purple-500/70'
      } ${className}`}
    >
      <span
        className={`inline-flex items-center justify-center h-5 w-5 rounded-full bg-[var(--bg-secondary)] shadow transition-transform ${
          isDark ? 'translate-x-0.5' : 'translate-x-[22px]'
        }`}
      >
        <span className="text-[10px] leading-none">{isDark ? '🌙' : '☀️'}</span>
      </span>
    </button>
  )
}
