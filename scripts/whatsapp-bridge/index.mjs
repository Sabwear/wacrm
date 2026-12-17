import http from 'node:http';
import makeWASocket, {
  DisconnectReason,
  downloadMediaMessage,
  fetchLatestBaileysVersion,
  useMultiFileAuthState as loadMultiFileAuthState,
} from '@whiskeysockets/baileys';
import pino from 'pino';
import qrcode from 'qrcode-terminal';

const WACRM_URL = (process.env.WACRM_URL || '').replace(/\/+$/, '');
const BRIDGE_SECRET = (process.env.BRIDGE_SECRET || '').trim();
const AUTH_DIR = process.env.BRIDGE_AUTH_DIR || './wa-auth';
const PORT = Number.parseInt(process.env.PORT || '3001', 10) || 3001;
const POLL_MS = Math.max(500, Number.parseInt(process.env.BRIDGE_POLL_MS || '1500', 10) || 1500);
const SEND_DELAY_MS = Math.max(300, Number.parseInt(process.env.BRIDGE_SEND_DELAY_MS || '1200', 10) || 1200);

if (!WACRM_URL || !BRIDGE_SECRET) {
  console.error(
    'Missing required env vars.\n' +
      'Set WACRM_URL and BRIDGE_SECRET in .env (copy from Settings -> WhatsApp -> Bot Bridge in wacrm).',
  );
  process.exit(1);
}

const logger = pino({ level: process.env.LOG_LEVEL || 'warn' });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const headers = {
  'Content-Type': 'application/json',
  Authorization: `Bearer ${BRIDGE_SECRET}`,
  'X-Bridge-Secret': BRIDGE_SECRET,
};

let currentState = 'connecting';
let currentQr = null;
let connectedPhone = null;
let activeSendHandler = null;

function toJid(phoneOrJid) {
  const s = String(phoneOrJid || '').trim();
  if (!s) return '';
  if (s.includes('@')) return s;
  const digits = s.replace(/[^\d]/g, '');
  return digits ? `${digits}@s.whatsapp.net` : s;
}

function jidToPhone(jid) {
  const s = String(jid || '');
  if (!s) return '';
  if (s.endsWith('@lid')) return s;
  const user = s.split('@')[0].split(':')[0];
  const digits = user.replace(/[^\d]/g, '');
  return digits ? `+${digits}` : s;
}

async function apiJson(path, options = {}) {
  const res = await fetch(`${WACRM_URL}${path}`, {
    ...options,
    headers: { ...headers, ...(options.headers || {}) },
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!res.ok) {
    throw new Error(`${path} -> HTTP ${res.status}: ${json?.error || text.slice(0, 180)}`);
  }
  return json;
}

async function pushQrState(payload) {
  try {
    await apiJson('/api/whatsapp/bridge/qr', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  } catch (err) {
    console.warn('[bridge] QR state sync failed:', err.message);
  }
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1024 * 1024) reject(new Error('Payload too large'));
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function isAuthorizedHttp(req) {
  const auth = req.headers.authorization || '';
  const custom = req.headers['x-bridge-secret'] || '';
  return auth === `Bearer ${BRIDGE_SECRET}` || custom === BRIDGE_SECRET;
}

const server = http.createServer(async (req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  res.setHeader('Content-Type', 'application/json');

  if (req.method === 'GET' && (urlPath === '/' || urlPath === '/health')) {
    res.writeHead(200);
    res.end(JSON.stringify({ ok: true, state: currentState, phone: connectedPhone }));
    return;
  }

  if (req.method === 'GET' && urlPath === '/qr') {
    if (!isAuthorizedHttp(req)) {
      res.writeHead(401);
      res.end(JSON.stringify({ error: 'Unauthorized' }));
      return;
    }
    res.writeHead(200);
    res.end(
      JSON.stringify({
        state: currentState,
        qr: currentQr,
        phone: connectedPhone,
      }),
    );
    return;
  }

  if (req.method === 'POST' && urlPath === '/send') {
    if (!isAuthorizedHttp(req)) {
      res.writeHead(401);
      res.end(JSON.stringify({ error: 'Unauthorized' }));
      return;
    }
    if (!activeSendHandler) {
      res.writeHead(503);
      res.end(JSON.stringify({ error: 'WhatsApp socket is not connected yet' }));
      return;
    }
    try {
      const body = await readJsonBody(req);
      const messageId = await activeSendHandler({
        to: body.to,
        type: body.type || 'text',
        payload: body.payload || {},
      });
      res.writeHead(200);
      res.end(JSON.stringify({ ok: true, messageId }));
    } catch (err) {
      res.writeHead(500);
      res.end(JSON.stringify({ error: err?.message || 'Send failed' }));
    }
    return;
  }

  res.writeHead(404);
  res.end(JSON.stringify({ error: 'Not found' }));
});

server.listen(PORT, () => {
  console.log(`[bridge] HTTP status/QR server listening on port ${PORT}`);
});

async function startBridge() {
  const { state, saveCreds } = await loadMultiFileAuthState(AUTH_DIR);
  const { version } = await fetchLatestBaileysVersion();

  const sock = makeWASocket({
    version,
    logger,
    auth: state,
    printQRInTerminal: false,
    markOnlineOnConnect: false,
  });

  let pollingActive = false;

  async function processOutboxItem(item) {
    const jid = toJid(item.to);
    const payload = item.payload || {};

    if (item.type === 'typing') {
      await sock.sendPresenceUpdate('composing', jid);
      return null;
    }

    if (item.type === 'reaction') {
      const sent = await sock.sendMessage(jid, {
        react: {
          text: String(payload.emoji || ''),
          key: {
            remoteJid: jid,
            id: String(payload.targetMessageId || ''),
            fromMe: false,
          },
        },
      });
      return sent?.key?.id || null;
    }

    const quoted = payload.contextMessageId
      ? {
          quoted: {
            key: { remoteJid: jid, id: String(payload.contextMessageId) },
            message: { conversation: '' },
          },
        }
      : undefined;

    if (
      item.type === 'image' ||
      item.type === 'video' ||
      item.type === 'document' ||
      item.type === 'audio' ||
      (item.type === 'template' && payload.mediaUrl)
    ) {
      const mediaKind = item.type === 'template' ? payload.mediaKind || 'image' : item.type;
      const caption = item.type === 'template' ? payload.text : payload.caption;
      const urlObj = { url: String(payload.mediaUrl) };

      let msgContent;
      if (mediaKind === 'image') {
        msgContent = { image: urlObj, ...(caption ? { caption } : {}) };
      } else if (mediaKind === 'video') {
        msgContent = { video: urlObj, ...(caption ? { caption } : {}) };
      } else if (mediaKind === 'audio') {
        msgContent = { audio: urlObj, ptt: true };
      } else {
        msgContent = {
          document: urlObj,
          fileName: payload.filename || 'document',
          ...(caption ? { caption } : {}),
        };
      }
      const sent = await sock.sendMessage(jid, msgContent, quoted);
      return sent?.key?.id || null;
    }

    const sent = await sock.sendMessage(
      jid,
      { text: String(payload.text || '') },
      quoted,
    );
    return sent?.key?.id || null;
  }

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', async (update) => {
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      currentState = 'qr';
      currentQr = qr;
      console.log('\nScan this QR code in wacrm Settings -> WhatsApp OR below:\n');
      qrcode.generate(qr, { small: true });
      await pushQrState({ state: 'qr', qr });
    }

    if (connection === 'connecting') {
      currentState = 'connecting';
      await pushQrState({ state: 'connecting' });
    }

    if (connection === 'open') {
      currentState = 'open';
      currentQr = null;
      connectedPhone = jidToPhone(sock.user?.id || '');
      activeSendHandler = processOutboxItem;
      console.log(`[bridge] Connected to WhatsApp as ${connectedPhone || 'linked device'}`);
      await pushQrState({
        state: 'open',
        phone: connectedPhone,
        label: connectedPhone,
      });
      if (!pollingActive) {
        pollingActive = true;
        void pollOutboxLoop();
      }
    }

    if (connection === 'close') {
      pollingActive = false;
      activeSendHandler = null;
      currentQr = null;
      currentState = 'closed';
      await pushQrState({ state: 'closed' });
      const statusCode = lastDisconnect?.error?.output?.statusCode;
      const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
      console.warn(`[bridge] Connection closed (code=${statusCode}). Reconnect=${shouldReconnect}`);
      if (shouldReconnect) {
        await sleep(3000);
        void startBridge();
      } else {
        console.error('[bridge] Logged out. Delete ./wa-auth and restart to scan a new QR code.');
      }
    }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify' && type !== 'append') return;

    for (const msg of messages) {
      try {
        if (!msg.key || msg.key.fromMe) continue;
        const remoteJid = msg.key.remoteJid || '';
        if (!remoteJid || remoteJid === 'status@broadcast' || remoteJid.endsWith('@g.us')) {
          continue;
        }

        const content = msg.message || {};
        const from = jidToPhone(remoteJid);
        const name = msg.pushName || undefined;
        const msgId = msg.key.id;
        const timestamp = Number(msg.messageTimestamp) || Math.floor(Date.now() / 1000);
        const replyToId =
          content.extendedTextMessage?.contextInfo?.stanzaId ||
          content.imageMessage?.contextInfo?.stanzaId ||
          content.videoMessage?.contextInfo?.stanzaId ||
          content.documentMessage?.contextInfo?.stanzaId ||
          undefined;

        let payload = null;

        if (content.reactionMessage) {
          payload = {
            id: msgId,
            from,
            name,
            timestamp,
            type: 'reaction',
            reaction: {
              message_id: content.reactionMessage.key?.id || '',
              emoji: content.reactionMessage.text || '',
            },
          };
        } else if (content.conversation || content.extendedTextMessage?.text) {
          payload = {
            id: msgId,
            from,
            name,
            timestamp,
            reply_to_id: replyToId,
            type: 'text',
            text: content.conversation || content.extendedTextMessage?.text || '',
          };
        } else if (content.locationMessage) {
          payload = {
            id: msgId,
            from,
            name,
            timestamp,
            type: 'location',
            location: {
              latitude: content.locationMessage.degreesLatitude || 0,
              longitude: content.locationMessage.degreesLongitude || 0,
              name: content.locationMessage.name || undefined,
              address: content.locationMessage.address || undefined,
            },
          };
        } else if (
          content.imageMessage ||
          content.videoMessage ||
          content.documentMessage ||
          content.audioMessage ||
          content.stickerMessage
        ) {
          const kind = content.imageMessage
            ? 'image'
            : content.videoMessage
              ? 'video'
              : content.documentMessage
                ? 'document'
                : content.audioMessage
                  ? 'audio'
                  : 'sticker';
          const mediaObj =
            content.imageMessage ||
            content.videoMessage ||
            content.documentMessage ||
            content.audioMessage ||
            content.stickerMessage;

          let mediaBase64;
          try {
            const buffer = await downloadMediaMessage(msg, 'buffer', {}, { logger });
            if (Buffer.isBuffer(buffer) && buffer.byteLength <= 15 * 1024 * 1024) {
              mediaBase64 = buffer.toString('base64');
            }
          } catch (dlErr) {
            console.warn('[bridge] Media download failed:', dlErr.message);
          }

          payload = {
            id: msgId,
            from,
            name,
            timestamp,
            reply_to_id: replyToId,
            type: kind,
            mime_type: mediaObj?.mimetype || undefined,
            caption: mediaObj?.caption || undefined,
            filename: mediaObj?.fileName || undefined,
            media_base64: mediaBase64,
          };
        }

        if (payload) {
          await apiJson('/api/whatsapp/bridge/inbound', {
            method: 'POST',
            body: JSON.stringify(payload),
          });
        }
      } catch (err) {
        console.error('[bridge] Failed forwarding inbound message:', err.message);
      }
    }
  });

  sock.ev.on('messages.update', async (updates) => {
    for (const u of updates) {
      try {
        if (!u.key?.fromMe || !u.key?.id) continue;
        const statusNum = u.update?.status;
        let mappedStatus = null;
        if (statusNum === 3) mappedStatus = 'delivered';
        else if (statusNum === 4 || statusNum === 5) mappedStatus = 'read';
        if (!mappedStatus) continue;

        await apiJson('/api/whatsapp/bridge/inbound', {
          method: 'POST',
          body: JSON.stringify({
            kind: 'status',
            message_id: u.key.id,
            status: mappedStatus,
            recipient_id: jidToPhone(u.key.remoteJid || ''),
            timestamp: Math.floor(Date.now() / 1000),
          }),
        });
      } catch (err) {
        console.warn('[bridge] Status update forward failed:', err.message);
      }
    }
  });

  async function pollOutboxLoop() {
    while (pollingActive) {
      try {
        const res = await apiJson(
          `/api/whatsapp/bridge/outbox?limit=10&phone=${encodeURIComponent(connectedPhone || '')}`,
        );
        const items = Array.isArray(res?.items) ? res.items : [];

        for (const item of items) {
          try {
            const externalId = await processOutboxItem(item);
            await apiJson('/api/whatsapp/bridge/ack', {
              method: 'POST',
              body: JSON.stringify({
                outbox_id: item.id,
                wa_message_id: item.wa_message_id,
                status: 'sent',
                ...(externalId ? { external_message_id: externalId } : {}),
              }),
            });
          } catch (sendErr) {
            console.error(`[bridge] Send failed for ${item.to}:`, sendErr.message);
            await apiJson('/api/whatsapp/bridge/ack', {
              method: 'POST',
              body: JSON.stringify({
                outbox_id: item.id,
                wa_message_id: item.wa_message_id,
                status: 'failed',
                error: sendErr.message,
              }),
            }).catch(() => {});
          }
          if (item.type !== 'typing') {
            await sleep(SEND_DELAY_MS);
          }
        }
      } catch (err) {
        console.warn('[bridge] Poll error:', err.message);
      }
      await sleep(POLL_MS);
    }
  }
}

void startBridge();
