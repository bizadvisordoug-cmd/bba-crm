'use client'

import { useEffect, useState } from 'react'
import { Check, Plus, Trash2, X } from 'lucide-react'
import { Modal } from '@/components/ui/Modal'
import { Button } from '@/components/ui/Button'
import { Input, Select, Textarea } from '@/components/ui/Input'
import { Avatar } from '@/components/ui/Avatar'
import { createClient } from '@/lib/supabase'
import { describeError } from '@/lib/supabase-errors'
import { cn } from '@/lib/utils'
import { TASK_STATUSES, TASK_PRIORITIES, TASK_TYPES } from '@/lib/tasks'
import type { BoardTask, ChecklistItem } from '@/components/tasks/TasksClient'

interface TaskModalProps {
  open: boolean
  onClose: () => void
  /** null means "create a new task". */
  task: BoardTask | null
  leads: { id: string; business_name: string }[]
  users: { id: string; name: string }[]
  currentUserId: string
  onSaved: (task: BoardTask) => void
}

/** YYYY-MM-DD for a date input, without the timezone shift toISOString causes. */
function toDateInput(value: string | null | undefined): string {
  if (!value) return ''
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return ''
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function TaskModal({ open, onClose, task, leads, users, currentUserId, onSaved }: TaskModalProps) {
  const isEdit = !!task

  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [leadId, setLeadId] = useState('')
  const [type, setType] = useState<string>('Follow Up')
  const [dueDate, setDueDate] = useState('')
  const [status, setStatus] = useState<string>('Not started')
  const [priority, setPriority] = useState<string>('Medium')
  const [assigneeIds, setAssigneeIds] = useState<string[]>([])

  const [checklist, setChecklist] = useState<ChecklistItem[]>([])
  const [newItem, setNewItem] = useState('')
  const [draftChecklist, setDraftChecklist] = useState<string[]>([])

  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open) return
    setError('')
    setNewItem('')
    if (task) {
      setTitle(task.title)
      setDescription(task.description || '')
      setLeadId(task.lead_id || '')
      setType(task.type)
      setDueDate(toDateInput(task.due_date))
      setStatus(task.status)
      setPriority(task.priority)
      setAssigneeIds(task.assignees.map(a => a.id))
      setChecklist([...task.checklist].sort((a, b) => a.position - b.position))
      setDraftChecklist([])
    } else {
      setTitle('')
      setDescription('')
      setLeadId('')
      setType('Follow Up')
      setDueDate(toDateInput(new Date().toISOString()))
      setStatus('Not started')
      setPriority('Medium')
      // A new task defaults to you: the common case is noting your own work,
      // and a task with nobody on it is invisible to every rep.
      setAssigneeIds([currentUserId])
      setChecklist([])
      setDraftChecklist([])
    }
  }, [open, task, currentUserId])

  const toggleAssignee = (id: string) => {
    setAssigneeIds(prev => (prev.includes(id) ? prev.filter(a => a !== id) : [...prev, id]))
  }

  // ── Checklist ─────────────────────────────────────────────────────────────
  // On an existing task these write straight through: the rows are RLS-covered
  // and ticking an item should not wait for the rest of the form to be saved.
  // On a new task there is no id to attach them to yet, so they are held and
  // sent with the create.
  const addChecklistItem = async () => {
    const content = newItem.trim()
    if (!content) return
    setNewItem('')

    if (!task) {
      setDraftChecklist(prev => [...prev, content])
      return
    }
    const supabase = createClient()
    const { data, error: err } = await supabase
      .from('task_checklist_items')
      .insert({ task_id: task.id, content, position: checklist.length })
      .select('id, content, done, position')
      .single()
    if (err) { setError(describeError(err, 'Could not add the checklist item')); return }
    setChecklist(prev => [...prev, data as ChecklistItem])
  }

  const toggleChecklistItem = async (item: ChecklistItem) => {
    setChecklist(prev => prev.map(i => (i.id === item.id ? { ...i, done: !i.done } : i)))
    const supabase = createClient()
    const { error: err } = await supabase
      .from('task_checklist_items').update({ done: !item.done }).eq('id', item.id)
    if (err) {
      setChecklist(prev => prev.map(i => (i.id === item.id ? { ...i, done: item.done } : i)))
      setError(describeError(err, 'Could not update the checklist item'))
    }
  }

  const removeChecklistItem = async (item: ChecklistItem) => {
    const previous = checklist
    setChecklist(prev => prev.filter(i => i.id !== item.id))
    const supabase = createClient()
    const { error: err } = await supabase.from('task_checklist_items').delete().eq('id', item.id)
    if (err) { setChecklist(previous); setError(describeError(err, 'Could not remove the item')) }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!title.trim() || !dueDate) return
    if (assigneeIds.length === 0) { setError('Assign the task to at least one person'); return }

    setSaving(true)
    setError('')
    try {
      const payload = {
        title: title.trim(),
        description: description.trim(),
        lead_id: leadId || null,
        type,
        due_date: new Date(`${dueDate}T12:00:00`).toISOString(),
        status,
        priority,
        assignee_ids: assigneeIds,
        ...(isEdit ? {} : { checklist: draftChecklist }),
      }

      const res = await fetch(isEdit ? `/api/tasks/${task!.id}` : '/api/tasks', {
        method: isEdit ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error || 'Could not save the task')

      onSaved(json)
      onClose()
    } catch (err) {
      setError(describeError(err, 'Could not save the task'))
    } finally {
      setSaving(false)
    }
  }

  const items = task ? checklist : draftChecklist.map((content, i) => ({ id: `draft-${i}`, content, done: false, position: i }))

  return (
    <Modal open={open} onClose={onClose} title={isEdit ? 'Edit task' : 'New task'} size="lg">
      <form onSubmit={handleSubmit} className="space-y-5">
        <Input
          label="Title"
          value={title}
          onChange={e => setTitle(e.target.value)}
          placeholder="What needs doing?"
          autoFocus
          required
        />

        <Textarea
          label="Description"
          value={description}
          onChange={e => setDescription(e.target.value)}
          placeholder="Context, links, what 'done' looks like…"
          className="min-h-[80px]"
        />

        {/* Status and priority, as the pills they appear as on the board */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="text-xs font-medium block mb-1.5" style={{ color: 'var(--text-secondary)' }}>Status</label>
            <div className="flex flex-wrap gap-1.5">
              {TASK_STATUSES.map(s => (
                <button
                  key={s.value}
                  type="button"
                  onClick={() => setStatus(s.value)}
                  className={cn(
                    'px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-all',
                    status === s.value
                      ? `${s.badge} ring-1 ring-white/25`
                      : 'border-white/[0.08] bg-white/[0.03] text-[var(--text-secondary)] hover:bg-white/[0.06]',
                  )}
                >
                  {s.value}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label className="text-xs font-medium block mb-1.5" style={{ color: 'var(--text-secondary)' }}>Priority</label>
            <div className="flex flex-wrap gap-1.5">
              {TASK_PRIORITIES.map(p => (
                <button
                  key={p.value}
                  type="button"
                  onClick={() => setPriority(p.value)}
                  className={cn(
                    'px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-all',
                    priority === p.value
                      ? `${p.badge} ring-1 ring-white/25`
                      : 'border-white/[0.08] bg-white/[0.03] text-[var(--text-secondary)] hover:bg-white/[0.06]',
                  )}
                >
                  {p.value}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Assignees */}
        <div>
          <label className="text-xs font-medium block mb-1.5" style={{ color: 'var(--text-secondary)' }}>
            Assigned to <span style={{ color: 'var(--text-muted)' }}>({assigneeIds.length} selected)</span>
          </label>
          <div className="flex flex-wrap gap-2">
            {users.map(u => {
              const on = assigneeIds.includes(u.id)
              return (
                <button
                  key={u.id}
                  type="button"
                  onClick={() => toggleAssignee(u.id)}
                  className={cn(
                    'flex items-center gap-2 pl-1.5 pr-3 py-1.5 rounded-full border text-sm transition-all min-h-9',
                    on
                      ? 'border-purple-500/60 bg-purple-500/15 text-white'
                      : 'border-white/[0.08] bg-white/[0.03] text-[var(--text-secondary)] hover:bg-white/[0.06]',
                  )}
                >
                  <Avatar name={u.name} size="xs" />
                  {u.name}
                  {on && <Check size={12} className="text-purple-300" />}
                </button>
              )
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <Select
            label="Type"
            value={type}
            onChange={e => setType(e.target.value)}
            options={TASK_TYPES.map(t => ({ value: t, label: t }))}
          />
          <Input
            label="Due date"
            type="date"
            value={dueDate}
            onChange={e => setDueDate(e.target.value)}
            required
          />
          <Select
            label="Lead (optional)"
            value={leadId}
            onChange={e => setLeadId(e.target.value)}
            options={[{ value: '', label: 'No lead' }, ...leads.map(l => ({ value: l.id, label: l.business_name }))]}
          />
        </div>

        {/* Checklist */}
        <div>
          <label className="text-xs font-medium block mb-1.5" style={{ color: 'var(--text-secondary)' }}>
            Checklist{' '}
            {items.length > 0 && (
              <span style={{ color: 'var(--text-muted)' }}>
                ({items.filter(i => i.done).length}/{items.length})
              </span>
            )}
          </label>
          <div className="space-y-1.5">
            {items.map(item => (
              <div key={item.id} className="flex items-center gap-2 group">
                <button
                  type="button"
                  disabled={!task}
                  onClick={() => task && toggleChecklistItem(item as ChecklistItem)}
                  className={cn(
                    'w-4 h-4 rounded border flex items-center justify-center flex-shrink-0 transition-colors',
                    item.done
                      ? 'bg-emerald-500/30 border-emerald-400/50'
                      : 'border-white/20 hover:border-white/40',
                    !task && 'cursor-default',
                  )}
                >
                  {item.done && <Check size={10} className="text-emerald-300" />}
                </button>
                <span
                  className={cn('text-sm flex-1', item.done && 'line-through')}
                  style={{ color: item.done ? 'var(--text-muted)' : 'var(--text-secondary)' }}
                >
                  {item.content}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    task
                      ? removeChecklistItem(item as ChecklistItem)
                      : setDraftChecklist(prev => prev.filter((_, i) => `draft-${i}` !== item.id))
                  }
                  className="opacity-0 group-hover:opacity-100 text-red-400 hover:text-red-300 transition-opacity p-1"
                  aria-label="Remove item"
                >
                  <Trash2 size={12} />
                </button>
              </div>
            ))}
            <div className="flex gap-2">
              <input
                value={newItem}
                onChange={e => setNewItem(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter') { e.preventDefault(); addChecklistItem() }
                }}
                placeholder="Add an item and press Enter"
                className="h-9 flex-1 rounded-xl px-3 text-sm bg-white/[0.04] border border-white/[0.08] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-purple-500/50"
              />
              <Button type="button" variant="secondary" size="sm" icon={<Plus size={13} />} onClick={addChecklistItem}>
                Add
              </Button>
            </div>
          </div>
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-sm text-red-400">{error}</div>
        )}

        <div className="flex gap-2 justify-end">
          <Button type="button" variant="ghost" icon={<X size={14} />} onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" loading={saving} disabled={!title.trim() || !dueDate}>
            {isEdit ? 'Save changes' : 'Create task'}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
