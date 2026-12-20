import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Fuel, Users, Plus, Upload, FileSpreadsheet, Printer, Search, Trash2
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

const ARABIC_DAYS = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const getArabicDayName = (isoDate) => {
  if (!isoDate) return '';
  const dt = new Date(`${String(isoDate).slice(0, 10)}T12:00:00`);
  return isNaN(dt.getTime()) ? '' : ARABIC_DAYS[dt.getDay()];
};

const createInitialWageForm = () => {
  const today = format(new Date(), 'yyyy-MM-dd');
  return {
    furnace_name: '',
    period_title: '',
    date: today,
    day_name: getArabicDayName(today),
    batch_number: '',
    row_type: 'production',
    production_qty: '',
    unit_rate: '',
    bazzaz_qty: '',
    bazzaz_ratio: '',
    bazzaz_labor_cost: '',
    material_labor_cost_manual: '',
    advance_amount: '',
    notes: '',
    sync_to_expense: false,
  };
};

const WAGE_TYPES = {
  production: { label: 'إنتاج تشغيلة', bg: '#E0F2FE', color: '#0284C7' },
  advance: { label: 'سلفة', bg: '#FEF3C7', color: '#D97706' },
  settlement: { label: 'تصفية أجور', bg: '#DCFCE7', color: '#16A34A' },
};

const FactoryFurnaceWagesFuelPage = () => {
  const [activeTab, setActiveTab] = useState('wages'); // 'wages' | 'diesel'
  const [wages, setWages] = useState([]);
  const [wageSummary, setWageSummary] = useState({});
  const [furnaces, setFurnaces] = useState([]);
  const [periods, setPeriods] = useState([]);

  const [diesel, setDiesel] = useState([]);
  const [dieselSummary, setDieselSummary] = useState({});
  const [loading, setLoading] = useState(true);

  // Filters
  const [furnaceFilter, setFurnaceFilter] = useState('all');
  const [periodFilter, setPeriodFilter] = useState('all');
  const [search, setSearch] = useState('');

  // Modals
  const [isWageModalOpen, setIsWageModalOpen] = useState(false);
  const [wageForm, setWageForm] = useState(createInitialWageForm);
  const [isDieselModalOpen, setIsDieselModalOpen] = useState(false);
  const [dieselForm, setDieselForm] = useState({
    date: format(new Date(), 'yyyy-MM-dd'),
    total_liters: '',
    clark_cars_liters: '',
    unit_price: '',
    total_cost: '',
    notes: '',
    sync_to_expense: false,
  });
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [wRes, dRes] = await Promise.all([
        factoryProductionService.getWages({ furnace_name: furnaceFilter, period_title: periodFilter, search }),
        factoryProductionService.getDiesel({ search }),
      ]);
      if (wRes.success) {
        setWages(wRes.data.records || []);
        setWageSummary(wRes.data.summary || {});
        setFurnaces(wRes.data.furnaces || []);
        setPeriods(wRes.data.periods || []);
      }
      if (dRes.success) {
        setDiesel(dRes.data.records || []);
        setDieselSummary(dRes.data.summary || {});
      }
    } catch {
      toast.error('تعذر تحميل بيانات الأجور والسولار');
    } finally {
      setLoading(false);
    }
  }, [furnaceFilter, periodFilter, search]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const liveWage = useMemo(() => {
    const prod = Number(wageForm.production_qty || 0);
    const rate = Number(wageForm.unit_rate || 0);
    const bQty = Number(wageForm.bazzaz_qty || 0);
    const rawRatio = Number(wageForm.bazzaz_ratio || 0);
    const bRatio = rawRatio > 1 && rawRatio <= 100 ? Number((rawRatio / 100).toFixed(4)) : rawRatio;
    const bMetal = Number((bQty * bRatio).toFixed(3));
    const netIngots = Number((prod - bMetal).toFixed(3));
    const autoMLabor = Number((netIngots * rate).toFixed(2));
    const hasManualMLabor = wageForm.material_labor_cost_manual !== '' && wageForm.material_labor_cost_manual !== null;
    const mLabor = hasManualMLabor ? Number(Number(wageForm.material_labor_cost_manual || 0).toFixed(2)) : autoMLabor;
    const bLabor = Number(wageForm.bazzaz_labor_cost || 0);
    const totWage = Number((bLabor + mLabor).toFixed(2));
    const adv = Number(wageForm.advance_amount || 0);
    const netDue = Number((totWage - adv).toFixed(2));
    return { bRatio, bMetal, netIngots, autoMLabor, mLabor, bLabor, totWage, adv, netDue };
  }, [wageForm]);

  const handleSaveWage = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await factoryProductionService.createWage({
        ...wageForm,
        bazzaz_ratio: liveWage.bRatio,
        bazzaz_metal_qty: liveWage.bMetal,
        net_ingots_qty: liveWage.netIngots,
        material_labor_cost: liveWage.mLabor,
        total_wage: liveWage.totWage,
        net_due: liveWage.netDue,
      });
      toast.success('تم تسجيل بند الأجور بنجاح');
      setIsWageModalOpen(false);
      setWageForm(createInitialWageForm());
      loadData();
    } catch (err) {
      toast.error(err.response?.data?.message || 'تعذر الحفظ');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveDiesel = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await factoryProductionService.createDiesel(dieselForm);
      toast.success('تم تسجيل السولار بنجاح');
      setIsDieselModalOpen(false);
      loadData();
    } catch (err) {
      toast.error(err.response?.data?.message || 'تعذر الحفظ');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSyncWage = async (w) => {
    try {
      await factoryProductionService.syncWageToExpense(w.id);
      toast.success('تم نقل بند الأجر إلى المصروفات والخزينة');
      loadData();
    } catch (err) {
      toast.error(err.response?.data?.message || 'تعذر النقل للمصروفات');
    }
  };

  const handleSyncDiesel = async (d) => {
    try {
      await factoryProductionService.syncDieselToExpense(d.id);
      toast.success('تم نقل السولار إلى المصروفات والخزينة');
      loadData();
    } catch (err) {
      toast.error(err.response?.data?.message || 'تعذر النقل للمصروفات');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      if (deleteTarget.type === 'wage') await factoryProductionService.deleteWage(deleteTarget.id);
      else await factoryProductionService.deleteDiesel(deleteTarget.id);
      toast.success('تم الحذف بنجاح');
      setDeleteTarget(null);
      loadData();
    } catch {
      toast.error('تعذر الحذف');
    }
  };

  const wagesTotals = useMemo(() => wages.reduce((acc, w) => {
    acc.production_qty += Number(w.production_qty || 0);
    acc.bazzaz_qty += Number(w.bazzaz_qty || 0);
    acc.bazzaz_metal_qty += Number(w.bazzaz_metal_qty || 0);
    acc.net_ingots_qty += Number(w.net_ingots_qty || 0);
    acc.bazzaz_labor_cost += Number(w.bazzaz_labor_cost || 0);
    acc.material_labor_cost += Number(w.material_labor_cost || 0);
    acc.total_wage += Number(w.total_wage || 0);
    acc.advance_amount += Number(w.advance_amount || 0);
    acc.net_due += Number(w.net_due || 0);
    acc.advance_hossam += Number(w.advance_hossam || 0);
    acc.advance_ahmed += Number(w.advance_ahmed || 0);
    return acc;
  }, {
    production_qty: 0, bazzaz_qty: 0, bazzaz_metal_qty: 0, net_ingots_qty: 0,
    bazzaz_labor_cost: 0, material_labor_cost: 0, total_wage: 0,
    advance_amount: 0, net_due: 0, advance_hossam: 0, advance_ahmed: 0,
  }), [wages]);

  const handleExportExcel = () => {
    if (activeTab === 'wages') {
      const rows = wages.map((w) => ({
        'الفرن / المجموعة': w.furnace_name,
        'الفترة': w.period_title,
        'التاريخ': w.date ? fmtDate(w.date) : (w.notes || '-'),
        'اليوم': w.day_name || '-',
        'رقم التشغيلة': w.batch_number || '-',
        'النوع': WAGE_TYPES[w.row_type]?.label || w.row_type,
        'كمية الإنتاج': w.production_qty,
        'كمية البظاظ': w.bazzaz_qty,
        'نسبة البظاظ': w.bazzaz_ratio ? `${Number((Number(w.bazzaz_ratio) * 100).toFixed(2))}%` : '-',
        'كمية البظاظ كمعادن': w.bazzaz_metal_qty,
        'صافي كمية القوالب': w.net_ingots_qty,
        'سعر الخامة': w.unit_rate,
        'مصنعية البظاظ': w.bazzaz_labor_cost,
        'مصنعية الخامة': w.material_labor_cost,
        'إجمالي المصنعيات': w.total_wage,
        'السلف': w.advance_amount,
        'الرصيد المستحق': w.net_due,
      }));
      const ws = XLSX.utils.json_to_sheet(rows);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'اجور_الافران');
      XLSX.writeFile(wb, 'اجور_عمال_الافران.xlsx');
    } else {
      const rows = diesel.map((d) => ({
        'التاريخ': fmtDate(d.date),
        'إجمالي اللتر': d.total_liters,
        'الكلارك والسيارات': d.clark_cars_liters,
        'صافي جاز الأفران': d.net_furnace_liters,
        'التكلفة': d.total_cost,
        'البيان': d.notes || '',
      }));
      const ws = XLSX.utils.json_to_sheet(rows);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'استهلاك_السولار');
      XLSX.writeFile(wb, 'استهلاك_السولار_للافران.xlsx');
    }
  };

  return (
    <div className="page-container" style={{ direction: 'rtl' }}>
      <div className="page-header" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 18 }}>
        <div>
          <h1 className="page-title" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Fuel size={26} color="var(--primary)" />
            أجور عمال الأفران واستهلاك السولار
          </h1>
          <p className="page-subtitle">حساب أجور الإنتاج والبظاظ والسلف لعمال الأفران، واستهلاك السولار ومعدل استهلاك الطن</p>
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
          {activeTab === 'wages' ? (
            <button className="btn btn-primary" onClick={() => setIsWageModalOpen(true)}>
              <Plus size={18} /> إضافة بند أجر / سلفة
            </button>
          ) : (
            <button className="btn btn-primary" onClick={() => setIsDieselModalOpen(true)}>
              <Plus size={18} /> تسجيل تانك سولار
            </button>
          )}
        </div>
      </div>

      {/* Tabs */}
      <div className="no-print" style={{ display: 'flex', gap: 8, marginBottom: 16, flexWrap: 'wrap' }}>
        <button className={`btn ${activeTab === 'wages' ? 'btn-primary' : 'btn-outline'}`} onClick={() => setActiveTab('wages')}>
          <Users size={16} /> أجور عمال الأفران والسلف ({wages.length})
        </button>
        <button className={`btn ${activeTab === 'diesel' ? 'btn-primary' : 'btn-outline'}`} onClick={() => setActiveTab('diesel')}>
          <Fuel size={16} /> استهلاك السولار / الجاز ({diesel.length})
        </button>
      </div>

      {activeTab === 'wages' ? (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))', gap: 12, marginBottom: 16 }}>
            <div className="card" style={{ padding: '14px 16px' }}>
              <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>إجمالي كمية الإنتاج</div>
              <div style={{ fontSize: '1.25rem', fontWeight: 800, color: '#0284C7' }}>{fmt(wageSummary.total_production_qty, 1)} كجم</div>
            </div>
            <div className="card" style={{ padding: '14px 16px' }}>
              <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>إجمالي المصنعية المستحقة</div>
              <div style={{ fontSize: '1.25rem', fontWeight: 800, color: '#16A34A' }}>{fmt(wageSummary.total_wage)} ج.م</div>
            </div>
            <div className="card" style={{ padding: '14px 16px' }}>
              <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>إجمالي السلف والتصفيات</div>
              <div style={{ fontSize: '1.25rem', fontWeight: 800, color: '#D97706' }}>{fmt(wageSummary.total_advances)} ج.م</div>
            </div>
            <div className="card" style={{ padding: '14px 16px', borderRight: `4px solid ${Number(wageSummary.total_net_due) >= 0 ? '#DC2626' : '#16A34A'}` }}>
              <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>صافي المستحق المتبقي</div>
              <div style={{ fontSize: '1.25rem', fontWeight: 800, color: Number(wageSummary.total_net_due) >= 0 ? '#DC2626' : '#16A34A' }}>{fmt(wageSummary.total_net_due)} ج.م</div>
            </div>
          </div>

          <div className="card no-print" style={{ padding: 14, marginBottom: 14, display: 'flex', flexWrap: 'wrap', gap: 10 }}>
            <select className="form-input" style={{ width: 'auto', minWidth: 180 }} value={furnaceFilter} onChange={(e) => setFurnaceFilter(e.target.value)}>
              <option value="all">كل الأفران / المجموعات</option>
              {furnaces.map((f) => <option key={f} value={f}>{f}</option>)}
            </select>
            <select className="form-input" style={{ width: 'auto', minWidth: 220 }} value={periodFilter} onChange={(e) => setPeriodFilter(e.target.value)}>
              <option value="all">كل الفترات</option>
              {periods.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
            <div style={{ flex: '1 1 200px', position: 'relative' }}>
              <Search size={15} style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
              <input className="form-input" style={{ paddingRight: 32 }} placeholder="بحث بالتشغيلة أو الملاحظات..." value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
          </div>

          <div className="card">
            <div style={{ overflowX: 'auto' }}>
              {loading ? (
                <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-muted)' }}>جاري التحميل...</div>
              ) : wages.length === 0 ? (
                <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-muted)' }}>لا توجد سجلات أجور</div>
              ) : (
                <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'right', fontSize: '0.78rem' }}>
                  <thead>
                    <tr style={{ background: 'var(--bg)', borderBottom: '2px solid var(--border)' }}>
                      <th style={{ padding: '10px 6px', whiteSpace: 'nowrap' }}>التاريخ</th>
                      <th style={{ padding: '10px 6px', whiteSpace: 'nowrap' }}>اليوم</th>
                      <th style={{ padding: '10px 6px' }}>الفرن / المجموعة</th>
                      <th style={{ padding: '10px 6px', whiteSpace: 'nowrap' }}>التشغيلة</th>
                      <th style={{ padding: '10px 6px', whiteSpace: 'nowrap' }}>النوع</th>
                      <th style={{ padding: '10px 6px', whiteSpace: 'nowrap' }}>كمية الإنتاج</th>
                      <th style={{ padding: '10px 6px', whiteSpace: 'nowrap' }}>كمية البظاظ</th>
                      <th style={{ padding: '10px 6px', whiteSpace: 'nowrap' }}>نسبة البظاظ</th>
                      <th style={{ padding: '10px 6px', whiteSpace: 'nowrap' }}>البظاظ كمعادن</th>
                      <th style={{ padding: '10px 6px', whiteSpace: 'nowrap' }}>صافي القوالب</th>
                      <th style={{ padding: '10px 6px', whiteSpace: 'nowrap' }}>مصنعية البظاظ</th>
                      <th style={{ padding: '10px 6px', whiteSpace: 'nowrap' }}>مصنعية الخامة</th>
                      <th style={{ padding: '10px 6px', whiteSpace: 'nowrap' }}>إجمالي المصنعيات</th>
                      <th style={{ padding: '10px 6px', whiteSpace: 'nowrap' }}>السلف</th>
                      <th style={{ padding: '10px 6px', whiteSpace: 'nowrap' }}>الرصيد المستحق</th>
                      <th className="no-print" style={{ padding: '10px 6px' }}>إجراءات</th>
                    </tr>
                  </thead>
                  <tbody>
                    {wages.map((w) => {
                      const wt = WAGE_TYPES[w.row_type] || WAGE_TYPES.production;
                      const bazzazPct = Number(w.bazzaz_ratio || 0) > 0
                        ? `${Number((Number(w.bazzaz_ratio) * 100).toFixed(2))}%`
                        : '-';
                      return (
                        <tr key={w.id} style={{ borderBottom: '1px solid var(--border)' }}>
                          <td style={{ padding: '7px 6px', whiteSpace: 'nowrap', fontWeight: 600 }}>
                            {w.date ? fmtDate(w.date) : (w.notes || '-')}
                          </td>
                          <td style={{ padding: '7px 6px', whiteSpace: 'nowrap', color: 'var(--text-muted)' }}>
                            {w.day_name || (w.row_type === 'settlement' ? 'تصفية' : w.row_type === 'advance' ? 'سلف' : '-')}
                          </td>
                          <td style={{ padding: '7px 6px', minWidth: 140 }}>
                            <div style={{ fontWeight: 700 }}>{w.furnace_name || '-'}</div>
                            {w.period_title && <div style={{ fontSize: '0.67rem', color: 'var(--text-muted)' }}>{w.period_title}</div>}
                          </td>
                          <td style={{ padding: '7px 6px', fontWeight: 700, whiteSpace: 'nowrap' }}>
                            {w.batch_number ? (w.batch_number === '0' ? '0' : `#${w.batch_number}`) : '-'}
                          </td>
                          <td style={{ padding: '7px 6px', whiteSpace: 'nowrap' }}>
                            <span style={{ background: wt.bg, color: wt.color, padding: '2px 7px', borderRadius: 99, fontSize: '0.69rem', fontWeight: 700 }}>{wt.label}</span>
                          </td>
                          <td style={{ padding: '7px 6px', fontWeight: 700 }}>{w.production_qty !== 0 ? fmt(w.production_qty, 1) : '-'}</td>
                          <td style={{ padding: '7px 6px' }}>{w.bazzaz_qty !== 0 ? fmt(w.bazzaz_qty, 1) : '-'}</td>
                          <td style={{ padding: '7px 6px', color: '#7C3AED', fontWeight: 600 }}>{bazzazPct}</td>
                          <td style={{ padding: '7px 6px' }}>{w.bazzaz_metal_qty !== 0 ? fmt(w.bazzaz_metal_qty, 1) : '-'}</td>
                          <td style={{ padding: '7px 6px', fontWeight: 600 }}>{w.net_ingots_qty !== 0 ? fmt(w.net_ingots_qty, 1) : '-'}</td>
                          <td style={{ padding: '7px 6px' }}>{w.bazzaz_labor_cost !== 0 ? fmt(w.bazzaz_labor_cost) : '-'}</td>
                          <td style={{ padding: '7px 6px' }}>{w.material_labor_cost !== 0 ? fmt(w.material_labor_cost) : '-'}</td>
                          <td style={{ padding: '7px 6px', fontWeight: 700, color: '#16A34A' }}>{fmt(w.total_wage)}</td>
                          <td style={{ padding: '7px 6px', color: '#D97706', fontWeight: 700 }}>
                            {w.advance_amount !== 0 ? fmt(w.advance_amount) : '-'}
                          </td>
                          <td style={{ padding: '7px 6px', fontWeight: 800, color: w.net_due >= 0 ? '#0284C7' : '#DC2626' }}>{fmt(w.net_due)}</td>
                          <td className="no-print" style={{ padding: '7px 6px' }}>
                            <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                              {(w.advance_amount > 0 || w.net_due > 0) && (
                                w.synced_to_expense ? (
                                  <span style={{ fontSize: '0.68rem', background: '#DCFCE7', color: '#16A34A', padding: '2px 6px', borderRadius: 99, fontWeight: 700 }}>بالمصروفات</span>
                                ) : (
                                  <button type="button" className="btn btn-outline btn-sm" style={{ padding: '2px 6px', fontSize: '0.68rem', color: '#0284C7', borderColor: '#BAE6FD' }} onClick={() => handleSyncWage(w)}>
                                    نقل للمصروفات
                                  </button>
                                )
                              )}
                              <button className="btn btn-outline btn-sm" style={{ padding: '3px 6px', color: '#DC2626' }} onClick={() => setDeleteTarget({ type: 'wage', id: w.id, label: `بند أجر ${w.furnace_name}` })}><Trash2 size={13} /></button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr style={{ background: 'var(--bg)', borderTop: '2px solid var(--border)', fontWeight: 800 }}>
                      <td colSpan={5} style={{ padding: '9px 6px' }}>الإجمالي ({wages.length} سجل)</td>
                      <td style={{ padding: '9px 6px', color: '#0284C7' }}>{fmt(wagesTotals.production_qty, 1)}</td>
                      <td style={{ padding: '9px 6px' }}>{fmt(wagesTotals.bazzaz_qty, 1)}</td>
                      <td style={{ padding: '9px 6px' }}>—</td>
                      <td style={{ padding: '9px 6px' }}>{fmt(wagesTotals.bazzaz_metal_qty, 1)}</td>
                      <td style={{ padding: '9px 6px' }}>{fmt(wagesTotals.net_ingots_qty, 1)}</td>
                      <td style={{ padding: '9px 6px' }}>{fmt(wagesTotals.bazzaz_labor_cost)}</td>
                      <td style={{ padding: '9px 6px' }}>{fmt(wagesTotals.material_labor_cost)}</td>
                      <td style={{ padding: '9px 6px', color: '#16A34A' }}>{fmt(wagesTotals.total_wage)}</td>
                      <td style={{ padding: '9px 6px', color: '#D97706' }}>{fmt(wagesTotals.advance_amount)}</td>
                      <td style={{ padding: '9px 6px', color: wagesTotals.net_due >= 0 ? '#0284C7' : '#DC2626' }}>{fmt(wagesTotals.net_due)}</td>
                      <td className="no-print" />
                    </tr>
                  </tfoot>
                </table>
              )}
            </div>
          </div>
        </>
      ) : (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 175px), 1fr))', gap: 12, marginBottom: 16 }}>
            <div className="card" style={{ padding: '14px 16px' }}>
              <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>إجمالي السولار المشتراة</div>
              <div style={{ fontSize: '1.25rem', fontWeight: 800, color: '#0284C7' }}>{fmt(dieselSummary.total_liters, 2)} لتر</div>
            </div>
            <div className="card" style={{ padding: '14px 16px' }}>
              <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>استهلاك الكلارك والسيارات</div>
              <div style={{ fontSize: '1.25rem', fontWeight: 800, color: '#D97706' }}>{fmt(dieselSummary.total_clark_cars_liters, 1)} لتر</div>
            </div>
            <div className="card" style={{ padding: '14px 16px' }}>
              <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>صافي جاز الأفران</div>
              <div style={{ fontSize: '1.25rem', fontWeight: 800, color: '#16A34A' }}>{fmt(dieselSummary.total_net_furnace_liters, 2)} لتر</div>
            </div>
            <div className="card" style={{ padding: '14px 16px' }}>
              <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>إجمالي التكلفة</div>
              <div style={{ fontSize: '1.25rem', fontWeight: 800, color: '#DC2626' }}>{fmt(dieselSummary.total_cost)} ج.م</div>
            </div>
            <div className="card" style={{ padding: '14px 16px', borderRight: '4px solid #7C3AED' }}>
              <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>معدل الاستهلاك للطن</div>
              <div style={{ fontSize: '1.2rem', fontWeight: 800, color: '#7C3AED' }}>{fmt(dieselSummary.liters_per_ton_input, 2)} لتر/طن مصهور</div>
              <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>{fmt(dieselSummary.liters_per_ton_ingots, 2)} لتر/طن قوالب</div>
            </div>
          </div>

          <div className="card">
            <div style={{ overflowX: 'auto' }}>
              {loading ? (
                <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-muted)' }}>جاري التحميل...</div>
              ) : diesel.length === 0 ? (
                <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-muted)' }}>لا توجد سجلات سولار</div>
              ) : (
                <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'right', fontSize: '0.84rem' }}>
                  <thead>
                    <tr style={{ background: 'var(--bg)', borderBottom: '2px solid var(--border)' }}>
                      <th style={{ padding: '10px' }}>التاريخ</th>
                      <th style={{ padding: '10px' }}>إجمالي / اللتر</th>
                      <th style={{ padding: '10px' }}>الكلارك والسيارات</th>
                      <th style={{ padding: '10px' }}>صافي الجاز للأفران</th>
                      <th style={{ padding: '10px' }}>التكلفة الإجمالية</th>
                      <th style={{ padding: '10px' }}>البيان والملاحظات</th>
                      <th className="no-print" style={{ padding: '10px' }}>حذف</th>
                    </tr>
                  </thead>
                  <tbody>
                    {diesel.map((d) => (
                      <tr key={d.id} style={{ borderBottom: '1px solid var(--border)' }}>
                        <td style={{ padding: '10px', whiteSpace: 'nowrap', fontWeight: 700 }}>{fmtDate(d.date)}</td>
                        <td style={{ padding: '10px', color: '#0284C7', fontWeight: 700 }}>{fmt(d.total_liters, 2)} لتر</td>
                        <td style={{ padding: '10px', color: '#D97706' }}>{fmt(d.clark_cars_liters, 1)} لتر</td>
                        <td style={{ padding: '10px', color: '#16A34A', fontWeight: 800 }}>{fmt(d.net_furnace_liters, 2)} لتر</td>
                        <td style={{ padding: '10px', fontWeight: 700 }}>{d.total_cost > 0 ? `${fmt(d.total_cost)} ج.م` : '-'}</td>
                        <td style={{ padding: '10px' }}>{d.notes || '-'}</td>
                        <td className="no-print" style={{ padding: '10px' }}>
                          <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                            {Number(d.total_cost || 0) > 0 && (
                              d.synced_to_expense ? (
                                <span style={{ fontSize: '0.68rem', background: '#DCFCE7', color: '#16A34A', padding: '2px 6px', borderRadius: 99, fontWeight: 700 }}>بالمصروفات</span>
                              ) : (
                                <button type="button" className="btn btn-outline btn-sm" style={{ padding: '2px 6px', fontSize: '0.68rem', color: '#0284C7', borderColor: '#BAE6FD' }} onClick={() => handleSyncDiesel(d)}>
                                  نقل للمصروفات
                                </button>
                              )
                            )}
                            <button className="btn btn-outline btn-sm" style={{ padding: '4px 7px', color: '#DC2626' }} onClick={() => setDeleteTarget({ type: 'diesel', id: d.id, label: `سولار ${fmtDate(d.date)}` })}><Trash2 size={14} /></button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </>
      )}

      {/* ADD WAGE MODAL */}
      <Modal isOpen={isWageModalOpen} onClose={() => setIsWageModalOpen(false)} title="تسجيل بند أجر / سلفة لعمال الأفران" maxWidth="740px">
        <form onSubmit={handleSaveWage} style={{ display: 'grid', gap: 12 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10 }}>
            <div>
              <label className="form-label">الفرن / المجموعة *</label>
              <input
                list="factory-wage-furnaces"
                className="form-input"
                required
                placeholder="فرن حسام / مسبك للفرنين"
                value={wageForm.furnace_name}
                onChange={(e) => setWageForm({ ...wageForm, furnace_name: e.target.value })}
              />
              <datalist id="factory-wage-furnaces">
                {furnaces.map((f) => <option key={f} value={f} />)}
              </datalist>
            </div>
            <div>
              <label className="form-label">نوع البند</label>
              <select className="form-input" value={wageForm.row_type} onChange={(e) => setWageForm({ ...wageForm, row_type: e.target.value })}>
                {Object.entries(WAGE_TYPES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
              </select>
            </div>
            <div>
              <label className="form-label">التاريخ</label>
              <input
                type="date"
                className="form-input"
                value={wageForm.date}
                onChange={(e) => {
                  const val = e.target.value;
                  setWageForm({ ...wageForm, date: val, day_name: getArabicDayName(val) || wageForm.day_name });
                }}
              />
            </div>
            <div>
              <label className="form-label">اليوم</label>
              <input className="form-input" placeholder="مثال: الخميس" value={wageForm.day_name} onChange={(e) => setWageForm({ ...wageForm, day_name: e.target.value })} />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1.5fr', gap: 10 }}>
            <div>
              <label className="form-label">اسم الفترة</label>
              <input
                list="factory-wage-periods"
                className="form-input"
                placeholder="الأجور من ... حتى ..."
                value={wageForm.period_title}
                onChange={(e) => setWageForm({ ...wageForm, period_title: e.target.value })}
              />
              <datalist id="factory-wage-periods">
                {periods.map((p) => <option key={p} value={p} />)}
              </datalist>
            </div>
            <div>
              <label className="form-label">رقم التشغيلة</label>
              <input className="form-input" placeholder="مثال: 35" value={wageForm.batch_number} onChange={(e) => setWageForm({ ...wageForm, batch_number: e.target.value })} />
            </div>
            <div>
              <label className="form-label">ملاحظات</label>
              <input className="form-input" placeholder="اختياري" value={wageForm.notes} onChange={(e) => setWageForm({ ...wageForm, notes: e.target.value })} />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
            <div>
              <label className="form-label">كمية الإنتاج (كجم)</label>
              <input type="number" step="0.01" className="form-input" placeholder="0" value={wageForm.production_qty} onChange={(e) => setWageForm({ ...wageForm, production_qty: e.target.value })} />
            </div>
            <div>
              <label className="form-label">كمية البظاظ (كجم)</label>
              <input type="number" step="0.01" className="form-input" placeholder="0" value={wageForm.bazzaz_qty} onChange={(e) => setWageForm({ ...wageForm, bazzaz_qty: e.target.value })} />
            </div>
            <div>
              <label className="form-label">نسبة البظاظ (0.3 أو 30%)</label>
              <input type="number" step="0.0001" className="form-input" placeholder="مثال: 0.3 أو 30" value={wageForm.bazzaz_ratio} onChange={(e) => setWageForm({ ...wageForm, bazzaz_ratio: e.target.value })} />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10 }}>
            <div>
              <label className="form-label">سعر مصنعية الكجم (ج.م)</label>
              <input
                type="number"
                step="0.01"
                className="form-input"
                placeholder="مثال: 0.9"
                value={wageForm.unit_rate}
                onChange={(e) => setWageForm({ ...wageForm, unit_rate: e.target.value, material_labor_cost_manual: '' })}
              />
            </div>
            <div>
              <label className="form-label">مصنعية البظاظ (ج.م)</label>
              <input type="number" step="0.01" className="form-input" placeholder="0" value={wageForm.bazzaz_labor_cost} onChange={(e) => setWageForm({ ...wageForm, bazzaz_labor_cost: e.target.value })} />
            </div>
            <div>
              <label className="form-label">مصنعية الخامة (ج.م)</label>
              <input
                type="number"
                step="0.01"
                className="form-input"
                placeholder={liveWage.autoMLabor > 0 ? String(liveWage.autoMLabor) : 'تحسب تلقائياً أو أدخلها'}
                value={wageForm.material_labor_cost_manual !== '' ? wageForm.material_labor_cost_manual : (liveWage.autoMLabor > 0 ? String(liveWage.autoMLabor) : '')}
                onChange={(e) => setWageForm({ ...wageForm, material_labor_cost_manual: e.target.value })}
              />
            </div>
            <div>
              <label className="form-label">السلف / التصفية (ج.م)</label>
              <input type="number" step="0.01" className="form-input" placeholder="0" value={wageForm.advance_amount} onChange={(e) => setWageForm({ ...wageForm, advance_amount: e.target.value })} />
            </div>
          </div>

          {/* Live Calculated Table-Parity Columns */}
          <div style={{ padding: 12, background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 10 }}>
            <div style={{ fontSize: '0.76rem', fontWeight: 700, color: 'var(--text-muted)', marginBottom: 8 }}>
              معاينة الحساب النهائي (إجمالي المصنعيات = مصنعية البظاظ + مصنعية الخامة − السلف = الرصيد المستحق):
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 8, fontSize: '0.8rem' }}>
              <div style={{ padding: '6px 8px', background: 'var(--bg-card)', borderRadius: 6, border: '1px solid var(--border)' }}>
                <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>نسبة البظاظ</div>
                <strong>{liveWage.bRatio > 0 ? `${Number((liveWage.bRatio * 100).toFixed(2))}%` : '-'}</strong>
              </div>
              <div style={{ padding: '6px 8px', background: 'var(--bg-card)', borderRadius: 6, border: '1px solid var(--border)' }}>
                <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>البظاظ كمعادن</div>
                <strong>{fmt(liveWage.bMetal, 1)}</strong>
              </div>
              <div style={{ padding: '6px 8px', background: 'var(--bg-card)', borderRadius: 6, border: '1px solid var(--border)' }}>
                <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>صافي القوالب</div>
                <strong>{fmt(liveWage.netIngots, 1)}</strong>
              </div>
              <div style={{ padding: '6px 8px', background: 'var(--bg-card)', borderRadius: 6, border: '1px solid var(--border)' }}>
                <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>مصنعية البظاظ</div>
                <strong>{fmt(liveWage.bLabor)}</strong>
              </div>
              <div style={{ padding: '6px 8px', background: 'var(--bg-card)', borderRadius: 6, border: '1px solid var(--border)' }}>
                <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>مصنعية الخامة</div>
                <strong>{fmt(liveWage.mLabor)}</strong>
              </div>
              <div style={{ padding: '6px 8px', background: '#DCFCE7', borderRadius: 6, border: '1px solid #86EFAC' }}>
                <div style={{ fontSize: '0.7rem', color: '#15803D' }}>إجمالي المصنعيات</div>
                <strong style={{ color: '#16A34A' }}>{fmt(liveWage.totWage)} ج.م</strong>
              </div>
              <div style={{ padding: '6px 8px', background: '#FEF3C7', borderRadius: 6, border: '1px solid #FDE68A' }}>
                <div style={{ fontSize: '0.7rem', color: '#B45309' }}>السلف</div>
                <strong style={{ color: '#D97706' }}>{fmt(liveWage.adv)} ج.م</strong>
              </div>
              <div style={{ padding: '6px 8px', background: liveWage.netDue >= 0 ? '#E0F2FE' : '#FEE2E2', borderRadius: 6, border: `1px solid ${liveWage.netDue >= 0 ? '#BAE6FD' : '#FECACA'}` }}>
                <div style={{ fontSize: '0.7rem', color: liveWage.netDue >= 0 ? '#0369A1' : '#B91C1C' }}>الرصيد المستحق</div>
                <strong style={{ color: liveWage.netDue >= 0 ? '#0284C7' : '#DC2626' }}>{fmt(liveWage.netDue)} ج.م</strong>
              </div>
            </div>
          </div>

          <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: '0.82rem', color: '#065F46', fontWeight: 700 }}>
            <input type="checkbox" checked={!!wageForm.sync_to_expense} onChange={(e) => setWageForm({ ...wageForm, sync_to_expense: e.target.checked })} />
            نقل المبلغ تلقائياً إلى المصروفات والخصم من الخزينة
          </label>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn btn-outline" onClick={() => setIsWageModalOpen(false)}>إلغاء</button>
            <button type="submit" className="btn btn-primary" disabled={submitting}>{submitting ? 'جاري الحفظ...' : 'حفظ'}</button>
          </div>
        </form>
      </Modal>

      {/* ADD DIESEL MODAL */}
      <Modal isOpen={isDieselModalOpen} onClose={() => setIsDieselModalOpen(false)} title="تسجيل تانك / استهلاك سولار للأفران" maxWidth="520px">
        <form onSubmit={handleSaveDiesel} style={{ display: 'grid', gap: 12 }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
            <div>
              <label className="form-label">التاريخ *</label>
              <input type="date" className="form-input" required value={dieselForm.date} onChange={(e) => setDieselForm({ ...dieselForm, date: e.target.value })} />
            </div>
            <div>
              <label className="form-label">إجمالي اللترات *</label>
              <input type="number" step="0.01" className="form-input" required value={dieselForm.total_liters} onChange={(e) => setDieselForm({ ...dieselForm, total_liters: e.target.value })} />
            </div>
            <div>
              <label className="form-label">الكلارك والسيارات</label>
              <input type="number" step="0.01" className="form-input" value={dieselForm.clark_cars_liters} onChange={(e) => setDieselForm({ ...dieselForm, clark_cars_liters: e.target.value })} />
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div>
              <label className="form-label">سعر اللتر (اختياري)</label>
              <input type="number" step="0.01" className="form-input" value={dieselForm.unit_price} onChange={(e) => setDieselForm({ ...dieselForm, unit_price: e.target.value })} />
            </div>
            <div>
              <label className="form-label">التكلفة الإجمالية</label>
              <input type="number" step="0.01" className="form-input" value={dieselForm.total_cost} onChange={(e) => setDieselForm({ ...dieselForm, total_cost: e.target.value })} />
            </div>
          </div>
          <div>
            <label className="form-label">البيان</label>
            <input className="form-input" placeholder="مثال: ملئ تنك الجاز 1000 لتر + إكرامية" value={dieselForm.notes} onChange={(e) => setDieselForm({ ...dieselForm, notes: e.target.value })} />
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: '0.82rem', color: '#065F46', fontWeight: 700 }}>
            <input type="checkbox" checked={!!dieselForm.sync_to_expense} onChange={(e) => setDieselForm({ ...dieselForm, sync_to_expense: e.target.checked })} />
            نقل تكلفة السولار تلقائياً إلى المصروفات والخصم من الخزينة
          </label>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn btn-outline" onClick={() => setIsDieselModalOpen(false)}>إلغاء</button>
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

export default FactoryFurnaceWagesFuelPage;
