import { cn } from '@/lib/utils'

/**
 * Each initial gets a hue, with two text shades per hue.
 *
 * `text` is tuned for a dark backdrop — pale, so it glows against near-black.
 * On a white page that same pale blue on a 20%-opacity fill is close to
 * unreadable, so `textLight` carries a darker shade of the same hue. Which one
 * applies is decided in CSS from the theme attribute rather than here: Avatar
 * also renders on the public booking page, which sits outside the theme
 * provider, so it must not depend on a React context to pick its colours.
 */
const COLORS: Record<string, { bg: string; bgLight: string; text: string; textLight: string }> = {
  SB: { bg: 'rgba(124,58,237,0.2)', bgLight: 'rgba(124,58,237,0.12)', text: '#c084fc', textLight: '#6d28d9' },
  DW: { bg: 'rgba(37,99,235,0.2)',  bgLight: 'rgba(37,99,235,0.12)',  text: '#93c5fd', textLight: '#1d4ed8' },
  H:  { bg: 'rgba(16,185,129,0.2)', bgLight: 'rgba(16,185,129,0.14)', text: '#6ee7b7', textLight: '#047857' },
}

const FALLBACK = {
  bg: 'rgba(107,114,128,0.2)',
  bgLight: 'rgba(107,114,128,0.12)',
  text: '#9ca3af',
  textLight: '#4b5563',
}

interface AvatarProps {
  name: string
  initials?: string
  size?: 'xs' | 'sm' | 'md' | 'lg'
  className?: string
  src?: string
}

export function Avatar({ name, initials, size = 'sm', className, src }: AvatarProps) {
  const abbr = initials || name.split(' ').map(n => n[0]).join('').toUpperCase().slice(0, 2)
  const color = COLORS[abbr] || FALLBACK

  const sizes = {
    xs: 'w-6 h-6 text-[10px]',
    sm: 'w-8 h-8 text-xs',
    md: 'w-10 h-10 text-sm',
    lg: 'w-12 h-12 text-base',
  }

  if (src) {
    return (
      <img
        src={src}
        alt={name}
        className={cn('rounded-full object-cover', sizes[size], className)}
      />
    )
  }

  // Both shades are handed to CSS as custom properties; the .avatar rules in
  // globals.css choose between them per theme.
  return (
    <div
      className={cn('avatar rounded-full flex items-center justify-center font-semibold flex-shrink-0', sizes[size], className)}
      style={{
        '--av-bg': color.bg,
        '--av-bg-light': color.bgLight,
        '--av-fg': color.text,
        '--av-fg-light': color.textLight,
      } as React.CSSProperties}
      title={name}
    >
      {abbr}
    </div>
  )
}
