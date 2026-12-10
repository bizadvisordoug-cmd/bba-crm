import { Avatar } from '@/components/ui/Avatar'
import { cn } from '@/lib/utils'

interface AvatarStackProps {
  people: { id: string; name: string }[]
  max?: number
  size?: 'xs' | 'sm' | 'md'
  className?: string
}

/**
 * Overlapping avatars for the people on a task.
 *
 * Past `max` it shows a +N chip rather than growing without limit, so a row on
 * a narrow screen cannot be pushed out of shape by one over-assigned task. The
 * names of everyone, including the hidden ones, stay reachable on hover.
 */
export function AvatarStack({ people, max = 3, size = 'xs', className }: AvatarStackProps) {
  if (people.length === 0) {
    return (
      <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
        Unassigned
      </span>
    )
  }

  const shown = people.slice(0, max)
  const extra = people.length - shown.length
  const chip = size === 'md' ? 'w-10 h-10 text-sm' : size === 'sm' ? 'w-8 h-8 text-xs' : 'w-6 h-6 text-[10px]'

  return (
    <div className={cn('flex items-center', className)} title={people.map(p => p.name).join(', ')}>
      {shown.map((person, i) => (
        <div key={person.id} className={cn(i > 0 && '-ml-2')}>
          <Avatar name={person.name} size={size} className="ring-2 ring-[#0d1117]" />
        </div>
      ))}
      {extra > 0 && (
        <div
          className={cn(
            '-ml-2 rounded-full flex items-center justify-center font-semibold flex-shrink-0 ring-2 ring-[#0d1117]',
            chip,
          )}
          style={{
            background: 'rgba(107,114,128,0.25)',
            color: '#cbd5e1',
            border: '1px solid rgba(203,213,225,0.2)',
          }}
        >
          +{extra}
        </div>
      )}
    </div>
  )
}
