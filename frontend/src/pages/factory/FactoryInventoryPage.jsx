import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Package, Plus, Search, Edit, Trash2, FileSpreadsheet, Printer, ArrowLeftRight, RefreshCw, History
} from 'lucide-react';
import toast from 'react-hot-toast';
import { format } from 'date-fns';
import * as XLSX from 'xlsx';
import { inventoryService } from '../../services/inventory.service';
import { factoryCommerceService } from '../../services/factoryCommerce.service';
import Modal from '../../components/common/Modal';
import ConfirmModal from '../../components/common/ConfirmModal';

const fmt = (n, d = 1) => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const fmtDate = (d) => {
  if (!d) return '-';
  try { return format(new Date(d), 'yyyy/MM/dd'); } catch { return String(d).slice(0, 10); }
};

const FACTORY_CATEGORIES = ['خامات وخردة', 'قوالب منتجة', 'قطاعات ألومنيوم', 'مستلزمات تشغيل'];

const MOVEMENT_LABELS = {
  purchase: { label: 'شراء / توريد', color: '#16A34A' },
  sale: { label: 'بيع / صرف', color: '#DC2626' },
  transfer_between_items_out: { label: 'ترحيل وزن صادر', color: '#D97706' },
  transfer_between_items_in: { label: 'ترحيل وزن وارد', color: '#0284C7' },
  production_consume: { label: 'استهلاك تشغيل أفران', color: '#7C3AED' },
  production_output: { label: 'إنتاج قوالب من الأفران', color: '#16A34A' },
};

const EMPTY_FORM = {
  date: format(new Date(), 'yyyy-MM-dd'),
  company: 'خامات وخردة',
  product: '',
  weight_quantity: '',
  count: '0',
  price_per_kg: '',
  notes: '',
};

const FactoryInventoryPage = () => {
  const navigate = useNavigate();
  const [items, setItems] = useState([]);
  const [knownItems, setKnownItems] = useState([]);
  const [summary, setSummary] = useState({});
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);

  // Transfer weight between items modal
  const [isTransferOpen, setIsTransferOpen] = useState(false);
  const [trfForm, setTrfForm] = useState({
    from_inventory_id: '',
    to_inventory_id: '',
    to_product: '',
    to_company: 'قوالب منتجة',
    weight: '',
    date: format(new Date(), 'yyyy-MM-dd'),
    notes: '',
  });

  // Movements history modal
  const [movementsModalItem, setMovementsModalItem] = useState(null);
  const [movements, setMovements] = useState([]);
  const [movementsLoading, setMovementsLoading] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  const loadInventory = useCallback(async () => {
    setLoading(true);
    try {
      const [invRes, catRes] = await Promise.all([
        inventoryService.getInventory({
          product: search || undefined,
          company: categoryFilter || undefined,
          limit: 200,
        }),
        factoryCommerceService.getCatalog(),
      ]);
      if (invRes.success) {
        setItems(invRes.data?.inventory || []);
        setSummary(invRes.data?.summary || {});
      }
      if (catRes.success) {
        setKnownItems(catRes.data?.known_items || []);
      }
    } catch {
      toast.error('تعذر تحميل بيانات مخزن المصنع');
    } finally {
      setLoading(false);
    }
  }, [search, categoryFilter]);

  useEffect(() => {
    loadInventory();
  }, [loadInventory]);

  const handleSyncCatalog = async () => {
    try {
      const res = await factoryCommerceService.syncCatalog();
      toast.success(res.message || 'تمت المزامنة بنجاح');
      loadInventory();
    } catch {
      toast.error('تعذر تهيئة الأصناف');
    }
  };

  const openMovements = async (item) => {
    setMovementsModalItem(item);
    setMovementsLoading(true);
    try {
      const res = await factoryCommerceService.getInventoryMovements(item.id);
      setMovements(res.data?.movements || []);
    } catch {
      toast.error('تعذر تحميل حركات الصنف');
    } finally {
      setMovementsLoading(false);
    }
  };

  const openAdd = () => {
    setEditingItem(null);
    setForm(EMPTY_FORM);
    setIsModalOpen(true);
  };

  const openEdit = (it) => {
    setEditingItem(it);
    setForm({
      date: it.date ? String(it.date).slice(0, 10) : format(new Date(), 'yyyy-MM-dd'),
      company: it.company || 'خامات وخردة',
      product: it.product || '',
      weight_quantity: it.weight_quantity ?? '',
      count: it.count ?? 0,
      price_per_kg: it.price_per_kg ?? '',
      notes: it.notes || '',
    });
    setIsModalOpen(true);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (!form.product.trim()) return toast.error('اسم الصنف مطلوب');
    setSubmitting(true);
    try {
      const payload = {
        date: form.date,
        company: form.company,
        product: form.product.trim(),
        weight_quantity: Number(form.weight_quantity || 0),
        count: Number(form.count || 0),
        roll_price: 0,
        price_per_kg: Number(form.price_per_kg || 0),
        notes: form.notes || '',
      };
      if (editingItem) {
        await inventoryService.updateInventory(editingItem.id, payload);
        toast.success('تم تحديث الصنف بالمخزن');
      } else {
        await inventoryService.addInventory(payload);
        toast.success('تم إضافة الصنف إلى مخزن المصنع');
      }
      setIsModalOpen(false);
      loadInventory();
    } catch (err) {
      toast.error(err.response?.data?.message || 'تعذر حفظ الصنف');
    } finally {
      setSubmitting(false);
    }
  };

  const handleTransferWeight = async (e) => {
    e.preventDefault();
    if (!trfForm.from_inventory_id || Number(trfForm.weight || 0) <= 0) {
      return toast.error('اختر الصنف المصدر وأدخل وزناً صحيحاً');
    }
    if (!trfForm.to_inventory_id && !trfForm.to_product.trim()) {
      return toast.error('اختر الصنف المستلم أو اكتب اسماً جديداً');
    }
    setSubmitting(true);
    try {
      const res = await factoryCommerceService.transferWeight({
        from_inventory_id: Number(trfForm.from_inventory_id),
        to_inventory_id: trfForm.to_inventory_id ? Number(trfForm.to_inventory_id) : undefined,
        to_product: trfForm.to_product.trim() || undefined,
        to_company: trfForm.to_company,
        weight: Number(trfForm.weight),
        date: trfForm.date,
        notes: trfForm.notes,
      });
      toast.success(res.message || 'تم ترحيل الوزن بنجاح');
      setIsTransferOpen(false);
      setTrfForm({ from_inventory_id: '', to_inventory_id: '', to_product: '', to_company: 'قوالب منتجة', weight: '', date: format(new Date(), 'yyyy-MM-dd'), notes: '' });
      loadInventory();
    } catch (err) {
      toast.error(err.response?.data?.message || 'تعذر ترحيل الوزن');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await inventoryService.deleteInventory(deleteTarget.id);
      toast.success('تم حذف الصنف');
      setDeleteTarget(null);
      loadInventory();
    } catch (err) {
      toast.error(err.response?.data?.message || 'تعذر حذف الصنف');
    }
  };

  const handleExportExcel = () => {
    const rows = items.map((it) => ({
      'التاريخ': fmtDate(it.date),
      'التصنيف / الجهة': it.company || '-',
      'الصنف': it.product,
      'الوزن الوارد (كجم)': Number(it.weight_quantity || 0),
      'المنصرف / المحول (كجم)': Number(it.issued_quantity || 0),
      'المتاح حالياً (كجم)': Number(it.available_quantity || 0),
      'العدد (قالب/لفة)': Number(it.count || 0),
      'ملاحظات': it.notes || '',
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'مخزن_المصنع');
    XLSX.writeFile(wb, 'مخزن_المصنع.xlsx');
  };

  return (
    <div className="page-container" style={{ direction: 'rtl' }}>
      <div className="page-header" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 18 }}>
        <div>
          <h1 className="page-title" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Package size={26} color="var(--primary)" />
            مخزن المصنع (خامات، قوالب، قطاعات)
          </h1>
          <p className="page-subtitle">متابعة الوارد والمنصرف والمتاح (كجم) والتأثر المباشر بالمبيعات والمشتريات والتحويلات وترحيل الأوزان بين الأصناف</p>
        </div>
        <div className="no-print" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <button className="btn btn-outline btn-sm" onClick={handleSyncCatalog} title="تعريف كل خامات وأصناف المصنع في المخزن">
            <RefreshCw size={15} /> تهيئة خامات وأصناف المصنع
          </button>
          <button className="btn btn-outline btn-sm" onClick={() => setIsTransferOpen(true)}>
            <ArrowLeftRight size={15} /> ترحيل وزن من صنف لصنف
          </button>
          <button className="btn btn-outline btn-sm" onClick={() => navigate('/branch/transfers')}>
            <ArrowLeftRight size={15} /> تحويل لفروع أخرى
          </button>
          <button className="btn btn-outline btn-sm" onClick={handleExportExcel}>
            <FileSpreadsheet size={15} /> تصدير Excel
          </button>
          <button className="btn btn-outline btn-sm" onClick={() => window.print()}>
            <Printer size={15} /> طباعة
          </button>
          <button className="btn btn-primary" onClick={openAdd}>
            <Plus size={18} /> إضافة صنف للمخزن
          </button>
        </div>
      </div>

      {/* KPIs */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 190px), 1fr))', gap: 12, marginBottom: 18 }}>
        <div className="card" style={{ padding: '14px 16px' }}>
          <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>عدد الأصناف المعرّفة</div>
          <div style={{ fontSize: '1.35rem', fontWeight: 800, color: 'var(--primary)' }}>{items.length}</div>
        </div>
        <div className="card" style={{ padding: '14px 16px' }}>
          <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>إجمالي الوارد (كجم)</div>
          <div style={{ fontSize: '1.3rem', fontWeight: 800, color: '#0284C7' }}>{fmt(summary.total_weight_in)} كجم</div>
        </div>
        <div className="card" style={{ padding: '14px 16px' }}>
          <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>المنصرف (بيع / تشغيل / تحويل)</div>
          <div style={{ fontSize: '1.3rem', fontWeight: 800, color: '#D97706' }}>{fmt(summary.total_issued)} كجم</div>
        </div>
        <div className="card" style={{ padding: '14px 16px', borderRight: '4px solid #16A34A' }}>
          <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>الرصيد المتاح بالمخزن (كجم)</div>
          <div style={{ fontSize: '1.3rem', fontWeight: 800, color: '#16A34A' }}>{fmt(summary.total_remaining_weight)} كجم</div>
        </div>
      </div>

      {/* Filters */}
      <div className="card no-print" style={{ padding: 14, marginBottom: 14, display: 'flex', flexWrap: 'wrap', gap: 10 }}>
        <div style={{ flex: '1 1 240px', position: 'relative' }}>
          <Search size={15} style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
          <input className="form-input" style={{ paddingRight: 32 }} placeholder="بحث باسم الصنف أو الخامة..." value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <select className="form-input" style={{ width: 'auto' }} value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}>
          <option value="">كل التصنيفات</option>
          {FACTORY_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </div>

      <div className="card">
        <div style={{ overflowX: 'auto' }}>
          {loading ? (
            <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-muted)' }}>جاري تحميل المخزن...</div>
          ) : items.length === 0 ? (
            <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-muted)' }}>المخزن فارغ حالياً — اضغط &quot;تهيئة خامات وأصناف المصنع&quot; أو أضف صنفاً جديداً أو سجّل فاتورة شراء</div>
          ) : (
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'right', fontSize: '0.84rem' }}>
              <thead>
                <tr style={{ background: 'var(--bg)', borderBottom: '2px solid var(--border)' }}>
                  <th style={{ padding: '10px 8px' }}>التاريخ</th>
                  <th style={{ padding: '10px 8px' }}>التصنيف / الجهة</th>
                  <th style={{ padding: '10px 8px' }}>الصنف / الخامة</th>
                  <th style={{ padding: '10px 8px' }}>الوارد (كجم)</th>
                  <th style={{ padding: '10px 8px' }}>المنصرف (كجم)</th>
                  <th style={{ padding: '10px 8px' }}>المتاح (كجم)</th>
                  <th style={{ padding: '10px 8px' }}>سعر الكيلو</th>
                  <th style={{ padding: '10px 8px' }}>ملاحظات</th>
                  <th className="no-print" style={{ padding: '10px 8px' }}>إجراءات</th>
                </tr>
              </thead>
              <tbody>
                {items.map((it) => (
                  <tr key={it.id} style={{ borderBottom: '1px solid var(--border)' }}>
                    <td style={{ padding: '9px 8px', whiteSpace: 'nowrap' }}>{fmtDate(it.date)}</td>
                    <td style={{ padding: '9px 8px' }}>
                      <span style={{ background: '#E0F2FE', color: '#0284C7', padding: '2px 8px', borderRadius: 99, fontSize: '0.74rem', fontWeight: 700 }}>
                        {it.company || 'عام'}
                      </span>
                    </td>
                    <td style={{ padding: '9px 8px', fontWeight: 800 }}>{it.product}</td>
                    <td style={{ padding: '9px 8px', color: '#0284C7', fontWeight: 600 }}>{fmt(it.weight_quantity)} كجم</td>
                    <td style={{ padding: '9px 8px', color: '#D97706', fontWeight: 600 }}>{fmt(it.issued_quantity)} كجم</td>
                    <td style={{ padding: '9px 8px', fontWeight: 800, color: Number(it.available_quantity) > 0 ? '#16A34A' : 'var(--text-muted)' }}>
                      {fmt(it.available_quantity)} كجم
                    </td>
                    <td style={{ padding: '9px 8px' }}>{Number(it.price_per_kg || 0) > 0 ? fmt(it.price_per_kg, 2) : '-'}</td>
                    <td style={{ padding: '9px 8px', fontSize: '0.76rem', maxWidth: 200 }}>{it.notes || '-'}</td>
                    <td className="no-print" style={{ padding: '9px 8px' }}>
                      <div style={{ display: 'flex', gap: 4 }}>
                        <button className="btn btn-outline btn-sm" style={{ padding: '4px 7px' }} title="سجل حركة الصنف" onClick={() => openMovements(it)}><History size={14} /></button>
                        <button className="btn btn-outline btn-sm" style={{ padding: '4px 7px' }} title="تعديل" onClick={() => openEdit(it)}><Edit size={14} /></button>
                        <button className="btn btn-outline btn-sm" style={{ padding: '4px 7px', color: '#DC2626' }} title="حذف" onClick={() => setDeleteTarget(it)}><Trash2 size={14} /></button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* ADD / EDIT ITEM MODAL */}
      <Modal isOpen={isModalOpen} onClose={() => setIsModalOpen(false)} title={editingItem ? 'تعديل صنف بمخزن المصنع' : 'إضافة صنف لمخزن المصنع'} maxWidth="540px">
        <form onSubmit={handleSave} style={{ display: 'grid', gap: 12 }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div>
              <label className="form-label">التاريخ *</label>
              <input type="date" className="form-input" required value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
            </div>
            <div>
              <label className="form-label">التصنيف / المصدر</label>
              <input list="factory-inv-cats" className="form-input" value={form.company} onChange={(e) => setForm({ ...form, company: e.target.value })} />
              <datalist id="factory-inv-cats">
                {FACTORY_CATEGORIES.map((c) => <option key={c} value={c} />)}
              </datalist>
            </div>
          </div>
          <div>
            <label className="form-label">اسم الصنف / الخامة *</label>
            <input list="inv-known-items-list" className="form-input" required placeholder="مثال: قوالب ألومنيوم / حلة وغطاء / قطاع..." value={form.product} onChange={(e) => setForm({ ...form, product: e.target.value })} />
            <datalist id="inv-known-items-list">{knownItems.map((it, idx) => <option key={idx} value={it.name} />)}</datalist>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
            <div>
              <label className="form-label">الوزن (كجم) *</label>
              <input type="number" step="0.01" className="form-input" required value={form.weight_quantity} onChange={(e) => setForm({ ...form, weight_quantity: e.target.value })} />
            </div>
            <div>
              <label className="form-label">العدد (اختياري)</label>
              <input type="number" className="form-input" value={form.count} onChange={(e) => setForm({ ...form, count: e.target.value })} />
            </div>
            <div>
              <label className="form-label">سعر الكيلو (اختياري)</label>
              <input type="number" step="0.01" className="form-input" value={form.price_per_kg} onChange={(e) => setForm({ ...form, price_per_kg: e.target.value })} />
            </div>
          </div>
          <div>
            <label className="form-label">ملاحظات</label>
            <input className="form-input" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn btn-outline" onClick={() => setIsModalOpen(false)}>إلغاء</button>
            <button type="submit" className="btn btn-primary" disabled={submitting}>{submitting ? 'جاري الحفظ...' : 'حفظ'}</button>
          </div>
        </form>
      </Modal>

      {/* TRANSFER WEIGHT BETWEEN ITEMS MODAL */}
      <Modal isOpen={isTransferOpen} onClose={() => setIsTransferOpen(false)} title="ترحيل وزن من صنف إلى صنف داخل المخزن" maxWidth="580px">
        <form onSubmit={handleTransferWeight} style={{ display: 'grid', gap: 12 }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div>
              <label className="form-label">التاريخ *</label>
              <input type="date" className="form-input" required value={trfForm.date} onChange={(e) => setTrfForm({ ...trfForm, date: e.target.value })} />
            </div>
            <div>
              <label className="form-label">الوزن المراد ترحيله (كجم) *</label>
              <input type="number" step="0.01" className="form-input" required value={trfForm.weight} onChange={(e) => setTrfForm({ ...trfForm, weight: e.target.value })} />
            </div>
          </div>
          <div>
            <label className="form-label">من الصنف (المصدر) *</label>
            <select className="form-input" required value={trfForm.from_inventory_id} onChange={(e) => setTrfForm({ ...trfForm, from_inventory_id: e.target.value })}>
              <option value="">-- اختر الصنف المخصوم منه --</option>
              {items.filter((i) => Number(i.available_quantity) > 0).map((i) => (
                <option key={i.id} value={i.id}>{i.product} ({i.company || 'عام'}) — المتاح: {fmt(i.available_quantity)} كجم</option>
              ))}
            </select>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div>
              <label className="form-label">إلى صنف مسجّل بالمخزن</label>
              <select className="form-input" value={trfForm.to_inventory_id} onChange={(e) => setTrfForm({ ...trfForm, to_inventory_id: e.target.value, to_product: '' })}>
                <option value="">-- أو اكتب اسم صنف جديد --</option>
                {items.filter((i) => String(i.id) !== String(trfForm.from_inventory_id)).map((i) => (
                  <option key={i.id} value={i.id}>{i.product} ({i.company || 'عام'}) — المتاح: {fmt(i.available_quantity)} كجم</option>
                ))}
              </select>
            </div>
            <div>
              <label className="form-label">أو اسم صنف جديد مستلم</label>
              <input className="form-input" placeholder="مثال: قوالب صافية..." value={trfForm.to_product} onChange={(e) => setTrfForm({ ...trfForm, to_product: e.target.value, to_inventory_id: '' })} />
            </div>
          </div>
          {!trfForm.to_inventory_id && (
            <div>
              <label className="form-label">تصنيف الصنف المستلم</label>
              <select className="form-input" value={trfForm.to_company} onChange={(e) => setTrfForm({ ...trfForm, to_company: e.target.value })}>
                {FACTORY_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
          )}
          <div>
            <label className="form-label">ملاحظات / سبب الترحيل</label>
            <input className="form-input" placeholder="مثال: فرز خردة إلى صنف آخر / تحويل..." value={trfForm.notes} onChange={(e) => setTrfForm({ ...trfForm, notes: e.target.value })} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn btn-outline" onClick={() => setIsTransferOpen(false)}>إلغاء</button>
            <button type="submit" className="btn btn-primary" disabled={submitting}>{submitting ? 'جاري الترحيل...' : 'تأكيد ترحيل الوزن'}</button>
          </div>
        </form>
      </Modal>

      {/* ITEM MOVEMENTS MODAL */}
      <Modal isOpen={!!movementsModalItem} onClose={() => setMovementsModalItem(null)} title={`سجل حركات الصنف: ${movementsModalItem?.product || ''}`} maxWidth="650px">
        {movementsLoading ? (
          <div style={{ padding: 30, textAlign: 'center', color: 'var(--text-muted)' }}>جاري التحميل...</div>
        ) : movements.length === 0 ? (
          <div style={{ padding: 30, textAlign: 'center', color: 'var(--text-muted)' }}>لا توجد حركات مسجلة لهذا الصنف بعد</div>
        ) : (
          <div style={{ maxHeight: 380, overflowY: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'right', fontSize: '0.82rem' }}>
              <thead>
                <tr style={{ background: 'var(--bg)', borderBottom: '1px solid var(--border)' }}>
                  <th style={{ padding: 8 }}>التاريخ</th>
                  <th style={{ padding: 8 }}>نوع الحركة</th>
                  <th style={{ padding: 8 }}>التغيير (كجم)</th>
                  <th style={{ padding: 8 }}>الجهة / البيان</th>
                </tr>
              </thead>
              <tbody>
                {movements.map((m) => {
                  const ml = MOVEMENT_LABELS[m.movement_type] || { label: m.movement_type, color: 'var(--text-primary)' };
                  return (
                    <tr key={m.id} style={{ borderBottom: '1px solid var(--border)' }}>
                      <td style={{ padding: 8, whiteSpace: 'nowrap' }}>{fmtDate(m.date)}</td>
                      <td style={{ padding: 8, fontWeight: 700, color: ml.color }}>{ml.label}</td>
                      <td style={{ padding: 8, fontWeight: 800, color: m.weight_delta >= 0 ? '#16A34A' : '#DC2626' }}>
                        {m.weight_delta > 0 ? `+${fmt(m.weight_delta)}` : fmt(m.weight_delta)} كجم
                      </td>
                      <td style={{ padding: 8, fontSize: '0.76rem' }}>
                        {m.party_label && <strong>{m.party_label} </strong>}
                        {m.notes}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Modal>

      <ConfirmModal
        isOpen={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
        title="تأكيد الحذف"
        message={`هل أنت متأكد من حذف الصنف "${deleteTarget?.product}"؟`}
      />
    </div>
  );
};

export default FactoryInventoryPage;
