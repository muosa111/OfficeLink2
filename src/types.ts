export type OfficeId = 'office1' | 'office2';

export type AlertKind = 'phone' | 'note';

export type AlertTargetType = 'all' | 'office' | 'user';

export type AckStatus = 'seen' | 'picked_up';

export interface Peer {
  id: string;
  name: string;
  office: OfficeId;
  extension: string;
  connectedAt: number;
}

export interface ProfileSettings {
  name: string;
  office: OfficeId;
  extension: string;
  room: string;
  soundEnabled: boolean;
  repeatRing: boolean;
}

export interface AlertAck {
  byId: string;
  byName: string;
  byOffice: OfficeId;
  status: AckStatus;
  at: number;
}

export interface OfficeAlert {
  id: string;
  room: string;
  kind: AlertKind;
  note: string;
  senderId: string;
  senderName: string;
  senderOffice: OfficeId;
  senderExtension: string;
  targetType: AlertTargetType;
  targetId?: string;
  targetOffice?: OfficeId;
  targetLabel: string;
  createdAt: number;
  direction?: 'incoming' | 'outgoing';
  recipientCount?: number;
  acks?: AlertAck[];
}

export const OFFICE_LABELS: Record<OfficeId, string> = {
  office1: 'المكتب الأول',
  office2: 'المكتب الثاني',
};
