import { randomUUID } from 'node:crypto'
import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { processInboundMessage } from '@/lib/whatsapp/inbound-processor'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

/**
 * POST /api/whatsapp/bridge/test
 *
 * Dashboard-authenticated inbound message simulator. Lets a user test
 * Inbox thread creation, Visual Flows, Automations, and AI Auto-Reply
 * in Bridge Mode directly from Settings before even linking a phone.
 */
export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('agent')

    const limit = checkRateLimit(`bridge-test:${userId}`, RATE_LIMITS.send)
    if (!limit.success) return rateLimitResponse(limit)

    const body = (await request.json().catch(() => null)) as {
      from?: string
      name?: string
      text?: string
    } | null

    const rawFrom = body?.from?.trim() || ''
    const text = body?.text?.trim() || ''
    if (!rawFrom || !text) {
      return NextResponse.json(
        { error: 'Sender phone number and message text are required' },
        { status: 400 },
      )
    }

    const digits = rawFrom.replace(/[^\d]/g, '')
    if (digits.length < 6) {
      return NextResponse.json(
        { error: 'Enter a valid international phone number (e.g. +14155550101)' },
        { status: 400 },
      )
    }

    const db = supabaseAdmin()
    const { data: config } = await db
      .from('whatsapp_config')
      .select('id, account_id, user_id, mirror_inbound_media')
      .eq('account_id', accountId)
      .maybeSingle()

    const normalizedPhone = `+${digits}`
    const msgId = `bridge_sim_${randomUUID()}`

    const result = await processInboundMessage(
      db,
      {
        id: msgId,
        from: normalizedPhone,
        timestamp: String(Math.floor(Date.now() / 1000)),
        type: 'text',
        text: { body: text },
      },
      {
        wa_id: normalizedPhone,
        profile: { name: body?.name?.trim() || `Test ${normalizedPhone}` },
      },
      accountId,
      config?.user_id || userId,
      '',
      config?.mirror_inbound_media !== false,
      { isBridge: true },
    )

    return NextResponse.json({
      ok: true,
      message_id: msgId,
      ...result,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
