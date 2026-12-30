import mqtt, { type MqttClient } from 'mqtt';
import {
  OFFICE_LABELS,
  type AckStatus,
  type AlertKind,
  type AlertTargetType,
  type OfficeAlert,
  type OfficeId,
  type Peer,
} from '../types';

const BROKERS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
];

const TOPIC_NAMESPACE = 'nida-office-v1';
const HEARTBEAT_MS = 20000;
const STALE_PEER_MS = 75000;

interface PresencePayload {
  id: string;
  name: string;
  office: OfficeId;
  extension: string;
  connectedAt: number;
  lastSeen: number;
}

interface AckPayload {
  alertId: string;
  senderId: string;
  byId: string;
  byName: string;
  byOffice: OfficeId;
  status: AckStatus;
  at: number;
}

export interface RealtimeCallbacks {
  onStatusChange: (connected: boolean) => void;
  onPeersChange: (peers: Peer[]) => void;
  onAlertReceived: (alert: OfficeAlert) => void;
  onAlertAcked: (ack: AckPayload) => void;
}

export interface JoinIdentity {
  selfId: string;
  room: string;
  name: string;
  office: OfficeId;
  extension: string;
}

function normalizeRoom(room: string): string {
  const cleaned = room.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 24);
  return cleaned || 'MAIN-OFFICE';
}

export class OfficeRealtimeClient {
  private client: MqttClient | null = null;
  private identity: JoinIdentity;
  private callbacks: RealtimeCallbacks;
  private peersMap = new Map<string, PresencePayload>();
  private heartbeatTimer: number | null = null;
  private pruneTimer: number | null = null;
  private brokerIndex = 0;
  private connectedAt = Date.now();
  private disposed = false;

  constructor(identity: JoinIdentity, callbacks: RealtimeCallbacks) {
    this.identity = { ...identity, room: normalizeRoom(identity.room) };
    this.callbacks = callbacks;
  }

  private get baseTopic() {
    return `${TOPIC_NAMESPACE}/${this.identity.room}`;
  }

  private get presenceTopic() {
    return `${this.baseTopic}/presence/${this.identity.selfId}`;
  }

  private get allPresenceTopic() {
    return `${this.baseTopic}/presence/+`;
  }

  private get alertsTopic() {
    return `${this.baseTopic}/alerts`;
  }

  private get acksTopic() {
    return `${this.baseTopic}/acks`;
  }

  connect() {
    if (this.disposed) return;
    const brokerUrl = BROKERS[this.brokerIndex % BROKERS.length];
    const mqttClientId = `nida-${this.identity.selfId.slice(0, 12)}-${Math.random().toString(36).slice(2, 7)}`;

    const client = mqtt.connect(brokerUrl, {
      clientId: mqttClientId,
      clean: true,
      connectTimeout: 8000,
      reconnectPeriod: 3000,
      keepalive: 30,
      will: {
        topic: this.presenceTopic,
        payload: '',
        qos: 1,
        retain: true,
      },
    });

    this.client = client;

    client.on('connect', () => {
      if (this.disposed) {
        client.end(true);
        return;
      }
      this.callbacks.onStatusChange(true);
      client.subscribe([this.allPresenceTopic, this.alertsTopic, this.acksTopic], { qos: 1 }, () => {
        this.publishPresence();
      });
      this.startTimers();
    });

    client.on('reconnect', () => {
      if (!this.disposed) {
        this.callbacks.onStatusChange(false);
      }
    });

    client.on('offline', () => {
      if (!this.disposed) {
        this.callbacks.onStatusChange(false);
      }
    });

    client.on('error', () => {
      if (this.disposed) return;
      this.callbacks.onStatusChange(false);
      // Fail over to secondary public broker if primary cannot be reached
      if (!client.connected && BROKERS.length > 1) {
        this.brokerIndex = (this.brokerIndex + 1) % BROKERS.length;
        client.end(true);
        this.client = null;
        window.setTimeout(() => this.connect(), 1500);
      }
    });

    client.on('message', (topic, payloadBuf) => {
      if (this.disposed) return;
      const text = payloadBuf.toString();

      if (topic.startsWith(`${this.baseTopic}/presence/`)) {
        const peerId = topic.slice(`${this.baseTopic}/presence/`.length);
        if (!text) {
          this.peersMap.delete(peerId);
          this.emitPeers();
          return;
        }
        try {
          const data = JSON.parse(text) as PresencePayload;
          if (!data || !data.id || !data.name) return;
          this.peersMap.set(data.id, data);
          this.emitPeers();
        } catch {
          // Ignore malformed presence message
        }
        return;
      }

      if (topic === this.alertsTopic && text) {
        try {
          const alert = JSON.parse(text) as OfficeAlert;
          if (!alert || !alert.id || alert.senderId === this.identity.selfId) return;

          const matchesAll = alert.targetType === 'all';
          const matchesOffice =
            alert.targetType === 'office' && alert.targetOffice === this.identity.office;
          const matchesUser =
            alert.targetType === 'user' && alert.targetId === this.identity.selfId;

          if (matchesAll || matchesOffice || matchesUser) {
            this.callbacks.onAlertReceived(alert);
          }
        } catch {
          // Ignore malformed alert payload
        }
        return;
      }

      if (topic === this.acksTopic && text) {
        try {
          const ack = JSON.parse(text) as AckPayload;
          if (!ack || !ack.alertId || ack.senderId !== this.identity.selfId) return;
          this.callbacks.onAlertAcked(ack);
        } catch {
          // Ignore malformed ack payload
        }
      }
    });
  }

  private startTimers() {
    this.stopTimers();
    this.heartbeatTimer = window.setInterval(() => {
      this.publishPresence();
    }, HEARTBEAT_MS);
    this.pruneTimer = window.setInterval(() => {
      const now = Date.now();
      let changed = false;
      for (const [id, entry] of this.peersMap.entries()) {
        if (id !== this.identity.selfId && now - entry.lastSeen > STALE_PEER_MS) {
          this.peersMap.delete(id);
          changed = true;
        }
      }
      if (changed) {
        this.emitPeers();
      }
    }, 15000);
  }

  private stopTimers() {
    if (this.heartbeatTimer !== null) {
      window.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.pruneTimer !== null) {
      window.clearInterval(this.pruneTimer);
      this.pruneTimer = null;
    }
  }

  private emitPeers() {
    const now = Date.now();
    const list: Peer[] = [];
    for (const entry of this.peersMap.values()) {
      if (entry.id === this.identity.selfId || now - entry.lastSeen <= STALE_PEER_MS) {
        list.push({
          id: entry.id,
          name: entry.name,
          office: entry.office === 'office2' ? 'office2' : 'office1',
          extension: entry.extension || '',
          connectedAt: entry.connectedAt || now,
        });
      }
    }
    list.sort((a, b) => a.connectedAt - b.connectedAt);
    this.callbacks.onPeersChange(list);
  }

  private publishPresence() {
    if (!this.client || !this.client.connected) return;
    const payload: PresencePayload = {
      id: this.identity.selfId,
      name: this.identity.name,
      office: this.identity.office,
      extension: this.identity.extension,
      connectedAt: this.connectedAt,
      lastSeen: Date.now(),
    };
    this.peersMap.set(this.identity.selfId, payload);
    this.emitPeers();
    this.client.publish(this.presenceTopic, JSON.stringify(payload), { qos: 1, retain: true });
  }

  updateIdentity(partial: { name: string; office: OfficeId; extension: string }) {
    this.identity = { ...this.identity, ...partial };
    this.publishPresence();
  }

  sendAlert(params: {
    id: string;
    kind: AlertKind;
    note: string;
    targetType: AlertTargetType;
    targetId?: string;
    targetOffice?: OfficeId;
    targetLabel?: string;
  }): number {
    if (!this.client || !this.client.connected) return 0;

    const others = Array.from(this.peersMap.values()).filter((p) => p.id !== this.identity.selfId);
    let recipientCount = others.length;
    if (params.targetType === 'user') {
      recipientCount = others.some((p) => p.id === params.targetId) ? 1 : 0;
    } else if (params.targetType === 'office' && params.targetOffice) {
      recipientCount = others.filter((p) => p.office === params.targetOffice).length;
    }

    const alert: OfficeAlert = {
      id: params.id,
      room: this.identity.room,
      kind: params.kind,
      note: params.note,
      senderId: this.identity.selfId,
      senderName: this.identity.name,
      senderOffice: this.identity.office,
      senderExtension: this.identity.extension,
      targetType: params.targetType,
      targetId: params.targetId,
      targetOffice: params.targetOffice,
      targetLabel:
        params.targetLabel ||
        (params.targetType === 'office' && params.targetOffice
          ? OFFICE_LABELS[params.targetOffice]
          : 'الجميع'),
      createdAt: Date.now(),
    };

    this.client.publish(this.alertsTopic, JSON.stringify(alert), { qos: 1, retain: false });
    return recipientCount;
  }

  sendAck(alertId: string, senderId: string, status: AckStatus) {
    if (!this.client || !this.client.connected) return;
    const payload: AckPayload = {
      alertId,
      senderId,
      byId: this.identity.selfId,
      byName: this.identity.name,
      byOffice: this.identity.office,
      status,
      at: Date.now(),
    };
    this.client.publish(this.acksTopic, JSON.stringify(payload), { qos: 1, retain: false });
  }

  disconnect() {
    this.disposed = true;
    this.stopTimers();
    const client = this.client;
    this.client = null;
    if (!client) return;

    try {
      if (client.connected) {
        // Clear retained presence immediately so other employees see logout right away
        client.publish(this.presenceTopic, '', { qos: 1, retain: true }, () => {
          client.end(true);
        });
      } else {
        client.end(true);
      }
    } catch {
      client.end(true);
    }
  }
}
