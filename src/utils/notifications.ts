import { OFFICE_LABELS, type OfficeAlert } from '../types';

export type NotificationStatus = 'granted' | 'denied' | 'default' | 'unsupported';

export function getNotificationStatus(): NotificationStatus {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission;
}

export async function requestNotificationPermission(): Promise<NotificationStatus> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  try {
    const result = await Notification.requestPermission();
    return result;
  } catch {
    return Notification.permission;
  }
}

export async function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }
  try {
    return await navigator.serviceWorker.register('/sw.js', { scope: '/' });
  } catch {
    return null;
  }
}

export async function showSystemAlertNotification(
  alert: OfficeAlert,
  swReg: ServiceWorkerRegistration | null,
) {
  if (getNotificationStatus() !== 'granted') return;

  const isPhone = alert.kind === 'phone';
  const officeLabel = OFFICE_LABELS[alert.senderOffice];
  const extText = alert.senderExtension ? ` · تحويلة ${alert.senderExtension}` : '';
  const title = isPhone
    ? `ارفع سماعة الهاتف — ${alert.senderName}`
    : `ملاحظة من ${alert.senderName}`;
  const body = isPhone
    ? `${officeLabel}${extText}${alert.note ? `\n${alert.note}` : '\nيرجى الرد على الهاتف الآن'}`
    : `${officeLabel}${extText}\n${alert.note}`;

  const options: NotificationOptions & {
    renotify?: boolean;
    vibrate?: number[];
    actions?: Array<{ action: string; title: string }>;
  } = {
    body,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag: isPhone ? `phone-${alert.id}` : `note-${alert.id}`,
    requireInteraction: isPhone,
    renotify: true,
    silent: false,
    dir: 'rtl',
    lang: 'ar',
    data: {
      alertId: alert.id,
      senderId: alert.senderId,
      kind: alert.kind,
    },
  };

  if (swReg && 'showNotification' in swReg) {
    try {
      const swOptions: NotificationOptions & {
        renotify?: boolean;
        vibrate?: number[];
        actions?: Array<{ action: string; title: string }>;
      } = {
        ...options,
        vibrate: isPhone ? [250, 120, 250, 120, 400] : [120, 80, 120],
        actions: isPhone
          ? [
              { action: 'picked_up', title: 'تم رفع السماعة' },
              { action: 'open', title: 'فتح التطبيق' },
            ]
          : [{ action: 'seen', title: 'تم الاطلاع' }],
      };
      await swReg.showNotification(title, swOptions as NotificationOptions);
      return;
    } catch {
      // Fallback to direct Notification API below
    }
  }

  try {
    const n = new Notification(title, options);
    n.onclick = () => {
      window.focus();
      n.close();
    };
  } catch {
    // Browser blocked notification
  }
}

export function supportsDocumentPiP(): boolean {
  return typeof window !== 'undefined' && 'documentPictureInPicture' in window;
}

export function getOfficeRoomFromUrl(): string | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  const room = params.get('room');
  if (!room) return null;
  const cleaned = room.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 24);
  return cleaned || null;
}

export function buildRoomShareUrl(room: string): string {
  if (typeof window === 'undefined') return '';
  const url = new URL(window.location.href);
  url.search = '';
  url.searchParams.set('room', room);
  return url.toString();
}
