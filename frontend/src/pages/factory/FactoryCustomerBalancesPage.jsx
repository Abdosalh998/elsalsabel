import { useState, useEffect, useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Wallet, Scale, Plus, Trash2, BookOpen, FileSpreadsheet, Printer, ArrowUpRight, ArrowDownLeft
} from 'lucide-react';
import toast from 'react-hot-toast';
import { format } from 'date-fns';
import * as XLSX from 'xlsx';
import { factoryCustomerService } from '../../services/factoryCustomer.service';
import Modal from '../../components/common/Modal';
import ConfirmModal from '../../components/common/ConfirmModal';

const fmt = (n, d = 2) => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const fmtDate = (d) => {
  if (!d) return '-';
  try { return format(new Date(d), 'yyyy/MM/dd'); } catch { return String(d).slice(0, 10); }
};

const FactoryCustomerBalancesPage = () => {
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState('balances'); // 'balances' | 'weight_matches'
  const [customers, setCustomers] = useState([]);
  const [custSummary, setCustSummary] = useState({});
  const [matches, setMatches] = useState([]);
  const [matchSummary, setMatchSummary] = useState({});
  const [loading, setLoading] = useState(true);

  const [categoryFilter, setCategoryFilter] = useState('all');
  const [balanceFilter, setBalanceFilter] = useState('all');
  const [matchCustomerFilter, setMatchCustomerFilter] = useState('all');

  // Weight match modal
  const [isMatchModalOpen, setIsMatchModalOpen] = useState(false);
  const [matchForm, setMatchForm] = useState({
    customer_id: '',
    date: format(new Date(), 'yyyy-MM-dd'),
    item_name: 'قطاع تندا',
    company1_name: 'تندا',
    company1_weight: '',
    company2_name: 'الهلال',
    company2_weight: '',
    return_weight: '',
    customer_weight: '',
    notes: '',
  });
  const [submitting, setSubmitting] = useState(false);
  const [deleteMatch, setDeleteMatch] = useState(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [cRes, mRes] = await Promise.all([
        factoryCustomerService.getCustomers({ account_category: categoryFilter, balance_type: balanceFilter }),
        factoryCustomerService.getWeightMatches({ customer_id: matchCustomerFilter }),
      ]);
      setCustomers(cRes.data?.customers || []);
      setCustSummary(cRes.data?.summary || {});
      setMatches(mRes.data?.matches || []);
      setMatchSummary(mRes.data?.summary || {});
    } catch (err) {
      toast.error('حدث خطأ أثناء تحميل كشف الأرصدة');
    } finally {
      setLoading(false);
    }
  }, [categoryFilter, balanceFilter, matchCustomerFilter]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const liveMatch = useMemo(() => {
    const w1 = Number(matchForm.company1_weight || 0);
    const w2 = Number(matchForm.company2_weight || 0);
    const ret = Number(matchForm.return_weight || 0);
    const net = w1 + w2 - ret;
    const cw = Number(matchForm.customer_weight || 0);
    const diff = cw - net;
    return { net, diff };
  }, [matchForm]);

  const handleSaveMatch = async (e) => {
    e.preventDefault();
    if (!matchForm.customer_id) return toast.error('يرجى اختيار العميل');
    setSubmitting(true);
    try {
      await factoryCustomerService.createWeightMatch(matchForm);
      toast.success('تم تسجيل مطابقة الكمية بنجاح');
      setIsMatchModalOpen(false);
      setMatchForm({
        ...matchForm,
        company1_weight: '',
        company2_weight: '',
        return_weight: '',
        customer_weight: '',
        notes: '',
      });
      loadData();
    } catch (err) {
      toast.error(err.response?.data?.message || 'تعذر الحفظ');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteMatch = async () => {
    if (!deleteMatch) return;
    try {
      await factoryCustomerService.deleteWeightMatch(deleteMatch.id);
      toast.success('تم حذف سجل المطابقة');
      setDeleteMatch(null);
      loadData();
    } catch (err) {
      toast.error('تعذر الحذف');
    }
  };

  const handleExportBalances = () => {
    const rows = customers.map((c) => ({
      'كود العميل': c.customer_code || '-',
      'اسم العميل': c.name,
      'أول المدة': Number(c.opening_balance || 0),
      'العملاء (مدين - مبيعات)': Number(c.total_sales || 0),
      'المشتريات/المقاصة (دائن)': Number(c.total_purchases || 0),
      'الدفعات المسددة (دائن)': Number(c.total_paid || 0),
      'صافي الرصيد': Number(c.net_balance || 0),
      'لينا (مدين)': Number(c.receivable_amount || 0),
      'علينا (دائن)': Number(c.payable_amount || 0),
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'ارصدة_العملاء');
    XLSX.writeFile(wb, 'كشف_ارصدة_عملاء_المصنع.xlsx');
  };

  return (
    <div className="page-container" style={{ direction: 'rtl' }}>
      <div className="page-header" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 18 }}>
        <div>
          <h1 className="page-title" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Wallet size={26} color="var(--primary)" />
            أرصدة عملاء المصنع ومطابقة الأوزان
          </h1>
          <p className="page-subtitle">تحليل المديونيات (لينا / علينا) ومطابقة كميات الشركات مقابل وزن الاستلام الفعلي</p>
        </div>
        <div className="no-print" style={{ display: 'flex', gap: 8 }}>
          <button className="btn btn-outline btn-sm" onClick={handleExportBalances}>
            <FileSpreadsheet size={16} /> تصدير Excel
          </button>
          <button className="btn btn-outline btn-sm" onClick={() => window.print()}>
            <Printer size={16} /> طباعة
          </button>
          {activeTab === 'weight_matches' && (
            <button className="btn btn-primary" onClick={() => setIsMatchModalOpen(true)}>
              <Plus size={18} /> تسجيل مطابقة وزن
            </button>
          )}
        </div>
      </div>

      {/* Tabs */}
      <div className="no-print" style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
        <button className={`btn ${activeTab === 'balances' ? 'btn-primary' : 'btn-outline'}`} onClick={() => setActiveTab('balances')}>
          <Wallet size={16} /> كشف إجمالي أرصدة العملاء ({customers.length})
        </button>
        <button className={`btn ${activeTab === 'weight_matches' ? 'btn-primary' : 'btn-outline'}`} onClick={() => setActiveTab('weight_matches')}>
          <Scale size={16} /> مطابقة الكميات وفروق الأوزان ({matches.length})
        </button>
      </div>

      {activeTab === 'balances' ? (
        <>
          {/* Summary */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))', gap: 14, marginBottom: 16 }}>
            <div className="card" style={{ padding: '14px 18px' }}>
              <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>إجمالي المبيعات (مدين)</div>
              <div style={{ fontSize: '1.35rem', fontWeight: 800, color: '#0284C7' }}>{fmt(custSummary.total_sales)} ج.م</div>
            </div>
            <div className="card" style={{ padding: '14px 18px' }}>
              <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>إجمالي الدائن (مشتريات + مسدد)</div>
              <div style={{ fontSize: '1.35rem', fontWeight: 800, color: '#D97706' }}>{fmt(custSummary.total_credits)} ج.م</div>
            </div>
            <div className="card" style={{ padding: '14px 18px', borderRight: '4px solid #16A34A' }}>
              <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 4 }}>
                <ArrowUpRight size={14} color="#16A34A" /> إجمالي لينا (مدين)
              </div>
              <div style={{ fontSize: '1.35rem', fontWeight: 800, color: '#16A34A' }}>{fmt(custSummary.total_receivable)} ج.م</div>
            </div>
            <div className="card" style={{ padding: '14px 18px', borderRight: '4px solid #DC2626' }}>
              <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 4 }}>
                <ArrowDownLeft size={14} color="#DC2626" /> إجمالي علينا (دائن)
              </div>
              <div style={{ fontSize: '1.35rem', fontWeight: 800, color: '#DC2626' }}>{fmt(custSummary.total_payable)} ج.م</div>
            </div>
          </div>

          <div className="card">
            <div className="no-print" style={{ padding: 14, borderBottom: '1px solid var(--border)', display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <select className="form-input" style={{ width: 'auto' }} value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}>
                <option value="all">كل التصنيفات</option>
                <option value="sections">عملاء قطاعات الإدارة</option>
                <option value="management">حسابات عملاء الإدارة</option>
              </select>
              <select className="form-input" style={{ width: 'auto' }} value={balanceFilter} onChange={(e) => setBalanceFilter(e.target.value)}>
                <option value="all">كل الأرصدة</option>
                <option value="debtor">لينا عندهم (مدين)</option>
                <option value="creditor">علينا لهم (دائن)</option>
                <option value="zero">حساب خالص</option>
              </select>
            </div>

            <div style={{ overflowX: 'auto' }}>
              {loading ? (
                <div className="loading-overlay" style={{ minHeight: 200 }}><div className="spinner" /></div>
              ) : (
                <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'right', fontSize: '0.86rem' }}>
                  <thead>
                    <tr style={{ background: 'var(--bg)', borderBottom: '2px solid var(--border)' }}>
                      <th style={{ padding: '12px 14px' }}>كود العميل</th>
                      <th style={{ padding: '12px 14px' }}>اسم العميل</th>
                      <th style={{ padding: '12px 14px' }}>العملاء (مدين)</th>
                      <th style={{ padding: '12px 14px' }}>الدفعات والمقاصة (دائن)</th>
                      <th style={{ padding: '12px 14px' }}>الرصيد</th>
                      <th style={{ padding: '12px 14px', color: '#16A34A' }}>لينا (مدين)</th>
                      <th style={{ padding: '12px 14px', color: '#DC2626' }}>علينا (دائن)</th>
                      <th className="no-print" style={{ padding: '12px 14px' }}>تفصيل</th>
                    </tr>
                  </thead>
                  <tbody>
                    {customers.map((c) => (
                      <tr key={c.id} style={{ borderBottom: '1px solid var(--border)' }}>
                        <td style={{ padding: '11px 14px', fontWeight: 700 }}>{c.customer_code || '-'}</td>
                        <td style={{ padding: '11px 14px', fontWeight: 700 }}>{c.name}</td>
                        <td style={{ padding: '11px 14px', color: '#0284C7', fontWeight: 600 }}>{fmt(c.total_sales + Math.max(0, c.opening_balance))}</td>
                        <td style={{ padding: '11px 14px', color: '#D97706', fontWeight: 600 }}>{fmt(c.total_credits + Math.max(0, -c.opening_balance))}</td>
                        <td style={{ padding: '11px 14px', fontWeight: 700 }}>{fmt(c.net_balance)}</td>
                        <td style={{ padding: '11px 14px', color: '#16A34A', fontWeight: 800 }}>{c.receivable_amount > 0 ? fmt(c.receivable_amount) : '-'}</td>
                        <td style={{ padding: '11px 14px', color: '#DC2626', fontWeight: 800 }}>{c.payable_amount > 0 ? fmt(c.payable_amount) : '-'}</td>
                        <td className="no-print" style={{ padding: '11px 14px' }}>
                          <button className="btn btn-outline btn-sm" style={{ padding: '4px 10px', fontSize: '0.76rem' }} onClick={() => navigate(`/branch/factory/customer-ledger?customer_id=${c.id}`)}>
                            <BookOpen size={13} /> كشف الحساب
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr style={{ background: '#F8FAFC', borderTop: '2px solid var(--border)', fontWeight: 800 }}>
                      <td colSpan={2} style={{ padding: '12px 14px' }}>إجمالي أرصدة العملاء</td>
                      <td style={{ padding: '12px 14px', color: '#0284C7' }}>{fmt(custSummary.total_sales)}</td>
                      <td style={{ padding: '12px 14px', color: '#D97706' }}>{fmt(custSummary.total_credits)}</td>
                      <td style={{ padding: '12px 14px' }}>{fmt(custSummary.net_balance)}</td>
                      <td style={{ padding: '12px 14px', color: '#16A34A' }}>{fmt(custSummary.total_receivable)}</td>
                      <td style={{ padding: '12px 14px', color: '#DC2626' }}>{fmt(custSummary.total_payable)}</td>
                      <td className="no-print" />
                    </tr>
                  </tfoot>
                </table>
              )}
            </div>
          </div>
        </>
      ) : (
        <div className="card">
          <div className="no-print" style={{ padding: 14, borderBottom: '1px solid var(--border)', display: 'flex', gap: 10, alignItems: 'center' }}>
            <select className="form-input" style={{ width: 'auto', minWidth: 220 }} value={matchCustomerFilter} onChange={(e) => setMatchCustomerFilter(e.target.value)}>
              <option value="all">-- كل العملاء --</option>
              {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>

          <div style={{ overflowX: 'auto' }}>
            {matches.length === 0 ? (
              <div style={{ textAlign: 'center', padding: 48, color: 'var(--text-muted)' }}>
                لا توجد سجلات مطابقة كميات بعد
              </div>
            ) : (
              <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'right', fontSize: '0.86rem' }}>
                <thead>
                  <tr style={{ background: 'var(--bg)', borderBottom: '2px solid var(--border)' }}>
                    <th style={{ padding: '12px 12px' }}>التاريخ</th>
                    <th style={{ padding: '12px 12px' }}>العميل</th>
                    <th style={{ padding: '12px 12px' }}>الصنف</th>
                    <th style={{ padding: '12px 12px' }}>كمية تندا</th>
                    <th style={{ padding: '12px 12px' }}>كمية الهلال</th>
                    <th style={{ padding: '12px 12px' }}>المرتجع</th>
                    <th style={{ padding: '12px 12px' }}>صافي وزن الشركات</th>
                    <th style={{ padding: '12px 12px' }}>وزن العميل</th>
                    <th style={{ padding: '12px 12px' }}>الفروق (+/-)</th>
                    <th style={{ padding: '12px 12px' }}>ملاحظات</th>
                    <th className="no-print" style={{ padding: '12px 12px' }}>حذف</th>
                  </tr>
                </thead>
                <tbody>
                  {matches.map((m) => (
                    <tr key={m.id} style={{ borderBottom: '1px solid var(--border)' }}>
                      <td style={{ padding: '10px 12px' }}>{fmtDate(m.date)}</td>
                      <td style={{ padding: '10px 12px', fontWeight: 700 }}>{m.customer_name}</td>
                      <td style={{ padding: '10px 12px' }}>{m.item_name}</td>
                      <td style={{ padding: '10px 12px' }}>{fmt(m.company1_weight, 2)}</td>
                      <td style={{ padding: '10px 12px' }}>{fmt(m.company2_weight, 2)}</td>
                      <td style={{ padding: '10px 12px', color: '#DC2626' }}>{m.return_weight > 0 ? fmt(m.return_weight, 2) : '-'}</td>
                      <td style={{ padding: '10px 12px', fontWeight: 700, color: '#0284C7' }}>{fmt(m.companies_net_weight, 2)}</td>
                      <td style={{ padding: '10px 12px', fontWeight: 700 }}>{fmt(m.customer_weight, 2)}</td>
                      <td style={{ padding: '10px 12px', fontWeight: 800, color: m.weight_diff < 0 ? '#DC2626' : m.weight_diff > 0 ? '#16A34A' : 'var(--text-muted)' }}>
                        {m.weight_diff !== 0 ? fmt(m.weight_diff, 2) : 'مطابق (0)'}
                      </td>
                      <td style={{ padding: '10px 12px', fontSize: '0.78rem' }}>{m.notes || '-'}</td>
                      <td className="no-print" style={{ padding: '10px 12px' }}>
                        <button className="btn btn-outline btn-sm" style={{ padding: '4px 7px', color: 'var(--danger)' }} onClick={() => setDeleteMatch(m)}>
                          <Trash2 size={13} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr style={{ background: '#F8FAFC', borderTop: '2px solid var(--border)', fontWeight: 800 }}>
                    <td colSpan={3} style={{ padding: '12px 12px' }}>الإجمالي</td>
                    <td style={{ padding: '12px 12px' }}>{fmt(matchSummary.total_company1, 2)}</td>
                    <td style={{ padding: '12px 12px' }}>{fmt(matchSummary.total_company2, 2)}</td>
                    <td style={{ padding: '12px 12px', color: '#DC2626' }}>{fmt(matchSummary.total_return, 2)}</td>
                    <td style={{ padding: '12px 12px', color: '#0284C7' }}>{fmt(matchSummary.total_companies_net, 2)}</td>
                    <td style={{ padding: '12px 12px' }}>{fmt(matchSummary.total_customer_weight, 2)}</td>
                    <td style={{ padding: '12px 12px', color: matchSummary.total_diff < 0 ? '#DC2626' : '#16A34A' }}>{fmt(matchSummary.total_diff, 2)}</td>
                    <td colSpan={2} />
                  </tr>
                </tfoot>
              </table>
            )}
          </div>
        </div>
      )}

      {/* Weight Match Modal */}
      <Modal isOpen={isMatchModalOpen} onClose={() => setIsMatchModalOpen(false)} title="تسجيل مطابقة كميات ووزن عميل" maxWidth="600px">
        <form onSubmit={handleSaveMatch} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 12 }}>
            <div className="form-group">
              <label className="form-label">العميل *</label>
              <select className="form-input" required value={matchForm.customer_id} onChange={(e) => setMatchForm({ ...matchForm, customer_id: e.target.value })}>
                <option value="">-- اختر العميل --</option>
                {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">التاريخ</label>
              <input type="date" className="form-input" value={matchForm.date} onChange={(e) => setMatchForm({ ...matchForm, date: e.target.value })} />
            </div>
          </div>

          <div className="form-group">
            <label className="form-label">الصنف</label>
            <input className="form-input" value={matchForm.item_name} onChange={(e) => setMatchForm({ ...matchForm, item_name: e.target.value })} />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
            <div className="form-group">
              <label className="form-label">كمية {matchForm.company1_name}</label>
              <input type="number" step="0.001" className="form-input" value={matchForm.company1_weight} onChange={(e) => setMatchForm({ ...matchForm, company1_weight: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">كمية {matchForm.company2_name}</label>
              <input type="number" step="0.001" className="form-input" value={matchForm.company2_weight} onChange={(e) => setMatchForm({ ...matchForm, company2_weight: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">المرتجع</label>
              <input type="number" step="0.001" className="form-input" value={matchForm.return_weight} onChange={(e) => setMatchForm({ ...matchForm, return_weight: e.target.value })} />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div className="form-group">
              <label className="form-label">وزن العميل الفعلي</label>
              <input type="number" step="0.001" className="form-input" value={matchForm.customer_weight} onChange={(e) => setMatchForm({ ...matchForm, customer_weight: e.target.value })} />
            </div>
            <div style={{ background: '#F8FAFC', borderRadius: 8, padding: 10, display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
              <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>صافي الشركات: <strong>{fmt(liveMatch.net, 2)} كجم</strong></div>
              <div style={{ fontSize: '0.88rem', fontWeight: 800, color: liveMatch.diff < 0 ? '#DC2626' : '#16A34A' }}>
                الفرق: {fmt(liveMatch.diff, 2)} كجم
              </div>
            </div>
          </div>

          <div className="form-group">
            <label className="form-label">ملاحظات</label>
            <input className="form-input" value={matchForm.notes} onChange={(e) => setMatchForm({ ...matchForm, notes: e.target.value })} />
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <button type="button" className="btn btn-outline" onClick={() => setIsMatchModalOpen(false)}>إلغاء</button>
            <button type="submit" className="btn btn-primary" disabled={submitting}>حفظ المطابقة</button>
          </div>
        </form>
      </Modal>

      <ConfirmModal
        isOpen={!!deleteMatch}
        onClose={() => setDeleteMatch(null)}
        onConfirm={handleDeleteMatch}
        title="حذف سجل مطابقة"
        message={`هل تريد حذف سجل مطابقة الوزن للعميل "${deleteMatch?.customer_name}"؟`}
      />
    </div>
  );
};

export default FactoryCustomerBalancesPage;
