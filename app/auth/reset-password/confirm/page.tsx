'use client'

import { Suspense, useState, useEffect, useCallback } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { motion } from 'framer-motion'
import { Zap, Lock, Eye, EyeOff, AlertCircle, CheckCircle, Loader2, ArrowLeft } from 'lucide-react'
import type { EmailOtpType } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase'
import { AmbientBackground } from '@/components/ui/AmbientBackground'
import { Button } from '@/components/ui/Button'

type PageState = 'loading' | 'ready' | 'success' | 'error'

function validate(password: string, confirm: string): string {
  if (password.length < 8) return 'Password must be at least 8 characters.'
  if (password !== confirm) return 'Passwords do not match.'
  return ''
}

/**
 * Supabase's own wording for these is addressed to developers and tells the
 * person reading it nothing they can act on. Say what actually went wrong, and
 * what to do about it.
 */
function describeLinkFailure(err: unknown, isInvite = false): string {
  const raw = err instanceof Error ? err.message : ''
  if (/code verifier/i.test(raw)) {
    return 'This link has to be opened in the same browser you requested it from. Your email app may have opened it in its own built-in browser — copy the link into Chrome or Safari, or ask an admin to send you a new one.'
  }
  if (/expired|invalid/i.test(raw)) {
    // An invitee cannot request a replacement themselves — they have no account
    // to reset yet — so point them at the person who invited them instead.
    return isInvite
      ? 'This invite has expired or has already been used. Invite links are good for 24 hours and one use. Ask whoever set up your account to send a new one.'
      : 'This link has expired or has already been used. Reset links are good for one hour and one use — and requesting a second one cancels the first, so make sure you are opening the newest email.'
  }
  return raw || 'This link is invalid or has expired. Please request a new one.'
}

// Shell used both as the Suspense fallback and the loading state inside the inner component
function PageShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen flex items-center justify-center p-4" style={{ background: 'var(--bg-primary)' }}>
      <AmbientBackground />
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, ease: [0.23, 1, 0.32, 1] as [number, number, number, number] }}
        className="relative w-full max-w-md"
      >
        <div className="glass-strong rounded-2xl p-8 shadow-2xl">
          <div className="flex flex-col items-center mb-8">
            <motion.div
              initial={{ scale: 0.8, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ delay: 0.1, duration: 0.4 }}
              className="w-14 h-14 rounded-2xl flex items-center justify-center mb-4 shadow-lg"
              style={{ background: 'linear-gradient(135deg, #7c3aed, #4f46e5)' }}
            >
              <Zap size={26} className="text-on-accent" />
            </motion.div>
            {children}
          </div>
        </div>
        <p className="text-center text-xs mt-6" style={{ color: 'var(--text-muted)' }}>
          Breakthrough Business Advisors © {new Date().getFullYear()}
        </p>
      </motion.div>
    </div>
  )
}

// Inner component — the only place useSearchParams() is called
function ConfirmResetInner() {
  const router = useRouter()
  const searchParams = useSearchParams()

  const [pageState, setPageState] = useState<PageState>('loading')
  const [linkError, setLinkError] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [showPw, setShowPw] = useState(false)
  const [showConfirm, setShowConfirm] = useState(false)
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)
  const [pendingToken, setPendingToken] = useState<string | null>(null)

  // This page finishes both a password reset and a brand-new invite. The words
  // are the only difference — somebody who has never signed in is not
  // "resetting" anything, and being told they are is quietly confusing.
  const isInvite = searchParams.get('type') === 'invite'

  /**
   * Works out what the email link carried, without spending any of it.
   *
   * Three shapes arrive here, in descending order of reliability:
   *
   *   ?token_hash=  the normal case. Device-independent, and deliberately NOT
   *                 redeemed yet — see below.
   *   ?verified=1   an older link whose token was already redeemed server-side.
   *                 The session cookies are set; go straight to the form.
   *   ?code=        the PKCE flow. Only works in the same browser that asked
   *                 for the reset, because the code verifier lives in that
   *                 browser's storage. Kept for links already in flight.
   *
   * A token_hash is held back until the password is submitted. Redeeming it on
   * page load means anything that merely opens the URL destroys it: mail
   * clients prefetch links to build previews, security products fetch them to
   * scan, and a phone's in-app browser can load one and then hand it to the
   * real browser, which loads it a second time. The recipient then sees
   * "already used" about a link only they ever touched. Spending it on submit
   * ties the one use to the one action that needs it.
   */
  const prepare = useCallback(async () => {
    const serverError = searchParams.get('error')
    if (serverError) { setLinkError(serverError); setPageState('error'); return }

    const tokenHash = searchParams.get('token_hash')
    if (tokenHash) { setPendingToken(tokenHash); setPageState('ready'); return }

    if (searchParams.get('verified') === '1') { setPageState('ready'); return }

    const code = searchParams.get('code')
    if (!code) {
      setLinkError('This link is missing its reset token. Please request a new one.')
      setPageState('error')
      return
    }

    // PKCE has to be exchanged on load — there is nothing to defer it to.
    try {
      const supabase = createClient()
      const { error } = await supabase.auth.exchangeCodeForSession(code)
      if (error) throw error
      setPageState('ready')
    } catch (err: unknown) {
      setLinkError(describeLinkFailure(err, isInvite))
      setPageState('error')
    }
  }, [searchParams, isInvite])

  useEffect(() => { prepare() }, [prepare])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const validationError = validate(password, confirm)
    if (validationError) { setFormError(validationError); return }
    setFormError('')
    setSaving(true)
    try {
      const supabase = createClient()

      // The one use of the link is spent here, on a deliberate action.
      if (pendingToken) {
        const { error: verifyError } = await supabase.auth.verifyOtp({
          // 'invite' for a new team member, 'recovery' for a password reset.
          // Both redeem to a session that can set a password.
          type: (searchParams.get('type') as EmailOtpType) || 'recovery',
          token_hash: pendingToken,
        })
        if (verifyError) {
          setLinkError(describeLinkFailure(verifyError, isInvite))
          setPageState('error')
          return
        }
        setPendingToken(null)
      }

      const { error } = await supabase.auth.updateUser({ password })
      if (error) throw error
      setPageState('success')
      setTimeout(() => router.push('/auth/login'), 2500)
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : 'Failed to update password. Please try again.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center p-4" style={{ background: 'var(--bg-primary)' }}>
      <AmbientBackground />
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, ease: [0.23, 1, 0.32, 1] as [number, number, number, number] }}
        className="relative w-full max-w-md"
      >
        <div className="glass-strong rounded-2xl p-8 shadow-2xl">
          {/* Logo */}
          <div className="flex flex-col items-center mb-8">
            <motion.div
              initial={{ scale: 0.8, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ delay: 0.1, duration: 0.4 }}
              className="w-14 h-14 rounded-2xl flex items-center justify-center mb-4 shadow-lg"
              style={{ background: 'linear-gradient(135deg, #7c3aed, #4f46e5)' }}
            >
              <Zap size={26} className="text-on-accent" />
            </motion.div>
            <h1 className="text-xl font-bold text-white">
              {pageState === 'success'
                ? (isInvite ? 'You’re all set' : 'Password updated')
                : (isInvite ? 'Welcome aboard' : 'Set new password')}
            </h1>
            <p className="text-sm mt-1 text-center" style={{ color: 'var(--text-secondary)' }}>
              {pageState === 'success'
                ? 'Redirecting you to sign in…'
                : isInvite
                  ? 'Choose a password to finish setting up your account'
                  : 'Choose a strong password for your account'}
            </p>
          </div>

          {/* Loading */}
          {pageState === 'loading' && (
            <div className="flex flex-col items-center gap-3 py-8">
              <Loader2 size={24} className="text-purple-400 animate-spin" />
              <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>Verifying reset link…</p>
            </div>
          )}

          {/* Invalid link */}
          {pageState === 'error' && (
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              className="space-y-5"
            >
              <div className="flex flex-col items-center gap-3 p-5 rounded-xl bg-red-500/10 border border-red-500/20 text-center">
                <AlertCircle size={28} className="text-red-400" />
                <div>
                  <p className="font-semibold text-white text-sm">
                    {isInvite ? 'Invite link invalid or expired' : 'Link invalid or expired'}
                  </p>
                  <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>{linkError}</p>
                </div>
              </div>
              {isInvite ? null : (
                <Link href="/auth/reset-password">
                  <Button variant="primary" size="lg" className="w-full">
                    Request a new link
                  </Button>
                </Link>
              )}
              <Link href="/auth/login">
                <Button variant="ghost" size="lg" className="w-full" icon={<ArrowLeft size={15} />}>
                  Back to sign in
                </Button>
              </Link>
            </motion.div>
          )}

          {/* Success */}
          {pageState === 'success' && (
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              className="space-y-5"
            >
              <div className="flex flex-col items-center gap-3 p-5 rounded-xl bg-green-500/10 border border-green-500/20 text-center">
                <CheckCircle size={28} className="text-green-400" />
                <div>
                  <p className="font-semibold text-white text-sm">All set!</p>
                  <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>
                    {isInvite
                      ? 'Your account is ready. Sending you to sign in…'
                      : 'Your password has been updated. Sending you to sign in…'}
                  </p>
                </div>
              </div>
              <Link href="/auth/login">
                <Button variant="secondary" size="lg" className="w-full" icon={<ArrowLeft size={15} />}>
                  Go to sign in now
                </Button>
              </Link>
            </motion.div>
          )}

          {/* Password form */}
          {pageState === 'ready' && (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-2">
                <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  New password
                </label>
                <div className="relative">
                  <Lock size={15} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
                  <input
                    type={showPw ? 'text' : 'password'}
                    value={password}
                    onChange={e => { setPassword(e.target.value); setFormError('') }}
                    placeholder="Min. 8 characters"
                    required
                    autoFocus
                    className="w-full h-10 pl-9 pr-10 rounded-xl text-sm bg-white/[0.04] border border-white/[0.08] text-white placeholder:text-gray-600 focus:outline-none focus:border-purple-500/50 focus:ring-2 focus:ring-purple-500/10 transition-all"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPw(v => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-500 hover:text-gray-300 transition-colors"
                  >
                    {showPw ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  Confirm new password
                </label>
                <div className="relative">
                  <Lock size={15} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
                  <input
                    type={showConfirm ? 'text' : 'password'}
                    value={confirm}
                    onChange={e => { setConfirm(e.target.value); setFormError('') }}
                    placeholder="Re-enter password"
                    required
                    className="w-full h-10 pl-9 pr-10 rounded-xl text-sm bg-white/[0.04] border border-white/[0.08] text-white placeholder:text-gray-600 focus:outline-none focus:border-purple-500/50 focus:ring-2 focus:ring-purple-500/10 transition-all"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirm(v => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-500 hover:text-gray-300 transition-colors"
                  >
                    {showConfirm ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              </div>

              {password.length > 0 && password.length < 8 && (
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  {8 - password.length} more character{8 - password.length !== 1 ? 's' : ''} needed
                </p>
              )}

              {formError && (
                <motion.div
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="flex items-center gap-2 p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-sm"
                >
                  <AlertCircle size={15} className="flex-shrink-0" />
                  {formError}
                </motion.div>
              )}

              <Button
                type="submit"
                variant="primary"
                size="lg"
                loading={saving}
                className="w-full mt-2"
              >
                {isInvite ? 'Create password' : 'Update password'}
              </Button>
            </form>
          )}
        </div>

        <p className="text-center text-xs mt-6" style={{ color: 'var(--text-muted)' }}>
          Breakthrough Business Advisors © {new Date().getFullYear()}
        </p>
      </motion.div>
    </div>
  )
}

// Default export wraps in Suspense — required by Next.js when useSearchParams()
// is used in a client component (even with force-dynamic, Next.js 15 enforces this)
export default function ConfirmResetPage() {
  return (
    <Suspense
      fallback={
        <PageShell>
          <h1 className="text-xl font-bold text-white">Set new password</h1>
          <p className="text-sm mt-1" style={{ color: 'var(--text-secondary)' }}>
            Verifying reset link…
          </p>
          <div className="mt-6">
            <Loader2 size={24} className="text-purple-400 animate-spin" />
          </div>
        </PageShell>
      }
    >
      <ConfirmResetInner />
    </Suspense>
  )
}
