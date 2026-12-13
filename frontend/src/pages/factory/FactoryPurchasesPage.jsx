import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Truck, Plus, Search, Trash2, FileSpreadsheet, Printer, CheckCircle2
} from 'lucide-react';
import toast from 'react-hot-toast';
import { format } from 'date-fns';
import * as XLSX from 'xlsx';
import { factoryCommerceService } from '../../services/factoryCommerce.service';
import Modal from '../../components/common/Modal';
import ConfirmModal from '../../components/common/ConfirmModal';

const fmt = (n, d = 2) => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const fmtDate = (d) => {
  if (!d) return '-';
  try { return format(new Date(d), 'yyyy/MM/dd'); } catch { return String(d).slice(0, 10); }
};

const PARTY_BADGE = {
  supplier: { label: 'مورد خامات', bg: '#FEF3C7', color: '#B45309' },
  customer: { label: 'عميل', bg: '#E0F2FE', color: '#0284C7' },
  extrusion: { label: 'مصنع تشغيل', bg: '#EDE9FE', color: '#7C3AED' },
};

const METHODS = {
  cash: 'نقدي / الخزينة',
  bank: 'تحويل بنكي',
  instapay: 'انستاباي',
  wallet: 'محفظة',
  check: 'شيك بنكي',
};

const CATEGORIES = ['خامات وخردة', 'قوالب منتجة', 'قطاعات ألومنيوم', 'مستلزمات تشغيل'];

const createEmptyPurchaseForm = () => ({
  date: format(new Date(), 'yyyy-MM-dd'),
  party_key: '',
  inventory_id: '',
  item_name: '',
  company: 'خامات وخردة',
  port_weight: '',
  car_shortage: '',
  actual_weight: '',
  return_weight: '',
  discount_weight: '',
  unit_price: '',
  paid_amount: '',
  payment_method: 'cash',
  bank_name: '',
  check_number: '',
  check_due_date: '',
  notes: '',
  sync_to_expense: false,
  apply_return_offset: false,
  offset_return_inventory_id: '',
  offset_return_item: '',
  offset_return_weight: '',
  offset_return_price: '',
  offset_return_amount: '',
});

const FactoryPurchasesPage = () => {
  const [purchases, setPurchases] = useState([]);
  const [summary, setSummary] = useState({});
  const [parties, setParties] = useState([]);
  const [inventoryList, setInventoryList] = useState([]);
  const [knownItems, setKnownItems] = useState([]);
  const [loading, setLoading] = useState(true);

  const [partyTypeFilter, setPartyTypeFilter] = useState('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [search, setSearch] = useState('');

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [form, setForm] = useState(createEmptyPurchaseForm());
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [pRes, parRes, catRes] = await Promise.all([
        factoryCommerceService.getPurchases({
          party_type: partyTypeFilter,
          dateFrom: dateFrom || undefined,
          dateTo: dateTo || undefined,
          search: search || undefined,
        }),
        factoryCommerceService.getParties(),
        factoryCommerceService.getCatalog(),
      ]);
      if (pRes.success) {
        setPurchases(pRes.data.purchases || []);
        setSummary(pRes.data.summary || {});
      }
      if (parRes.success) setParties(parRes.data.parties || []);
      if (catRes.success) {
        setInventoryList(catRes.data.inventory || []);
        setKnownItems(catRes.data.known_items || []);
      }
    } catch {
      toast.error('تعذر تحميل فواتير مشتريات المصنع');
    } finally {
      setLoading(false);
    }
  }, [partyTypeFilter, dateFrom, dateTo, search]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const selectedParty = useMemo(
    () => parties.find((p) => p.key === form.party_key) || null,
    [parties, form.party_key]
  );

  const selectedOffsetInv = useMemo(
    () => inventoryList.find((i) => String(i.id) === String(form.offset_return_inventory_id)) || null,
    [inventoryList, form.offset_return_inventory_id]
  );

  const live = useMemo(() => {
    const act = Number(form.actual_weight || 0);
    const ret = Number(form.return_weight || 0);
    const disc = Number(form.discount_weight || 0);
    const netW = Math.max(0, act - ret - disc);
    const price = Number(form.unit_price || 0);
    const total = netW > 0 ? netW * price : 0;
    const offW = Number(form.offset_return_weight || 0);
    const offP = Number(form.offset_return_price || 0);
    const offAmtRaw = Number(form.offset_return_amount || 0);
    const offsetAmt = form.apply_return_offset
      ? (offAmtRaw > 0 ? offAmtRaw : offW * offP)
      : 0;
    const prevSigned = Number(selectedParty?.signed_balance_for_us || 0);
    const paid = Number(form.paid_amount || 0);
    // In purchase: -total increases payable to supplier, +paid & +offsetAmt reduce payable (or add credit for us)
    const afterSigned = prevSigned - total + paid + offsetAmt;
    return { netW, total, offsetAmt, prevSigned, afterSigned };
  }, [form, selectedParty]);

  const handleSelectExistingInv = (invId) => {
    if (!invId) {
      setForm((p) => ({ ...p, inventory_id: '' }));
      return;
    }
    const found = inventoryList.find((x) => String(x.id) === String(invId));
    setForm((p) => ({
      ...p,
      inventory_id: invId,
      item_name: found ? found.product : p.item_name,
      company: found ? (found.company || 'خامات وخردة') : p.company,
    }));
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (!form.party_key) return toast.error('يرجى اختيار الطرف (مورد أو عميل)');
    if (live.netW <= 0 && live.offsetAmt <= 0) {
      return toast.error('يرجى إدخال أوزان الشراء أو قيمة المرتجع للمقاصة');
    }
    if (live.netW > 0 && !form.inventory_id && !form.item_name.trim()) {
      return toast.error('يرجى تحديد أو كتابة الصنف / الخامة');
    }
    if (form.apply_return_offset && Number(form.offset_return_weight || 0) > 0 && selectedOffsetInv && Number(form.offset_return_weight) > Number(selectedOffsetInv.available_quantity || 0)) {
      return toast.error(`المتاح بالمخزن من "${selectedOffsetInv.product}" (${fmt(selectedOffsetInv.available_quantity, 1)} كجم) لا يكفي لخصم المرتجع!`);
    }

    const [party_type, party_id] = form.party_key.split(':');
    setSubmitting(true);
    try {
      await factoryCommerceService.createPurchase({
        date: form.date,
        party_type,
        party_id: Number(party_id),
        inventory_id: form.inventory_id ? Number(form.inventory_id) : undefined,
        item_name: form.item_name.trim(),
        company: form.company,
        port_weight: Number(form.port_weight || 0),
        car_shortage: Number(form.car_shortage || 0),
        actual_weight: Number(form.actual_weight || 0),
        return_weight: Number(form.return_weight || 0),
        discount_weight: Number(form.discount_weight || 0),
        unit_price: Number(form.unit_price || 0),
        paid_amount: Number(form.paid_amount || 0),
        payment_method: form.payment_method,
        bank_name: form.bank_name,
        check_number: form.check_number,
        check_due_date: form.check_due_date || null,
        notes: form.notes,
        sync_to_expense: form.sync_to_expense,
        apply_return_offset: !!form.apply_return_offset,
        offset_return_inventory_id: form.offset_return_inventory_id ? Number(form.offset_return_inventory_id) : null,
        offset_return_item: form.offset_return_item,
        offset_return_weight: Number(form.offset_return_weight || 0),
        offset_return_price: Number(form.offset_return_price || 0),
        offset_return_amount: Number(live.offsetAmt || 0),
      });
      toast.success('تم تسجيل الفاتورة وتحديث المخزن والحساب بنجاح');
      setIsModalOpen(false);
      setForm(createEmptyPurchaseForm());
      loadData();
    } catch (err) {
      toast.error(err.response?.data?.message || 'تعذر حفظ فاتورة الشراء');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await factoryCommerceService.deletePurchase(deleteTarget.id);
      toast.success('تم حذف فاتورة المشتريات وخصمها من المخزن');
      setDeleteTarget(null);
      loadData();
    } catch (err) {
      toast.error(err.response?.data?.message || 'تعذر الحذف');
    }
  };

  const handleExportExcel = () => {
    const rows = purchases.map((p) => ({
      'رقم الفاتورة': p.invoice_number,
      'التاريخ': fmtDate(p.date),
      'نوع الطرف': PARTY_BADGE[p.party_type]?.label || p.party_type,
      'اسم الطرف': p.party_name,
      'الصنف / الخامة': p.item_name,
      'الصافي (كجم)': p.net_weight,
      'السعر': p.unit_price,
      'الإجمالي': p.total_amount,
      'المدفوع': p.paid_amount,
      'ملاحظات': p.notes || '',
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'مشتريات_المصنع');
    XLSX.writeFile(wb, 'مشتريات_المصنع.xlsx');
  };

  return (
    <div className="page-container" style={{ direction: 'rtl' }}>
      <div className="page-header" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 18 }}>
        <div>
          <h1 className="page-title" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Truck size={26} color="var(--primary)" />
            مشتريات المصنع
          </h1>
          <p className="page-subtitle">توريد وشراء الخامات والمنتجات من الموردين أو العملاء مع الإضافة الفورية لرصيد المخزن وتحديث كشف الحساب</p>
        </div>
        <div className="no-print" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <button className="btn btn-outline btn-sm" onClick={handleExportExcel}>
            <FileSpreadsheet size={16} /> تصدير Excel
          </button>
          <button className="btn btn-outline btn-sm" onClick={() => window.print()}>
            <Printer size={16} /> طباعة
          </button>
          <button className="btn btn-primary" onClick={() => { setForm(createEmptyPurchaseForm()); setIsModalOpen(true); }}>
            <Plus size={18} /> فاتورة مشتريات جديدة
          </button>
        </div>
      </div>

      {/* KPIs */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 190px), 1fr))', gap: 12, marginBottom: 18 }}>
        <div className="card" style={{ padding: '14px 16px' }}>
          <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>عدد الفواتير</div>
          <div style={{ fontSize: '1.35rem', fontWeight: 800, color: 'var(--primary)' }}>{summary.count || 0}</div>
        </div>
        <div className="card" style={{ padding: '14px 16px' }}>
          <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>إجمالي الوزن المورّد</div>
          <div style={{ fontSize: '1.3rem', fontWeight: 800, color: '#0284C7' }}>{fmt(summary.total_weight, 1)} كجم</div>
        </div>
        <div className="card" style={{ padding: '14px 16px' }}>
          <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>إجمالي قيمة المشتريات</div>
          <div style={{ fontSize: '1.3rem', fontWeight: 800, color: '#D97706' }}>{fmt(summary.total_amount)} ج.م</div>
        </div>
        <div className="card" style={{ padding: '14px 16px' }}>
          <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>إجمالي السداد</div>
          <div style={{ fontSize: '1.3rem', fontWeight: 800, color: '#16A34A' }}>{fmt(summary.total_paid)} ج.م</div>
        </div>
      </div>

      {/* Filters */}
      <div className="card no-print" style={{ padding: 14, marginBottom: 14, display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
        <select className="form-input" style={{ width: 'auto' }} value={partyTypeFilter} onChange={(e) => setPartyTypeFilter(e.target.value)}>
          <option value="all">كل الأطراف (موردين وعملاء)</option>
          <option value="supplier">موردين خامات فقط</option>
          <option value="customer">عملاء فقط (مقاصة/شراء)</option>
          <option value="extrusion">مصانع تشغيل فقط</option>
        </select>
        <input type="date" className="form-input" style={{ width: 'auto' }} value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
        <span>إلى</span>
        <input type="date" className="form-input" style={{ width: 'auto' }} value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
        <div style={{ flex: '1 1 200px', position: 'relative' }}>
          <Search size={15} style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
          <input className="form-input" style={{ paddingRight: 32 }} placeholder="بحث برقم الفاتورة، الاسم، الصنف..." value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
      </div>

      <div className="card">
        <div style={{ overflowX: 'auto' }}>
          {loading ? (
            <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-muted)' }}>جاري التحميل...</div>
          ) : purchases.length === 0 ? (
            <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-muted)' }}>لا توجد فواتير مشتريات مسجلة بالمصنع بعد</div>
          ) : (
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'right', fontSize: '0.84rem' }}>
              <thead>
                <tr style={{ background: 'var(--bg)', borderBottom: '2px solid var(--border)' }}>
                  <th style={{ padding: '10px 8px' }}>رقم الفاتورة</th>
                  <th style={{ padding: '10px 8px' }}>التاريخ</th>
                  <th style={{ padding: '10px 8px' }}>الطرف (مورد / عميل)</th>
                  <th style={{ padding: '10px 8px' }}>الصنف / الخامة</th>
                  <th style={{ padding: '10px 8px' }}>الوزن الصافي</th>
                  <th style={{ padding: '10px 8px' }}>السعر</th>
                  <th style={{ padding: '10px 8px' }}>الإجمالي</th>
                  <th style={{ padding: '10px 8px' }}>المدفوع</th>
                  <th style={{ padding: '10px 8px' }}>المصروفات</th>
                  <th className="no-print" style={{ padding: '10px 8px' }}>حذف</th>
                </tr>
              </thead>
              <tbody>
                {purchases.map((p) => {
                  const badge = PARTY_BADGE[p.party_type] || PARTY_BADGE.supplier;
                  return (
                    <tr key={p.id} style={{ borderBottom: '1px solid var(--border)' }}>
                      <td style={{ padding: '9px 8px', fontWeight: 800, color: 'var(--primary)' }}>{p.invoice_number}</td>
                      <td style={{ padding: '9px 8px', whiteSpace: 'nowrap' }}>{fmtDate(p.date)}</td>
                      <td style={{ padding: '9px 8px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <span style={{ background: badge.bg, color: badge.color, padding: '2px 7px', borderRadius: 99, fontSize: '0.7rem', fontWeight: 700 }}>
                            {badge.label}
                          </span>
                          <span style={{ fontWeight: 700 }}>{p.party_name}</span>
                        </div>
                      </td>
                      <td style={{ padding: '9px 8px', fontWeight: 600 }}>{p.item_name}</td>
                      <td style={{ padding: '9px 8px', fontWeight: 700 }}>{fmt(p.net_weight, 1)} كجم</td>
                      <td style={{ padding: '9px 8px' }}>{fmt(p.unit_price)}</td>
                      <td style={{ padding: '9px 8px', fontWeight: 800, color: '#D97706' }}>
                        {fmt(p.total_amount)} ج.م
                        {p.apply_return_offset && Number(p.offset_return_amount) > 0 && (
                          <div style={{ fontSize: '0.72rem', color: '#7C3AED', fontWeight: 700 }}>
                            مقاصة مرتجع: -{fmt(p.offset_return_amount)} ج.م
                          </div>
                        )}
                      </td>
                      <td style={{ padding: '9px 8px', fontWeight: 700, color: '#16A34A' }}>{fmt(p.paid_amount)} ج.م</td>
                      <td style={{ padding: '9px 8px' }}>
                        {p.synced_to_expense ? (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: '0.72rem', color: '#16A34A', fontWeight: 700 }}>
                            <CheckCircle2 size={13} /> بالمصروفات
                          </span>
                        ) : '-'}
                      </td>
                      <td className="no-print" style={{ padding: '9px 8px' }}>
                        <button className="btn btn-outline btn-sm" style={{ padding: '4px 7px', color: '#DC2626' }} onClick={() => setDeleteTarget(p)}>
                          <Trash2 size={14} />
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

      {/* ADD PURCHASE MODAL */}
      <Modal isOpen={isModalOpen} onClose={() => setIsModalOpen(false)} title="تسجيل فاتورة مشتريات مصنع" maxWidth="700px">
        <form onSubmit={handleSave} style={{ display: 'grid', gap: 12 }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: 10 }}>
            <div>
              <label className="form-label">التاريخ *</label>
              <input type="date" className="form-input" required value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
            </div>
            <div>
              <label className="form-label">الطرف (مورد أو عميل) *</label>
              <select className="form-input" required value={form.party_key} onChange={(e) => setForm({ ...form, party_key: e.target.value })}>
                <option value="">-- اختر المورد أو العميل --</option>
                {parties.map((p) => (
                  <option key={p.key} value={p.key}>{p.display_name}</option>
                ))}
              </select>
            </div>
          </div>

          {selectedParty && (
            <div style={{
              padding: '10px 14px',
              borderRadius: 10,
              fontSize: '0.84rem',
              fontWeight: 700,
              display: 'flex',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 8,
              background: live.prevSigned > 0.01 ? '#FEF2F2' : live.prevSigned < -0.01 ? '#FFFBEB' : '#F0FDF4',
              border: `1px solid ${live.prevSigned > 0.01 ? '#FECACA' : live.prevSigned < -0.01 ? '#FDE68A' : '#BBF7D0'}`,
              color: live.prevSigned > 0.01 ? '#B91C1C' : live.prevSigned < -0.01 ? '#B45309' : '#15803D',
            }}>
              <span>
                {live.prevSigned > 0.01
                  ? `⚠️ الرصيد الحالي (${selectedParty.name}): عليه مديونية لصالحنا ${fmt(live.prevSigned)} ج.م`
                  : live.prevSigned < -0.01
                    ? `💳 الرصيد الحالي (${selectedParty.name}): له مستحقات عندنا ${fmt(Math.abs(live.prevSigned))} ج.م`
                    : `✓ الرصيد الحالي (${selectedParty.name}): حساب خالص (0.00 ج.م)`}
              </span>
              {selectedParty.party_type === 'extrusion' && (
                <span>رصيد الخام بالمكبس: {fmt(selectedParty.remaining_weight, 2)} كجم</span>
              )}
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
            <div>
              <label className="form-label">صنف موجود بالمخزن (اختياري)</label>
              <select className="form-input" value={form.inventory_id} onChange={(e) => handleSelectExistingInv(e.target.value)}>
                <option value="">-- أو اكتب صنف/خامة جديدة --</option>
                {inventoryList.map((inv) => (
                  <option key={inv.id} value={inv.id}>{inv.product} ({inv.company || 'عام'}) — متاح: {fmt(inv.available_quantity, 1)}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="form-label">اسم الصنف / الخامة {!form.apply_return_offset ? '*' : ''}</label>
              <input list="fp-known-items" className="form-input" required={!form.apply_return_offset} value={form.item_name} onChange={(e) => setForm({ ...form, item_name: e.target.value, inventory_id: '' })} placeholder="حلة وغطاء / بيليت..." />
              <datalist id="fp-known-items">{knownItems.map((it, i) => <option key={i} value={it.name} />)}</datalist>
            </div>
            <div>
              <label className="form-label">التصنيف بالمخزن</label>
              <select className="form-input" value={form.company} onChange={(e) => setForm({ ...form, company: e.target.value })}>
                {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 8 }}>
            <div>
              <label className="form-label" style={{ fontSize: '0.76rem' }}>وزن المينا</label>
              <input type="number" step="0.01" className="form-input" value={form.port_weight} onChange={(e) => setForm({ ...form, port_weight: e.target.value })} />
            </div>
            <div>
              <label className="form-label" style={{ fontSize: '0.76rem' }}>عجز السيارة</label>
              <input type="number" step="0.01" className="form-input" value={form.car_shortage} onChange={(e) => setForm({ ...form, car_shortage: e.target.value })} />
            </div>
            <div>
              <label className="form-label" style={{ fontSize: '0.76rem' }}>الوزن الفعلي {!form.apply_return_offset ? '*' : ''}</label>
              <input type="number" step="0.01" className="form-input" required={!form.apply_return_offset} value={form.actual_weight} onChange={(e) => setForm({ ...form, actual_weight: e.target.value })} />
            </div>
            <div>
              <label className="form-label" style={{ fontSize: '0.76rem' }}>مرتجع كجم (خصم وزن)</label>
              <input type="number" step="0.01" className="form-input" value={form.return_weight} onChange={(e) => setForm({ ...form, return_weight: e.target.value })} />
            </div>
            <div>
              <label className="form-label" style={{ fontSize: '0.76rem' }}>خصم وزن</label>
              <input type="number" step="0.01" className="form-input" value={form.discount_weight} onChange={(e) => setForm({ ...form, discount_weight: e.target.value })} />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10 }}>
            <div>
              <label className="form-label">سعر الكيلو {!form.apply_return_offset ? '*' : ''}</label>
              <input type="number" step="0.01" className="form-input" required={!form.apply_return_offset} value={form.unit_price} onChange={(e) => setForm({ ...form, unit_price: e.target.value })} />
            </div>
            <div>
              <label className="form-label">المدفوع (ج.م)</label>
              <input type="number" step="0.01" className="form-input" value={form.paid_amount} onChange={(e) => setForm({ ...form, paid_amount: e.target.value })} />
            </div>
            <div>
              <label className="form-label">طريقة السداد</label>
              <select className="form-input" value={form.payment_method} onChange={(e) => setForm({ ...form, payment_method: e.target.value })}>
                {Object.entries(METHODS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </div>
            <div>
              <label className="form-label">ملاحظات / مرجع</label>
              <input className="form-input" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
            </div>
          </div>

          {/* Return & Offset Section (مرتجع مشتريات ومقاصة على الحساب) */}
          <div style={{ border: '1px dashed #7C3AED', borderRadius: 10, padding: 12, background: form.apply_return_offset ? '#F5F3FF' : 'transparent' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: '0.86rem', fontWeight: 800, color: '#6D28D9' }}>
              <input
                type="checkbox"
                checked={!!form.apply_return_offset}
                onChange={(e) => setForm({ ...form, apply_return_offset: e.target.checked })}
              />
              مرتجع للمورد / الطرف مع مقاصة مالية (تخصم من مستحقاته أو تُضاف لصالحنا)
            </label>

            {form.apply_return_offset && (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8, marginTop: 10 }}>
                <div style={{ gridColumn: 'span 2' }}>
                  <label className="form-label" style={{ fontSize: '0.76rem' }}>الصنف المرجَع من المخزن (يُخصم من المتاح)</label>
                  <select
                    className="form-input"
                    value={form.offset_return_inventory_id}
                    onChange={(e) => {
                      const inv = inventoryList.find((i) => String(i.id) === e.target.value);
                      setForm((p) => ({
                        ...p,
                        offset_return_inventory_id: e.target.value,
                        offset_return_item: inv ? inv.product : p.offset_return_item,
                        offset_return_price: inv && Number(inv.price_per_kg) > 0 && !p.offset_return_price ? String(inv.price_per_kg) : p.offset_return_price,
                      }));
                    }}
                  >
                    <option value="">-- بدون خصم مخزن / اختر صنف --</option>
                    {inventoryList.map((inv) => (
                      <option key={inv.id} value={inv.id} disabled={Number(inv.available_quantity) <= 0}>
                        {inv.product} ({inv.company || 'عام'}) — متاح: {fmt(inv.available_quantity, 1)} كجم
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="form-label" style={{ fontSize: '0.76rem' }}>وزن المرتجع (كجم)</label>
                  <input
                    type="number"
                    step="0.01"
                    className="form-input"
                    value={form.offset_return_weight}
                    onChange={(e) => setForm({ ...form, offset_return_weight: e.target.value, offset_return_amount: '' })}
                  />
                </div>
                <div>
                  <label className="form-label" style={{ fontSize: '0.76rem' }}>سعر كجم المرتجع</label>
                  <input
                    type="number"
                    step="0.01"
                    className="form-input"
                    value={form.offset_return_price}
                    onChange={(e) => setForm({ ...form, offset_return_price: e.target.value, offset_return_amount: '' })}
                  />
                </div>
                <div style={{ gridColumn: 'span 2' }}>
                  <label className="form-label" style={{ fontSize: '0.76rem' }}>اسم البضاعة المرتجعة</label>
                  <input
                    className="form-input"
                    value={form.offset_return_item}
                    onChange={(e) => setForm({ ...form, offset_return_item: e.target.value })}
                    placeholder="مثال: خردة مرتجعة للمورد"
                  />
                </div>
                <div style={{ gridColumn: 'span 2' }}>
                  <label className="form-label" style={{ fontSize: '0.76rem' }}>قيمة المقاصة النهائية (ج.م)</label>
                  <input
                    type="number"
                    step="0.01"
                    className="form-input"
                    placeholder={fmt(Number(form.offset_return_weight || 0) * Number(form.offset_return_price || 0))}
                    value={form.offset_return_amount}
                    onChange={(e) => setForm({ ...form, offset_return_amount: e.target.value })}
                  />
                </div>
              </div>
            )}
          </div>

          {Number(form.paid_amount || 0) > 0 && (
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: '0.84rem', color: '#065F46', fontWeight: 700 }}>
              <input type="checkbox" checked={!!form.sync_to_expense} onChange={(e) => setForm({ ...form, sync_to_expense: e.target.checked })} />
              نقل المبلغ المسدد تلقائياً إلى المصروفات والخصم من الخزينة
            </label>
          )}

          <div style={{ padding: 10, borderRadius: 8, background: 'var(--bg)', display: 'flex', gap: 16, fontSize: '0.84rem', flexWrap: 'wrap' }}>
            <span><strong>صافي الوزن المورّد للمخزن:</strong> {fmt(live.netW, 2)} كجم</span>
            <span><strong>إجمالي الفاتورة:</strong> <strong style={{ color: '#D97706' }}>{fmt(live.total)} ج.م</strong></span>
            {live.offsetAmt > 0 && <span><strong>مقاصة المرتجع:</strong> <strong style={{ color: '#7C3AED' }}>-{fmt(live.offsetAmt)} ج.م</strong></span>}
            {selectedParty && (
              <span>
                <strong>الرصيد المتوقع بعد العملية:</strong>{' '}
                <strong style={{ color: live.afterSigned > 0.01 ? '#B91C1C' : live.afterSigned < -0.01 ? '#B45309' : '#15803D' }}>
                  {live.afterSigned > 0.01
                    ? `عليه لصالحنا ${fmt(live.afterSigned)} ج.م`
                    : live.afterSigned < -0.01
                      ? `له عندنا ${fmt(Math.abs(live.afterSigned))} ج.م`
                      : 'خالص (0.00)'}
                </strong>
              </span>
            )}
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn btn-outline" onClick={() => setIsModalOpen(false)}>إلغاء</button>
            <button type="submit" className="btn btn-primary" disabled={submitting}>{submitting ? 'جاري الحفظ...' : 'حفظ الفاتورة وتوريد للمخزن'}</button>
          </div>
        </form>
      </Modal>

      <ConfirmModal
        isOpen={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
        title="تأكيد حذف فاتورة المشتريات"
        message={`هل أنت متأكد من حذف الفاتورة "${deleteTarget?.invoice_number}"؟ سيتم خصم الكمية من المخزن وعكس أثرها من حساب الطرف والمصروفات.`}
      />
    </div>
  );
};

export default FactoryPurchasesPage;
