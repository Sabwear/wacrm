import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { authenticateBridgeRequest } from '@/lib/whatsapp/bridge'
import { processStatusUpdate } from '@/lib/whatsapp/inbound-processor'

/**
 * POST /api/whatsapp/bridge/ack
 *
 * Called by a bridge script after attempting to deliver a queued outbox item.
 * - Updates `whatsapp_bridge_outbox` (`sent` or `failed`)
 * - If `external_message_id` is supplied (the real WhatsApp stanza id from
 *   Baileys/WAHA), swaps `messages.message_id` and
 *   `broadcast_recipients.whatsapp_message_id` so subsequent delivery/read
 *   receipts and customer reactions match seamlessly.
 * - If `status === 'failed'`, updates CRM message & broadcast error state.
 */
export async function POST(request: Request) {
  try {
    const db = supabaseAdmin()
    const config = await authenticateBridgeRequest(db, request)
    if (!config) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body = (await request.json().catch(() => null)) as {
      outbox_id?: string
      wa_message_id?: string
      status?: 'sent' | 'failed'
      external_message_id?: string
      error?: string
    } | null

    if (!body || (body.status !== 'sent' && body.status !== 'failed')) {
      return NextResponse.json(
        { error: 'status ("sent" | "failed") is required' },
        { status: 400 },
      )
    }

    const nowIso = new Date().toISOString()
    await db
      .from('whatsapp_config')
      .update({ bridge_last_seen_at: nowIso })
      .eq('id', config.id)

    let outboxQuery = db
      .from('whatsapp_bridge_outbox')
      .select('id, wa_message_id, to_target, message_type')
      .eq('account_id', config.account_id)

    if (body.outbox_id) {
      outboxQuery = outboxQuery.eq('id', body.outbox_id)
    } else if (body.wa_message_id) {
      outboxQuery = outboxQuery.eq('wa_message_id', body.wa_message_id)
    } else {
      return NextResponse.json(
        { error: 'outbox_id or wa_message_id is required' },
        { status: 400 },
      )
    }

    const { data: outboxRow } = await outboxQuery.maybeSingle()
    const originalWaId = body.wa_message_id || outboxRow?.wa_message_id || ''

    if (outboxRow) {
      await db
        .from('whatsapp_bridge_outbox')
        .update({
          status: body.status,
          completed_at: nowIso,
          error_message:
            body.status === 'failed'
              ? (body.error?.slice(0, 500) || 'Bridge delivery failed')
              : null,
        })
        .eq('id', outboxRow.id)
        .eq('account_id', config.account_id)
    }

    const externalId =
      typeof body.external_message_id === 'string' &&
      body.external_message_id.trim()
        ? body.external_message_id.trim()
        : null

    if (body.status === 'sent' && externalId && originalWaId && externalId !== originalWaId) {
      // Swap synthetic bridge_<uuid> id for the real WhatsApp stanza id
      // (scoped to this account's conversations & broadcasts).
      const { data: convRows } = await db
        .from('conversations')
        .select('id')
        .eq('account_id', config.account_id)

      const convIds = (convRows ?? []).map((r: { id: string }) => r.id)
      if (convIds.length > 0) {
        await db
          .from('messages')
          .update({ message_id: externalId })
          .eq('message_id', originalWaId)
          .in('conversation_id', convIds)
      }

      const { data: bcRows } = await db
        .from('broadcasts')
        .select('id')
        .eq('account_id', config.account_id)

      const bcIds = (bcRows ?? []).map((r: { id: string }) => r.id)
      if (bcIds.length > 0) {
        await db
          .from('broadcast_recipients')
          .update({ whatsapp_message_id: externalId })
          .eq('whatsapp_message_id', originalWaId)
          .in('broadcast_id', bcIds)
      }
    }

    if (body.status === 'failed' && originalWaId) {
      await processStatusUpdate(
        db,
        {
          id: originalWaId,
          status: 'failed',
          timestamp: String(Math.floor(Date.now() / 1000)),
          recipient_id: outboxRow?.to_target || '',
          errors: [
            {
              code: 0,
              title: 'Bridge delivery failed',
              error_data: {
                details: body.error || 'Failed while sending via WhatsApp bridge',
              },
            },
          ],
        },
        config.account_id,
      )
    }

    return NextResponse.json({
      ok: true,
      wa_message_id: externalId || originalWaId,
      status: body.status,
    })
  } catch (err) {
    console.error('[bridge/ack POST] error:', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
