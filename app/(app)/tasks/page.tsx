export const dynamic = 'force-dynamic'

import { createServerSupabaseClient } from '@/lib/supabase-server'
import { TasksClient } from '@/components/tasks/TasksClient'

const TASK_SELECT =
  '*, lead:leads(id, business_name), assignees:task_assignees(user:users(id, name)), checklist:task_checklist_items(id, content, done, position)'

export default async function TasksPage() {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()

  const { data: profile } = await supabase
    .from('users')
    .select('role')
    .eq('id', user!.id)
    .single()

  const isAdmin = profile?.role === 'owner' || profile?.role === 'vp_operations'

  // No assignee filter here on purpose. Migration 041's policy already limits a
  // rep to tasks they are on or created, and an admin is meant to see all of
  // them — the board's Mine / Everyone toggle narrows it from there. Filtering
  // in the query as well would mean a task's other assignees were dropped from
  // the embed, and the row would claim to be assigned to one person.
  const { data: tasks } = await supabase
    .from('tasks')
    .select(TASK_SELECT)
    .order('due_date', { ascending: true })

  const { data: leads } = await supabase
    .from('leads')
    .select('id, business_name')
    .order('business_name')

  const { data: users } = await supabase
    .from('users')
    .select('id, name')
    .order('name')

  return (
    <TasksClient
      tasks={tasks || []}
      leads={leads || []}
      users={users || []}
      currentUserId={user!.id}
      isAdmin={isAdmin}
    />
  )
}
