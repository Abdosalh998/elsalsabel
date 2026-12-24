import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  FileText, Printer, FileSpreadsheet, Users, Truck, Flame, Landmark,
  ArrowLeftRight, ShoppingCart, PackagePlus, Boxes, Receipt, HandCoins,
  Search, RotateCcw, BarChart3, Table2, Layers, Factory, Calendar, Eye
} from 'lucide-react';
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
  PieChart, Pie, Cell, Legend, AreaChart, Area
} from 'recharts';
import toast from 'react-hot-toast';
import { format, subDays, startOfMonth } from 'date-fns';
import * as XLSX from 'xlsx';
import { factoryReportsService } from '../../services/factoryReports.service';
import PrintableReport from '../../components/reports/PrintableReport';
import PrintableFactoryInvoice from '../../components/factory/PrintableFactoryInvoice';
import { useAuth } from '../../context/AuthContext';
import '../../components/common/DataTable.css';

const fmt = (n, d = 2) =>
  Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });

const fmtDate = (d) => {
  if (!d) return '-';
  try { return format(new Date(d), 'yyyy/MM/dd'); } catch { return String(d).slice(0, 10); }
};

const toIso = (d) => {
  try { return format(d, 'yyyy-MM-dd'); } catch { return ''; }
};

const CHART_COLORS = ['#2563EB', '#10B981', '#F59E0B', '#EF4444', '#8B5CF6', '#06B6D4', '#EC4899', '#64748B'];

const CHANNEL_LABELS = {
  cash: 'نقدي (الخزينة)',
  wallet: 'فودافون كاش',
  instapay: 'إنستا باي',
  bank: 'الحساب البنكي',
  check: 'شيك بنكي',
  credit: 'آجل',
};

const PARTY_TYPE_LABELS = {
  customer: 'عميل',
  supplier: 'مورد خامات',
  extrusion: 'مصنع تشغيل',
};

const TRANSFER_STATUS_LABELS = {
  completed: 'مكتمل',
  pending: 'قيد الانتظار',
  rejected: 'مرفوض',
  cancelled: 'ملغي',
};

const MODULES = [
  { id: 'comprehensive', label: 'التقرير الشامل', icon: Layers, color: '#2563EB', desc: 'ملخص تنفيذي لجميع أقسام المصنع' },
  { id: 'sales', label: 'المبيعات', icon: ShoppingCart, color: '#10B981', desc: 'فواتير البيع ومبيعات العملاء والمقاصة' },
  { id: 'purchases', label: 'المشتريات', icon: PackagePlus, color: '#F59E0B', desc: 'مشتريات الخامات وتوريدات الموردين' },
  { id: 'customers', label: 'العملاء', icon: Users, color: '#0284C7', desc: 'أرصدة ومديونيات عملاء القطاعات والإدارة' },
  { id: 'suppliers', label: 'الموردين والموازين', icon: Truck, color: '#D97706', desc: 'أرصدة الموردين وفروق الموازين والنولون' },
  { id: 'extrusion', label: 'تشغيل القطاعات', icon: Factory, color: '#7C3AED', desc: 'حسابات المكابس والخام المرسل والمستلم' },
  { id: 'production', label: 'الأفران والتشغيل', icon: Flame, color: '#EA580C', desc: 'تشغيلات القوالب والسبائك والأجور والسولار' },
  { id: 'inventory', label: 'المخزن والأصناف', icon: Boxes, color: '#0D9488', desc: 'الأرصدة المتاحة والمنصرف وسجل الحركات' },
  { id: 'treasury', label: 'الخزينة', icon: Landmark, color: '#059669', desc: 'الأرصدة حسب القناة والتدفقات النقدية' },
  { id: 'expenses', label: 'المصروفات', icon: Receipt, color: '#DC2626', desc: 'تحليل المصروفات والمنصرف العام' },
  { id: 'custody', label: 'العهد النقدية', icon: HandCoins, color: '#9333EA', desc: 'صرف واسترداد العهد وأرصدة الأفراد' },
  { id: 'branch_transfers', label: 'التحويلات', icon: ArrowLeftRight, color: '#4F46E5', desc: 'التحويلات المالية والمخزنية بين الفروع' },
];

const DATE_SHORTCUTS = [
  { id: 'today', label: 'اليوم', getRange: () => { const t = toIso(new Date()); return [t, t]; } },
  { id: 'yesterday', label: 'أمس', getRange: () => { const y = toIso(subDays(new Date(), 1)); return [y, y]; } },
  { id: 'week', label: 'آخر 7 أيام', getRange: () => [toIso(subDays(new Date(), 6)), toIso(new Date())] },
  { id: 'month', label: 'هذا الشهر', getRange: () => [toIso(startOfMonth(new Date())), toIso(new Date())] },
  { id: 'all', label: 'كل الفترات', getRange: () => ['', ''] },
];

const CustomTooltip = ({ active, payload, label }) => {
  if (!active || !payload?.length) return null;
  return (
    <div style={{
      background: '#0F172A', color: '#F8FAFC', padding: '10px 14px',
      borderRadius: 10, boxShadow: '0 10px 25px rgba(0,0,0,0.22)', fontSize: 12.5, direction: 'rtl'
    }}>
      {label && <div style={{ fontWeight: 700, marginBottom: 6, color: '#93C5FD' }}>{label}</div>}
      {payload.map((entry, idx) => (
        <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', gap: 14, marginTop: 2 }}>
          <span style={{ color: entry.color || '#E2E8F0' }}>{entry.name}:</span>
          <span style={{ fontWeight: 700 }}>{fmt(entry.value)}</span>
        </div>
      ))}
    </div>
  );
};

const ChartCard = ({ title, subtitle, children }) => (
  <div className="card" style={{ padding: 18, borderRadius: 14 }}>
    <div style={{ marginBottom: 14 }}>
      <h3 style={{ fontSize: 15, fontWeight: 800, margin: 0, color: 'var(--text-primary)' }}>{title}</h3>
      {subtitle && <p style={{ fontSize: 12, color: 'var(--text-muted)', margin: '4px 0 0' }}>{subtitle}</p>}
    </div>
    <div style={{ width: '100%', height: 280 }}>{children}</div>
  </div>
);

const KpiCard = ({ label, value, sub, color = '#0F172A', bg = '#F8FAFC', border = '#E2E8F0' }) => (
  <div className="card" style={{ padding: '14px 16px', background: bg, border: `1px solid ${border}`, borderRadius: 12 }}>
    <div style={{ fontSize: 12, color: 'var(--text-muted)', fontWeight: 600 }}>{label}</div>
    <div style={{ fontSize: 20, fontWeight: 800, color, marginTop: 6 }}>{value}</div>
    {sub && <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 4 }}>{sub}</div>}
  </div>
);

const FactoryReportsPage = ({ branchIdOverride = null }) => {
  const { user } = useAuth();
  const isAdminMode = Boolean(branchIdOverride);
  const [invoicePreview, setInvoicePreview] = useState({ open: false, invoice: null, type: 'sale' });
  const [activeModule, setActiveModule] = useState('comprehensive');
  const [activeView, setActiveView] = useState('both'); // 'both' | 'charts' | 'table'
  const [activeShortcut, setActiveShortcut] = useState('all');

  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');

  // Module-specific filters
  const [partyType, setPartyType] = useState('all');
  const [partyKey, setPartyKey] = useState('');
  const [balanceType, setBalanceType] = useState('all');
  const [category, setCategory] = useState('all');
  const [channel, setChannel] = useState('all');
  const [company, setCompany] = useState('all');
  const [operator, setOperator] = useState('all');
  const [custodyType, setCustodyType] = useState('all');
  const [transferType, setTransferType] = useState('all');
  const [transferStatus, setTransferStatus] = useState('all');
  const [movementType, setMovementType] = useState('all');

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [isPrintOpen, setIsPrintOpen] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search), 300);
    return () => clearTimeout(t);
  }, [search]);

  const resetFilters = () => {
    setActiveShortcut('all');
    setStartDate('');
    setEndDate('');
    setSearch('');
    setDebouncedSearch('');
    setPartyType('all');
    setPartyKey('');
    setBalanceType('all');
    setCategory('all');
    setChannel('all');
    setCompany('all');
    setOperator('all');
    setCustodyType('all');
    setTransferType('all');
    setTransferStatus('all');
    setMovementType('all');
  };

  const handleModuleSwitch = (modId) => {
    setActiveModule(modId);
    setPartyType('all');
    setPartyKey('');
    setBalanceType('all');
    setCategory('all');
    setChannel('all');
    setCompany('all');
    setOperator('all');
    setCustodyType('all');
    setTransferType('all');
    setTransferStatus('all');
    setMovementType('all');
  };

  const loadReport = useCallback(async () => {
    setLoading(true);
    try {
      const res = await factoryReportsService.getModuleReport({
        module: activeModule,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
        search: debouncedSearch || undefined,
        partyType: partyType !== 'all' ? partyType : undefined,
        partyKey: partyKey || undefined,
        balanceType: balanceType !== 'all' ? balanceType : undefined,
        category: category !== 'all' ? category : undefined,
        channel: channel !== 'all' ? channel : undefined,
        company: company !== 'all' ? company : undefined,
        operator: operator !== 'all' ? operator : undefined,
        custodyType: custodyType !== 'all' ? custodyType : undefined,
        transferType: transferType !== 'all' ? transferType : undefined,
        transferStatus: transferStatus !== 'all' ? transferStatus : undefined,
        movementType: movementType !== 'all' ? movementType : undefined,
        branch_id: branchIdOverride || undefined,
      });
      if (res.success) setData(res.data);
    } catch {
      toast.error('تعذر تحميل بيانات التقرير');
    } finally {
      setLoading(false);
    }
  }, [
    activeModule, startDate, endDate, debouncedSearch, partyType, partyKey,
    balanceType, category, channel, company, operator, custodyType,
    transferType, transferStatus, movementType, branchIdOverride,
  ]);

  useEffect(() => {
    loadReport();
  }, [loadReport]);

  const modMeta = MODULES.find((m) => m.id === activeModule) || MODULES[0];
  const s = data?.summary || {};
  const rows = data?.rows || [];
  const charts = data?.charts || {};
  const filterOpts = data?.filter_options || {};

  // Unified Table Columns + KPI Cards Config per Module (used by Screen Table, Excel Export, and PrintableReport)
  const reportConfig = useMemo(() => {
    switch (activeModule) {
      case 'comprehensive':
        return {
          kpis: [
            { label: 'رصيد الخزينة الحالي', value: `${fmt(s.treasury_balance)} ج.م`, color: '#059669', bg: '#ECFDF5', border: '#A7F3D0' },
            { label: 'إجمالي المبيعات (الفترة)', value: `${fmt(s.total_sales)} ج.م`, sub: `${fmt(s.total_sales_weight, 2)} كجم`, color: '#2563EB' },
            { label: 'إجمالي المشتريات (الفترة)', value: `${fmt(s.total_purchases)} ج.م`, sub: `${fmt(s.total_purchases_weight, 2)} كجم`, color: '#D97706' },
            { label: 'مديونية العملاء القائمة', value: `${fmt(s.customers_receivable)} ج.م`, sub: `أرصدة دائنة: ${fmt(s.customers_credit)} ج.م`, color: '#0284C7' },
            { label: 'مستحقات الموردين القائمة', value: `${fmt(s.suppliers_payable)} ج.م`, sub: `دفعات مقدمة: ${fmt(s.suppliers_advance)} ج.م`, color: '#B45309' },
            { label: 'مخرجات الأفران / السبك', value: `${fmt(s.production_output, 1)} كجم`, sub: `${s.production_batches || 0} تشغيلة | استخلاص ${s.production_yield_pct || 0}%`, color: '#EA580C' },
            { label: 'رصيد المخزن المتاح', value: `${fmt(s.inventory_available_weight, 2)} كجم`, sub: `${s.inventory_items || 0} صنف`, color: '#0D9488' },
            { label: 'مصروفات وعهد الفترة', value: `${fmt(s.total_expenses)} ج.م`, sub: `صافي العهد: ${fmt(s.custody_net)} ج.م`, color: '#DC2626' },
          ],
          columns: [
            { header: 'البند / القسم', key: 'section' },
            { header: 'المؤشر الكمي', key: 'metric' },
            { header: 'القيمة المالية / الوزن', key: 'value', render: (r) => fmt(r.value) },
            { header: 'التفاصيل', key: 'details' },
          ],
        };

      case 'sales':
        return {
          kpis: [
            { label: 'عدد العمليات', value: s.count || 0, color: '#0F172A' },
            { label: 'إجمالي الوزن المباع', value: `${fmt(s.total_weight, 2)} كجم`, color: '#0284C7' },
            { label: 'إجمالي قيمة المبيعات', value: `${fmt(s.total_amount)} ج.م`, color: '#10B981', bg: '#ECFDF5', border: '#A7F3D0' },
            { label: 'إجمالي المحصّل', value: `${fmt(s.total_paid)} ج.م`, color: '#059669' },
            { label: 'المتبقي (آجل)', value: `${fmt(s.total_remaining)} ج.م`, color: '#DC2626' },
            { label: 'متوسط سعر الكيلو', value: `${fmt(s.avg_price_per_kg)} ج.م`, color: '#7C3AED' },
          ],
          columns: [
            { header: 'التاريخ', key: 'date', render: (r) => fmtDate(r.date) },
            { header: 'رقم المستند', key: 'invoice_number' },
            { header: 'المصدر', key: 'source_label' },
            { header: 'العميل / الجهة', key: 'party_name', render: (r) => `${r.party_name} (${PARTY_TYPE_LABELS[r.party_type] || r.party_type})` },
            { header: 'الصنف', key: 'item_name' },
            { header: 'الوزن (كجم)', key: 'net_weight', render: (r) => fmt(r.net_weight, 2) },
            { header: 'سعر الكجم', key: 'unit_price', render: (r) => fmt(r.unit_price) },
            { header: 'الإجمالي', key: 'total_amount', render: (r) => fmt(r.total_amount) },
            { header: 'المسدّد', key: 'paid_amount', render: (r) => fmt(r.paid_amount) },
            { header: 'القناة', key: 'payment_channel', render: (r) => CHANNEL_LABELS[r.payment_channel] || r.payment_channel },
          ],
        };

      case 'purchases':
        return {
          kpis: [
            { label: 'عدد عمليات الشراء', value: s.count || 0 },
            { label: 'إجمالي الوزن المورّد', value: `${fmt(s.total_weight, 2)} كجم`, color: '#0284C7' },
            { label: 'إجمالي قيمة المشتريات', value: `${fmt(s.total_amount)} ج.م`, color: '#D97706', bg: '#FFFBEB', border: '#FDE68A' },
            { label: 'إجمالي المدفوع', value: `${fmt(s.total_paid)} ج.م`, color: '#059669' },
            { label: 'المتبقي المستحق', value: `${fmt(s.total_remaining)} ج.م`, color: '#DC2626' },
          ],
          columns: [
            { header: 'التاريخ', key: 'date', render: (r) => fmtDate(r.date) },
            { header: 'رقم المستند', key: 'invoice_number' },
            { header: 'المصدر', key: 'source_label' },
            { header: 'المورد / الجهة', key: 'party_name', render: (r) => `${r.party_name} (${PARTY_TYPE_LABELS[r.party_type] || r.party_type})` },
            { header: 'الصنف', key: 'item_name' },
            { header: 'الصافي (كجم)', key: 'net_weight', render: (r) => fmt(r.net_weight, 2) },
            { header: 'السعر', key: 'unit_price', render: (r) => fmt(r.unit_price) },
            { header: 'الإجمالي', key: 'total_amount', render: (r) => fmt(r.total_amount) },
            { header: 'المدفوع', key: 'paid_amount', render: (r) => fmt(r.paid_amount) },
            { header: 'طريقة السداد', key: 'payment_method', render: (r) => CHANNEL_LABELS[r.payment_method] || r.payment_method },
          ],
        };

      case 'customers':
        return {
          kpis: [
            { label: 'عدد العملاء', value: s.customers_count || 0 },
            { label: 'مبيعات الفترة', value: `${fmt(s.total_sales)} ج.م`, color: '#2563EB' },
            { label: 'مشتريات/مقاصة الفترة', value: `${fmt(s.total_purchases)} ج.م`, color: '#D97706' },
            { label: 'المحصّل في الفترة', value: `${fmt(s.total_paid)} ج.م`, color: '#059669' },
            { label: 'مديونية للعملاء (لنا)', value: `${fmt(s.total_receivable)} ج.م`, color: '#DC2626', bg: '#FEF2F2', border: '#FECACA' },
            { label: 'أرصدة دائنة (علينا)', value: `${fmt(s.total_credit)} ج.م`, color: '#0284C7' },
          ],
          columns: [
            { header: 'الكود', key: 'customer_code' },
            { header: 'اسم العميل', key: 'name' },
            { header: 'التصنيف', key: 'account_category', render: (r) => (r.account_category === 'sections' ? 'قطاعات' : r.account_category === 'management' ? 'إدارة' : 'مشترك') },
            { header: 'رصيد أول المدة', key: 'opening_balance', render: (r) => fmt(r.opening_balance) },
            { header: 'مبيعات الفترة', key: 'period_sales', render: (r) => fmt(r.period_sales) },
            { header: 'مشتريات الفترة', key: 'period_purchases', render: (r) => fmt(r.period_purchases) },
            { header: 'المسدّد بالفترة', key: 'period_paid', render: (r) => fmt(r.period_paid) },
            { header: 'الرصيد الحالي', key: 'current_balance', render: (r) => `${fmt(r.current_balance)} ${r.current_balance > 0 ? '(عليه)' : r.current_balance < 0 ? '(له)' : ''}` },
          ],
        };

      case 'suppliers':
        return {
          kpis: [
            { label: 'عدد الموردين', value: s.suppliers_count || 0 },
            { label: 'وزن التوريدات (كجم)', value: `${fmt(s.total_weight, 2)} كجم`, color: '#0284C7' },
            { label: 'مشتريات الفترة', value: `${fmt(s.total_purchases)} ج.م`, color: '#D97706' },
            { label: 'المدفوع بالفترة', value: `${fmt(s.total_paid)} ج.م`, color: '#059669' },
            { label: 'مستحقات للموردين', value: `${fmt(s.total_payable)} ج.م`, color: '#DC2626', bg: '#FEF2F2', border: '#FECACA' },
            { label: 'موازين ونولون', value: `${s.scales_count || 0} ميزان | ${s.freights_cars || 0} سيارة`, sub: `نولون: ${fmt(s.freights_total)} ج.م` },
          ],
          columns: [
            { header: 'الكود', key: 'supplier_code' },
            { header: 'اسم المورد', key: 'name' },
            { header: 'رصيد أول المدة', key: 'opening_balance', render: (r) => fmt(r.opening_balance) },
            { header: 'وزن الفترة (كجم)', key: 'net_weight', render: (r) => fmt(r.net_weight, 2) },
            { header: 'مشتريات الفترة', key: 'period_purchases', render: (r) => fmt(r.period_purchases) },
            { header: 'المدفوع بالفترة', key: 'period_paid', render: (r) => fmt(r.period_paid) },
            { header: 'تسويات', key: 'period_adjustments', render: (r) => fmt(r.period_adjustments) },
            { header: 'الرصيد الحالي', key: 'current_balance', render: (r) => `${fmt(r.current_balance)} ${r.current_balance > 0 ? '(له)' : r.current_balance < 0 ? '(دفعة مقدمة)' : ''}` },
          ],
        };

      case 'extrusion':
        return {
          kpis: [
            { label: 'عدد المكابس / المصانع', value: s.suppliers_count || 0 },
            { label: 'خام مرسل للمكابس', value: `${fmt(s.raw_sent, 2)} كجم`, color: '#0284C7' },
            { label: 'قطاعات مستلمة', value: `${fmt(s.profiles_received, 2)} كجم`, color: '#10B981' },
            { label: 'الرصيد المتبقي بالمكابس', value: `${fmt(s.remaining_weight, 2)} كجم`, color: '#7C3AED', bg: '#F5F3FF', border: '#DDD6FE' },
            { label: 'تكلفة التشغيل', value: `${fmt(s.operation_total)} ج.م`, color: '#D97706' },
            { label: 'صافي الحساب المالي', value: `${fmt(s.net_money_balance)} ج.م`, color: '#DC2626' },
          ],
          columns: [
            { header: 'التاريخ', key: 'date', render: (r) => fmtDate(r.date) },
            { header: 'مصنع التشغيل / المكبس', key: 'supplier_name' },
            { header: 'نوع الحركة', key: 'movement_type' },
            { header: 'الصنف', key: 'item_name' },
            { header: 'خام مرسل (كجم)', key: 'raw_sent_weight', render: (r) => fmt(r.raw_sent_weight, 2) },
            { header: 'قطاعات مستلمة (كجم)', key: 'profiles_received_weight', render: (r) => fmt(r.profiles_received_weight, 2) },
            { header: 'تكلفة التشغيل', key: 'operation_total', render: (r) => fmt(r.operation_total) },
            { header: 'قيمة البيع', key: 'sale_total', render: (r) => fmt(r.sale_total) },
            { header: 'المسدّد', key: 'paid_amount', render: (r) => fmt(r.paid_amount) },
            { header: 'توجيه البضاعة', key: 'directed_to' },
          ],
        };

      case 'production':
        return {
          kpis: [
            { label: 'عدد التشغيلات', value: s.batches_count || 0 },
            { label: 'إجمالي المدخلات', value: `${fmt(s.total_input_weight, 2)} كجم`, color: '#0284C7' },
            { label: 'إجمالي السبائك المنتجة', value: `${fmt(s.total_ingots_output, 2)} كجم`, color: '#10B981', bg: '#ECFDF5', border: '#A7F3D0' },
            { label: 'متوسط نسبة الاستخلاص', value: `${fmt(s.avg_yield_pct, 2)}%`, sub: `فارق: ${fmt(s.total_variance, 2)} كجم`, color: '#EA580C' },
            { label: 'صافي أجور الفرن', value: `${fmt(s.wages_net_due)} ج.م`, sub: `سلف: ${fmt(s.wages_advances)} ج.م`, color: '#7C3AED' },
            { label: 'صافي سولار الأفران', value: `${fmt(s.diesel_net_liters, 1)} لتر`, sub: `التكلفة: ${fmt(s.diesel_cost)} ج.م`, color: '#DC2626' },
          ],
          columns: [
            { header: 'التاريخ', key: 'date', render: (r) => fmtDate(r.date) },
            { header: 'رقم التشغيلة', key: 'batch_number' },
            { header: 'المسؤول / الصنايعي', key: 'furnace_operator' },
            { header: 'المدخلات (كجم)', key: 'total_input_weight', render: (r) => fmt(r.total_input_weight, 2) },
            { header: 'المخرجات سبائك (كجم)', key: 'ingots_output_weight', render: (r) => fmt(r.ingots_output_weight, 2) },
            { header: 'المتوقع (كجم)', key: 'expected_output_weight', render: (r) => fmt(r.expected_output_weight, 2) },
            { header: 'الفارق (كجم)', key: 'variance_weight', render: (r) => fmt(r.variance_weight, 2) },
            { header: 'الاستخلاص %', key: 'actual_yield_pct', render: (r) => `${fmt(r.actual_yield_pct, 2)}%` },
            { header: 'ملاحظات التحليل', key: 'analysis_note' },
          ],
        };

      case 'inventory':
        return {
          kpis: [
            { label: 'عدد الأصناف', value: s.items_count || 0 },
            { label: 'إجمالي الوارد (كجم)', value: `${fmt(s.total_weight_in, 2)} كجم`, color: '#0284C7' },
            { label: 'إجمالي المنصرف (كجم)', value: `${fmt(s.total_issued, 2)} كجم`, color: '#D97706' },
            { label: 'المتاح الحالي بالمخزن', value: `${fmt(s.total_available, 2)} كجم`, color: '#0D9488', bg: '#F0FDFA', border: '#99F6E4' },
            { label: 'أصناف منخفضة (≤100 كجم)', value: s.low_stock_count || 0, color: '#DC2626' },
            { label: 'حركات المخزن بالفترة', value: s.movements_count || 0, color: '#7C3AED' },
          ],
          columns: [
            { header: 'الصنف', key: 'product' },
            { header: 'الجهة / التصنيف', key: 'company' },
            { header: 'الرصيد الكلي (كجم)', key: 'weight_quantity', render: (r) => fmt(r.weight_quantity, 2) },
            { header: 'المنصرف (كجم)', key: 'issued_quantity', render: (r) => fmt(r.issued_quantity, 2) },
            { header: 'المتاح (كجم)', key: 'available_quantity', render: (r) => fmt(r.available_quantity, 2) },
            { header: 'تاريخ الإضافة', key: 'date', render: (r) => fmtDate(r.date) },
            { header: 'ملاحظات', key: 'notes' },
          ],
        };

      case 'treasury':
        return {
          kpis: [
            { label: 'الرصيد الإجمالي الحالي', value: `${fmt(s.current_balance)} ج.م`, color: '#059669', bg: '#ECFDF5', border: '#A7F3D0' },
            { label: 'نقدي (الخزينة)', value: `${fmt(s.channels?.cash)} ج.م`, color: '#0F172A' },
            { label: 'فودافون كاش', value: `${fmt(s.channels?.wallet)} ج.م`, color: '#DC2626' },
            { label: 'إنستا باي', value: `${fmt(s.channels?.instapay)} ج.م`, color: '#7C3AED' },
            { label: 'الحساب البنكي', value: `${fmt(s.channels?.bank)} ج.م`, color: '#2563EB' },
            { label: 'إيداعات الفترة المحددة', value: `${fmt(s.period_inflows)} ج.م`, sub: `${s.inflows_count || 0} حركة`, color: '#0D9488' },
          ],
          columns: [
            { header: 'التاريخ', key: 'date', render: (r) => fmtDate(r.date) },
            { header: 'نوع الإيراد / البند', key: 'payment_type_name' },
            { header: 'القناة', key: 'channel', render: (r) => CHANNEL_LABELS[r.channel] || r.channel },
            { header: 'المبلغ', key: 'amount', render: (r) => fmt(r.amount) },
            { header: 'الرصيد بعد الحركة', key: 'treasury_balance', render: (r) => fmt(r.treasury_balance) },
            { header: 'ملاحظات', key: 'notes' },
          ],
        };

      case 'expenses':
        return {
          kpis: [
            { label: 'عدد المصروفات', value: s.count || 0 },
            { label: 'إجمالي المصروفات', value: `${fmt(s.total_expenses)} ج.م`, color: '#DC2626', bg: '#FEF2F2', border: '#FECACA' },
            { label: 'متوسط قيمة المصروف', value: `${fmt(s.avg_expense)} ج.م`, color: '#0F172A' },
          ],
          columns: [
            { header: 'التاريخ', key: 'date', render: (r) => fmtDate(r.date) },
            { header: 'البيان / الوصف', key: 'description' },
            { header: 'المستلم / الجهة', key: 'recipient_name' },
            { header: 'القناة', key: 'channel', render: (r) => CHANNEL_LABELS[r.channel] || r.channel },
            { header: 'المبلغ', key: 'amount', render: (r) => fmt(r.amount) },
            { header: 'ملاحظات', key: 'notes' },
          ],
        };

      case 'custody':
        return {
          kpis: [
            { label: 'عدد حركات العهد', value: s.count || 0 },
            { label: 'عدد أصحاب العهد', value: s.persons_count || 0, color: '#0284C7' },
            { label: 'إجمالي المنصرف (عهدة)', value: `${fmt(s.disbursed)} ج.م`, color: '#DC2626' },
            { label: 'إجمالي المسترد / المحصّل', value: `${fmt(s.collected)} ج.م`, color: '#059669' },
            { label: 'صافي العهد القائمة', value: `${fmt(s.net_custody)} ج.م`, color: '#9333EA', bg: '#FAF5FF', border: '#E9D5FF' },
          ],
          columns: [
            { header: 'التاريخ', key: 'date', render: (r) => fmtDate(r.date) },
            { header: 'الاسم', key: 'person_name' },
            { header: 'النوع', key: 'type', render: (r) => (r.type === 'disbursement' ? 'صرف عهدة' : 'تحصيل / استرداد') },
            { header: 'المبلغ', key: 'amount', render: (r) => fmt(r.amount) },
            { header: 'القناة', key: 'channel', render: (r) => CHANNEL_LABELS[r.channel] || r.channel },
            { header: 'رقم الإيصال', key: 'receipt_number' },
            { header: 'ملاحظات', key: 'notes' },
          ],
        };

      case 'branch_transfers':
        return {
          kpis: [
            { label: 'عدد التحويلات', value: s.count || 0 },
            { label: 'تحويلات مالية واردة', value: `${fmt(s.monetary_in)} ج.م`, color: '#059669', bg: '#ECFDF5', border: '#A7F3D0' },
            { label: 'تحويلات مالية صادرة', value: `${fmt(s.monetary_out)} ج.م`, color: '#DC2626' },
            { label: 'أوزان مخزنية واردة', value: `${fmt(s.inventory_weight_in, 2)} كجم`, color: '#0284C7' },
            { label: 'أوزان مخزنية صادرة', value: `${fmt(s.inventory_weight_out, 2)} كجم`, color: '#D97706' },
          ],
          columns: [
            { header: 'التاريخ', key: 'date', render: (r) => fmtDate(r.date) },
            { header: 'رقم التحويل', key: 'transfer_number' },
            { header: 'الاتجاه', key: 'direction' },
            { header: 'النوع', key: 'type', render: (r) => (r.type === 'monetary' ? 'مالي' : 'بضاعة / مخزني') },
            { header: 'من فرع', key: 'from_branch_name' },
            { header: 'إلى فرع', key: 'to_branch_name' },
            { header: 'المبلغ / الوزن', key: 'amount', render: (r) => (r.type === 'monetary' ? `${fmt(r.amount)} ج.م` : `${fmt(r.items_weight, 2)} كجم`) },
            { header: 'الحالة', key: 'status', render: (r) => TRANSFER_STATUS_LABELS[r.status] || r.status },
            { header: 'ملاحظات', key: 'notes' },
          ],
        };

      default:
        return { kpis: [], columns: [] };
    }
  }, [activeModule, s]);

  const handleExportExcel = () => {
    if (!rows.length) {
      toast.error('لا توجد بيانات للتصدير');
      return;
    }
    const formattedRows = rows.map((row) => {
      const obj = {};
      reportConfig.columns.forEach((col) => {
        obj[col.header] = col.render ? col.render(row) : (row[col.key] ?? '');
      });
      return obj;
    });
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(formattedRows);
    XLSX.utils.book_append_sheet(wb, ws, modMeta.label.slice(0, 30));
    XLSX.writeFile(wb, `تقرير_المصنع_${modMeta.label}_${toIso(new Date())}.xlsx`);
    toast.success('تم تصدير ملف Excel بنجاح');
  };

  const renderCharts = () => {
    if (!charts) return null;

    if (activeModule === 'comprehensive') {
      return (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 16, marginBottom: 20 }}>
          <ChartCard title="مقارنة المؤشرات المالية والتشغيلية (ج.م)" subtitle="المبيعات والمشتريات والمصروفات والتشغيل خلال الفترة">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={charts.overviewBar || []}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip content={<CustomTooltip />} />
                <Bar dataKey="value" name="القيمة (ج.م)" fill="#2563EB" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </ChartCard>

          <ChartCard title="توزيع أرصدة الخزينة حسب القناة" subtitle="الرصيد الحالي المتاح في كل قناة مالية">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={charts.channelsPie || []} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={90} label>
                  {(charts.channelsPie || []).map((_, idx) => (
                    <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip content={<CustomTooltip />} />
                <Legend />
              </PieChart>
            </ResponsiveContainer>
          </ChartCard>

          <ChartCard title="مقارنة المديونيات والمستحقات القائمة" subtitle="العملاء والموردين والمكابس والعهد">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={charts.balancesBar || []}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip content={<CustomTooltip />} />
                <Bar dataKey="value" name="الرصيد (ج.م)" fill="#10B981" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </ChartCard>
        </div>
      );
    }

    if (activeModule === 'sales' || activeModule === 'purchases') {
      return (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 16, marginBottom: 20 }}>
          <ChartCard title={activeModule === 'sales' ? 'أعلى الجهات مبيعاً' : 'أعلى الجهات توريداً'} subtitle="أكبر 8 أطراف حسب إجمالي القيمة">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={charts.topPartiesBar || []}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip content={<CustomTooltip />} />
                <Bar dataKey="value" name="القيمة (ج.م)" fill={activeModule === 'sales' ? '#10B981' : '#F59E0B'} radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </ChartCard>

          <ChartCard title="توزيع الأوزان حسب الصنف (كجم)" subtitle="أكثر الأصناف حركة خلال الفترة">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={charts.itemsPie || []} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={90}>
                  {(charts.itemsPie || []).map((_, idx) => <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />)}
                </Pie>
                <Tooltip content={<CustomTooltip />} />
                <Legend />
              </PieChart>
            </ResponsiveContainer>
          </ChartCard>

          <ChartCard title="التطور اليومي للقيمة (ج.م)" subtitle="تتبع القيم عبر التواريخ">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={charts.dailyTrend || []}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip content={<CustomTooltip />} />
                <Area type="monotone" dataKey="value" name="الإجمالي" stroke="#2563EB" fill="#DBEAFE" strokeWidth={2} />
              </AreaChart>
            </ResponsiveContainer>
          </ChartCard>
        </div>
      );
    }

    if (activeModule === 'customers') {
      return (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 16, marginBottom: 20 }}>
          <ChartCard title="أعلى العملاء مديونية" subtitle="أكبر الأرصدة المستحقة للتحصيل">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={charts.topDebtorsBar || []}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip content={<CustomTooltip />} />
                <Bar dataKey="value" name="المديونية (ج.م)" fill="#0284C7" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </ChartCard>
          <ChartCard title="تصنيف حسابات العملاء" subtitle="توزيع العملاء بين القطاعات والإدارة">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={charts.categoryPie || []} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={90}>
                  {(charts.categoryPie || []).map((_, idx) => <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />)}
                </Pie>
                <Tooltip content={<CustomTooltip />} />
                <Legend />
              </PieChart>
            </ResponsiveContainer>
          </ChartCard>
        </div>
      );
    }

    if (activeModule === 'suppliers') {
      return (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 16, marginBottom: 20 }}>
          <ChartCard title="أكبر أرصدة الموردين" subtitle="القيمة المطلقة للأرصدة الحالية">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={charts.topSuppliersBar || []}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip content={<CustomTooltip />} />
                <Bar dataKey="value" name="الرصيد (ج.م)" fill="#D97706" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </ChartCard>
          <ChartCard title="حصة الموردين من الأوزان المورّدة (كجم)">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={charts.weightsPie || []} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={90}>
                  {(charts.weightsPie || []).map((_, idx) => <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />)}
                </Pie>
                <Tooltip content={<CustomTooltip />} />
                <Legend />
              </PieChart>
            </ResponsiveContainer>
          </ChartCard>
        </div>
      );
    }

    if (activeModule === 'extrusion') {
      return (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 16, marginBottom: 20 }}>
          <ChartCard title="مقارنة الخام المرسل والمستلم بالمكابس (كجم)">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={charts.suppliersCompareBar || []}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip content={<CustomTooltip />} />
                <Legend />
                <Bar dataKey="raw_sent" name="خام مرسل" fill="#2563EB" radius={[4, 4, 0, 0]} />
                <Bar dataKey="profiles_received" name="قطاعات مستلمة" fill="#10B981" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </ChartCard>
          <ChartCard title="الرصيد المتبقي من الخام لدى المكابس">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={charts.weightPie || []} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={90}>
                  {(charts.weightPie || []).map((_, idx) => <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />)}
                </Pie>
                <Tooltip content={<CustomTooltip />} />
                <Legend />
              </PieChart>
            </ResponsiveContainer>
          </ChartCard>
        </div>
      );
    }

    if (activeModule === 'production') {
      return (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 16, marginBottom: 20 }}>
          <ChartCard title="أداء تشغيلات القوالب (المدخلات مقابل السبائك المنتجة)">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={charts.batchesTrend || []}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip content={<CustomTooltip />} />
                <Legend />
                <Bar dataKey="input" name="مدخلات (كجم)" fill="#F59E0B" radius={[4, 4, 0, 0]} />
                <Bar dataKey="output" name="سبائك مخرجات (كجم)" fill="#10B981" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </ChartCard>
          <ChartCard title="توزيع تكاليف الأفران (أجور وسولار)">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={charts.costBreakdownPie || []} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={90}>
                  {(charts.costBreakdownPie || []).map((_, idx) => <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />)}
                </Pie>
                <Tooltip content={<CustomTooltip />} />
                <Legend />
              </PieChart>
            </ResponsiveContainer>
          </ChartCard>
        </div>
      );
    }

    if (activeModule === 'inventory') {
      return (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 16, marginBottom: 20 }}>
          <ChartCard title="أرصدة أعلى 10 أصناف بالمخزن (كجم)">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={charts.topItemsBar || []}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip content={<CustomTooltip />} />
                <Legend />
                <Bar dataKey="available" name="متاح (كجم)" fill="#0D9488" radius={[4, 4, 0, 0]} />
                <Bar dataKey="issued" name="منصرف (كجم)" fill="#F59E0B" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </ChartCard>
          <ChartCard title="توزيع المخزون حسب التصنيف / الجهة">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={charts.companiesPie || []} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={90}>
                  {(charts.companiesPie || []).map((_, idx) => <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />)}
                </Pie>
                <Tooltip content={<CustomTooltip />} />
                <Legend />
              </PieChart>
            </ResponsiveContainer>
          </ChartCard>
        </div>
      );
    }

    if (activeModule === 'treasury' || activeModule === 'expenses') {
      return (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 16, marginBottom: 20 }}>
          <ChartCard title={activeModule === 'treasury' ? 'الإيداعات حسب القناة' : 'أعلى بنود المصروفات'}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={activeModule === 'treasury' ? (charts.periodByChannelBar || []) : (charts.topCategoriesBar || [])}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip content={<CustomTooltip />} />
                <Bar dataKey="value" name="المبلغ (ج.م)" fill={activeModule === 'treasury' ? '#059669' : '#DC2626'} radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </ChartCard>
          <ChartCard title="التوزيع حسب قناة الدفع">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={charts.channelsPie || []} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={90}>
                  {(charts.channelsPie || []).map((_, idx) => <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />)}
                </Pie>
                <Tooltip content={<CustomTooltip />} />
                <Legend />
              </PieChart>
            </ResponsiveContainer>
          </ChartCard>
          <ChartCard title="الحركة اليومية">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={charts.dailyTrend || []}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip content={<CustomTooltip />} />
                <Area type="monotone" dataKey="value" name="المبلغ" stroke={activeModule === 'treasury' ? '#059669' : '#DC2626'} fill={activeModule === 'treasury' ? '#D1FAE5' : '#FEE2E2'} strokeWidth={2} />
              </AreaChart>
            </ResponsiveContainer>
          </ChartCard>
        </div>
      );
    }

    if (activeModule === 'custody') {
      return (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 16, marginBottom: 20 }}>
          <ChartCard title="حركة العهد حسب الاسم">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={charts.personsBar || []}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip content={<CustomTooltip />} />
                <Legend />
                <Bar dataKey="disbursed" name="صرف عهدة" fill="#9333EA" radius={[4, 4, 0, 0]} />
                <Bar dataKey="collected" name="استرداد" fill="#10B981" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </ChartCard>
          <ChartCard title="نسبة الصرف مقابل الاسترداد">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={charts.typePie || []} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={90}>
                  {(charts.typePie || []).map((_, idx) => <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />)}
                </Pie>
                <Tooltip content={<CustomTooltip />} />
                <Legend />
              </PieChart>
            </ResponsiveContainer>
          </ChartCard>
        </div>
      );
    }

    if (activeModule === 'branch_transfers') {
      return (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 16, marginBottom: 20 }}>
          <ChartCard title="مقارنة التحويلات المالية الواردة والصادرة">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={charts.directionBar || []}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="name" tick={{ fontSize: 12 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip content={<CustomTooltip />} />
                <Bar dataKey="value" name="المبلغ (ج.م)" fill="#4F46E5" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </ChartCard>
          <ChartCard title="توزيع حالات التحويل">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={charts.statusPie || []} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={90}>
                  {(charts.statusPie || []).map((_, idx) => <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />)}
                </Pie>
                <Tooltip content={<CustomTooltip />} />
                <Legend />
              </PieChart>
            </ResponsiveContainer>
          </ChartCard>
        </div>
      );
    }

    return null;
  };

  return (
    <div className="page-container" style={{ direction: 'rtl' }}>
      {/* Header */}
      <div className="page-header" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 18 }}>
        <div>
          <h1 className="page-title" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <FileText size={26} color="var(--primary)" />
            مركز تقارير المصنع الشامل
          </h1>
          <p className="page-subtitle">استخراج تقارير مفصلة لكل قسم مع الفلاتر المتقدمة، البحث الفوري، الرسوم البيانية، والتصدير</p>
        </div>
        <div className="no-print" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <button className="btn btn-outline btn-sm" onClick={handleExportExcel}>
            <FileSpreadsheet size={16} /> تصدير Excel
          </button>
          <button className="btn btn-primary btn-sm" onClick={() => setIsPrintOpen(true)}>
            <Printer size={16} /> طباعة التقرير (A4)
          </button>
        </div>
      </div>

      {/* Module Selector Grid */}
      <div className="no-print" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(175px, 1fr))', gap: 10, marginBottom: 16 }}>
        {MODULES.map((m) => {
          const Icon = m.icon;
          const active = activeModule === m.id;
          return (
            <button
              key={m.id}
              type="button"
              onClick={() => handleModuleSwitch(m.id)}
              style={{
                display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px',
                borderRadius: 12, cursor: 'pointer', textAlign: 'right',
                border: active ? `2px solid ${m.color}` : '1px solid #E2E8F0',
                background: active ? `${m.color}12` : '#FFFFFF',
                transition: 'all 0.15s ease',
              }}
            >
              <div style={{
                width: 34, height: 34, borderRadius: 9, display: 'flex', alignItems: 'center', justifyContent: 'center',
                background: active ? m.color : '#F1F5F9', color: active ? '#fff' : m.color, flexShrink: 0,
              }}>
                <Icon size={17} />
              </div>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: active ? 800 : 700, color: '#0F172A' }}>{m.label}</div>
                <div style={{ fontSize: 10.5, color: '#64748B', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {m.desc}
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Filter & View Bar */}
      <div className="card no-print" style={{ padding: 14, marginBottom: 16 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
          {/* Quick Date Shortcuts */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
            <Calendar size={15} color="#64748B" />
            {DATE_SHORTCUTS.map((sc) => (
              <button
                key={sc.id}
                type="button"
                className={`btn btn-sm ${activeShortcut === sc.id ? 'btn-primary' : 'btn-outline'}`}
                onClick={() => {
                  const [f, t] = sc.getRange();
                  setStartDate(f);
                  setEndDate(t);
                  setActiveShortcut(sc.id);
                }}
              >
                {sc.label}
              </button>
            ))}
          </div>

          {/* View Mode Toggle */}
          <div style={{ display: 'flex', gap: 6 }}>
            <button type="button" className={`btn btn-sm ${activeView === 'both' ? 'btn-primary' : 'btn-outline'}`} onClick={() => setActiveView('both')}>
              <Layers size={14} /> الكل
            </button>
            <button type="button" className={`btn btn-sm ${activeView === 'charts' ? 'btn-primary' : 'btn-outline'}`} onClick={() => setActiveView('charts')}>
              <BarChart3 size={14} /> الرسوم البيانية
            </button>
            <button type="button" className={`btn btn-sm ${activeView === 'table' ? 'btn-primary' : 'btn-outline'}`} onClick={() => setActiveView('table')}>
              <Table2 size={14} /> الجدول فقط
            </button>
          </div>
        </div>

        {/* Inputs & Dynamic Module Filters */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: 10, alignItems: 'end' }}>
          <div>
            <label className="form-label" style={{ fontSize: 12 }}>من تاريخ</label>
            <input type="date" className="form-input" value={startDate} onChange={(e) => { setStartDate(e.target.value); setActiveShortcut('custom'); }} />
          </div>
          <div>
            <label className="form-label" style={{ fontSize: 12 }}>إلى تاريخ</label>
            <input type="date" className="form-input" value={endDate} onChange={(e) => { setEndDate(e.target.value); setActiveShortcut('custom'); }} />
          </div>

          {activeModule !== 'comprehensive' && (
            <div>
              <label className="form-label" style={{ fontSize: 12 }}>بحث شامل</label>
              <div style={{ position: 'relative' }}>
                <Search size={15} style={{ position: 'absolute', right: 10, top: 10, color: '#94A3B8' }} />
                <input
                  type="text"
                  className="form-input"
                  style={{ paddingRight: 32 }}
                  placeholder="اسم، صنف، رقم، ملاحظات..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
            </div>
          )}

          {(activeModule === 'sales' || activeModule === 'purchases') && (
            <>
              <div>
                <label className="form-label" style={{ fontSize: 12 }}>نوع الجهة</label>
                <select className="form-input" value={partyType} onChange={(e) => setPartyType(e.target.value)}>
                  <option value="all">الكل (عملاء + موردين + مكابس)</option>
                  <option value="customer">عملاء</option>
                  <option value="supplier">موردين خامات</option>
                  <option value="extrusion">مصانع تشغيل (مكابس)</option>
                </select>
              </div>
              <div>
                <label className="form-label" style={{ fontSize: 12 }}>تحديد طرف معين</label>
                <select className="form-input" value={partyKey} onChange={(e) => setPartyKey(e.target.value)}>
                  <option value="">-- الكل --</option>
                  {(filterOpts.parties || []).map((p) => (
                    <option key={p.key} value={p.key}>{p.label}</option>
                  ))}
                </select>
              </div>
            </>
          )}

          {activeModule === 'extrusion' && (
            <div>
              <label className="form-label" style={{ fontSize: 12 }}>المكبس / المصنع</label>
              <select className="form-input" value={partyKey} onChange={(e) => setPartyKey(e.target.value)}>
                <option value="">-- كل المكابس --</option>
                {(filterOpts.parties || []).map((p) => (
                  <option key={p.key} value={p.key}>{p.label}</option>
                ))}
              </select>
            </div>
          )}

          {activeModule === 'customers' && (
            <>
              <div>
                <label className="form-label" style={{ fontSize: 12 }}>التصنيف</label>
                <select className="form-input" value={category} onChange={(e) => setCategory(e.target.value)}>
                  <option value="all">الكل</option>
                  <option value="sections">حساب قطاعات</option>
                  <option value="management">حساب إدارة</option>
                  <option value="both">حساب مشترك</option>
                </select>
              </div>
              <div>
                <label className="form-label" style={{ fontSize: 12 }}>حالة الرصيد</label>
                <select className="form-input" value={balanceType} onChange={(e) => setBalanceType(e.target.value)}>
                  <option value="all">الكل</option>
                  <option value="debtors">مدينون (عليهم رصيد)</option>
                  <option value="creditors">دائنون (لهم رصيد)</option>
                  <option value="settled">حساب خالص</option>
                </select>
              </div>
            </>
          )}

          {activeModule === 'suppliers' && (
            <div>
              <label className="form-label" style={{ fontSize: 12 }}>حالة الرصيد</label>
              <select className="form-input" value={balanceType} onChange={(e) => setBalanceType(e.target.value)}>
                <option value="all">الكل</option>
                <option value="payable">مستحق لهم (علينا)</option>
                <option value="advance">دفعات مقدمة (لنا)</option>
                <option value="settled">حساب خالص</option>
              </select>
            </div>
          )}

          {activeModule === 'production' && (
            <div>
              <label className="form-label" style={{ fontSize: 12 }}>مسؤول الفرن / الصنايعي</label>
              <select className="form-input" value={operator} onChange={(e) => setOperator(e.target.value)}>
                <option value="all">-- الكل --</option>
                {(filterOpts.operators || []).map((op) => <option key={op} value={op}>{op}</option>)}
              </select>
            </div>
          )}

          {activeModule === 'inventory' && (
            <div>
              <label className="form-label" style={{ fontSize: 12 }}>التصنيف / الجهة</label>
              <select className="form-input" value={company} onChange={(e) => setCompany(e.target.value)}>
                <option value="all">-- الكل --</option>
                {(filterOpts.companies || []).map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
          )}

          {['sales', 'purchases', 'treasury', 'expenses', 'custody'].includes(activeModule) && (
            <div>
              <label className="form-label" style={{ fontSize: 12 }}>القناة المالية</label>
              <select className="form-input" value={channel} onChange={(e) => setChannel(e.target.value)}>
                <option value="all">كل القنوات</option>
                <option value="cash">نقدي (الخزينة)</option>
                <option value="wallet">فودافون كاش</option>
                <option value="instapay">إنستا باي</option>
                <option value="bank">الحساب البنكي</option>
              </select>
            </div>
          )}

          {activeModule === 'custody' && (
            <div>
              <label className="form-label" style={{ fontSize: 12 }}>نوع الحركة</label>
              <select className="form-input" value={custodyType} onChange={(e) => setCustodyType(e.target.value)}>
                <option value="all">الكل</option>
                <option value="disbursement">صرف عهدة</option>
                <option value="collection">تحصيل / استرداد</option>
              </select>
            </div>
          )}

          {activeModule === 'branch_transfers' && (
            <>
              <div>
                <label className="form-label" style={{ fontSize: 12 }}>نوع التحويل</label>
                <select className="form-input" value={transferType} onChange={(e) => setTransferType(e.target.value)}>
                  <option value="all">الكل</option>
                  <option value="monetary">تحويل مالي</option>
                  <option value="inventory">تحويل بضاعة / مخزن</option>
                </select>
              </div>
              <div>
                <label className="form-label" style={{ fontSize: 12 }}>الحالة</label>
                <select className="form-input" value={transferStatus} onChange={(e) => setTransferStatus(e.target.value)}>
                  <option value="all">الكل</option>
                  <option value="completed">مكتمل</option>
                  <option value="pending">قيد الانتظار</option>
                  <option value="rejected">مرفوض</option>
                  <option value="cancelled">ملغي</option>
                </select>
              </div>
            </>
          )}

          <div>
            <button type="button" className="btn btn-outline btn-sm" onClick={resetFilters} style={{ width: '100%' }}>
              <RotateCcw size={14} /> تصفير الفلاتر
            </button>
          </div>
        </div>
      </div>

      {/* KPIs */}
      {loading ? (
        <div className="card" style={{ padding: 40, textAlign: 'center', color: 'var(--text-muted)' }}>جاري تحميل بيانات التقرير...</div>
      ) : (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(195px, 1fr))', gap: 12, marginBottom: 18 }}>
            {reportConfig.kpis.map((k, idx) => (
              <KpiCard key={idx} {...k} />
            ))}
          </div>

          {/* Charts */}
          {(activeView === 'both' || activeView === 'charts') && renderCharts()}

          {/* Extrusion Balances Quick Overview when on extrusion */}
          {(activeView === 'both' || activeView === 'table') && activeModule === 'extrusion' && (data?.balances || []).length > 0 && (
            <div className="datatable-card" style={{ marginBottom: 16 }}>
              <div className="datatable-header">
                <div className="datatable-header-top">
                  <h3 className="card-title" style={{ fontSize: 16 }}>ملخص أرصدة المكابس (الخام والحساب المالي)</h3>
                </div>
              </div>
              <div className="datatable-wrapper">
                <table className="datatable">
                  <thead>
                    <tr>
                      <th>مصنع التشغيل / المكبس</th>
                      <th>خام مرسل (كجم)</th>
                      <th>قطاعات مستلمة (كجم)</th>
                      <th>الرصيد المتبقي بالمكبس (كجم)</th>
                      <th>تكلفة التشغيل</th>
                      <th>المبيعات</th>
                      <th>المسدّد</th>
                      <th>صافي الرصيد المالي</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(data.balances || []).map((b) => (
                      <tr key={b.id}>
                        <td style={{ fontWeight: 700 }}>{b.name}</td>
                        <td>{fmt(b.raw_sent, 2)}</td>
                        <td>{fmt(b.profiles_received, 2)}</td>
                        <td style={{ fontWeight: 700, color: '#7C3AED' }}>{fmt(b.remaining_weight, 2)}</td>
                        <td>{fmt(b.operation_total)} ج.م</td>
                        <td>{fmt(b.sale_total)} ج.م</td>
                        <td>{fmt(b.paid_amount)} ج.م</td>
                        <td style={{ fontWeight: 700, color: b.net_money_balance > 0 ? '#DC2626' : '#059669' }}>{fmt(b.net_money_balance)} ج.م</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="datatable-footer">
                إجمالي المكابس: {(data.balances || []).length}
              </div>
            </div>
          )}

          {/* Main Table */}
          {(activeView === 'both' || activeView === 'table') && (
            <div className="datatable-card" style={{ marginBottom: 16 }}>
              <div className="datatable-header">
                <div className="datatable-header-top">
                  <h3 className="card-title" style={{ fontSize: 16 }}>
                    تفاصيل {modMeta.label} ({rows.length} سجل)
                  </h3>
                </div>
              </div>
              {rows.length === 0 ? (
                <div style={{ padding: 32, textAlign: 'center', color: 'var(--text-muted)' }}>
                  لا توجد سجلات مطابقة للفلاتر المحددة
                </div>
              ) : (
                <div className="datatable-wrapper">
                  <table className="datatable">
                    <thead>
                      <tr>
                        <th style={{ width: 52, textAlign: 'center' }}>#</th>
                        {reportConfig.columns.map((c, idx) => (
                          <th key={idx}>{c.header}</th>
                        ))}
                        {isAdminMode && (activeModule === 'sales' || activeModule === 'purchases') && (
                          <th style={{ textAlign: 'center', whiteSpace: 'nowrap' }}>عرض الفاتورة</th>
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((row, idx) => (
                        <tr key={row.id || idx}>
                          <td style={{ textAlign: 'center', color: 'var(--text-muted)', fontWeight: 600 }}>{idx + 1}</td>
                          {reportConfig.columns.map((col, cIdx) => (
                            <td key={cIdx} style={cIdx === 0 ? { fontWeight: 600 } : undefined}>
                              {col.render ? col.render(row) : (row[col.key] ?? '-')}
                            </td>
                          ))}
                          {isAdminMode && (activeModule === 'sales' || activeModule === 'purchases') && (
                            <td style={{ textAlign: 'center', whiteSpace: 'nowrap' }}>
                              <button
                                type="button"
                                className="btn btn-outline btn-sm"
                                onClick={() => setInvoicePreview({ open: true, invoice: row, type: activeModule === 'sales' ? 'sale' : 'purchase' })}
                                style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '3px 9px', fontSize: '0.76rem' }}
                              >
                                <Eye size={13} /> عرض الفاتورة
                              </button>
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <div className="datatable-footer">
                إجمالي النتائج: {rows.length} سجل
              </div>
            </div>
          )}

          {/* Inventory Movements Log when on inventory */}
          {(activeView === 'both' || activeView === 'table') && activeModule === 'inventory' && (data?.movements || []).length > 0 && (
            <div className="datatable-card">
              <div className="datatable-header">
                <div className="datatable-header-top">
                  <h3 className="card-title" style={{ fontSize: 16 }}>
                    سجل حركات المخزن ({(data.movements || []).length} حركة)
                  </h3>
                </div>
              </div>
              <div className="datatable-wrapper">
                <table className="datatable">
                  <thead>
                    <tr>
                      <th>التاريخ</th>
                      <th>الصنف</th>
                      <th>نوع الحركة</th>
                      <th>التغير بالوزن (كجم)</th>
                      <th>الجهة / البيان</th>
                      <th>ملاحظات</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(data.movements || []).map((m) => (
                      <tr key={m.id}>
                        <td>{fmtDate(m.date)}</td>
                        <td style={{ fontWeight: 700 }}>{m.item_name}</td>
                        <td>{m.movement_type}</td>
                        <td style={{ fontWeight: 700, color: m.weight_delta >= 0 ? '#059669' : '#DC2626' }}>
                          {m.weight_delta >= 0 ? `+${fmt(m.weight_delta, 2)}` : fmt(m.weight_delta, 2)}
                        </td>
                        <td>{m.party_label || '-'}</td>
                        <td>{m.notes || '-'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="datatable-footer">
                إجمالي الحركات: {(data.movements || []).length} حركة
              </div>
            </div>
          )}
        </>
      )}

      {/* A4 Printable Report Modal */}
      <PrintableReport
        isOpen={isPrintOpen}
        onClose={() => setIsPrintOpen(false)}
        reportTitle={`تقرير المصنع — ${modMeta.label}`}
        subtitle={`الفترة: ${startDate || 'البداية'} إلى ${endDate || 'الآن'}`}
        summaryCards={reportConfig.kpis.slice(0, 6).map((k) => ({ label: k.label, value: String(k.value), color: k.color }))}
        columns={reportConfig.columns}
        data={rows}
        branchName={user?.branch_name || 'المصنع'}
        userName={user?.full_name || 'مسؤول المصنع'}
      />

      <PrintableFactoryInvoice
        isOpen={invoicePreview.open}
        onClose={() => setInvoicePreview({ open: false, invoice: null, type: 'sale' })}
        invoice={invoicePreview.invoice}
        type={invoicePreview.type}
      />
    </div>
  );
};

export default FactoryReportsPage;
