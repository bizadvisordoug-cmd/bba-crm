import { NextRequest, NextResponse } from 'next/server'
import { createSmtpTransport } from '@/lib/mailer'
import { getRestrictedPosByUser, canSeePos } from '@/lib/lead-visibility'
import { createClient } from '@supabase/supabase-js'

export const runtime = 'nodejs'

export async function GET(req: NextRequest) {
  // Verify cron secret to prevent unauthorized calls
  const authHeader = req.headers.get('authorization')
  if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    // Service role, so the queries run without a session. This route used to
    // use the cookie-based client, but a cron request carries no cookies:
    // auth.uid() was NULL, every RLS policy matched nothing, and the job
    // quietly emailed no one. The POS restriction is applied in code below,
    // because the service role bypasses RLS by design.
    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL || '',
      process.env.SUPABASE_SERVICE_ROLE_KEY || '',
      { auth: { persistSession: false } }
    )

    // Get all users with enabled reminders
    const { data: reminders, error: remindersError } = await supabase
      .from('pipeline_reminder_settings')
      .select('user_id, pipeline_stage, reminder_days, enabled')
      .eq('enabled', true)

    if (remindersError) {
      console.error('[Pipeline Reminders] Settings query error:', remindersError)
      return NextResponse.json({ error: 'Failed to query reminder settings' }, { status: 500 })
    }

    if (!reminders || reminders.length === 0) {
      return NextResponse.json({ message: 'No reminders enabled' })
    }

    // Group by user
    const remindersByUser: Record<string, any[]> = {}
    for (const reminder of reminders) {
      if (!reminder.reminder_days || !reminder.user_id) continue
      if (!remindersByUser[reminder.user_id]) {
        remindersByUser[reminder.user_id] = []
      }
      remindersByUser[reminder.user_id].push(reminder)
    }

    // For each user, find their stale leads
    const emailsByUser: Record<string, { email: string; stageMap: Record<string, any[]> }> = {}

    // Read once for every recipient, and separately from the email address: a
    // missing column (migration 038 not applied yet) must not take the address
    // query down with it and silently skip everyone.
    const restrictedByUser = await getRestrictedPosByUser(
      supabase,
      Object.keys(remindersByUser)
    )

    for (const [userId, userReminders] of Object.entries(remindersByUser)) {
      // Get user email
      const { data: user, error: userError } = await supabase
        .from('users')
        .select('id, name, email')
        .eq('id', userId)
        .single()
      if (userError || !user?.email) continue

      const restricted = restrictedByUser[userId] ?? []

      const stageMap: Record<string, any[]> = {}

      for (const reminder of userReminders) {
        const thresholdDate = new Date()
        thresholdDate.setDate(thresholdDate.getDate() - reminder.reminder_days)

        // Find stale leads in this stage assigned to this user
        const { data: staleLeads } = await supabase
          .from('leads')
          .select('id, business_name, owner_name, pos_system')
          .eq('pipeline_stage', reminder.pipeline_stage)
          .eq('assigned_rep_id', userId)
          .lt('updated_at', thresholdDate.toISOString())
          .neq('pipeline_stage', 'Active Client')

        // Applied here as well as in RLS, so the restriction holds whichever
        // credentials this route ends up running under.
        const visible = (staleLeads ?? []).filter(l => canSeePos(l.pos_system, restricted))

        if (visible.length > 0) {
          stageMap[reminder.pipeline_stage] = visible
        }
      }

      // Only add user if they have stale leads
      if (Object.keys(stageMap).length > 0) {
        emailsByUser[userId] = {
          email: user.email,
          stageMap,
        }
      }
    }

    // Send emails to each user
    let emailsSent = 0

    // SMTP comes from an admin's saved settings, the same source the other
    // reminder jobs use. This route read SMTP_HOST/PORT/USER/PASS from the
    // environment instead, and nothing else in the app sets those, so it had
    // no host to connect to even once it found leads to report.
    const { data: adminUsers, error: adminError } = await supabase
      .from('users')
      .select('id, smtp_host, smtp_port, smtp_user, smtp_pass, smtp_ssl, name, role')
      .in('role', ['owner', 'vp_operations'])

    if (adminError) {
      console.error('[Pipeline Reminders] Admin query error:', adminError)
      return NextResponse.json({ error: 'Failed to get admin config' }, { status: 500 })
    }

    const smtpConfig = adminUsers?.find(u => u.smtp_host && u.smtp_user && u.smtp_pass)
    if (!smtpConfig) {
      console.warn('[Pipeline Reminders] No SMTP configured')
      return NextResponse.json({ error: 'SMTP not configured' }, { status: 500 })
    }

    const transporter = createSmtpTransport(smtpConfig)

    for (const { email, stageMap } of Object.values(emailsByUser)) {
      // Build email body
      let emailBody = `<h2>Pipeline Reminders — ${new Date().toLocaleDateString()}</h2><p>The following leads have been in their current stage for longer than your configured reminder threshold:</p>`

      for (const [stage, leads] of Object.entries(stageMap)) {
        emailBody += `<h3>${stage} (${leads.length} leads)</h3><ul>`
        for (const lead of leads) {
          const leadUrl = `${process.env.NEXT_PUBLIC_APP_URL}/crm?lead=${lead.id}`
          emailBody += `<li><a href="${leadUrl}">${lead.business_name} — ${lead.owner_name}</a></li>`
        }
        emailBody += `</ul>`
      }

      emailBody += `<p style="font-size: 12px; color: #999; margin-top: 20px;">This is an automated reminder. Update your reminder thresholds in <a href="${process.env.NEXT_PUBLIC_APP_URL}/settings?tab=pipeline-reminders">Settings</a>.</p>`

      try {
        await transporter.sendMail({
          from: smtpConfig.smtp_user,
          to: email,
          subject: `Pipeline Reminders — ${new Date().toLocaleDateString()}`,
          html: emailBody,
        })
        emailsSent++
      } catch (err) {
        console.error(`[Pipeline Reminders] Failed to send email to ${email}:`, err)
      }
    }

    return NextResponse.json({ success: true, emailsSent })
  } catch (err) {
    console.error('[Pipeline Reminders] Cron job failed:', err)
    return NextResponse.json({ error: String(err) }, { status: 500 })
  }
}
