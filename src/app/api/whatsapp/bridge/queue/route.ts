import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { isBridgeOnline } from '@/lib/whatsapp/bridge'

/**
 * GET /api/whatsapp/bridge/queue
 *
 * Dashboard-authenticated inspector for `whatsapp_bridge_outbox` so users
 * can monitor queued, sent, and failed bot deliveries in Settings.
 */
export async function GET() {
  try {
    const { accountId } = await requireRole('agent')
    const db = supabaseAdmin()

    const [
      { data: config },
      { data: items, error: itemsErr },
      pendingCount,
      claimedCount,
      sentCount,
      failedCount,
    ] = await Promise.all([
      db
        .from('whatsapp_config')
        .select('connection_mode, bridge_last_seen_at, bridge_label, bridge_url')
        .eq('account_id', accountId)
        .maybeSingle(),
      db
        .from('whatsapp_bridge_outbox')
        .select('id, wa_message_id, to_target, message_type, status, attempts, error_message, created_at, completed_at')
        .eq('account_id', accountId)
        .neq('message_type', 'typing')
        .order('created_at', { ascending: false })
        .limit(25),
      db
        .from('whatsapp_bridge_outbox')
        .select('id', { count: 'exact', head: true })
        .eq('account_id', accountId)
        .eq('status', 'pending'),
      db
        .from('whatsapp_bridge_outbox')
        .select('id', { count: 'exact', head: true })
        .eq('account_id', accountId)
        .eq('status', 'claimed'),
      db
        .from('whatsapp_bridge_outbox')
        .select('id', { count: 'exact', head: true })
        .eq('account_id', accountId)
        .eq('status', 'sent'),
      db
        .from('whatsapp_bridge_outbox')
        .select('id', { count: 'exact', head: true })
        .eq('account_id', accountId)
        .eq('status', 'failed'),
    ])

    if (itemsErr) {
      if (/PGRST204|PGRST205|42P01|42703|does not exist|Could not find/i.test(itemsErr.message)) {
        return NextResponse.json({
          migration_required: true,
          bridge_status: 'offline',
          last_seen_at: null,
          bridge_label: null,
          counts: { pending: 0, claimed: 0, sent: 0, failed: 0 },
          items: [],
        })
      }
      return NextResponse.json({ error: itemsErr.message }, { status: 500 })
    }

    return NextResponse.json({
      bridge_status: isBridgeOnline(config?.bridge_last_seen_at),
      last_seen_at: config?.bridge_last_seen_at ?? null,
      bridge_label: config?.bridge_label ?? null,
      counts: {
        pending: pendingCount.count ?? 0,
        claimed: claimedCount.count ?? 0,
        sent: sentCount.count ?? 0,
        failed: failedCount.count ?? 0,
      },
      items: items ?? [],
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/**
 * POST /api/whatsapp/bridge/queue
 *
 * Actions: `retry_failed`, `retry_one`, `clear_sent`.
 */
export async function POST(request: Request) {
  try {
    const { accountId } = await requireRole('agent')
    const db = supabaseAdmin()

    const body = (await request.json().catch(() => ({}))) as {
      action?: 'retry_failed' | 'retry_one' | 'clear_sent'
      id?: string
    }

    if (body.action === 'retry_one' && body.id) {
      await db
        .from('whatsapp_bridge_outbox')
        .update({
          status: 'pending',
          claimed_at: null,
          completed_at: null,
          error_message: null,
          attempts: 0,
        })
        .eq('id', body.id)
        .eq('account_id', accountId)
      return NextResponse.json({ ok: true })
    }

    if (body.action === 'retry_failed') {
      await db
        .from('whatsapp_bridge_outbox')
        .update({
          status: 'pending',
          claimed_at: null,
          completed_at: null,
          error_message: null,
          attempts: 0,
        })
        .eq('account_id', accountId)
        .in('status', ['failed', 'claimed'])
      return NextResponse.json({ ok: true })
    }

    if (body.action === 'clear_sent') {
      await db
        .from('whatsapp_bridge_outbox')
        .delete()
        .eq('account_id', accountId)
        .eq('status', 'sent')
      return NextResponse.json({ ok: true })
    }

    return NextResponse.json({ error: 'Unsupported action' }, { status: 400 })
  } catch (err) {
    return toErrorResponse(err)
  }
}
