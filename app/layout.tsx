import type { Metadata } from 'next'
import './globals.css'
import { THEME_BOOTSTRAP_SCRIPT } from '@/lib/theme'

export const metadata: Metadata = {
  title: 'Breakthrough Business Advisors — CRM',
  description: 'CRM and business operations for Breakthrough Business Advisors',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  // suppressHydrationWarning on <html>: the bootstrap script below sets
  // data-theme on that element before React hydrates, so the server markup and
  // the live DOM deliberately differ by exactly that one attribute. It is
  // scoped to <html> and does not silence mismatches anywhere else.
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Applies the saved theme before the first paint. Without this the
            page renders dark and then flips, which is more jarring than
            either theme. Deliberately inline and render-blocking — a deferred
            script would paint first and defeat the point. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOTSTRAP_SCRIPT }} />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
      </head>
      <body>{children}</body>
    </html>
  )
}
