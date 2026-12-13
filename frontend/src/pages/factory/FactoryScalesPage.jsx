import { useState, useEffect, useCallback } from 'react';
import { Scale, Layers, Truck, Plus, Upload, Trash2, Search, FileSpreadsheet, CheckCircle2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { format } from 'date-fns';
import * as XLSX from 'xlsx';
import { factorySupplierService } from '../../services/factorySupplier.service';
import { parseScalesWorkbook } from '../../utils/factorySupplierExcelParser';
import Modal from '../../components/common/Modal';
import ConfirmModal from '../../components/common/ConfirmModal';

const fmt = (n, d = 2) => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const fmtDate = (d) => {
  if (!d) return '-';
  try { return format(new Date(d), 'yyyy/MM/dd'); } catch { return String(d).slice(0, 10); }
};

const FactoryScalesPage = () => {
  const [activeTab, setActiveTab] = useState('scales'); // 'scales' | 'molds' | 'freights'
  const [scales, setScales] = useState([]);
  const [scaleSummary, setScaleSummary] = useState({});
  const [scalePagination, setScalePagination] = useState({ page: 1, limit: 100, total: 0, totalPages: 1 });
  const [moldRecords, setMoldRecords] = useState([]);
  const [moldSummary, setMoldSummary] = useState([]);
  const [freights, setFreights] = useState([]);
  const [freightSummary, setFreightSummary] = useState({});
  const [loading, setLoading] = useState(true);

  const [search, setSearch] = useState('');
  const [entryType, setEntryType] = useState('all');
  const [page, setPage] = useState(1);

  // Modals
  const [isScaleModalOpen, setIsScaleModalOpen] = useState(false);
  const [scaleForm, setScaleForm] = useState({
    date: format(new Date(), 'yyyy-MM-dd'), entry_type: 'scale', supplier_name: '', item_name: '',
    supplier_net_weight: '', salsabeel_weight: '', unit_price: '', paid_amount: '', notes: '',
  });

  const [isMoldModalOpen, setIsMoldModalOpen] = useState(false);
  const [moldForm, setMoldForm] = useState({
    date: format(new Date(), 'yyyy-MM-dd'), party_name: '', item_name: 'قوالب تشغيل',
    opening_weight: '', from_suppliers: '', from_factory_production: '', customer_returns: '',
    issued_to_customers: '', issued_to_production: '', added_to_kristal: '', notes: '',
  });

  const [isFreightModalOpen, setIsFreightModalOpen] = useState(false);
  const [freightForm, setFreightForm] = useState({
    date: format(new Date(), 'yyyy-MM-dd'), supplier_name: '', material_source: '',
    weight_qty: '', cars_count: 1, freight_per_car: '', deposit_amount: '', paid_amount: '', payment_source: '', notes: '', sync_to_expense: false,
  });

  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [importPreview, setImportPreview] = useState(null);
  const [replaceExisting, setReplaceExisting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [scRes, msRes, frRes] = await Promise.all([
        factorySupplierService.getScales({ search, entry_type: entryType, page, limit: 100 }),
        factorySupplierService.getMoldScales(),
        factorySupplierService.getFreights(),
      ]);
      setScales(scRes.data?.scales || []);
      setScaleSummary(scRes.data?.summary || {});
      setScalePagination(scRes.data?.pagination || { page: 1, limit: 100, total: 0, totalPages: 1 });
      setMoldRecords(msRes.data?.records || []);
      setMoldSummary(msRes.data?.summary_by_item || []);
      setFreights(frRes.data?.freights || []);
      setFreightSummary(frRes.data?.summary || {});
    } catch {
      toast.error('حدث خطأ في تحميل بيانات الموازين');
    } finally {
      setLoading(false);
    }
  }, [search, entryType, page]);

  useEffect(() => { loadData(); }, [loadData]);

  const handleSaveScale = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await factorySupplierService.createScale(scaleForm);
      toast.success('تم تسجيل الوزنة');
      setIsScaleModalOpen(false);
      loadData();
    } catch { toast.error('تعذر الحفظ'); } finally { setSubmitting(false); }
  };

  const handleSaveMold = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await factorySupplierService.createMoldScale(moldForm);
      toast.success('تم تسجيل ميزان القوالب');
      setIsMoldModalOpen(false);
      loadData();
    } catch { toast.error('تعذر الحفظ'); } finally { setSubmitting(false); }
  };

  const handleSaveFreight = async (e) => {
    e.preventDefault();
    if (!freightForm.supplier_name.trim()) return toast.error('اسم المورد مطلوب');
    setSubmitting(true);
    try {
      await factorySupplierService.createFreight(freightForm);
      toast.success('تم تسجيل النولون');
      setIsFreightModalOpen(false);
      loadData();
    } catch (err) { toast.error(err.response?.data?.message || 'تعذر الحفظ'); } finally { setSubmitting(false); }
  };

  const handleSyncFreight = async (row) => {
    try {
      await factorySupplierService.syncFreightToExpense(row.id);
      toast.success('تم نقل النولون إلى المصروفات والخزينة');
      loadData();
    } catch (err) {
      toast.error(err.response?.data?.message || 'تعذر النقل للمصروفات');
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      if (deleteTarget.type === 'scale') await factorySupplierService.deleteScale(deleteTarget.id);
      else if (deleteTarget.type === 'mold') await factorySupplierService.deleteMoldScale(deleteTarget.id);
      else if (deleteTarget.type === 'freight') await factorySupplierService.deleteFreight(deleteTarget.id);
      toast.success('تم الحذف');
      setDeleteTarget(null);
      loadData();
    } catch { toast.error('تعذر الحذف'); }
  };

  const handleFileSelect = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const parsed = parseScalesWorkbook(buf);
      setImportPreview({ ...parsed, fileName: file.name });
    } catch {
      toast.error('تعذر قراءة ملف الموازين');
    }
  };

  const handleConfirmImport = async () => {
    if (!importPreview) return;
    setImporting(true);
    try {
      const res = await factorySupplierService.importFromExcel({
        import_type: 'scales',
        replace_existing: replaceExisting,
        scales: importPreview.scales,
        mold_scales: importPreview.mold_scales,
      });
      toast.success(`تم استيراد ${res.data?.scales || 0} وزنة و ${res.data?.mold_scales || 0} حركة قوالب`);
      setIsImportModalOpen(false);
      setImportPreview(null);
      loadData();
    } catch {
      toast.error('حدث خطأ أثناء الاستيراد');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="page-container" style={{ direction: 'rtl' }}>
      <div className="page-header" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 18 }}>
        <div>
          <h1 className="page-title" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Scale size={26} color="var(--primary)" />
            الموازين وفروق الأوزان والنولون
          </h1>
          <p className="page-subtitle">مطابقة وزن المورد مقابل ميزان السلسبيل، موازين وجرد القوالب، وحساب نولون السيارات</p>
        </div>
        <div className="no-print" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn btn-outline btn-sm" onClick={() => setIsImportModalOpen(true)}>
            <Upload size={16} /> استيراد من إكسيل (.xlsx)
          </button>
          {activeTab === 'scales' && (
            <button className="btn btn-primary" onClick={() => setIsScaleModalOpen(true)}>
              <Plus size={18} /> تسجيل وزنة ميزان
            </button>
          )}
          {activeTab === 'molds' && (
            <button className="btn btn-primary" onClick={() => setIsMoldModalOpen(true)}>
              <Plus size={18} /> تسجيل حركة قوالب
            </button>
          )}
          {activeTab === 'freights' && (
            <button className="btn btn-primary" onClick={() => setIsFreightModalOpen(true)}>
              <Plus size={18} /> تسجيل نولون سيارة
            </button>
          )}
        </div>
      </div>

      <div className="no-print" style={{ display: 'flex', gap: 8, marginBottom: 16, flexWrap: 'wrap' }}>
        <button className={`btn ${activeTab === 'scales' ? 'btn-primary' : 'btn-outline'}`} onClick={() => setActiveTab('scales')}>
          <Scale size={16} /> موازين الموردين ({scaleSummary.total_count || 0})
        </button>
        <button className={`btn ${activeTab === 'molds' ? 'btn-primary' : 'btn-outline'}`} onClick={() => setActiveTab('molds')}>
          <Layers size={16} /> موازين وجرد القوالب ({moldRecords.length})
        </button>
        <button className={`btn ${activeTab === 'freights' ? 'btn-primary' : 'btn-outline'}`} onClick={() => setActiveTab('freights')}>
          <Truck size={16} /> حركة نولون السيارات ({freights.length})
        </button>
      </div>

      {/* TAB 1: SCALES */}
      {activeTab === 'scales' && (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 190px), 1fr))', gap: 12, marginBottom: 16 }}>
            <div className="card" style={{ padding: '12px 16px' }}>
              <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>إجمالي وزن الموردين</div>
              <div style={{ fontWeight: 800, fontSize: '1.2rem', color: '#0284C7' }}>{fmt(scaleSummary.total_supplier_weight, 2)} كجم</div>
            </div>
            <div className="card" style={{ padding: '12px 16px' }}>
              <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>إجمالي وزن السلسبيل</div>
              <div style={{ fontWeight: 800, fontSize: '1.2rem', color: '#16A34A' }}>{fmt(scaleSummary.total_salsabeel_weight, 2)} كجم</div>
            </div>
            <div className="card" style={{ padding: '12px 16px' }}>
              <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>صافي فرق الميزان (الخصم/الزيادة)</div>
              <div style={{ fontWeight: 800, fontSize: '1.2rem', color: '#D97706' }}>{fmt(scaleSummary.total_weight_diff, 2)} كجم</div>
            </div>
          </div>

          <div className="card">
            <div style={{ padding: 12, borderBottom: '1px solid var(--border)', display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <div style={{ flex: '1 1 240px', position: 'relative' }}>
                <Search size={15} style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
                <input className="form-input" style={{ paddingRight: 32 }} placeholder="بحث بالمورد، الصنف، الملاحظات..." value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
              </div>
              <select className="form-input" style={{ width: 'auto' }} value={entryType} onChange={(e) => { setEntryType(e.target.value); setPage(1); }}>
                <option value="all">كل السطور</option>
                <option value="scale">وزنات الميزان</option>
                <option value="payment">سداد</option>
                <option value="opening">رصيد</option>
                <option value="note">بيان</option>
              </select>
            </div>
            <div style={{ overflowX: 'auto' }}>
              {loading ? <div className="loading-overlay" style={{ minHeight: 200 }}><div className="spinner" /></div> : (
                <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'right', fontSize: '0.84rem' }}>
                  <thead>
                    <tr style={{ background: 'var(--bg)', borderBottom: '2px solid var(--border)' }}>
                      <th style={{ padding: '10px 10px' }}>التاريخ</th>
                      <th style={{ padding: '10px 10px' }}>النوع</th>
                      <th style={{ padding: '10px 10px' }}>اسم المورد</th>
                      <th style={{ padding: '10px 10px' }}>الصنف</th>
                      <th style={{ padding: '10px 10px' }}>وزن المورد</th>
                      <th style={{ padding: '10px 10px' }}>وزن السلسبيل</th>
                      <th style={{ padding: '10px 10px' }}>فرق الميزان</th>
                      <th style={{ padding: '10px 10px' }}>السعر / الإجمالي</th>
                      <th style={{ padding: '10px 10px' }}>الدفعات</th>
                      <th style={{ padding: '10px 10px' }}>ملاحظات</th>
                      <th className="no-print" style={{ padding: '10px 10px' }}>حذف</th>
                    </tr>
                  </thead>
                  <tbody>
                    {scales.map((r) => (
                      <tr key={r.id} style={{ borderBottom: '1px solid var(--border)' }}>
                        <td style={{ padding: '9px 10px', whiteSpace: 'nowrap' }}>{fmtDate(r.date)}</td>
                        <td style={{ padding: '9px 10px' }}>{r.entry_type === 'scale' ? 'وزنة' : r.entry_type === 'payment' ? 'سداد' : r.entry_type === 'opening' ? 'رصيد' : 'بيان'}</td>
                        <td style={{ padding: '9px 10px', fontWeight: 700 }}>{r.supplier_name || '-'}</td>
                        <td style={{ padding: '9px 10px' }}>{r.item_name || '-'}</td>
                        <td style={{ padding: '9px 10px', fontWeight: 700 }}>{r.supplier_net_weight ? fmt(r.supplier_net_weight, 2) : '-'}</td>
                        <td style={{ padding: '9px 10px', fontWeight: 700, color: '#16A34A' }}>{r.salsabeel_weight ? fmt(r.salsabeel_weight, 2) : '-'}</td>
                        <td style={{ padding: '9px 10px', fontWeight: 800, color: r.weight_diff !== 0 ? '#D97706' : 'var(--text-muted)' }}>
                          {r.weight_diff !== 0 ? fmt(r.weight_diff, 2) : '-'}
                        </td>
                        <td style={{ padding: '9px 10px' }}>{r.total_amount ? fmt(r.total_amount) : '-'}</td>
                        <td style={{ padding: '9px 10px', color: '#16A34A', fontWeight: 700 }}>{r.paid_amount ? fmt(r.paid_amount) : '-'}</td>
                        <td style={{ padding: '9px 10px', fontSize: '0.78rem', maxWidth: 220 }}>{r.notes || r.notes_2 || '-'}</td>
                        <td className="no-print" style={{ padding: '9px 10px' }}>
                          <button className="btn btn-outline btn-sm" style={{ padding: '3px 6px', color: 'var(--danger)' }} onClick={() => setDeleteTarget({ type: 'scale', id: r.id, label: r.item_name || r.supplier_name })}><Trash2 size={12} /></button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
            {scalePagination.totalPages > 1 && (
              <div style={{ padding: 12, display: 'flex', justifyContent: 'center', gap: 8 }}>
                <button className="btn btn-outline btn-sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>السابق</button>
                <span style={{ alignSelf: 'center', fontSize: '0.84rem' }}>صفحة {page} من {scalePagination.totalPages} ({scalePagination.total} سجل)</span>
                <button className="btn btn-outline btn-sm" disabled={page >= scalePagination.totalPages} onClick={() => setPage(page + 1)}>التالي</button>
              </div>
            )}
          </div>
        </>
      )}

      {/* TAB 2: MOLD SCALES */}
      {activeTab === 'molds' && (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 240px), 1fr))', gap: 12, marginBottom: 16 }}>
            {moldSummary.map((m) => (
              <div key={m.item_name} className="card" style={{ padding: '14px 18px', borderRight: '4px solid var(--primary)' }}>
                <div style={{ fontWeight: 800, fontSize: '1rem', marginBottom: 6 }}>{m.item_name}</div>
                <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4 }}>
                  <span>أول المدة: {fmt(m.opening_weight, 0)}</span>
                  <span>وارد تشغيل: {fmt(m.from_factory_production, 0)}</span>
                  <span>منصرف عملاء: {fmt(m.issued_to_customers, 0)}</span>
                  <span style={{ fontWeight: 800, color: '#16A34A' }}>المتاح: {fmt(m.available_weight, 2)} كجم</span>
                </div>
              </div>
            ))}
          </div>

          <div className="card">
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'right', fontSize: '0.83rem' }}>
                <thead>
                  <tr style={{ background: 'var(--bg)', borderBottom: '2px solid var(--border)' }}>
                    <th style={{ padding: '10px 10px' }}>التاريخ</th>
                    <th style={{ padding: '10px 10px' }}>المورد / العميل / التشغيلة</th>
                    <th style={{ padding: '10px 10px' }}>الصنف</th>
                    <th style={{ padding: '10px 10px' }}>أول المدة</th>
                    <th style={{ padding: '10px 10px' }}>وارد موردين</th>
                    <th style={{ padding: '10px 10px' }}>وارد تشغيل</th>
                    <th style={{ padding: '10px 10px' }}>مرتجع عملاء</th>
                    <th style={{ padding: '10px 10px' }}>منصرف عملاء</th>
                    <th style={{ padding: '10px 10px' }}>إضافة للكريتال</th>
                    <th className="no-print" style={{ padding: '10px 10px' }}>حذف</th>
                  </tr>
                </thead>
                <tbody>
                  {moldRecords.map((r) => (
                    <tr key={r.id} style={{ borderBottom: '1px solid var(--border)' }}>
                      <td style={{ padding: '9px 10px' }}>{fmtDate(r.date)}</td>
                      <td style={{ padding: '9px 10px', fontWeight: 700 }}>{r.party_name || '-'}</td>
                      <td style={{ padding: '9px 10px' }}>{r.item_name}</td>
                      <td style={{ padding: '9px 10px' }}>{Number(r.opening_weight) || '-'}</td>
                      <td style={{ padding: '9px 10px', color: '#0284C7' }}>{Number(r.from_suppliers) || '-'}</td>
                      <td style={{ padding: '9px 10px', color: '#16A34A', fontWeight: 700 }}>{Number(r.from_factory_production) || '-'}</td>
                      <td style={{ padding: '9px 10px' }}>{Number(r.customer_returns) || '-'}</td>
                      <td style={{ padding: '9px 10px', color: '#DC2626' }}>{Number(r.issued_to_customers) || '-'}</td>
                      <td style={{ padding: '9px 10px' }}>{Number(r.added_to_kristal) || '-'}</td>
                      <td className="no-print" style={{ padding: '9px 10px' }}>
                        <button className="btn btn-outline btn-sm" style={{ padding: '3px 6px', color: 'var(--danger)' }} onClick={() => setDeleteTarget({ type: 'mold', id: r.id, label: r.party_name || r.item_name })}><Trash2 size={12} /></button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* TAB 3: FREIGHTS */}
      {activeTab === 'freights' && (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 190px), 1fr))', gap: 12, marginBottom: 16 }}>
            <div className="card" style={{ padding: '12px 16px' }}><div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>إجمالي السيارات</div><div style={{ fontWeight: 800, fontSize: '1.2rem' }}>{freightSummary.total_cars || 0} سيارة</div></div>
            <div className="card" style={{ padding: '12px 16px' }}><div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>إجمالي النولون</div><div style={{ fontWeight: 800, fontSize: '1.2rem', color: '#0284C7' }}>{fmt(freightSummary.total_freight)} ج.م</div></div>
            <div className="card" style={{ padding: '12px 16px' }}><div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>العربون + المسدد</div><div style={{ fontWeight: 800, fontSize: '1.2rem', color: '#16A34A' }}>{fmt((freightSummary.total_deposit || 0) + (freightSummary.total_paid || 0))} ج.م</div></div>
          </div>
          <div className="card">
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'right', fontSize: '0.84rem' }}>
                <thead>
                  <tr style={{ background: 'var(--bg)', borderBottom: '2px solid var(--border)' }}>
                    <th style={{ padding: '10px 10px' }}>التاريخ</th>
                    <th style={{ padding: '10px 10px' }}>المورد / السائق</th>
                    <th style={{ padding: '10px 10px' }}>المصدر/البضاعة</th>
                    <th style={{ padding: '10px 10px' }}>الكمية</th>
                    <th style={{ padding: '10px 10px' }}>السيارات × النولون</th>
                    <th style={{ padding: '10px 10px' }}>الإجمالي</th>
                    <th style={{ padding: '10px 10px' }}>العربون</th>
                    <th style={{ padding: '10px 10px' }}>الباقي</th>
                    <th style={{ padding: '10px 10px' }}>المسدد</th>
                    <th style={{ padding: '10px 10px' }}>جهة الدفع</th>
                    <th className="no-print" style={{ padding: '10px 10px' }}>حذف</th>
                  </tr>
                </thead>
                <tbody>
                  {freights.map((r) => (
                    <tr key={r.id} style={{ borderBottom: '1px solid var(--border)' }}>
                      <td style={{ padding: '9px 10px' }}>{fmtDate(r.date)}</td>
                      <td style={{ padding: '9px 10px', fontWeight: 700 }}>{r.supplier_name}</td>
                      <td style={{ padding: '9px 10px' }}>{r.material_source || '-'}</td>
                      <td style={{ padding: '9px 10px' }}>{fmt(r.weight_qty, 2)}</td>
                      <td style={{ padding: '9px 10px' }}>{r.cars_count} × {fmt(r.freight_per_car)}</td>
                      <td style={{ padding: '9px 10px', fontWeight: 700 }}>{fmt(r.total_freight)}</td>
                      <td style={{ padding: '9px 10px' }}>{fmt(r.deposit_amount)}</td>
                      <td style={{ padding: '9px 10px', color: '#D97706', fontWeight: 700 }}>{fmt(r.remaining_amount)}</td>
                      <td style={{ padding: '9px 10px', color: '#16A34A', fontWeight: 700 }}>{fmt(r.paid_amount)}</td>
                      <td style={{ padding: '9px 10px', fontSize: '0.78rem' }}>{r.payment_source || '-'}</td>
                      <td className="no-print" style={{ padding: '9px 10px' }}>
                        <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                          {r.synced_to_expense ? (
                            <span style={{ fontSize: '0.68rem', background: '#DCFCE7', color: '#16A34A', padding: '2px 6px', borderRadius: 99, fontWeight: 700 }}>بالمصروفات</span>
                          ) : (
                            <button type="button" className="btn btn-outline btn-sm" style={{ padding: '2px 6px', fontSize: '0.68rem', color: '#0284C7', borderColor: '#BAE6FD' }} onClick={() => handleSyncFreight(r)}>
                              نقل للمصروفات
                            </button>
                          )}
                          <button className="btn btn-outline btn-sm" style={{ padding: '3px 6px', color: 'var(--danger)' }} onClick={() => setDeleteTarget({ type: 'freight', id: r.id, label: r.supplier_name })}><Trash2 size={12} /></button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* Scale Modal */}
      <Modal isOpen={isScaleModalOpen} onClose={() => setIsScaleModalOpen(false)} title="تسجيل وزنة بميزان الموردين" maxWidth="560px">
        <form onSubmit={handleSaveScale} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div className="form-group"><label className="form-label">التاريخ</label><input type="date" className="form-input" value={scaleForm.date} onChange={(e) => setScaleForm({ ...scaleForm, date: e.target.value })} /></div>
            <div className="form-group"><label className="form-label">اسم المورد</label><input className="form-input" value={scaleForm.supplier_name} onChange={(e) => setScaleForm({ ...scaleForm, supplier_name: e.target.value })} /></div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
            <div className="form-group"><label className="form-label">الصنف</label><input className="form-input" value={scaleForm.item_name} onChange={(e) => setScaleForm({ ...scaleForm, item_name: e.target.value })} /></div>
            <div className="form-group"><label className="form-label">الوزن الصافي (المورد)</label><input type="number" step="0.001" className="form-input" value={scaleForm.supplier_net_weight} onChange={(e) => setScaleForm({ ...scaleForm, supplier_net_weight: e.target.value })} /></div>
            <div className="form-group"><label className="form-label">وزن السلسبيل</label><input type="number" step="0.001" className="form-input" value={scaleForm.salsabeel_weight} onChange={(e) => setScaleForm({ ...scaleForm, salsabeel_weight: e.target.value })} /></div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div className="form-group"><label className="form-label">السعر</label><input type="number" step="0.01" className="form-input" value={scaleForm.unit_price} onChange={(e) => setScaleForm({ ...scaleForm, unit_price: e.target.value })} /></div>
            <div className="form-group"><label className="form-label">ملاحظات</label><input className="form-input" value={scaleForm.notes} onChange={(e) => setScaleForm({ ...scaleForm, notes: e.target.value })} /></div>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <button type="button" className="btn btn-outline" onClick={() => setIsScaleModalOpen(false)}>إلغاء</button>
            <button type="submit" className="btn btn-primary" disabled={submitting}>حفظ</button>
          </div>
        </form>
      </Modal>

      {/* Mold Modal */}
      <Modal isOpen={isMoldModalOpen} onClose={() => setIsMoldModalOpen(false)} title="تسجيل حركة ميزان القوالب" maxWidth="620px">
        <form onSubmit={handleSaveMold} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr 1fr', gap: 10 }}>
            <div className="form-group"><label className="form-label">التاريخ</label><input type="date" className="form-input" value={moldForm.date} onChange={(e) => setMoldForm({ ...moldForm, date: e.target.value })} /></div>
            <div className="form-group"><label className="form-label">الجهة / التشغيلة</label><input className="form-input" value={moldForm.party_name} onChange={(e) => setMoldForm({ ...moldForm, party_name: e.target.value })} /></div>
            <div className="form-group"><label className="form-label">الصنف</label><input className="form-input" value={moldForm.item_name} onChange={(e) => setMoldForm({ ...moldForm, item_name: e.target.value })} /></div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
            <div className="form-group"><label className="form-label" style={{ fontSize: '0.76rem' }}>وارد موردين</label><input type="number" step="0.001" className="form-input" value={moldForm.from_suppliers} onChange={(e) => setMoldForm({ ...moldForm, from_suppliers: e.target.value })} /></div>
            <div className="form-group"><label className="form-label" style={{ fontSize: '0.76rem' }}>وارد تشغيل مصنع</label><input type="number" step="0.001" className="form-input" value={moldForm.from_factory_production} onChange={(e) => setMoldForm({ ...moldForm, from_factory_production: e.target.value })} /></div>
            <div className="form-group"><label className="form-label" style={{ fontSize: '0.76rem' }}>منصرف عملاء</label><input type="number" step="0.001" className="form-input" value={moldForm.issued_to_customers} onChange={(e) => setMoldForm({ ...moldForm, issued_to_customers: e.target.value })} /></div>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 8 }}>
            <button type="button" className="btn btn-outline" onClick={() => setIsMoldModalOpen(false)}>إلغاء</button>
            <button type="submit" className="btn btn-primary" disabled={submitting}>حفظ</button>
          </div>
        </form>
      </Modal>

      {/* Freight Modal */}
      <Modal isOpen={isFreightModalOpen} onClose={() => setIsFreightModalOpen(false)} title="تسجيل حركة نولون سيارة" maxWidth="580px">
        <form onSubmit={handleSaveFreight} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div className="form-group"><label className="form-label">التاريخ</label><input type="date" className="form-input" value={freightForm.date} onChange={(e) => setFreightForm({ ...freightForm, date: e.target.value })} /></div>
            <div className="form-group"><label className="form-label">المورد / السائق *</label><input className="form-input" required value={freightForm.supplier_name} onChange={(e) => setFreightForm({ ...freightForm, supplier_name: e.target.value })} /></div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
            <div className="form-group"><label className="form-label">المصدر/الصنف</label><input className="form-input" value={freightForm.material_source} onChange={(e) => setFreightForm({ ...freightForm, material_source: e.target.value })} /></div>
            <div className="form-group"><label className="form-label">الكمية (كجم)</label><input type="number" step="0.001" className="form-input" value={freightForm.weight_qty} onChange={(e) => setFreightForm({ ...freightForm, weight_qty: e.target.value })} /></div>
            <div className="form-group"><label className="form-label">عدد السيارات</label><input type="number" className="form-input" value={freightForm.cars_count} onChange={(e) => setFreightForm({ ...freightForm, cars_count: e.target.value })} /></div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
            <div className="form-group"><label className="form-label">نولون السيارة</label><input type="number" step="0.01" className="form-input" value={freightForm.freight_per_car} onChange={(e) => setFreightForm({ ...freightForm, freight_per_car: e.target.value })} /></div>
            <div className="form-group"><label className="form-label">العربون</label><input type="number" step="0.01" className="form-input" value={freightForm.deposit_amount} onChange={(e) => setFreightForm({ ...freightForm, deposit_amount: e.target.value })} /></div>
            <div className="form-group"><label className="form-label">المسدد</label><input type="number" step="0.01" className="form-input" value={freightForm.paid_amount} onChange={(e) => setFreightForm({ ...freightForm, paid_amount: e.target.value })} /></div>
          </div>
          <div className="form-group"><label className="form-label">جهة الدفع / ملاحظات</label><input className="form-input" placeholder="مثال: من الفؤاد / من عهدة..." value={freightForm.payment_source} onChange={(e) => setFreightForm({ ...freightForm, payment_source: e.target.value })} /></div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: '0.82rem', color: '#065F46', fontWeight: 700 }}>
            <input type="checkbox" checked={!!freightForm.sync_to_expense} onChange={(e) => setFreightForm({ ...freightForm, sync_to_expense: e.target.checked })} />
            نقل النولون تلقائياً إلى المصروفات والخصم من الخزينة
          </label>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <button type="button" className="btn btn-outline" onClick={() => setIsFreightModalOpen(false)}>إلغاء</button>
            <button type="submit" className="btn btn-primary" disabled={submitting}>حفظ</button>
          </div>
        </form>
      </Modal>

      {/* Import Modal */}
      <Modal isOpen={isImportModalOpen} onClose={() => setIsImportModalOpen(false)} title="استيراد دفتر الموازين وموازين القوالب" maxWidth="600px">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <p style={{ fontSize: '0.86rem', color: 'var(--text-secondary)' }}>اختر ملف <strong>موازين الموردين - Copy.xlsx</strong> لاستيراد دفتر موازين الموردين وموازين القوالب.</p>
          <input type="file" accept=".xlsx,.xls" className="form-input" onChange={handleFileSelect} />
          {importPreview && (
            <div style={{ background: '#ECFDF5', border: '1px solid #A7F3D0', borderRadius: 10, padding: 14 }}>
              <div style={{ fontWeight: 700, color: '#065F46', marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
                <CheckCircle2 size={16} /> {importPreview.fileName}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, textAlign: 'center' }}>
                <div style={{ background: '#fff', padding: 8, borderRadius: 8 }}><div style={{ fontSize: '0.75rem' }}>سجلات الموازين</div><strong>{importPreview.scales.length}</strong></div>
                <div style={{ background: '#fff', padding: 8, borderRadius: 8 }}><div style={{ fontSize: '0.75rem' }}>موازين القوالب</div><strong>{importPreview.mold_scales.length}</strong></div>
              </div>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10, fontSize: '0.84rem', fontWeight: 600 }}>
                <input type="checkbox" checked={replaceExisting} onChange={(e) => setReplaceExisting(e.target.checked)} />
                استبدال بيانات الموازين السابقة
              </label>
            </div>
          )}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <button type="button" className="btn btn-outline" onClick={() => setIsImportModalOpen(false)}>إغلاق</button>
            <button type="button" className="btn btn-primary" disabled={!importPreview || importing} onClick={handleConfirmImport}>{importing ? 'جارٍ الاستيراد...' : 'اعتماد الاستيراد'}</button>
          </div>
        </div>
      </Modal>

      <ConfirmModal isOpen={!!deleteTarget} onClose={() => setDeleteTarget(null)} onConfirm={handleDelete} title="تأكيد الحذف" message={`هل تريد حذف "${deleteTarget?.label}"؟`} />
    </div>
  );
};

export default FactoryScalesPage;
