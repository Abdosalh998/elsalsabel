import { useState, useEffect, useCallback } from 'react';
import { BellRing, AlertTriangle, Info, CheckCircle2, ShieldAlert } from 'lucide-react';
import toast from 'react-hot-toast';
import { format } from 'date-fns';
import { supportService } from '../../services/support.service';
import { useAuth } from '../../context/AuthContext';

const PRIORITY_STYLES = {
  urgent: {
    label: 'تنبيه عاجل من الدعم الفني (IT)',
    bg: '#FEF2F2',
    border: '#EF4444',
    headerBg: 'linear-gradient(135deg, #DC2626, #991B1B)',
    badgeBg: '#FEE2E2',
    badgeColor: '#B91C1C',
    icon: ShieldAlert,
  },
  warning: {
    label: 'تنبيه هام من الدعم الفني (IT)',
    bg: '#FFFBEB',
    border: '#F59E0B',
    headerBg: 'linear-gradient(135deg, #D97706, #B45309)',
    badgeBg: '#FEF3C7',
    badgeColor: '#92400E',
    icon: AlertTriangle,
  },
  info: {
    label: 'رسالة من فريق الدعم الفني (IT)',
    bg: '#EFF6FF',
    border: '#2563EB',
    headerBg: 'linear-gradient(135deg, #1D4ED8, #1E3A8A)',
    badgeBg: '#DBEAFE',
    badgeColor: '#1E40AF',
    icon: Info,
  },
};

const ITAnnouncementModal = () => {
  const { user } = useAuth();
  const [pendingList, setPendingList] = useState([]);
  const [submitting, setSubmitting] = useState(false);

  const fetchPending = useCallback(async () => {
    if (!user || user.role === 'it_support') return;
    try {
      const res = await supportService.getPendingAnnouncements();
      if (res.success && Array.isArray(res.data)) {
        setPendingList(res.data);
      }
    } catch {
      // ignore transient network errors
    }
  }, [user]);

  useEffect(() => {
    fetchPending();
    const timer = setInterval(fetchPending, 60000);
    return () => clearInterval(timer);
  }, [fetchPending]);

  if (!user || user.role === 'it_support' || pendingList.length === 0) {
    return null;
  }

  const current = pendingList[0];
  const cfg = PRIORITY_STYLES[current.priority] || PRIORITY_STYLES.info;
  const Icon = cfg.icon;

  const handleAcknowledge = async () => {
    setSubmitting(true);
    try {
      const res = await supportService.acknowledgeAnnouncement(current.id);
      if (res.success) {
        toast.success('تم تأكيد استلام الرسالة');
        setPendingList((prev) => prev.filter((item) => item.id !== current.id));
      }
    } catch {
      toast.error('تعذر تأكيد الاستلام، حاول مرة أخرى');
    } finally {
      setSubmitting(false);
    }
  };

  let formattedDate = '';
  try {
    formattedDate = format(new Date(current.created_at), 'yyyy/MM/dd - hh:mm a');
  } catch {
    formattedDate = '';
  }

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9999,
        background: 'rgba(15, 23, 42, 0.72)',
        backdropFilter: 'blur(5px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
        direction: 'rtl',
      }}
    >
      <div
        style={{
          width: '100%',
          maxWidth: 540,
          background: '#FFFFFF',
          borderRadius: 18,
          overflow: 'hidden',
          boxShadow: '0 25px 60px rgba(0, 0, 0, 0.35)',
          border: `2px solid ${cfg.border}`,
        }}
      >
        {/* Top Banner */}
        <div
          style={{
            background: cfg.headerBg,
            color: '#FFFFFF',
            padding: '18px 22px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div
              style={{
                width: 42,
                height: 42,
                borderRadius: 12,
                background: 'rgba(255,255,255,0.18)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <Icon size={22} color="#FFFFFF" />
            </div>
            <div>
              <div style={{ fontSize: 12, opacity: 0.9, fontWeight: 600 }}>{cfg.label}</div>
              <h3 style={{ margin: '2px 0 0', fontSize: 17, fontWeight: 800, color: '#FFFFFF' }}>
                {current.title}
              </h3>
            </div>
          </div>
          {pendingList.length > 1 && (
            <span
              style={{
                background: 'rgba(255,255,255,0.22)',
                padding: '4px 10px',
                borderRadius: 20,
                fontSize: 12,
                fontWeight: 700,
                whiteSpace: 'nowrap',
              }}
            >
              متبقي {pendingList.length} رسائل
            </span>
          )}
        </div>

        {/* Body */}
        <div style={{ padding: '20px 22px' }}>
          <div
            style={{
              background: cfg.bg,
              border: `1px solid ${cfg.border}40`,
              borderRadius: 12,
              padding: '16px 18px',
              fontSize: 14.5,
              lineHeight: 1.85,
              color: '#0F172A',
              whiteSpace: 'pre-wrap',
              maxHeight: 280,
              overflowY: 'auto',
            }}
          >
            {current.message}
          </div>

          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              marginTop: 14,
              fontSize: 12,
              color: '#64748B',
            }}
          >
            <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
              <BellRing size={14} /> المرسل: {current.sender_name || 'فريق الدعم الفني'}
            </span>
            {formattedDate && <span>{formattedDate}</span>}
          </div>
        </div>

        {/* Mandatory Ack Footer */}
        <div
          style={{
            padding: '14px 22px 18px',
            background: '#F8FAFC',
            borderTop: '1px solid #E2E8F0',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <span style={{ fontSize: 12, color: '#64748B', fontWeight: 600 }}>
            يجب تأكيد استلام الرسالة للمتابعة في النظام
          </span>
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleAcknowledge}
            disabled={submitting}
            style={{
              padding: '10px 22px',
              fontSize: 14,
              fontWeight: 800,
              display: 'flex',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <CheckCircle2 size={18} />
            {submitting ? 'جاري التأكيد...' : 'موافق — تم الاستلام'}
          </button>
        </div>
      </div>
    </div>
  );
};

export default ITAnnouncementModal;
