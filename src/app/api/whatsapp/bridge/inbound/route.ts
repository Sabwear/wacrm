import { randomUUID } from 'node:crypto'
import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { authenticateBridgeRequest } from '@/lib/whatsapp/bridge'
import {
  processInboundMessage,
  processStatusUpdate,
  type InboundWhatsAppMessage,
} from '@/lib/whatsapp/inbound-processor'
import { extensionForMime } from '@/lib/media/filename'
import { buildMediaPath, MEDIA_MAX_BYTES } from '@/lib/storage/upload-media'
import { mediaProxyUrl } from '@/lib/storage/media-ref'
import { MIRROR_BUCKET, MIRROR_FOLDER, normalizeMimeType } from '@/lib/whatsapp/mirror-inbound-media'

export interface BridgeInboundEvent {
  kind?: 'message' | 'status'
  id?: string
  from?: string
  name?: string
  timestamp?: number | string
  type?: string
  text?: string
  caption?: string
  filename?: string
  mime_type?: string
  media_url?: string
  media_base64?: string
  location?: { latitude: number; longitude: number; name?: string; address?: string }
  reaction?: { message_id: string; emoji: string }
  reply_to_id?: string
  // Status fields
  message_id?: string
  status?: 'sent' | 'delivered' | 'read' | 'failed'
  recipient_id?: string
  error?: string
}

function normalizeBridgeSender(rawFrom: string): {
  phone?: string
  waUserId?: string
} {
  const trimmed = rawFrom.trim()
  if (!trimmed) return {}
  if (trimmed.endsWith('@lid')) {
    return { waUserId: trimmed.replace(/@lid$/, '') }
  }
  const withoutJid = trimmed.replace(/@(s\.whatsapp\.net|c\.us)$/i, '')
  const digits = withoutJid.replace(/[^\d]/g, '')
  if (digits.length >= 6) {
    return { phone: `+${digits}` }
  }
  return { waUserId: withoutJid }
}

async function storeBase64InboundMedia(args: {
  accountId: string
  mediaId: string
  base64: string
  mimeType?: string
  fileName?: string
}): Promise<string | null> {
  try {
    const cleanB64 = args.base64.includes(',')
      ? args.base64.split(',').pop()!
      : args.base64
    const buffer = Buffer.from(cleanB64, 'base64')
    if (buffer.byteLength === 0 || buffer.byteLength > MEDIA_MAX_BYTES) {
      return null
    }
    const normalizedMime =
      normalizeMimeType(args.mimeType) || 'application/octet-stream'
    const ext = extensionForMime(normalizedMime)
    const fallbackName = args.fileName || `${args.mediaId}.${ext}`
    const path = buildMediaPath(
      args.accountId,
      `${args.mediaId}-${fallbackName}`.slice(0, 64),
      null,
      MIRROR_FOLDER,
    )
    const { error } = await supabaseAdmin()
      .storage.from(MIRROR_BUCKET)
      .upload(path, buffer, {
        contentType: normalizedMime,
        cacheControl: '3600',
        upsert: true,
      })
    if (error) {
      console.warn('[bridge/inbound] storage upload failed:', error.message)
      return null
    }
    return mediaProxyUrl(MIRROR_BUCKET, path)
  } catch (err) {
    console.warn(
      '[bridge/inbound] base64 decode/upload failed:',
      err instanceof Error ? err.message : err,
    )
    return null
  }
}

/**
 * POST /api/whatsapp/bridge/inbound
 *
 * Receives inbound WhatsApp messages, media, reactions, and delivery/read
 * receipts from a local or remote Bridge script (Baileys, WAHA, etc.).
 */
export async function POST(request: Request) {
  try {
    const db = supabaseAdmin()
    const config = await authenticateBridgeRequest(db, request)
    if (!config) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const rawBody = (await request.json().catch(() => null)) as
      | (BridgeInboundEvent & { events?: BridgeInboundEvent[] })
      | null

    if (!rawBody) {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
    }

    const events = Array.isArray(rawBody.events)
      ? rawBody.events.slice(0, 25)
      : [rawBody]

    const nowIso = new Date().toISOString()
    await db
      .from('whatsapp_config')
      .update({ bridge_last_seen_at: nowIso })
      .eq('id', config.id)

    let processed = 0

    for (const ev of events) {
      if (!ev || typeof ev !== 'object') continue

      if (ev.kind === 'status') {
        const msgId = ev.message_id || ev.id
        if (!msgId || !ev.status) continue
        const tsSec = ev.timestamp
          ? String(Math.floor(Number(ev.timestamp)))
          : String(Math.floor(Date.now() / 1000))
        await processStatusUpdate(
          db,
          {
            id: msgId,
            status: ev.status,
            timestamp: tsSec,
            recipient_id: ev.recipient_id || ev.from || '',
            errors:
              ev.status === 'failed' && ev.error
                ? [
                    {
                      code: 0,
                      title: 'Bridge delivery failed',
                      error_data: { details: ev.error },
                    },
                  ]
                : undefined,
          },
          config.account_id,
        )
        processed++
        continue
      }

      if (!ev.from) continue
      const sender = normalizeBridgeSender(ev.from)
      if (!sender.phone && !sender.waUserId) continue

      const msgId = ev.id?.trim() || `bridge_in_${randomUUID()}`
      const msgType = ev.type || 'text'
      const tsSec = ev.timestamp
        ? String(
            Number(ev.timestamp) > 1e12
              ? Math.floor(Number(ev.timestamp) / 1000)
              : Math.floor(Number(ev.timestamp)),
          )
        : String(Math.floor(Date.now() / 1000))

      let resolvedMediaUrl = ev.media_url
      if (
        !resolvedMediaUrl &&
        ev.media_base64 &&
        config.mirror_inbound_media !== false
      ) {
        resolvedMediaUrl =
          (await storeBase64InboundMedia({
            accountId: config.account_id,
            mediaId: msgId.replace(/[^a-zA-Z0-9_-]/g, '_'),
            base64: ev.media_base64,
            mimeType: ev.mime_type,
            fileName: ev.filename,
          })) ?? undefined
      }

      const inboundMessage: InboundWhatsAppMessage = {
        id: msgId,
        from: sender.phone,
        from_user_id: sender.waUserId,
        timestamp: tsSec,
        type: msgType,
        ...(ev.reply_to_id ? { context: { id: ev.reply_to_id } } : {}),
      }

      if (msgType === 'text') {
        inboundMessage.text = { body: ev.text || '' }
      } else if (msgType === 'image') {
        inboundMessage.image = {
          url: resolvedMediaUrl,
          mime_type: ev.mime_type || 'image/jpeg',
          caption: ev.caption,
        }
      } else if (msgType === 'video') {
        inboundMessage.video = {
          url: resolvedMediaUrl,
          mime_type: ev.mime_type || 'video/mp4',
          caption: ev.caption,
        }
      } else if (msgType === 'document') {
        inboundMessage.document = {
          url: resolvedMediaUrl,
          mime_type: ev.mime_type || 'application/octet-stream',
          filename: ev.filename,
          caption: ev.caption,
        }
      } else if (msgType === 'audio') {
        inboundMessage.audio = {
          url: resolvedMediaUrl,
          mime_type: ev.mime_type || 'audio/ogg',
        }
      } else if (msgType === 'sticker') {
        inboundMessage.sticker = {
          url: resolvedMediaUrl,
          mime_type: ev.mime_type || 'image/webp',
        }
      } else if (msgType === 'location' && ev.location) {
        inboundMessage.location = ev.location
      } else if (msgType === 'reaction' && ev.reaction) {
        inboundMessage.reaction = ev.reaction
      } else if (!inboundMessage.text && ev.text) {
        inboundMessage.type = 'text'
        inboundMessage.text = { body: ev.text }
      }

      await processInboundMessage(
        db,
        inboundMessage,
        {
          wa_id: sender.phone,
          user_id: sender.waUserId,
          profile: { name: ev.name },
        },
        config.account_id,
        config.user_id || '',
        '',
        config.mirror_inbound_media !== false,
        { isBridge: true },
      )
      processed++
    }

    return NextResponse.json({ ok: true, processed })
  } catch (err) {
    console.error('[bridge/inbound POST] error:', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
