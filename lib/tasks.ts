/**
 * The task board's vocabulary.
 *
 * These values are also enforced by CHECK constraints in migration 041 — change
 * one and the other has to change with it.
 */

export type TaskStatus = 'Not started' | 'Working on it' | 'Stuck' | 'Done'
export type TaskPriority = 'Low' | 'Medium' | 'High' | 'Urgent'

/** Ordered the way the board stacks its groups: live work first, done last. */
export const TASK_STATUSES: { value: TaskStatus; badge: string; dot: string }[] = [
  { value: 'Working on it', badge: 'badge-amber',  dot: '#fbbf24' },
  { value: 'Stuck',         badge: 'badge-red',    dot: '#f87171' },
  { value: 'Not started',   badge: 'badge-gray',   dot: '#9ca3af' },
  { value: 'Done',          badge: 'badge-green',  dot: '#34d399' },
]

export const TASK_PRIORITIES: { value: TaskPriority; badge: string }[] = [
  { value: 'Urgent', badge: 'badge-red' },
  { value: 'High',   badge: 'badge-amber' },
  { value: 'Medium', badge: 'badge-blue' },
  { value: 'Low',    badge: 'badge-gray' },
]

export const TASK_TYPES = ['Call', 'Email', 'Follow Up', 'Meeting', 'Other'] as const

export function statusStyle(status: string) {
  return TASK_STATUSES.find(s => s.value === status) ?? TASK_STATUSES[2]
}

export function priorityStyle(priority: string) {
  return TASK_PRIORITIES.find(p => p.value === priority) ?? TASK_PRIORITIES[2]
}

/** Sort key so Urgent floats and Low sinks, whatever the grouping. */
export function priorityRank(priority: string): number {
  const i = TASK_PRIORITIES.findIndex(p => p.value === priority)
  return i === -1 ? TASK_PRIORITIES.length : i
}

export type GroupBy = 'status' | 'due' | 'assignee' | 'priority'

export const DUE_BUCKETS = ['Overdue', 'Today', 'This week', 'Later', 'No date'] as const
export type DueBucket = (typeof DUE_BUCKETS)[number]

/**
 * Which "when" group a task belongs to.
 *
 * Done tasks never report as Overdue: a finished task that happened to be late
 * is history, and colouring it red buries the work that is still outstanding.
 */
export function dueBucket(dueDate: string | null | undefined, status: string): DueBucket {
  if (!dueDate) return 'No date'

  const due = new Date(dueDate)
  if (Number.isNaN(due.getTime())) return 'No date'

  const startOfToday = new Date()
  startOfToday.setHours(0, 0, 0, 0)
  const startOfTomorrow = new Date(startOfToday)
  startOfTomorrow.setDate(startOfTomorrow.getDate() + 1)
  const endOfWeek = new Date(startOfToday)
  endOfWeek.setDate(endOfWeek.getDate() + 7)

  if (due < startOfToday) return status === 'Done' ? 'Later' : 'Overdue'
  if (due < startOfTomorrow) return 'Today'
  if (due < endOfWeek) return 'This week'
  return 'Later'
}

/** "Dec 12" / "Dec 12, 2027" — the year only when it is not this one. */
export function formatDueDate(dueDate: string | null | undefined): string {
  if (!dueDate) return 'No date'
  const due = new Date(dueDate)
  if (Number.isNaN(due.getTime())) return 'No date'
  const sameYear = due.getFullYear() === new Date().getFullYear()
  return due.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  })
}
