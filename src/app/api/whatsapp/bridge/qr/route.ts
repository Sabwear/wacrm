import { NextResponse } from 'next/server'
import { renderSVG } from 'uqr'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { authenticateBridgeRequest, isBridgeOnline } from '@/lib/whatsapp/bridge'
import { decrypt } from '@/lib/whatsapp/encryption'

function isMissingColumnError(message: string | undefined): boolean {
  if (!message) return false
  return /PGRST204|42703|does not exist|Could not find/i.test(message)
}

function qrToRenderPayload(rawQr: string | null | undefined): {
  qr_svg: string | null
  qr_data_url: string | null
} {
  if (!rawQr || !rawQr.trim()) {
    return { qr_svg: null, qr_data_url: null }
  }
  const trimmed = rawQr.trim()
  if (trimmed.startsWith('data:image/')) {
    return { qr_svg: null, qr_data_url: trimmed }
  }
  if (trimmed.startsWith('<svg')) {
    return { qr_svg: trimmed, qr_data_url: null }
  }
  try {
    const svg = renderSVG(trimmed, {
      border: 2,
      ecc: 'M',
      pixelSize: 6,
    })
    return { qr_svg: svg, qr_data_url: null }
  } catch {
    return { qr_svg: null, qr_data_url: null }
  }
}

/**
 * GET /api/whatsapp/bridge/qr
 *
 * Returns live QR pairing code + connection state for Settings -> WhatsApp.
 * If `bridge_url` is set and no fresh QR is stored yet, also queries
 * `<bridge_url>/qr` so hosted bridges or WAHA-compatible endpoints render live.
 */
export async function GET() {
  try {
    const { accountId } = await requireRole('agent')
    const db = supabaseAdmin()

    const { data: config, error } = await db
      .from('whatsapp_config')
      .select(
        'connection_mode, bridge_url, bridge_secret, bridge_label, bridge_last_seen_at, bridge_qr, bridge_qr_updated_at, bridge_state, status',
      )
      .eq('account_id', accountId)
      .maybeSingle()

    if (error) {
      if (isMissingColumnError(error.message)) {
        return NextResponse.json({
          migration_required: true,
          state: 'disconnected',
          qr_svg: null,
          qr_data_url: null,
        })
      }
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    if (!config) {
      return NextResponse.json({
        configured: false,
        state: 'disconnected',
        qr_svg: null,
        qr_data_url: null,
      })
    }

    let state = (config.bridge_state as string | null) || 'disconnected'
    let rawQr = config.bridge_qr as string | null
    let qrUpdatedAt = config.bridge_qr_updated_at as string | null
    let phone = (config.bridge_label as string | null) || null
    const onlineStatus = isBridgeOnline(config.bridge_last_seen_at as string | null)

    // If bridge_url is set and we aren't open yet, opportunistically probe `<bridge_url>/qr`
    if (config.bridge_url && state !== 'open') {
      const base = String(config.bridge_url)
        .trim()
        .replace(/\/send\/?$/i, '')
        .replace(/\/+$/, '')
      try {
        let secret = ''
        if (config.bridge_secret) {
          try {
            secret = decrypt(config.bridge_secret)
          } catch {
            secret = ''
          }
        }
        const probeRes = await fetch(`${base}/qr`, {
          method: 'GET',
          headers: {
            ...(secret
              ? {
                  Authorization: `Bearer ${secret}`,
                  'X-Bridge-Secret': secret,
                }
              : {}),
          },
          signal: AbortSignal.timeout(3_000),
        })
        if (probeRes.ok) {
          const probe = (await probeRes.json().catch(() => null)) as {
            state?: string
            qr?: string
            phone?: string
          } | null
          if (probe) {
            if (probe.state) state = probe.state
            if (probe.qr) {
              rawQr = probe.qr
              qrUpdatedAt = new Date().toISOString()
            }
            if (probe.phone) phone = probe.phone
          }
        }
      } catch {
        // Bridge server may not expose /qr or may be sleeping — ignore cleanly
      }
    }

    // Drop stale QR codes (> 2 minutes old) when bridge has stopped refreshing
    const qrFresh =
      qrUpdatedAt && Date.now() - Date.parse(qrUpdatedAt) < 120_000
    const rendered =
      state === 'open' || !qrFresh
        ? { qr_svg: null, qr_data_url: null }
        : qrToRenderPayload(rawQr)

    return NextResponse.json({
      configured: Boolean(config.bridge_secret),
      connection_mode: config.connection_mode ?? 'meta_api',
      state,
      online_status: onlineStatus,
      phone,
      last_seen_at: config.bridge_last_seen_at ?? null,
      qr_updated_at: qrUpdatedAt,
      ...rendered,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/**
 * POST /api/whatsapp/bridge/qr
 *
 * Pushed by the bridge script whenever a QR code is emitted or when
 * WhatsApp Web connects / disconnects.
 */
export async function POST(request: Request) {
  try {
    const db = supabaseAdmin()
    const config = await authenticateBridgeRequest(db, request)
    if (!config) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body = (await request.json().catch(() => null)) as {
      state?: 'disconnected' | 'qr' | 'connecting' | 'open' | 'closed'
      qr?: string | null
      phone?: string | null
      label?: string | null
    } | null

    if (!body) {
      return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
    }

    const allowedStates = new Set([
      'disconnected',
      'qr',
      'connecting',
      'open',
      'closed',
    ])
    const nextState =
      body.state && allowedStates.has(body.state) ? body.state : 'qr'

    const nowIso = new Date().toISOString()
    const patch: Record<string, unknown> = {
      bridge_state: nextState,
      bridge_last_seen_at: nowIso,
    }

    if (nextState === 'open') {
      patch.bridge_qr = null
      patch.status = 'connected'
      const label = body.label?.trim() || body.phone?.trim()
      if (label) {
        patch.bridge_label = label
      }
    } else if (typeof body.qr === 'string' && body.qr.trim()) {
      patch.bridge_qr = body.qr.trim()
      patch.bridge_qr_updated_at = nowIso
    } else if (body.qr === null) {
      patch.bridge_qr = null
    }

    const { error: updErr } = await db
      .from('whatsapp_config')
      .update(patch)
      .eq('id', config.id)

    if (updErr) {
      return NextResponse.json({ error: updErr.message }, { status: 500 })
    }

    return NextResponse.json({ ok: true, state: nextState })
  } catch (err) {
    console.error('[bridge/qr POST] error:', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
