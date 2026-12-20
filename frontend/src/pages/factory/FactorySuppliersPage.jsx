import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Truck, Plus, Upload, FileSpreadsheet, Search, Edit, Trash2, BookOpen,
  CheckCircle2, Download, Printer, ArrowUpRight, ArrowDownLeft, PackageCheck
} from 'lucide-react';
import toast from 'react-hot-toast';
import { format } from 'date-fns';
import * as XLSX from 'xlsx';
import { factorySupplierService } from '../../services/factorySupplier.service';
import { parseRawSuppliersWorkbook, downloadRawSupplierTemplate } from '../../utils/factorySupplierExcelParser';
import Modal from '../../components/common/Modal';
import ConfirmModal from '../../components/common/ConfirmModal';

const fmt = (n, d = 2) => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const fmtDate = (d) => {
  if (!d) return '-';
  try { return format(new Date(d), 'yyyy/MM/dd'); } catch { return String(d).slice(0, 10); }
};

const VOUCHER_TYPES = {
  purchase: { label: 'توريد خامات', bg: '#E0F2FE', color: '#0284C7' },
  payment: { label: 'دفعة سداد', bg: '#DCFCE7', color: '#16A34A' },
  settlement: { label: 'تسوية حساب', bg: '#EDE9FE', color: '#7C3AED' },
  return: { label: 'مرتجع للمورد', bg: '#FEE2E2', color: '#DC2626' },
};

const METHODS = {
  cash: 'نقدي / الخزينة',
  check: 'شيك بنكي',
  bank: 'تحويل بنكي',
  instapay: 'انستاباي',
  wallet: 'محفظة',
  settlement: 'تسوية',
};

const EMPTY_SUP_FORM = {
  supplier_code: '',
  name: '',
  check_beneficiary: '',
  phone: '',
  address: '',
  opening_balance: '',
  opening_balance_type: 'payable',
  notes: '',
};

const createEmptyTxForm = (supId = '') => ({
  supplier_id: supId,
  date: format(new Date(), 'yyyy-MM-dd'),
  voucher_type: 'purchase',
  item_name: '',
  port_weight: '',
  car_shortage: '',
  actual_weight: '',
  salsabeel_weight: '',
  return_weight: '',
  discount_weight: '',
  unit_price: '',
  adjustment_amount: '',
  paid_amount: '',
  payment_method: 'cash',
  bank_name: '',
  check_number: '',
  check_due_date: '',
  scale_ticket_number: '',
  notes: '',
  notes_2: '',
  also_record_scale: true,
  sync_to_expense: false,
});

const FactorySuppliersPage = () => {
  const [activeTab, setActiveTab] = useState('balances'); // 'balances' | 'ledger' | 'sorting'
  const [allSuppliers, setAllSuppliers] = useState([]);
  const [allSupSummary, setAllSupSummary] = useState({});
  const [suppliers, setSuppliers] = useState([]);
  const [transactions, setTransactions] = useState([]);
  const [txSummary, setTxSummary] = useState({});
  const [selectedSupplierInfo, setSelectedSupplierInfo] = useState(null);
  const [pagination, setPagination] = useState({ page: 1, limit: 100, total: 0, totalPages: 1 });
  const [sortingList, setSortingList] = useState([]);
  const [loading, setLoading] = useState(true);
  const [ledgerLoading, setLedgerLoading] = useState(false);

  // Filters
  const [search, setSearch] = useState('');
  const [balanceFilter, setBalanceFilter] = useState('all');
  const [txSupplierId, setTxSupplierId] = useState('all');
  const [txVoucherType, setTxVoucherType] = useState('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [txSearch, setTxSearch] = useState('');
  const [txPage, setTxPage] = useState(1);

  // Modals
  const [isSupModalOpen, setIsSupModalOpen] = useState(false);
  const [editingSup, setEditingSup] = useState(null);
  const [supForm, setSupForm] = useState(EMPTY_SUP_FORM);

  const [isTxModalOpen, setIsTxModalOpen] = useState(false);
  const [editingTx, setEditingTx] = useState(null);
  const [txForm, setTxForm] = useState(createEmptyTxForm());

  const [isSortModalOpen, setIsSortModalOpen] = useState(false);
  const [sortForm, setSortForm] = useState({
    date: format(new Date(), 'yyyy-MM-dd'),
    scale_ticket_number: '',
    supplier_name: '',
    item_name: '',
    total_weight: '',
    return_weight: '',
    status: 'pending_sorting',
    notes: '',
  });

  // Import Modal
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [importPreview, setImportPreview] = useState(null);
  const [replaceExisting, setReplaceExisting] = useState(false);
  const [importing, setImporting] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);

  const loadSuppliers = useCallback(async () => {
    setLoading(true);
    try {
      const hasSupFilter = Boolean(search.trim()) || balanceFilter !== 'all';
      const [fullRes, filteredRes, sortRes] = await Promise.all([
        factorySupplierService.getSuppliers({ balance_type: 'all' }),
        hasSupFilter ? factorySupplierService.getSuppliers({ search, balance_type: balanceFilter }) : Promise.resolve(null),
        factorySupplierService.getPendingSorting(),
      ]);
      const fullList = fullRes.data?.suppliers || [];
      setAllSuppliers(fullList);
      setAllSupSummary(fullRes.data?.summary || {});
      setSuppliers(filteredRes ? (filteredRes.data?.suppliers || []) : fullList);
      setSortingList(sortRes.data?.records || []);
    } catch {
      toast.error('تعذر تحميل بيانات الموردين');
    } finally {
      setLoading(false);
    }
  }, [search, balanceFilter]);

  const loadLedger = useCallback(async () => {
    setLedgerLoading(true);
    try {
      const res = await factorySupplierService.getTransactions({
        supplier_id: txSupplierId,
        voucher_type: txVoucherType,
        dateFrom,
        dateTo,
        search: txSearch,
        page: txPage,
        limit: 100,
      });
      setTransactions(res.data?.transactions || []);
      setTxSummary(res.data?.summary || {});
      setSelectedSupplierInfo(res.data?.supplier || null);
      setPagination(res.data?.pagination || { page: 1, limit: 100, total: 0, totalPages: 1 });
    } catch {
      toast.error('تعذر تحميل كشف حساب الموردين');
    } finally {
      setLedgerLoading(false);
    }
  }, [txSupplierId, txVoucherType, dateFrom, dateTo, txSearch, txPage]);

  useEffect(() => { loadSuppliers(); }, [loadSuppliers]);
  useEffect(() => { if (activeTab === 'ledger') loadLedger(); }, [activeTab, loadLedger]);

  const liveTx = useMemo(() => {
    const netW = Number(txForm.actual_weight || 0) - Number(txForm.return_weight || 0) - Number(txForm.discount_weight || 0);
    const total = netW * Number(txForm.unit_price || 0);
    return { netW, total };
  }, [txForm]);

  const openSupStatement = (supId) => {
    setTxSupplierId(String(supId));
    setTxPage(1);
    setActiveTab('ledger');
  };

  const handleSaveSup = async (e) => {
    e.preventDefault();
    if (!supForm.name.trim()) return toast.error('اسم المورد مطلوب');
    setSubmitting(true);
    try {
      if (editingSup) {
        await factorySupplierService.updateSupplier(editingSup.id, supForm);
        toast.success('تم تحديث بيانات المورد');
      } else {
        await factorySupplierService.createSupplier(supForm);
        toast.success('تم إضافة المورد بنجاح');
      }
      setIsSupModalOpen(false);
      loadSuppliers();
    } catch (err) {
      toast.error(err.response?.data?.message || 'تعذر الحفظ');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveTx = async (e) => {
    e.preventDefault();
    if (!txForm.supplier_id) return toast.error('يرجى اختيار المورد');
    setSubmitting(true);
    try {
      if (editingTx) {
        await factorySupplierService.updateTransaction(editingTx.id, txForm);
        toast.success('تم تعديل الحركة');
      } else {
        await factorySupplierService.createTransaction(txForm);
        toast.success('تم تسجيل الحركة بنجاح');
      }
      setIsTxModalOpen(false);
      loadSuppliers();
      if (activeTab === 'ledger') loadLedger();
    } catch (err) {
      toast.error(err.response?.data?.message || 'تعذر حفظ الحركة');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveSorting = async (e) => {
    e.preventDefault();
    if (!sortForm.supplier_name.trim() || !sortForm.item_name.trim()) return toast.error('المورد والصنف مطلوبان');
    setSubmitting(true);
    try {
      await factorySupplierService.createPendingSorting(sortForm);
      toast.success('تم إضافة الشحنة لجدول الفرز');
      setIsSortModalOpen(false);
      loadSuppliers();
    } catch {
      toast.error('تعذر الحفظ');
    } finally {
      setSubmitting(false);
    }
  };

  const toggleSortingStatus = async (row) => {
    try {
      const nextStatus = row.status === 'sorted' ? 'pending_sorting' : 'sorted';
      await factorySupplierService.updatePendingSorting(row.id, {
        status: nextStatus,
        sorting_notes: nextStatus === 'sorted' ? 'تم الفرز' : 'تحت الفرز',
      });
      toast.success('تم تحديث حالة الفرز');
      loadSuppliers();
    } catch {
      toast.error('تعذر التحديث');
    }
  };

  const handleSyncSupplierTx = async (tx) => {
    try {
      await factorySupplierService.syncTransactionToExpense(tx.id);
      toast.success('تم نقل الدفعة إلى المصروفات والخزينة');
      loadLedger();
    } catch (err) {
      toast.error(err.response?.data?.message || 'تعذر النقل للمصروفات');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      if (deleteTarget.type === 'supplier') await factorySupplierService.deleteSupplier(deleteTarget.id);
      else if (deleteTarget.type === 'tx') await factorySupplierService.deleteTransaction(deleteTarget.id);
      else if (deleteTarget.type === 'sort') await factorySupplierService.deletePendingSorting(deleteTarget.id);
      toast.success('تم الحذف بنجاح');
      setDeleteTarget(null);
      loadSuppliers();
      if (activeTab === 'ledger') loadLedger();
    } catch (err) {
      toast.error(err.response?.data?.message || 'تعذر الحذف');
    }
  };

  const handleFileSelect = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const parsed = parseRawSuppliersWorkbook(buf);
      setImportPreview({ ...parsed, fileName: file.name });
    } catch {
      toast.error('تعذر قراءة ملف الإكسيل');
    }
  };

  const handleConfirmImport = async () => {
    if (!importPreview) return;
    setImporting(true);
    try {
      const res = await factorySupplierService.importFromExcel({
        import_type: 'suppliers_ledger',
        replace_existing: replaceExisting,
        suppliers: importPreview.suppliers,
        transactions: importPreview.transactions,
        pending_sorting: importPreview.pending_sorting,
        freights: importPreview.freights,
      });
      const c = res.data || {};
      toast.success(`تم الاستيراد: ${c.suppliers || 0} مورد، ${c.transactions || 0} حركة، ${c.pending_sorting || 0} تحت الفرز، ${c.freights || 0} نولون`);
      setIsImportModalOpen(false);
      setImportPreview(null);
      loadSuppliers();
      if (activeTab === 'ledger') loadLedger();
    } catch (err) {
      toast.error(err.response?.data?.message || 'حدث خطأ أثناء الاستيراد');
    } finally {
      setImporting(false);
    }
  };

  const handleExportSuppliers = () => {
    const rows = suppliers.map((s) => ({
      'رقم المورد': s.supplier_code || '-',
      'المورد': s.name,
      'الشيكات باسم': s.check_beneficiary || '',
      'المشتريات (دائن)': s.total_purchases,
      'التسويات': s.total_adjustments,
      'الدفعات (مدين)': s.total_paid,
      'إجمالي الدفعات': s.total_credits,
      'الرصيد': s.net_balance,
      'علينا (دائن)': s.payable_amount,
      'لنا (مدين)': s.receivable_amount,
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'ارصدة_الموردين');
    XLSX.writeFile(wb, 'ارصدة_موردين_المصنع.xlsx');
  };

  return (
    <div className="page-container" style={{ direction: 'rtl' }}>
      <div className="page-header" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 18 }}>
        <div>
          <h1 className="page-title" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Truck size={26} color="var(--primary)" />
            موردين الخامات والأرصدة
          </h1>
          <p className="page-subtitle">حسابات موردي الخردة والخامات، الشيكات، التسويات، والشحنات تحت الفرز</p>
        </div>
        <div className="no-print" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <button className="btn btn-outline btn-sm" onClick={() => setIsImportModalOpen(true)}>
            <Upload size={16} /> استيراد من إكسيل (.xlsx)
          </button>
          <button className="btn btn-outline btn-sm" onClick={handleExportSuppliers}>
            <FileSpreadsheet size={16} /> تصدير Excel
          </button>
          <button className="btn btn-outline btn-sm" onClick={() => window.print()}>
            <Printer size={16} /> طباعة
          </button>
          {activeTab === 'balances' && (
            <button className="btn btn-primary" onClick={() => { setEditingSup(null); setSupForm(EMPTY_SUP_FORM); setIsSupModalOpen(true); }}>
              <Plus size={18} /> إضافة مورد جديد
            </button>
          )}
          {activeTab === 'ledger' && (
            <button className="btn btn-primary" onClick={() => { setEditingTx(null); setTxForm(createEmptyTxForm(txSupplierId !== 'all' ? txSupplierId : '')); setIsTxModalOpen(true); }}>
              <Plus size={18} /> تسجيل حركة مورد
            </button>
          )}
          {activeTab === 'sorting' && (
            <button className="btn btn-primary" onClick={() => setIsSortModalOpen(true)}>
              <Plus size={18} /> إضافة شحنة تحت الفرز
            </button>
          )}
        </div>
      </div>

      {/* KPIs */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 190px), 1fr))', gap: 12, marginBottom: 18 }}>
        <div className="card" style={{ padding: '14px 18px' }}>
          <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>عدد الموردين</div>
          <div style={{ fontSize: '1.4rem', fontWeight: 800, color: 'var(--primary)' }}>{allSupSummary.suppliers_count || 0}</div>
        </div>
        <div className="card" style={{ padding: '14px 18px' }}>
          <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>إجمالي المشتريات</div>
          <div style={{ fontSize: '1.35rem', fontWeight: 800, color: '#0284C7' }}>{fmt(allSupSummary.total_purchases)} ج.م</div>
        </div>
        <div className="card" style={{ padding: '14px 18px' }}>
          <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>إجمالي الدفعات والتسويات</div>
          <div style={{ fontSize: '1.35rem', fontWeight: 800, color: '#16A34A' }}>{fmt(allSupSummary.total_credits)} ج.م</div>
        </div>
        <div className="card" style={{ padding: '14px 18px', borderRight: '4px solid #DC2626' }}>
          <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 4 }}>
            <ArrowDownLeft size={14} color="#DC2626" /> علينا للموردين (مستحق لهم)
          </div>
          <div style={{ fontSize: '1.35rem', fontWeight: 800, color: '#DC2626' }}>{fmt(allSupSummary.total_payable)} ج.م</div>
        </div>
        <div className="card" style={{ padding: '14px 18px', borderRight: '4px solid #16A34A' }}>
          <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 4 }}>
            <ArrowUpRight size={14} color="#16A34A" /> لنا عند الموردين (دفعات مقدمة)
          </div>
          <div style={{ fontSize: '1.35rem', fontWeight: 800, color: '#16A34A' }}>{fmt(allSupSummary.total_receivable)} ج.م</div>
        </div>
      </div>

      {/* Tabs */}
      <div className="no-print" style={{ display: 'flex', gap: 8, marginBottom: 16, flexWrap: 'wrap' }}>
        <button className={`btn ${activeTab === 'balances' ? 'btn-primary' : 'btn-outline'}`} onClick={() => setActiveTab('balances')}>
          <Truck size={16} /> دليل وأرصدة الموردين ({allSuppliers.length})
        </button>
        <button className={`btn ${activeTab === 'ledger' ? 'btn-primary' : 'btn-outline'}`} onClick={() => setActiveTab('ledger')}>
          <BookOpen size={16} /> كشف وحركة الموردين (ح - الموردين)
        </button>
        <button className={`btn ${activeTab === 'sorting' ? 'btn-primary' : 'btn-outline'}`} onClick={() => setActiveTab('sorting')}>
          <PackageCheck size={16} /> تحت الفرز والمرتجعات ({sortingList.length})
        </button>
      </div>

      {/* TAB 1: BALANCES */}
      {activeTab === 'balances' && (
        <div className="card">
          <div className="no-print" style={{ padding: 14, borderBottom: '1px solid var(--border)', display: 'flex', flexWrap: 'wrap', gap: 10 }}>
            <div style={{ flex: '1 1 240px', position: 'relative' }}>
              <Search size={15} style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
              <input name="sup_directory_search" autoComplete="off" className="form-input" style={{ paddingRight: 32 }} placeholder="بحث باسم المورد، الكود، اسم الشيك..." value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
            <select className="form-input" style={{ width: 'auto' }} value={balanceFilter} onChange={(e) => setBalanceFilter(e.target.value)}>
              <option value="all">كل الأرصدة</option>
              <option value="payable">علينا لهم (دائن)</option>
              <option value="receivable">لنا عندهم (مدين)</option>
              <option value="zero">حساب خالص</option>
            </select>
            {(search || balanceFilter !== 'all') && (
              <button type="button" className="btn btn-outline btn-sm" onClick={() => { setSearch(''); setBalanceFilter('all'); }}>
                عرض الكل ({allSuppliers.length})
              </button>
            )}
          </div>
          <div style={{ overflowX: 'auto' }}>
            {loading ? (
              <div className="loading-overlay" style={{ minHeight: 200 }}><div className="spinner" /></div>
            ) : (
              <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'right', fontSize: '0.85rem' }}>
                <thead>
                  <tr style={{ background: 'var(--bg)', borderBottom: '2px solid var(--border)' }}>
                    <th style={{ padding: '11px 12px' }}>#</th>
                    <th style={{ padding: '11px 12px' }}>المورد</th>
                    <th style={{ padding: '11px 12px' }}>الشيكات باسم</th>
                    <th style={{ padding: '11px 12px' }}>المشتريات (دائن)</th>
                    <th style={{ padding: '11px 12px' }}>التسويات</th>
                    <th style={{ padding: '11px 12px' }}>الدفعات</th>
                    <th style={{ padding: '11px 12px' }}>علينا (للمورد)</th>
                    <th style={{ padding: '11px 12px' }}>لنا (عند المورد)</th>
                    <th className="no-print" style={{ padding: '11px 12px' }}>إجراءات</th>
                  </tr>
                </thead>
                <tbody>
                  {suppliers.map((s) => (
                    <tr key={s.id} style={{ borderBottom: '1px solid var(--border)' }}>
                      <td style={{ padding: '10px 12px', fontWeight: 700 }}>{s.supplier_code || '-'}</td>
                      <td style={{ padding: '10px 12px', fontWeight: 700 }}>{s.name}</td>
                      <td style={{ padding: '10px 12px', fontSize: '0.78rem', color: 'var(--text-secondary)' }}>{s.check_beneficiary || '-'}</td>
                      <td style={{ padding: '10px 12px', color: '#0284C7', fontWeight: 600 }}>{fmt(s.total_purchases)}</td>
                      <td style={{ padding: '10px 12px' }}>{s.total_adjustments !== 0 ? fmt(s.total_adjustments) : '-'}</td>
                      <td style={{ padding: '10px 12px', color: '#16A34A', fontWeight: 600 }}>{fmt(s.total_paid)}</td>
                      <td style={{ padding: '10px 12px', color: '#DC2626', fontWeight: 800 }}>{s.payable_amount > 0 ? fmt(s.payable_amount) : '-'}</td>
                      <td style={{ padding: '10px 12px', color: '#16A34A', fontWeight: 800 }}>{s.receivable_amount > 0 ? fmt(s.receivable_amount) : '-'}</td>
                      <td className="no-print" style={{ padding: '10px 12px' }}>
                        <div style={{ display: 'flex', gap: 5 }}>
                          <button className="btn btn-outline btn-sm" style={{ padding: '4px 8px', fontSize: '0.75rem' }} onClick={() => openSupStatement(s.id)}>
                            <BookOpen size={13} /> كشف
                          </button>
                          <button className="btn btn-outline btn-sm" style={{ padding: '4px 7px' }} onClick={() => {
                            setEditingSup(s);
                            const bal = Number(s.opening_balance || 0);
                            setSupForm({
                              supplier_code: s.supplier_code || '', name: s.name, check_beneficiary: s.check_beneficiary || '',
                              phone: s.phone || '', address: s.address || '',
                              opening_balance: bal === 0 ? '' : Math.abs(bal),
                              opening_balance_type: bal < 0 ? 'receivable' : 'payable', notes: s.notes || '',
                            });
                            setIsSupModalOpen(true);
                          }}>
                            <Edit size={13} />
                          </button>
                          <button className="btn btn-outline btn-sm" style={{ padding: '4px 7px', color: 'var(--danger)' }} onClick={() => setDeleteTarget({ type: 'supplier', id: s.id, label: s.name })}>
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: SUPPLIER LEDGER */}
      {activeTab === 'ledger' && (
        <>
          {selectedSupplierInfo && (
            <div className="card" style={{ padding: '12px 18px', marginBottom: 14, borderRight: '4px solid var(--primary)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
              <div>
                <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>كشف حساب المورد</div>
                <div style={{ fontWeight: 800, fontSize: '1.1rem' }}>{selectedSupplierInfo.name}</div>
              </div>
              <div>
                <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)', display: 'block' }}>الرصيد الحالي</span>
                <strong style={{ fontSize: '1.1rem', color: Number(selectedSupplierInfo.current_balance) > 0 ? '#DC2626' : '#16A34A' }}>
                  {fmt(Math.abs(Number(selectedSupplierInfo.current_balance || 0)))} ج.م{' '}
                  {Number(selectedSupplierInfo.current_balance) > 0.005 ? '(علينا للمورد)' : Number(selectedSupplierInfo.current_balance) < -0.005 ? '(لنا عند المورد)' : '(خالص)'}
                </strong>
              </div>
            </div>
          )}

          <div className="card no-print" style={{ padding: 14, marginBottom: 14, display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
            <select className="form-input" style={{ width: 'auto', minWidth: 220 }} value={txSupplierId} onChange={(e) => { setTxSupplierId(e.target.value); setTxPage(1); }}>
              <option value="all">-- كل الموردين ({allSuppliers.length}) --</option>
              {allSuppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.supplier_code ? `#${s.supplier_code} - ` : ''}{s.name}
                </option>
              ))}
            </select>
            <select className="form-input" style={{ width: 'auto' }} value={txVoucherType} onChange={(e) => { setTxVoucherType(e.target.value); setTxPage(1); }}>
              <option value="all">كل الحركات</option>
              {Object.entries(VOUCHER_TYPES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            </select>
            <input type="date" className="form-input" style={{ width: 'auto' }} value={dateFrom} onChange={(e) => { setDateFrom(e.target.value); setTxPage(1); }} />
            <span>إلى</span>
            <input type="date" className="form-input" style={{ width: 'auto' }} value={dateTo} onChange={(e) => { setDateTo(e.target.value); setTxPage(1); }} />
            <input name="sup_ledger_tx_search" autoComplete="off" className="form-input" style={{ flex: '1 1 180px' }} placeholder="بحث بالصنف، الشيك، البنك، الملاحظات..." value={txSearch} onChange={(e) => { setTxSearch(e.target.value); setTxPage(1); }} />
            {(txSupplierId !== 'all' || txVoucherType !== 'all' || dateFrom || dateTo || txSearch) && (
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => {
                  setTxSupplierId('all');
                  setTxVoucherType('all');
                  setDateFrom('');
                  setDateTo('');
                  setTxSearch('');
                  setTxPage(1);
                }}
              >
                مسح الفلتر
              </button>
            )}
          </div>

          <div className="card">
            <div style={{ overflowX: 'auto' }}>
              {ledgerLoading ? (
                <div style={{ padding: 36, textAlign: 'center', color: 'var(--text-muted)' }}>جاري تحميل كشف الحساب...</div>
              ) : transactions.length === 0 ? (
                <div style={{ padding: 36, textAlign: 'center', color: 'var(--text-muted)' }}>
                  لا توجد حركات مطابقة للفلاتر المحددة.
                </div>
              ) : (
              <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'right', fontSize: '0.82rem' }}>
                <thead>
                  <tr style={{ background: 'var(--bg)', borderBottom: '2px solid var(--border)' }}>
                    <th style={{ padding: '10px 8px' }}>التاريخ</th>
                    <th style={{ padding: '10px 8px' }}>المورد</th>
                    <th style={{ padding: '10px 8px' }}>النوع</th>
                    <th style={{ padding: '10px 8px' }}>الصنف</th>
                    <th style={{ padding: '10px 8px' }}>وزن المينا / عجز</th>
                    <th style={{ padding: '10px 8px' }}>الفعلي / خصم / مرتجع</th>
                    <th style={{ padding: '10px 8px' }}>الوزن صافي</th>
                    <th style={{ padding: '10px 8px' }}>السعر</th>
                    <th style={{ padding: '10px 8px' }}>الإجمالي</th>
                    <th style={{ padding: '10px 8px' }}>تسويات</th>
                    <th style={{ padding: '10px 8px' }}>الدفعات</th>
                    <th style={{ padding: '10px 8px' }}>الرصيد</th>
                    <th style={{ padding: '10px 8px' }}>البيان والملاحظات</th>
                    <th className="no-print" style={{ padding: '10px 8px' }}>إجراءات</th>
                  </tr>
                </thead>
                <tbody>
                  {transactions.map((t) => {
                    const vt = VOUCHER_TYPES[t.voucher_type] || VOUCHER_TYPES.purchase;
                    return (
                      <tr key={t.id} style={{ borderBottom: '1px solid var(--border)' }}>
                        <td style={{ padding: '9px 8px', whiteSpace: 'nowrap' }}>{fmtDate(t.date)}</td>
                        <td style={{ padding: '9px 8px', fontWeight: 700 }}>{t.supplier_name}</td>
                        <td style={{ padding: '9px 8px' }}>
                          <span style={{ background: vt.bg, color: vt.color, padding: '2px 7px', borderRadius: 99, fontSize: '0.72rem', fontWeight: 700 }}>{vt.label}</span>
                        </td>
                        <td style={{ padding: '9px 8px', fontWeight: 600 }}>{t.item_name || '-'}</td>
                        <td style={{ padding: '9px 8px', fontSize: '0.76rem' }}>
                          {(t.port_weight || t.car_shortage) ? `مينا: ${fmt(t.port_weight, 1)} | عجز: ${fmt(t.car_shortage, 1)}` : '-'}
                        </td>
                        <td style={{ padding: '9px 8px', fontSize: '0.76rem' }}>
                          {(t.actual_weight || t.return_weight || t.discount_weight) ? `فعلي: ${fmt(t.actual_weight, 1)}${t.return_weight ? ` | م: ${fmt(t.return_weight, 1)}` : ''}${t.discount_weight ? ` | خ: ${fmt(t.discount_weight, 1)}` : ''}` : '-'}
                        </td>
                        <td style={{ padding: '9px 8px', fontWeight: 700 }}>{t.net_weight !== 0 ? fmt(t.net_weight, 2) : '-'}</td>
                        <td style={{ padding: '9px 8px' }}>{t.unit_price > 0 ? fmt(t.unit_price) : '-'}</td>
                        <td style={{ padding: '9px 8px', color: '#0284C7', fontWeight: 700 }}>{t.total_amount !== 0 ? fmt(t.total_amount) : '-'}</td>
                        <td style={{ padding: '9px 8px', color: '#7C3AED' }}>{t.adjustment_amount !== 0 ? fmt(t.adjustment_amount) : '-'}</td>
                        <td style={{ padding: '9px 8px', color: '#16A34A', fontWeight: 700 }}>{t.paid_amount !== 0 ? fmt(t.paid_amount) : '-'}</td>
                        <td style={{ padding: '9px 8px', fontWeight: 800, color: t.running_balance > 0 ? '#DC2626' : '#16A34A' }}>{fmt(t.running_balance)}</td>
                        <td style={{ padding: '9px 8px', fontSize: '0.76rem', maxWidth: 200 }}>
                          {t.notes || t.notes_2 || '-'}
                          {t.check_number && <div style={{ color: 'var(--text-muted)' }}>شيك #{t.check_number} {t.bank_name}</div>}
                        </td>
                        <td className="no-print" style={{ padding: '9px 8px' }}>
                          <div style={{ display: 'flex', gap: 4, alignItems: 'center', flexWrap: 'wrap' }}>
                            {Number(t.paid_amount || 0) > 0 && (
                              t.synced_to_expense ? (
                                <span style={{ fontSize: '0.68rem', background: '#DCFCE7', color: '#16A34A', padding: '2px 6px', borderRadius: 99, fontWeight: 700 }}>بالمصروفات</span>
                              ) : (
                                <button type="button" className="btn btn-outline btn-sm" style={{ padding: '2px 6px', fontSize: '0.68rem', color: '#0284C7', borderColor: '#BAE6FD' }} onClick={() => handleSyncSupplierTx(t)}>
                                  نقل للمصروفات
                                </button>
                              )
                            )}
                            <button className="btn btn-outline btn-sm" style={{ padding: '3px 6px' }} onClick={() => {
                              setEditingTx(t);
                              setTxForm({
                                supplier_id: String(t.supplier_id), date: String(t.date).slice(0, 10), voucher_type: t.voucher_type,
                                item_name: t.item_name || '', port_weight: t.port_weight || '', car_shortage: t.car_shortage || '',
                                actual_weight: t.actual_weight || '', salsabeel_weight: t.salsabeel_weight || '',
                                return_weight: t.return_weight || '', discount_weight: t.discount_weight || '', unit_price: t.unit_price || '',
                                adjustment_amount: t.adjustment_amount || '', paid_amount: t.paid_amount || '', payment_method: t.payment_method || 'cash',
                                bank_name: t.bank_name || '', check_number: t.check_number || '', check_due_date: t.check_due_date ? String(t.check_due_date).slice(0, 10) : '',
                                scale_ticket_number: t.scale_ticket_number || '', notes: t.notes || '', notes_2: t.notes_2 || '', also_record_scale: false,
                              });
                              setIsTxModalOpen(true);
                            }}><Edit size={12} /></button>
                            <button className="btn btn-outline btn-sm" style={{ padding: '3px 6px', color: 'var(--danger)' }} onClick={() => setDeleteTarget({ type: 'tx', id: t.id, label: t.supplier_name })}><Trash2 size={12} /></button>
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
              <div className="no-print" style={{ padding: 12, display: 'flex', justifyContent: 'center', gap: 8 }}>
                <button className="btn btn-outline btn-sm" disabled={txPage <= 1} onClick={() => setTxPage(txPage - 1)}>السابق</button>
                <span style={{ alignSelf: 'center', fontSize: '0.84rem' }}>صفحة {txPage} من {pagination.totalPages} ({pagination.total} حركة)</span>
                <button className="btn btn-outline btn-sm" disabled={txPage >= pagination.totalPages} onClick={() => setTxPage(txPage + 1)}>التالي</button>
              </div>
            )}
          </div>
        </>
      )}

      {/* TAB 3: PENDING SORTING */}
      {activeTab === 'sorting' && (
        <div className="card">
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'right', fontSize: '0.86rem' }}>
              <thead>
                <tr style={{ background: 'var(--bg)', borderBottom: '2px solid var(--border)' }}>
                  <th style={{ padding: '11px 12px' }}>التاريخ</th>
                  <th style={{ padding: '11px 12px' }}>تذكرة الوزن</th>
                  <th style={{ padding: '11px 12px' }}>اسم المورد</th>
                  <th style={{ padding: '11px 12px' }}>الصنف</th>
                  <th style={{ padding: '11px 12px' }}>الكمية (كجم)</th>
                  <th style={{ padding: '11px 12px' }}>المرتجعات</th>
                  <th style={{ padding: '11px 12px' }}>حالة الفرز</th>
                  <th style={{ padding: '11px 12px' }}>البيان</th>
                  <th className="no-print" style={{ padding: '11px 12px' }}>إجراءات</th>
                </tr>
              </thead>
              <tbody>
                {sortingList.map((r) => (
                  <tr key={r.id} style={{ borderBottom: '1px solid var(--border)' }}>
                    <td style={{ padding: '10px 12px' }}>{fmtDate(r.date)}</td>
                    <td style={{ padding: '10px 12px', fontWeight: 700 }}>{r.scale_ticket_number || '-'}</td>
                    <td style={{ padding: '10px 12px', fontWeight: 700 }}>{r.supplier_name}</td>
                    <td style={{ padding: '10px 12px' }}>{r.item_name}</td>
                    <td style={{ padding: '10px 12px', fontWeight: 700 }}>{fmt(r.total_weight, 2)}</td>
                    <td style={{ padding: '10px 12px', color: '#DC2626' }}>{Number(r.return_weight) > 0 ? fmt(r.return_weight, 2) : '-'}</td>
                    <td style={{ padding: '10px 12px' }}>
                      <button
                        className="btn btn-sm"
                        onClick={() => toggleSortingStatus(r)}
                        style={{
                          padding: '3px 10px', fontSize: '0.75rem', borderRadius: 99,
                          background: r.status === 'sorted' ? '#DCFCE7' : '#FEF3C7',
                          color: r.status === 'sorted' ? '#16A34A' : '#D97706',
                        }}
                      >
                        {r.status === 'sorted' ? 'تم الفرز' : 'تحت الفرز'}
                      </button>
                    </td>
                    <td style={{ padding: '10px 12px', fontSize: '0.8rem' }}>{r.notes || '-'}</td>
                    <td className="no-print" style={{ padding: '10px 12px' }}>
                      <button className="btn btn-outline btn-sm" style={{ padding: '4px 7px', color: 'var(--danger)' }} onClick={() => setDeleteTarget({ type: 'sort', id: r.id, label: r.supplier_name })}><Trash2 size={13} /></button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Supplier Modal */}
      <Modal isOpen={isSupModalOpen} onClose={() => setIsSupModalOpen(false)} title={editingSup ? `تعديل المورد: ${editingSup.name}` : 'إضافة مورد خامات جديد'} maxWidth="580px">
        <form onSubmit={handleSaveSup} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: 10 }}>
            <div className="form-group">
              <label className="form-label">رقم / كود المورد</label>
              <input className="form-input" value={supForm.supplier_code} onChange={(e) => setSupForm({ ...supForm, supplier_code: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">اسم المورد *</label>
              <input className="form-input" required value={supForm.name} onChange={(e) => setSupForm({ ...supForm, name: e.target.value })} />
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div className="form-group">
              <label className="form-label">الاسم على الشيكات</label>
              <input className="form-input" value={supForm.check_beneficiary} onChange={(e) => setSupForm({ ...supForm, check_beneficiary: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">التليفون</label>
              <input className="form-input" value={supForm.phone} onChange={(e) => setSupForm({ ...supForm, phone: e.target.value })} />
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div className="form-group">
              <label className="form-label">رصيد أول المدة (ج.م)</label>
              <input type="number" step="0.01" className="form-input" value={supForm.opening_balance} onChange={(e) => setSupForm({ ...supForm, opening_balance: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">طبيعة الرصيد</label>
              <select className="form-input" value={supForm.opening_balance_type} onChange={(e) => setSupForm({ ...supForm, opening_balance_type: e.target.value })}>
                <option value="payable">علينا للمورد (دائن)</option>
                <option value="receivable">لنا عند المورد / دفعة مقدمة (مدين)</option>
              </select>
            </div>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 8 }}>
            <button type="button" className="btn btn-outline" onClick={() => setIsSupModalOpen(false)}>إلغاء</button>
            <button type="submit" className="btn btn-primary" disabled={submitting}>حفظ</button>
          </div>
        </form>
      </Modal>

      {/* Supplier Transaction Modal */}
      <Modal isOpen={isTxModalOpen} onClose={() => setIsTxModalOpen(false)} title={editingTx ? 'تعديل حركة مورد' : 'تسجيل حركة توريد أو سداد لمورد'} maxWidth="780px">
        <form onSubmit={handleSaveTx} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr', gap: 10 }}>
            <div className="form-group">
              <label className="form-label">المورد *</label>
              <select className="form-input" required value={txForm.supplier_id} onChange={(e) => setTxForm({ ...txForm, supplier_id: e.target.value })}>
                <option value="">-- اختر المورد --</option>
                {allSuppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">التاريخ *</label>
              <input type="date" className="form-input" required value={txForm.date} onChange={(e) => setTxForm({ ...txForm, date: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">نوع الحركة</label>
              <select className="form-input" value={txForm.voucher_type} onChange={(e) => setTxForm({ ...txForm, voucher_type: e.target.value })}>
                {Object.entries(VOUCHER_TYPES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
              </select>
            </div>
          </div>

          <div style={{ background: '#F0F9FF', border: '1px solid #BAE6FD', borderRadius: 10, padding: 12 }}>
            <div style={{ fontWeight: 700, color: '#0369A1', marginBottom: 8, fontSize: '0.86rem' }}>بيانات التوريد والميزان</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 }}>
              <div className="form-group"><label className="form-label" style={{ fontSize: '0.74rem' }}>الصنف</label><input className="form-input" placeholder="كريتال / طرى..." value={txForm.item_name} onChange={(e) => setTxForm({ ...txForm, item_name: e.target.value })} /></div>
              <div className="form-group"><label className="form-label" style={{ fontSize: '0.74rem' }}>وزن المينا/المورد</label><input type="number" step="0.001" className="form-input" value={txForm.port_weight} onChange={(e) => setTxForm({ ...txForm, port_weight: e.target.value })} /></div>
              <div className="form-group"><label className="form-label" style={{ fontSize: '0.74rem' }}>عجز السيارات</label><input type="number" step="0.001" className="form-input" value={txForm.car_shortage} onChange={(e) => setTxForm({ ...txForm, car_shortage: e.target.value })} /></div>
              <div className="form-group"><label className="form-label" style={{ fontSize: '0.74rem' }}>الوزن الفعلي</label><input type="number" step="0.001" className="form-input" value={txForm.actual_weight} onChange={(e) => setTxForm({ ...txForm, actual_weight: e.target.value })} /></div>
              <div className="form-group"><label className="form-label" style={{ fontSize: '0.74rem' }}>وزن السلسبيل</label><input type="number" step="0.001" className="form-input" value={txForm.salsabeel_weight} onChange={(e) => setTxForm({ ...txForm, salsabeel_weight: e.target.value })} /></div>
              <div className="form-group"><label className="form-label" style={{ fontSize: '0.74rem' }}>مرتجع (كجم)</label><input type="number" step="0.001" className="form-input" value={txForm.return_weight} onChange={(e) => setTxForm({ ...txForm, return_weight: e.target.value })} /></div>
              <div className="form-group"><label className="form-label" style={{ fontSize: '0.74rem' }}>خصم (كجم)</label><input type="number" step="0.001" className="form-input" value={txForm.discount_weight} onChange={(e) => setTxForm({ ...txForm, discount_weight: e.target.value })} /></div>
              <div className="form-group"><label className="form-label" style={{ fontSize: '0.74rem' }}>السعر (ج.م)</label><input type="number" step="0.01" className="form-input" value={txForm.unit_price} onChange={(e) => setTxForm({ ...txForm, unit_price: e.target.value })} /></div>
            </div>
            <div style={{ marginTop: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.84rem', fontWeight: 700, color: '#0369A1' }}>
              <span>الوزن صافي: {fmt(liveTx.netW, 2)} كجم — الإجمالي: {fmt(liveTx.total)} ج.م</span>
              {!editingTx && (
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', fontSize: '0.8rem' }}>
                  <input type="checkbox" checked={txForm.also_record_scale} onChange={(e) => setTxForm({ ...txForm, also_record_scale: e.target.checked })} />
                  تسجيل بدفتر الموازين تلقائياً
                </label>
              )}
            </div>
          </div>

          <div style={{ background: '#ECFDF5', border: '1px solid #A7F3D0', borderRadius: 10, padding: 12 }}>
            <div style={{ fontWeight: 700, color: '#047857', marginBottom: 8, fontSize: '0.86rem' }}>بيانات السداد والتسويات والشيكات</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 }}>
              <div className="form-group"><label className="form-label" style={{ fontSize: '0.74rem' }}>الدفعة المسددة (ج.م)</label><input type="number" step="0.01" className="form-input" value={txForm.paid_amount} onChange={(e) => setTxForm({ ...txForm, paid_amount: e.target.value })} /></div>
              <div className="form-group"><label className="form-label" style={{ fontSize: '0.74rem' }}>التسويات (+/-)</label><input type="number" step="0.01" className="form-input" value={txForm.adjustment_amount} onChange={(e) => setTxForm({ ...txForm, adjustment_amount: e.target.value })} /></div>
              <div className="form-group"><label className="form-label" style={{ fontSize: '0.74rem' }}>طريقة السداد</label>
                <select className="form-input" value={txForm.payment_method} onChange={(e) => setTxForm({ ...txForm, payment_method: e.target.value })}>
                  {Object.entries(METHODS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </div>
              <div className="form-group"><label className="form-label" style={{ fontSize: '0.74rem' }}>رقم الشيك / المستند</label><input className="form-input" value={txForm.check_number} onChange={(e) => setTxForm({ ...txForm, check_number: e.target.value })} /></div>
              <div className="form-group"><label className="form-label" style={{ fontSize: '0.74rem' }}>البنك</label><input className="form-input" placeholder="CIB / بنك مصر..." value={txForm.bank_name} onChange={(e) => setTxForm({ ...txForm, bank_name: e.target.value })} /></div>
              <div className="form-group"><label className="form-label" style={{ fontSize: '0.74rem' }}>تاريخ استحقاق الشيك</label><input type="date" className="form-input" value={txForm.check_due_date} onChange={(e) => setTxForm({ ...txForm, check_due_date: e.target.value })} /></div>
              <div className="form-group" style={{ gridColumn: 'span 2' }}><label className="form-label" style={{ fontSize: '0.74rem' }}>ملاحظات وبيان السداد</label><input className="form-input" value={txForm.notes} onChange={(e) => setTxForm({ ...txForm, notes: e.target.value })} /></div>
            </div>
            {!editingTx && Number(txForm.paid_amount || 0) > 0 && (
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10, cursor: 'pointer', fontSize: '0.82rem', color: '#065F46', fontWeight: 700 }}>
                <input type="checkbox" checked={!!txForm.sync_to_expense} onChange={(e) => setTxForm({ ...txForm, sync_to_expense: e.target.checked })} />
                نقل الدفعة المسددة تلقائياً إلى المصروفات والخصم من الخزينة
              </label>
            )}
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <button type="button" className="btn btn-outline" onClick={() => setIsTxModalOpen(false)}>إلغاء</button>
            <button type="submit" className="btn btn-primary" disabled={submitting}>حفظ الحركة</button>
          </div>
        </form>
      </Modal>

      {/* Pending Sorting Modal */}
      <Modal isOpen={isSortModalOpen} onClose={() => setIsSortModalOpen(false)} title="تسجيل شحنة تحت الفرز / مرتجع" maxWidth="540px">
        <form onSubmit={handleSaveSorting} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div className="form-group"><label className="form-label">التاريخ</label><input type="date" className="form-input" value={sortForm.date} onChange={(e) => setSortForm({ ...sortForm, date: e.target.value })} /></div>
            <div className="form-group"><label className="form-label">رقم تذكرة الوزن</label><input className="form-input" value={sortForm.scale_ticket_number} onChange={(e) => setSortForm({ ...sortForm, scale_ticket_number: e.target.value })} /></div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div className="form-group"><label className="form-label">اسم المورد *</label><input className="form-input" required value={sortForm.supplier_name} onChange={(e) => setSortForm({ ...sortForm, supplier_name: e.target.value })} /></div>
            <div className="form-group"><label className="form-label">الصنف *</label><input className="form-input" required value={sortForm.item_name} onChange={(e) => setSortForm({ ...sortForm, item_name: e.target.value })} /></div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div className="form-group"><label className="form-label">الكمية (كجم)</label><input type="number" step="0.001" className="form-input" value={sortForm.total_weight} onChange={(e) => setSortForm({ ...sortForm, total_weight: e.target.value })} /></div>
            <div className="form-group"><label className="form-label">المرتجع (كجم)</label><input type="number" step="0.001" className="form-input" value={sortForm.return_weight} onChange={(e) => setSortForm({ ...sortForm, return_weight: e.target.value })} /></div>
          </div>
          <div className="form-group"><label className="form-label">البيان</label><input className="form-input" value={sortForm.notes} onChange={(e) => setSortForm({ ...sortForm, notes: e.target.value })} /></div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <button type="button" className="btn btn-outline" onClick={() => setIsSortModalOpen(false)}>إلغاء</button>
            <button type="submit" className="btn btn-primary" disabled={submitting}>حفظ</button>
          </div>
        </form>
      </Modal>

      {/* Excel Import Modal */}
      <Modal isOpen={isImportModalOpen} onClose={() => setIsImportModalOpen(false)} title="استيراد حسابات الموردين من الإكسيل" maxWidth="640px">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ background: '#F8FAFC', border: '1px solid var(--border)', borderRadius: 10, padding: 14, fontSize: '0.85rem' }}>
            <p style={{ fontWeight: 700, marginBottom: 6 }}>استيراد شيت (1 ... ح الموردين) بالكامل:</p>
            <p style={{ color: 'var(--text-secondary)' }}>يستورد قائمة الموردين وأسماء الشيكات + كشف الحركات + تحت الفرز + حركة النولون، أو يمكنك تحميل قالب الأرصدة الافتتاحية للبدء من الصفر.</p>
            <button type="button" className="btn btn-outline btn-sm" style={{ marginTop: 10 }} onClick={downloadRawSupplierTemplate}>
              <Download size={14} /> تحميل قالب أرصدة الموردين (.xlsx)
            </button>
          </div>

          <input type="file" accept=".xlsx,.xls" className="form-input" onChange={handleFileSelect} />

          {importPreview && (
            <div style={{ background: '#ECFDF5', border: '1px solid #A7F3D0', borderRadius: 10, padding: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, color: '#065F46', marginBottom: 10 }}>
                <CheckCircle2 size={18} /> {importPreview.fileName}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8, textAlign: 'center' }}>
                <div style={{ background: '#fff', padding: 8, borderRadius: 8 }}><div style={{ fontSize: '0.72rem' }}>الموردين</div><strong>{importPreview.suppliers.length}</strong></div>
                <div style={{ background: '#fff', padding: 8, borderRadius: 8 }}><div style={{ fontSize: '0.72rem' }}>الحركات</div><strong>{importPreview.transactions.length}</strong></div>
                <div style={{ background: '#fff', padding: 8, borderRadius: 8 }}><div style={{ fontSize: '0.72rem' }}>تحت الفرز</div><strong>{importPreview.pending_sorting.length}</strong></div>
                <div style={{ background: '#fff', padding: 8, borderRadius: 8 }}><div style={{ fontSize: '0.72rem' }}>النولون</div><strong>{importPreview.freights.length}</strong></div>
              </div>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 12, fontSize: '0.84rem', fontWeight: 600, cursor: 'pointer' }}>
                <input type="checkbox" checked={replaceExisting} onChange={(e) => setReplaceExisting(e.target.checked)} />
                استبدال الحركات السابقة في كشف الموردين
              </label>
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <button type="button" className="btn btn-outline" onClick={() => setIsImportModalOpen(false)}>إغلاق</button>
            <button type="button" className="btn btn-primary" disabled={!importPreview || importing} onClick={handleConfirmImport}>
              {importing ? 'جارٍ الاستيراد...' : 'اعتماد واستيراد البيانات'}
            </button>
          </div>
        </div>
      </Modal>

      <ConfirmModal
        isOpen={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
        title="تأكيد الحذف"
        message={`هل تريد حذف "${deleteTarget?.label}"؟`}
      />
    </div>
  );
};

export default FactorySuppliersPage;
