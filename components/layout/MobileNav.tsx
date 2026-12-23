'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { LayoutDashboard, Users, BookUser, CheckCircle2, Columns3, MapPin, Mail, Calendar, Settings } from 'lucide-react'
import { cn } from '@/lib/utils'

const navItems = [
  { href: '/', label: 'Home', icon: LayoutDashboard },
  { href: '/crm', label: 'CRM', icon: Users },
  // Icons match the sidebar's for the same destinations.
  { href: '/tasks', label: 'Tasks', icon: CheckCircle2 },
  { href: '/people', label: 'People', icon: BookUser },
  { href: '/kanban', label: 'Board', icon: Columns3 },
  { href: '/map', label: 'Map', icon: MapPin },
  { href: '/campaigns', label: 'Email', icon: Mail },
  { href: '/calendar', label: 'Cal', icon: Calendar },
  // Without this a phone cannot reach Settings at all — no link anywhere —
  // so everything that lives there, the theme switch included, was desktop-only.
  { href: '/settings', label: 'Settings', icon: Settings },
]

export function MobileNav() {
  const pathname = usePathname()

  return (
    <nav
      className="fixed bottom-0 left-0 right-0 z-40 lg:hidden flex items-center justify-around px-1 py-2 safe-bottom"
      style={{
        background: 'var(--chrome-bg)',
        borderTop: '1px solid var(--chrome-border)',
        backdropFilter: 'blur(20px)',
      }}
    >
      {navItems.map(({ href, label, icon: Icon }) => {
        const active = pathname === href || (href !== '/' && pathname.startsWith(href))
        return (
          <Link
            key={href}
            href={href}
            className={cn(
              'flex flex-col items-center gap-1 py-1 px-1.5 rounded-xl transition-all',
              // Nine destinations fit from 360px up. Below that — an SE-sized
              // screen — the gutters close up rather than letting the row
              // overflow and push Settings off the right edge.
              'max-[359px]:px-1',
              active ? 'text-purple-400' : 'text-[var(--text-muted)]'
            )}
          >
            <Icon size={20} />
            <span className="text-[10px] font-medium">{label}</span>
          </Link>
        )
      })}
    </nav>
  )
}
