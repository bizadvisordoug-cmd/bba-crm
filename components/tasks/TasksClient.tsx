'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import {
  CheckSquare, ChevronDown, ChevronRight, ListTodo, Pencil, Plus, Search, Trash2,
} from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { GlassCard } from '@/components/ui/GlassCard'
import { Button } from '@/components/ui/Button'
import { AvatarStack } from '@/components/ui/AvatarStack'
import { TaskModal } from '@/components/tasks/TaskModal'
import { cn } from '@/lib/utils'
import {
  TASK_STATUSES, TASK_PRIORITIES, DUE_BUCKETS,
  statusStyle, priorityStyle, priorityRank, dueBucket, formatDueDate,
  type GroupBy,
} from '@/lib/tasks'

export interface ChecklistItem {
  id: string
  content: string
  done: boolean
  position: number
}

export interface BoardTask {
  id: string
  lead_id: string | null
  title: string
  description: string | null
  type: string
  due_date: string
  status: string
  priority: string
  completed: boolean
  created_at: string
  created_by: string | null
  lead?: { id: string; business_name: string } | null
  assignees: { id: string; name: string }[]
  checklist: ChecklistItem[]
}

/** The server hands back assignees as task_assignees rows wrapping a user. */
export function flattenTask(raw: any): BoardTask {
  return {
    ...raw,
    assignees: (raw.assignees ?? [])
      .map((a: any) => a.user)
      .filter(Boolean),
    checklist: raw.checklist ?? [],
  }
}

// ── Inline pill picker ───────────────────────────────────────────────────────
// Status and priority are changed on the row itself rather than by opening the
// task, because moving three things from "Not started" to "Working on it" is
// the single most common thing anyone does on a board like this.
function PillPicker({
  value, options, onChange, disabled,
}: {
  value: string
  options: { value: string; badge: string }[]
  onChange: (next: string) => void
  disabled?: boolean
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])

  const current = options.find(o => o.value === value) ?? options[0]

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        disabled={disabled}
        onClick={e => { e.stopPropagation(); setOpen(o => !o) }}
        className={cn(
          current.badge,
          'inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium whitespace-nowrap',
          'transition-opacity min-h-7',
          disabled ? 'cursor-default' : 'hover:opacity-80 cursor-pointer',
        )}
      >
        {value}
        {!disabled && <ChevronDown size={10} className="opacity-60" />}
      </button>

      {open && (
        <div
          className="absolute z-30 mt-1 left-0 rounded-xl p-1 min-w-[140px]"
          style={{
            background: 'var(--chrome-bg-solid)',
            border: '1px solid rgba(255,255,255,0.12)',
            backdropFilter: 'blur(20px)',
          }}
        >
          {options.map(option => (
            <button
              key={option.value}
              type="button"
              onClick={e => { e.stopPropagation(); onChange(option.value); setOpen(false) }}
              className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-white/[0.07] transition-colors"
            >
              <span className={cn(option.badge, 'inline-block px-2 py-0.5 rounded-md text-xs font-medium')}>
                {option.value}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

interface TasksClientProps {
  tasks: any[]
  leads: { id: string; business_name: string }[]
  users: { id: string; name: string }[]
  currentUserId: string
  isAdmin: boolean
}

export function TasksClient({ tasks, leads, users, currentUserId, isAdmin }: TasksClientProps) {
  const [allTasks, setAllTasks] = useState<BoardTask[]>(() => tasks.map(flattenTask))
  const [scope, setScope] = useState<'mine' | 'all'>('mine')
  const [groupBy, setGroupBy] = useState<GroupBy>('status')
  const [search, setSearch] = useState('')
  const [showDone, setShowDone] = useState(false)
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<BoardTask | null>(null)
  const [error, setError] = useState('')

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase()
    return allTasks
      .filter(t => (isAdmin && scope === 'all') || t.assignees.some(a => a.id === currentUserId))
      .filter(t => showDone || t.status !== 'Done')
      .filter(t =>
        !term ||
        t.title.toLowerCase().includes(term) ||
        (t.lead?.business_name || '').toLowerCase().includes(term) ||
        t.assignees.some(a => a.name.toLowerCase().includes(term)),
      )
  }, [allTasks, scope, isAdmin, currentUserId, showDone, search])

  // ── Grouping ──────────────────────────────────────────────────────────────
  const groups = useMemo(() => {
    // Returns every group a task belongs in, not just one. Grouping by person
    // is the case that needs it: a task on Doug and Hardip belongs under both
    // of them, and showing it under only the first would hide the second
    // assignee in the one view organised around who is doing the work.
    const keysFor = (t: BoardTask): string[] => {
      switch (groupBy) {
        case 'due':      return [dueBucket(t.due_date, t.status)]
        case 'priority': return [t.priority]
        case 'assignee': return t.assignees.length ? t.assignees.map(a => a.name) : ['Unassigned']
        default:         return [t.status]
      }
    }

    const order =
      groupBy === 'status'   ? TASK_STATUSES.map(s => s.value) :
      groupBy === 'priority' ? TASK_PRIORITIES.map(p => p.value) :
      groupBy === 'due'      ? [...DUE_BUCKETS] :
      [...new Set(allTasks.flatMap(t => (t.assignees.length ? t.assignees.map(a => a.name) : ['Unassigned'])))].sort()

    const buckets = new Map<string, BoardTask[]>(order.map(k => [k, []]))
    for (const task of visible) {
      for (const key of keysFor(task)) {
        if (!buckets.has(key)) buckets.set(key, [])
        buckets.get(key)!.push(task)
      }
    }

    for (const list of buckets.values()) {
      list.sort((a, b) => {
        const rank = priorityRank(a.priority) - priorityRank(b.priority)
        if (groupBy === 'priority' || rank === 0) {
          return new Date(a.due_date).getTime() - new Date(b.due_date).getTime()
        }
        return rank
      })
    }

    return [...buckets.entries()].filter(([, list]) => list.length > 0)
  }, [visible, groupBy, allTasks])

  // ── Mutations ─────────────────────────────────────────────────────────────
  // Applied locally first: a board where a status pill takes a round-trip to
  // change feels broken. The previous value is restored if the save fails.
  const patchTask = async (task: BoardTask, changes: Partial<BoardTask>) => {
    const previous = allTasks
    setAllTasks(prev => prev.map(t => (t.id === task.id ? { ...t, ...changes } : t)))
    setError('')
    try {
      const res = await fetch(`/api/tasks/${task.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(changes),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error || 'Could not save the change')
      setAllTasks(prev => prev.map(t => (t.id === task.id ? flattenTask(json) : t)))
    } catch (err) {
      setAllTasks(previous)
      setError(err instanceof Error ? err.message : 'Could not save the change')
    }
  }

  const deleteTask = async (task: BoardTask) => {
    if (!confirm(`Delete "${task.title}"? This cannot be undone.`)) return
    const previous = allTasks
    setAllTasks(prev => prev.filter(t => t.id !== task.id))
    try {
      const res = await fetch(`/api/tasks/${task.id}`, { method: 'DELETE' })
      if (!res.ok) throw new Error((await res.json())?.error || 'Could not delete the task')
    } catch (err) {
      setAllTasks(previous)
      setError(err instanceof Error ? err.message : 'Could not delete the task')
    }
  }

  const handleSaved = (raw: any) => {
    const saved = flattenTask(raw)
    setAllTasks(prev =>
      prev.some(t => t.id === saved.id)
        ? prev.map(t => (t.id === saved.id ? saved : t))
        : [saved, ...prev],
    )
  }

  const openNew = () => { setEditing(null); setModalOpen(true) }
  const openEdit = (task: BoardTask) => { setEditing(task); setModalOpen(true) }

  const openCount = visible.filter(t => t.status !== 'Done').length

  const controlClass =
    'h-9 rounded-xl px-3 text-sm bg-white/[0.04] border border-white/[0.08] text-[var(--text-primary)] focus:outline-none focus:border-purple-500/50'

  return (
    <>
      <PageHeader
        title="Tasks"
        subtitle={`${openCount} open${showDone ? ` · ${visible.length - openCount} done` : ''}`}
        actions={<Button variant="primary" icon={<Plus size={14} />} onClick={openNew}>New task</Button>}
      />

      {/* Controls */}
      <GlassCard animate={false} className="p-3 mb-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[180px]">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search tasks, leads, people…"
              className={cn(controlClass, 'w-full pl-9')}
            />
          </div>

          <select
            value={groupBy}
            onChange={e => setGroupBy(e.target.value as GroupBy)}
            className={controlClass}
            style={{ background: 'var(--bg-secondary)', cursor: 'pointer', appearance: 'auto' }}
            aria-label="Group tasks by"
          >
            <option value="status">Group by status</option>
            <option value="due">Group by due date</option>
            <option value="priority">Group by priority</option>
            <option value="assignee">Group by person</option>
          </select>

          {isAdmin && (
            <div className="flex rounded-xl border border-white/[0.08] overflow-hidden text-sm">
              {(['mine', 'all'] as const).map(s => (
                <button
                  key={s}
                  onClick={() => setScope(s)}
                  className={cn(
                    'px-3 h-9 transition-colors',
                    scope === s ? 'bg-purple-500/20 text-white' : 'text-[var(--text-secondary)] hover:bg-white/[0.04]',
                  )}
                >
                  {s === 'mine' ? 'Mine' : 'Everyone'}
                </button>
              ))}
            </div>
          )}

          <button
            onClick={() => setShowDone(d => !d)}
            className={cn(
              'px-3 h-9 rounded-xl border text-sm transition-colors',
              showDone
                ? 'border-purple-500/40 bg-purple-500/15 text-white'
                : 'border-white/[0.08] text-[var(--text-secondary)] hover:bg-white/[0.04]',
            )}
          >
            {showDone ? 'Hiding nothing' : 'Show done'}
          </button>
        </div>
      </GlassCard>

      {error && (
        <div className="mb-4 p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-sm text-red-400">
          {error}
        </div>
      )}

      {groups.length === 0 ? (
        <GlassCard className="text-center py-16">
          <ListTodo size={40} className="mx-auto mb-3 opacity-30 text-purple-400" />
          <p className="text-white font-medium mb-1">Nothing here</p>
          <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
            {search ? 'No task matches that search.' : 'Create a task to get started.'}
          </p>
        </GlassCard>
      ) : (
        <div className="space-y-4">
          {groups.map(([groupName, list]) => {
            const isCollapsed = collapsed[groupName]
            const accent =
              groupBy === 'status' ? statusStyle(groupName).dot :
              groupBy === 'priority' ? undefined :
              groupName === 'Overdue' ? '#f87171' :
              groupName === 'Today' ? '#fbbf24' : undefined

            return (
              <div key={groupName}>
                <button
                  onClick={() => setCollapsed(c => ({ ...c, [groupName]: !c[groupName] }))}
                  className="flex items-center gap-2 mb-2 group"
                >
                  {isCollapsed
                    ? <ChevronRight size={14} className="text-[var(--text-muted)]" />
                    : <ChevronDown size={14} className="text-[var(--text-muted)]" />}
                  {accent && <span className="w-2 h-2 rounded-full" style={{ background: accent }} />}
                  <span className="text-sm font-semibold text-white group-hover:text-purple-300 transition-colors">
                    {groupName}
                  </span>
                  <span className="text-xs" style={{ color: 'var(--text-muted)' }}>{list.length}</span>
                </button>

                {!isCollapsed && (
                  <GlassCard animate={false} className="p-0 overflow-visible">
                    {/* Column headings, desktop only — on a phone each row
                        reads as a card and labels would just add noise. */}
                    <div
                      className="hidden lg:grid gap-3 px-4 py-2 text-[11px] uppercase tracking-wider border-b border-white/[0.06]"
                      style={{ gridTemplateColumns: '1fr 150px 110px 110px 120px 60px', color: 'var(--text-muted)' }}
                    >
                      <span>Task</span><span>Status</span><span>Priority</span>
                      <span>People</span><span>Due</span><span />
                    </div>

                    {list.map(task => {
                      const done = task.checklist.filter(i => i.done).length
                      const overdue = dueBucket(task.due_date, task.status) === 'Overdue'
                      const today = dueBucket(task.due_date, task.status) === 'Today'

                      return (
                        <motion.div
                          key={task.id}
                          layout
                          onClick={() => openEdit(task)}
                          className="grid gap-3 px-4 py-3 border-b border-white/[0.04] last:border-0 hover:bg-white/[0.02] transition-colors cursor-pointer items-center grid-cols-1 lg:grid-cols-[1fr_150px_110px_110px_120px_60px]"
                        >
                          {/* Title */}
                          <div className="min-w-0">
                            <div className={cn('text-sm font-medium truncate', task.status === 'Done' ? 'line-through text-[var(--text-muted)]' : 'text-white')}>
                              {task.title}
                            </div>
                            <div className="flex items-center gap-2 mt-0.5 text-xs" style={{ color: 'var(--text-muted)' }}>
                              <span>{task.type}</span>
                              {task.lead?.business_name && <><span>·</span><span className="truncate">{task.lead.business_name}</span></>}
                              {task.checklist.length > 0 && (
                                <><span>·</span>
                                  <span className="inline-flex items-center gap-1">
                                    <CheckSquare size={10} />{done}/{task.checklist.length}
                                  </span>
                                </>
                              )}
                            </div>
                          </div>

                          {/* Inline pills — stacked inline on mobile, columns on desktop */}
                          <div className="flex items-center gap-2 lg:block">
                            <PillPicker
                              value={task.status}
                              options={TASK_STATUSES.map(s => ({ value: s.value, badge: s.badge }))}
                              onChange={next => patchTask(task, { status: next })}
                            />
                            <div className="lg:hidden">
                              <PillPicker
                                value={task.priority}
                                options={TASK_PRIORITIES.map(p => ({ value: p.value, badge: p.badge }))}
                                onChange={next => patchTask(task, { priority: next })}
                              />
                            </div>
                          </div>

                          <div className="hidden lg:block">
                            <PillPicker
                              value={task.priority}
                              options={TASK_PRIORITIES.map(p => ({ value: p.value, badge: p.badge }))}
                              onChange={next => patchTask(task, { priority: next })}
                            />
                          </div>

                          <div onClick={e => e.stopPropagation()}>
                            <AvatarStack people={task.assignees} />
                          </div>

                          <div
                            className={cn(
                              'text-xs tabular-nums',
                              overdue ? 'text-red-400 font-semibold' : today ? 'text-amber-300 font-semibold' : '',
                            )}
                            style={overdue || today ? undefined : { color: 'var(--text-secondary)' }}
                          >
                            {formatDueDate(task.due_date)}
                          </div>

                          <div className="flex items-center gap-1 justify-start lg:justify-end" onClick={e => e.stopPropagation()}>
                            <button
                              onClick={() => openEdit(task)}
                              className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-white hover:bg-white/[0.06] transition-colors"
                              aria-label="Edit task"
                            >
                              <Pencil size={13} />
                            </button>
                            <button
                              onClick={() => deleteTask(task)}
                              className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-red-400 hover:bg-white/[0.06] transition-colors"
                              aria-label="Delete task"
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </motion.div>
                      )
                    })}
                  </GlassCard>
                )}
              </div>
            )
          })}
        </div>
      )}

      <TaskModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        task={editing}
        leads={leads}
        users={users}
        currentUserId={currentUserId}
        onSaved={handleSaved}
      />
    </>
  )
}
