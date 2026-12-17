import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { authenticateBridgeRequest } from '@/lib/whatsapp/bridge'

/**
 * GET /api/whatsapp/bridge/outbox
 *
 * Polled by a local or self-hosted bridge script (e.g. Baileys / WAHA).
 * Authenticates via `Authorization: Bearer <bridge_secret>` (or `X-Bridge-Secret`),
 * atomically claims up to `limit` pending outbound items, and stamps
 * `bridge_last_seen_at` so the dashboard shows live online status.
 */
export async function GET(request: Request) {
  try {
    const db = supabaseAdmin()
    const config = await authenticateBridgeRequest(db, request)
    if (!config) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const url = new URL(request.url)
    const rawLimit = Number.parseInt(url.searchParams.get('limit') || '20', 10)
    const limit = Number.isFinite(rawLimit)
      ? Math.min(Math.max(rawLimit, 1), 50)
      : 20

    const announcedPhone =
      url.searchParams.get('phone')?.trim() ||
      request.headers.get('x-bridge-phone')?.trim() ||
      ''

    const now = new Date()
    const nowIso = now.toISOString()

    // Stamp heartbeat (+ optionally populate phone label if announced)
    const cfgPatch: Record<string, unknown> = { bridge_last_seen_at: nowIso }
    if (announcedPhone && !config.bridge_label) {
      cfgPatch.bridge_label = announcedPhone
    }
    await db
      .from('whatsapp_config')
      .update(cfgPatch)
      .eq('id', config.id)

    // Recover stale claimed items (>60s old) so a crashed bot restarts cleanly
    const staleCutoff = new Date(now.getTime() - 60_000).toISOString()
    await db
      .from('whatsapp_bridge_outbox')
      .update({
        status: 'failed',
        completed_at: nowIso,
        error_message: 'Bridge delivery timed out after max attempts',
      })
      .eq('account_id', config.account_id)
      .eq('status', 'claimed')
      .lt('claimed_at', staleCutoff)
      .gte('attempts', 5)

    await db
      .from('whatsapp_bridge_outbox')
      .update({ status: 'pending', claimed_at: null })
      .eq('account_id', config.account_id)
      .eq('status', 'claimed')
      .lt('claimed_at', staleCutoff)
      .lt('attempts', 5)

    const { data: candidates, error: fetchErr } = await db
      .from('whatsapp_bridge_outbox')
      .select('id, wa_message_id, to_target, message_type, payload, attempts, created_at')
      .eq('account_id', config.account_id)
      .eq('status', 'pending')
      .order('created_at', { ascending: true })
      .limit(limit)

    if (fetchErr) {
      console.error('[bridge/outbox GET] fetch error:', fetchErr.message)
      return NextResponse.json({ error: 'Failed to read outbox' }, { status: 500 })
    }

    const claimedItems: Array<{
      id: string
      wa_message_id: string
      to: string
      type: string
      payload: Record<string, unknown>
      attempts: number
      created_at: string
    }> = []

    for (const row of candidates ?? []) {
      const { data: claimedRow } = await db
        .from('whatsapp_bridge_outbox')
        .update({
          status: 'claimed',
          claimed_at: nowIso,
          attempts: (row.attempts ?? 0) + 1,
        })
        .eq('id', row.id)
        .eq('account_id', config.account_id)
        .eq('status', 'pending')
        .select('id, wa_message_id, to_target, message_type, payload, attempts, created_at')
        .maybeSingle()

      if (claimedRow) {
        claimedItems.push({
          id: claimedRow.id,
          wa_message_id: claimedRow.wa_message_id,
          to: claimedRow.to_target,
          type: claimedRow.message_type,
          payload: (claimedRow.payload ?? {}) as Record<string, unknown>,
          attempts: claimedRow.attempts,
          created_at: claimedRow.created_at,
        })
      }
    }

    return NextResponse.json({
      items: claimedItems,
      server_time: nowIso,
    })
  } catch (err) {
    console.error('[bridge/outbox GET] error:', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

/**
 * POST /api/whatsapp/bridge/outbox
 *
 * Heartbeat / session-ready ping from a bridge script (updates
 * `bridge_last_seen_at` and optionally `bridge_label`).
 */
export async function POST(request: Request) {
  try {
    const db = supabaseAdmin()
    const config = await authenticateBridgeRequest(db, request)
    if (!config) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body = (await request.json().catch(() => ({}))) as {
      phone?: string
      label?: string
    }
    const label =
      (typeof body.label === 'string' && body.label.trim()) ||
      (typeof body.phone === 'string' && body.phone.trim()) ||
      null

    const nowIso = new Date().toISOString()
    const patch: Record<string, unknown> = {
      bridge_last_seen_at: nowIso,
      status: 'connected',
    }
    if (label) {
      patch.bridge_label = label
    }

    await db.from('whatsapp_config').update(patch).eq('id', config.id)

    return NextResponse.json({
      ok: true,
      account_id: config.account_id,
      connection_mode: config.connection_mode ?? 'meta_api',
      server_time: nowIso,
    })
  } catch (err) {
    console.error('[bridge/outbox POST] error:', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
