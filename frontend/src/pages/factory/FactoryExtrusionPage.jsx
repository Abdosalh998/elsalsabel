import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  ArrowLeftRight, Plus, Upload, FileSpreadsheet, Search, Trash2, BookOpen,
  Printer, ArrowUpRight, ArrowDownLeft, Factory, Scale, Edit2
} from 'lucide-react';
import toast from 'react-hot-toast';
import { format } from 'date-fns';
import * as XLSX from 'xlsx';
import { factorySupplierService } from '../../services/factorySupplier.service';
import { factoryPartiesService } from '../../services/factoryParties.service';
import { parseExtrusionWorkbook } from '../../utils/factorySupplierExcelParser';
import Modal from '../../components/common/Modal';
import ConfirmModal from '../../components/common/ConfirmModal';

const fmt = (n, d = 2) => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const fmtDate = (d) => {
  if (!d) return '-';
  try { return format(new Date(d), 'yyyy/MM/dd'); } catch { return String(d).slice(0, 10); }
};

const MOVEMENT_TYPES = {
  raw_sent: { label: 'إرسال خام / بيليت', bg: '#E0F2FE', color: '#0284C7' },
  profiles_received: { label: 'استلام قطاعات', bg: '#DCFCE7', color: '#16A34A' },
  sale: { label: 'مبيعات قطاع', bg: '#FEF3C7', color: '#D97706' },
  payment: { label: 'دفعة سداد', bg: '#EDE9FE', color: '#7C3AED' },
  transfer: { label: 'تحويل / توجيه', bg: '#F1F5F9', color: '#475569' },
  adjustment: { label: 'تسوية رصيد', bg: '#FCE7F3', color: '#DB2777' },
};

const EMPTY_EXT_SUP = {
  supplier_code: '',
  name: '',
  phone: '',
  address: '',
  opening_weight_balance: '',
  opening_money_balance: '',
  has_sales_mode: false,
  notes: '',
};

const createEmptyExtTx = (supId = '') => ({
  supplier_id: supId,
  date: format(new Date(), 'yyyy-MM-dd'),
  movement_type: 'raw_sent',
  item_name: '',
  raw_sent_weight: '',
  salsabeel_weight: '',
  profiles_received_weight: '',
  operation_price: '',
  operation_weight_basis: 'profiles_received',
  operation_total: '',
  sale_weight: '',
  sale_price: '',
  sale_total: '',
  paid_amount: '',
  payment_channel: 'نقدي / الخزينة',
  reference_number: '',
  directed_to: '',
  notes: '',
  sync_to_expense: false,
});

const FactoryExtrusionPage = () => {
  const [activeTab, setActiveTab] = useState('balances'); // 'balances' | 'ledger'
  const [suppliers, setSuppliers] = useState([]);
  const [summary, setSummary] = useState({});
  const [transactions, setTransactions] = useState([]);
  const [txSummary, setTxSummary] = useState({});
  const [pagination, setPagination] = useState({ page: 1, limit: 100, total: 0, totalPages: 1 });
  const [loading, setLoading] = useState(true);

  // Filters
  const [search, setSearch] = useState('');
  const [txSupplierId, setTxSupplierId] = useState('all');
  const [txType, setTxType] = useState('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [txSearch, setTxSearch] = useState('');
  const [txPage, setTxPage] = useState(1);

  // Modals
  const [isSupModalOpen, setIsSupModalOpen] = useState(false);
  const [editingSupId, setEditingSupId] = useState(null);
  const [supForm, setSupForm] = useState(EMPTY_EXT_SUP);
  const [isTxModalOpen, setIsTxModalOpen] = useState(false);
  const [editingTxId, setEditingTxId] = useState(null);
  const [txForm, setTxForm] = useState(createEmptyExtTx());
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [importPreview, setImportPreview] = useState(null);
  const [replaceExisting, setReplaceExisting] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null); // { type: 'sup'|'tx', id, label }
  const [reclassifyModal, setReclassifyModal] = useState(null);
  const [reclassifying, setReclassifying] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const loadSuppliers = useCallback(async () => {
    setLoading(true);
    try {
      const res = await factorySupplierService.getExtrusionSuppliers();
      if (res.success) {
        setSuppliers(res.data.suppliers || []);
        setSummary(res.data.summary || {});
      }
    } catch {
      toast.error('تعذر تحميل بيانات مصانع التشغيل');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadLedger = useCallback(async () => {
    setLoading(true);
    try {
      const res = await factorySupplierService.getExtrusionTransactions({
        supplier_id: txSupplierId !== 'all' ? txSupplierId : undefined,
        movement_type: txType !== 'all' ? txType : undefined,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
        search: txSearch || undefined,
        page: txPage,
        limit: 100,
      });
      if (res.success) {
        setTransactions(res.data.transactions || []);
        setTxSummary(res.data.summary || {});
        setPagination(res.data.pagination || { page: 1, limit: 100, total: 0, totalPages: 1 });
      }
    } catch {
      toast.error('تعذر تحميل حركات التشغيل');
    } finally {
      setLoading(false);
    }
  }, [txSupplierId, txType, dateFrom, dateTo, txSearch, txPage]);

  useEffect(() => {
    loadSuppliers();
  }, [loadSuppliers]);

  useEffect(() => {
    if (activeTab === 'ledger') {
      loadLedger();
    }
  }, [activeTab, loadLedger]);

  const filteredSuppliers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return suppliers;
    return suppliers.filter((s) =>
      String(s.name || '').toLowerCase().includes(q) ||
      String(s.supplier_code || '').toLowerCase().includes(q) ||
      String(s.phone || '').toLowerCase().includes(q)
    );
  }, [suppliers, search]);

  const selectedSupplier = useMemo(() => {
    if (txSupplierId === 'all') return null;
    return suppliers.find((s) => String(s.id) === String(txSupplierId)) || null;
  }, [suppliers, txSupplierId]);

  const openLedgerForSupplier = (supId) => {
    setTxSupplierId(String(supId));
    setTxPage(1);
    setActiveTab('ledger');
  };

  // Auto compute previews inside Tx Modal
  const computedOperationTotal = useMemo(() => {
    const price = parseFloat(txForm.operation_price) || 0;
    if (!price) return parseFloat(txForm.operation_total) || 0;
    let basisWeight = 0;
    if (txForm.operation_weight_basis === 'raw_sent') basisWeight = parseFloat(txForm.raw_sent_weight) || 0;
    else if (txForm.operation_weight_basis === 'profiles_received') basisWeight = parseFloat(txForm.profiles_received_weight) || 0;
    else basisWeight = parseFloat(txForm.profiles_received_weight) || parseFloat(txForm.raw_sent_weight) || 0;
    return Number((basisWeight * price).toFixed(2));
  }, [txForm.operation_price, txForm.operation_weight_basis, txForm.raw_sent_weight, txForm.profiles_received_weight, txForm.operation_total]);

  const computedSaleTotal = useMemo(() => {
    const w = parseFloat(txForm.sale_weight) || 0;
    const p = parseFloat(txForm.sale_price) || 0;
    if (w && p) return Number((w * p).toFixed(2));
    return parseFloat(txForm.sale_total) || 0;
  }, [txForm.sale_weight, txForm.sale_price, txForm.sale_total]);

  const handleSaveSupplier = async (e) => {
    e.preventDefault();
    if (!supForm.name.trim()) return toast.error('اسم مصنع / مورد التشغيل مطلوب');
    setSubmitting(true);
    try {
      if (editingSupId) {
        await factorySupplierService.updateExtrusionSupplier(editingSupId, supForm);
        toast.success('تم تعديل بيانات مصنع التشغيل بنجاح');
      } else {
        await factorySupplierService.createExtrusionSupplier(supForm);
        toast.success('تم إضافة مصنع التشغيل بنجاح');
      }
      setIsSupModalOpen(false);
      setEditingSupId(null);
      loadSuppliers();
    } catch (err) {
      toast.error(err.response?.data?.message || 'تعذر حفظ المصنع');
    } finally {
      setSubmitting(false);
    }
  };

  const openEditSupplier = (s) => {
    setEditingSupId(s.id);
    setSupForm({
      supplier_code: s.supplier_code || '',
      name: s.name || '',
      phone: s.phone || '',
      address: s.address || '',
      opening_weight_balance: s.opening_weight_balance ?? '',
      opening_money_balance: s.opening_money_balance ?? '',
      has_sales_mode: Boolean(s.has_sales_mode),
      notes: s.notes || '',
    });
    setIsSupModalOpen(true);
  };

  const handleSaveTx = async (e) => {
    e.preventDefault();
    if (!txForm.supplier_id) return toast.error('يرجى اختيار مصنع التشغيل');
    setSubmitting(true);
    try {
      const payload = {
        ...txForm,
        operation_total: txForm.operation_total !== '' ? parseFloat(txForm.operation_total) : computedOperationTotal,
        sale_total: txForm.sale_total !== '' ? parseFloat(txForm.sale_total) : computedSaleTotal,
      };
      if (editingTxId) {
        await factorySupplierService.updateExtrusionTransaction(editingTxId, payload);
        toast.success('تم تعديل حركة التشغيل بنجاح');
      } else {
        await factorySupplierService.createExtrusionTransaction(payload);
        toast.success('تم تسجيل حركة التشغيل بنجاح');
      }
      setIsTxModalOpen(false);
      setEditingTxId(null);
      loadSuppliers();
      if (activeTab === 'ledger') loadLedger();
    } catch (err) {
      toast.error(err.response?.data?.message || 'تعذر حفظ الحركة');
    } finally {
      setSubmitting(false);
    }
  };

  const openEditTx = (t) => {
    setEditingTxId(t.id);
    setTxForm({
      supplier_id: String(t.supplier_id || ''),
      date: t.date ? String(t.date).slice(0, 10) : format(new Date(), 'yyyy-MM-dd'),
      movement_type: t.movement_type || 'raw_sent',
      item_name: t.item_name || '',
      raw_sent_weight: t.raw_sent_weight ?? '',
      salsabeel_weight: t.salsabeel_weight ?? '',
      profiles_received_weight: t.profiles_received_weight ?? '',
      operation_price: t.operation_price ?? '',
      operation_weight_basis: 'profiles_received',
      operation_total: t.operation_total ?? '',
      sale_weight: t.sale_weight ?? '',
      sale_price: t.sale_price ?? '',
      sale_total: t.sale_total ?? '',
      paid_amount: t.paid_amount ?? '',
      payment_channel: t.payment_channel || 'نقدي / الخزينة',
      reference_number: t.reference_number || '',
      directed_to: t.directed_to || '',
      notes: t.notes || '',
      sync_to_expense: false,
    });
    setIsTxModalOpen(true);
  };

  const handleConfirmReclassify = async (e) => {
    e.preventDefault();
    if (!reclassifyModal) return;
    setReclassifying(true);
    try {
      const payload =
        reclassifyModal.mode === 'sup'
          ? {
              source_role: 'extrusion',
              source_profile_id: reclassifyModal.id,
              all_for_source: true,
              target_role: reclassifyModal.targetRole,
              deactivate_empty_source: true,
            }
          : {
              source_role: 'extrusion',
              transaction_ids: [reclassifyModal.id],
              all_for_source: false,
              target_role: reclassifyModal.targetRole,
              deactivate_empty_source: true,
            };
      const res = await factoryPartiesService.reclassifyRecords(payload);
      toast.success(res.message || 'تم النقل بنجاح');
      setReclassifyModal(null);
      loadSuppliers();
      if (activeTab === 'ledger') loadLedger();
    } catch (err) {
      toast.error(err?.response?.data?.message || 'تعذر النقل');
    } finally {
      setReclassifying(false);
    }
  };

  const handleSyncExtrusionTx = async (tx) => {
    try {
      await factorySupplierService.syncExtrusionTransactionToExpense(tx.id);
      toast.success('تم نقل الدفعة إلى المصروفات والخزينة');
      loadLedger();
    } catch (err) {
      toast.error(err.response?.data?.message || 'تعذر النقل للمصروفات');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      if (deleteTarget.type === 'sup') {
        await factorySupplierService.deleteExtrusionSupplier(deleteTarget.id);
        toast.success('تم حذف مصنع التشغيل وجميع حركاته');
        if (String(txSupplierId) === String(deleteTarget.id)) setTxSupplierId('all');
      } else {
        await factorySupplierService.deleteExtrusionTransaction(deleteTarget.id);
        toast.success('تم حذف الحركة');
      }
      setDeleteTarget(null);
      loadSuppliers();
      if (activeTab === 'ledger') loadLedger();
    } catch (err) {
      toast.error(err.response?.data?.message || 'تعذر الحذف');
    }
  };

  const handleExcelFileChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const parsed = parseExtrusionWorkbook(buf);
      setImportPreview({ ...parsed, fileName: file.name });
      toast.success(`تمت قراءة ${parsed.extrusion_suppliers.length} مصنع تشغيل و ${parsed.extrusion_transactions.length} حركة`);
    } catch (err) {
      console.error(err);
      toast.error('تعذر قراءة ملف الإكسيل — تأكد أنه شيت موردين تشغيل القطاعات');
    }
  };

  const handleConfirmImport = async () => {
    if (!importPreview) return;
    setSubmitting(true);
    try {
      const res = await factorySupplierService.importFromExcel({
        import_type: 'extrusion',
        replace_existing: replaceExisting,
        extrusion_suppliers: importPreview.extrusion_suppliers,
        extrusion_transactions: importPreview.extrusion_transactions,
      });
      toast.success(res.message || 'تم الاستيراد بنجاح');
      setIsImportModalOpen(false);
      setImportPreview(null);
      loadSuppliers();
      if (activeTab === 'ledger') loadLedger();
    } catch (err) {
      toast.error(err.response?.data?.message || 'حدث خطأ أثناء الاستيراد');
    } finally {
      setSubmitting(false);
    }
  };

  const handleExportExcel = () => {
    if (activeTab === 'balances') {
      const rows = filteredSuppliers.map((s, idx) => ({
        '#': idx + 1,
        'الكود': s.supplier_code || '',
        'مصنع التشغيل': s.name,
        'أول مدة خام (كجم)': Number(s.opening_weight_balance || 0),
        'خام مرسل (كجم)': Number(s.total_raw_sent || 0),
        'قطاعات مستلمة (كجم)': Number(s.total_profiles_received || 0),
        'المتبقي خام (كجم)': Number(s.remaining_weight || 0),
        'أول مدة مالي': Number(s.opening_money_balance || 0),
        'قيمة التشغيل': Number(s.total_operation_cost || 0),
        'المبيعات': Number(s.total_sales || 0),
        'المدفوع': Number(s.total_paid || 0),
        'الرصيد المالي (علينا + / لينا -)': Number(s.net_money_balance || 0),
      }));
      const ws = XLSX.utils.json_to_sheet(rows);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'ارصدة_موردين_التشغيل');
      XLSX.writeFile(wb, 'موردين_تشغيل_القطاعات.xlsx');
    } else {
      const rows = transactions.map((t) => ({
        'التاريخ': fmtDate(t.date),
        'المصنع': t.supplier_name,
        'النوع': MOVEMENT_TYPES[t.movement_type]?.label || t.movement_type,
        'الصنف': t.item_name || '',
        'خام مرسل': Number(t.raw_sent_weight || 0),
        'وزن السلسبيل': Number(t.salsabeel_weight || 0),
        'قطاعات مستلمة': Number(t.profiles_received_weight || 0),
        'رصيد الخام': Number(t.running_weight_balance || 0),
        'سعر التشغيل': Number(t.operation_price || 0),
        'قيمة التشغيل': Number(t.operation_total || 0),
        'مبيعات': Number(t.sale_total || 0),
        'مدفوع': Number(t.paid_amount || 0),
        'الرصيد المالي': Number(t.running_money_balance || 0),
        'التوجيه': t.directed_to || '',
        'ملاحظات': t.notes || '',
      }));
      const ws = XLSX.utils.json_to_sheet(rows);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'حركة_تشغيل_القطاعات');
      XLSX.writeFile(wb, 'كشف_حركة_تشغيل_القطاعات.xlsx');
    }
  };

  return (
    <div className="page-container" style={{ direction: 'rtl' }}>
      <div className="page-header" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 18 }}>
        <div>
          <h1 className="page-title" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <ArrowLeftRight size={26} color="var(--primary)" />
            موردين ومصانع تشغيل القطاعات
          </h1>
          <p className="page-subtitle">متابعة الخام المرسل للمسابك ومصانع البثق، القطاعات المستلمة، تكلفة التشغيل، التوجيه، والمبيعات</p>
        </div>
        <div className="no-print" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <button className="btn btn-outline btn-sm" onClick={() => setIsImportModalOpen(true)}>
            <Upload size={16} /> استيراد من إكسيل (.xlsx)
          </button>
          <button className="btn btn-outline btn-sm" onClick={handleExportExcel}>
            <FileSpreadsheet size={16} /> تصدير Excel
          </button>
          <button className="btn btn-outline btn-sm" onClick={() => window.print()}>
            <Printer size={16} /> طباعة
          </button>
          {activeTab === 'balances' ? (
            <button className="btn btn-primary" onClick={() => { setEditingSupId(null); setSupForm(EMPTY_EXT_SUP); setIsSupModalOpen(true); }}>
              <Plus size={18} /> إضافة مصنع تشغيل
            </button>
          ) : (
            <button className="btn btn-primary" onClick={() => { setEditingTxId(null); setTxForm(createEmptyExtTx(txSupplierId !== 'all' ? txSupplierId : '')); setIsTxModalOpen(true); }}>
              <Plus size={18} /> تسجيل حركة تشغيل
            </button>
          )}
        </div>
      </div>

      {/* KPIs */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 175px), 1fr))', gap: 12, marginBottom: 18 }}>
        <div className="card" style={{ padding: '14px 16px' }}>
          <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>مصانع التشغيل</div>
          <div style={{ fontSize: '1.35rem', fontWeight: 800, color: 'var(--primary)' }}>{summary.suppliers_count || 0}</div>
        </div>
        <div className="card" style={{ padding: '14px 16px' }}>
          <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>إجمالي الخام المرسل</div>
          <div style={{ fontSize: '1.25rem', fontWeight: 800, color: '#0284C7' }}>{fmt(summary.total_raw_sent, 1)} كجم</div>
        </div>
        <div className="card" style={{ padding: '14px 16px' }}>
          <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>إجمالي القطاعات المستلمة</div>
          <div style={{ fontSize: '1.25rem', fontWeight: 800, color: '#16A34A' }}>{fmt(summary.total_profiles_received, 1)} كجم</div>
        </div>
        <div className="card" style={{ padding: '14px 16px', borderRight: '4px solid #F59E0B' }}>
          <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 4 }}>
            <Scale size={14} color="#D97706" /> صافي رصيد الخام المتبقي
          </div>
          <div style={{ fontSize: '1.25rem', fontWeight: 800, color: '#D97706' }}>{fmt(summary.total_remaining_weight, 1)} كجم</div>
        </div>
        <div className="card" style={{ padding: '14px 16px', borderRight: '4px solid #DC2626' }}>
          <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 4 }}>
            <ArrowDownLeft size={14} color="#DC2626" /> علينا دائن (مستحق لهم)
          </div>
          <div style={{ fontSize: '1.25rem', fontWeight: 800, color: '#DC2626' }}>{fmt(summary.total_payable)} ج.م</div>
        </div>
        <div className="card" style={{ padding: '14px 16px', borderRight: '4px solid #16A34A' }}>
          <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 4 }}>
            <ArrowUpRight size={14} color="#16A34A" /> لينا مدين (دفعات/أرصدة)
          </div>
          <div style={{ fontSize: '1.25rem', fontWeight: 800, color: '#16A34A' }}>{fmt(summary.total_receivable)} ج.م</div>
        </div>
      </div>

      {/* Tabs */}
      <div className="no-print" style={{ display: 'flex', gap: 8, marginBottom: 16, flexWrap: 'wrap' }}>
        <button className={`btn ${activeTab === 'balances' ? 'btn-primary' : 'btn-outline'}`} onClick={() => setActiveTab('balances')}>
          <Factory size={16} /> أرصدة مصانع تشغيل القطاعات ({suppliers.length})
        </button>
        <button className={`btn ${activeTab === 'ledger' ? 'btn-primary' : 'btn-outline'}`} onClick={() => setActiveTab('ledger')}>
          <BookOpen size={16} /> كشف وحركة التشغيل والتوجيه
        </button>
      </div>

      {/* TAB 1: BALANCES */}
      {activeTab === 'balances' && (
        <div className="card">
          <div className="no-print" style={{ padding: 14, borderBottom: '1px solid var(--border)', display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <div style={{ flex: '1 1 260px', position: 'relative' }}>
              <Search size={15} style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
              <input className="form-input" style={{ paddingRight: 32 }} placeholder="بحث باسم مصنع التشغيل أو الكود..." value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
          </div>

          <div style={{ overflowX: 'auto' }}>
            {loading ? (
              <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-muted)' }}>جاري تحميل الأرصدة...</div>
            ) : filteredSuppliers.length === 0 ? (
              <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-muted)' }}>لا توجد مصانع تشغيل مسجلة بعد — يمكنك الإضافة يدوياً أو الاستيراد من الإكسيل</div>
            ) : (
              <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'right', fontSize: '0.84rem' }}>
                <thead>
                  <tr style={{ background: 'var(--bg)', borderBottom: '2px solid var(--border)' }}>
                    <th style={{ padding: '11px 10px' }}>كود العميل</th>
                    <th style={{ padding: '11px 10px' }}>مصنع التشغيل</th>
                    <th style={{ padding: '11px 10px' }}>الكمية الواردة (خام)</th>
                    <th style={{ padding: '11px 10px' }}>الكمية المنصرفة (قطاعات)</th>
                    <th style={{ padding: '11px 10px' }}>الكمية المتبقية</th>
                    <th style={{ padding: '11px 10px' }}>أول مدة مالي</th>
                    <th style={{ padding: '11px 10px' }}>إجمالي قيمة التشغيل</th>
                    <th style={{ padding: '11px 10px' }}>قيمة المبيعات</th>
                    <th style={{ padding: '11px 10px' }}>المسدد (المدفوع)</th>
                    <th style={{ padding: '11px 10px', color: '#16A34A' }}>لينا (مدين)</th>
                    <th style={{ padding: '11px 10px', color: '#DC2626' }}>علينا (دائن)</th>
                    <th className="no-print" style={{ padding: '11px 10px' }}>إجراءات</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredSuppliers.map((s, i) => {
                    const remW = Number(s.remaining_weight || 0);
                    const recAmt = Number(s.receivable_amount || 0);
                    const payAmt = Number(s.payable_amount || 0);
                    return (
                      <tr key={s.id} style={{ borderBottom: '1px solid var(--border)' }}>
                        <td style={{ padding: '10px', fontWeight: 700 }}>{s.supplier_code || i + 1}</td>
                        <td style={{ padding: '10px' }}>
                          <div style={{ fontWeight: 800 }}>{s.name}</div>
                          {s.has_sales_mode && (
                            <span style={{ fontSize: '0.7rem', background: '#FEF3C7', color: '#B45309', padding: '1px 6px', borderRadius: 99, fontWeight: 700 }}>
                              وضع التشغيل + المبيعات
                            </span>
                          )}
                        </td>
                        <td style={{ padding: '10px', color: '#0284C7', fontWeight: 700 }}>{fmt(s.total_raw_sent, 2)}</td>
                        <td style={{ padding: '10px', color: '#16A34A', fontWeight: 700 }}>{fmt(s.total_profiles_received, 2)}</td>
                        <td style={{ padding: '10px', fontWeight: 800, color: remW > 0.01 ? '#D97706' : remW < -0.01 ? '#DC2626' : 'var(--text-muted)' }}>
                          {fmt(remW, 2)} كجم
                        </td>
                        <td style={{ padding: '10px' }}>{fmt(s.opening_money_balance)}</td>
                        <td style={{ padding: '10px', fontWeight: 700 }}>{fmt(s.total_operation_cost)}</td>
                        <td style={{ padding: '10px', color: '#D97706', fontWeight: 700 }}>{Number(s.total_sales || 0) !== 0 ? fmt(s.total_sales) : '-'}</td>
                        <td style={{ padding: '10px', color: '#7C3AED', fontWeight: 700 }}>{fmt(s.total_paid)}</td>
                        <td style={{ padding: '10px', color: '#16A34A', fontWeight: 800 }}>{recAmt > 0.01 ? fmt(recAmt) : '-'}</td>
                        <td style={{ padding: '10px', color: '#DC2626', fontWeight: 800 }}>{payAmt > 0.01 ? fmt(payAmt) : '-'}</td>
                        <td className="no-print" style={{ padding: '10px' }}>
                          <div style={{ display: 'flex', gap: 6 }}>
                            <button className="btn btn-outline btn-sm" onClick={() => openLedgerForSupplier(s.id)}>
                              <BookOpen size={14} /> كشف حساب
                            </button>
                            <button
                              className="btn btn-outline btn-sm"
                              title="تعديل بيانات المصنع"
                              onClick={() => openEditSupplier(s)}
                            >
                              <Edit2 size={14} />
                            </button>
                            <button
                              className="btn btn-outline btn-sm"
                              style={{ color: '#B45309', borderColor: '#FDE68A' }}
                              title="نقل الحساب لقسم آخر"
                              onClick={() => setReclassifyModal({ mode: 'sup', id: s.id, label: `كامل حساب "${s.name}" مع حركاته`, targetRole: 'customer_sections' })}
                            >
                              <ArrowLeftRight size={14} />
                            </button>
                            <button
                              className="btn btn-outline btn-sm"
                              style={{ color: '#DC2626', borderColor: '#FCA5A5' }}
                              onClick={() => setDeleteTarget({ type: 'sup', id: s.id, label: s.name })}
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr style={{ background: '#F8FAFC', borderTop: '2px solid var(--border)', fontWeight: 800 }}>
                    <td style={{ padding: '11px 10px' }} colSpan={2}>الإجمالي ({filteredSuppliers.length} مصنع)</td>
                    <td style={{ padding: '11px 10px', color: '#0284C7' }}>{fmt(filteredSuppliers.reduce((s, r) => s + Number(r.total_raw_sent || 0), 0), 2)}</td>
                    <td style={{ padding: '11px 10px', color: '#16A34A' }}>{fmt(filteredSuppliers.reduce((s, r) => s + Number(r.total_profiles_received || 0), 0), 2)}</td>
                    <td style={{ padding: '11px 10px', color: '#D97706' }}>{fmt(filteredSuppliers.reduce((s, r) => s + Number(r.remaining_weight || 0), 0), 2)} كجم</td>
                    <td style={{ padding: '11px 10px' }}>{fmt(filteredSuppliers.reduce((s, r) => s + Number(r.opening_money_balance || 0), 0))}</td>
                    <td style={{ padding: '11px 10px' }}>{fmt(filteredSuppliers.reduce((s, r) => s + Number(r.total_operation_cost || 0), 0))}</td>
                    <td style={{ padding: '11px 10px', color: '#D97706' }}>{fmt(filteredSuppliers.reduce((s, r) => s + Number(r.total_sales || 0), 0))}</td>
                    <td style={{ padding: '11px 10px', color: '#7C3AED' }}>{fmt(filteredSuppliers.reduce((s, r) => s + Number(r.total_paid || 0), 0))}</td>
                    <td style={{ padding: '11px 10px', color: '#16A34A' }}>{fmt(filteredSuppliers.reduce((s, r) => s + Number(r.receivable_amount || 0), 0))}</td>
                    <td style={{ padding: '11px 10px', color: '#DC2626' }}>{fmt(filteredSuppliers.reduce((s, r) => s + Number(r.payable_amount || 0), 0))}</td>
                    <td className="no-print" />
                  </tr>
                </tfoot>
              </table>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: LEDGER */}
      {activeTab === 'ledger' && (
        <>
          {selectedSupplier && (
            <div className="card" style={{ padding: '14px 18px', marginBottom: 14, borderRight: '4px solid var(--primary)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
              <div>
                <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>كشف حساب مصنع التشغيل</div>
                <div style={{ fontWeight: 800, fontSize: '1.12rem' }}>{selectedSupplier.name}</div>
              </div>
              <div style={{ display: 'flex', gap: 22, flexWrap: 'wrap' }}>
                <div>
                  <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', display: 'block' }}>رصيد الخام المتبقي عند المصنع</span>
                  <strong style={{ fontSize: '1.05rem', color: '#D97706' }}>{fmt(selectedSupplier.remaining_weight, 2)} كجم</strong>
                </div>
                <div>
                  <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', display: 'block' }}>الرصيد المالي الحالي</span>
                  <strong style={{ fontSize: '1.05rem', color: Number(selectedSupplier.net_money_balance) > 0 ? '#DC2626' : '#16A34A' }}>
                    {fmt(Math.abs(Number(selectedSupplier.net_money_balance || 0)))} ج.م{' '}
                    {Number(selectedSupplier.net_money_balance) > 0.01 ? '(علينا للمصنع)' : Number(selectedSupplier.net_money_balance) < -0.01 ? '(لينا عند المصنع)' : '(خالص)'}
                  </strong>
                </div>
              </div>
            </div>
          )}

          <div className="card no-print" style={{ padding: 14, marginBottom: 14, display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
            <select className="form-input" style={{ width: 'auto', minWidth: 200 }} value={txSupplierId} onChange={(e) => { setTxSupplierId(e.target.value); setTxPage(1); }}>
              <option value="all">-- كل مصانع التشغيل --</option>
              {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            <select className="form-input" style={{ width: 'auto' }} value={txType} onChange={(e) => { setTxType(e.target.value); setTxPage(1); }}>
              <option value="all">كل الحركات</option>
              {Object.entries(MOVEMENT_TYPES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            </select>
            <input type="date" className="form-input" style={{ width: 'auto' }} value={dateFrom} onChange={(e) => { setDateFrom(e.target.value); setTxPage(1); }} />
            <span>إلى</span>
            <input type="date" className="form-input" style={{ width: 'auto' }} value={dateTo} onChange={(e) => { setDateTo(e.target.value); setTxPage(1); }} />
            <input className="form-input" style={{ flex: '1 1 180px' }} placeholder="بحث بالصنف، التوجيه، المرجع..." value={txSearch} onChange={(e) => { setTxSearch(e.target.value); setTxPage(1); }} />
          </div>

          <div className="card">
            <div style={{ overflowX: 'auto' }}>
              {loading ? (
                <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-muted)' }}>جاري تحميل كشف الحركة...</div>
              ) : transactions.length === 0 ? (
                <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-muted)' }}>لا توجد حركات مطابقة للفلاتر المحددة</div>
              ) : (
                <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'right', fontSize: '0.8rem' }}>
                  <thead>
                    <tr style={{ background: 'var(--bg)', borderBottom: '2px solid var(--border)' }}>
                      <th style={{ padding: '10px 8px' }}>التاريخ</th>
                      <th style={{ padding: '10px 8px' }}>المصنع</th>
                      <th style={{ padding: '10px 8px' }}>النوع</th>
                      <th style={{ padding: '10px 8px' }}>الصنف</th>
                      <th style={{ padding: '10px 8px' }}>خام مرسل</th>
                      <th style={{ padding: '10px 8px' }}>وزن السلسبيل</th>
                      <th style={{ padding: '10px 8px' }}>قطاعات مستلمة</th>
                      <th style={{ padding: '10px 8px' }}>رصيد الخام</th>
                      <th style={{ padding: '10px 8px' }}>سعر التشغيل</th>
                      <th style={{ padding: '10px 8px' }}>قيمة التشغيل</th>
                      <th style={{ padding: '10px 8px' }}>مبيعات</th>
                      <th style={{ padding: '10px 8px' }}>المدفوع</th>
                      <th style={{ padding: '10px 8px' }}>الرصيد المالي</th>
                      <th style={{ padding: '10px 8px' }}>التوجيه والملاحظات</th>
                      <th className="no-print" style={{ padding: '10px 8px' }}>إجراءات</th>
                    </tr>
                  </thead>
                  <tbody>
                    {transactions.map((t) => {
                      const mt = MOVEMENT_TYPES[t.movement_type] || MOVEMENT_TYPES.transfer;
                      return (
                        <tr key={t.id} style={{ borderBottom: '1px solid var(--border)' }}>
                          <td style={{ padding: '9px 8px', whiteSpace: 'nowrap' }}>{fmtDate(t.date)}</td>
                          <td style={{ padding: '9px 8px', fontWeight: 700 }}>{t.supplier_name}</td>
                          <td style={{ padding: '9px 8px' }}>
                            <span style={{ background: mt.bg, color: mt.color, padding: '2px 7px', borderRadius: 99, fontSize: '0.7rem', fontWeight: 700, whiteSpace: 'nowrap' }}>
                              {mt.label}
                            </span>
                          </td>
                          <td style={{ padding: '9px 8px', fontWeight: 600 }}>{t.item_name || '-'}</td>
                          <td style={{ padding: '9px 8px', color: '#0284C7', fontWeight: 700 }}>{Number(t.raw_sent_weight) !== 0 ? fmt(t.raw_sent_weight, 1) : '-'}</td>
                          <td style={{ padding: '9px 8px', color: 'var(--text-muted)' }}>{Number(t.salsabeel_weight) !== 0 ? fmt(t.salsabeel_weight, 1) : '-'}</td>
                          <td style={{ padding: '9px 8px', color: '#16A34A', fontWeight: 700 }}>{Number(t.profiles_received_weight) !== 0 ? fmt(t.profiles_received_weight, 1) : '-'}</td>
                          <td style={{ padding: '9px 8px', fontWeight: 800, color: '#D97706' }}>{fmt(t.running_weight_balance, 1)}</td>
                          <td style={{ padding: '9px 8px' }}>{Number(t.operation_price) > 0 ? fmt(t.operation_price) : '-'}</td>
                          <td style={{ padding: '9px 8px', fontWeight: 700 }}>{Number(t.operation_total) !== 0 ? fmt(t.operation_total) : '-'}</td>
                          <td style={{ padding: '9px 8px', color: '#D97706', fontWeight: 700 }}>
                            {Number(t.sale_total) !== 0 ? (
                              <>
                                <div>{fmt(t.sale_total)}</div>
                                {Number(t.sale_weight) > 0 && <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)' }}>{fmt(t.sale_weight, 1)} × {fmt(t.sale_price)}</div>}
                              </>
                            ) : '-'}
                          </td>
                          <td style={{ padding: '9px 8px', color: '#7C3AED', fontWeight: 700 }}>
                            {Number(t.paid_amount) !== 0 ? fmt(t.paid_amount) : '-'}
                            {t.payment_channel && Number(t.paid_amount) !== 0 && <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)' }}>{t.payment_channel}</div>}
                          </td>
                          <td style={{ padding: '9px 8px', fontWeight: 800, color: Number(t.running_money_balance) > 0 ? '#DC2626' : '#16A34A' }}>
                            {fmt(t.running_money_balance)}
                          </td>
                          <td style={{ padding: '9px 8px', fontSize: '0.74rem', maxWidth: 190 }}>
                            {t.directed_to && <div style={{ fontWeight: 700, color: 'var(--primary)' }}>توجيه: {t.directed_to}</div>}
                            {t.reference_number && <div style={{ color: 'var(--text-muted)' }}>مرجع: {t.reference_number}</div>}
                            <div>{t.notes || (!t.directed_to && !t.reference_number ? '-' : '')}</div>
                          </td>
                          <td className="no-print" style={{ padding: '9px 8px' }}>
                            <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                              {Number(t.paid_amount || 0) > 0 && (
                                t.synced_to_expense ? (
                                  <span style={{ fontSize: '0.68rem', background: '#DCFCE7', color: '#16A34A', padding: '2px 6px', borderRadius: 99, fontWeight: 700 }}>بالمصروفات</span>
                                ) : (
                                  <button type="button" className="btn btn-outline btn-sm" style={{ padding: '2px 6px', fontSize: '0.68rem', color: '#0284C7', borderColor: '#BAE6FD' }} onClick={() => handleSyncExtrusionTx(t)}>
                                    نقل للمصروفات
                                  </button>
                                )
                              )}
                              <button
                                className="btn btn-outline btn-sm"
                                style={{ padding: '3px 6px' }}
                                title="تعديل الحركة"
                                onClick={() => openEditTx(t)}
                              >
                                <Edit2 size={13} />
                              </button>
                              <button
                                className="btn btn-outline btn-sm"
                                style={{ padding: '3px 6px', color: '#B45309', borderColor: '#FDE68A' }}
                                title="نقل الحركة لقسم آخر"
                                onClick={() => setReclassifyModal({ mode: 'tx', id: t.id, label: `حركة "${t.supplier_name}" بتاريخ ${fmtDate(t.date)}`, targetRole: 'customer_sections' })}
                              >
                                <ArrowLeftRight size={13} />
                              </button>
                              <button
                                className="btn btn-outline btn-sm"
                                style={{ padding: '3px 6px', color: '#DC2626' }}
                                onClick={() => setDeleteTarget({ type: 'tx', id: t.id, label: `حركة ${t.supplier_name} بتاريخ ${fmtDate(t.date)}` })}
                              >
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

            {pagination.totalPages > 1 && (
              <div className="no-print" style={{ padding: 12, borderTop: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.82rem' }}>
                <span>صفحة {pagination.page} من {pagination.totalPages} (إجمالي {pagination.total} حركة)</span>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button className="btn btn-outline btn-sm" disabled={txPage <= 1} onClick={() => setTxPage((p) => Math.max(1, p - 1))}>السابق</button>
                  <button className="btn btn-outline btn-sm" disabled={txPage >= pagination.totalPages} onClick={() => setTxPage((p) => p + 1)}>التالي</button>
                </div>
              </div>
            )}
          </div>

          {txSummary.total_count > 0 && (
            <div className="card" style={{ marginTop: 14, padding: '12px 18px', display: 'flex', flexWrap: 'wrap', gap: 20, fontSize: '0.84rem' }}>
              <span><strong>خام مرسل (بالفلتر):</strong> {fmt(txSummary.total_raw_sent, 1)} كجم</span>
              <span><strong>قطاعات مستلمة:</strong> {fmt(txSummary.total_profiles_received, 1)} كجم</span>
              <span><strong>تكلفة التشغيل:</strong> {fmt(txSummary.total_operation_cost)} ج.م</span>
              <span><strong>مبيعات:</strong> {fmt(txSummary.total_sales)} ج.م</span>
              <span><strong>المدفوع:</strong> {fmt(txSummary.total_paid)} ج.م</span>
            </div>
          )}
        </>
      )}

      {/* ADD/EDIT SUPPLIER MODAL */}
      <Modal isOpen={isSupModalOpen} onClose={() => { setIsSupModalOpen(false); setEditingSupId(null); }} title={editingSupId ? 'تعديل مصنع / مورد تشغيل قطاعات' : 'إضافة مصنع / مورد تشغيل قطاعات'} maxWidth="540px">
        <form onSubmit={handleSaveSupplier} style={{ display: 'grid', gap: 12 }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: 10 }}>
            <div>
              <label className="form-label">كود المصنع</label>
              <input className="form-input" placeholder="مثال: 101" value={supForm.supplier_code} onChange={(e) => setSupForm({ ...supForm, supplier_code: e.target.value })} />
            </div>
            <div>
              <label className="form-label">اسم مصنع التشغيل *</label>
              <input className="form-input" required placeholder="مثال: شركة تندا / الهلال" value={supForm.name} onChange={(e) => setSupForm({ ...supForm, name: e.target.value })} />
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div>
              <label className="form-label">رقم الهاتف</label>
              <input className="form-input" value={supForm.phone} onChange={(e) => setSupForm({ ...supForm, phone: e.target.value })} />
            </div>
            <div>
              <label className="form-label">العنوان</label>
              <input className="form-input" value={supForm.address} onChange={(e) => setSupForm({ ...supForm, address: e.target.value })} />
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div>
              <label className="form-label">رصيد أول المدة خام (كجم)</label>
              <input type="number" step="0.01" className="form-input" placeholder="0" value={supForm.opening_weight_balance} onChange={(e) => setSupForm({ ...supForm, opening_weight_balance: e.target.value })} />
            </div>
            <div>
              <label className="form-label">رصيد أول المدة مالي (ج.م)</label>
              <input type="number" step="0.01" className="form-input" placeholder="+ علينا / - لينا" value={supForm.opening_money_balance} onChange={(e) => setSupForm({ ...supForm, opening_money_balance: e.target.value })} />
            </div>
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: '0.86rem' }}>
            <input type="checkbox" checked={supForm.has_sales_mode} onChange={(e) => setSupForm({ ...supForm, has_sales_mode: e.target.checked })} />
            تفعيل وضع المبيعات بجانب التشغيل (مثل مصر الإمارات)
          </label>
          <div>
            <label className="form-label">ملاحظات</label>
            <input className="form-input" value={supForm.notes} onChange={(e) => setSupForm({ ...supForm, notes: e.target.value })} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 6 }}>
            <button type="button" className="btn btn-outline" onClick={() => setIsSupModalOpen(false)}>إلغاء</button>
            <button type="submit" className="btn btn-primary" disabled={submitting}>{submitting ? 'جاري الحفظ...' : 'حفظ المصنع'}</button>
          </div>
        </form>
      </Modal>

      {/* ADD TRANSACTION MODAL */}
      <Modal isOpen={isTxModalOpen} onClose={() => { setIsTxModalOpen(false); setEditingTxId(null); }} title={editingTxId ? 'تعديل حركة مصنع تشغيل قطاعات' : 'تسجيل حركة مصنع تشغيل قطاعات'} maxWidth="680px">
        <form onSubmit={handleSaveTx} style={{ display: 'grid', gap: 12 }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1.3fr 1fr 1fr', gap: 10 }}>
            <div>
              <label className="form-label">مصنع التشغيل *</label>
              <select className="form-input" required value={txForm.supplier_id} onChange={(e) => setTxForm({ ...txForm, supplier_id: e.target.value })}>
                <option value="">-- اختر المصنع --</option>
                {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>
            <div>
              <label className="form-label">التاريخ *</label>
              <input type="date" className="form-input" required value={txForm.date} onChange={(e) => setTxForm({ ...txForm, date: e.target.value })} />
            </div>
            <div>
              <label className="form-label">نوع الحركة *</label>
              <select className="form-input" value={txForm.movement_type} onChange={(e) => setTxForm({ ...txForm, movement_type: e.target.value })}>
                {Object.entries(MOVEMENT_TYPES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
              </select>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div>
              <label className="form-label">الصنف / الخامة / القطاع</label>
              <input className="form-input" placeholder="مثال: بيليت / سبيكة / قطاع ألومنيوم" value={txForm.item_name} onChange={(e) => setTxForm({ ...txForm, item_name: e.target.value })} />
            </div>
            <div>
              <label className="form-label">التوجيه / الجهة المستلمة</label>
              <input className="form-input" placeholder="مثال: ورشة الدهان / المخزن / عميل..." value={txForm.directed_to} onChange={(e) => setTxForm({ ...txForm, directed_to: e.target.value })} />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
            <div>
              <label className="form-label">وزن الخام المرسل (كجم)</label>
              <input type="number" step="0.01" className="form-input" placeholder="0" value={txForm.raw_sent_weight} onChange={(e) => setTxForm({ ...txForm, raw_sent_weight: e.target.value })} />
            </div>
            <div>
              <label className="form-label">وزن السلسبيل (كجم)</label>
              <input type="number" step="0.01" className="form-input" placeholder="0" value={txForm.salsabeel_weight} onChange={(e) => setTxForm({ ...txForm, salsabeel_weight: e.target.value })} />
            </div>
            <div>
              <label className="form-label">وزن القطاعات المستلمة (كجم)</label>
              <input type="number" step="0.01" className="form-input" placeholder="0" value={txForm.profiles_received_weight} onChange={(e) => setTxForm({ ...txForm, profiles_received_weight: e.target.value })} />
            </div>
          </div>

          {/* Operation cost */}
          <div style={{ padding: 10, borderRadius: 8, background: 'var(--bg)', display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
            <div>
              <label className="form-label">سعر التشغيل (ج.م / كجم)</label>
              <input type="number" step="0.01" className="form-input" placeholder="0" value={txForm.operation_price} onChange={(e) => setTxForm({ ...txForm, operation_price: e.target.value })} />
            </div>
            <div>
              <label className="form-label">أساس حساب التشغيل</label>
              <select className="form-input" value={txForm.operation_weight_basis} onChange={(e) => setTxForm({ ...txForm, operation_weight_basis: e.target.value })}>
                <option value="profiles_received">على القطاعات المستلمة</option>
                <option value="raw_sent">على الخام المرسل</option>
                <option value="custom">إجمالي يدوي</option>
              </select>
            </div>
            <div>
              <label className="form-label">إجمالي التشغيل ({fmt(computedOperationTotal)} ج.م)</label>
              <input type="number" step="0.01" className="form-input" placeholder={String(computedOperationTotal)} value={txForm.operation_total} onChange={(e) => setTxForm({ ...txForm, operation_total: e.target.value })} />
            </div>
          </div>

          {/* Sales (for مصر الامارات etc.) */}
          {(txForm.movement_type === 'sale' || selectedSupplier?.has_sales_mode) && (
            <div style={{ padding: 10, borderRadius: 8, background: '#FFFBEB', border: '1px solid #FDE68A', display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
              <div>
                <label className="form-label">وزن المبيعات (كجم)</label>
                <input type="number" step="0.01" className="form-input" value={txForm.sale_weight} onChange={(e) => setTxForm({ ...txForm, sale_weight: e.target.value })} />
              </div>
              <div>
                <label className="form-label">سعر المبيعات</label>
                <input type="number" step="0.01" className="form-input" value={txForm.sale_price} onChange={(e) => setTxForm({ ...txForm, sale_price: e.target.value })} />
              </div>
              <div>
                <label className="form-label">إجمالي البيع ({fmt(computedSaleTotal)})</label>
                <input type="number" step="0.01" className="form-input" placeholder={String(computedSaleTotal)} value={txForm.sale_total} onChange={(e) => setTxForm({ ...txForm, sale_total: e.target.value })} />
              </div>
            </div>
          )}

          {/* Payment */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
            <div>
              <label className="form-label">المدفوع / الدفعة (ج.م)</label>
              <input type="number" step="0.01" className="form-input" placeholder="0" value={txForm.paid_amount} onChange={(e) => setTxForm({ ...txForm, paid_amount: e.target.value })} />
            </div>
            <div>
              <label className="form-label">قناة السداد</label>
              <input className="form-input" value={txForm.payment_channel} onChange={(e) => setTxForm({ ...txForm, payment_channel: e.target.value })} />
            </div>
            <div>
              <label className="form-label">رقم المرجع / الشيك / الإيصال</label>
              <input className="form-input" value={txForm.reference_number} onChange={(e) => setTxForm({ ...txForm, reference_number: e.target.value })} />
            </div>
          </div>

          <div>
            <label className="form-label">ملاحظات</label>
            <input className="form-input" value={txForm.notes} onChange={(e) => setTxForm({ ...txForm, notes: e.target.value })} />
          </div>

          {Number(txForm.paid_amount || 0) > 0 && (
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: '0.82rem', color: '#065F46', fontWeight: 700 }}>
              <input type="checkbox" checked={!!txForm.sync_to_expense} onChange={(e) => setTxForm({ ...txForm, sync_to_expense: e.target.checked })} />
              نقل الدفعة تلقائياً إلى المصروفات والخصم من الخزينة
            </label>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 6 }}>
            <button type="button" className="btn btn-outline" onClick={() => setIsTxModalOpen(false)}>إلغاء</button>
            <button type="submit" className="btn btn-primary" disabled={submitting}>{submitting ? 'جاري التسجيل...' : 'حفظ الحركة'}</button>
          </div>
        </form>
      </Modal>

      {/* IMPORT MODAL */}
      <Modal isOpen={isImportModalOpen} onClose={() => setIsImportModalOpen(false)} title="استيراد شيت موردين تشغيل القطاعات (.xlsx)" maxWidth="580px">
        <div style={{ display: 'grid', gap: 14 }}>
          <p style={{ margin: 0, fontSize: '0.86rem', color: 'var(--text-muted)' }}>
            اختر ملف إكسيل <strong>موردين تشغيل القطاعات</strong> ليتم قراءة صفحات المصانع (تندا، محمد طلعت، الهلال، مصر الإمارات، وأرصدة مصانع التشغيل) تلقائياً ومطابقة أرصدة الخام والمال.
          </p>
          <input type="file" accept=".xlsx,.xls" className="form-input" onChange={handleExcelFileChange} />
          {importPreview && (
            <div style={{ padding: 12, borderRadius: 8, background: '#F0FDF4', border: '1px solid #BBF7D0', fontSize: '0.85rem' }}>
              <div><strong>الملف:</strong> {importPreview.fileName}</div>
              <div><strong>مصانع التشغيل:</strong> {importPreview.extrusion_suppliers.length} مصنع</div>
              <div><strong>إجمالي الحركات:</strong> {importPreview.extrusion_transactions.length} حركة</div>
            </div>
          )}
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: '0.84rem' }}>
            <input type="checkbox" checked={replaceExisting} onChange={(e) => setReplaceExisting(e.target.checked)} />
            استبدال بيانات موردين تشغيل القطاعات الحالية (مسح القديم قبل الاستيراد)
          </label>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn btn-outline" onClick={() => setIsImportModalOpen(false)}>إلغاء</button>
            <button type="button" className="btn btn-primary" disabled={!importPreview || submitting} onClick={handleConfirmImport}>
              {submitting ? 'جاري الاستيراد...' : 'تأكيد الاستيراد'}
            </button>
          </div>
        </div>
      </Modal>

      <ConfirmModal
        isOpen={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
        title="تأكيد الحذف"
        message={`هل أنت متأكد من حذف "${deleteTarget?.label}"؟ لا يمكن التراجع عن هذا الإجراء.`}
      />

      {/* Reclassify Modal */}
      <Modal
        isOpen={!!reclassifyModal}
        onClose={() => setReclassifyModal(null)}
        title="نقل إلى قسم آخر"
        maxWidth="480px"
      >
        {reclassifyModal && (
          <form onSubmit={handleConfirmReclassify} style={{ display: 'grid', gap: 12 }}>
            <div style={{ background: '#FFF7ED', border: '1px solid #FDBA74', borderRadius: 10, padding: 10, fontSize: '0.84rem', color: '#9A3412' }}>
              <strong>النطاق:</strong> {reclassifyModal.label}
            </div>
            <div>
              <label className="form-label">القسم الهدف</label>
              <select
                className="form-input"
                value={reclassifyModal.targetRole}
                onChange={(e) => setReclassifyModal((p) => ({ ...p, targetRole: e.target.value }))}
              >
                <option value="customer_sections">عملاء قطاعات الإدارة</option>
                <option value="customer_management">حسابات عملاء الإدارة</option>
                <option value="supplier">موردين الخامات</option>
              </select>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="btn btn-outline" onClick={() => setReclassifyModal(null)}>إلغاء</button>
              <button type="submit" className="btn btn-primary" disabled={reclassifying}>
                {reclassifying ? 'جاري النقل...' : 'تأكيد النقل'}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
};

export default FactoryExtrusionPage;
