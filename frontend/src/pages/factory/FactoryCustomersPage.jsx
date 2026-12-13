import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Users, Plus, Upload, FileSpreadsheet, Search, Edit, Trash2, BookOpen,
  Package, CheckCircle2, AlertCircle, Download, Printer, ArrowUpRight, ArrowDownLeft
} from 'lucide-react';
import toast from 'react-hot-toast';
import * as XLSX from 'xlsx';
import { factoryCustomerService } from '../../services/factoryCustomer.service';
import { parseFactoryCustomerWorkbook, downloadFactoryCustomerTemplate } from '../../utils/factoryCustomerExcelParser';
import Modal from '../../components/common/Modal';
import ConfirmModal from '../../components/common/ConfirmModal';

const fmt = (n) => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const CATEGORY_LABELS = {
  sections: { text: 'قطاعات الإدارة', bg: '#E0F2FE', color: '#0284C7' },
  management: { text: 'حسابات الإدارة (مزدوج)', bg: '#FEF3C7', color: '#D97706' },
  both: { text: 'مشترك (قطاعات + إدارة)', bg: '#EDE9FE', color: '#7C3AED' },
};

const EMPTY_CUST_FORM = {
  customer_code: '',
  name: '',
  phone: '',
  address: '',
  account_category: 'sections',
  opening_balance: '',
  opening_balance_type: 'debit',
  notes: '',
};

const EMPTY_ITEM_FORM = {
  item_code: '',
  name: '',
  unit: 'كيلو',
  default_price: '',
  category: 'all',
};

const FactoryCustomersPage = () => {
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState('customers'); // 'customers' | 'items'
  const [customers, setCustomers] = useState([]);
  const [summary, setSummary] = useState({});
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);

  // Filters
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [balanceFilter, setBalanceFilter] = useState('all');

  // Customer Modal
  const [isCustModalOpen, setIsCustModalOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState(null);
  const [custForm, setCustForm] = useState(EMPTY_CUST_FORM);
  const [submitting, setSubmitting] = useState(false);

  // Item Modal
  const [isItemModalOpen, setIsItemModalOpen] = useState(false);
  const [itemForm, setItemForm] = useState(EMPTY_ITEM_FORM);

  // Delete confirm
  const [deleteTarget, setDeleteTarget] = useState(null); // { type: 'customer' | 'item', id, label }

  // Excel Import Modal
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [importPreview, setImportPreview] = useState(null);
  const [importCategory, setImportCategory] = useState('sections');
  const [replaceExisting, setReplaceExisting] = useState(false);
  const [importing, setImporting] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [cRes, iRes] = await Promise.all([
        factoryCustomerService.getCustomers({ search, account_category: categoryFilter, balance_type: balanceFilter }),
        factoryCustomerService.getItems(),
      ]);
      setCustomers(cRes.data?.customers || []);
      setSummary(cRes.data?.summary || {});
      setItems(iRes.data?.items || []);
    } catch (err) {
      toast.error(err.response?.data?.message || 'حدث خطأ أثناء تحميل بيانات عملاء المصنع');
    } finally {
      setLoading(false);
    }
  }, [search, categoryFilter, balanceFilter]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const openAddCustomer = () => {
    setEditingCustomer(null);
    setCustForm(EMPTY_CUST_FORM);
    setIsCustModalOpen(true);
  };

  const openEditCustomer = (c) => {
    setEditingCustomer(c);
    const bal = Number(c.opening_balance || 0);
    setCustForm({
      customer_code: c.customer_code || '',
      name: c.name || '',
      phone: c.phone || '',
      address: c.address || '',
      account_category: c.account_category || 'sections',
      opening_balance: bal === 0 ? '' : Math.abs(bal),
      opening_balance_type: bal < 0 ? 'credit' : 'debit',
      notes: c.notes || '',
    });
    setIsCustModalOpen(true);
  };

  const handleSaveCustomer = async (e) => {
    e.preventDefault();
    if (!custForm.name.trim()) return toast.error('اسم العميل مطلوب');
    setSubmitting(true);
    try {
      if (editingCustomer) {
        await factoryCustomerService.updateCustomer(editingCustomer.id, custForm);
        toast.success('تم تحديث بيانات العميل');
      } else {
        await factoryCustomerService.createCustomer(custForm);
        toast.success('تم إضافة العميل بنجاح');
      }
      setIsCustModalOpen(false);
      loadData();
    } catch (err) {
      toast.error(err.response?.data?.message || 'تعذر حفظ بيانات العميل');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveItem = async (e) => {
    e.preventDefault();
    if (!itemForm.name.trim()) return toast.error('اسم الصنف مطلوب');
    setSubmitting(true);
    try {
      await factoryCustomerService.createItem(itemForm);
      toast.success('تم إضافة الصنف للدليل');
      setIsItemModalOpen(false);
      setItemForm(EMPTY_ITEM_FORM);
      loadData();
    } catch (err) {
      toast.error(err.response?.data?.message || 'تعذر إضافة الصنف');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      if (deleteTarget.type === 'customer') {
        await factoryCustomerService.deleteCustomer(deleteTarget.id);
        toast.success('تم حذف العميل');
      } else {
        await factoryCustomerService.deleteItem(deleteTarget.id);
        toast.success('تم حذف الصنف');
      }
      setDeleteTarget(null);
      loadData();
    } catch (err) {
      toast.error(err.response?.data?.message || 'لا يمكن الحذف');
    }
  };

  const handleFileSelect = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const parsed = parseFactoryCustomerWorkbook(buf, importCategory);
      setImportPreview({ ...parsed, fileName: file.name });
      setImportCategory(parsed.detectedCategory || importCategory);
    } catch (err) {
      console.error(err);
      toast.error('تعذر قراءة ملف الإكسيل، تأكد من صيغة الملف');
    }
  };

  const handleConfirmImport = async () => {
    if (!importPreview) return;
    setImporting(true);
    try {
      const res = await factoryCustomerService.importFromExcel({
        customers: importPreview.customers,
        items: importPreview.items,
        transactions: importPreview.transactions,
        weight_matches: importPreview.weight_matches,
        account_category: importCategory,
        replace_existing: replaceExisting,
      });
      toast.success(res.message || 'تم الاستيراد بنجاح');
      setIsImportModalOpen(false);
      setImportPreview(null);
      loadData();
    } catch (err) {
      toast.error(err.response?.data?.message || 'حدث خطأ أثناء الاستيراد');
    } finally {
      setImporting(false);
    }
  };

  const handleExportExcel = () => {
    const rows = customers.map((c) => ({
      'كود العميل': c.customer_code || '-',
      'اسم العميل': c.name,
      'التصنيف': CATEGORY_LABELS[c.account_category]?.text || c.account_category,
      'التليفون': c.phone || '',
      'رصيد أول المدة': Number(c.opening_balance || 0),
      'إجمالي المبيعات (مدين)': Number(c.total_sales || 0),
      'إجمالي المشتريات/المقاصة (دائن)': Number(c.total_purchases || 0),
      'إجمالي المسدد (دائن)': Number(c.total_paid || 0),
      'لنا (مدين)': Number(c.receivable_amount || 0),
      'علينا (دائن)': Number(c.payable_amount || 0),
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'عملاء_المصنع');
    XLSX.writeFile(wb, 'دليل_عملاء_المصنع.xlsx');
  };

  return (
    <div className="page-container" style={{ direction: 'rtl' }}>
      {/* Header */}
      <div className="page-header" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 20 }}>
        <div>
          <h1 className="page-title" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Users size={26} color="var(--primary)" />
            دليل عملاء المصنع والأصناف
          </h1>
          <p className="page-subtitle">إدارة عملاء قطاعات الإدارة وحسابات عملاء الإدارة المزدوجة ودليل المواد المباعة</p>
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
          {activeTab === 'customers' ? (
            <button className="btn btn-primary" onClick={openAddCustomer}>
              <Plus size={18} /> إضافة عميل جديد
            </button>
          ) : (
            <button className="btn btn-primary" onClick={() => setIsItemModalOpen(true)}>
              <Plus size={18} /> إضافة صنف للدليل
            </button>
          )}
        </div>
      </div>

      {/* KPI Cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))', gap: 14, marginBottom: 20 }}>
        <div className="card" style={{ padding: '16px 20px' }}>
          <div style={{ color: 'var(--text-muted)', fontSize: '0.82rem', fontWeight: 600 }}>عدد العملاء</div>
          <div style={{ fontSize: '1.5rem', fontWeight: 800, color: 'var(--primary)', marginTop: 4 }}>{summary.customers_count || 0}</div>
          <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)', marginTop: 2 }}>{items.length} صنف في الدليل</div>
        </div>
        <div className="card" style={{ padding: '16px 20px' }}>
          <div style={{ color: 'var(--text-muted)', fontSize: '0.82rem', fontWeight: 600 }}>إجمالي المبيعات (مدين)</div>
          <div style={{ fontSize: '1.45rem', fontWeight: 800, color: '#0284C7', marginTop: 4 }}>{fmt(summary.total_sales)} ج.م</div>
        </div>
        <div className="card" style={{ padding: '16px 20px' }}>
          <div style={{ color: 'var(--text-muted)', fontSize: '0.82rem', fontWeight: 600 }}>المشتريات والمقاصة (دائن)</div>
          <div style={{ fontSize: '1.45rem', fontWeight: 800, color: '#D97706', marginTop: 4 }}>{fmt(summary.total_purchases)} ج.م</div>
        </div>
        <div className="card" style={{ padding: '16px 20px', borderRight: '4px solid #16A34A' }}>
          <div style={{ color: 'var(--text-muted)', fontSize: '0.82rem', fontWeight: 600, display: 'flex', alignItems: 'center', gap: 4 }}>
            <ArrowUpRight size={14} color="#16A34A" /> إجمالي لنا عند العملاء (مدين)
          </div>
          <div style={{ fontSize: '1.45rem', fontWeight: 800, color: '#16A34A', marginTop: 4 }}>{fmt(summary.total_receivable)} ج.م</div>
        </div>
        <div className="card" style={{ padding: '16px 20px', borderRight: '4px solid #DC2626' }}>
          <div style={{ color: 'var(--text-muted)', fontSize: '0.82rem', fontWeight: 600, display: 'flex', alignItems: 'center', gap: 4 }}>
            <ArrowDownLeft size={14} color="#DC2626" /> إجمالي علينا للعملاء (دائن)
          </div>
          <div style={{ fontSize: '1.45rem', fontWeight: 800, color: '#DC2626', marginTop: 4 }}>{fmt(summary.total_payable)} ج.م</div>
        </div>
      </div>

      {/* Tabs */}
      <div className="no-print" style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
        <button
          className={`btn ${activeTab === 'customers' ? 'btn-primary' : 'btn-outline'}`}
          onClick={() => setActiveTab('customers')}
        >
          <Users size={16} /> دليل العملاء ({customers.length})
        </button>
        <button
          className={`btn ${activeTab === 'items' ? 'btn-primary' : 'btn-outline'}`}
          onClick={() => setActiveTab('items')}
        >
          <Package size={16} /> دليل المواد والأصناف ({items.length})
        </button>
      </div>

      {activeTab === 'customers' ? (
        <div className="card">
          {/* Filters */}
          <div className="no-print" style={{ padding: 16, borderBottom: '1px solid var(--border)', display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
            <div style={{ flex: '1 1 240px', position: 'relative' }}>
              <Search size={16} style={{ position: 'absolute', right: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
              <input
                className="form-input"
                style={{ paddingRight: 36 }}
                placeholder="بحث بالاسم أو الكود أو التليفون..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <select className="form-input" style={{ width: 'auto', minWidth: 180 }} value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}>
              <option value="all">كل التصنيفات</option>
              <option value="sections">عملاء قطاعات الإدارة</option>
              <option value="management">حسابات الإدارة (مزدوج)</option>
              <option value="both">مشترك</option>
            </select>
            <select className="form-input" style={{ width: 'auto', minWidth: 160 }} value={balanceFilter} onChange={(e) => setBalanceFilter(e.target.value)}>
              <option value="all">كل الأرصدة</option>
              <option value="debtor">لنا عندهم (مدين)</option>
              <option value="creditor">علينا لهم (دائن)</option>
              <option value="zero">حساب خالص (صفر)</option>
            </select>
          </div>

          <div style={{ overflowX: 'auto' }}>
            {loading ? (
              <div className="loading-overlay" style={{ minHeight: 240 }}><div className="spinner" /></div>
            ) : customers.length === 0 ? (
              <div style={{ textAlign: 'center', padding: 48, color: 'var(--text-muted)' }}>
                <Users size={42} style={{ opacity: 0.3, marginBottom: 10 }} />
                <p style={{ fontWeight: 600 }}>لا يوجد عملاء مسجلون بعد</p>
                <p style={{ fontSize: '0.85rem', marginTop: 4 }}>يمكنك إضافة عميل جديد من الصفر أو استيراد شيت الإكسيل مباشرة</p>
              </div>
            ) : (
              <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'right', fontSize: '0.88rem' }}>
                <thead>
                  <tr style={{ background: 'var(--bg)', borderBottom: '2px solid var(--border)' }}>
                    <th style={{ padding: '12px 14px' }}>الكود</th>
                    <th style={{ padding: '12px 14px' }}>اسم العميل</th>
                    <th style={{ padding: '12px 14px' }}>التصنيف</th>
                    <th style={{ padding: '12px 14px' }}>أول المدة</th>
                    <th style={{ padding: '12px 14px' }}>المبيعات (مدين)</th>
                    <th style={{ padding: '12px 14px' }}>مشتريات/مقاصة (دائن)</th>
                    <th style={{ padding: '12px 14px' }}>المسدد (دائن)</th>
                    <th style={{ padding: '12px 14px' }}>لنا (مدين)</th>
                    <th style={{ padding: '12px 14px' }}>علينا (دائن)</th>
                    <th className="no-print" style={{ padding: '12px 14px' }}>إجراءات</th>
                  </tr>
                </thead>
                <tbody>
                  {customers.map((c) => {
                    const cat = CATEGORY_LABELS[c.account_category] || CATEGORY_LABELS.sections;
                    return (
                      <tr key={c.id} style={{ borderBottom: '1px solid var(--border)' }}>
                        <td style={{ padding: '12px 14px', fontWeight: 700, color: 'var(--text-secondary)' }}>{c.customer_code || '-'}</td>
                        <td style={{ padding: '12px 14px' }}>
                          <div style={{ fontWeight: 700, color: 'var(--text-primary)' }}>{c.name}</div>
                          {c.phone && <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>{c.phone}</div>}
                        </td>
                        <td style={{ padding: '12px 14px' }}>
                          <span style={{ background: cat.bg, color: cat.color, padding: '3px 10px', borderRadius: 99, fontSize: '0.76rem', fontWeight: 700 }}>
                            {cat.text}
                          </span>
                        </td>
                        <td style={{ padding: '12px 14px' }}>{fmt(c.opening_balance)}</td>
                        <td style={{ padding: '12px 14px', color: '#0284C7', fontWeight: 600 }}>{fmt(c.total_sales)}</td>
                        <td style={{ padding: '12px 14px', color: '#D97706', fontWeight: 600 }}>{fmt(c.total_purchases)}</td>
                        <td style={{ padding: '12px 14px', color: '#16A34A', fontWeight: 600 }}>{fmt(c.total_paid)}</td>
                        <td style={{ padding: '12px 14px', color: '#16A34A', fontWeight: 800 }}>
                          {c.receivable_amount > 0 ? fmt(c.receivable_amount) : '-'}
                        </td>
                        <td style={{ padding: '12px 14px', color: '#DC2626', fontWeight: 800 }}>
                          {c.payable_amount > 0 ? fmt(c.payable_amount) : '-'}
                        </td>
                        <td className="no-print" style={{ padding: '12px 14px' }}>
                          <div style={{ display: 'flex', gap: 6 }}>
                            <button
                              className="btn btn-outline btn-sm"
                              style={{ padding: '5px 10px', fontSize: '0.78rem' }}
                              onClick={() => navigate(`/branch/factory/customer-ledger?customer_id=${c.id}`)}
                              title="كشف حساب العميل"
                            >
                              <BookOpen size={14} /> كشف حساب
                            </button>
                            <button
                              className="btn btn-outline btn-sm"
                              style={{ padding: '5px 8px' }}
                              onClick={() => openEditCustomer(c)}
                              title="تعديل"
                            >
                              <Edit size={14} />
                            </button>
                            <button
                              className="btn btn-outline btn-sm"
                              style={{ padding: '5px 8px', color: 'var(--danger)', borderColor: '#FECACA' }}
                              onClick={() => setDeleteTarget({ type: 'customer', id: c.id, label: c.name })}
                              title="حذف"
                            >
                              <Trash2 size={14} />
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
        </div>
      ) : (
        <div className="card">
          <div style={{ overflowX: 'auto' }}>
            {items.length === 0 ? (
              <div style={{ textAlign: 'center', padding: 48, color: 'var(--text-muted)' }}>
                <Package size={42} style={{ opacity: 0.3, marginBottom: 10 }} />
                <p>لا توجد أصناف في دليل المواد المباعة بعد</p>
              </div>
            ) : (
              <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'right', fontSize: '0.88rem' }}>
                <thead>
                  <tr style={{ background: 'var(--bg)', borderBottom: '2px solid var(--border)' }}>
                    <th style={{ padding: '12px 14px' }}>كود الصنف</th>
                    <th style={{ padding: '12px 14px' }}>اسم الصنف</th>
                    <th style={{ padding: '12px 14px' }}>الوحدة</th>
                    <th style={{ padding: '12px 14px' }}>السعر الافتراضي</th>
                    <th style={{ padding: '12px 14px' }}>التصنيف</th>
                    <th className="no-print" style={{ padding: '12px 14px' }}>حذف</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((it) => (
                    <tr key={it.id} style={{ borderBottom: '1px solid var(--border)' }}>
                      <td style={{ padding: '11px 14px', fontWeight: 700 }}>{it.item_code || '-'}</td>
                      <td style={{ padding: '11px 14px', fontWeight: 700 }}>{it.name}</td>
                      <td style={{ padding: '11px 14px' }}>{it.unit}</td>
                      <td style={{ padding: '11px 14px' }}>{Number(it.default_price || 0) > 0 ? `${fmt(it.default_price)} ج.م` : '-'}</td>
                      <td style={{ padding: '11px 14px' }}>{CATEGORY_LABELS[it.category]?.text || 'عام'}</td>
                      <td className="no-print" style={{ padding: '11px 14px' }}>
                        <button
                          className="btn btn-outline btn-sm"
                          style={{ padding: '4px 8px', color: 'var(--danger)' }}
                          onClick={() => setDeleteTarget({ type: 'item', id: it.id, label: it.name })}
                        >
                          <Trash2 size={14} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* Add/Edit Customer Modal */}
      <Modal
        isOpen={isCustModalOpen}
        onClose={() => setIsCustModalOpen(false)}
        title={editingCustomer ? `تعديل بيانات العميل: ${editingCustomer.name}` : 'إضافة عميل جديد للمصنع'}
        maxWidth="620px"
      >
        <form onSubmit={handleSaveCustomer} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: 12 }}>
            <div className="form-group">
              <label className="form-label">كود العميل</label>
              <input className="form-input" placeholder="مثال: 5020" value={custForm.customer_code} onChange={(e) => setCustForm({ ...custForm, customer_code: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">اسم العميل *</label>
              <input className="form-input" required placeholder="الاسم الكامل للعميل أو الشركة" value={custForm.name} onChange={(e) => setCustForm({ ...custForm, name: e.target.value })} />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <div className="form-group">
              <label className="form-label">التصنيف</label>
              <select className="form-input" value={custForm.account_category} onChange={(e) => setCustForm({ ...custForm, account_category: e.target.value })}>
                <option value="sections">عملاء قطاعات الإدارة</option>
                <option value="management">حسابات الإدارة (بيع وشراء مزدوج)</option>
                <option value="both">مشترك (قطاعات + إدارة)</option>
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">التليفون</label>
              <input className="form-input" placeholder="رقم الهاتف" value={custForm.phone} onChange={(e) => setCustForm({ ...custForm, phone: e.target.value })} />
            </div>
          </div>

          <div className="form-group">
            <label className="form-label">العنوان</label>
            <input className="form-input" placeholder="عنوان العميل" value={custForm.address} onChange={(e) => setCustForm({ ...custForm, address: e.target.value })} />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <div className="form-group">
              <label className="form-label">رصيد أول المدة (ج.م)</label>
              <input type="number" step="0.01" className="form-input" placeholder="0.00" value={custForm.opening_balance} onChange={(e) => setCustForm({ ...custForm, opening_balance: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">طبيعة الرصيد الافتتاحي</label>
              <select className="form-input" value={custForm.opening_balance_type} onChange={(e) => setCustForm({ ...custForm, opening_balance_type: e.target.value })}>
                <option value="debit">لنا عند العميل (مدين)</option>
                <option value="credit">علينا للعميل / عربون مقدم (دائن)</option>
              </select>
            </div>
          </div>

          <div className="form-group">
            <label className="form-label">ملاحظات</label>
            <textarea className="form-input" rows={2} value={custForm.notes} onChange={(e) => setCustForm({ ...custForm, notes: e.target.value })} />
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 8 }}>
            <button type="button" className="btn btn-outline" onClick={() => setIsCustModalOpen(false)}>إلغاء</button>
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? 'جارٍ الحفظ...' : editingCustomer ? 'حفظ التعديلات' : 'إضافة العميل'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Add Item Modal */}
      <Modal isOpen={isItemModalOpen} onClose={() => setIsItemModalOpen(false)} title="إضافة صنف لدليل المواد المباعة" maxWidth="500px">
        <form onSubmit={handleSaveItem} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: 12 }}>
            <div className="form-group">
              <label className="form-label">كود الصنف</label>
              <input className="form-input" placeholder="1" value={itemForm.item_code} onChange={(e) => setItemForm({ ...itemForm, item_code: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">اسم الصنف *</label>
              <input className="form-input" required placeholder="مثال: قطاع تندا / قوالب 97" value={itemForm.name} onChange={(e) => setItemForm({ ...itemForm, name: e.target.value })} />
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <div className="form-group">
              <label className="form-label">وحدة القياس</label>
              <input className="form-input" value={itemForm.unit} onChange={(e) => setItemForm({ ...itemForm, unit: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">السعر الافتراضي (اختياري)</label>
              <input type="number" step="0.01" className="form-input" value={itemForm.default_price} onChange={(e) => setItemForm({ ...itemForm, default_price: e.target.value })} />
            </div>
          </div>
          <div className="form-group">
            <label className="form-label">التصنيف</label>
            <select className="form-input" value={itemForm.category} onChange={(e) => setItemForm({ ...itemForm, category: e.target.value })}>
              <option value="all">عام</option>
              <option value="sections">قطاعات الإدارة</option>
              <option value="management">حسابات الإدارة</option>
            </select>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <button type="button" className="btn btn-outline" onClick={() => setIsItemModalOpen(false)}>إلغاء</button>
            <button type="submit" className="btn btn-primary" disabled={submitting}>إضافة الصنف</button>
          </div>
        </form>
      </Modal>

      {/* Excel Import Modal */}
      <Modal isOpen={isImportModalOpen} onClose={() => setIsImportModalOpen(false)} title="استيراد بيانات أو أرصدة افتتاحية من الإكسيل" maxWidth="650px">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ background: '#F8FAFC', border: '1px solid var(--border)', borderRadius: 10, padding: 14, fontSize: '0.86rem' }}>
            <p style={{ fontWeight: 700, marginBottom: 6 }}>يدعم الاستيراد التلقائي من ملفات الإكسيل المعتمدة:</p>
            <ul style={{ paddingRight: 18, color: 'var(--text-secondary)', lineHeight: 1.8 }}>
              <li>شيت <strong>عملاء قطاعات الادارة</strong> (قاعدة البيانات + العملاء + كميات المطابقة)</li>
              <li>شيت <strong>حسابات عملاء الادارة</strong> (قاعدة البيانات + المبيعات والمشتريات المزدوجة)</li>
              <li>أو تحميل قالب الأرصدة الافتتاحية المجهز وإعادة رفعه للبدء النظيف</li>
            </ul>
            <button type="button" className="btn btn-outline btn-sm" style={{ marginTop: 10 }} onClick={downloadFactoryCustomerTemplate}>
              <Download size={14} /> تحميل قالب الأرصدة الافتتاحية (.xlsx)
            </button>
          </div>

          <div className="form-group">
            <label className="form-label">اختر ملف الإكسيل (.xlsx)</label>
            <input type="file" accept=".xlsx,.xls" className="form-input" onChange={handleFileSelect} />
          </div>

          {importPreview && (
            <div style={{ background: '#ECFDF5', border: '1px solid #A7F3D0', borderRadius: 10, padding: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, color: '#065F46', marginBottom: 10 }}>
                <CheckCircle2 size={18} /> تم قراءة الملف: {importPreview.fileName}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8, textAlign: 'center' }}>
                <div style={{ background: '#fff', padding: 8, borderRadius: 8 }}>
                  <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>العملاء</div>
                  <div style={{ fontWeight: 800, fontSize: '1.1rem' }}>{importPreview.customers.length}</div>
                </div>
                <div style={{ background: '#fff', padding: 8, borderRadius: 8 }}>
                  <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>الأصناف</div>
                  <div style={{ fontWeight: 800, fontSize: '1.1rem' }}>{importPreview.items.length}</div>
                </div>
                <div style={{ background: '#fff', padding: 8, borderRadius: 8 }}>
                  <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>الحركات</div>
                  <div style={{ fontWeight: 800, fontSize: '1.1rem' }}>{importPreview.transactions.length}</div>
                </div>
                <div style={{ background: '#fff', padding: 8, borderRadius: 8 }}>
                  <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>مطابقة الأوزان</div>
                  <div style={{ fontWeight: 800, fontSize: '1.1rem' }}>{importPreview.weight_matches.length}</div>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginTop: 12 }}>
                <div className="form-group">
                  <label className="form-label">تصنيف البيانات المستوردة</label>
                  <select className="form-input" value={importCategory} onChange={(e) => setImportCategory(e.target.value)}>
                    <option value="sections">عملاء قطاعات الإدارة</option>
                    <option value="management">حسابات عملاء الإدارة</option>
                  </select>
                </div>
                <div className="form-group" style={{ display: 'flex', alignItems: 'center', gap: 8, paddingTop: 22 }}>
                  <input type="checkbox" id="replace_existing" checked={replaceExisting} onChange={(e) => setReplaceExisting(e.target.checked)} />
                  <label htmlFor="replace_existing" style={{ fontSize: '0.85rem', fontWeight: 600, cursor: 'pointer' }}>
                    استبدال الحركات السابقة لنفس التصنيف
                  </label>
                </div>
              </div>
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
        message={`هل أنت متأكد من حذف "${deleteTarget?.label}"؟`}
      />
    </div>
  );
};

export default FactoryCustomersPage;
