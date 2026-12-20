import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Landmark, Receipt, HandCoins, ArrowLeftRight, Package, Users, Truck, Flame, Fuel, RefreshCw, ArrowUpRight, ArrowDownLeft, RotateCcw, AlertTriangle
} from 'lucide-react';
import toast from 'react-hot-toast';
import { useAuth } from '../../context/AuthContext';
import { factoryReportsService } from '../../services/factoryReports.service';
import Modal from '../../components/common/Modal';

const fmt = (n, d = 2) => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });

const STATUS_BADGE = {
  pending: { label: 'معلق', bg: '#FEF3C7', color: '#B45309' },
  completed: { label: 'مكتمل', bg: '#DCFCE7', color: '#16A34A' },
  rejected: { label: 'مرفوض', bg: '#FEE2E2', color: '#DC2626' },
  cancelled: { label: 'ملغي', bg: '#F1F5F9', color: '#64748B' },
};

const FactoryDashboard = () => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [isResetModalOpen, setIsResetModalOpen] = useState(false);
  const [resetting, setResetting] = useState(false);

  const loadStats = useCallback(async () => {
    setLoading(true);
    try {
      const res = await factoryReportsService.getDashboard();
      if (res.success) setData(res.data);
    } catch {
      toast.error('تعذر تحميل إحصائيات لوحة المصنع');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadStats();
  }, [loadStats]);

  const handleResetBranch = async (e) => {
    e.preventDefault();
    setResetting(true);
    try {
      const res = await factoryReportsService.resetBranchData({ confirmed: true });
      toast.success(res.message || 'تمت إعادة تهيئة بيانات فرع المصنع بنجاح');
      setIsResetModalOpen(false);
      await loadStats();
    } catch (err) {
      toast.error(err?.response?.data?.message || 'تعذر إعادة تهيئة بيانات الفرع');
    } finally {
      setResetting(false);
    }
  };

  if (loading && !data) {
    return (
      <div className="page-container" style={{ direction: 'rtl', textAlign: 'center', padding: 60, color: 'var(--text-muted)' }}>
        جاري تحميل لوحة تحكم المصنع...
      </div>
    );
  }

  const tr = data?.treasury || { current_balance: 0, channels: {} };
  const exp = data?.expenses || {};
  const cus = data?.custody || {};
  const trf = data?.transfers || { recent: [] };
  const inv = data?.inventory || {};
  const cust = data?.customers || {};
  const sup = data?.suppliers || {};
  const ext = data?.extrusion || {};
  const prod = data?.production || {};

  return (
    <div className="page-container" style={{ direction: 'rtl' }}>
      <div className="page-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 18 }}>
        <div>
          <h1 className="page-title">مرحباً، {user?.full_name || 'مسؤول المصنع'}</h1>
          <p className="page-subtitle">ملخص تنفيذي شامل لفرع المصنع: الخزينة، التشغيل، المخزن، العملاء، الموردين، والتحويلات</p>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }} className="no-print">
          <button className="btn btn-outline btn-sm" onClick={loadStats} disabled={loading}>
            <RefreshCw size={15} /> تحديث
          </button>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            style={{ color: '#DC2626', borderColor: '#FCA5A5', background: '#FEF2F2' }}
            onClick={() => setIsResetModalOpen(true)}
          >
            <RotateCcw size={15} /> إعادة تهيئة
          </button>
        </div>
      </div>

      {/* Row 1: Treasury, Expenses, Custody, Transfers, Inventory */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 210px), 1fr))', gap: 12, marginBottom: 16 }}>
        <div className="card" style={{ padding: 16, cursor: 'pointer', borderRight: '4px solid #16A34A' }} onClick={() => navigate('/branch/treasury')}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', color: 'var(--text-muted)', fontSize: '0.8rem' }}>
            <span>رصيد الخزينة (كاش)</span>
            <Landmark size={18} color="#16A34A" />
          </div>
          <div style={{ fontSize: '1.4rem', fontWeight: 800, color: '#16A34A', margin: '6px 0' }}>{fmt(tr.current_balance)} ج.م</div>
          <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
            بنك: {fmt(tr.channels?.bank, 0)} | انستا: {fmt(tr.channels?.instapay, 0)} | محفظة: {fmt(tr.channels?.wallet, 0)}
          </div>
        </div>

        <div className="card" style={{ padding: 16, cursor: 'pointer', borderRight: '4px solid #DC2626' }} onClick={() => navigate('/branch/expenses')}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', color: 'var(--text-muted)', fontSize: '0.8rem' }}>
            <span>مصروفات الشهر</span>
            <Receipt size={18} color="#DC2626" />
          </div>
          <div style={{ fontSize: '1.4rem', fontWeight: 800, color: '#DC2626', margin: '6px 0' }}>{fmt(exp.month_expenses)} ج.م</div>
          <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>الإجمالي الكلي: {fmt(exp.total_expenses, 0)} ج.م</div>
        </div>

        <div className="card" style={{ padding: 16, cursor: 'pointer', borderRight: '4px solid #D97706' }} onClick={() => navigate('/branch/custody')}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', color: 'var(--text-muted)', fontSize: '0.8rem' }}>
            <span>صافي العهد القائمة</span>
            <HandCoins size={18} color="#D97706" />
          </div>
          <div style={{ fontSize: '1.4rem', fontWeight: 800, color: '#D97706', margin: '6px 0' }}>{fmt(cus.net_outstanding)} ج.م</div>
          <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>عدد الأشخاص: {cus.persons_count || 0}</div>
        </div>

        <div className="card" style={{ padding: 16, cursor: 'pointer', borderRight: '4px solid #0284C7' }} onClick={() => navigate('/branch/inventory')}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', color: 'var(--text-muted)', fontSize: '0.8rem' }}>
            <span>رصيد مخزن المصنع</span>
            <Package size={18} color="#0284C7" />
          </div>
          <div style={{ fontSize: '1.4rem', fontWeight: 800, color: '#0284C7', margin: '6px 0' }}>{fmt(inv.total_available_weight, 1)} كجم</div>
          <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>{inv.items_count || 0} صنف مسجل بالمخزن</div>
        </div>

        <div className="card" style={{ padding: 16, cursor: 'pointer', borderRight: '4px solid #7C3AED' }} onClick={() => navigate('/branch/transfers')}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', color: 'var(--text-muted)', fontSize: '0.8rem' }}>
            <span>التحويلات بين الفروع</span>
            <ArrowLeftRight size={18} color="#7C3AED" />
          </div>
          <div style={{ fontSize: '1.35rem', fontWeight: 800, color: '#7C3AED', margin: '6px 0' }}>
            {(trf.pending_incoming || 0) + (trf.pending_outgoing || 0)} معلق
          </div>
          <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
            واردة: {trf.pending_incoming || 0} | صادرة: {trf.pending_outgoing || 0} | مكتمل: {trf.completed_count || 0}
          </div>
        </div>
      </div>

      {/* Row 2: Phases 1, 2, 3 Summaries */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 240px), 1fr))', gap: 12, marginBottom: 18 }}>
        <div className="card" style={{ padding: 16, cursor: 'pointer' }} onClick={() => navigate('/branch/factory/customers')}>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
            <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}><Users size={16} color="var(--primary)" /> عملاء المصنع ({cust.count || 0})</strong>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', marginBottom: 4 }}>
            <span style={{ color: '#16A34A', display: 'flex', alignItems: 'center', gap: 3 }}><ArrowUpRight size={14} /> لنا:</span>
            <strong style={{ color: '#16A34A' }}>{fmt(cust.total_receivable)} ج.م</strong>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem' }}>
            <span style={{ color: '#DC2626', display: 'flex', alignItems: 'center', gap: 3 }}><ArrowDownLeft size={14} /> علينا:</span>
            <strong style={{ color: '#DC2626' }}>{fmt(cust.total_payable)} ج.م</strong>
          </div>
        </div>

        <div className="card" style={{ padding: 16, cursor: 'pointer' }} onClick={() => navigate('/branch/factory/suppliers')}>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
            <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}><Truck size={16} color="var(--primary)" /> موردين الخامات ({sup.count || 0})</strong>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', marginBottom: 4 }}>
            <span style={{ color: '#DC2626' }}>علينا للموردين:</span>
            <strong style={{ color: '#DC2626' }}>{fmt(sup.total_payable)} ج.م</strong>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem' }}>
            <span style={{ color: '#16A34A' }}>لنا عند الموردين:</span>
            <strong style={{ color: '#16A34A' }}>{fmt(sup.total_receivable)} ج.م</strong>
          </div>
        </div>

        <div className="card" style={{ padding: 16, cursor: 'pointer' }} onClick={() => navigate('/branch/factory/extrusion-suppliers')}>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
            <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}><ArrowLeftRight size={16} color="var(--primary)" /> مصانع تشغيل القطاعات ({ext.count || 0})</strong>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', marginBottom: 4 }}>
            <span style={{ color: '#D97706' }}>خام متبقي بالمصانع:</span>
            <strong style={{ color: '#D97706' }}>{fmt(ext.total_remaining_weight, 1)} كجم</strong>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem' }}>
            <span>علينا: <strong style={{ color: '#DC2626' }}>{fmt(ext.total_payable, 0)}</strong></span>
            <span>لينا: <strong style={{ color: '#16A34A' }}>{fmt(ext.total_receivable, 0)}</strong></span>
          </div>
        </div>

        <div className="card" style={{ padding: 16, cursor: 'pointer' }} onClick={() => navigate('/branch/factory/production')}>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
            <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}><Flame size={16} color="var(--primary)" /> التشغيل والسولار ({prod.batches_count || 0} تشغيلة)</strong>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.84rem', marginBottom: 4 }}>
            <span>مدخلات: <strong>{fmt(prod.total_input_weight, 0)} كجم</strong></span>
            <span>قوالب: <strong style={{ color: '#16A34A' }}>{fmt(prod.total_ingots_output, 0)} كجم</strong> ({fmt(prod.avg_yield_pct, 1)}%)</span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.82rem', color: 'var(--text-muted)' }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}><Fuel size={13} /> سولار الأفران: {fmt(prod.total_net_diesel, 0)} لتر</span>
            <strong>{fmt(prod.liters_per_ton_input, 1)} لتر/طن</strong>
          </div>
        </div>
      </div>

      {/* Recent Cross-Branch Transfers */}
      <div className="card" style={{ padding: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <h3 style={{ margin: 0, fontSize: '1rem' }}>أحدث التحويلات مع الفروع الأخرى</h3>
          <button className="btn btn-outline btn-sm" onClick={() => navigate('/branch/transfers')}>إدارة التحويلات</button>
        </div>
        {(trf.recent || []).length === 0 ? (
          <div style={{ padding: 24, textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.86rem' }}>
            لا توجد تحويلات بين المصنع والفروع الأخرى بعد
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'right', fontSize: '0.84rem' }}>
              <thead>
                <tr style={{ background: 'var(--bg)', borderBottom: '1px solid var(--border)' }}>
                  <th style={{ padding: 9 }}>رقم الإذن</th>
                  <th style={{ padding: 9 }}>النوع</th>
                  <th style={{ padding: 9 }}>من فرع</th>
                  <th style={{ padding: 9 }}>إلى فرع</th>
                  <th style={{ padding: 9 }}>المبلغ</th>
                  <th style={{ padding: 9 }}>الحالة</th>
                </tr>
              </thead>
              <tbody>
                {trf.recent.map((t) => {
                  const st = STATUS_BADGE[t.status] || STATUS_BADGE.pending;
                  return (
                    <tr key={t.id} style={{ borderBottom: '1px solid var(--border)' }}>
                      <td style={{ padding: 9, fontWeight: 700 }}>{t.transfer_number}</td>
                      <td style={{ padding: 9 }}>{t.type === 'monetary' ? 'تحويل مالي' : 'تحويل مخزني'}</td>
                      <td style={{ padding: 9 }}>{t.from_branch_name}</td>
                      <td style={{ padding: 9 }}>{t.to_branch_name}</td>
                      <td style={{ padding: 9, fontWeight: 700 }}>{t.type === 'monetary' ? `${fmt(t.amount)} ج.م` : 'بضاعة / أوزان'}</td>
                      <td style={{ padding: 9 }}>
                        <span style={{ background: st.bg, color: st.color, padding: '2px 8px', borderRadius: 99, fontSize: '0.72rem', fontWeight: 700 }}>{st.label}</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Reset Factory Branch Modal */}
      <Modal
        isOpen={isResetModalOpen}
        onClose={() => { if (!resetting) setIsResetModalOpen(false); }}
        title="إعادة تهيئة بيانات فرع المصنع"
        maxWidth="520px"
      >
        <form onSubmit={handleResetBranch} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ background: '#FEF2F2', border: '1px solid #FCA5A5', borderRadius: 10, padding: 14, color: '#991B1B', fontSize: '0.86rem', lineHeight: 1.7 }}>
            <div style={{ fontWeight: 800, display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6, fontSize: '0.95rem' }}>
              <AlertTriangle size={18} /> تنبيه هام: حذف نهائي لبيانات فرع المصنع فقط
            </div>
            <ul style={{ margin: 0, paddingRight: 18 }}>
              <li>سيتم مسح كافة حركات وأرصدة <strong>فرع المصنع فقط</strong> (العملاء، الموردين، التشغيل، الموازين، النولون، الأفران، المخزن، المبيعات، المشتريات، الخزينة، العهد، المصروفات، وسجل الاستيراد).</li>
              <li><strong>لن تتأثر</strong> نهائياً بيانات الفروع الأخرى (<strong>الفؤاد</strong> و<strong>الفتح</strong>) ولا حساب <strong>المدير العام</strong> ولا التحويلات المتبادلة بين الفروع أو تذاكر الدعم الفني أو حسابات الدخول.</li>
            </ul>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn btn-outline" disabled={resetting} onClick={() => setIsResetModalOpen(false)}>
              إلغاء
            </button>
            <button
              type="submit"
              className="btn"
              disabled={resetting}
              style={{
                background: '#DC2626',
                color: '#fff',
                opacity: resetting ? 0.65 : 1,
              }}
            >
              {resetting ? 'جاري إعادة التهيئة...' : 'تأكيد إعادة التهيئة النهائي'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};

export default FactoryDashboard;
