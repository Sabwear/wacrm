import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  bridgeConfigSentinelPhoneId,
  dispatchBridgeSend,
  extractBearerOrBridgeSecret,
  formatInteractiveForBridge,
  formatTemplateForBridge,
  isBridgeMode,
  isBridgeOnline,
  isSentinelBridgePhoneId,
  resolveBridgeTextAsInteractive,
} from './bridge';
import type { InteractiveMessagePayload } from './interactive';
import type { MessageTemplate } from '@/types';

describe('WhatsApp Bridge helpers', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('detects bridge mode and sentinel phone IDs', () => {
    expect(isBridgeMode({ connection_mode: 'bridge' })).toBe(true);
    expect(isBridgeMode({ connection_mode: 'meta_api' })).toBe(false);
    expect(isBridgeMode(null)).toBe(false);

    const sentinel = bridgeConfigSentinelPhoneId('acc-123');
    expect(isSentinelBridgePhoneId(sentinel)).toBe(true);
    expect(isSentinelBridgePhoneId('100234567890123')).toBe(false);
  });

  it('computes bridge heartbeat state (online / standby / offline)', () => {
    const now = Date.parse('2026-12-17T12:00:00.000Z');
    expect(isBridgeOnline('2026-12-17T11:59:30.000Z', now)).toBe('online');
    expect(isBridgeOnline('2026-12-17T11:55:00.000Z', now)).toBe('standby');
    expect(isBridgeOnline('2026-12-17T11:00:00.000Z', now)).toBe('offline');
    expect(isBridgeOnline(null, now)).toBe('offline');
  });

  it('extracts Bearer or X-Bridge-Secret header', () => {
    const req1 = new Request('https://example.com', {
      headers: { Authorization: 'Bearer wa_br_abc123' },
    });
    expect(extractBearerOrBridgeSecret(req1)).toBe('wa_br_abc123');

    const req2 = new Request('https://example.com', {
      headers: { 'X-Bridge-Secret': 'secret-xyz' },
    });
    expect(extractBearerOrBridgeSecret(req2)).toBe('secret-xyz');

    const req3 = new Request('https://example.com');
    expect(extractBearerOrBridgeSecret(req3)).toBeNull();
  });

  it('formats interactive buttons and lists as numbered WhatsApp menus', () => {
    const buttonsPayload: InteractiveMessagePayload = {
      kind: 'buttons',
      header: 'Support Menu',
      body: 'How can we help?',
      footer: 'Reply with a number',
      buttons: [
        { id: 'btn_sales', title: 'Sales' },
        { id: 'btn_support', title: 'Tech Support' },
      ],
    };

    const btnRes = formatInteractiveForBridge(buttonsPayload);
    expect(btnRes.options).toEqual([
      { number: 1, id: 'btn_sales', title: 'Sales' },
      { number: 2, id: 'btn_support', title: 'Tech Support' },
    ]);
    expect(btnRes.renderedText).toContain('*Support Menu*');
    expect(btnRes.renderedText).toContain('1. Sales');
    expect(btnRes.renderedText).toContain('2. Tech Support');
    expect(btnRes.renderedText).toContain('_Reply with a number_');

    const listPayload: InteractiveMessagePayload = {
      kind: 'list',
      body: 'Choose a plan',
      button_label: 'Options',
      sections: [
        {
          title: 'Plans',
          rows: [
            { id: 'plan_pro', title: 'Pro', description: '$29/mo' },
            { id: 'plan_ent', title: 'Enterprise' },
          ],
        },
      ],
    };
    const listRes = formatInteractiveForBridge(listPayload);
    expect(listRes.options).toHaveLength(2);
    expect(listRes.renderedText).toContain('1. Pro — $29/mo');
    expect(listRes.renderedText).toContain('2. Enterprise');
  });

  it('renders templates with substituted variables, header, footer, and buttons', () => {
    const tpl: MessageTemplate = {
      id: 'tpl-1',
      user_id: 'u-1',
      name: 'order_update',
      category: 'Utility',
      header_type: 'text',
      header_content: 'Order {{1}}',
      body_text: 'Hi {{1}}, your package is {{2}}.',
      footer_text: 'Thank you!',
      buttons: [{ type: 'URL', text: 'Track', url: 'https://example.com/track' }],
      created_at: '2026-01-01T00:00:00.000Z',
    };

    const formatted = formatTemplateForBridge({
      templateName: 'order_update',
      templateRow: tpl,
      params: ['Ali', 'out for delivery'],
      messageParams: { headerText: '#904' },
    });

    expect(formatted.renderedText).toContain('*Order #904*');
    expect(formatted.renderedText).toContain('Hi Ali, your package is out for delivery.');
    expect(formatted.renderedText).toContain('_Thank you!_');
    expect(formatted.renderedText).toContain('1. Track: https://example.com/track');
  });

  it('maps numbered replies only when latest outbound message is interactive', async () => {
    const interactiveRow = {
      content_type: 'interactive',
      interactive_payload: {
        kind: 'buttons',
        body: 'Pick one:',
        buttons: [
          { id: 'yes_id', title: 'Confirm' },
          { id: 'no_id', title: 'Cancel' },
        ],
      },
    };

    const makeDb = (latestRow: unknown) =>
      ({
        from: () => ({
          select: () => ({
            eq: () => ({
              in: () => ({
                order: () => ({
                  limit: () => ({
                    maybeSingle: () =>
                      Promise.resolve({ data: latestRow, error: null }),
                  }),
                }),
              }),
            }),
          }),
        }),
      }) as never;

    expect(await resolveBridgeTextAsInteractive(makeDb(interactiveRow), 'conv-1', '1')).toEqual({
      id: 'yes_id',
      title: 'Confirm',
      kind: 'button_reply',
    });
    expect(
      await resolveBridgeTextAsInteractive(makeDb(interactiveRow), 'conv-1', 'cancel'),
    ).toEqual({
      id: 'no_id',
      title: 'Cancel',
      kind: 'button_reply',
    });

    // Latest outbound message was a plain text collect_input question -> do not intercept "1"
    expect(
      await resolveBridgeTextAsInteractive(
        makeDb({ content_type: 'text', interactive_payload: null }),
        'conv-1',
        '1',
      ),
    ).toBeNull();
  });

  it('queues outbound messages in whatsapp_bridge_outbox when bridge_url is unset', async () => {
    const inserts: Array<{ table: string; row: Record<string, unknown> }> = [];
    const fakeDb = {
      from: (table: string) => ({
        insert: (row: Record<string, unknown>) => {
          inserts.push({ table, row });
          return Promise.resolve({ error: null });
        },
      }),
    } as never;

    const result = await dispatchBridgeSend({
      db: fakeDb,
      accountId: 'acc-1',
      config: { id: 'cfg-1', account_id: 'acc-1', connection_mode: 'bridge', bridge_url: null },
      to: '+212600000001',
      messageType: 'text',
      text: 'Salam!',
    });

    expect(result.messageId).toMatch(/^bridge_/);
    expect(inserts).toHaveLength(1);
    expect(inserts[0].table).toBe('whatsapp_bridge_outbox');
    expect(inserts[0].row).toMatchObject({
      account_id: 'acc-1',
      to_target: '+212600000001',
      message_type: 'text',
      payload: { text: 'Salam!' },
      status: 'pending',
    });
  });

  it('POSTs directly when bridge_url is configured and uses returned remote message id', async () => {
    const inserts: Array<Record<string, unknown>> = [];
    const fakeDb = {
      from: () => ({
        insert: (row: Record<string, unknown>) => {
          inserts.push(row);
          return Promise.resolve({ error: null });
        },
      }),
    } as never;

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ messageId: 'waha_msg_99' }), { status: 200 }),
    );

    const result = await dispatchBridgeSend({
      db: fakeDb,
      accountId: 'acc-1',
      config: {
        id: 'cfg-1',
        account_id: 'acc-1',
        connection_mode: 'bridge',
        bridge_url: 'https://bot.example.com/send',
      },
      to: '+212600000001',
      messageType: 'text',
      text: 'Hello bot',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.messageId).toBe('waha_msg_99');
    expect(inserts[0]).toMatchObject({
      wa_message_id: 'waha_msg_99',
      status: 'sent',
    });
  });
});
