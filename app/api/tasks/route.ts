import { createServerSupabaseClient } from '@/lib/supabase-server'
import { NextRequest, NextResponse } from 'next/server'
import { notifyTaskAssignees } from '@/lib/task-notify'

const TASK_SELECT =
  '*, lead:leads(id, business_name), assignees:task_assignees(user:users(id, name)), checklist:task_checklist_items(id, content, done, position)'

export async function POST(request: NextRequest) {
  try {
    const supabase = await createServerSupabaseClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const body = await request.json()
    const {
      lead_id, title, type, due_date,
      status, priority, description,
      assignee_ids = [],
      checklist = [],
    } = body

    // lead_id stays optional — a task can be a standalone to-do.
    if (!title || !type || !due_date) {
      return NextResponse.json({ error: 'Title, type and due date are required' }, { status: 400 })
    }
    if (!Array.isArray(assignee_ids) || assignee_ids.length === 0) {
      return NextResponse.json({ error: 'Assign the task to at least one person' }, { status: 400 })
    }

    const { data: task, error } = await supabase
      .from('tasks')
      .insert({
        lead_id: lead_id || null,
        title,
        type,
        due_date,
        status: status || 'Not started',
        priority: priority || 'Medium',
        description: description || null,
        created_by: user.id,
      })
      .select('id')
      .single()

    if (error) return NextResponse.json({ error: error.message }, { status: 500 })

    const unique = [...new Set(assignee_ids as string[])].filter(Boolean)
    const { error: assigneeError } = await supabase
      .from('task_assignees')
      .insert(unique.map(id => ({ task_id: task.id, user_id: id })))

    if (assigneeError) {
      // A task nobody is on is invisible to every rep and effectively lost, so
      // this is not something to shrug off — undo the task and report it.
      await supabase.from('tasks').delete().eq('id', task.id)
      return NextResponse.json({ error: `Could not assign the task: ${assigneeError.message}` }, { status: 500 })
    }

    const items = (checklist as string[]).map(c => c.trim()).filter(Boolean)
    if (items.length > 0) {
      const { error: checklistError } = await supabase
        .from('task_checklist_items')
        .insert(items.map((content, position) => ({ task_id: task.id, content, position })))
      // The task itself is fine; losing the checklist is not worth discarding it.
      if (checklistError) console.error('[Tasks] Checklist insert failed:', checklistError)
    }

    await notifyTaskAssignees({
      assigneeIds: unique,
      actorId: user.id,
      taskId: task.id,
      title, type, dueDate: due_date,
      priority: priority || 'Medium',
      leadId: lead_id || null,
      reason: 'created',
    })

    const { data: full } = await supabase.from('tasks').select(TASK_SELECT).eq('id', task.id).single()
    return NextResponse.json(full, { status: 201 })
  } catch (error) {
    console.error('[Tasks] Create failed:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
