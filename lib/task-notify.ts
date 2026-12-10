import { createClient } from '@supabase/supabase-js'
import { createSmtpTransport } from '@/lib/mailer'

/**
 * Tell people a task has landed on them.
 *
 * Uses the service role because it reads other users' email addresses and SMTP
 * settings, which RLS rightly hides from the person doing the assigning.
 *
 * Never throws: a task that saved correctly must not be reported as failed
 * because a mail server was briefly unreachable. Failures are logged and the
 * count of messages actually sent is returned.
 */
export async function notifyTaskAssignees(params: {
  assigneeIds: string[]
  actorId: string
  taskId: string
  title: string
  type: string
  dueDate: string
  priority?: string
  leadId?: string | null
  /** Wording differs for a task you have just been added to vs. a brand new one. */
  reason: 'created' | 'added'
}): Promise<number> {
  const { assigneeIds, actorId, title, type, dueDate, priority, leadId, reason } = params

  // Nobody needs an email about a task they just assigned to themselves.
  const recipients = assigneeIds.filter(id => id && id !== actorId)
  if (recipients.length === 0) return 0

  try {
    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL || '',
      process.env.SUPABASE_SERVICE_ROLE_KEY || '',
      { auth: { persistSession: false } },
    )

    const { data: users } = await supabase
      .from('users')
      .select('id, name, email')
      .in('id', recipients)

    const withEmail = (users ?? []).filter(u => u.email)
    if (withEmail.length === 0) return 0

    const { data: actor } = await supabase
      .from('users').select('name').eq('id', actorId).single()

    const { data: lead } = leadId
      ? await supabase.from('leads').select('business_name').eq('id', leadId).single()
      : { data: null }

    const { data: adminUsers } = await supabase
      .from('users')
      .select('smtp_host, smtp_port, smtp_user, smtp_pass, smtp_ssl, role')
      .in('role', ['owner', 'vp_operations'])

    const smtpConfig = adminUsers?.find(u => u.smtp_host && u.smtp_user && u.smtp_pass)
    if (!smtpConfig) {
      console.warn('[Task Notify] No admin account has SMTP configured')
      return 0
    }

    const transporter = createSmtpTransport(smtpConfig)
    const due = new Date(dueDate).toLocaleDateString()
    const headline = reason === 'created' ? 'New Task Assigned to You' : 'You Were Added to a Task'

    let sent = 0
    for (const recipient of withEmail) {
      const body = `
        <h2>${headline}</h2>
        <p>Hi ${recipient.name},</p>
        <p><strong>${actor?.name || 'Someone'}</strong> ${reason === 'created' ? 'assigned you a new task' : 'added you to a task'}:</p>
        <div style="background:#f5f5f5;padding:15px;border-radius:6px;margin:15px 0;">
          <p><strong>${title}</strong></p>
          <p><strong>Type:</strong> ${type}</p>
          ${priority ? `<p><strong>Priority:</strong> ${priority}</p>` : ''}
          ${lead?.business_name ? `<p><strong>Lead:</strong> ${lead.business_name}</p>` : ''}
          <p><strong>Due:</strong> ${due}</p>
        </div>
        <p><a href="${process.env.NEXT_PUBLIC_APP_URL}/tasks" style="display:inline-block;padding:10px 20px;background-color:#7c3aed;color:white;text-decoration:none;border-radius:6px;">View Task</a></p>
        <p style="font-size:12px;color:#999;margin-top:20px;">This is an automated notification from the CRM system.</p>
      `
      try {
        await transporter.sendMail({
          from: smtpConfig.smtp_user,
          to: recipient.email,
          subject: `${reason === 'created' ? 'New Task' : 'Added to Task'}: ${title}`,
          html: body,
        })
        sent++
      } catch (err) {
        // One bad address must not stop the rest of the team being told.
        console.error(`[Task Notify] Failed to email ${recipient.email}:`, err)
      }
    }
    return sent
  } catch (err) {
    console.error('[Task Notify] Notification failed:', err)
    return 0
  }
}
