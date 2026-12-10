import { createServerSupabaseClient } from '@/lib/supabase-server'
import { NextRequest, NextResponse } from 'next/server'
import { notifyTaskAssignees } from '@/lib/task-notify'

const TASK_SELECT =
  '*, lead:leads(id, business_name), assignees:task_assignees(user:users(id, name)), checklist:task_checklist_items(id, content, done, position)'

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params
    const supabase = await createServerSupabaseClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const body = await request.json()
    const {
      completed, lead_id, title, type, due_date,
      status, priority, description, assignee_ids,
    } = body

    const updateData: Record<string, unknown> = {}
    // completed and status are kept in step by a trigger (migration 041), so
    // whichever one the board sends is enough.
    if (completed !== undefined) updateData.completed = completed
    if (status !== undefined) updateData.status = status
    if (priority !== undefined) updateData.priority = priority
    if (description !== undefined) updateData.description = description || null
    if (lead_id !== undefined) updateData.lead_id = lead_id || null
    if (title) updateData.title = title
    if (type) updateData.type = type
    if (due_date) updateData.due_date = due_date

    if (Object.keys(updateData).length > 0) {
      const { error } = await supabase.from('tasks').update(updateData).eq('id', id)
      if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    }

    // ── Assignees ───────────────────────────────────────────────────────────
    let addedIds: string[] = []
    if (Array.isArray(assignee_ids)) {
      const wanted = [...new Set(assignee_ids as string[])].filter(Boolean)
      if (wanted.length === 0) {
        return NextResponse.json({ error: 'A task needs at least one assignee' }, { status: 400 })
      }

      const { data: current } = await supabase
        .from('task_assignees').select('user_id').eq('task_id', id)
      const currentIds = (current ?? []).map(r => r.user_id as string)

      addedIds = wanted.filter(uid => !currentIds.includes(uid))
      const removedIds = currentIds.filter(uid => !wanted.includes(uid))

      // Diffed rather than delete-all-then-insert: a wholesale replace would
      // briefly leave the task with nobody on it, and the RLS policy keys off
      // the assignee list — a rep would lose the row mid-save.
      if (removedIds.length > 0) {
        const { error } = await supabase
          .from('task_assignees').delete().eq('task_id', id).in('user_id', removedIds)
        if (error) return NextResponse.json({ error: error.message }, { status: 500 })
      }
      if (addedIds.length > 0) {
        const { error } = await supabase
          .from('task_assignees').insert(addedIds.map(uid => ({ task_id: id, user_id: uid })))
        if (error) return NextResponse.json({ error: error.message }, { status: 500 })
      }
    }

    const { data: full, error: readError } = await supabase
      .from('tasks').select(TASK_SELECT).eq('id', id).single()
    if (readError) return NextResponse.json({ error: readError.message }, { status: 500 })

    if (addedIds.length > 0 && full) {
      await notifyTaskAssignees({
        assigneeIds: addedIds,
        actorId: user.id,
        taskId: id,
        title: full.title,
        type: full.type,
        dueDate: full.due_date,
        priority: full.priority,
        leadId: full.lead_id,
        reason: 'added',
      })
    }

    return NextResponse.json(full)
  } catch (error) {
    console.error('[Tasks] Update failed:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params
    const supabase = await createServerSupabaseClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    // task_assignees and task_checklist_items cascade with the task.
    const { error } = await supabase.from('tasks').delete().eq('id', id)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('[Tasks] Delete failed:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
