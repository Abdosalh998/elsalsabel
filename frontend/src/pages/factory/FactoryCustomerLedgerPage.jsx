import { useState, useEffect, useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  BookOpen, Plus, Search, FileSpreadsheet, Printer, Edit, Trash2, Filter, ArrowUpDown, ArrowLeftRight
} from 'lucide-react';
import toast from 'react-hot-toast';
import { format } from 'date-fns';
import * as XLSX from 'xlsx';
import { factoryCustomerService } from '../../services/factoryCustomer.service';
import { factoryPartiesService } from '../../services/factoryParties.service';
import Modal from '../../components/common/Modal';
import ConfirmModal from '../../components/common/ConfirmModal';

const fmt = (n, d = 2) => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const fmtDate = (d) => {
  if (!d) return '-';
  try {
    return format(new Date(d), 'yyyy/MM/dd');
  } catch {
    return String(d).slice(0, 10);
  }
};

const VOUCHER_TYPES = {
  credit_sale: { label: 'مبيعات آجلة', bg: '#E0F2FE', color: '#0284C7' },
  cash_sale: { label: 'مبيعات نقدية', bg: '#DCFCE7', color: '#16A34A' },
  payment: { label: 'دفعة / تحصيل', bg: '#D1FAE5', color: '#059669' },
  purchase_offset: { label: 'مشتريات / مقاصة', bg: '#FEF3C7', color: '#D97706' },
  sale_return: { label: 'مرتجع مبيعات', bg: '#FEE2E2', color: '#DC2626' },
  settlement: { label: 'تصفية / تسوية', bg: '#EDE9FE', color: '#7C3AED' },
};

const CHANNELS = {
  cash: 'نقدي (كاش)',
  bank: 'تحويل / إيداع بنكي',
  instapay: 'انستاباي',
  wallet: 'محفظة إلكترونية',
  check: 'شيك',
  offset: 'مقاصة بضاعة',
};

const createEmptyTxForm = (customerId = '') => ({
  customer_id: customerId,
  date: format(new Date(), 'yyyy-MM-dd'),
  voucher_type: 'credit_sale',
  account_category: 'sections',
  item_name: '',
  sale_weight: '',
  sale_return_weight: '',
  sale_weight_discount: '',
  sale_price: '',
  allowed_discount: '',
  purchase_weight: '',
  purchase_return_weight: '',
  purchase_weight_discount: '',
  purchase_price: '',
  paid_amount: '',
  payment_channel: 'cash',
  reference_number: '',
  source_name: '',
  description: '',
  notes: '',
  sync_to_treasury: false,
});

const FactoryCustomerLedgerPage = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialCustomerId = searchParams.get('customer_id') || 'all';

  const [customers, setCustomers] = useState([]);
  const [items, setItems] = useState([]);
  const [transactions, setTransactions] = useState([]);
  const [selectedCustomerInfo, setSelectedCustomerInfo] = useState(null);
  const [summary, setSummary] = useState({});
  const [pagination, setPagination] = useState({ page: 1, limit: 100, total: 0, totalPages: 1 });
  const [loading, setLoading] = useState(true);

  // Filters
  const [customerId, setCustomerId] = useState(initialCustomerId);
  const [category, setCategory] = useState('all');
  const [voucherType, setVoucherType] = useState('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [search, setSearch] = useState('');
  const [sortOrder, setSortOrder] = useState('desc');
  const [page, setPage] = useState(1);

  // Modal
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingTx, setEditingTx] = useState(null);
  const [txForm, setTxForm] = useState(createEmptyTxForm(initialCustomerId !== 'all' ? initialCustomerId : ''));
  const [submitting, setSubmitting] = useState(false);

  // Delete confirm
  const [deleteTx, setDeleteTx] = useState(null);
  const [selectedTxIds, setSelectedTxIds] = useState([]);
  const [reclassifyModal, setReclassifyModal] = useState(null); // { mode: 'rows'|'customer', ids: [], profileId?, label, targetRole: 'extrusion' }
  const [reclassifying, setReclassifying] = useState(false);

  const loadMasterData = useCallback(async () => {
    try {
      const [cRes, iRes] = await Promise.all([
        factoryCustomerService.getCustomers(),
        factoryCustomerService.getItems(),
      ]);
      setCustomers(cRes.data?.customers || []);
      setItems(iRes.data?.items || []);
    } catch (err) {
      console.error(err);
    }
  }, []);

  const loadLedger = useCallback(async () => {
    setLoading(true);
    try {
      const res = await factoryCustomerService.getTransactions({
        customer_id: customerId,
        account_category: category,
        voucher_type: voucherType,
        dateFrom,
        dateTo,
        search,
        sort: sortOrder,
        page,
        limit: 100,
      });
      setTransactions(res.data?.transactions || []);
      setSelectedCustomerInfo(res.data?.customer || null);
      setSummary(res.data?.summary || {});
      setPagination(res.data?.pagination || { page: 1, limit: 100, total: 0, totalPages: 1 });
    } catch (err) {
      toast.error(err.response?.data?.message || 'حدث خطأ في جلب كشف الحساب');
    } finally {
      setLoading(false);
    }
  }, [customerId, category, voucherType, dateFrom, dateTo, search, sortOrder, page]);

  useEffect(() => {
    loadMasterData();
  }, [loadMasterData]);

  useEffect(() => {
    loadLedger();
  }, [loadLedger]);

  const handleCustomerFilterChange = (val) => {
    setCustomerId(val);
    setPage(1);
    if (val && val !== 'all') setSearchParams({ customer_id: val });
    else setSearchParams({});
  };

  // Live preview calculations in Modal
  const liveCalc = useMemo(() => {
    const sw = Number(txForm.sale_weight || 0);
    const sr = Number(txForm.sale_return_weight || 0);
    const sd = Number(txForm.sale_weight_discount || 0);
    const sNet = sw - sr - sd;
    const sPrice = Number(txForm.sale_price || 0);
    const allowed = Number(txForm.allowed_discount || 0);
    const sTotal = (sNet * sPrice) - allowed;

    const pw = Number(txForm.purchase_weight || 0);
    const pr = Number(txForm.purchase_return_weight || 0);
    const pd = Number(txForm.purchase_weight_discount || 0);
    const pNet = pw - pr - pd;
    const pPrice = Number(txForm.purchase_price || 0);
    const pTotal = pNet * pPrice;

    return { sNet, sTotal, pNet, pTotal };
  }, [txForm]);

  const openAddTx = () => {
    setEditingTx(null);
    const defaultCust = customerId !== 'all' ? customerId : '';
    const custObj = customers.find((c) => String(c.id) === String(defaultCust));
    setTxForm({
      ...createEmptyTxForm(defaultCust),
      account_category: custObj?.account_category === 'management' ? 'management' : 'sections',
    });
    setIsModalOpen(true);
  };

  const openEditTx = (tx) => {
    setEditingTx(tx);
    setTxForm({
      customer_id: String(tx.customer_id),
      date: tx.date ? String(tx.date).slice(0, 10) : format(new Date(), 'yyyy-MM-dd'),
      voucher_type: tx.voucher_type || 'credit_sale',
      account_category: tx.account_category || 'sections',
      item_name: tx.item_name || '',
      sale_weight: tx.sale_weight || '',
      sale_return_weight: tx.sale_return_weight || '',
      sale_weight_discount: tx.sale_weight_discount || '',
      sale_price: tx.sale_price || '',
      allowed_discount: tx.allowed_discount || '',
      purchase_weight: tx.purchase_weight || '',
      purchase_return_weight: tx.purchase_return_weight || '',
      purchase_weight_discount: tx.purchase_weight_discount || '',
      purchase_price: tx.purchase_price || '',
      paid_amount: tx.paid_amount || '',
      payment_channel: tx.payment_channel || 'cash',
      reference_number: tx.reference_number || '',
      source_name: tx.source_name || '',
      description: tx.description || '',
      notes: tx.notes || '',
    });
    setIsModalOpen(true);
  };

  const handleSaveTx = async (e) => {
    e.preventDefault();
    if (!txForm.customer_id) return toast.error('يرجى اختيار العميل');
    setSubmitting(true);
    try {
      if (editingTx) {
        await factoryCustomerService.updateTransaction(editingTx.id, txForm);
        toast.success('تم تحديث الحركة بنجاح');
      } else {
        await factoryCustomerService.createTransaction(txForm);
        toast.success('تم تسجيل الحركة بنجاح');
      }
      setIsModalOpen(false);
      loadLedger();
    } catch (err) {
      toast.error(err.response?.data?.message || 'تعذر حفظ الحركة');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSyncToTreasury = async (tx) => {
    try {
      await factoryCustomerService.syncTransactionToTreasury(tx.id);
      toast.success('تم ترحيل التحصيل إلى الخزينة بنجاح');
      loadLedger();
    } catch (err) {
      toast.error(err.response?.data?.message || 'تعذر الترحيل للخزينة');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTx) return;
    try {
      await factoryCustomerService.deleteTransaction(deleteTx.id);
      toast.success('تم حذف الحركة');
      setDeleteTx(null);
      loadLedger();
    } catch (err) {
      toast.error(err.response?.data?.message || 'تعذر الحذف');
    }
  };

  const toggleSelectTx = (id) => {
    setSelectedTxIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const toggleSelectAllTx = () => {
    if (selectedTxIds.length === transactions.length && transactions.length > 0) {
      setSelectedTxIds([]);
    } else {
      setSelectedTxIds(transactions.map((t) => t.id));
    }
  };

  const handleConfirmReclassify = async (e) => {
    e.preventDefault();
    if (!reclassifyModal) return;
    setReclassifying(true);
    try {
      const payload =
        reclassifyModal.mode === 'customer'
          ? {
              source_role: 'customer',
              source_profile_id: reclassifyModal.profileId,
              all_for_source: true,
              target_role: reclassifyModal.targetRole,
              deactivate_empty_source: true,
            }
          : {
              source_role: 'customer',
              transaction_ids: reclassifyModal.ids,
              all_for_source: false,
              target_role: reclassifyModal.targetRole,
              deactivate_empty_source: true,
            };
      const res = await factoryPartiesService.reclassifyRecords(payload);
      toast.success(res.message || 'تم النقل وإعادة التصنيف بنجاح');
      setReclassifyModal(null);
      setSelectedTxIds([]);
      await Promise.all([loadMasterData(), loadLedger()]);
    } catch (err) {
      toast.error(err?.response?.data?.message || 'تعذر نقل الحركات');
    } finally {
      setReclassifying(false);
    }
  };

  const handleExportExcel = () => {
    const rows = transactions.map((t) => ({
      'الكود': t.customer_code || '-',
      'التاريخ': fmtDate(t.date),
      'العميل': t.customer_name,
      'نوع السند': VOUCHER_TYPES[t.voucher_type]?.label || t.voucher_type,
      'الصنف': t.item_name || '-',
      'وزن البيع': Number(t.sale_weight || 0),
      'مرتجع بيع': Number(t.sale_return_weight || 0),
      'خصم وزن': Number(t.sale_weight_discount || 0),
      'صافي البيع': Number(t.sale_net_weight || 0),
      'سعر البيع': Number(t.sale_price || 0),
      'خصم مسموح به': Number(t.allowed_discount || 0),
      'إجمالي المبيعات (مدين)': Number(t.sale_total || 0),
      'صافي المشتريات': Number(t.purchase_net_weight || 0),
      'إجمالي المشتريات (دائن)': Number(t.purchase_total || 0),
      'المسدد': Number(t.paid_amount || 0),
      'قناة السداد': CHANNELS[t.payment_channel] || t.payment_channel,
      'المرجع': t.reference_number || '',
      'المصدر/التوجيه': t.source_name || '',
      'البيان': t.description || '',
      'الرصيد المستحق': Number(t.running_balance || 0),
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'حركة_العملاء');
    XLSX.writeFile(wb, 'حركة_عملاء_المصنع.xlsx');
  };

  const showPurchaseSide = ['purchase_offset'].includes(txForm.voucher_type) || txForm.account_category === 'management';
  const showSaleSide = ['credit_sale', 'cash_sale', 'sale_return', 'settlement'].includes(txForm.voucher_type);

  return (
    <div className="page-container" style={{ direction: 'rtl' }}>
      {/* Header */}
      <div className="page-header" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 18 }}>
        <div>
          <h1 className="page-title" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <BookOpen size={26} color="var(--primary)" />
            كشف وحركة عملاء المصنع (القطاعات والإدارة)
          </h1>
          <p className="page-subtitle">تسجيل المبيعات والمرتجعات وخصومات الأوزان والمشتريات المزدوجة والتحصيلات البنكية</p>
        </div>
        <div className="no-print" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <button className="btn btn-outline btn-sm" onClick={handleExportExcel}>
            <FileSpreadsheet size={16} /> تصدير Excel
          </button>
          <button className="btn btn-outline btn-sm" onClick={() => window.print()}>
            <Printer size={16} /> طباعة الكشف
          </button>
          <button className="btn btn-primary" onClick={openAddTx}>
            <Plus size={18} /> تسجيل حركة جديدة
          </button>
        </div>
      </div>

      {/* Selected Customer Banner */}
      {selectedCustomerInfo && (
        <div className="card" style={{ padding: '14px 20px', marginBottom: 16, borderRight: '4px solid var(--primary)', display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <div>
            <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>كشف حساب العميل</div>
            <div style={{ fontSize: '1.15rem', fontWeight: 800 }}>
              {selectedCustomerInfo.name} {selectedCustomerInfo.customer_code ? `(#${selectedCustomerInfo.customer_code})` : ''}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap' }}>
            <div>
              <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)', display: 'block' }}>رصيد أول المدة</span>
              <strong>{fmt(selectedCustomerInfo.opening_balance)} ج.م</strong>
            </div>
            <div>
              <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)', display: 'block' }}>الرصيد النهائي الحالي</span>
              <strong style={{ fontSize: '1.15rem', color: Number(selectedCustomerInfo.current_balance) > 0 ? '#16A34A' : Number(selectedCustomerInfo.current_balance) < 0 ? '#DC2626' : 'var(--text-primary)' }}>
                {fmt(Math.abs(Number(selectedCustomerInfo.current_balance || 0)))} ج.م{' '}
                {Number(selectedCustomerInfo.current_balance) > 0.005 ? '(لنا - مدين)' : Number(selectedCustomerInfo.current_balance) < -0.005 ? '(علينا - دائن)' : '(خالص)'}
              </strong>
            </div>
            <button
              type="button"
              className="btn btn-outline btn-sm no-print"
              style={{ borderColor: '#F59E0B', color: '#B45309', alignSelf: 'center' }}
              onClick={() =>
                setReclassifyModal({
                  mode: 'customer',
                  profileId: selectedCustomerInfo.id,
                  label: `كامل حساب العميل "${selectedCustomerInfo.name}" مع رصيد أول المدة وجميع الحركات`,
                  targetRole: selectedCustomerInfo.account_category === 'management' ? 'customer_sections' : 'extrusion',
                })
              }
            >
              <ArrowLeftRight size={14} /> نقل الحساب لقسم آخر
            </button>
          </div>
        </div>
      )}

      {/* Bulk Selection Action Bar */}
      {selectedTxIds.length > 0 && (
        <div className="card no-print" style={{ padding: '10px 16px', marginBottom: 14, background: '#FFF7ED', border: '1px solid #FDBA74', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <span style={{ fontWeight: 700, color: '#9A3412', fontSize: '0.9rem' }}>
            تم تحديد {selectedTxIds.length} حركة
          </span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() =>
                setReclassifyModal({
                  mode: 'rows',
                  ids: selectedTxIds,
                  label: `عدد ${selectedTxIds.length} حركة محددة`,
                  targetRole: category === 'management' ? 'customer_sections' : 'extrusion',
                })
              }
            >
              <ArrowLeftRight size={14} /> نقل المحدد لقسم آخر
            </button>
            <button type="button" className="btn btn-outline btn-sm" onClick={() => setSelectedTxIds([])}>
              إلغاء التحديد
            </button>
          </div>
        </div>
      )}

      {/* Summary Strip */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 170px), 1fr))', gap: 12, marginBottom: 16 }}>
        <div className="card" style={{ padding: '12px 16px' }}>
          <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>صافي وزن المبيعات</div>
          <div style={{ fontWeight: 800, fontSize: '1.15rem', color: '#0284C7' }}>{fmt(summary.total_sale_net_weight)} كجم</div>
        </div>
        <div className="card" style={{ padding: '12px 16px' }}>
          <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>إجمالي المبيعات (مدين)</div>
          <div style={{ fontWeight: 800, fontSize: '1.15rem', color: '#0284C7' }}>{fmt(summary.total_sales)} ج.م</div>
        </div>
        <div className="card" style={{ padding: '12px 16px' }}>
          <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>إجمالي المشتريات/المقاصة (دائن)</div>
          <div style={{ fontWeight: 800, fontSize: '1.15rem', color: '#D97706' }}>{fmt(summary.total_purchases)} ج.م</div>
        </div>
        <div className="card" style={{ padding: '12px 16px' }}>
          <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>إجمالي المسدد (دائن)</div>
          <div style={{ fontWeight: 800, fontSize: '1.15rem', color: '#16A34A' }}>{fmt(summary.total_paid)} ج.م</div>
        </div>
        <div className="card" style={{ padding: '12px 16px' }}>
          <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>خصم مسموح به</div>
          <div style={{ fontWeight: 800, fontSize: '1.15rem', color: '#7C3AED' }}>{fmt(summary.total_allowed_discount)} ج.م</div>
        </div>
      </div>

      {/* Filters */}
      <div className="card no-print" style={{ padding: 14, marginBottom: 16, display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--text-secondary)', fontWeight: 700, fontSize: '0.85rem' }}>
          <Filter size={15} /> تصفية:
        </div>
        <select className="form-input" style={{ width: 'auto', minWidth: 200 }} value={customerId} onChange={(e) => handleCustomerFilterChange(e.target.value)}>
          <option value="all">-- كل العملاء --</option>
          {customers.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name} {c.customer_code ? `(${c.customer_code})` : ''}
            </option>
          ))}
        </select>

        <select className="form-input" style={{ width: 'auto' }} value={category} onChange={(e) => { setCategory(e.target.value); setPage(1); }}>
          <option value="all">كل التصنيفات</option>
          <option value="sections">قطاعات الإدارة</option>
          <option value="management">حسابات الإدارة</option>
        </select>

        <select className="form-input" style={{ width: 'auto' }} value={voucherType} onChange={(e) => { setVoucherType(e.target.value); setPage(1); }}>
          <option value="all">كل أنواع السندات</option>
          {Object.entries(VOUCHER_TYPES).map(([k, v]) => (
            <option key={k} value={k}>{v.label}</option>
          ))}
        </select>

        <input type="date" className="form-input" style={{ width: 'auto' }} value={dateFrom} onChange={(e) => { setDateFrom(e.target.value); setPage(1); }} />
        <span>إلى</span>
        <input type="date" className="form-input" style={{ width: 'auto' }} value={dateTo} onChange={(e) => { setDateTo(e.target.value); setPage(1); }} />

        <div style={{ flex: '1 1 180px', position: 'relative' }}>
          <Search size={15} style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
          <input className="form-input" style={{ paddingRight: 32 }} placeholder="بحث بالصنف، البيان، المرجع..." value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
        </div>

        <button className="btn btn-outline btn-sm" onClick={() => setSortOrder(sortOrder === 'desc' ? 'asc' : 'desc')} title="تبديل الترتيب الزمني">
          <ArrowUpDown size={14} /> {sortOrder === 'desc' ? 'الأحدث أولاً' : 'الأقدم أولاً'}
        </button>
      </div>

      {/* Ledger Table */}
      <div className="card">
        <div style={{ overflowX: 'auto' }}>
          {loading ? (
            <div className="loading-overlay" style={{ minHeight: 240 }}><div className="spinner" /></div>
          ) : transactions.length === 0 ? (
            <div style={{ textAlign: 'center', padding: 48, color: 'var(--text-muted)' }}>
              لا توجد حركات مطابقة للبحث الحالي
            </div>
          ) : (
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'right', fontSize: '0.84rem' }}>
              <thead>
                <tr style={{ background: 'var(--bg)', borderBottom: '2px solid var(--border)' }}>
                  <th className="no-print" style={{ padding: '10px 8px', width: 32 }}>
                    <input
                      type="checkbox"
                      checked={transactions.length > 0 && selectedTxIds.length === transactions.length}
                      onChange={toggleSelectAllTx}
                      title="تحديد الكل"
                    />
                  </th>
                  <th style={{ padding: '10px 10px' }}>التاريخ</th>
                  <th style={{ padding: '10px 10px' }}>العميل</th>
                  <th style={{ padding: '10px 10px' }}>السند</th>
                  <th style={{ padding: '10px 10px' }}>الصنف</th>
                  <th style={{ padding: '10px 10px' }}>الوزن / مرتجع / خصم</th>
                  <th style={{ padding: '10px 10px' }}>صافي بيع</th>
                  <th style={{ padding: '10px 10px' }}>السعر</th>
                  <th style={{ padding: '10px 10px' }}>إجمالي المبيعات (مدين)</th>
                  <th style={{ padding: '10px 10px' }}>مشتريات/مقاصة (دائن)</th>
                  <th style={{ padding: '10px 10px' }}>المسدد (دائن)</th>
                  <th style={{ padding: '10px 10px' }}>الرصيد المستحق</th>
                  <th style={{ padding: '10px 10px' }}>البيان والمصدر</th>
                  <th className="no-print" style={{ padding: '10px 10px' }}>إجراءات</th>
                </tr>
              </thead>
              <tbody>
                {transactions.map((t) => {
                  const vt = VOUCHER_TYPES[t.voucher_type] || VOUCHER_TYPES.credit_sale;
                  return (
                    <tr key={t.id} style={{ borderBottom: '1px solid var(--border)', background: selectedTxIds.includes(t.id) ? '#FFFBEB' : undefined }}>
                      <td className="no-print" style={{ padding: '10px 8px' }}>
                        <input
                          type="checkbox"
                          checked={selectedTxIds.includes(t.id)}
                          onChange={() => toggleSelectTx(t.id)}
                        />
                      </td>
                      <td style={{ padding: '10px 10px', whiteSpace: 'nowrap' }}>{fmtDate(t.date)}</td>
                      <td style={{ padding: '10px 10px', fontWeight: 700 }}>
                        <div>{t.customer_name}</div>
                        {t.customer_code && <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>#{t.customer_code}</div>}
                      </td>
                      <td style={{ padding: '10px 10px' }}>
                        <span style={{ background: vt.bg, color: vt.color, padding: '2px 8px', borderRadius: 99, fontSize: '0.74rem', fontWeight: 700, whiteSpace: 'nowrap' }}>
                          {vt.label}
                        </span>
                      </td>
                      <td style={{ padding: '10px 10px', fontWeight: 600 }}>{t.item_name || '-'}</td>
                      <td style={{ padding: '10px 10px', fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                        {(t.sale_weight || t.sale_return_weight || t.sale_weight_discount) ? (
                          <div>
                            وزن: {fmt(t.sale_weight, 2)}
                            {t.sale_return_weight ? ` | مرتجع: ${fmt(t.sale_return_weight, 2)}` : ''}
                            {t.sale_weight_discount ? ` | خصم: ${fmt(t.sale_weight_discount, 2)}` : ''}
                          </div>
                        ) : '-'}
                      </td>
                      <td style={{ padding: '10px 10px', fontWeight: 700 }}>
                        {t.sale_net_weight !== 0 ? `${fmt(t.sale_net_weight, 2)} كجم` : '-'}
                      </td>
                      <td style={{ padding: '10px 10px' }}>{t.sale_price > 0 ? fmt(t.sale_price) : '-'}</td>
                      <td style={{ padding: '10px 10px', fontWeight: 700, color: t.sale_total < 0 ? '#DC2626' : '#0284C7' }}>
                        {t.sale_total !== 0 ? fmt(t.sale_total) : '-'}
                        {t.allowed_discount !== 0 && (
                          <div style={{ fontSize: '0.72rem', color: '#7C3AED' }}>خصم مسموح: {fmt(t.allowed_discount)}</div>
                        )}
                      </td>
                      <td style={{ padding: '10px 10px', fontWeight: 700, color: '#D97706' }}>
                        {t.purchase_total !== 0 ? (
                          <div>
                            {fmt(t.purchase_total)}
                            <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                              {fmt(t.purchase_net_weight, 2)} كجم × {fmt(t.purchase_price)}
                            </div>
                          </div>
                        ) : '-'}
                      </td>
                      <td style={{ padding: '10px 10px', fontWeight: 700, color: '#16A34A' }}>
                        {t.paid_amount !== 0 ? (
                          <div>
                            {fmt(t.paid_amount)}
                            <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                              {CHANNELS[t.payment_channel] || t.payment_channel}
                            </div>
                          </div>
                        ) : '-'}
                      </td>
                      <td style={{ padding: '10px 10px', fontWeight: 800, color: t.running_balance > 0 ? '#16A34A' : t.running_balance < 0 ? '#DC2626' : 'var(--text-primary)', whiteSpace: 'nowrap' }}>
                        {fmt(t.running_balance)}
                      </td>
                      <td style={{ padding: '10px 10px', maxWidth: 220, fontSize: '0.78rem' }}>
                        <div>{t.description || t.notes || '-'}</div>
                        {(t.reference_number || t.source_name) && (
                          <div style={{ color: 'var(--text-muted)', marginTop: 2 }}>
                            {t.source_name ? `المصدر: ${t.source_name}` : ''}
                            {t.reference_number ? ` | مرجع: ${t.reference_number}` : ''}
                          </div>
                        )}
                      </td>
                      <td className="no-print" style={{ padding: '10px 10px' }}>
                        <div style={{ display: 'flex', gap: 4, alignItems: 'center', flexWrap: 'wrap' }}>
                          {Number(t.paid_amount || 0) > 0 && (
                            t.synced_to_treasury ? (
                              <span style={{ fontSize: '0.68rem', background: '#DCFCE7', color: '#16A34A', padding: '2px 6px', borderRadius: 99, fontWeight: 700 }}>بالخزينة</span>
                            ) : (
                              <button type="button" className="btn btn-outline btn-sm" style={{ padding: '2px 6px', fontSize: '0.7rem', color: '#0284C7', borderColor: '#BAE6FD' }} onClick={() => handleSyncToTreasury(t)}>
                                ترحيل للخزينة
                              </button>
                            )
                          )}
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            style={{ padding: '4px 7px', color: '#B45309', borderColor: '#FDE68A' }}
                            title="نقل الحركة لقسم آخر"
                            onClick={() =>
                              setReclassifyModal({
                                mode: 'rows',
                                ids: [t.id],
                                label: `حركة العميل "${t.customer_name}" بتاريخ ${fmtDate(t.date)}`,
                                targetRole: t.account_category === 'management' ? 'customer_sections' : 'extrusion',
                              })
                            }
                          >
                            <ArrowLeftRight size={13} />
                          </button>
                          <button className="btn btn-outline btn-sm" style={{ padding: '4px 7px' }} onClick={() => openEditTx(t)}>
                            <Edit size={13} />
                          </button>
                          <button className="btn btn-outline btn-sm" style={{ padding: '4px 7px', color: 'var(--danger)' }} onClick={() => setDeleteTx(t)}>
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {/* Pagination */}
        {pagination.totalPages > 1 && (
          <div className="no-print" style={{ padding: 12, display: 'flex', justifyContent: 'center', gap: 8, borderTop: '1px solid var(--border)' }}>
            <button className="btn btn-outline btn-sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>السابق</button>
            <span style={{ alignSelf: 'center', fontSize: '0.85rem' }}>صفحة {page} من {pagination.totalPages} ({pagination.total} سجل)</span>
            <button className="btn btn-outline btn-sm" disabled={page >= pagination.totalPages} onClick={() => setPage(page + 1)}>التالي</button>
          </div>
        )}
      </div>

      {/* Add/Edit Transaction Modal */}
      <Modal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        title={editingTx ? 'تعديل حركة عميل' : 'تسجيل حركة جديدة في حساب العميل'}
        maxWidth="760px"
      >
        <form onSubmit={handleSaveTx} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr', gap: 12 }}>
            <div className="form-group">
              <label className="form-label">العميل *</label>
              <select
                className="form-input"
                required
                value={txForm.customer_id}
                onChange={(e) => {
                  const cObj = customers.find((c) => String(c.id) === e.target.value);
                  setTxForm({
                    ...txForm,
                    customer_id: e.target.value,
                    account_category: cObj?.account_category === 'management' ? 'management' : txForm.account_category,
                  });
                }}
              >
                <option value="">-- اختر العميل --</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>{c.name} {c.customer_code ? `(${c.customer_code})` : ''}</option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">التاريخ *</label>
              <input type="date" className="form-input" required value={txForm.date} onChange={(e) => setTxForm({ ...txForm, date: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">نوع الحساب</label>
              <select className="form-input" value={txForm.account_category} onChange={(e) => setTxForm({ ...txForm, account_category: e.target.value })}>
                <option value="sections">قطاعات الإدارة</option>
                <option value="management">حسابات الإدارة</option>
              </select>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12 }}>
            <div className="form-group">
              <label className="form-label">نوع السند *</label>
              <select className="form-input" value={txForm.voucher_type} onChange={(e) => setTxForm({ ...txForm, voucher_type: e.target.value })}>
                {Object.entries(VOUCHER_TYPES).map(([k, v]) => (
                  <option key={k} value={k}>{v.label}</option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">الصنف</label>
              <input
                list="factory-customer-items-list"
                className="form-input"
                placeholder="اختر أو اكتب الصنف"
                value={txForm.item_name}
                onChange={(e) => {
                  const val = e.target.value;
                  const match = items.find((i) => i.name === val);
                  setTxForm({
                    ...txForm,
                    item_name: val,
                    sale_price: match && Number(match.default_price) > 0 && !txForm.sale_price ? match.default_price : txForm.sale_price,
                  });
                }}
              />
              <datalist id="factory-customer-items-list">
                {items.map((i) => <option key={i.id} value={i.name} />)}
              </datalist>
            </div>
            <div className="form-group">
              <label className="form-label">مصدر البضاعة / التوجيه</label>
              <input className="form-input" placeholder="تندا / الهلال / مخزن السلسبيل..." value={txForm.source_name} onChange={(e) => setTxForm({ ...txForm, source_name: e.target.value })} />
            </div>
          </div>

          {/* Sales Section */}
          {showSaleSide && (
            <div style={{ background: '#F0F9FF', border: '1px solid #BAE6FD', borderRadius: 10, padding: 12 }}>
              <div style={{ fontWeight: 700, color: '#0369A1', marginBottom: 8, fontSize: '0.88rem' }}>بيانات المبيعات / المرتجع (الجانب المدين)</div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 8 }}>
                <div className="form-group">
                  <label className="form-label" style={{ fontSize: '0.76rem' }}>الوزن (كجم)</label>
                  <input type="number" step="0.001" className="form-input" value={txForm.sale_weight} onChange={(e) => setTxForm({ ...txForm, sale_weight: e.target.value })} />
                </div>
                <div className="form-group">
                  <label className="form-label" style={{ fontSize: '0.76rem' }}>مرتجع (كجم)</label>
                  <input type="number" step="0.001" className="form-input" value={txForm.sale_return_weight} onChange={(e) => setTxForm({ ...txForm, sale_return_weight: e.target.value })} />
                </div>
                <div className="form-group">
                  <label className="form-label" style={{ fontSize: '0.76rem' }}>خصم وزن (كجم)</label>
                  <input type="number" step="0.001" className="form-input" value={txForm.sale_weight_discount} onChange={(e) => setTxForm({ ...txForm, sale_weight_discount: e.target.value })} />
                </div>
                <div className="form-group">
                  <label className="form-label" style={{ fontSize: '0.76rem' }}>السعر (ج.م)</label>
                  <input type="number" step="0.01" className="form-input" value={txForm.sale_price} onChange={(e) => setTxForm({ ...txForm, sale_price: e.target.value })} />
                </div>
                <div className="form-group">
                  <label className="form-label" style={{ fontSize: '0.76rem' }}>خصم مسموح به (ج.م)</label>
                  <input type="number" step="0.01" className="form-input" value={txForm.allowed_discount} onChange={(e) => setTxForm({ ...txForm, allowed_discount: e.target.value })} />
                </div>
              </div>
              <div style={{ marginTop: 8, fontSize: '0.84rem', fontWeight: 700, color: '#0369A1' }}>
                الوزن الصافي: {fmt(liveCalc.sNet, 2)} كجم — إجمالي المدين: {fmt(liveCalc.sTotal)} ج.م
              </div>
            </div>
          )}

          {/* Purchase Offset Section */}
          {showPurchaseSide && (
            <div style={{ background: '#FFFBEB', border: '1px solid #FDE68A', borderRadius: 10, padding: 12 }}>
              <div style={{ fontWeight: 700, color: '#B45309', marginBottom: 8, fontSize: '0.88rem' }}>بيانات المشتريات / المقاصة من العميل (الجانب الدائن)</div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 }}>
                <div className="form-group">
                  <label className="form-label" style={{ fontSize: '0.76rem' }}>وزن المشتريات</label>
                  <input type="number" step="0.001" className="form-input" value={txForm.purchase_weight} onChange={(e) => setTxForm({ ...txForm, purchase_weight: e.target.value })} />
                </div>
                <div className="form-group">
                  <label className="form-label" style={{ fontSize: '0.76rem' }}>مرتجع مشتريات</label>
                  <input type="number" step="0.001" className="form-input" value={txForm.purchase_return_weight} onChange={(e) => setTxForm({ ...txForm, purchase_return_weight: e.target.value })} />
                </div>
                <div className="form-group">
                  <label className="form-label" style={{ fontSize: '0.76rem' }}>خصم مكتسب (وزن)</label>
                  <input type="number" step="0.001" className="form-input" value={txForm.purchase_weight_discount} onChange={(e) => setTxForm({ ...txForm, purchase_weight_discount: e.target.value })} />
                </div>
                <div className="form-group">
                  <label className="form-label" style={{ fontSize: '0.76rem' }}>سعر الشراء</label>
                  <input type="number" step="0.01" className="form-input" value={txForm.purchase_price} onChange={(e) => setTxForm({ ...txForm, purchase_price: e.target.value })} />
                </div>
              </div>
              <div style={{ marginTop: 8, fontSize: '0.84rem', fontWeight: 700, color: '#B45309' }}>
                صافي وزن المشتريات: {fmt(liveCalc.pNet, 2)} كجم — إجمالي قيمة المشتريات (دائن): {fmt(liveCalc.pTotal)} ج.م
              </div>
            </div>
          )}

          {/* Payment Section */}
          <div style={{ background: '#ECFDF5', border: '1px solid #A7F3D0', borderRadius: 10, padding: 12 }}>
            <div style={{ fontWeight: 700, color: '#047857', marginBottom: 8, fontSize: '0.88rem' }}>بيانات السداد والتحصيل (الدائن)</div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
              <div className="form-group">
                <label className="form-label" style={{ fontSize: '0.78rem' }}>المبلغ المسدد (ج.م)</label>
                <input type="number" step="0.01" className="form-input" value={txForm.paid_amount} onChange={(e) => setTxForm({ ...txForm, paid_amount: e.target.value })} />
              </div>
              <div className="form-group">
                <label className="form-label" style={{ fontSize: '0.78rem' }}>قناة الدفع</label>
                <select className="form-input" value={txForm.payment_channel} onChange={(e) => setTxForm({ ...txForm, payment_channel: e.target.value })}>
                  {Object.entries(CHANNELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </div>
              <div className="form-group">
                <label className="form-label" style={{ fontSize: '0.78rem' }}>رقم المرجع / المستند البنكي</label>
                <input className="form-input" placeholder="مثال: TT2620398" value={txForm.reference_number} onChange={(e) => setTxForm({ ...txForm, reference_number: e.target.value })} />
              </div>
            </div>
            {!editingTx && Number(txForm.paid_amount || 0) > 0 && (
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10, cursor: 'pointer', fontSize: '0.84rem', color: '#065F46', fontWeight: 700 }}>
                <input type="checkbox" checked={!!txForm.sync_to_treasury} onChange={(e) => setTxForm({ ...txForm, sync_to_treasury: e.target.checked })} />
                ترحيل هذا التحصيل مباشرة إلى خزينة المصنع
              </label>
            )}
          </div>

          <div className="form-group">
            <label className="form-label">البيان والتفاصيل</label>
            <input className="form-input" placeholder="مثال: إيداع ببنك القاهرة / مبيعات قطاع تندا / خصم 15 ك للطن..." value={txForm.description} onChange={(e) => setTxForm({ ...txForm, description: e.target.value })} />
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <button type="button" className="btn btn-outline" onClick={() => setIsModalOpen(false)}>إلغاء</button>
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? 'جارٍ الحفظ...' : editingTx ? 'حفظ التعديل' : 'تسجيل الحركة'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmModal
        isOpen={!!deleteTx}
        onClose={() => setDeleteTx(null)}
        onConfirm={handleConfirmDelete}
        title="حذف حركة"
        message={`هل أنت متأكد من حذف هذه الحركة للعميل "${deleteTx?.customer_name}"؟`}
      />

      {/* Reclassify / Move Modal */}
      <Modal
        isOpen={!!reclassifyModal}
        onClose={() => setReclassifyModal(null)}
        title="نقل حركات أو حساب إلى قسم آخر"
        maxWidth="500px"
      >
        {reclassifyModal && (
          <form onSubmit={handleConfirmReclassify} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ background: '#FFF7ED', border: '1px solid #FDBA74', borderRadius: 10, padding: 12, fontSize: '0.86rem', color: '#9A3412' }}>
              <strong>النطاق المحدد للنقل:</strong> {reclassifyModal.label}
              <div style={{ marginTop: 4, fontSize: '0.78rem' }}>
                سيتم نقل السجلات إلى القسم المختار وربطها بنفس ملف الشخص الموحّد تلقائياً دون فقدان أي بيانات.
              </div>
            </div>
            <div className="form-group">
              <label className="form-label">القسم الهدف (نقل إلى)</label>
              <select
                className="form-input"
                value={reclassifyModal.targetRole}
                onChange={(e) => setReclassifyModal((p) => ({ ...p, targetRole: e.target.value }))}
              >
                <option value="customer_sections">عملاء قطاعات الإدارة</option>
                <option value="customer_management">حسابات عملاء الإدارة</option>
                <option value="extrusion">تشغيل القطاعات (المكابس)</option>
                <option value="supplier">موردين الخامات</option>
              </select>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
              <button type="button" className="btn btn-outline" onClick={() => setReclassifyModal(null)}>إلغاء</button>
              <button type="submit" className="btn btn-primary" disabled={reclassifying}>
                {reclassifying ? 'جارٍ النقل...' : 'تأكيد النقل الآن'}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
};

export default FactoryCustomerLedgerPage;
