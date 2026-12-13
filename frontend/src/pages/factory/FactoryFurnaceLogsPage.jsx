import { useState, useEffect, useCallback } from 'react';
import {
  Warehouse, Plus, Upload, FileSpreadsheet, Printer, Search, Trash2, Edit, RotateCcw, ArrowRightLeft
} from 'lucide-react';
import toast from 'react-hot-toast';
import { format } from 'date-fns';
import * as XLSX from 'xlsx';
import { factoryProductionService } from '../../services/factoryProduction.service';
import FactoryProductionImportModal from '../../components/factory/FactoryProductionImportModal';
import Modal from '../../components/common/Modal';
import ConfirmModal from '../../components/common/ConfirmModal';

const fmt = (n, d = 1) => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const fmtDate = (d) => {
  if (!d) return '-';
  try { return format(new Date(d), 'yyyy/MM/dd'); } catch { return String(d).slice(0, 10); }
};

const LOG_TYPES = {
  entry: { label: 'دخول / استلام لصالة التشغيل', bg: '#E0F2FE', color: '#0284C7' },
  consumed: { label: 'خروج / تشغيل داخل الفرن', bg: '#DCFCE7', color: '#16A34A' },
  return: { label: 'مرتجع من الفرن', bg: '#FEE2E2', color: '#DC2626' },
};

const FactoryFurnaceLogsPage = () => {
  const [activeTab, setActiveTab] = useState('logs'); // 'logs' | 'floor_stock'
  const [logs, setLogs] = useState([]);
  const [logSummary, setLogSummary] = useState({});
  const [furnaces, setFurnaces] = useState([]);
  const [materials, setMaterials] = useState([]);
  const [matSummary, setMatSummary] = useState({});
  const [loading, setLoading] = useState(true);

  // Filters
  const [logType, setLogType] = useState('all');
  const [furnaceFilter, setFurnaceFilter] = useState('all');
  const [search, setSearch] = useState('');

  // Modals
  const [isLogModalOpen, setIsLogModalOpen] = useState(false);
  const [logForm, setLogForm] = useState({
    date: format(new Date(), 'yyyy-MM-dd'),
    batch_number: '',
    furnace_name: 'صالة التشغيل',
    log_type: 'entry',
    ingots_count: '',
    notes: '',
    rows: [{ name: '', weight: '' }],
  });
  const [isMatModalOpen, setIsMatModalOpen] = useState(false);
  const [editingMat, setEditingMat] = useState(null);
  const [matForm, setMatForm] = useState({ name: '', floor_balance: '', notes: '' });
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [lRes, mRes] = await Promise.all([
        factoryProductionService.getFloorLogs({ log_type: logType, furnace_name: furnaceFilter, search }),
        factoryProductionService.getMaterials(),
      ]);
      if (lRes.success) {
        setLogs(lRes.data.records || []);
        setLogSummary(lRes.data.summary || {});
        setFurnaces(lRes.data.furnaces || []);
      }
      if (mRes.success) {
        setMaterials(mRes.data.materials || []);
        setMatSummary(mRes.data.summary || {});
      }
    } catch {
      toast.error('تعذر تحميل بيانات صالة الأفران');
    } finally {
      setLoading(false);
    }
  }, [logType, furnaceFilter, search]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleSaveLog = async (e) => {
    e.preventDefault();
    const materials_json = {};
    for (const r of logForm.rows) {
      if (String(r.name || '').trim() && Number(r.weight || 0) !== 0) {
        materials_json[String(r.name).trim()] = Number(r.weight);
      }
    }
    setSubmitting(true);
    try {
      await factoryProductionService.createFloorLog({
        date: logForm.date,
        batch_number: logForm.batch_number,
        furnace_name: logForm.furnace_name,
        log_type: logForm.log_type,
        materials_json,
        ingots_count: logForm.ingots_count,
        notes: logForm.notes,
      });
      toast.success('تم تسجيل حركة صالة الأفران بنجاح');
      setIsLogModalOpen(false);
      loadData();
    } catch (err) {
      toast.error(err.response?.data?.message || 'تعذر الحفظ');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveMat = async (e) => {
    e.preventDefault();
    if (!matForm.name.trim()) return toast.error('اسم الصنف مطلوب');
    setSubmitting(true);
    try {
      if (editingMat) {
        await factoryProductionService.updateMaterial(editingMat.id, matForm);
        toast.success('تم تحديث رصيد الأرضية');
      } else {
        await factoryProductionService.upsertMaterial(matForm);
        toast.success('تم إضافة الصنف / الرصيد');
      }
      setIsMatModalOpen(false);
      loadData();
    } catch {
      toast.error('تعذر الحفظ');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      if (deleteTarget.type === 'log') await factoryProductionService.deleteFloorLog(deleteTarget.id);
      else await factoryProductionService.deleteMaterial(deleteTarget.id);
      toast.success('تم الحذف بنجاح');
      setDeleteTarget(null);
      loadData();
    } catch {
      toast.error('تعذر الحذف');
    }
  };

  const handleExportExcel = () => {
    if (activeTab === 'logs') {
      const rows = logs.map((l) => ({
        'التاريخ': fmtDate(l.date),
        'رقم التشغيلة': l.batch_number || '',
        'الفرن / الموقع': l.furnace_name || '',
        'نوع الحركة': LOG_TYPES[l.log_type]?.label || l.log_type,
        'الأصناف': Object.entries(l.materials_json || {}).map(([k, v]) => `${k}: ${v}`).join(' | '),
        'الإجمالي (كجم)': l.total_weight,
        'عدد القوالب': l.ingots_count || 0,
        'ملاحظات': l.notes || '',
      }));
      const ws = XLSX.utils.json_to_sheet(rows);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'حركة_صالة_الافران');
      XLSX.writeFile(wb, 'حركة_صالة_الافران_والمرتجعات.xlsx');
    } else {
      const rows = materials.map((m) => ({
        'الصنف': m.name,
        'رصيد أرضية الأفران (كجم)': m.floor_balance,
        'إجمالي المستهلك بالتشغيلات (كجم)': m.total_used_weight,
        'ملاحظات': m.notes || '',
      }));
      const ws = XLSX.utils.json_to_sheet(rows);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'رصيد_ارضية_الافران');
      XLSX.writeFile(wb, 'رصيد_ارضية_الافران.xlsx');
    }
  };

  return (
    <div className="page-container" style={{ direction: 'rtl' }}>
      <div className="page-header" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 18 }}>
        <div>
          <h1 className="page-title" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Warehouse size={26} color="var(--primary)" />
            صالة الأفران والمرتجعات
          </h1>
          <p className="page-subtitle">متابعة استلام الخامات بصالة التشغيل، الداخل للأفران، المرتجعات من الأفران، ورصيد أرضية الأفران الحالي</p>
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
          {activeTab === 'logs' ? (
            <button className="btn btn-primary" onClick={() => setIsLogModalOpen(true)}>
              <Plus size={18} /> تسجيل حركة صالة أفران
            </button>
          ) : (
            <button className="btn btn-primary" onClick={() => { setEditingMat(null); setMatForm({ name: '', floor_balance: '', notes: '' }); setIsMatModalOpen(true); }}>
              <Plus size={18} /> إضافة صنف / رصيد أرضية
            </button>
          )}
        </div>
      </div>

      {/* KPIs */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 190px), 1fr))', gap: 12, marginBottom: 18 }}>
        <div className="card" style={{ padding: '14px 16px' }}>
          <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>إجمالي دخول / استلام صالة التشغيل</div>
          <div style={{ fontSize: '1.3rem', fontWeight: 800, color: '#0284C7' }}>{fmt(logSummary.total_entry_weight)} كجم</div>
        </div>
        <div className="card" style={{ padding: '14px 16px' }}>
          <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>إجمالي تشغيل / خروج للفرن</div>
          <div style={{ fontSize: '1.3rem', fontWeight: 800, color: '#16A34A' }}>{fmt(logSummary.total_consumed_weight)} كجم</div>
        </div>
        <div className="card" style={{ padding: '14px 16px' }}>
          <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>إجمالي المرتجعات من الأفران</div>
          <div style={{ fontSize: '1.3rem', fontWeight: 800, color: '#DC2626' }}>{fmt(logSummary.total_return_weight)} كجم</div>
        </div>
        <div className="card" style={{ padding: '14px 16px', borderRight: '4px solid #D97706' }}>
          <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>الموجود رصيد بأرضية الأفران</div>
          <div style={{ fontSize: '1.3rem', fontWeight: 800, color: '#D97706' }}>{fmt(matSummary.total_floor_balance)} كجم</div>
        </div>
      </div>

      {/* Tabs */}
      <div className="no-print" style={{ display: 'flex', gap: 8, marginBottom: 16, flexWrap: 'wrap' }}>
        <button className={`btn ${activeTab === 'logs' ? 'btn-primary' : 'btn-outline'}`} onClick={() => setActiveTab('logs')}>
          <ArrowRightLeft size={16} /> حركة الصالة والمرتجعات ({logs.length})
        </button>
        <button className={`btn ${activeTab === 'floor_stock' ? 'btn-primary' : 'btn-outline'}`} onClick={() => setActiveTab('floor_stock')}>
          <RotateCcw size={16} /> رصيد أرضية الأفران والأصناف ({materials.length})
        </button>
      </div>

      {activeTab === 'logs' ? (
        <>
          <div className="card no-print" style={{ padding: 14, marginBottom: 14, display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
            <select className="form-input" style={{ width: 'auto' }} value={logType} onChange={(e) => setLogType(e.target.value)}>
              <option value="all">كل الحركات</option>
              {Object.entries(LOG_TYPES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            </select>
            <select className="form-input" style={{ width: 'auto' }} value={furnaceFilter} onChange={(e) => setFurnaceFilter(e.target.value)}>
              <option value="all">كل الأفران / المواقع</option>
              {furnaces.map((f) => <option key={f} value={f}>{f}</option>)}
            </select>
            <div style={{ flex: '1 1 200px', position: 'relative' }}>
              <Search size={15} style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
              <input className="form-input" style={{ paddingRight: 32 }} placeholder="بحث برقم التشغيلة، الصنف، الملاحظات..." value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
          </div>

          <div className="card">
            <div style={{ overflowX: 'auto' }}>
              {loading ? (
                <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-muted)' }}>جاري التحميل...</div>
              ) : logs.length === 0 ? (
                <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-muted)' }}>لا توجد حركات مسجلة</div>
              ) : (
                <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'right', fontSize: '0.83rem' }}>
                  <thead>
                    <tr style={{ background: 'var(--bg)', borderBottom: '2px solid var(--border)' }}>
                      <th style={{ padding: '10px 8px' }}>التاريخ</th>
                      <th style={{ padding: '10px 8px' }}>التشغيلة</th>
                      <th style={{ padding: '10px 8px' }}>الفرن / الصالة</th>
                      <th style={{ padding: '10px 8px' }}>النوع</th>
                      <th style={{ padding: '10px 8px' }}>تفاصيل الخامات (كجم)</th>
                      <th style={{ padding: '10px 8px' }}>الإجمالي</th>
                      <th style={{ padding: '10px 8px' }}>ملاحظات</th>
                      <th className="no-print" style={{ padding: '10px 8px' }}>حذف</th>
                    </tr>
                  </thead>
                  <tbody>
                    {logs.map((l) => {
                      const lt = LOG_TYPES[l.log_type] || LOG_TYPES.entry;
                      return (
                        <tr key={l.id} style={{ borderBottom: '1px solid var(--border)' }}>
                          <td style={{ padding: '9px 8px', whiteSpace: 'nowrap' }}>{fmtDate(l.date)}</td>
                          <td style={{ padding: '9px 8px', fontWeight: 700 }}>{l.batch_number ? `#${l.batch_number}` : '-'}</td>
                          <td style={{ padding: '9px 8px', fontWeight: 600 }}>{l.furnace_name || '-'}</td>
                          <td style={{ padding: '9px 8px' }}>
                            <span style={{ background: lt.bg, color: lt.color, padding: '2px 8px', borderRadius: 99, fontSize: '0.72rem', fontWeight: 700 }}>{lt.label}</span>
                          </td>
                          <td style={{ padding: '9px 8px', fontSize: '0.75rem', maxWidth: 320 }}>
                            {Object.entries(l.materials_json || {}).map(([k, v]) => (
                              <span key={k} style={{ display: 'inline-block', background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 6, padding: '1px 6px', margin: '1px 2px' }}>
                                {k}: <strong>{fmt(v, 0)}</strong>
                              </span>
                            ))}
                          </td>
                          <td style={{ padding: '9px 8px', fontWeight: 800, color: lt.color }}>{fmt(l.total_weight)} كجم</td>
                          <td style={{ padding: '9px 8px', fontSize: '0.76rem' }}>{l.notes || '-'}</td>
                          <td className="no-print" style={{ padding: '9px 8px' }}>
                            <button className="btn btn-outline btn-sm" style={{ padding: '3px 6px', color: '#DC2626' }} onClick={() => setDeleteTarget({ type: 'log', id: l.id, label: `حركة ${fmtDate(l.date)}` })}>
                              <Trash2 size={13} />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </>
      ) : (
        <div className="card">
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'right', fontSize: '0.85rem' }}>
              <thead>
                <tr style={{ background: 'var(--bg)', borderBottom: '2px solid var(--border)' }}>
                  <th style={{ padding: '11px 12px' }}>#</th>
                  <th style={{ padding: '11px 12px' }}>الصنف / الخامة</th>
                  <th style={{ padding: '11px 12px' }}>رصيد بأرضية الأفران (كجم)</th>
                  <th style={{ padding: '11px 12px' }}>إجمالي المستهلك بالتشغيلات</th>
                  <th style={{ padding: '11px 12px' }}>ملاحظات</th>
                  <th className="no-print" style={{ padding: '11px 12px' }}>إجراءات</th>
                </tr>
              </thead>
              <tbody>
                {materials.map((m, idx) => (
                  <tr key={m.id} style={{ borderBottom: '1px solid var(--border)' }}>
                    <td style={{ padding: '10px 12px' }}>{idx + 1}</td>
                    <td style={{ padding: '10px 12px', fontWeight: 700 }}>{m.name}</td>
                    <td style={{ padding: '10px 12px', fontWeight: 800, color: Number(m.floor_balance) > 0 ? '#D97706' : 'var(--text-muted)' }}>
                      {fmt(m.floor_balance)} كجم
                    </td>
                    <td style={{ padding: '10px 12px', color: '#0284C7', fontWeight: 600 }}>{fmt(m.total_used_weight)} كجم</td>
                    <td style={{ padding: '10px 12px', fontSize: '0.78rem' }}>{m.notes || '-'}</td>
                    <td className="no-print" style={{ padding: '10px 12px' }}>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button className="btn btn-outline btn-sm" style={{ padding: '4px 7px' }} onClick={() => { setEditingMat(m); setMatForm({ name: m.name, floor_balance: m.floor_balance, notes: m.notes || '' }); setIsMatModalOpen(true); }}><Edit size={14} /></button>
                        <button className="btn btn-outline btn-sm" style={{ padding: '4px 7px', color: '#DC2626' }} onClick={() => setDeleteTarget({ type: 'mat', id: m.id, label: m.name })}><Trash2 size={14} /></button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ADD LOG MODAL */}
      <Modal isOpen={isLogModalOpen} onClose={() => setIsLogModalOpen(false)} title="تسجيل حركة صالة الأفران والمرتجعات" maxWidth="620px">
        <form onSubmit={handleSaveLog} style={{ display: 'grid', gap: 12 }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
            <div>
              <label className="form-label">التاريخ *</label>
              <input type="date" className="form-input" required value={logForm.date} onChange={(e) => setLogForm({ ...logForm, date: e.target.value })} />
            </div>
            <div>
              <label className="form-label">نوع الحركة *</label>
              <select className="form-input" value={logForm.log_type} onChange={(e) => setLogForm({ ...logForm, log_type: e.target.value })}>
                {Object.entries(LOG_TYPES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
              </select>
            </div>
            <div>
              <label className="form-label">رقم التشغيلة</label>
              <input className="form-input" value={logForm.batch_number} onChange={(e) => setLogForm({ ...logForm, batch_number: e.target.value })} />
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div>
              <label className="form-label">الفرن / الموقع</label>
              <input className="form-input" value={logForm.furnace_name} onChange={(e) => setLogForm({ ...logForm, furnace_name: e.target.value })} />
            </div>
            <div>
              <label className="form-label">ملاحظات</label>
              <input className="form-input" value={logForm.notes} onChange={(e) => setLogForm({ ...logForm, notes: e.target.value })} />
            </div>
          </div>
          <div style={{ border: '1px solid var(--border)', borderRadius: 8, padding: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
              <strong style={{ fontSize: '0.84rem' }}>الأصناف والأوزان</strong>
              <button type="button" className="btn btn-outline btn-sm" onClick={() => setLogForm((p) => ({ ...p, rows: [...p.rows, { name: '', weight: '' }] }))}><Plus size={14} /> صنف</button>
            </div>
            {logForm.rows.map((r, idx) => (
              <div key={idx} style={{ display: 'grid', gridTemplateColumns: '2fr 1fr auto', gap: 6, marginBottom: 6 }}>
                <input list="floor-mat-list" className="form-input" placeholder="الصنف..." value={r.name} onChange={(e) => {
                  const next = [...logForm.rows]; next[idx].name = e.target.value; setLogForm({ ...logForm, rows: next });
                }} />
                <input type="number" step="0.01" className="form-input" placeholder="الوزن كجم" value={r.weight} onChange={(e) => {
                  const next = [...logForm.rows]; next[idx].weight = e.target.value; setLogForm({ ...logForm, rows: next });
                }} />
                <button type="button" className="btn btn-outline btn-sm" disabled={logForm.rows.length === 1} onClick={() => setLogForm((p) => ({ ...p, rows: p.rows.filter((_, i) => i !== idx) }))}><Trash2 size={14} /></button>
              </div>
            ))}
            <datalist id="floor-mat-list">{materials.map((m) => <option key={m.id} value={m.name} />)}</datalist>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn btn-outline" onClick={() => setIsLogModalOpen(false)}>إلغاء</button>
            <button type="submit" className="btn btn-primary" disabled={submitting}>{submitting ? 'جاري الحفظ...' : 'حفظ'}</button>
          </div>
        </form>
      </Modal>

      {/* ADD / EDIT MATERIAL FLOOR STOCK */}
      <Modal isOpen={isMatModalOpen} onClose={() => setIsMatModalOpen(false)} title={editingMat ? 'تعديل رصيد أرضية الأفران' : 'إضافة صنف / رصيد بأرضية الأفران'} maxWidth="460px">
        <form onSubmit={handleSaveMat} style={{ display: 'grid', gap: 12 }}>
          <div>
            <label className="form-label">اسم الصنف *</label>
            <input className="form-input" required value={matForm.name} onChange={(e) => setMatForm({ ...matForm, name: e.target.value })} />
          </div>
          <div>
            <label className="form-label">الرصيد الموجود بأرضية الأفران (كجم)</label>
            <input type="number" step="0.01" className="form-input" value={matForm.floor_balance} onChange={(e) => setMatForm({ ...matForm, floor_balance: e.target.value })} />
          </div>
          <div>
            <label className="form-label">ملاحظات</label>
            <input className="form-input" value={matForm.notes} onChange={(e) => setMatForm({ ...matForm, notes: e.target.value })} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn btn-outline" onClick={() => setIsMatModalOpen(false)}>إلغاء</button>
            <button type="submit" className="btn btn-primary" disabled={submitting}>{submitting ? 'جاري الحفظ...' : 'حفظ'}</button>
          </div>
        </form>
      </Modal>

      <FactoryProductionImportModal isOpen={isImportOpen} onClose={() => setIsImportOpen(false)} onSuccess={loadData} />

      <ConfirmModal
        isOpen={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
        title="تأكيد الحذف"
        message={`هل أنت متأكد من حذف "${deleteTarget?.label}"؟`}
      />
    </div>
  );
};

export default FactoryFurnaceLogsPage;
