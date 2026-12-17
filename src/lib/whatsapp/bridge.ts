import { randomBytes, randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { decrypt, encrypt } from '@/lib/whatsapp/encryption';
import { verifyTokenMatches } from '@/lib/whatsapp/webhook-signature';
import { resolveMetaMediaLink } from '@/lib/storage/media-access';
import type { InteractiveMessagePayload } from '@/lib/whatsapp/interactive';
import type { MessageTemplate, WhatsAppConnectionMode } from '@/types';
import {
  templateBodyParams,
  templateContentText,
  templateHeaderMediaUrl,
} from '@/lib/whatsapp/template-body';
import type { SendTimeParams } from '@/lib/whatsapp/template-send-builder';

export type BridgeMessageType =
  | 'text'
  | 'image'
  | 'video'
  | 'document'
  | 'audio'
  | 'interactive'
  | 'template'
  | 'reaction'
  | 'typing';

export interface BridgeConfigRow {
  id: string;
  account_id: string;
  user_id?: string;
  connection_mode?: string | null;
  bridge_url?: string | null;
  bridge_secret?: string | null;
  bridge_label?: string | null;
  bridge_last_seen_at?: string | null;
  mirror_inbound_media?: boolean;
  status?: string;
}

export interface BridgeDispatchArgs {
  db: SupabaseClient;
  accountId: string;
  config: BridgeConfigRow;
  to: string;
  messageType: BridgeMessageType;
  text?: string | null;
  mediaUrl?: string | null;
  filename?: string | null;
  contextMessageId?: string;
  interactivePayload?: InteractiveMessagePayload | null;
  templateName?: string | null;
  templateLanguage?: string | null;
  templateRow?: MessageTemplate | null;
  templateParams?: string[];
  templateMessageParams?: unknown;
  targetMessageId?: string;
  emoji?: string;
}

export function isBridgeMode(
  config: { connection_mode?: string | null } | null | undefined,
): boolean {
  return config?.connection_mode === 'bridge';
}

export function resolveConnectionMode(
  value: unknown,
): WhatsAppConnectionMode {
  return value === 'bridge' ? 'bridge' : 'meta_api';
}

export function generateBridgeSecret(): string {
  return `wa_br_${randomBytes(24).toString('hex')}`;
}

export function isBridgeOnline(
  lastSeenAt: string | null | undefined,
  nowMs: number = Date.now(),
): 'online' | 'standby' | 'offline' {
  if (!lastSeenAt) return 'offline';
  const ts = Date.parse(lastSeenAt);
  if (!Number.isFinite(ts)) return 'offline';
  const ageMs = nowMs - ts;
  if (ageMs <= 90_000) return 'online';
  if (ageMs <= 10 * 60_000) return 'standby';
  return 'offline';
}

export function bridgeConfigSentinelPhoneId(accountId: string): string {
  return `bridge_${accountId}`;
}

export function isSentinelBridgePhoneId(phoneNumberId: string | null | undefined): boolean {
  return typeof phoneNumberId === 'string' && phoneNumberId.startsWith('bridge_');
}

export function extractBearerOrBridgeSecret(request: Request): string | null {
  const authHeader = request.headers.get('authorization');
  if (authHeader) {
    const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
    if (match?.[1]?.trim()) return match[1].trim();
  }
  const customHeader = request.headers.get('x-bridge-secret');
  if (customHeader?.trim()) return customHeader.trim();
  return null;
}

/**
 * Resolve the account owning a bridge secret. Uses constant-time comparison
 * against decrypted `bridge_secret` values on `whatsapp_config`.
 */
export async function authenticateBridgeRequest(
  db: SupabaseClient,
  request: Request,
): Promise<BridgeConfigRow | null> {
  const provided = extractBearerOrBridgeSecret(request);
  if (!provided) return null;

  const accountHint =
    request.headers.get('x-account-id')?.trim() ||
    new URL(request.url).searchParams.get('account_id')?.trim() ||
    null;

  let query = db
    .from('whatsapp_config')
    .select(
      'id, account_id, user_id, connection_mode, bridge_url, bridge_secret, bridge_label, bridge_last_seen_at, mirror_inbound_media, status',
    )
    .not('bridge_secret', 'is', null);

  if (accountHint) {
    query = query.eq('account_id', accountHint);
  }

  const { data: rows, error } = await query;
  if (error || !rows || rows.length === 0) return null;

  for (const row of rows as BridgeConfigRow[]) {
    if (!row.bridge_secret) continue;
    try {
      const stored = decrypt(row.bridge_secret);
      if (verifyTokenMatches(stored, provided)) {
        return row;
      }
    } catch {
      // Malformed / wrong-key row — keep checking remaining configs.
    }
  }

  return null;
}

/**
 * Format an interactive button or list message as a clean numbered WhatsApp
 * menu so unofficial WhatsApp Web / Baileys bots can send it as plain text
 * and customers can simply reply "1", "2", or the option title.
 */
export function formatInteractiveForBridge(
  payload: InteractiveMessagePayload,
): {
  renderedText: string;
  options: Array<{ number: number; id: string; title: string; description?: string }>;
} {
  const lines: string[] = [];
  if (payload.header?.trim()) {
    lines.push(`*${payload.header.trim()}*`, '');
  }
  lines.push(payload.body.trim());

  const options: Array<{ number: number; id: string; title: string; description?: string }> = [];
  if (payload.kind === 'buttons') {
    lines.push('');
    payload.buttons.forEach((btn, idx) => {
      const num = idx + 1;
      options.push({ number: num, id: btn.id, title: btn.title });
      lines.push(`${num}. ${btn.title}`);
    });
  } else {
    let num = 1;
    for (const section of payload.sections) {
      lines.push('');
      if (section.title?.trim()) {
        lines.push(`_${section.title.trim()}_`);
      }
      for (const row of section.rows) {
        options.push({
          number: num,
          id: row.id,
          title: row.title,
          description: row.description,
        });
        lines.push(
          row.description
            ? `${num}. ${row.title} — ${row.description}`
            : `${num}. ${row.title}`,
        );
        num++;
      }
    }
  }

  if (payload.footer?.trim()) {
    lines.push('', `_${payload.footer.trim()}_`);
  }

  return {
    renderedText: lines.join('\n'),
    options,
  };
}

/**
 * Render a template (header, body with substituted {{1}} variables,
 * footer, quick-reply/URL buttons) as a plain text message + optional
 * media attachment for Bridge / Bot delivery.
 */
export function formatTemplateForBridge(args: {
  templateName: string;
  templateRow?: MessageTemplate | null;
  params?: string[];
  messageParams?: unknown;
  fallbackText?: string | null;
}): { renderedText: string; headerMediaUrl: string | null } {
  const { templateName, templateRow, params, messageParams, fallbackText } = args;
  const bodyVars = templateBodyParams(params, messageParams as SendTimeParams | undefined);
  const bodyText = templateContentText(templateRow ?? null, bodyVars, fallbackText);
  const headerMediaUrl = templateHeaderMediaUrl(
    templateRow ?? null,
    messageParams as SendTimeParams | undefined,
  );

  const parts: string[] = [];
  if (templateRow?.header_type === 'text' && templateRow.header_content) {
    let header = templateRow.header_content;
    const headerVal = (messageParams as SendTimeParams | undefined)?.headerText;
    if (headerVal) {
      header = header.replace(/\{\{1\}\}/g, headerVal);
    }
    parts.push(`*${header}*`);
  }

  if (bodyText) {
    parts.push(bodyText);
  } else {
    parts.push(
      bodyVars.length > 0
        ? `[${templateName}] ${bodyVars.join(' · ')}`
        : `[${templateName}]`,
    );
  }

  if (templateRow?.footer_text?.trim()) {
    parts.push(`_${templateRow.footer_text.trim()}_`);
  }

  if (Array.isArray(templateRow?.buttons) && templateRow.buttons.length > 0) {
    const btnLines = templateRow.buttons.map((b, idx) => {
      if (b.type === 'URL') return `${idx + 1}. ${b.text}: ${b.url}`;
      if (b.type === 'PHONE_NUMBER') return `${idx + 1}. ${b.text}: ${b.phone_number}`;
      if (b.type === 'COPY_CODE') return `${idx + 1}. ${b.text}: ${b.example}`;
      return `${idx + 1}. ${b.text}`;
    });
    parts.push(btnLines.join('\n'));
  }

  return {
    renderedText: parts.join('\n\n'),
    headerMediaUrl,
  };
}

/**
 * Resolve a customer's plain-text reply ("1", "2", or exact option title)
 * against the most recent outbound interactive prompt in the conversation.
 * Only applies when the most recent outbound agent/bot message is an
 * interactive menu, so normal `collect_input` prompts still receive raw text.
 */
export async function resolveBridgeTextAsInteractive(
  db: SupabaseClient,
  conversationId: string,
  text: string,
): Promise<{ id: string; title: string; kind: 'button_reply' | 'list_reply' } | null> {
  const trimmed = text.trim();
  if (!trimmed) return null;

  const { data: latestOutbound } = await db
    .from('messages')
    .select('content_type, interactive_payload')
    .eq('conversation_id', conversationId)
    .in('sender_type', ['bot', 'agent'])
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (
    !latestOutbound ||
    latestOutbound.content_type !== 'interactive' ||
    !latestOutbound.interactive_payload
  ) {
    return null;
  }

  const payload = latestOutbound.interactive_payload as InteractiveMessagePayload;
  const formatted = formatInteractiveForBridge(payload);
  const normalizedInput = trimmed.replace(/\.$/, '').toLowerCase();

  const match = formatted.options.find(
    (opt) =>
      String(opt.number) === normalizedInput ||
      opt.title.trim().toLowerCase() === normalizedInput ||
      opt.id.trim().toLowerCase() === normalizedInput,
  );

  if (!match) return null;
  return {
    id: match.id,
    title: match.title,
    kind: payload.kind === 'list' ? 'list_reply' : 'button_reply',
  };
}

/**
 * Dispatch an outbound message/reaction/typing event through Bridge Mode.
 *
 * - Always assigns a deterministic `bridge_<uuid>` id (used as `messages.message_id`).
 * - If `config.bridge_url` is set (Push Webhook Mode), POSTs immediately and
 *   marks the outbox row `sent` (or throws on delivery failure).
 * - If `config.bridge_url` is empty (Outbox Pull Mode), inserts a `pending`
 *   row into `whatsapp_bridge_outbox` for the local bot script to pick up.
 */
export async function dispatchBridgeSend(
  args: BridgeDispatchArgs,
): Promise<{ messageId: string }> {
  const {
    db,
    accountId,
    config,
    to,
    messageType,
    text,
    mediaUrl,
    filename,
    contextMessageId,
    interactivePayload,
    templateName,
    templateLanguage,
    templateRow,
    templateParams,
    templateMessageParams,
    targetMessageId,
    emoji,
  } = args;

  let waMessageId = `bridge_${randomUUID()}`;
  const payload: Record<string, unknown> = {};

  if (contextMessageId) {
    payload.contextMessageId = contextMessageId;
  }

  if (messageType === 'text') {
    payload.text = text ?? '';
  } else if (messageType === 'interactive' && interactivePayload) {
    const formatted = formatInteractiveForBridge(interactivePayload);
    payload.text = formatted.renderedText;
    payload.interactive = interactivePayload;
    payload.options = formatted.options;
  } else if (messageType === 'template') {
    const formatted = formatTemplateForBridge({
      templateName: templateName || 'template',
      templateRow,
      params: templateParams,
      messageParams: templateMessageParams,
      fallbackText: text,
    });
    payload.templateName = templateName ?? null;
    payload.templateLanguage = templateLanguage ?? 'en_US';
    payload.text = formatted.renderedText;
    if (formatted.headerMediaUrl) {
      payload.mediaUrl = await resolveMetaMediaLink(
        formatted.headerMediaUrl,
        accountId,
      );
      payload.mediaKind = templateRow?.header_type ?? 'image';
    }
  } else if (
    messageType === 'image' ||
    messageType === 'video' ||
    messageType === 'document' ||
    messageType === 'audio'
  ) {
    if (!mediaUrl) {
      throw new Error(`mediaUrl is required for ${messageType} messages`);
    }
    payload.mediaUrl = await resolveMetaMediaLink(mediaUrl, accountId);
    if (text && messageType !== 'audio') payload.caption = text;
    if (messageType === 'document' && filename) payload.filename = filename;
  } else if (messageType === 'reaction') {
    payload.targetMessageId = targetMessageId ?? '';
    payload.emoji = emoji ?? '';
  } else if (messageType === 'typing') {
    payload.targetMessageId = targetMessageId ?? '';
  }

  const bridgeUrl = config.bridge_url?.trim() || null;

  if (bridgeUrl) {
    let secret = '';
    if (config.bridge_secret) {
      try {
        secret = decrypt(config.bridge_secret);
      } catch {
        secret = '';
      }
    }

    const pushRes = await fetch(bridgeUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(secret
          ? {
              Authorization: `Bearer ${secret}`,
              'X-Bridge-Secret': secret,
            }
          : {}),
      },
      body: JSON.stringify({
        event:
          messageType === 'typing'
            ? 'message.typing'
            : messageType === 'reaction'
              ? 'message.reaction'
              : 'message.send',
        account_id: accountId,
        wa_message_id: waMessageId,
        to,
        type: messageType,
        payload,
      }),
      signal: AbortSignal.timeout(10_000),
    });

    if (!pushRes.ok) {
      const errText = await pushRes.text().catch(() => '');
      throw new Error(
        `Bridge webhook returned ${pushRes.status}${errText ? `: ${errText.slice(0, 200)}` : ''}`,
      );
    }

    const pushJson = (await pushRes.json().catch(() => null)) as
      | { messageId?: string; message_id?: string; id?: string }
      | null;
    const remoteId =
      pushJson?.messageId || pushJson?.message_id || pushJson?.id;
    if (typeof remoteId === 'string' && remoteId.trim()) {
      waMessageId = remoteId.trim();
    }

    // Best-effort audit insert into outbox as already sent (don't fail send if logging fails).
    if (messageType !== 'typing') {
      await db
        .from('whatsapp_bridge_outbox')
        .insert({
          account_id: accountId,
          wa_message_id: waMessageId,
          to_target: to,
          message_type: messageType,
          payload,
          status: 'sent',
          attempts: 1,
          completed_at: new Date().toISOString(),
        })
        .then(({ error }) => {
          if (error) {
            console.warn('[bridge] outbox log insert failed:', error.message);
          }
        });
    }

    return { messageId: waMessageId };
  }

  // Pull / Outbox Queue Mode: queue for the user's local bot script to pick up.
  // Typing indicators replace older un-claimed typing rows for the same recipient.
  if (messageType === 'typing') {
    await db
      .from('whatsapp_bridge_outbox')
      .delete()
      .eq('account_id', accountId)
      .eq('to_target', to)
      .eq('message_type', 'typing')
      .eq('status', 'pending');
  }

  const { error: queueErr } = await db
    .from('whatsapp_bridge_outbox')
    .insert({
      account_id: accountId,
      wa_message_id: waMessageId,
      to_target: to,
      message_type: messageType,
      payload,
      status: 'pending',
    });

  if (queueErr) {
    throw new Error(`Failed to queue bridge message: ${queueErr.message}`);
  }

  return { messageId: waMessageId };
}

export function ensureEncryptedBridgeSecret(
  providedSecret: string | null | undefined,
  existingEncryptedSecret: string | null | undefined,
): { encrypted: string; rotated: boolean; plaintext: string | null } {
  const trimmed = providedSecret?.trim();
  if (trimmed) {
    return {
      encrypted: encrypt(trimmed),
      rotated: true,
      plaintext: trimmed,
    };
  }
  if (existingEncryptedSecret) {
    return {
      encrypted: existingEncryptedSecret,
      rotated: false,
      plaintext: null,
    };
  }
  const generated = generateBridgeSecret();
  return {
    encrypted: encrypt(generated),
    rotated: true,
    plaintext: generated,
  };
}
