import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  ShoppingCart, Plus, Search, Trash2, FileSpreadsheet, Printer, CheckCircle2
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
  customer: { label: 'عميل', bg: '#E0F2FE', color: '#0284C7' },
  supplier: { label: 'مورد خامات', bg: '#FEF3C7', color: '#B45309' },
  extrusion: { label: 'مصنع تشغيل', bg: '#EDE9FE', color: '#7C3AED' },
};

const CHANNELS = {
  cash: 'نقدي / الخزينة',
  bank: 'تحويل بنكي',
  instapay: 'انستاباي',
  wallet: 'محفظة إلكترونية',
  check: 'شيك',
};

const createEmptySaleForm = () => ({
  date: format(new Date(), 'yyyy-MM-dd'),
  party_key: '',
  inventory_id: '',
  gross_weight: '',
  return_weight: '',
  discount_weight: '',
  unit_price: '',
  allowed_discount: '',
  paid_amount: '',
  payment_channel: 'cash',
  reference_number: '',
  notes: '',
  sync_to_treasury: false,
  apply_return_offset: false,
  offset_return_inventory_id: '',
  offset_return_item: '',
  offset_return_weight: '',
  offset_return_price: '',
  offset_return_amount: '',
});

const FactorySalesPage = () => {
  const [sales, setSales] = useState([]);
  const [summary, setSummary] = useState({});
  const [parties, setParties] = useState([]);
  const [inventoryList, setInventoryList] = useState([]);
  const [loading, setLoading] = useState(true);

  // Filters
  const [partyTypeFilter, setPartyTypeFilter] = useState('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [search, setSearch] = useState('');

  // Modal
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [form, setForm] = useState(createEmptySaleForm());
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [sRes, pRes, cRes] = await Promise.all([
        factoryCommerceService.getSales({
          party_type: partyTypeFilter,
          dateFrom: dateFrom || undefined,
          dateTo: dateTo || undefined,
          search: search || undefined,
        }),
        factoryCommerceService.getParties(),
        factoryCommerceService.getCatalog(),
      ]);
      if (sRes.success) {
        setSales(sRes.data.sales || []);
        setSummary(sRes.data.summary || {});
      }
      if (pRes.success) setParties(pRes.data.parties || []);
      if (cRes.success) setInventoryList(cRes.data.inventory || []);
    } catch {
      toast.error('تعذر تحميل فواتير مبيعات المصنع');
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

  const selectedInv = useMemo(
    () => inventoryList.find((i) => String(i.id) === String(form.inventory_id)) || null,
    [inventoryList, form.inventory_id]
  );

  const live = useMemo(() => {
    const gross = Number(form.gross_weight || 0);
    const ret = Number(form.return_weight || 0);
    const disc = Number(form.discount_weight || 0);
    const netW = Math.max(0, gross - ret - disc);
    const price = Number(form.unit_price || 0);
    const allow = Number(form.allowed_discount || 0);
    const total = netW > 0 ? Math.max(0, netW * price - allow) : 0;
    const offW = Number(form.offset_return_weight || 0);
    const offP = Number(form.offset_return_price || 0);
    const offAmtRaw = Number(form.offset_return_amount || 0);
    const offsetAmt = form.apply_return_offset
      ? (offAmtRaw > 0 ? offAmtRaw : offW * offP)
      : 0;
    const prevSigned = Number(selectedParty?.signed_balance_for_us || 0);
    const paid = Number(form.paid_amount || 0);
    // In sale: +total adds to what party owes us, -paid & -offsetAmt reduce what party owes us (or add to their credit)
    const afterSigned = prevSigned + total - paid - offsetAmt;
    return { netW, total, offsetAmt, prevSigned, afterSigned };
  }, [form, selectedParty]);

  const handleInventoryChange = (invId) => {
    const item = inventoryList.find((i) => String(i.id) === String(invId));
    setForm((prev) => ({
      ...prev,
      inventory_id: invId,
      unit_price: item && Number(item.price_per_kg) > 0 && !prev.unit_price ? String(item.price_per_kg) : prev.unit_price,
    }));
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (!form.party_key) return toast.error('يرجى اختيار الطرف (عميل أو مورد)');
    if (live.netW <= 0 && live.offsetAmt <= 0) {
      return toast.error('يرجى إدخال أوزان البيع أو قيمة المرتجع للمقاصة');
    }
    if (live.netW > 0 && !form.inventory_id) return toast.error('يرجى اختيار الصنف من المخزن');
    if (live.netW > 0 && selectedInv && live.netW > Number(selectedInv.available_quantity || 0)) {
      return toast.error(`المتاح بالمخزن (${fmt(selectedInv.available_quantity, 1)} كجم) أقل من الوزن المطلوب!`);
    }

    const [party_type, party_id] = form.party_key.split(':');
    setSubmitting(true);
    try {
      await factoryCommerceService.createSale({
        date: form.date,
        party_type,
        party_id: Number(party_id),
        inventory_id: form.inventory_id ? Number(form.inventory_id) : null,
        gross_weight: Number(form.gross_weight || 0),
        return_weight: Number(form.return_weight || 0),
        discount_weight: Number(form.discount_weight || 0),
        unit_price: Number(form.unit_price || 0),
        allowed_discount: Number(form.allowed_discount || 0),
        paid_amount: Number(form.paid_amount || 0),
        payment_channel: form.payment_channel,
        reference_number: form.reference_number,
        notes: form.notes,
        sync_to_treasury: form.sync_to_treasury,
        apply_return_offset: !!form.apply_return_offset,
        offset_return_inventory_id: form.offset_return_inventory_id ? Number(form.offset_return_inventory_id) : null,
        offset_return_item: form.offset_return_item,
        offset_return_weight: Number(form.offset_return_weight || 0),
        offset_return_price: Number(form.offset_return_price || 0),
        offset_return_amount: Number(live.offsetAmt || 0),
      });
      toast.success('تم تسجيل الفاتورة وتحديث المخزن والحساب بنجاح');
      setIsModalOpen(false);
      setForm(createEmptySaleForm());
      loadData();
    } catch (err) {
      toast.error(err.response?.data?.message || 'تعذر حفظ فاتورة المبيعات');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await factoryCommerceService.deleteSale(deleteTarget.id);
      toast.success('تم حذف الفاتورة وإعادة الكمية للمخزن');
      setDeleteTarget(null);
      loadData();
    } catch (err) {
      toast.error(err.response?.data?.message || 'تعذر الحذف');
    }
  };

  const handleExportExcel = () => {
    const rows = sales.map((s) => ({
      'رقم الفاتورة': s.invoice_number,
      'التاريخ': fmtDate(s.date),
      'نوع الطرف': PARTY_BADGE[s.party_type]?.label || s.party_type,
      'اسم الطرف': s.party_name,
      'الصنف': s.item_name,
      'الوزن الصافي (كجم)': s.net_weight,
      'سعر الكيلو': s.unit_price,
      'الإجمالي': s.total_amount,
      'المدفوع': s.paid_amount,
      'ملاحظات': s.notes || '',
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'مبيعات_المصنع');
    XLSX.writeFile(wb, 'مبيعات_المصنع.xlsx');
  };

  return (
    <div className="page-container" style={{ direction: 'rtl' }}>
      <div className="page-header" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 18 }}>
        <div>
          <h1 className="page-title" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <ShoppingCart size={26} color="var(--primary)" />
            مبيعات المصنع
          </h1>
          <p className="page-subtitle">فواتير البيع من مخزن المصنع للعملاء أو الموردين مع الخصم الفوري من المتاح بالمخزن وتحديث كشف الحساب</p>
        </div>
        <div className="no-print" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <button className="btn btn-outline btn-sm" onClick={handleExportExcel}>
            <FileSpreadsheet size={16} /> تصدير Excel
          </button>
          <button className="btn btn-outline btn-sm" onClick={() => window.print()}>
            <Printer size={16} /> طباعة
          </button>
          <button className="btn btn-primary" onClick={() => { setForm(createEmptySaleForm()); setIsModalOpen(true); }}>
            <Plus size={18} /> فاتورة مبيعات جديدة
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
          <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>إجمالي الوزن المباع</div>
          <div style={{ fontSize: '1.3rem', fontWeight: 800, color: '#0284C7' }}>{fmt(summary.total_weight, 1)} كجم</div>
        </div>
        <div className="card" style={{ padding: '14px 16px' }}>
          <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>إجمالي قيمة المبيعات</div>
          <div style={{ fontSize: '1.3rem', fontWeight: 800, color: '#16A34A' }}>{fmt(summary.total_amount)} ج.م</div>
        </div>
        <div className="card" style={{ padding: '14px 16px' }}>
          <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>إجمالي التحصيل</div>
          <div style={{ fontSize: '1.3rem', fontWeight: 800, color: '#7C3AED' }}>{fmt(summary.total_paid)} ج.م</div>
        </div>
      </div>

      {/* Filters */}
      <div className="card no-print" style={{ padding: 14, marginBottom: 14, display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
        <select className="form-input" style={{ width: 'auto' }} value={partyTypeFilter} onChange={(e) => setPartyTypeFilter(e.target.value)}>
          <option value="all">كل الأطراف (عملاء وموردين)</option>
          <option value="customer">عملاء فقط</option>
          <option value="supplier">موردين خامات فقط</option>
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
          ) : sales.length === 0 ? (
            <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-muted)' }}>لا توجد فواتير مبيعات مسجلة بالمصنع بعد</div>
          ) : (
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'right', fontSize: '0.84rem' }}>
              <thead>
                <tr style={{ background: 'var(--bg)', borderBottom: '2px solid var(--border)' }}>
                  <th style={{ padding: '10px 8px' }}>رقم الفاتورة</th>
                  <th style={{ padding: '10px 8px' }}>التاريخ</th>
                  <th style={{ padding: '10px 8px' }}>الطرف (عميل / مورد)</th>
                  <th style={{ padding: '10px 8px' }}>الصنف</th>
                  <th style={{ padding: '10px 8px' }}>صافي الوزن</th>
                  <th style={{ padding: '10px 8px' }}>السعر</th>
                  <th style={{ padding: '10px 8px' }}>الإجمالي</th>
                  <th style={{ padding: '10px 8px' }}>المدفوع</th>
                  <th style={{ padding: '10px 8px' }}>الخزينة</th>
                  <th className="no-print" style={{ padding: '10px 8px' }}>حذف</th>
                </tr>
              </thead>
              <tbody>
                {sales.map((s) => {
                  const badge = PARTY_BADGE[s.party_type] || PARTY_BADGE.customer;
                  return (
                    <tr key={s.id} style={{ borderBottom: '1px solid var(--border)' }}>
                      <td style={{ padding: '9px 8px', fontWeight: 800, color: 'var(--primary)' }}>{s.invoice_number}</td>
                      <td style={{ padding: '9px 8px', whiteSpace: 'nowrap' }}>{fmtDate(s.date)}</td>
                      <td style={{ padding: '9px 8px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <span style={{ background: badge.bg, color: badge.color, padding: '2px 7px', borderRadius: 99, fontSize: '0.7rem', fontWeight: 700 }}>
                            {badge.label}
                          </span>
                          <span style={{ fontWeight: 700 }}>{s.party_name}</span>
                        </div>
                      </td>
                      <td style={{ padding: '9px 8px', fontWeight: 600 }}>{s.item_name}</td>
                      <td style={{ padding: '9px 8px', fontWeight: 700 }}>{fmt(s.net_weight, 1)} كجم</td>
                      <td style={{ padding: '9px 8px' }}>{fmt(s.unit_price)}</td>
                      <td style={{ padding: '9px 8px', fontWeight: 800, color: '#0284C7' }}>
                        {fmt(s.total_amount)} ج.م
                        {s.apply_return_offset && Number(s.offset_return_amount) > 0 && (
                          <div style={{ fontSize: '0.72rem', color: '#7C3AED', fontWeight: 700 }}>
                            مقاصة مرتجع: -{fmt(s.offset_return_amount)} ج.م
                          </div>
                        )}
                      </td>
                      <td style={{ padding: '9px 8px', fontWeight: 700, color: '#16A34A' }}>{fmt(s.paid_amount)} ج.م</td>
                      <td style={{ padding: '9px 8px' }}>
                        {s.synced_to_treasury ? (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: '0.72rem', color: '#16A34A', fontWeight: 700 }}>
                            <CheckCircle2 size={13} /> بالخزينة
                          </span>
                        ) : '-'}
                      </td>
                      <td className="no-print" style={{ padding: '9px 8px' }}>
                        <button className="btn btn-outline btn-sm" style={{ padding: '4px 7px', color: '#DC2626' }} onClick={() => setDeleteTarget(s)}>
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

      {/* ADD SALE MODAL */}
      <Modal isOpen={isModalOpen} onClose={() => setIsModalOpen(false)} title="تسجيل فاتورة مبيعات مصنع" maxWidth="680px">
        <form onSubmit={handleSave} style={{ display: 'grid', gap: 12 }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: 10 }}>
            <div>
              <label className="form-label">التاريخ *</label>
              <input type="date" className="form-input" required value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
            </div>
            <div>
              <label className="form-label">الطرف (عميل أو مورد) *</label>
              <select className="form-input" required value={form.party_key} onChange={(e) => setForm({ ...form, party_key: e.target.value })}>
                <option value="">-- اختر العميل أو المورد --</option>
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
              background: live.prevSigned > 0.01 ? '#FEF2F2' : live.prevSigned < -0.01 ? '#EFF6FF' : '#F0FDF4',
              border: `1px solid ${live.prevSigned > 0.01 ? '#FECACA' : live.prevSigned < -0.01 ? '#BFDBFE' : '#BBF7D0'}`,
              color: live.prevSigned > 0.01 ? '#B91C1C' : live.prevSigned < -0.01 ? '#1D4ED8' : '#15803D',
            }}>
              <span>
                {live.prevSigned > 0.01
                  ? `⚠️ الرصيد الحالي (${selectedParty.name}): عليه مديونية ${fmt(live.prevSigned)} ج.م`
                  : live.prevSigned < -0.01
                    ? `💳 الرصيد الحالي (${selectedParty.name}): له رصيد دائن ${fmt(Math.abs(live.prevSigned))} ج.م`
                    : `✓ الرصيد الحالي (${selectedParty.name}): حساب خالص (0.00 ج.م)`}
              </span>
              {selectedParty.party_type === 'extrusion' && (
                <span>رصيد الخام بالمكبس: {fmt(selectedParty.remaining_weight, 2)} كجم</span>
              )}
            </div>
          )}

          <div>
            <label className="form-label">الصنف من المخزن (يُظهر الوزن المتاح) {!form.apply_return_offset ? '*' : '(اختياري عند المقاصة فقط)'}</label>
            <select className="form-input" required={!form.apply_return_offset} value={form.inventory_id} onChange={(e) => handleInventoryChange(e.target.value)}>
              <option value="">-- اختر الصنف من المخزن --</option>
              {inventoryList.map((inv) => (
                <option key={inv.id} value={inv.id} disabled={Number(inv.available_quantity) <= 0}>
                  {inv.product} ({inv.company || 'عام'}) — المتاح: {fmt(inv.available_quantity, 1)} كجم
                </option>
              ))}
            </select>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10 }}>
            <div>
              <label className="form-label">الوزن الفعلي (كجم) {!form.apply_return_offset ? '*' : ''}</label>
              <input type="number" step="0.01" className="form-input" required={!form.apply_return_offset} value={form.gross_weight} onChange={(e) => setForm({ ...form, gross_weight: e.target.value })} />
            </div>
            <div>
              <label className="form-label">وزن مرتجع (خصم من الوزن)</label>
              <input type="number" step="0.01" className="form-input" value={form.return_weight} onChange={(e) => setForm({ ...form, return_weight: e.target.value })} />
            </div>
            <div>
              <label className="form-label">خصم وزن</label>
              <input type="number" step="0.01" className="form-input" value={form.discount_weight} onChange={(e) => setForm({ ...form, discount_weight: e.target.value })} />
            </div>
            <div>
              <label className="form-label">سعر الكيلو {!form.apply_return_offset ? '*' : ''}</label>
              <input type="number" step="0.01" className="form-input" required={!form.apply_return_offset} value={form.unit_price} onChange={(e) => setForm({ ...form, unit_price: e.target.value })} />
            </div>
          </div>

          {/* Return & Offset Section (مرتجع ومقاصة على الحساب) */}
          <div style={{ border: '1px dashed #7C3AED', borderRadius: 10, padding: 12, background: form.apply_return_offset ? '#F5F3FF' : 'transparent' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: '0.86rem', fontWeight: 800, color: '#6D28D9' }}>
              <input
                type="checkbox"
                checked={!!form.apply_return_offset}
                onChange={(e) => setForm({ ...form, apply_return_offset: e.target.checked })}
              />
              مرتجع بضاعة مع مقاصة مالية (تخصم من المديونية أو تُضاف لرصيد الطرف)
            </label>

            {form.apply_return_offset && (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8, marginTop: 10 }}>
                <div style={{ gridColumn: 'span 2' }}>
                  <label className="form-label" style={{ fontSize: '0.76rem' }}>الصنف المرتجع (يُرد للمخزن)</label>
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
                    <option value="">-- اختر الصنف المرتجع (اختياري) --</option>
                    {inventoryList.map((inv) => (
                      <option key={inv.id} value={inv.id}>{inv.product} ({inv.company || 'عام'})</option>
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
                  <label className="form-label" style={{ fontSize: '0.76rem' }}>اسم الصنف (إن لم يوجد بالمخزن)</label>
                  <input
                    className="form-input"
                    value={form.offset_return_item}
                    onChange={(e) => setForm({ ...form, offset_return_item: e.target.value })}
                    placeholder="مثال: قطاع ألومنيوم مرتجع"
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

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10 }}>
            <div>
              <label className="form-label">الخصم المسموح به</label>
              <input type="number" step="0.01" className="form-input" value={form.allowed_discount} onChange={(e) => setForm({ ...form, allowed_discount: e.target.value })} />
            </div>
            <div>
              <label className="form-label">المبلغ المدفوع</label>
              <input type="number" step="0.01" className="form-input" value={form.paid_amount} onChange={(e) => setForm({ ...form, paid_amount: e.target.value })} />
            </div>
            <div>
              <label className="form-label">قناة الدفع</label>
              <select className="form-input" value={form.payment_channel} onChange={(e) => setForm({ ...form, payment_channel: e.target.value })}>
                {Object.entries(CHANNELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </div>
            <div>
              <label className="form-label">رقم المرجع</label>
              <input className="form-input" value={form.reference_number} onChange={(e) => setForm({ ...form, reference_number: e.target.value })} />
            </div>
          </div>

          <div>
            <label className="form-label">ملاحظات</label>
            <input className="form-input" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </div>

          {Number(form.paid_amount || 0) > 0 && (
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: '0.84rem', color: '#065F46', fontWeight: 700 }}>
              <input type="checkbox" checked={!!form.sync_to_treasury} onChange={(e) => setForm({ ...form, sync_to_treasury: e.target.checked })} />
              ترحيل التحصيل تلقائياً إلى خزينة المصنع
            </label>
          )}

          <div style={{ padding: 10, borderRadius: 8, background: 'var(--bg)', display: 'flex', gap: 16, fontSize: '0.84rem', flexWrap: 'wrap' }}>
            <span><strong>صافي الوزن:</strong> {fmt(live.netW, 2)} كجم</span>
            <span><strong>إجمالي الفاتورة:</strong> <strong style={{ color: '#0284C7' }}>{fmt(live.total)} ج.م</strong></span>
            {live.offsetAmt > 0 && <span><strong>مقاصة المرتجع:</strong> <strong style={{ color: '#7C3AED' }}>-{fmt(live.offsetAmt)} ج.م</strong></span>}
            {selectedParty && (
              <span>
                <strong>الرصيد المتوقع بعد العملية:</strong>{' '}
                <strong style={{ color: live.afterSigned > 0.01 ? '#B91C1C' : live.afterSigned < -0.01 ? '#1D4ED8' : '#15803D' }}>
                  {live.afterSigned > 0.01
                    ? `عليه ${fmt(live.afterSigned)} ج.م`
                    : live.afterSigned < -0.01
                      ? `له ${fmt(Math.abs(live.afterSigned))} ج.م`
                      : 'خالص (0.00)'}
                </strong>
              </span>
            )}
            {selectedInv && <span><strong>المتبقي بالمخزن:</strong> {fmt(Math.max(0, Number(selectedInv.available_quantity) - live.netW), 2)} كجم</span>}
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn btn-outline" onClick={() => setIsModalOpen(false)}>إلغاء</button>
            <button type="submit" className="btn btn-primary" disabled={submitting}>{submitting ? 'جاري الحفظ...' : 'إصدار الفاتورة وخصم المخزن'}</button>
          </div>
        </form>
      </Modal>

      <ConfirmModal
        isOpen={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
        title="تأكيد حذف الفاتورة"
        message={`هل أنت متأكد من حذف الفاتورة "${deleteTarget?.invoice_number}"؟ سيتم إعادة الوزن (${fmt(deleteTarget?.net_weight, 1)} كجم) إلى المخزن وعكس قيد الحساب والخزينة.`}
      />
    </div>
  );
};

export default FactorySalesPage;
