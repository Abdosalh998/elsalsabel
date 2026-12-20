import { useState, useEffect, useCallback } from 'react';
import {
  Wallet, RefreshCw, Banknote, Smartphone, Zap, Landmark,
  ArrowDownLeft, ArrowUpRight, Building2, Clock, Layers
} from 'lucide-react';
import Modal from '../common/Modal';
import { adminService } from '../../services/admin.service';
import toast from 'react-hot-toast';

const fmt = (n) =>
  Number(n || 0).toLocaleString('ar-EG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const fmtDate = (d) => {
  if (!d) return '-';
  try {
    return new Date(d).toLocaleDateString('ar-EG', { year: 'numeric', month: '2-digit', day: '2-digit' });
  } catch {
    return String(d).slice(0, 10);
  }
};

const CHANNEL_STYLE = {
  cash: {
    label: 'نقدي (كاش)',
    color: '#16a34a',
    bg: 'rgba(22, 163, 74, 0.08)',
    border: 'rgba(22, 163, 74, 0.25)',
    icon: Banknote,
    desc: 'السيولة النقدية الفعلية بالخزينة',
  },
  instapay: {
    label: 'إنستا باي',
    color: '#7c3aed',
    bg: 'rgba(124, 58, 237, 0.08)',
    border: 'rgba(124, 58, 237, 0.25)',
    icon: Zap,
    desc: 'التحويلات اللحظية عبر إنستا باي',
  },
  wallet: {
    label: 'محفظة إلكترونية',
    color: '#d97706',
    bg: 'rgba(217, 119, 6, 0.08)',
    border: 'rgba(217, 119, 6, 0.25)',
    icon: Smartphone,
    desc: 'فودافون كاش / المحافظ الإلكترونية',
  },
  bank: {
    label: 'تحويل / إيداع بنكي',
    color: '#2563eb',
    bg: 'rgba(37, 99, 235, 0.08)',
    border: 'rgba(37, 99, 235, 0.25)',
    icon: Landmark,
    desc: 'الحسابات والتحويلات البنكية',
  },
};

const SOURCE_LABELS = {
  treasury: 'وارد خزينة',
  expense: 'مصروفات',
  purchase: 'مشتريات',
  transfer_out: 'تحويل فرع صادر',
  transfer_in: 'تحويل فرع وارد',
  channel_transfer: 'تحويل بين القنوات',
};

const AdminTreasuryOverlay = ({
  isOpen,
  onClose,
  branchId = null,
  branchName = '',
  onOpenTreasuryTab = null,
  onSelectBranch = null,
}) => {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);

  const fetchLive = useCallback(async () => {
    if (!isOpen) return;
    setLoading(true);
    try {
      const res = branchId
        ? await adminService.getBranchTreasuryBreakdown(branchId)
        : await adminService.getTreasuryOverview();
      setData(res.data || null);
    } catch {
      toast.error('تعذر تحميل تفاصيل الخزينة اللحظية');
    } finally {
      setLoading(false);
    }
  }, [isOpen, branchId]);

  useEffect(() => {
    if (isOpen) {
      setData(null);
      fetchLive();
    }
  }, [isOpen, branchId, fetchLive]);

  const isBranchMode = Boolean(branchId);
  const cashBal = Number(data?.cash_balance || 0);
  const allTotal = Number(data?.all_channels_total || 0);
  const nonCashTotal = Number((allTotal - cashBal).toFixed(2));
  const channelsList = data?.channel_details || [];
  const totalAbs = channelsList.reduce((s, c) => s + Math.max(0, Number(c.balance || 0)), 0);

  const title = isBranchMode
    ? `تفاصيل السيولة والخزينة — ${data?.branch?.name || branchName || 'الفرع'}`
    : 'تفاصيل السيولة الكلية لجميع الفروع وطرق الدفع';

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={title} maxWidth="920px">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 18, direction: 'rtl' }}>
        {/* Live Sync Header Strip */}
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 10,
            padding: '10px 14px',
            borderRadius: 10,
            background: 'var(--bg-secondary)',
            border: '1px solid var(--border)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.82rem', color: 'var(--text-muted)' }}>
            <span
              style={{
                width: 8,
                height: 8,
                borderRadius: '50%',
                background: '#16a34a',
                boxShadow: '0 0 0 3px rgba(22,163,74,0.2)',
                display: 'inline-block',
              }}
            />
            <span>قراءة لحظية مباشرة من موديول الخزينة (متضمنة العهد والتحويلات)</span>
            {data?.fetched_at && (
              <span style={{ fontSize: '0.75rem', opacity: 0.8 }}>
                • {new Date(data.fetched_at).toLocaleTimeString('ar-EG')}
              </span>
            )}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={fetchLive}
              disabled={loading}
              style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.8rem' }}
            >
              <RefreshCw size={14} className={loading ? 'spin' : ''} />
              {loading ? 'جاري التحديث...' : 'تحديث لحظي'}
            </button>
            {isBranchMode && onOpenTreasuryTab && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => {
                  onClose();
                  onOpenTreasuryTab();
                }}
                style={{ fontSize: '0.8rem' }}
              >
                فتح سجل الخزينة والسيولة
              </button>
            )}
          </div>
        </div>

        {loading && !data ? (
          <div className="loading-overlay" style={{ minHeight: 240 }}>
            <div className="spinner" />
          </div>
        ) : data ? (
          <>
            {/* Top Summary Banner: Cash vs Electronic/Bank vs Grand Total */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 12 }}>
              <div
                style={{
                  padding: 14,
                  borderRadius: 12,
                  background: 'rgba(22, 163, 74, 0.08)',
                  border: '1px solid rgba(22, 163, 74, 0.25)',
                }}
              >
                <div style={{ fontSize: '0.78rem', color: '#15803d', fontWeight: 700 }}>رصيد الكاش الفعلي (الظاهر بالكارت)</div>
                <div style={{ fontSize: '1.35rem', fontWeight: 800, color: '#16a34a', marginTop: 4 }}>
                  {fmt(cashBal)} ج.م
                </div>
              </div>

              <div
                style={{
                  padding: 14,
                  borderRadius: 12,
                  background: 'rgba(124, 58, 237, 0.07)',
                  border: '1px solid rgba(124, 58, 237, 0.22)',
                }}
              >
                <div style={{ fontSize: '0.78rem', color: '#6d28d9', fontWeight: 700 }}>أرصدة القنوات غير النقدية (إنستاباي / محفظة / بنك)</div>
                <div style={{ fontSize: '1.35rem', fontWeight: 800, color: '#7c3aed', marginTop: 4 }}>
                  {fmt(nonCashTotal)} ج.م
                </div>
              </div>

              <div
                style={{
                  padding: 14,
                  borderRadius: 12,
                  background: 'rgba(37, 99, 235, 0.08)',
                  border: '1px solid rgba(37, 99, 235, 0.25)',
                }}
              >
                <div style={{ fontSize: '0.78rem', color: '#1d4ed8', fontWeight: 700 }}>إجمالي السيولة بجميع طرق الدفع</div>
                <div style={{ fontSize: '1.35rem', fontWeight: 800, color: '#2563eb', marginTop: 4 }}>
                  {fmt(allTotal)} ج.م
                </div>
              </div>
            </div>

            {/* 4 Payment Channel Cards */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 12 }}>
              {channelsList.map((cd) => {
                const st = CHANNEL_STYLE[cd.key] || CHANNEL_STYLE.cash;
                const Icon = st.icon;
                const pct = totalAbs > 0 ? Math.max(0, Math.round((Math.max(0, cd.balance) / totalAbs) * 100)) : 0;
                return (
                  <div
                    key={cd.key}
                    style={{
                      padding: 14,
                      borderRadius: 12,
                      background: st.bg,
                      border: `1px solid ${st.border}`,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 6,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span style={{ fontWeight: 700, fontSize: '0.88rem', color: st.color }}>{st.label}</span>
                      <Icon size={18} color={st.color} />
                    </div>
                    <div style={{ fontSize: '1.25rem', fontWeight: 800, color: cd.balance < 0 ? '#dc2626' : 'var(--text-primary)' }}>
                      {fmt(cd.balance)} ج.م
                    </div>
                    <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>{st.desc}</div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.73rem', marginTop: 2, paddingTop: 6, borderTop: `1px dashed ${st.border}` }}>
                      <span style={{ color: '#16a34a' }}>وارد: {fmt(cd.inflows?.total)}</span>
                      <span style={{ color: '#dc2626' }}>صادر: {fmt(cd.outflows?.total)}</span>
                      <span style={{ fontWeight: 700, color: st.color }}>{pct}%</span>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Channel Flow Breakdown Table */}
            <div>
              <h4 style={{ fontSize: '0.92rem', fontWeight: 700, marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
                <Layers size={16} color="var(--primary)" /> تفصيل مصادر الوارد والمنصرف لكل طريقة دفع
              </h4>
              <div style={{ overflowX: 'auto', border: '1px solid var(--border)', borderRadius: 10 }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'right', fontSize: '0.8rem' }}>
                  <thead>
                    <tr style={{ background: 'var(--bg-secondary)', borderBottom: '1px solid var(--border)' }}>
                      <th style={{ padding: '9px 10px' }}>طريقة الدفع</th>
                      <th style={{ padding: '9px 10px' }}>وارد خزينة</th>
                      <th style={{ padding: '9px 10px' }}>تحويلات واردة + عهد</th>
                      <th style={{ padding: '9px 10px' }}>مصروفات ومشتريات</th>
                      <th style={{ padding: '9px 10px' }}>صرف عهد وتحويلات صادرة</th>
                      <th style={{ padding: '9px 10px' }}>تحويل داخلي (صافي)</th>
                      <th style={{ padding: '9px 10px' }}>الصافي المتاح الآن</th>
                    </tr>
                  </thead>
                  <tbody>
                    {channelsList.map((cd) => {
                      const st = CHANNEL_STYLE[cd.key] || CHANNEL_STYLE.cash;
                      const otherIn = Number(cd.inflows?.transfers_in || 0) + Number(cd.inflows?.custody_in || 0);
                      const expPur = Number(cd.outflows?.expenses || 0) + Number(cd.outflows?.purchases || 0);
                      const otherOut = Number(cd.outflows?.transfers_out || 0) + Number(cd.outflows?.custody_out || 0);
                      const chTrfNet = Number(cd.inflows?.channel_transfers_in || 0) - Number(cd.outflows?.channel_transfers_out || 0);
                      return (
                        <tr key={cd.key} style={{ borderBottom: '1px solid var(--border)' }}>
                          <td style={{ padding: '8px 10px', fontWeight: 700, color: st.color }}>{st.label}</td>
                          <td style={{ padding: '8px 10px', color: '#16a34a', fontWeight: 600 }}>{fmt(cd.inflows?.treasury)}</td>
                          <td style={{ padding: '8px 10px', color: '#16a34a' }}>{fmt(otherIn)}</td>
                          <td style={{ padding: '8px 10px', color: '#dc2626' }}>{fmt(expPur)}</td>
                          <td style={{ padding: '8px 10px', color: '#dc2626' }}>{fmt(otherOut)}</td>
                          <td style={{ padding: '8px 10px', fontWeight: 600, color: chTrfNet >= 0 ? '#16a34a' : '#dc2626' }}>
                            {chTrfNet > 0 ? `+${fmt(chTrfNet)}` : fmt(chTrfNet)}
                          </td>
                          <td style={{ padding: '8px 10px', fontWeight: 800, color: cd.balance < 0 ? '#dc2626' : st.color }}>
                            {fmt(cd.balance)} ج.م
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Branch Mode: Custom Payment Types + Recent Movements */}
            {isBranchMode ? (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 14 }}>
                {/* Registered Payment Types */}
                {Array.isArray(data.payment_types) && data.payment_types.length > 0 && (
                  <div style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 12 }}>
                    <h4 style={{ fontSize: '0.88rem', fontWeight: 700, marginBottom: 10, display: 'flex', alignItems: 'center', gap: 6 }}>
                      <Wallet size={15} color="#2563eb" /> طرق الدفع المسجلة بالفرع (إجمالي المقبوضات)
                    </h4>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      {data.payment_types.map((pt) => {
                        const st = CHANNEL_STYLE[pt.channel] || CHANNEL_STYLE.cash;
                        return (
                          <div
                            key={pt.id}
                            style={{
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                              padding: '7px 10px',
                              borderRadius: 8,
                              background: 'var(--bg-secondary)',
                              fontSize: '0.82rem',
                            }}
                          >
                            <div>
                              <strong>{pt.name}</strong>
                              <span style={{ fontSize: '0.72rem', color: st.color, marginRight: 6 }}>({st.label})</span>
                            </div>
                            <strong style={{ color: st.color }}>{fmt(pt.total_in)} ج.م</strong>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Recent Movements */}
                <div style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 12 }}>
                  <h4 style={{ fontSize: '0.88rem', fontWeight: 700, marginBottom: 10, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Clock size={15} color="#7c3aed" /> أحدث الحركات المالية بالفرع
                  </h4>
                  {(!data.recent_movements || data.recent_movements.length === 0) ? (
                    <div style={{ color: 'var(--text-muted)', fontSize: '0.82rem', padding: '16px 0', textAlign: 'center' }}>
                      لا توجد حركات مسجلة بالخزينة حتى الآن
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 240, overflowY: 'auto' }}>
                      {data.recent_movements.map((mv, idx) => {
                        const st = CHANNEL_STYLE[mv.channel] || CHANNEL_STYLE.cash;
                        const isIn = mv.direction === 'in';
                        return (
                          <div
                            key={`${mv.source}-${mv.id}-${idx}`}
                            style={{
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                              gap: 8,
                              padding: '7px 10px',
                              borderRadius: 8,
                              background: 'var(--bg-secondary)',
                              fontSize: '0.78rem',
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                              {isIn ? <ArrowDownLeft size={14} color="#16a34a" /> : <ArrowUpRight size={14} color="#dc2626" />}
                              <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                <span style={{ fontWeight: 700 }}>{SOURCE_LABELS[mv.source] || mv.payment_type_name}</span>
                                <span style={{ color: st.color, marginRight: 5 }}>• {st.label}</span>
                                {mv.notes && <div style={{ color: 'var(--text-muted)', fontSize: '0.72rem' }}>{mv.notes}</div>}
                              </div>
                            </div>
                            <div style={{ textAlign: 'left', flexShrink: 0 }}>
                              <div style={{ fontWeight: 800, color: isIn ? '#16a34a' : mv.direction === 'transfer' ? '#7c3aed' : '#dc2626' }}>
                                {isIn ? '+' : mv.direction === 'out' ? '-' : ''}{fmt(mv.amount)} ج.م
                              </div>
                              <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>{fmtDate(mv.date)}</div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              /* Overview Mode: Cross-branch Breakdown Table */
              <div>
                <h4 style={{ fontSize: '0.92rem', fontWeight: 700, marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Building2 size={16} color="var(--primary)" /> توزيع السيولة حسب الفرع وطريقة الدفع
                </h4>
                <div style={{ overflowX: 'auto', border: '1px solid var(--border)', borderRadius: 10 }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'right', fontSize: '0.82rem' }}>
                    <thead>
                      <tr style={{ background: 'var(--bg-secondary)', borderBottom: '1px solid var(--border)' }}>
                        <th style={{ padding: '9px 10px' }}>الفرع</th>
                        <th style={{ padding: '9px 10px' }}>نقدي (كاش)</th>
                        <th style={{ padding: '9px 10px' }}>إنستا باي</th>
                        <th style={{ padding: '9px 10px' }}>محفظة إلكترونية</th>
                        <th style={{ padding: '9px 10px' }}>تحويل بنكي</th>
                        <th style={{ padding: '9px 10px' }}>إجمالي السيولة</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(data.branches || []).map((row) => (
                        <tr
                          key={row.branch.id}
                          onClick={() => onSelectBranch && onSelectBranch(row.branch)}
                          style={{
                            borderBottom: '1px solid var(--border)',
                            cursor: onSelectBranch ? 'pointer' : 'default',
                          }}
                        >
                          <td style={{ padding: '9px 10px', fontWeight: 700 }}>
                            {row.branch.name}
                            <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginRight: 6 }}>
                              ({row.branch.code})
                            </span>
                          </td>
                          <td style={{ padding: '9px 10px', fontWeight: 700, color: '#16a34a' }}>{fmt(row.channels?.cash)}</td>
                          <td style={{ padding: '9px 10px', fontWeight: 600, color: '#7c3aed' }}>{fmt(row.channels?.instapay)}</td>
                          <td style={{ padding: '9px 10px', fontWeight: 600, color: '#d97706' }}>{fmt(row.channels?.wallet)}</td>
                          <td style={{ padding: '9px 10px', fontWeight: 600, color: '#2563eb' }}>{fmt(row.channels?.bank)}</td>
                          <td style={{ padding: '9px 10px', fontWeight: 800, color: 'var(--primary)' }}>{fmt(row.all_channels_total)} ج.م</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </>
        ) : null}
      </div>
    </Modal>
  );
};

export default AdminTreasuryOverlay;
