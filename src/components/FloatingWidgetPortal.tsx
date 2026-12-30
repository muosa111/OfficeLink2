import React from 'react';
import { createPortal } from 'react-dom';
import { PhoneCall, MessageSquareText, Check, X } from 'lucide-react';
import { OFFICE_LABELS, type OfficeAlert, type OfficeId } from '../types';

interface FloatingWidgetPortalProps {
  pipWindow: Window | null;
  connected: boolean;
  peerCount: number;
  selfOffice: OfficeId;
  activeAlert: OfficeAlert | null;
  onAck: (alert: OfficeAlert, status: 'picked_up' | 'seen') => void;
  onDismiss: () => void;
  onQuickCallAll: () => void;
  onClose: () => void;
}

export const FloatingWidgetPortal: React.FC<FloatingWidgetPortalProps> = ({
  pipWindow,
  connected,
  peerCount,
  selfOffice,
  activeAlert,
  onAck,
  onDismiss,
  onQuickCallAll,
  onClose,
}) => {
  if (!pipWindow || pipWindow.closed) return null;

  const isPhone = activeAlert?.kind === 'phone';
  const container = pipWindow.document.body;

  return createPortal(
    <div
      dir="rtl"
      className={`min-h-screen w-full flex flex-col justify-between transition-colors ${
        activeAlert
          ? isPhone
            ? 'bg-red-600 text-white p-6'
            : 'bg-amber-600 text-white p-6'
          : 'bg-slate-900 text-slate-50 p-4'
      }`}
      style={{ fontFamily: '"IBM Plex Sans Arabic", system-ui, sans-serif' }}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs sm:text-sm font-medium opacity-90">
          <span
            className={`h-2.5 w-2.5 rounded-full ${
              activeAlert ? 'bg-white' : connected ? 'bg-emerald-400' : 'bg-slate-500'
            }`}
          />
          <span>
            {activeAlert
              ? isPhone
                ? 'نداء هاتف عاجل'
                : 'ملاحظة واردة'
              : `نداء المكتب · ${OFFICE_LABELS[selfOffice]}`}
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1.5 rounded-lg hover:bg-white/15 transition-colors cursor-pointer"
          aria-label="إغلاق النافذة العائمة"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {activeAlert ? (
        <div className="my-auto py-4 text-center flex flex-col items-center">
          <div className="mb-3 flex h-16 w-16 items-center justify-center rounded-full bg-white/20">
            {isPhone ? (
              <PhoneCall className="w-9 h-9 text-white" />
            ) : (
              <MessageSquareText className="w-9 h-9 text-white" />
            )}
          </div>
          <div className="font-bold text-3xl sm:text-4xl leading-tight">
            {isPhone ? 'ارفع سماعة الهاتف الآن' : 'ملاحظة جديدة'}
          </div>
          <p className="mt-2 text-base opacity-95">
            من {activeAlert.senderName} · {OFFICE_LABELS[activeAlert.senderOffice]}
            {activeAlert.senderExtension ? ` · تحويلة ${activeAlert.senderExtension}` : ''}
          </p>
          {activeAlert.note && (
            <p className="mt-4 w-full max-w-lg text-lg bg-black/20 rounded-xl px-4 py-3 leading-relaxed">
              {activeAlert.note}
            </p>
          )}
        </div>
      ) : (
        <div className="my-3">
          <p className="text-sm font-semibold">جاهز للعرض فوق جميع البرامج</p>
          <p className="mt-1 text-xs text-slate-300 tabular-nums">
            {connected ? `المتصلون الآن: ${peerCount}` : 'جاري إعادة الاتصال...'}
          </p>
        </div>
      )}

      {activeAlert ? (
        <div className="flex items-center gap-3 max-w-md mx-auto w-full">
          <button
            type="button"
            onClick={() => onAck(activeAlert, isPhone ? 'picked_up' : 'seen')}
            className="flex-1 flex items-center justify-center gap-2 rounded-xl bg-white text-slate-900 py-3.5 px-5 text-base font-bold hover:bg-slate-100 transition-colors cursor-pointer"
          >
            <Check className="w-5 h-5" />
            <span>{isPhone ? 'تم رفع السماعة' : 'تم الاطلاع'}</span>
          </button>
          <button
            type="button"
            onClick={onDismiss}
            className="rounded-xl bg-black/25 px-4 py-3.5 text-sm font-semibold hover:bg-black/35 transition-colors cursor-pointer"
          >
            إخفاء
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={onQuickCallAll}
          disabled={!connected || peerCount <= 1}
          className="w-full flex items-center justify-center gap-2 rounded-lg bg-red-600 disabled:bg-slate-700 disabled:text-slate-400 text-white py-2 px-3 text-xs font-semibold hover:bg-red-500 transition-colors cursor-pointer disabled:cursor-not-allowed"
        >
          <PhoneCall className="w-3.5 h-3.5" />
          <span>تنبيه هاتف للجميع</span>
        </button>
      )}
    </div>,
    container,
  );
};
