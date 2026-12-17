import type { SupabaseClient } from '@supabase/supabase-js'
import { getMediaUrl } from '@/lib/whatsapp/meta-api'
import { mirrorInboundMedia } from '@/lib/whatsapp/mirror-inbound-media'
import { normalizePhone } from '@/lib/whatsapp/phone-utils'
import {
  hasUsableIdentity,
  identityDisplayName,
  isPlaceholderContactName,
  resolveInboundIdentity,
  type WaContactPayload,
  type WaIdentity,
} from '@/lib/whatsapp/wa-identity'
import { findExistingContact, isUniqueViolation } from '@/lib/contacts/dedupe'
import { reopenClosedConversation } from '@/lib/conversations/reopen'
import { claimFirstInboundMessage } from '@/lib/conversations/first-inbound'
import { captureReferralSource } from '@/lib/contacts/referral-source'
import { resumeAwaitingReply, runAutomationsForTrigger } from '@/lib/automations/engine'
import { dispatchInboundToFlows } from '@/lib/flows/engine'
import { dispatchInboundToAiReply } from '@/lib/ai/auto-reply'
import { dispatchWebhookEvent } from '@/lib/webhooks/deliver'
import {
  applyBroadcastRecipientStatus,
  flagBroadcastReply,
} from '@/lib/whatsapp/broadcast-recipient-webhook'
import { applyMessageStatus } from '@/lib/whatsapp/message-status-sync'
import { resolveBridgeTextAsInteractive } from '@/lib/whatsapp/bridge'

export interface InboundMetaError {
  code: number
  title: string
  message?: string
  error_data?: { details?: string }
  href?: string
}

export interface InboundWhatsAppMessage {
  id: string
  from?: string
  from_user_id?: string
  from_parent_user_id?: string
  timestamp: string
  type: string
  text?: { body: string }
  image?: { id?: string; url?: string; mime_type?: string; caption?: string }
  video?: { id?: string; url?: string; mime_type?: string; caption?: string }
  document?: { id?: string; url?: string; mime_type?: string; filename?: string; caption?: string }
  audio?: { id?: string; url?: string; mime_type?: string }
  sticker?: { id?: string; url?: string; mime_type?: string }
  location?: { latitude: number; longitude: number; name?: string; address?: string }
  reaction?: { message_id: string; emoji: string }
  interactive?: {
    type: 'button_reply' | 'list_reply'
    button_reply?: { id: string; title: string }
    list_reply?: { id: string; title: string; description?: string }
  }
  button?: { text?: string; payload?: string }
  context?: { id: string }
  errors?: InboundMetaError[]
  referral?: unknown
}

export function metaTimestampToIso(timestamp: string): string | null {
  const seconds = Number.parseInt(timestamp, 10)
  return Number.isFinite(seconds) ? new Date(seconds * 1000).toISOString() : null
}

export async function processStatusUpdate(
  db: SupabaseClient,
  status: {
    id: string
    status: string
    timestamp: string
    recipient_id: string
    errors?: InboundMetaError[]
  },
  accountId: string | null,
) {
  const failure =
    status.status === 'failed' && status.errors?.[0]
      ? {
          code: status.errors[0].code,
          title: status.errors[0].title,
          details: status.errors[0].error_data?.details ?? null,
        }
      : null

  if (failure) {
    console.warn(
      `WhatsApp message ${status.id} failed: [${failure.code}] ${failure.title}` +
        (failure.details ? ` — ${failure.details}` : ''),
    )
  }

  if (!accountId) return

  const advancedMessages = await applyMessageStatus(db, accountId, {
    wamid: status.id,
    status: status.status,
    failure,
    statusAt: metaTimestampToIso(status.timestamp),
  })

  await applyBroadcastRecipientStatus(db, accountId, {
    whatsappMessageId: status.id,
    status: status.status,
    occurredAt: new Date(parseInt(status.timestamp, 10) * 1000).toISOString(),
    failure,
  })

  for (const advanced of advancedMessages) {
    await dispatchWebhookEvent(db, accountId, 'message.status_updated', {
      whatsapp_message_id: status.id,
      conversation_id: advanced.conversation_id,
      status: status.status,
    })
  }
}

async function flagBroadcastReplyIfAny(
  db: SupabaseClient,
  accountId: string,
  contactId: string,
) {
  try {
    await flagBroadcastReply(db, accountId, contactId)
  } catch (err) {
    console.error('flagBroadcastReplyIfAny failed:', err)
  }
}

async function lookupInternalIdByMetaId(
  db: SupabaseClient,
  metaId: string,
  conversationId: string,
): Promise<string | null> {
  const { data, error } = await db
    .from('messages')
    .select('id')
    .eq('message_id', metaId)
    .eq('conversation_id', conversationId)
    .maybeSingle()
  if (error) {
    console.error('[webhook] lookupInternalIdByMetaId failed:', error.message)
    return null
  }
  return data?.id ?? null
}

async function handleReaction(
  db: SupabaseClient,
  message: InboundWhatsAppMessage,
  conversationId: string,
  contactId: string,
) {
  const reaction = message.reaction
  if (!reaction?.message_id) return

  const targetInternalId = await lookupInternalIdByMetaId(
    db,
    reaction.message_id,
    conversationId,
  )
  if (!targetInternalId) {
    console.warn(
      '[webhook] reaction target message not found; skipping',
      reaction.message_id,
    )
    return
  }

  if (!reaction.emoji) {
    const { error: delError } = await db
      .from('message_reactions')
      .delete()
      .eq('message_id', targetInternalId)
      .eq('actor_type', 'customer')
      .eq('actor_id', contactId)
    if (delError) {
      console.error('[webhook] reaction delete failed:', delError.message)
    }
    return
  }

  const { error: upsertError } = await db
    .from('message_reactions')
    .upsert(
      {
        message_id: targetInternalId,
        conversation_id: conversationId,
        actor_type: 'customer',
        actor_id: contactId,
        emoji: reaction.emoji,
      },
      { onConflict: 'message_id,actor_type,actor_id' },
    )
  if (upsertError) {
    console.error('[webhook] reaction upsert failed:', upsertError.message)
  }
}

export interface ProcessInboundMessageOptions {
  /** Enable numbered-reply mapping (e.g. "1" -> button_reply) for plain-text bridge clients. */
  isBridge?: boolean
}

export async function processInboundMessage(
  db: SupabaseClient,
  message: InboundWhatsAppMessage,
  contact: WaContactPayload | undefined,
  accountId: string,
  configOwnerUserId: string,
  accessToken: string,
  mirrorMedia: boolean,
  options: ProcessInboundMessageOptions = {},
): Promise<{
  skipped?: boolean
  duplicate?: boolean
  contactId?: string
  conversationId?: string
  messageRecordId?: string
}> {
  const identity = resolveInboundIdentity(message, contact)
  if (!hasUsableIdentity(identity)) {
    console.error(
      '[webhook] inbound message carries neither a phone number nor a BSUID; skipping:',
      message.id,
    )
    return { skipped: true }
  }

  const contactOutcome = await findOrCreateContact(
    db,
    accountId,
    configOwnerUserId,
    identity,
  )
  if (!contactOutcome) return { skipped: true }
  const contactRecord = contactOutcome.contact

  if (message.referral && !contactRecord.referral_source) {
    await captureReferralSource(
      db,
      contactRecord.id,
      message.referral,
      message.timestamp,
    )
  }

  const convResult = await findOrCreateConversation(
    db,
    accountId,
    configOwnerUserId,
    contactRecord.id,
  )
  if (!convResult) return { skipped: true }
  const conversation = convResult.conversation

  if (convResult.created) {
    await dispatchWebhookEvent(db, accountId, 'conversation.created', {
      conversation_id: conversation.id,
      contact_id: contactRecord.id,
    })
  }

  if (message.type === 'reaction') {
    await handleReaction(db, message, conversation.id, contactRecord.id)
    return {
      contactId: contactRecord.id,
      conversationId: conversation.id,
    }
  }

  const {
    contentText,
    mediaUrl,
    mediaType,
    interactiveReplyId: rawInteractiveReplyId,
    errorCode,
    errorTitle,
    errorDetails,
  } = await parseMessageContent(
    db,
    message,
    accessToken,
    mirrorMedia ? { accountId } : null,
  )

  // In Bridge Mode, map numbered text replies ("1", "2", or option title)
  // back onto interactive replies when the customer is answering a menu.
  let interactiveReplyId = rawInteractiveReplyId
  let resolvedInteractiveTitle: string | null = null
  if (
    options.isBridge &&
    !interactiveReplyId &&
    message.type === 'text' &&
    contentText
  ) {
    const matched = await resolveBridgeTextAsInteractive(
      db,
      conversation.id,
      contentText,
    )
    if (matched) {
      interactiveReplyId = matched.id
      resolvedInteractiveTitle = matched.title
    }
  }

  let replyToInternalId: string | null = null
  if (message.context?.id) {
    replyToInternalId = await lookupInternalIdByMetaId(
      db,
      message.context.id,
      conversation.id,
    )
    if (!replyToInternalId) {
      console.warn(
        '[webhook] reply context parent not found:',
        message.context.id,
      )
    }
  }

  const ALLOWED_CONTENT_TYPES = new Set([
    'text',
    'image',
    'document',
    'audio',
    'video',
    'location',
    'template',
    'interactive',
  ])
  const contentType = interactiveReplyId
    ? 'interactive'
    : ALLOWED_CONTENT_TYPES.has(message.type)
      ? message.type
      : message.type === 'sticker'
        ? 'image'
        : message.type === 'button'
          ? 'interactive'
          : 'text'

  const receivedAt = new Date(parseInt(message.timestamp, 10) * 1000).toISOString()

  const { data: insertedRows, error: msgError } = await db
    .from('messages')
    .upsert(
      {
        conversation_id: conversation.id,
        sender_type: 'customer',
        content_type: contentType,
        content_text: contentText,
        media_url: mediaUrl,
        media_type: mediaType,
        message_id: message.id,
        status: 'delivered',
        created_at: receivedAt,
        reply_to_message_id: replyToInternalId,
        interactive_reply_id: interactiveReplyId,
        error_code: errorCode,
        error_title: errorTitle,
        error_details: errorDetails,
      },
      { onConflict: 'conversation_id,message_id', ignoreDuplicates: true },
    )
    .select('id')

  if (msgError) {
    console.error('Error inserting message:', msgError)
    return { skipped: true }
  }

  if (!insertedRows || insertedRows.length === 0) {
    console.info(
      '[webhook] duplicate inbound message ignored (idempotent replay):',
      message.id,
    )
    return {
      duplicate: true,
      contactId: contactRecord.id,
      conversationId: conversation.id,
    }
  }

  const isFirstInboundMessage = await claimFirstInboundMessage(
    db,
    conversation,
    receivedAt,
  )

  const { error: convError } = await db.rpc('bump_conversation_on_inbound', {
    p_conversation_id: conversation.id,
    p_last_message_text: contentText || `[${message.type}]`,
  })

  if (convError) {
    console.error('Error updating conversation:', convError)
  }

  await reopenClosedConversation(db, conversation)
  await flagBroadcastReplyIfAny(db, accountId, contactRecord.id)

  const flowResult = await dispatchInboundToFlows({
    accountId,
    userId: configOwnerUserId,
    contactId: contactRecord.id,
    conversationId: conversation.id,
    message: interactiveReplyId
      ? {
          kind: 'interactive_reply',
          reply_id: interactiveReplyId,
          reply_title: resolvedInteractiveTitle ?? contentText ?? '',
          meta_message_id: message.id,
        }
      : {
          kind: 'text',
          text: contentText ?? message.text?.body ?? '',
          meta_message_id: message.id,
        },
    isFirstInboundMessage,
  })
  const flowConsumed = flowResult.consumed

  const inboundText = contentText ?? message.text?.body ?? ''

  const automationConsumed = flowConsumed
    ? false
    : await resumeAwaitingReply({
        accountId,
        contactId: contactRecord.id,
        context: {
          message_text: inboundText,
          conversation_id: conversation.id,
          interactive_reply_id: interactiveReplyId ?? undefined,
        },
      })
  const contentConsumed = flowConsumed || automationConsumed

  const automationTriggers: (
    | 'new_contact_created'
    | 'first_inbound_message'
    | 'new_message_received'
    | 'keyword_match'
    | 'interactive_reply'
  )[] = []

  if (!contentConsumed) {
    automationTriggers.push('new_message_received', 'keyword_match')
    if (interactiveReplyId) {
      automationTriggers.push('interactive_reply')
    }
  }
  if (contactOutcome.wasCreated) automationTriggers.unshift('new_contact_created')
  if (isFirstInboundMessage) automationTriggers.unshift('first_inbound_message')

  for (const triggerType of automationTriggers) {
    await runAutomationsForTrigger({
      accountId,
      triggerType,
      contactId: contactRecord.id,
      context: {
        message_text: inboundText,
        conversation_id: conversation.id,
        interactive_reply_id: interactiveReplyId ?? undefined,
      },
    }).catch((err) => console.error('[automations] dispatch failed:', err))
  }

  if (!contentConsumed && !interactiveReplyId && inboundText.trim()) {
    await dispatchInboundToAiReply({
      accountId,
      conversationId: conversation.id,
      contactId: contactRecord.id,
      configOwnerUserId,
      inboundMessageId: message.id,
    })
  }

  await dispatchWebhookEvent(db, accountId, 'message.received', {
    conversation_id: conversation.id,
    contact_id: contactRecord.id,
    whatsapp_message_id: message.id,
    content_type: contentType,
    text: contentText,
  })

  return {
    contactId: contactRecord.id,
    conversationId: conversation.id,
    messageRecordId: insertedRows[0].id,
  }
}

async function parseMessageContent(
  db: SupabaseClient,
  message: InboundWhatsAppMessage,
  accessToken: string,
  mirror: { accountId: string } | null,
): Promise<{
  contentText: string | null
  mediaUrl: string | null
  mediaType: string | null
  interactiveReplyId: string | null
  errorCode: number | null
  errorTitle: string | null
  errorDetails: string | null
}> {
  const verifyAndBuildUrl = async (
    mediaId: string | undefined,
    directUrl: string | undefined,
    fileName?: string | null,
  ): Promise<string | null> => {
    if (directUrl) {
      return directUrl
    }
    if (!mediaId) return null
    try {
      const info = await getMediaUrl({ mediaId, accessToken })

      if (mirror) {
        const mirrored = await mirrorInboundMedia({
          storage: db.storage,
          accountId: mirror.accountId,
          mediaId,
          downloadUrl: info.url,
          accessToken,
          mimeType: info.mimeType,
          fileSize: info.fileSize,
          fileName,
          messageTimestamp: message.timestamp,
        })
        if (mirrored) return mirrored
      }

      return `/api/whatsapp/media/${mediaId}`
    } catch (error) {
      console.error(
        `Failed to verify media ${mediaId} with Meta:`,
        error instanceof Error ? error.message : error,
      )
      return null
    }
  }

  const empty: {
    contentText: string | null
    mediaUrl: string | null
    mediaType: string | null
    interactiveReplyId: string | null
    errorCode: number | null
    errorTitle: string | null
    errorDetails: string | null
  } = {
    contentText: null,
    mediaUrl: null,
    mediaType: null,
    interactiveReplyId: null,
    errorCode: null,
    errorTitle: null,
    errorDetails: null,
  }

  switch (message.type) {
    case 'text':
      return { ...empty, contentText: message.text?.body || null }

    case 'image':
      if (message.image?.id || message.image?.url) {
        return {
          ...empty,
          contentText: message.image.caption || null,
          mediaUrl: await verifyAndBuildUrl(message.image.id, message.image.url),
          mediaType: message.image.mime_type ?? null,
        }
      }
      return empty

    case 'video':
      if (message.video?.id || message.video?.url) {
        return {
          ...empty,
          contentText: message.video.caption || null,
          mediaUrl: await verifyAndBuildUrl(message.video.id, message.video.url),
          mediaType: message.video.mime_type ?? null,
        }
      }
      return empty

    case 'document':
      if (message.document?.id || message.document?.url) {
        return {
          ...empty,
          contentText:
            message.document.caption || message.document.filename || null,
          mediaUrl: await verifyAndBuildUrl(
            message.document.id,
            message.document.url,
            message.document.filename,
          ),
          mediaType: message.document.mime_type ?? null,
        }
      }
      return empty

    case 'audio':
      if (message.audio?.id || message.audio?.url) {
        return {
          ...empty,
          mediaUrl: await verifyAndBuildUrl(message.audio.id, message.audio.url),
          mediaType: message.audio.mime_type ?? null,
        }
      }
      return empty

    case 'sticker':
      if (message.sticker?.id || message.sticker?.url) {
        return {
          ...empty,
          mediaUrl: await verifyAndBuildUrl(message.sticker.id, message.sticker.url),
          mediaType: message.sticker.mime_type ?? null,
        }
      }
      return empty

    case 'location':
      if (message.location) {
        const loc = message.location
        const locationText = [loc.name, loc.address, `${loc.latitude},${loc.longitude}`]
          .filter(Boolean)
          .join(' - ')
        return { ...empty, contentText: locationText }
      }
      return empty

    case 'reaction':
      return { ...empty, contentText: message.reaction?.emoji || null }

    case 'interactive': {
      const reply =
        message.interactive?.button_reply ?? message.interactive?.list_reply
      if (reply?.id) {
        return {
          ...empty,
          contentText: reply.title || reply.id,
          interactiveReplyId: reply.id,
        }
      }
      return { ...empty, contentText: '[Interactive reply]' }
    }

    case 'button': {
      const payload = message.button?.payload || null
      const label = message.button?.text || null
      return {
        ...empty,
        contentText: label || payload,
        interactiveReplyId: payload || label,
      }
    }

    default: {
      const reason = message.errors?.[0]
      const detail =
        reason?.error_data?.details || reason?.message || reason?.title
      return {
        ...empty,
        contentText: detail
          ? `[Unsupported message type: ${message.type} — ${detail}]`
          : `[Unsupported message type: ${message.type}]`,
        errorCode: reason?.code ?? null,
        errorTitle: reason?.title ?? null,
        errorDetails: reason?.error_data?.details ?? reason?.message ?? null,
      }
    }
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ContactRow = any

interface ContactOutcome {
  contact: ContactRow
  wasCreated: boolean
}

async function findContactByWaUserId(
  db: SupabaseClient,
  accountId: string,
  waUserId: string,
): Promise<ContactRow | null> {
  const { data, error } = await db
    .from('contacts')
    .select('*')
    .eq('account_id', accountId)
    .eq('wa_user_id', waUserId)
    .maybeSingle()

  if (error) {
    console.error('[webhook] BSUID contact lookup failed:', error.message)
    return null
  }
  return data ?? null
}

function contactIdentityPatch(
  existing: ContactRow,
  identity: WaIdentity,
): Record<string, unknown> | null {
  const patch: Record<string, unknown> = {}

  const name = identity.name || identity.waUsername
  if (name && name !== existing.name && isPlaceholderContactName(existing)) {
    patch.name = name
  }

  if (identity.waUserId && identity.waUserId !== existing.wa_user_id) {
    patch.wa_user_id = identity.waUserId
  }
  if (
    identity.waParentUserId &&
    identity.waParentUserId !== existing.wa_parent_user_id
  ) {
    patch.wa_parent_user_id = identity.waParentUserId
  }
  if (identity.waUsername && identity.waUsername !== existing.wa_username) {
    patch.wa_username = identity.waUsername
  }
  if (identity.phone && !normalizePhone(existing.phone ?? '')) {
    patch.phone = identity.phone
  }

  return Object.keys(patch).length > 0 ? patch : null
}

async function findOrCreateContact(
  db: SupabaseClient,
  accountId: string,
  configOwnerUserId: string,
  identity: WaIdentity,
): Promise<ContactOutcome | null> {
  let existingContact: ContactRow | null = identity.waUserId
    ? await findContactByWaUserId(db, accountId, identity.waUserId)
    : null

  if (!existingContact && identity.phone) {
    existingContact = await findExistingContact(db, accountId, identity.phone)
  }

  if (existingContact) {
    const patch = contactIdentityPatch(existingContact, identity)
    if (patch) {
      const { data: updated, error: updateError } = await db
        .from('contacts')
        .update({ ...patch, updated_at: new Date().toISOString() })
        .eq('id', existingContact.id)
        .select()
        .maybeSingle()

      if (updateError) {
        console.error(
          '[webhook] contact identity backfill failed:',
          updateError.message,
        )
      } else if (updated) {
        existingContact = updated
      }
    }
    return { contact: existingContact, wasCreated: false }
  }

  const { data: newContact, error: createError } = await db
    .from('contacts')
    .insert({
      account_id: accountId,
      user_id: configOwnerUserId,
      phone: identity.phone,
      name: identityDisplayName(identity),
      wa_user_id: identity.waUserId,
      wa_parent_user_id: identity.waParentUserId,
      wa_username: identity.waUsername,
    })
    .select()
    .single()

  if (createError) {
    if (isUniqueViolation(createError)) {
      const raced = identity.waUserId
        ? await findContactByWaUserId(db, accountId, identity.waUserId)
        : null
      if (raced) return { contact: raced, wasCreated: false }
      if (identity.phone) {
        const racedByPhone = await findExistingContact(
          db,
          accountId,
          identity.phone,
        )
        if (racedByPhone) return { contact: racedByPhone, wasCreated: false }
      }
    }
    console.error('Error creating contact:', createError)
    return null
  }

  return { contact: newContact, wasCreated: true }
}

async function findOrCreateConversation(
  db: SupabaseClient,
  accountId: string,
  configOwnerUserId: string,
  contactId: string,
) {
  const { data: existingRows, error: findError } = await db
    .from('conversations')
    .select('*')
    .eq('account_id', accountId)
    .eq('contact_id', contactId)
    .order('created_at', { ascending: true })
    .limit(1)

  if (findError) {
    console.error('Error finding conversation:', findError)
    return null
  }

  if (existingRows && existingRows.length > 0) {
    return { conversation: existingRows[0], created: false }
  }

  const { data: newConv, error: createError } = await db
    .from('conversations')
    .insert({
      account_id: accountId,
      user_id: configOwnerUserId,
      contact_id: contactId,
    })
    .select()
    .single()

  if (createError) {
    if (isUniqueViolation(createError)) {
      const { data: raced } = await db
        .from('conversations')
        .select('*')
        .eq('account_id', accountId)
        .eq('contact_id', contactId)
        .order('created_at', { ascending: true })
        .limit(1)
      if (raced && raced.length > 0) {
        return { conversation: raced[0], created: false }
      }
    }
    console.error('Error creating conversation:', createError)
    return null
  }

  return { conversation: newConv, created: true }
}
