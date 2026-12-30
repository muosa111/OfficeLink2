import React from 'react';
import { PhoneCall, MessageSquareText, Check, Volume2, VolumeX, X } from 'lucide-react';
import { OFFICE_LABELS, type OfficeAlert } from '../types';

interface IncomingAlertOverlayProps {
  alert: OfficeAlert | null;
  soundMuted: boolean;
  onToggleMute: () => void;
  onAck: (alert: OfficeAlert, status: 'picked_up' | 'seen') => void;
  onDismiss: () => void;
}

export const IncomingAlertOverlay: React.FC<IncomingAlertOverlayProps> = ({
  alert,
  soundMuted,
  onToggleMute,
  onAck,
  onDismiss,
}) => {
  if (!alert) return null;

  const isPhone = alert.kind === 'phone';
  const timeStr = new Date(alert.createdAt).toLocaleTimeString('ar-EG', {
    hour: '2-digit',
    minute: '2-digit',
  });

  return (
    <div
      className={`fixed inset-0 z-50 flex flex-col justify-between p-6 sm:p-10 text-white ${
        isPhone ? 'bg-red-600' : 'bg-amber-600'
      }`}
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="incoming-alert-title"
    >
      {/* Top Bar */}
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-2 text-sm sm:text-base font-semibold opacity-95">
          {isPhone ? <PhoneCall className="w-5 h-5" /> : <MessageSquareText className="w-5 h-5" />}
          <span>{isPhone ? 'نداء هاتف عاجل' : 'ملاحظة فورية'}</span>
          <span className="opacity-60">·</span>
          <span className="font-mono tabular-nums text-sm opacity-90">{timeStr}</span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onToggleMute}
            className="inline-flex items-center gap-1.5 rounded-xl bg-black/20 hover:bg-black/30 px-3.5 py-2 text-xs sm:text-sm font-medium transition-colors cursor-pointer"
            title={soundMuted ? 'تشغيل الصوت' : 'كتم الرنين'}
          >
            {soundMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            <span>{soundMuted ? 'تشغيل الصوت' : 'كتم'}</span>
          </button>
          <button
            type="button"
            onClick={onDismiss}
            className="inline-flex items-center gap-1 rounded-xl bg-black/20 hover:bg-black/30 p-2 transition-colors cursor-pointer"
            title="إغلاق"
            aria-label="إغلاق"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Full-Screen Center Message */}
      <div className="flex-1 flex flex-col items-center justify-center text-center max-w-4xl mx-auto w-full px-2">
        <div className="mb-6 flex h-24 w-24 sm:h-28 sm:w-28 items-center justify-center rounded-full bg-white/20 animate-ring-gentle">
          {isPhone ? (
            <PhoneCall className="w-12 h-12 sm:w-14 sm:h-14 text-white" />
          ) : (
            <MessageSquareText className="w-12 h-12 sm:w-14 sm:h-14 text-white" />
          )}
        </div>

        <h2
          id="incoming-alert-title"
          className="text-4xl sm:text-6xl font-bold tracking-tight leading-tight text-balance"
        >
          {isPhone ? 'ارفع سماعة الهاتف الآن' : 'ملاحظة جديدة'}
        </h2>

        <p className="mt-4 text-lg sm:text-2xl font-medium opacity-95">
          من {alert.senderName} · {OFFICE_LABELS[alert.senderOffice]}
          {alert.senderExtension ? ` · تحويلة ${alert.senderExtension}` : ''}
        </p>

        {alert.note && (
          <div className="mt-6 w-full max-w-2xl rounded-2xl bg-black/20 px-6 py-5 text-xl sm:text-3xl font-medium leading-relaxed">
            {alert.note}
          </div>
        )}
      </div>

      {/* Bottom Giant Action Buttons */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-3 max-w-xl mx-auto w-full">
        <button
          type="button"
          onClick={() => onAck(alert, isPhone ? 'picked_up' : 'seen')}
          className="flex-1 flex items-center justify-center gap-2.5 rounded-2xl bg-white text-slate-900 py-4 sm:py-5 px-8 text-lg sm:text-xl font-bold shadow-lg hover:bg-slate-100 transition-colors cursor-pointer"
        >
          <Check className="w-6 h-6" />
          <span>{isPhone ? 'تم رفع السماعة' : 'تم الاطلاع'}</span>
        </button>

        <button
          type="button"
          onClick={onDismiss}
          className="rounded-2xl bg-black/25 hover:bg-black/35 py-4 sm:py-5 px-6 text-base font-semibold text-white transition-colors cursor-pointer"
        >
          إغلاق
        </button>
      </div>
    </div>
  );
};
