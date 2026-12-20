import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Flame, Plus, Upload, FileSpreadsheet, Printer, Search, Edit, Trash2, Eye, Layers
} from 'lucide-react';
import toast from 'react-hot-toast';
import { format } from 'date-fns';
import * as XLSX from 'xlsx';
import { factoryProductionService } from '../../services/factoryProduction.service';
import FactoryProductionImportModal from '../../components/factory/FactoryProductionImportModal';
import Modal from '../../components/common/Modal';
import ConfirmModal from '../../components/common/ConfirmModal';

const fmt = (n, d = 2) => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const fmtDate = (d) => {
  if (!d) return '-';
  try { return format(new Date(d), 'yyyy/MM/dd'); } catch { return String(d).slice(0, 10); }
};

const createEmptyItem = () => ({
  material_name: '',
  received_weight: '',
  returned_weight: '',
  yield_ratio: '', // NEVER pre-filled with a hardcoded default — user enters desired ratio per batch
});

const createEmptyBatchForm = () => ({
  batch_number: '',
  date: format(new Date(), 'yyyy-MM-dd'),
  day_name: '',
  furnace_operator: '',
  start_time: '',
  end_time: '',
  ingots_output_weight: '',
  analysis_note: '',
  notes: '',
  sync_to_inventory: false,
  items: [createEmptyItem()],
});

const FactoryProductionPage = () => {
  const [activeTab, setActiveTab] = useState('batches'); // 'batches' | 'materials'
  const [batches, setBatches] = useState([]);
  const [materials, setMaterials] = useState([]);
  const [materialBreakdown, setMaterialBreakdown] = useState([]);
  const [operators, setOperators] = useState([]);
  const [summary, setSummary] = useState({});
  const [pagination, setPagination] = useState({ page: 1, limit: 100, total: 0, totalPages: 1 });
  const [loading, setLoading] = useState(true);

  // Filters
  const [operatorFilter, setOperatorFilter] = useState('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  // Modals
  const [isBatchModalOpen, setIsBatchModalOpen] = useState(false);
  const [editingBatch, setEditingBatch] = useState(null);
  const [batchForm, setBatchForm] = useState(createEmptyBatchForm());
  const [viewingBatch, setViewingBatch] = useState(null);
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [syncDeficitState, setSyncDeficitState] = useState(null);
  const [syncingMode, setSyncingMode] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [bRes, mRes] = await Promise.all([
        factoryProductionService.getBatches({
          furnace_operator: operatorFilter,
          dateFrom: dateFrom || undefined,
          dateTo: dateTo || undefined,
          search: search || undefined,
          page,
          limit: 100,
        }),
        factoryProductionService.getMaterials(),
      ]);
      if (bRes.success) {
        setBatches(bRes.data.batches || []);
        setOperators(bRes.data.operators || []);
        setMaterialBreakdown(bRes.data.material_breakdown || []);
        setSummary(bRes.data.summary || {});
        setPagination(bRes.data.pagination || { page: 1, limit: 100, total: 0, totalPages: 1 });
      }
      if (mRes.success) {
        setMaterials(mRes.data.materials || []);
      }
    } catch {
      toast.error('تعذر تحميل بيانات التشغيل');
    } finally {
      setLoading(false);
    }
  }, [operatorFilter, dateFrom, dateTo, search, page]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const liveCalc = useMemo(() => {
    let totalIn = 0;
    let totalExp = 0;
    for (const it of batchForm.items) {
      if (!String(it.material_name || '').trim()) continue;
      const rec = Number(it.received_weight || 0);
      const ret = Number(it.returned_weight || 0);
      const net = rec - ret;
      totalIn += net;
      if (it.yield_ratio !== '' && it.yield_ratio !== null && it.yield_ratio !== undefined) {
        totalExp += net * Number(it.yield_ratio || 0);
      }
    }
    const ingots = Number(batchForm.ingots_output_weight || 0);
    const variance = ingots - totalExp;
    const yieldPct = totalIn > 0 ? (ingots / totalIn) * 100 : 0;
    return { totalIn, totalExp, variance, yieldPct };
  }, [batchForm]);

  const openAddBatch = () => {
    setEditingBatch(null);
    setBatchForm(createEmptyBatchForm());
    setIsBatchModalOpen(true);
  };

  const openEditBatch = (b) => {
    setEditingBatch(b);
    setBatchForm({
      batch_number: b.batch_number || '',
      date: b.date ? String(b.date).slice(0, 10) : format(new Date(), 'yyyy-MM-dd'),
      day_name: b.day_name || '',
      furnace_operator: b.furnace_operator || '',
      start_time: b.start_time || '',
      end_time: b.end_time || '',
      ingots_output_weight: b.ingots_output_weight || '',
      analysis_note: b.analysis_note || '',
      notes: b.notes || '',
      items: (b.items && b.items.length > 0)
        ? b.items.map((it) => ({
            material_name: it.material_name,
            received_weight: it.received_weight || '',
            returned_weight: it.returned_weight || '',
            yield_ratio: it.yield_ratio !== null && it.yield_ratio !== undefined ? String(it.yield_ratio) : '',
          }))
        : [createEmptyItem()],
    });
    setIsBatchModalOpen(true);
  };

  const updateItemRow = (idx, field, val) => {
    setBatchForm((prev) => {
      const next = [...prev.items];
      next[idx] = { ...next[idx], [field]: val };
      return { ...prev, items: next };
    });
  };

  const addItemRow = () => setBatchForm((p) => ({ ...p, items: [...p.items, createEmptyItem()] }));
  const removeItemRow = (idx) => setBatchForm((p) => ({ ...p, items: p.items.filter((_, i) => i !== idx) }));

  const handleSaveBatch = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      if (editingBatch) {
        await factoryProductionService.updateBatch(editingBatch.id, batchForm);
        toast.success('تم تحديث التشغيلة بنجاح');
      } else {
        await factoryProductionService.createBatch(batchForm);
        toast.success('تم تسجيل التشغيلة بنجاح');
      }
      setIsBatchModalOpen(false);
      loadData();
    } catch (err) {
      toast.error(err.response?.data?.message || 'تعذر حفظ التشغيلة');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteBatch = async () => {
    if (!deleteTarget) return;
    try {
      await factoryProductionService.deleteBatch(deleteTarget.id);
      toast.success('تم حذف التشغيلة');
      setDeleteTarget(null);
      loadData();
    } catch {
      toast.error('تعذر الحذف');
    }
  };

  const handleSyncBatchInventory = async (b, syncMode = 'strict') => {
    if (syncMode !== 'strict') setSyncingMode(syncMode);
    try {
      const res = await factoryProductionService.syncBatchToInventory(b.id, { sync_mode: syncMode });
      toast.success(res.message || 'تم الترحيل للمخزن بنجاح');
      setSyncDeficitState(null);
      loadData();
    } catch (err) {
      const data = err.response?.data;
      if (syncMode === 'strict' && data?.code === 'INVENTORY_DEFICIT') {
        setSyncDeficitState({
          batch: b,
          message: data.message,
          shortages: data.shortages || [],
        });
      } else {
        toast.error(data?.message || 'تعذر الترحيل للمخزن');
      }
    } finally {
      setSyncingMode('');
    }
  };

  const handleExportExcel = () => {
    const rows = batches.map((b) => ({
      'التاريخ': fmtDate(b.date),
      'اليوم': b.day_name || '',
      'رقم التشغيلة': b.batch_number,
      'الفرن / المشغل': b.furnace_operator || '',
      'إجمالي المدخلات (كجم)': b.total_input_weight,
      'القوالب المنتجة (كجم)': b.ingots_output_weight,
      'المفترض حسب النسب (كجم)': b.expected_output_weight,
      'الفرق (كجم)': b.variance_weight,
      'نسبة الاستخلاص %': b.actual_yield_pct,
      'عدد الخامات': b.items?.length || 0,
      'ملاحظات التحليل': b.analysis_note || b.notes || '',
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'حساب_تشغيل_القوالب');
    XLSX.writeFile(wb, 'حساب_تشغيل_القوالب.xlsx');
  };

  return (
    <div className="page-container" style={{ direction: 'rtl' }}>
      <div className="page-header" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 18 }}>
        <div>
          <h1 className="page-title" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Flame size={26} color="var(--primary)" />
            تشغيل القوالب والمدخلات
          </h1>
          <p className="page-subtitle">متابعة التشغيلات اليومية للأفران، خامات المدخلات ونسب الاستخلاص المتغيرة، القوالب المنتجة، وفروق التحليل</p>
        </div>
        <div className="no-print" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <button className="btn btn-outline btn-sm" onClick={() => setIsImportOpen(true)}>
            <Upload size={16} /> استيراد من إكسيل (.xlsx)
          </button>
          <button className="btn btn-outline btn-sm" onClick={handleExportExcel}>
            <FileSpreadsheet size={16} /> تصدير Excel
          </button>
          <button className="btn btn-outline btn-sm" onClick={() => window.print()}>
            <Printer size={16} /> طباعة
          </button>
          <button className="btn btn-primary" onClick={openAddBatch}>
            <Plus size={18} /> تسجيل تشغيلة جديدة
          </button>
        </div>
      </div>

      {/* KPIs */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 175px), 1fr))', gap: 12, marginBottom: 18 }}>
        <div className="card" style={{ padding: '14px 16px' }}>
          <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>عدد التشغيلات</div>
          <div style={{ fontSize: '1.35rem', fontWeight: 800, color: 'var(--primary)' }}>{summary.batches_count || 0}</div>
        </div>
        <div className="card" style={{ padding: '14px 16px' }}>
          <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>إجمالي المدخلات (كجم)</div>
          <div style={{ fontSize: '1.25rem', fontWeight: 800, color: '#0284C7' }}>{fmt(summary.total_input_weight, 1)}</div>
        </div>
        <div className="card" style={{ padding: '14px 16px' }}>
          <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>القوالب المنتجة (كجم)</div>
          <div style={{ fontSize: '1.25rem', fontWeight: 800, color: '#16A34A' }}>{fmt(summary.total_ingots_output, 1)}</div>
        </div>
        <div className="card" style={{ padding: '14px 16px' }}>
          <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>المخرجات المتوقعة (كجم)</div>
          <div style={{ fontSize: '1.25rem', fontWeight: 800, color: '#7C3AED' }}>{fmt(summary.total_expected_output, 2)}</div>
        </div>
        <div className="card" style={{ padding: '14px 16px', borderRight: `4px solid ${Number(summary.total_variance) >= 0 ? '#16A34A' : '#DC2626'}` }}>
          <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>الفرق (فعلي - متوقع)</div>
          <div style={{ fontSize: '1.25rem', fontWeight: 800, color: Number(summary.total_variance) >= 0 ? '#16A34A' : '#DC2626' }}>
            {Number(summary.total_variance) > 0 ? '+' : ''}{fmt(summary.total_variance, 2)} كجم
          </div>
        </div>
        <div className="card" style={{ padding: '14px 16px' }}>
          <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>متوسط الاستخلاص الفعلي</div>
          <div style={{ fontSize: '1.25rem', fontWeight: 800, color: '#D97706' }}>{fmt(summary.avg_yield_pct, 2)}%</div>
        </div>
      </div>

      {/* Tabs */}
      <div className="no-print" style={{ display: 'flex', gap: 8, marginBottom: 16, flexWrap: 'wrap' }}>
        <button className={`btn ${activeTab === 'batches' ? 'btn-primary' : 'btn-outline'}`} onClick={() => setActiveTab('batches')}>
          <Flame size={16} /> سجل التشغيلات ({summary.batches_count || 0})
        </button>
        <button className={`btn ${activeTab === 'materials' ? 'btn-primary' : 'btn-outline'}`} onClick={() => setActiveTab('materials')}>
          <Layers size={16} /> تحليل استهلاك الخامات ({materialBreakdown.length})
        </button>
      </div>

      {/* Filters */}
      <div className="card no-print" style={{ padding: 14, marginBottom: 14, display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
        <select className="form-input" style={{ width: 'auto', minWidth: 180 }} value={operatorFilter} onChange={(e) => { setOperatorFilter(e.target.value); setPage(1); }}>
          <option value="all">-- كل الأفران / المشغلين --</option>
          {operators.map((op) => <option key={op} value={op}>{op}</option>)}
        </select>
        <input type="date" className="form-input" style={{ width: 'auto' }} value={dateFrom} onChange={(e) => { setDateFrom(e.target.value); setPage(1); }} />
        <span>إلى</span>
        <input type="date" className="form-input" style={{ width: 'auto' }} value={dateTo} onChange={(e) => { setDateTo(e.target.value); setPage(1); }} />
        <div style={{ flex: '1 1 200px', position: 'relative' }}>
          <Search size={15} style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
          <input className="form-input" style={{ paddingRight: 32 }} placeholder="بحث برقم التشغيلة، المشغل، الملاحظات..." value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
        </div>
      </div>

      {activeTab === 'batches' ? (
        <div className="card">
          <div style={{ overflowX: 'auto' }}>
            {loading ? (
              <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-muted)' }}>جاري تحميل التشغيلات...</div>
            ) : batches.length === 0 ? (
              <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-muted)' }}>لا توجد تشغيلات مسجلة بعد — يمكنك الإضافة يدوياً أو استيراد شيت حساب تشغيل القوالب</div>
            ) : (
              <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'right', fontSize: '0.83rem' }}>
                <thead>
                  <tr style={{ background: 'var(--bg)', borderBottom: '2px solid var(--border)' }}>
                    <th style={{ padding: '10px 8px' }}>التاريخ / اليوم</th>
                    <th style={{ padding: '10px 8px' }}>رقم التشغيلة</th>
                    <th style={{ padding: '10px 8px' }}>الفرن / المشغل</th>
                    <th style={{ padding: '10px 8px' }}>تفاصيل الخامات الداخلة</th>
                    <th style={{ padding: '10px 8px' }}>إجمالي المدخلات</th>
                    <th style={{ padding: '10px 8px' }}>القوالب المنتجة</th>
                    <th style={{ padding: '10px 8px' }}>المخرجات المتوقعة</th>
                    <th style={{ padding: '10px 8px' }}>الفرق</th>
                    <th style={{ padding: '10px 8px' }}>الاستخلاص</th>
                    <th className="no-print" style={{ padding: '10px 8px' }}>إجراءات</th>
                  </tr>
                </thead>
                <tbody>
                  {batches.map((b) => (
                    <tr key={b.id} style={{ borderBottom: '1px solid var(--border)' }}>
                      <td style={{ padding: '9px 8px', whiteSpace: 'nowrap' }}>
                        <div style={{ fontWeight: 700 }}>{fmtDate(b.date)}</div>
                        <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>{b.day_name || ''}</div>
                      </td>
                      <td style={{ padding: '9px 8px', fontWeight: 800, color: 'var(--primary)' }}>#{b.batch_number}</td>
                      <td style={{ padding: '9px 8px', fontWeight: 600 }}>
                        {b.furnace_operator || '-'}
                        {b.analysis_note && <div style={{ fontSize: '0.7rem', color: '#D97706' }}>{b.analysis_note}</div>}
                      </td>
                      <td style={{ padding: '9px 8px', fontSize: '0.75rem', maxWidth: 260 }}>
                        {(b.items || []).slice(0, 4).map((it, idx) => (
                          <span key={idx} style={{ display: 'inline-block', background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 6, padding: '1px 6px', margin: '1px 2px' }}>
                            {it.material_name}: <strong>{fmt(it.net_input_weight, 0)}</strong>
                            {it.yield_ratio !== null ? ` (${Number(it.yield_ratio) * 100}%)` : ''}
                          </span>
                        ))}
                        {(b.items || []).length > 4 && (
                          <span style={{ fontSize: '0.72rem', color: 'var(--primary)' }}> +{b.items.length - 4} أخرى</span>
                        )}
                      </td>
                      <td style={{ padding: '9px 8px', fontWeight: 700, color: '#0284C7' }}>{fmt(b.total_input_weight, 1)}</td>
                      <td style={{ padding: '9px 8px', fontWeight: 800, color: '#16A34A' }}>{fmt(b.ingots_output_weight, 1)}</td>
                      <td style={{ padding: '9px 8px', color: '#7C3AED' }}>{fmt(b.expected_output_weight, 2)}</td>
                      <td style={{ padding: '9px 8px', fontWeight: 700, color: Number(b.variance_weight) >= 0 ? '#16A34A' : '#DC2626' }}>
                        {Number(b.variance_weight) > 0 ? '+' : ''}{fmt(b.variance_weight, 2)}
                      </td>
                      <td style={{ padding: '9px 8px', fontWeight: 700 }}>{fmt(b.actual_yield_pct, 1)}%</td>
                      <td className="no-print" style={{ padding: '9px 8px' }}>
                        <div style={{ display: 'flex', gap: 4, alignItems: 'center', flexWrap: 'wrap' }}>
                          {b.synced_to_inventory ? (
                            <span style={{ fontSize: '0.68rem', background: '#DCFCE7', color: '#16A34A', padding: '2px 6px', borderRadius: 99, fontWeight: 700 }}>بالمخزن</span>
                          ) : (
                            <button type="button" className="btn btn-outline btn-sm" style={{ padding: '2px 6px', fontSize: '0.68rem', color: '#0284C7', borderColor: '#BAE6FD' }} onClick={() => handleSyncBatchInventory(b)}>
                              ترحيل للمخزن
                            </button>
                          )}
                          <button className="btn btn-outline btn-sm" style={{ padding: '4px 7px' }} title="عرض التفاصيل" onClick={() => setViewingBatch(b)}><Eye size={14} /></button>
                          <button className="btn btn-outline btn-sm" style={{ padding: '4px 7px' }} title="تعديل" onClick={() => openEditBatch(b)}><Edit size={14} /></button>
                          <button className="btn btn-outline btn-sm" style={{ padding: '4px 7px', color: '#DC2626' }} title="حذف" onClick={() => setDeleteTarget(b)}><Trash2 size={14} /></button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          {pagination.totalPages > 1 && (
            <div className="no-print" style={{ padding: 12, borderTop: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.82rem' }}>
              <span>صفحة {pagination.page} من {pagination.totalPages}</span>
              <div style={{ display: 'flex', gap: 6 }}>
                <button className="btn btn-outline btn-sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>السابق</button>
                <button className="btn btn-outline btn-sm" disabled={page >= pagination.totalPages} onClick={() => setPage((p) => p + 1)}>التالي</button>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="card">
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'right', fontSize: '0.86rem' }}>
              <thead>
                <tr style={{ background: 'var(--bg)', borderBottom: '2px solid var(--border)' }}>
                  <th style={{ padding: '11px 12px' }}>#</th>
                  <th style={{ padding: '11px 12px' }}>الخامة / الصنف</th>
                  <th style={{ padding: '11px 12px' }}>صافي المدخل للتشغيل (كجم)</th>
                  <th style={{ padding: '11px 12px' }}>المخرجات المتوقعة (كجم)</th>
                  <th style={{ padding: '11px 12px' }}>نسبة المشاركة من الإجمالي</th>
                </tr>
              </thead>
              <tbody>
                {materialBreakdown.map((m, idx) => (
                  <tr key={m.material_name} style={{ borderBottom: '1px solid var(--border)' }}>
                    <td style={{ padding: '10px 12px' }}>{idx + 1}</td>
                    <td style={{ padding: '10px 12px', fontWeight: 700 }}>{m.material_name}</td>
                    <td style={{ padding: '10px 12px', fontWeight: 700, color: '#0284C7' }}>{fmt(m.total_net_weight, 1)}</td>
                    <td style={{ padding: '10px 12px', color: '#7C3AED' }}>{fmt(m.total_expected_output, 2)}</td>
                    <td style={{ padding: '10px 12px' }}>
                      {summary.total_input_weight > 0 ? `${fmt((m.total_net_weight / summary.total_input_weight) * 100, 2)}%` : '0%'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ADD / EDIT BATCH MODAL */}
      <Modal isOpen={isBatchModalOpen} onClose={() => setIsBatchModalOpen(false)} title={editingBatch ? `تعديل التشغيلة #${editingBatch.batch_number}` : 'تسجيل تشغيلة تشغيل قوالب'} maxWidth="780px">
        <form onSubmit={handleSaveBatch} style={{ display: 'grid', gap: 12 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10 }}>
            <div>
              <label className="form-label">رقم التشغيلة *</label>
              <input className="form-input" required placeholder="مثال: 40" value={batchForm.batch_number} onChange={(e) => setBatchForm({ ...batchForm, batch_number: e.target.value })} />
            </div>
            <div>
              <label className="form-label">التاريخ *</label>
              <input type="date" className="form-input" required value={batchForm.date} onChange={(e) => setBatchForm({ ...batchForm, date: e.target.value })} />
            </div>
            <div>
              <label className="form-label">اليوم</label>
              <input className="form-input" placeholder="مثال: الخميس" value={batchForm.day_name} onChange={(e) => setBatchForm({ ...batchForm, day_name: e.target.value })} />
            </div>
            <div>
              <label className="form-label">الفرن / المشغل</label>
              <input className="form-input" placeholder="حسام / احمد عبد الله" value={batchForm.furnace_operator} onChange={(e) => setBatchForm({ ...batchForm, furnace_operator: e.target.value })} />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
            <div>
              <label className="form-label">القوالب المنتجة فعلياً (كجم) *</label>
              <input type="number" step="0.01" className="form-input" required placeholder="0" value={batchForm.ingots_output_weight} onChange={(e) => setBatchForm({ ...batchForm, ingots_output_weight: e.target.value })} />
            </div>
            <div>
              <label className="form-label">حالة التحليل</label>
              <input className="form-input" placeholder="مثال: بتحليل / بدون تحليل" value={batchForm.analysis_note} onChange={(e) => setBatchForm({ ...batchForm, analysis_note: e.target.value })} />
            </div>
            <div>
              <label className="form-label">ملاحظات</label>
              <input className="form-input" value={batchForm.notes} onChange={(e) => setBatchForm({ ...batchForm, notes: e.target.value })} />
            </div>
          </div>

          <div style={{ border: '1px solid var(--border)', borderRadius: 8, padding: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <strong style={{ fontSize: '0.86rem' }}>مدخلات التشغيلة والنسب (تُحدد يدوياً لكل تشغيلة بدون قيم افتراضية)</strong>
              <button type="button" className="btn btn-outline btn-sm" onClick={addItemRow}><Plus size={14} /> إضافة خامة</button>
            </div>
            <div style={{ display: 'grid', gap: 6, maxHeight: 250, overflowY: 'auto' }}>
              {batchForm.items.map((it, idx) => (
                <div key={idx} style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr 1fr auto', gap: 6, alignItems: 'center' }}>
                  <input
                    list="factory-prod-materials-list"
                    className="form-input"
                    placeholder="اختر أو اكتب الصنف..."
                    value={it.material_name}
                    onChange={(e) => updateItemRow(idx, 'material_name', e.target.value)}
                  />
                  <input
                    type="number"
                    step="0.01"
                    className="form-input"
                    placeholder="المستلم كجم"
                    value={it.received_weight}
                    onChange={(e) => updateItemRow(idx, 'received_weight', e.target.value)}
                  />
                  <input
                    type="number"
                    step="0.01"
                    className="form-input"
                    placeholder="المرتجع كجم"
                    value={it.returned_weight}
                    onChange={(e) => updateItemRow(idx, 'returned_weight', e.target.value)}
                  />
                  <input
                    type="number"
                    step="0.0001"
                    className="form-input"
                    placeholder="النسبة (اختياري مثل 0.96)"
                    value={it.yield_ratio}
                    onChange={(e) => updateItemRow(idx, 'yield_ratio', e.target.value)}
                  />
                  <button type="button" className="btn btn-outline btn-sm" style={{ color: '#DC2626', padding: '6px 8px' }} onClick={() => removeItemRow(idx)} disabled={batchForm.items.length === 1}>
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </div>
            <datalist id="factory-prod-materials-list">
              {materials.map((m) => <option key={m.id} value={m.name} />)}
            </datalist>
          </div>

          <div style={{ padding: '10px 14px', borderRadius: 8, background: 'var(--bg)', display: 'flex', flexWrap: 'wrap', gap: 18, fontSize: '0.84rem' }}>
            <span><strong>صافي المدخلات:</strong> {fmt(liveCalc.totalIn, 1)} كجم</span>
            <span><strong>المفترض:</strong> {fmt(liveCalc.totalExp, 2)} كجم</span>
            <span><strong>الفرق:</strong> <strong style={{ color: liveCalc.variance >= 0 ? '#16A34A' : '#DC2626' }}>{fmt(liveCalc.variance, 2)} كجم</strong></span>
            <span><strong>نسبة الاستخلاص:</strong> {fmt(liveCalc.yieldPct, 2)}%</span>
          </div>

          {!editingBatch && (
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: '0.84rem', color: '#065F46', fontWeight: 700 }}>
              <input type="checkbox" checked={!!batchForm.sync_to_inventory} onChange={(e) => setBatchForm({ ...batchForm, sync_to_inventory: e.target.checked })} />
              خصم الخامات المدخلة من المخزن وإضافة القوالب المنتجة للمخزن تلقائياً
            </label>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn btn-outline" onClick={() => setIsBatchModalOpen(false)}>إلغاء</button>
            <button type="submit" className="btn btn-primary" disabled={submitting}>{submitting ? 'جاري الحفظ...' : 'حفظ التشغيلة'}</button>
          </div>
        </form>
      </Modal>

      {/* VIEW BATCH DETAIL MODAL */}
      <Modal isOpen={!!viewingBatch} onClose={() => setViewingBatch(null)} title={`تفاصيل التشغيلة #${viewingBatch?.batch_number || ''}`} maxWidth="650px">
        {viewingBatch && (
          <div style={{ display: 'grid', gap: 12 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, fontSize: '0.86rem', padding: 10, background: 'var(--bg)', borderRadius: 8 }}>
              <span><strong>التاريخ:</strong> {fmtDate(viewingBatch.date)} ({viewingBatch.day_name || '-'})</span>
              <span><strong>الفرن:</strong> {viewingBatch.furnace_operator || '-'}</span>
              <span><strong>إجمالي المدخل:</strong> {fmt(viewingBatch.total_input_weight, 1)} كجم</span>
              <span><strong>القوالب المنتجة:</strong> {fmt(viewingBatch.ingots_output_weight, 1)} كجم</span>
              <span style={{ color: '#7C3AED' }}><strong>المخرجات المتوقعة:</strong> {fmt(viewingBatch.expected_output_weight, 2)} كجم</span>
              <span style={{ color: Number(viewingBatch.variance_weight) >= 0 ? '#16A34A' : '#DC2626' }}>
                <strong>الفرق:</strong> {Number(viewingBatch.variance_weight) > 0 ? '+' : ''}{fmt(viewingBatch.variance_weight, 2)} كجم
              </span>
            </div>
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'right', fontSize: '0.84rem' }}>
              <thead>
                <tr style={{ background: 'var(--bg)', borderBottom: '1px solid var(--border)' }}>
                  <th style={{ padding: 8 }}>الخامة</th>
                  <th style={{ padding: 8 }}>المستلم</th>
                  <th style={{ padding: 8 }}>المرتجع</th>
                  <th style={{ padding: 8 }}>صافي الداخل</th>
                  <th style={{ padding: 8 }}>النسبة المدخلة</th>
                  <th style={{ padding: 8 }}>المخرجات المتوقعة</th>
                </tr>
              </thead>
              <tbody>
                {(viewingBatch.items || []).map((it, idx) => (
                  <tr key={idx} style={{ borderBottom: '1px solid var(--border)' }}>
                    <td style={{ padding: 8, fontWeight: 700 }}>{it.material_name}</td>
                    <td style={{ padding: 8 }}>{fmt(it.received_weight, 1)}</td>
                    <td style={{ padding: 8 }}>{fmt(it.returned_weight, 1)}</td>
                    <td style={{ padding: 8, fontWeight: 700 }}>{fmt(it.net_input_weight, 1)}</td>
                    <td style={{ padding: 8 }}>{it.yield_ratio !== null ? `${Number((Number(it.yield_ratio) * 100).toFixed(2))}%` : 'بدون تحليل'}</td>
                    <td style={{ padding: 8, fontWeight: 700, color: '#7C3AED' }}>{fmt(it.expected_output_weight, 2)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr style={{ background: 'var(--bg)', borderTop: '2px solid var(--border)', fontWeight: 800 }}>
                  <td style={{ padding: 8 }}>الإجمالي</td>
                  <td style={{ padding: 8 }}>{fmt((viewingBatch.items || []).reduce((s, it) => s + Number(it.received_weight || 0), 0), 1)}</td>
                  <td style={{ padding: 8 }}>{fmt((viewingBatch.items || []).reduce((s, it) => s + Number(it.returned_weight || 0), 0), 1)}</td>
                  <td style={{ padding: 8 }}>{fmt((viewingBatch.items || []).reduce((s, it) => s + Number(it.net_input_weight || 0), 0), 1)}</td>
                  <td style={{ padding: 8 }}>—</td>
                  <td style={{ padding: 8, color: '#7C3AED' }}>{fmt(viewingBatch.expected_output_weight, 2)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </Modal>

      <FactoryProductionImportModal isOpen={isImportOpen} onClose={() => setIsImportOpen(false)} onSuccess={loadData} />

      {/* Sync Inventory Deficit Options Modal */}
      <Modal
        isOpen={!!syncDeficitState}
        onClose={() => !syncingMode && setSyncDeficitState(null)}
        title={`عجز أرصدة خامات التشغيلة #${syncDeficitState?.batch?.batch_number || ''}`}
        maxWidth="620px"
      >
        {syncDeficitState && (
          <div style={{ display: 'grid', gap: 14 }}>
            <div style={{ padding: 12, borderRadius: 10, background: '#FFFBEB', border: '1px solid #FDE68A', color: '#92400E', fontSize: '0.86rem', lineHeight: 1.7 }}>
              <strong>سبب عدم الترحيل التلقائي:</strong> الأرصدة المتاحة حالياً في المخزن لا تكفي لخصم كامل خامات هذه التشغيلة (غالباً لأنها تشغيلة سابقة مستوردة من الإكسيل أو لم تُسجل فواتير شراء الخامات بالمخزن بعد).
            </div>

            {syncDeficitState.shortages?.length > 0 && (
              <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'right', fontSize: '0.84rem' }}>
                <thead>
                  <tr style={{ background: 'var(--bg)', borderBottom: '1px solid var(--border)' }}>
                    <th style={{ padding: 8 }}>الخامة</th>
                    <th style={{ padding: 8 }}>المتاح بالمخزن</th>
                    <th style={{ padding: 8 }}>المطلوب للتشغيلة</th>
                    <th style={{ padding: 8 }}>العجز</th>
                  </tr>
                </thead>
                <tbody>
                  {syncDeficitState.shortages.map((sh, i) => (
                    <tr key={i} style={{ borderBottom: '1px solid var(--border)' }}>
                      <td style={{ padding: 8, fontWeight: 700 }}>{sh.material_name}</td>
                      <td style={{ padding: 8, color: '#0284C7' }}>{sh.missing ? 'غير معرّف (0)' : `${fmt(sh.available_weight, 1)} كجم`}</td>
                      <td style={{ padding: 8, fontWeight: 700 }}>{fmt(sh.required_weight, 1)} كجم</td>
                      <td style={{ padding: 8, fontWeight: 800, color: '#DC2626' }}>-{fmt(Math.max(0, sh.required_weight - sh.available_weight), 1)} كجم</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            <div style={{ display: 'grid', gap: 8 }}>
              <button
                type="button"
                className="btn btn-primary"
                disabled={!!syncingMode}
                onClick={() => handleSyncBatchInventory(syncDeficitState.batch, 'output_only')}
              >
                {syncingMode === 'output_only'
                  ? 'جاري الترحيل...'
                  : `ترحيل القوالب المنتجة فقط (${fmt(syncDeficitState.batch.ingots_output_weight, 1)} كجم) — الأنسب للتشغيلات السابقة`}
              </button>
              <button
                type="button"
                className="btn btn-outline"
                disabled={!!syncingMode}
                onClick={() => handleSyncBatchInventory(syncDeficitState.batch, 'allow_deficit')}
                style={{ borderColor: '#F59E0B', color: '#B45309' }}
              >
                {syncingMode === 'allow_deficit'
                  ? 'جاري الترحيل...'
                  : 'ترحيل كامل مع خصم الخامات (تسجيل العجز بالمخزن لحين التوريد)'}
              </button>
              <button type="button" className="btn btn-outline" disabled={!!syncingMode} onClick={() => setSyncDeficitState(null)}>
                إلغاء (سأضيف أرصدة الخامات بالمخزن أولاً)
              </button>
            </div>
          </div>
        )}
      </Modal>

      <ConfirmModal
        isOpen={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDeleteBatch}
        title="تأكيد حذف التشغيلة"
        message={`هل أنت متأكد من حذف التشغيلة رقم "${deleteTarget?.batch_number}"؟`}
      />
    </div>
  );
};

export default FactoryProductionPage;
