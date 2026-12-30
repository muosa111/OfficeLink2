import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  PhoneCall,
  BellRing,
  Volume2,
  VolumeX,
  PictureInPicture2,
  Copy,
  Check,
  Send,
  UserPen,
  LogOut,
} from 'lucide-react';
import {
  OFFICE_LABELS,
  type AckStatus,
  type AlertKind,
  type AlertTargetType,
  type OfficeAlert,
  type OfficeId,
  type Peer,
  type ProfileSettings,
} from './types';
import {
  playNoteChime,
  playPhoneRingOnce,
  startRepeatingPhoneRing,
  stopPhoneRing,
  unlockAudio,
} from './utils/audio';
import {
  buildRoomShareUrl,
  getNotificationStatus,
  getOfficeRoomFromUrl,
  registerServiceWorker,
  requestNotificationPermission,
  showSystemAlertNotification,
  supportsDocumentPiP,
  type NotificationStatus,
} from './utils/notifications';
import { FloatingWidgetPortal } from './components/FloatingWidgetPortal';
import { IncomingAlertOverlay } from './components/IncomingAlertOverlay';
import { PWAInstallButton } from './components/PWAInstallButton';

const STORAGE_PROFILE_KEY = 'nida_office_profile_v1';
const STORAGE_HISTORY_KEY = 'nida_office_history_v1';
const DEFAULT_TITLE = 'نداء المكتب';

function loadInitialProfile(): ProfileSettings {
  const urlRoom = getOfficeRoomFromUrl();
  const fallback: ProfileSettings = {
    name: '',
    office: 'office1',
    extension: '',
    room: urlRoom || 'MAIN-OFFICE',
    soundEnabled: true,
    repeatRing: true,
  };
  try {
    const raw = localStorage.getItem(STORAGE_PROFILE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<ProfileSettings>;
    return {
      name: typeof parsed.name === 'string' ? parsed.name : '',
      office: parsed.office === 'office2' ? 'office2' : 'office1',
      extension: typeof parsed.extension === 'string' ? parsed.extension : '',
      room: urlRoom || (typeof parsed.room === 'string' && parsed.room ? parsed.room : 'MAIN-OFFICE'),
      soundEnabled: parsed.soundEnabled !== false,
      repeatRing: parsed.repeatRing !== false,
    };
  } catch {
    return fallback;
  }
}

function loadInitialHistory(): OfficeAlert[] {
  try {
    const raw = localStorage.getItem(STORAGE_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 15) : [];
  } catch {
    return [];
  }
}

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString('ar-EG', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function makeClientAlertId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `alert-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function sanitizeRoomInput(val: string): string {
  return val.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 24);
}

export default function App() {
  const [profile, setProfile] = useState<ProfileSettings>(loadInitialProfile);
  const [profileSaved, setProfileSaved] = useState<boolean>(() => Boolean(loadInitialProfile().name.trim()));
  const [editingProfile, setEditingProfile] = useState<boolean>(() => !loadInitialProfile().name.trim());
  const [draftName, setDraftName] = useState(profile.name);
  const [draftOffice, setDraftOffice] = useState<OfficeId>(profile.office);
  const [draftRoom, setDraftRoom] = useState(profile.room);

  const [connected, setConnected] = useState(false);
  const [selfId, setSelfId] = useState('');
  const [peers, setPeers] = useState<Peer[]>([]);
  const [history, setHistory] = useState<OfficeAlert[]>(loadInitialHistory);
  const [activeIncoming, setActiveIncoming] = useState<OfficeAlert | null>(null);

  const [targetType, setTargetType] = useState<AlertTargetType>('all');
  const [selectedOffice, setSelectedOffice] = useState<OfficeId>(
    profile.office === 'office1' ? 'office2' : 'office1',
  );
  const [selectedUserId, setSelectedUserId] = useState('');
  const [noteText, setNoteText] = useState('');
  const [feedback, setFeedback] = useState<{ text: string; tone: 'ok' | 'warn' } | null>(null);

  const [notifStatus, setNotifStatus] = useState<NotificationStatus>(() => getNotificationStatus());
  const [swReg, setSwReg] = useState<ServiceWorkerRegistration | null>(null);
  const [pipWindow, setPipWindow] = useState<Window | null>(null);
  const [linkCopied, setLinkCopied] = useState(false);
  const [soundMutedForAlert, setSoundMutedForAlert] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const profileRef = useRef(profile);
  const seenAlertIdsRef = useRef<Set<string>>(new Set());
  const swRegRef = useRef<ServiceWorkerRegistration | null>(null);
  const titleBlinkRef = useRef<number | null>(null);

  profileRef.current = profile;
  swRegRef.current = swReg;

  const pipSupported = useMemo(() => supportsDocumentPiP(), []);

  const showToast = useCallback((text: string, tone: 'ok' | 'warn' = 'ok') => {
    setFeedback({ text, tone });
    window.setTimeout(() => {
      setFeedback((curr) => (curr?.text === text ? null : curr));
    }, 3200);
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_PROFILE_KEY, JSON.stringify(profile));
    } catch {
      // Ignore storage quota errors
    }
  }, [profile]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_HISTORY_KEY, JSON.stringify(history.slice(0, 15)));
    } catch {
      // Ignore storage quota errors
    }
  }, [history]);

  useEffect(() => {
    registerServiceWorker().then((reg) => {
      if (reg) setSwReg(reg);
    });
  }, []);

  useEffect(() => {
    if (!activeIncoming) {
      if (titleBlinkRef.current !== null) {
        window.clearInterval(titleBlinkRef.current);
        titleBlinkRef.current = null;
      }
      document.title = DEFAULT_TITLE;
      stopPhoneRing();
      if (pipWindow && !pipWindow.closed) {
        try {
          pipWindow.resizeTo(320, 195);
        } catch {
          // Browser prevented programmatic resize
        }
      }
      return;
    }

    try {
      window.focus();
    } catch {
      // Ignored if browser disallows focus
    }

    if (pipWindow && !pipWindow.closed) {
      try {
        const w = Math.min(window.screen.availWidth - 48, 920);
        const h = Math.min(window.screen.availHeight - 64, 560);
        pipWindow.resizeTo(w, h);
        pipWindow.moveTo(
          Math.max(0, Math.round((window.screen.availWidth - w) / 2)),
          Math.max(0, Math.round((window.screen.availHeight - h) / 2)),
        );
        pipWindow.focus();
      } catch {
        // Browser prevented programmatic resize/move
      }
    }

    let flag = false;
    const label = activeIncoming.kind === 'phone' ? 'ارفع سماعة الهاتف!' : 'ملاحظة جديدة!';
    document.title = `(${label}) ${DEFAULT_TITLE}`;
    if (titleBlinkRef.current !== null) {
      window.clearInterval(titleBlinkRef.current);
    }
    titleBlinkRef.current = window.setInterval(() => {
      flag = !flag;
      document.title = flag ? `(${label}) ${DEFAULT_TITLE}` : DEFAULT_TITLE;
    }, 900);

    return () => {
      if (titleBlinkRef.current !== null) {
        window.clearInterval(titleBlinkRef.current);
        titleBlinkRef.current = null;
      }
    };
  }, [activeIncoming, pipWindow]);

  const sendAck = useCallback(
    (alert: OfficeAlert, status: AckStatus) => {
      stopPhoneRing();
      setSoundMutedForAlert(false);
      setActiveIncoming((curr) => (curr?.id === alert.id ? null : curr));

      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(
          JSON.stringify({
            type: 'alert:ack',
            alertId: alert.id,
            senderId: alert.senderId,
            status,
          }),
        );
      }
      showToast(status === 'picked_up' ? 'تم تأكيد رفع السماعة' : 'تم تأكيد الاطلاع');
    },
    [showToast],
  );

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const handler = (event: MessageEvent) => {
      const data = event.data;
      if (data?.type !== 'notification:clicked') return;
      if (data.action === 'picked_up' || data.action === 'seen') {
        const ws = wsRef.current;
        if (ws && ws.readyState === WebSocket.OPEN && data.alertId && data.senderId) {
          ws.send(
            JSON.stringify({
              type: 'alert:ack',
              alertId: data.alertId,
              senderId: data.senderId,
              status: data.action,
            }),
          );
        }
        setActiveIncoming((curr) => (curr?.id === data.alertId ? null : curr));
        stopPhoneRing();
      }
    };
    navigator.serviceWorker.addEventListener('message', handler);
    return () => navigator.serviceWorker.removeEventListener('message', handler);
  }, []);

  useEffect(() => {
    if (!profileSaved) return;
    let disposed = false;

    const connect = () => {
      if (disposed) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
      wsRef.current = ws;

      ws.addEventListener('open', () => {
        if (disposed) {
          ws.close();
          return;
        }
        setConnected(true);
        const p = profileRef.current;
        ws.send(
          JSON.stringify({
            type: 'presence:join',
            room: p.room,
            name: p.name,
            office: p.office,
            extension: p.extension,
          }),
        );
      });

      ws.addEventListener('message', (event) => {
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(String(event.data)) as Record<string, unknown>;
        } catch {
          return;
        }

        if (msg.type === 'presence:init') {
          setSelfId(String(msg.selfId || ''));
          setPeers(Array.isArray(msg.peers) ? (msg.peers as Peer[]) : []);
          return;
        }

        if (msg.type === 'presence:updated') {
          setPeers(Array.isArray(msg.peers) ? (msg.peers as Peer[]) : []);
          return;
        }

        if (msg.type === 'alert:received' && msg.alert && typeof msg.alert === 'object') {
          const alert = msg.alert as OfficeAlert;
          if (seenAlertIdsRef.current.has(alert.id)) return;
          seenAlertIdsRef.current.add(alert.id);

          const incoming: OfficeAlert = { ...alert, direction: 'incoming' };
          setHistory((prev) => [incoming, ...prev.filter((i) => i.id !== incoming.id)].slice(0, 15));
          setActiveIncoming(incoming);
          setSoundMutedForAlert(false);

          const p = profileRef.current;
          if (p.soundEnabled) {
            if (incoming.kind === 'phone') {
              if (p.repeatRing) startRepeatingPhoneRing();
              else playPhoneRingOnce();
            } else {
              playNoteChime();
            }
          }

          showSystemAlertNotification(incoming, swRegRef.current);
          return;
        }

        if (msg.type === 'alert:sent') {
          const count = Number(msg.recipientCount || 0);
          const id = String(msg.id || '');
          setHistory((prev) =>
            prev.map((item) => (item.id === id ? { ...item, recipientCount: count } : item)),
          );
          if (count === 0) {
            showToast('لا يوجد موظف آخر متصل حالياً', 'warn');
          } else {
            showToast(`تم الإرسال إلى ${count} ${count === 1 ? 'موظف' : 'موظفين'}`);
          }
          return;
        }

        if (msg.type === 'alert:acked') {
          const alertId = String(msg.alertId || '');
          const byName = String(msg.byName || 'موظف');
          const byId = String(msg.byId || '');
          const byOffice: OfficeId = msg.byOffice === 'office2' ? 'office2' : 'office1';
          const status: AckStatus = msg.status === 'picked_up' ? 'picked_up' : 'seen';
          const at = Number(msg.at || Date.now());

          setHistory((prev) =>
            prev.map((item) => {
              if (item.id !== alertId) return item;
              const existing = item.acks || [];
              if (existing.some((a) => a.byId === byId)) return item;
              return {
                ...item,
                acks: [...existing, { byId, byName, byOffice, status, at }],
              };
            }),
          );
          showToast(
            status === 'picked_up' ? `${byName} رفع سماعة الهاتف` : `${byName} قرأ الملاحظة`,
          );
          return;
        }

        if (msg.type === 'error:msg') {
          showToast(String(msg.message || 'تعذر الإرسال'), 'warn');
        }
      });

      ws.addEventListener('close', () => {
        setConnected(false);
        if (!disposed) {
          reconnectTimerRef.current = window.setTimeout(connect, 2200);
        }
      });

      ws.addEventListener('error', () => {
        ws.close();
      });
    };

    connect();

    return () => {
      disposed = true;
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
      }
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [profileSaved, profile.room, showToast]);

  const otherPeers = useMemo(() => peers.filter((p) => p.id !== selfId), [peers, selfId]);

  const handleSaveProfile = (e: React.FormEvent) => {
    e.preventDefault();
    unlockAudio();
    const cleanedName = draftName.trim();
    if (!cleanedName) {
      showToast('يرجى كتابة اسمك', 'warn');
      return;
    }
    const cleanedRoom = sanitizeRoomInput(draftRoom) || 'MAIN-OFFICE';
    const roomChanged = cleanedRoom !== profile.room;
    const nextProfile: ProfileSettings = {
      ...profile,
      name: cleanedName,
      office: draftOffice,
      room: cleanedRoom,
    };
    setProfile(nextProfile);
    setDraftRoom(cleanedRoom);
    setSelectedOffice(draftOffice === 'office1' ? 'office2' : 'office1');
    setProfileSaved(true);
    setEditingProfile(false);

    const url = new URL(window.location.href);
    url.searchParams.set('room', cleanedRoom);
    window.history.replaceState({}, '', url.toString());

    if (!roomChanged && wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({
          type: 'presence:update',
          name: nextProfile.name,
          office: nextProfile.office,
          extension: nextProfile.extension,
        }),
      );
    }
  };

  const handleLogout = () => {
    stopPhoneRing();
    setActiveIncoming(null);
    setSoundMutedForAlert(false);
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    try {
      localStorage.removeItem(STORAGE_PROFILE_KEY);
    } catch {
      // Ignore storage errors
    }
    setConnected(false);
    setSelfId('');
    setPeers([]);
    setSelectedUserId('');
    setNoteText('');
    setProfile((prev) => ({ ...prev, name: '', extension: '' }));
    setDraftName('');
    setDraftOffice(profile.office);
    setDraftRoom(profile.room);
    setProfileSaved(false);
    setEditingProfile(true);
  };

  const handleRequestNotifications = async () => {
    unlockAudio();
    const status = await requestNotificationPermission();
    setNotifStatus(status);
    if (status === 'granted') {
      showToast('تم تفعيل الإشعارات فوق التطبيقات');
    } else if (status === 'denied') {
      showToast('الإشعارات محظورة من المتصفح', 'warn');
    }
  };

  const handleOpenPiP = async () => {
    unlockAudio();
    if (pipWindow && !pipWindow.closed) {
      pipWindow.focus();
      return;
    }
    const docPiP = (
      window as unknown as {
        documentPictureInPicture?: {
          requestWindow: (opts: { width: number; height: number }) => Promise<Window>;
        };
      }
    ).documentPictureInPicture;
    if (!docPiP) {
      showToast('متاحة على Chrome و Edge للكمبيوتر', 'warn');
      return;
    }

    try {
      const win = await docPiP.requestWindow({ width: 320, height: 195 });
      Array.from(document.styleSheets).forEach((sheet) => {
        try {
          if (sheet.href) {
            const link = win.document.createElement('link');
            link.rel = 'stylesheet';
            link.href = sheet.href;
            win.document.head.appendChild(link);
          } else {
            const style = win.document.createElement('style');
            style.textContent = Array.from(sheet.cssRules)
              .map((r) => r.cssText)
              .join('\n');
            win.document.head.appendChild(style);
          }
        } catch {
          // Skip cross-origin stylesheet
        }
      });
      win.document.title = DEFAULT_TITLE;
      win.addEventListener('pagehide', () => setPipWindow(null));
      setPipWindow(win);
    } catch {
      showToast('تعذر فتح النافذة العائمة', 'warn');
    }
  };

  const sendAlert = useCallback(
    (
      kind: AlertKind,
      override?: { targetType: AlertTargetType; targetId?: string; targetOffice?: OfficeId; note?: string },
    ) => {
      unlockAudio();
      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN) {
        showToast('لا يوجد اتصال الآن', 'warn');
        return;
      }

      const finalTargetType = override?.targetType ?? targetType;
      const finalTargetId = override?.targetId ?? (finalTargetType === 'user' ? selectedUserId : undefined);
      const finalTargetOffice =
        override?.targetOffice ?? (finalTargetType === 'office' ? selectedOffice : undefined);
      const finalNote = (override?.note ?? noteText).trim();

      if (finalTargetType === 'user' && !finalTargetId) {
        showToast('اختر الموظف أولاً', 'warn');
        return;
      }
      if (kind === 'note' && !finalNote) {
        showToast('اكتب الملاحظة أولاً', 'warn');
        return;
      }

      const id = makeClientAlertId();
      let targetLabel = 'الجميع';
      if (finalTargetType === 'user') {
        targetLabel = peers.find((p) => p.id === finalTargetId)?.name || 'موظف';
      } else if (finalTargetType === 'office' && finalTargetOffice) {
        targetLabel = OFFICE_LABELS[finalTargetOffice];
      }

      const outgoing: OfficeAlert = {
        id,
        room: profile.room,
        kind,
        note: finalNote,
        senderId: selfId,
        senderName: profile.name,
        senderOffice: profile.office,
        senderExtension: profile.extension,
        targetType: finalTargetType,
        targetId: finalTargetId,
        targetOffice: finalTargetOffice,
        targetLabel,
        createdAt: Date.now(),
        direction: 'outgoing',
        acks: [],
      };

      setHistory((prev) => [outgoing, ...prev].slice(0, 15));

      ws.send(
        JSON.stringify({
          type: 'alert:send',
          id,
          kind,
          note: finalNote,
          targetType: finalTargetType,
          targetId: finalTargetId,
          targetOffice: finalTargetOffice,
        }),
      );

      if (!override?.note && kind === 'note') {
        setNoteText('');
      }
    },
    [noteText, peers, profile, selectedOffice, selectedUserId, selfId, showToast, targetType],
  );

  const handleCopyRoomLink = async () => {
    try {
      await navigator.clipboard.writeText(buildRoomShareUrl(profile.room));
      setLinkCopied(true);
      showToast('تم نسخ الرابط لمشاركته مع الموظفين');
      setTimeout(() => setLinkCopied(false), 2000);
    } catch {
      showToast('تعذر النسخ التلقائي', 'warn');
    }
  };

  const handleToggleAlertMute = () => {
    if (!soundMutedForAlert) {
      stopPhoneRing();
      setSoundMutedForAlert(true);
    } else if (activeIncoming?.kind === 'phone') {
      startRepeatingPhoneRing();
      setSoundMutedForAlert(false);
    }
  };

  const selectedPeer = otherPeers.find((p) => p.id === selectedUserId);

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Minimal Single-Row Header */}
      <header className="bg-white border-b border-slate-200">
        <div className="max-w-3xl mx-auto px-4 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="text-base font-bold text-slate-900 whitespace-nowrap">نداء المكتب</span>
            {profileSaved && (
              <span className="inline-flex items-center gap-1.5 text-xs text-slate-500 whitespace-nowrap">
                <span
                  className={`h-2 w-2 rounded-full ${connected ? 'bg-emerald-600' : 'bg-amber-500'}`}
                  aria-hidden="true"
                />
                <span>{connected ? 'متصل' : 'غير متصل'}</span>
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {notifStatus !== 'granted' && notifStatus !== 'unsupported' ? (
              <button
                type="button"
                onClick={handleRequestNotifications}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
              >
                <BellRing className="w-3.5 h-3.5" />
                <span>تفعيل الإشعارات</span>
              </button>
            ) : pipSupported ? (
              <button
                type="button"
                onClick={handleOpenPiP}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
              >
                <PictureInPicture2 className="w-3.5 h-3.5" />
                <span>{pipWindow ? 'النافذة نشطة' : 'نافذة عائمة'}</span>
              </button>
            ) : null}
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-3xl w-full mx-auto px-4 py-6 space-y-5">
        {feedback && (
          <div
            role="status"
            className={`rounded-lg px-4 py-2.5 text-sm font-medium border ${
              feedback.tone === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-amber-50 border-amber-200 text-amber-900'
            }`}
          >
            {feedback.text}
          </div>
        )}

        {/* Simple One-Step Setup */}
        {editingProfile ? (
          <section className="bg-white border border-slate-200 rounded-xl p-6 max-w-md mx-auto mt-6">
            <h1 className="text-lg font-bold text-slate-900">
              {profileSaved ? 'تعديل بياناتي' : 'دخول الموظف'}
            </h1>
            <form onSubmit={handleSaveProfile} className="mt-5 space-y-4">
              <div>
                <label htmlFor="emp-name" className="block text-xs font-semibold text-slate-700 mb-1.5">
                  الاسم
                </label>
                <input
                  id="emp-name"
                  type="text"
                  required
                  value={draftName}
                  onChange={(e) => setDraftName(e.target.value)}
                  placeholder="مثال: أحمد"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                />
              </div>

              <div>
                <span className="block text-xs font-semibold text-slate-700 mb-1.5">المكتب</span>
                <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
                  {(['office1', 'office2'] as OfficeId[]).map((officeId) => (
                    <button
                      key={officeId}
                      type="button"
                      onClick={() => setDraftOffice(officeId)}
                      className={`py-2 px-3 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                        draftOffice === officeId
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {OFFICE_LABELS[officeId]}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label htmlFor="room-name" className="block text-xs font-semibold text-slate-700 mb-1.5">
                  اسم الغرفة (حروف إنجليزية أو أرقام)
                </label>
                <input
                  id="room-name"
                  type="text"
                  dir="ltr"
                  value={draftRoom}
                  onChange={(e) => setDraftRoom(sanitizeRoomInput(e.target.value))}
                  placeholder="MAIN-OFFICE"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-mono text-left text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                />
              </div>

              <div className="pt-1 flex items-center gap-2">
                <button
                  type="submit"
                  className="flex-1 rounded-lg bg-slate-900 py-2.5 px-4 text-sm font-semibold text-white hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  {profileSaved ? 'حفظ' : 'دخول'}
                </button>
                {profileSaved && (
                  <button
                    type="button"
                    onClick={() => setEditingProfile(false)}
                    className="rounded-lg border border-slate-200 px-4 py-2.5 text-sm text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    إلغاء
                  </button>
                )}
              </div>
            </form>
          </section>
        ) : (
          <>
            {/* Compact Controls Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-slate-900">{profile.name}</span>
                <span className="text-slate-300">·</span>
                <span>{OFFICE_LABELS[profile.office]}</span>
                <span className="text-slate-300">·</span>
                <span className="font-mono text-slate-500">{profile.room}</span>
                <button
                  type="button"
                  onClick={() => {
                    setDraftName(profile.name);
                    setDraftOffice(profile.office);
                    setDraftRoom(profile.room);
                    setEditingProfile(true);
                  }}
                  className="inline-flex items-center gap-1 mr-1 text-slate-500 hover:text-slate-900 cursor-pointer"
                  title="تعديل الاسم أو المكتب أو الغرفة"
                >
                  <UserPen className="w-3.5 h-3.5" />
                  <span>تعديل</span>
                </button>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="inline-flex items-center gap-1 text-red-600 hover:text-red-700 cursor-pointer"
                  title="تسجيل الخروج والدخول باسم أو غرفة جديدة"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>خروج</span>
                </button>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setProfile((p) => ({ ...p, soundEnabled: !p.soundEnabled }));
                    unlockAudio();
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  {profile.soundEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                  <span>{profile.soundEnabled ? 'الصوت' : 'مكتوم'}</span>
                </button>

                <button
                  type="button"
                  onClick={handleCopyRoomLink}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  {linkCopied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{linkCopied ? 'تم النسخ' : 'نسخ الرابط'}</span>
                </button>

                <PWAInstallButton />
              </div>
            </div>

            {/* Main Alert Box */}
            <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              {/* Target selector */}
              <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => setTargetType('all')}
                  className={`py-2 px-2 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    targetType === 'all' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  الجميع
                </button>
                <button
                  type="button"
                  onClick={() => setTargetType('office')}
                  className={`py-2 px-2 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    targetType === 'office' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  مكتب محدد
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTargetType('user');
                    if (!selectedUserId && otherPeers.length > 0) {
                      setSelectedUserId(otherPeers[0].id);
                    }
                  }}
                  className={`py-2 px-2 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    targetType === 'user' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  موظف محدد
                </button>
              </div>

              {targetType === 'office' && (
                <div className="grid grid-cols-2 gap-2">
                  {(['office1', 'office2'] as OfficeId[]).map((oid) => (
                    <button
                      key={oid}
                      type="button"
                      onClick={() => setSelectedOffice(oid)}
                      className={`rounded-lg border py-2.5 px-3 text-xs font-semibold transition-colors cursor-pointer ${
                        selectedOffice === oid
                          ? 'border-slate-900 bg-slate-900 text-white'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {OFFICE_LABELS[oid]}
                    </button>
                  ))}
                </div>
              )}

              {targetType === 'user' && (
                <select
                  value={selectedUserId}
                  onChange={(e) => setSelectedUserId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                >
                  <option value="">
                    {otherPeers.length === 0 ? 'لا يوجد موظف آخر متصل' : 'اختر الموظف...'}
                  </option>
                  {otherPeers.map((peer) => (
                    <option key={peer.id} value={peer.id}>
                      {peer.name} · {OFFICE_LABELS[peer.office]}
                    </option>
                  ))}
                </select>
              )}

              {/* Primary Phone Alert Button */}
              <button
                type="button"
                onClick={() => sendAlert('phone')}
                disabled={!connected}
                className="w-full flex items-center justify-center gap-2 rounded-xl bg-red-600 disabled:bg-slate-300 text-white py-4 px-5 text-base font-bold hover:bg-red-700 transition-colors cursor-pointer disabled:cursor-not-allowed"
              >
                <PhoneCall className="w-5 h-5" />
                <span>
                  ارفع سماعة الهاتف
                  {targetType === 'user' && selectedPeer ? ` — ${selectedPeer.name}` : ''}
                  {targetType === 'office' ? ` — ${OFFICE_LABELS[selectedOffice]}` : ''}
                </span>
              </button>

              {/* Simple Note Input + Send */}
              <div className="flex items-center gap-2 pt-1">
                <input
                  type="text"
                  maxLength={300}
                  value={noteText}
                  onChange={(e) => setNoteText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') sendAlert('note');
                  }}
                  placeholder="أو اكتب ملاحظة سريعة..."
                  className="flex-1 rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                />
                <button
                  type="button"
                  onClick={() => sendAlert('note')}
                  disabled={!connected}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 disabled:bg-slate-300 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer disabled:cursor-not-allowed"
                >
                  <Send className="w-4 h-4" />
                  <span>إرسال</span>
                </button>
              </div>
            </section>

            {/* Connected Employees List */}
            <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
                <h2 className="text-sm font-bold text-slate-900 tabular-nums">
                  المتصلون الآن ({peers.length})
                </h2>
                <button
                  type="button"
                  onClick={() => {
                    unlockAudio();
                    playPhoneRingOnce();
                  }}
                  className="text-xs text-slate-500 hover:text-slate-900 cursor-pointer"
                >
                  تجربة الرنين
                </button>
              </div>

              <div className="divide-y divide-slate-100">
                {peers.map((peer) => {
                  const isSelf = peer.id === selfId;
                  return (
                    <div
                      key={peer.id}
                      className="flex items-center justify-between gap-3 px-5 py-3"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-slate-900 truncate">
                          {peer.name}
                          {isSelf && (
                            <span className="mr-1.5 text-xs font-normal text-slate-400">(أنت)</span>
                          )}
                        </div>
                        <div className="text-xs text-slate-500">{OFFICE_LABELS[peer.office]}</div>
                      </div>

                      {!isSelf && (
                        <button
                          type="button"
                          onClick={() => sendAlert('phone', { targetType: 'user', targetId: peer.id })}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700 transition-colors whitespace-nowrap cursor-pointer"
                        >
                          <PhoneCall className="w-3.5 h-3.5" />
                          <span>ارفع السماعة</span>
                        </button>
                      )}
                    </div>
                  );
                })}
                {otherPeers.length === 0 && (
                  <div className="px-5 py-4 text-xs text-slate-500 bg-slate-50">
                    انسخ الرابط بالأعلى وافتحه على جهاز الموظف الآخر للاتصال فوراً.
                  </div>
                )}
              </div>
            </section>

            {/* Recent Alerts (only shown when non-empty) */}
            {history.length > 0 && (
              <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-5 py-3 border-b border-slate-100 flex items-center justify-between">
                  <h2 className="text-xs font-bold text-slate-700">آخر التنبيهات</h2>
                  <button
                    type="button"
                    onClick={() => setHistory([])}
                    className="text-xs text-slate-500 hover:text-slate-900 cursor-pointer"
                  >
                    مسح
                  </button>
                </div>
                <div className="divide-y divide-slate-100">
                  {history.slice(0, 6).map((item) => {
                    const isOutgoing = item.direction === 'outgoing';
                    const ackSummary =
                      item.acks && item.acks.length > 0
                        ? item.acks
                            .map((a) => `${a.byName}: ${a.status === 'picked_up' ? 'تم الرفع' : 'اطّلع'}`)
                            .join(' · ')
                        : '';
                    return (
                      <div
                        key={item.id}
                        className="px-5 py-2.5 flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="min-w-0 truncate text-slate-700">
                          <span
                            className={`font-semibold ${
                              item.kind === 'phone' ? 'text-red-700' : 'text-amber-700'
                            }`}
                          >
                            {item.kind === 'phone' ? 'هاتف' : 'ملاحظة'}
                          </span>
                          <span className="mx-1.5 text-slate-300">·</span>
                          <span>
                            {isOutgoing ? `إلى ${item.targetLabel}` : `من ${item.senderName}`}
                          </span>
                          {item.note && (
                            <>
                              <span className="mx-1.5 text-slate-300">·</span>
                              <span className="text-slate-500">{item.note}</span>
                            </>
                          )}
                        </div>
                        <div className="flex items-center gap-2 shrink-0 text-slate-500">
                          {ackSummary && <span className="text-emerald-700 font-medium">{ackSummary}</span>}
                          <span className="font-mono tabular-nums">{formatTime(item.createdAt)}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}
          </>
        )}
      </main>

      <IncomingAlertOverlay
        alert={activeIncoming}
        soundMuted={soundMutedForAlert}
        onToggleMute={handleToggleAlertMute}
        onAck={sendAck}
        onDismiss={() => {
          stopPhoneRing();
          setActiveIncoming(null);
        }}
      />

      <FloatingWidgetPortal
        pipWindow={pipWindow}
        connected={connected}
        peerCount={peers.length}
        selfOffice={profile.office}
        activeAlert={activeIncoming}
        onAck={sendAck}
        onDismiss={() => {
          stopPhoneRing();
          setActiveIncoming(null);
        }}
        onQuickCallAll={() => sendAlert('phone', { targetType: 'all' })}
        onClose={() => {
          if (pipWindow && !pipWindow.closed) pipWindow.close();
          setPipWindow(null);
        }}
      />
    </div>
  );
}
