import express from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

type OfficeId = 'office1' | 'office2';
type AlertKind = 'phone' | 'note';
type AlertTargetType = 'all' | 'office' | 'user';
type AckStatus = 'seen' | 'picked_up';

interface ClientMeta {
  id: string;
  room: string;
  name: string;
  office: OfficeId;
  extension: string;
  connectedAt: number;
  ws: WebSocket;
  isAlive: boolean;
}

// Purely in-memory ephemeral rooms — ZERO database, ZERO disk persistence
const rooms = new Map<string, Map<string, ClientMeta>>();

function sanitizeRoom(value: unknown): string {
  const raw = typeof value === 'string' ? value.trim().toUpperCase() : '';
  const cleaned = raw.replace(/[^A-Z0-9-]/g, '').slice(0, 24);
  return cleaned || 'MAIN-OFFICE';
}

function sanitizeText(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, maxLen);
}

function sanitizeOffice(value: unknown): OfficeId {
  return value === 'office2' ? 'office2' : 'office1';
}

function getRoomPeers(room: string) {
  const map = rooms.get(room);
  if (!map) return [];
  return Array.from(map.values()).map((c) => ({
    id: c.id,
    name: c.name,
    office: c.office,
    extension: c.extension,
    connectedAt: c.connectedAt,
  }));
}

function safeSend(ws: WebSocket, payload: unknown) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcastPresence(room: string) {
  const map = rooms.get(room);
  if (!map) return;
  const peers = getRoomPeers(room);
  const message = JSON.stringify({ type: 'presence:updated', peers });
  for (const client of map.values()) {
    if (client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(message);
    }
  }
}

function removeClient(client: ClientMeta | null) {
  if (!client) return;
  const roomMap = rooms.get(client.room);
  if (!roomMap) return;
  roomMap.delete(client.id);
  if (roomMap.size === 0) {
    rooms.delete(client.room);
  } else {
    broadcastPresence(client.room);
  }
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '16kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, storage: 'none', mode: 'stateless-memory-relay' });
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({
    server,
    path: '/ws',
    maxPayload: 16 * 1024,
  });

  const heartbeat = setInterval(() => {
    for (const roomMap of rooms.values()) {
      for (const client of roomMap.values()) {
        if (!client.isAlive) {
          client.ws.terminate();
          removeClient(client);
          continue;
        }
        client.isAlive = false;
        client.ws.ping();
      }
    }
  }, 25000);

  wss.on('close', () => {
    clearInterval(heartbeat);
  });

  wss.on('connection', (ws) => {
    let currentClient: ClientMeta | null = null;
    const connectionId = crypto.randomUUID();

    ws.on('pong', () => {
      if (currentClient) {
        currentClient.isAlive = true;
      }
    });

    ws.on('message', (raw) => {
      let data: Record<string, unknown>;
      try {
        data = JSON.parse(raw.toString()) as Record<string, unknown>;
      } catch {
        safeSend(ws, { type: 'error:msg', message: 'صيغة رسالة غير صالحة' });
        return;
      }

      const type = data.type;

      if (type === 'ping') {
        safeSend(ws, { type: 'pong', at: Date.now() });
        return;
      }

      if (type === 'presence:join') {
        const nextRoom = sanitizeRoom(data.room);
        const name = sanitizeText(data.name, 40) || 'موظف';
        const office = sanitizeOffice(data.office);
        const extension = sanitizeText(data.extension, 12);

        if (currentClient) {
          removeClient(currentClient);
        }

        const entry: ClientMeta = {
          id: connectionId,
          room: nextRoom,
          name,
          office,
          extension,
          connectedAt: Date.now(),
          ws,
          isAlive: true,
        };

        let roomMap = rooms.get(nextRoom);
        if (!roomMap) {
          roomMap = new Map<string, ClientMeta>();
          rooms.set(nextRoom, roomMap);
        }
        roomMap.set(connectionId, entry);
        currentClient = entry;

        safeSend(ws, {
          type: 'presence:init',
          selfId: entry.id,
          room: entry.room,
          peers: getRoomPeers(entry.room),
        });
        broadcastPresence(entry.room);
        return;
      }

      if (!currentClient) {
        safeSend(ws, { type: 'error:msg', message: 'يرجى تسجيل الدخول للغرفة أولاً' });
        return;
      }

      if (type === 'presence:update') {
        currentClient.name = sanitizeText(data.name, 40) || currentClient.name;
        currentClient.office = sanitizeOffice(data.office);
        currentClient.extension = sanitizeText(data.extension, 12);
        broadcastPresence(currentClient.room);
        return;
      }

      if (type === 'alert:send') {
        const roomMap = rooms.get(currentClient.room);
        if (!roomMap) return;

        const kind: AlertKind = data.kind === 'note' ? 'note' : 'phone';
        const targetType: AlertTargetType =
          data.targetType === 'user' || data.targetType === 'office' ? data.targetType : 'all';
        const targetId = sanitizeText(data.targetId, 80);
        const targetOffice: OfficeId | undefined =
          data.targetOffice === 'office1' || data.targetOffice === 'office2'
            ? data.targetOffice
            : undefined;
        const note = sanitizeText(data.note, 300);
        const alertId = sanitizeText(data.id, 80) || crypto.randomUUID();

        if (kind === 'note' && !note) {
          safeSend(ws, { type: 'error:msg', message: 'يرجى كتابة نص الملاحظة قبل الإرسال' });
          return;
        }

        let recipients: ClientMeta[] = [];
        let targetLabel = 'الجميع';

        if (targetType === 'user' && targetId) {
          const target = roomMap.get(targetId);
          if (target) {
            recipients = [target];
            targetLabel = target.name;
          }
        } else if (targetType === 'office' && targetOffice) {
          recipients = Array.from(roomMap.values()).filter(
            (c) => c.office === targetOffice && c.id !== currentClient!.id,
          );
          targetLabel = targetOffice === 'office1' ? 'المكتب الأول' : 'المكتب الثاني';
        } else {
          recipients = Array.from(roomMap.values()).filter((c) => c.id !== currentClient!.id);
          targetLabel = 'جميع الموظفين';
        }

        const payload = {
          type: 'alert:received',
          alert: {
            id: alertId,
            room: currentClient.room,
            kind,
            note,
            senderId: currentClient.id,
            senderName: currentClient.name,
            senderOffice: currentClient.office,
            senderExtension: currentClient.extension,
            targetType,
            targetId: targetType === 'user' ? targetId : undefined,
            targetOffice: targetType === 'office' ? targetOffice : undefined,
            targetLabel,
            createdAt: Date.now(),
          },
        };

        const serialized = JSON.stringify(payload);
        let delivered = 0;
        for (const recipient of recipients) {
          if (recipient.ws.readyState === WebSocket.OPEN) {
            recipient.ws.send(serialized);
            delivered += 1;
          }
        }

        safeSend(ws, {
          type: 'alert:sent',
          id: alertId,
          recipientCount: delivered,
          targetLabel,
          deliveredAt: Date.now(),
        });
        return;
      }

      if (type === 'alert:ack') {
        const roomMap = rooms.get(currentClient.room);
        if (!roomMap) return;
        const senderId = sanitizeText(data.senderId, 80);
        const alertId = sanitizeText(data.alertId, 80);
        const status: AckStatus = data.status === 'picked_up' ? 'picked_up' : 'seen';
        const sender = roomMap.get(senderId);
        if (sender && alertId) {
          safeSend(sender.ws, {
            type: 'alert:acked',
            alertId,
            byId: currentClient.id,
            byName: currentClient.name,
            byOffice: currentClient.office,
            status,
            at: Date.now(),
          });
        }
      }
    });

    ws.on('close', () => {
      removeClient(currentClient);
      currentClient = null;
    });

    ws.on('error', () => {
      removeClient(currentClient);
      currentClient = null;
    });
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  const port = Number(process.env.PORT || 3000);
  server.listen(port, '0.0.0.0', () => {
    console.log(`Nida office relay listening on http://localhost:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
