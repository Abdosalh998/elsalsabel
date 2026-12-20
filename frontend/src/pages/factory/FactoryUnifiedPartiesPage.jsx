import { useState, useEffect, useCallback } from 'react';
import {
  UserCheck, Users, Truck, Factory, Search, Eye, ArrowLeftRight, GitMerge,
  RefreshCw, Trash2, AlertTriangle, CheckCircle2, FileSpreadsheet
} from 'lucide-react';
import toast from 'react-hot-toast';
import { format } from 'date-fns';
import * as XLSX from 'xlsx';
import { factoryPartiesService } from '../../services/factoryParties.service';
import Modal from '../../components/common/Modal';
import '../../components/common/DataTable.css';

const fmt = (n, d = 2) => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const fmtDate = (d) => {
  if (!d) return '-';
  try { return format(new Date(d), 'yyyy/MM/dd'); } catch { return String(d).slice(0, 10); }
};

const ROLE_META = {
  customer: { label: 'عميل', bg: '#E0F2FE', color: '#0369A1', icon: Users },
  supplier: { label: 'مورد خامات', bg: '#FEF3C7', color: '#B45309', icon: Truck },
  extrusion: { label: 'عميل تشغيل (مكبس)', bg: '#EDE9FE', color: '#6D28D9', icon: Factory },
};

const SignedBadge = ({ val, zeroText = 'خالص' }) => {
  const n = Number(val || 0);
  if (n > 0.01) {
    return <span style={{ color: '#DC2626', fontWeight: 800 }}>عليه {fmt(n)} ج.م</span>;
  }
  if (n < -0.01) {
    return <span style={{ color: '#059669', fontWeight: 800 }}>له {fmt(Math.abs(n))} ج.م</span>;
  }
  return <span style={{ color: '#64748B', fontWeight: 600 }}>{zeroText}</span>;
};

const FactoryUnifiedPartiesPage = () => {
  const [parties, setParties] = useState([]);
  const [summary, setSummary] = useState({});
  const [duplicates, setDuplicates] = useState([]);
  const [loading, setLoading] = useState(true);

  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [multiOnly, setMultiOnly] = useState(false);

  // 360 Detail Modal
  const [detailData, setDetailData] = useState(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  // Cross-Role Settlement Modal
  const [settleForm, setSettleForm] = useState({
    date: format(new Date(), 'yyyy-MM-dd'),
    from_role: 'supplier',
    to_role: 'customer',
    amount: '',
    notes: '',
  });
  const [settling, setSettling] = useState(false);

  // Manual Merge Modal
  const [isMergeOpen, setIsMergeOpen] = useState(false);
  const [mergeTargetId, setMergeTargetId] = useState('');
  const [mergeSourceId, setMergeSourceId] = useState('');
  const [merging, setMerging] = useState(false);

  // Reclassify Role State (inside 360 modal)
  const [reclassifyBox, setReclassifyBox] = useState(null);
  const [reclassifying, setReclassifying] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await factoryPartiesService.getMasterParties({
        search: search.trim() || undefined,
        role: roleFilter,
        multi_only: multiOnly ? 'true' : 'false',
      });
      if (res.success) {
        setParties(res.data.parties || []);
        setSummary(res.data.summary || {});
        setDuplicates(res.data.potential_duplicates || []);
      }
    } catch {
      toast.error('تعذر تحميل الدليل الموحد للأشخاص');
    } finally {
      setLoading(false);
    }
  }, [search, roleFilter, multiOnly]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const open360 = async (id) => {
    setLoadingDetail(true);
    setDetailData({ master: { id, display_name: '...' } });
    try {
      const res = await factoryPartiesService.getMasterParty360(id);
      if (res.success) {
        setDetailData(res.data);
        const roles = [];
        if (res.data.profiles?.supplier_profiles?.length || res.data.profiles?.suppliers?.length) roles.push('supplier');
        if (res.data.profiles?.customers?.length) roles.push('customer');
        if (res.data.profiles?.extrusion?.length) roles.push('extrusion');
        if (roles.length >= 2) {
          setSettleForm((p) => ({ ...p, from_role: roles[0], to_role: roles[1], amount: '', notes: '' }));
        }
      }
    } catch {
      toast.error('تعذر تحميل كشف الحساب الموحد');
      setDetailData(null);
    } finally {
      setLoadingDetail(false);
    }
  };

  const handleMerge = async (targetId, sourceId) => {
    setMerging(true);
    try {
      const res = await factoryPartiesService.mergeMasterParties({
        target_master_id: Number(targetId),
        source_master_id: Number(sourceId),
      });
      toast.success(res.message || 'تم دمج الحسابين بنجاح');
      setIsMergeOpen(false);
      setMergeTargetId('');
      setMergeSourceId('');
      loadData();
    } catch (err) {
      toast.error(err?.response?.data?.message || 'تعذر الدمج');
    } finally {
      setMerging(false);
    }
  };

  const handleReclassifyProfile = async (e) => {
    e.preventDefault();
    if (!reclassifyBox) return;
    setReclassifying(true);
    try {
      const res = await factoryPartiesService.reclassifyRecords({
        source_role: reclassifyBox.source_role,
        source_profile_id: reclassifyBox.source_profile_id,
        all_for_source: true,
        target_role: reclassifyBox.target_role,
        deactivate_empty_source: true,
      });
      toast.success(res.message || 'تم نقل الحساب إلى القسم الجديد بنجاح');
      setReclassifyBox(null);
      await loadData();
      if (detailData?.master?.id) open360(detailData.master.id);
    } catch (err) {
      toast.error(err?.response?.data?.message || 'تعذر نقل الحساب');
    } finally {
      setReclassifying(false);
    }
  };

  const handleCrossSettle = async (e) => {
    e.preventDefault();
    if (!detailData?.master?.id) return;
    if (settleForm.from_role === settleForm.to_role) {
      return toast.error('اختر صفتيْن مختلفتيْن لإجراء المقاصة');
    }
    if (Number(settleForm.amount || 0) <= 0) {
      return toast.error('أدخل مبلغ مقاصة أكبر من الصفر');
    }
    setSettling(true);
    try {
      const res = await factoryPartiesService.createCrossSettlement(detailData.master.id, {
        ...settleForm,
        amount: Number(settleForm.amount),
      });
      toast.success(res.message || 'تمت المقاصة بين الأدوار بنجاح');
      open360(detailData.master.id);
      loadData();
    } catch (err) {
      toast.error(err?.response?.data?.message || 'تعذر تنفيذ المقاصة');
    } finally {
      setSettling(false);
    }
  };

  const handleDeleteCrossSettle = async (settlementId) => {
    if (!window.confirm('هل تريد حذف هذه المقاصة وعكس أثرها على الصفتين؟')) return;
    try {
      await factoryPartiesService.deleteCrossSettlement(settlementId);
      toast.success('تم حذف المقاصة وعكس الأثر بنجاح');
      if (detailData?.master?.id) open360(detailData.master.id);
      loadData();
    } catch (err) {
      toast.error(err?.response?.data?.message || 'تعذر الحذف');
    }
  };

  const handleExportExcel = () => {
    const rows = parties.map((p) => ({
      'الاسم الموحد': p.display_name,
      'الأدوار النشطة': p.roles.map((r) => ROLE_META[r]?.label || r).join(' + '),
      'رصيد العميل (لنا+/علينا-)': p.customer_signed,
      'رصيد المورد (لنا+/علينا-)': p.supplier_signed,
      'رصيد التشغيل المالي (لنا+/علينا-)': p.extrusion_signed,
      'خام بالمكبس (كجم)': p.extrusion_remaining_weight,
      'صافي الموقف الكلي (لنا+/علينا-)': p.net_position_for_us,
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'الحسابات_الموحدة_360');
    XLSX.writeFile(wb, 'الدليل_الموحد_للاشخاص_360.xlsx');
  };

  const detailRoles = detailData?.profiles
    ? [
        ...(detailData.profiles.customers?.length ? ['customer'] : []),
        ...(detailData.profiles.suppliers?.length ? ['supplier'] : []),
        ...(detailData.profiles.extrusion?.length ? ['extrusion'] : []),
      ]
    : [];

  return (
    <div className="page-container" style={{ direction: 'rtl' }}>
      <div className="page-header" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 18 }}>
        <div>
          <h1 className="page-title" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <UserCheck size={26} color="var(--primary)" />
            الحسابات الموحّدة 360° (متعددو الأدوار)
          </h1>
          <p className="page-subtitle">
            ربط تلقائي لكل شخص يجمع بين أكثر من صفة (عميل + مورد خامات + عميل تشغيل قطاعات) وعرض صافي الموقف المالي الكلي والمقاصة بين أدواره
          </p>
        </div>
        <div className="no-print" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn btn-outline btn-sm" onClick={handleExportExcel}>
            <FileSpreadsheet size={16} /> تصدير Excel
          </button>
          <button className="btn btn-outline btn-sm" onClick={() => setIsMergeOpen(true)}>
            <GitMerge size={16} /> ربط / دمج اسمين متشابهين
          </button>
          <button className="btn btn-primary btn-sm" onClick={loadData}>
            <RefreshCw size={15} /> تحديث والربط التلقائي
          </button>
        </div>
      </div>

      {/* KPIs */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(195px, 1fr))', gap: 12, marginBottom: 18 }}>
        <div className="card" style={{ padding: 14 }}>
          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>إجمالي الأشخاص / الجهات الموحّدة</div>
          <div style={{ fontSize: 22, fontWeight: 800, color: 'var(--primary)', marginTop: 4 }}>{summary.total_parties || 0}</div>
        </div>
        <div className="card" style={{ padding: 14, border: '1px solid #DDD6FE', background: '#F5F3FF' }}>
          <div style={{ fontSize: 12, color: '#6D28D9', fontWeight: 700 }}>أشخاص متعددو الأدوار (2+ صفات)</div>
          <div style={{ fontSize: 22, fontWeight: 800, color: '#6D28D9', marginTop: 4 }}>{summary.multi_role_count || 0}</div>
        </div>
        <div className="card" style={{ padding: 14, border: '1px solid #FECACA', background: '#FEF2F2' }}>
          <div style={{ fontSize: 12, color: '#B91C1C', fontWeight: 700 }}>صافي المستحق لنا (مديونيات)</div>
          <div style={{ fontSize: 20, fontWeight: 800, color: '#B91C1C', marginTop: 4 }}>{fmt(summary.total_receivable_net)} ج.م</div>
        </div>
        <div className="card" style={{ padding: 14, border: '1px solid #BBF7D0', background: '#F0FDF4' }}>
          <div style={{ fontSize: 12, color: '#15803D', fontWeight: 700 }}>صافي المستحق لهم (أرصدة دائنة)</div>
          <div style={{ fontSize: 20, fontWeight: 800, color: '#15803D', marginTop: 4 }}>{fmt(summary.total_payable_net)} ج.م</div>
        </div>
      </div>

      {/* Suggested Name Matches Banner */}
      {duplicates.length > 0 && (
        <div className="card" style={{ padding: 14, marginBottom: 16, background: '#FFFBEB', border: '1px solid #FDE68A' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 800, color: '#92400E', marginBottom: 8 }}>
            <AlertTriangle size={17} /> أسماء متشابهة قد تخص نفس الشخص (اضغط دمج لربطها معاً):
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {duplicates.slice(0, 6).map((d, idx) => (
              <div key={idx} style={{ background: '#FFFFFF', border: '1px solid #FCD34D', borderRadius: 10, padding: '6px 12px', display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5 }}>
                <span>
                  <strong>{d.party_a.display_name}</strong> ({d.party_a.roles.map((r) => ROLE_META[r]?.label).join('، ')})
                  {' ↔ '}
                  <strong>{d.party_b.display_name}</strong> ({d.party_b.roles.map((r) => ROLE_META[r]?.label).join('، ')})
                </span>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  style={{ padding: '2px 8px', fontSize: 11.5 }}
                  onClick={() => handleMerge(d.party_a.id, d.party_b.id)}
                >
                  <GitMerge size={12} /> دمج
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Main Directory Table */}
      <div className="datatable-card">
        <div className="datatable-header">
          <div className="datatable-header-top">
            <h3 className="card-title">قائمة الحسابات الموحدة ({parties.length})</h3>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
              <div style={{ position: 'relative' }}>
                <Search size={15} style={{ position: 'absolute', right: 10, top: 10, color: '#94A3B8' }} />
                <input
                  type="text"
                  className="form-input"
                  style={{ paddingRight: 32, minWidth: 210 }}
                  placeholder="بحث بالاسم أو اللقب..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
              <select className="form-input" style={{ width: 'auto' }} value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)}>
                <option value="all">كل الأدوار</option>
                <option value="customer">عملاء</option>
                <option value="supplier">موردين خامات</option>
                <option value="extrusion">عملاء / مصانع تشغيل</option>
              </select>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', fontSize: 13, fontWeight: 700, color: '#6D28D9' }}>
                <input type="checkbox" checked={multiOnly} onChange={(e) => setMultiOnly(e.target.checked)} />
                متعددو الأدوار فقط ({summary.multi_role_count || 0})
              </label>
            </div>
          </div>
        </div>

        {loading ? (
          <div style={{ padding: 36, textAlign: 'center', color: 'var(--text-muted)' }}>جاري التحميل...</div>
        ) : parties.length === 0 ? (
          <div style={{ padding: 36, textAlign: 'center', color: 'var(--text-muted)' }}>لا توجد نتائج مطابقة.</div>
        ) : (
          <div className="datatable-wrapper">
            <table className="datatable">
              <thead>
                <tr>
                  <th>الاسم الموحّد</th>
                  <th>الأدوار / الصفات النشطة</th>
                  <th>كعميل</th>
                  <th>كمورد خامات</th>
                  <th>كتشغيل (مالي / خام)</th>
                  <th>صافي الموقف الكلي (360°)</th>
                  <th style={{ textAlign: 'center' }}>كشف 360° ومقاصة</th>
                </tr>
              </thead>
              <tbody>
                {parties.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <div style={{ fontWeight: 800, color: '#0F172A' }}>{p.display_name}</div>
                      {p.aliases?.length > 1 && (
                        <div style={{ fontSize: 11, color: '#64748B' }}>الأسماء المربوطة: {p.aliases.join(' ، ')}</div>
                      )}
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                        {p.roles.map((r) => {
                          const rm = ROLE_META[r];
                          return (
                            <span key={r} style={{ background: rm.bg, color: rm.color, padding: '2px 9px', borderRadius: 20, fontSize: 11.5, fontWeight: 700 }}>
                              {rm.label}
                            </span>
                          );
                        })}
                      </div>
                    </td>
                    <td>{p.roles.includes('customer') ? <SignedBadge val={p.customer_signed} /> : <span style={{ color: '#CBD5E1' }}>—</span>}</td>
                    <td>{p.roles.includes('supplier') ? <SignedBadge val={p.supplier_signed} /> : <span style={{ color: '#CBD5E1' }}>—</span>}</td>
                    <td>
                      {p.roles.includes('extrusion') ? (
                        <div>
                          <SignedBadge val={p.extrusion_signed} />
                          {p.extrusion_remaining_weight !== 0 && (
                            <div style={{ fontSize: 11, color: '#6D28D9', fontWeight: 700 }}>
                              خام بالمكبس: {fmt(p.extrusion_remaining_weight, 1)} كجم
                            </div>
                          )}
                        </div>
                      ) : <span style={{ color: '#CBD5E1' }}>—</span>}
                    </td>
                    <td style={{ background: p.is_multi_role ? '#FAF5FF' : undefined }}>
                      <SignedBadge val={p.net_position_for_us} />
                    </td>
                    <td style={{ textAlign: 'center' }}>
                      <button type="button" className="btn btn-primary btn-sm" onClick={() => open360(p.id)}>
                        <Eye size={14} /> كشف 360°
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="datatable-footer">إجمالي الجهات: {parties.length}</div>
      </div>

      {/* 360° Detail & Cross-Role Settlement Modal */}
      <Modal
        isOpen={Boolean(detailData)}
        onClose={() => setDetailData(null)}
        title={detailData?.master?.display_name ? `كشف الحساب الموحّد 360° — ${detailData.master.display_name}` : 'كشف الحساب الموحد'}
        size="lg"
      >
        {loadingDetail || !detailData?.balances ? (
          <div style={{ padding: 30, textAlign: 'center', color: 'var(--text-muted)' }}>جاري تحميل التفاصيل...</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {/* Role Breakdown Summary */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10 }}>
              <div className="card" style={{ padding: 12, background: '#F0F9FF', border: '1px solid #BAE6FD' }}>
                <div style={{ fontSize: 11.5, color: '#0369A1', fontWeight: 700 }}>كـ عميل</div>
                <div style={{ marginTop: 4 }}><SignedBadge val={detailData.balances.customer_signed} /></div>
                {(detailData.profiles?.customers || []).map((cp) => (
                  <button
                    key={cp.id}
                    type="button"
                    className="btn btn-outline btn-sm"
                    style={{ marginTop: 6, padding: '2px 8px', fontSize: 11, color: '#0369A1', borderColor: '#7DD3FC', width: '100%' }}
                    onClick={() => setReclassifyBox({ source_role: 'customer', source_profile_id: cp.id, profile_name: cp.name, target_role: 'extrusion' })}
                  >
                    <ArrowLeftRight size={11} /> نقل ({cp.name}) لقسم آخر
                  </button>
                ))}
              </div>
              <div className="card" style={{ padding: 12, background: '#FFFBEB', border: '1px solid #FDE68A' }}>
                <div style={{ fontSize: 11.5, color: '#B45309', fontWeight: 700 }}>كـ مورد خامات</div>
                <div style={{ marginTop: 4 }}><SignedBadge val={detailData.balances.supplier_signed} /></div>
                {(detailData.profiles?.supplier_profiles || detailData.profiles?.suppliers || []).map((sp) => (
                  <button
                    key={sp.id}
                    type="button"
                    className="btn btn-outline btn-sm"
                    style={{ marginTop: 6, padding: '2px 8px', fontSize: 11, color: '#B45309', borderColor: '#FCD34D', width: '100%' }}
                    onClick={() => setReclassifyBox({ source_role: 'supplier', source_profile_id: sp.id, profile_name: sp.name, target_role: 'customer_sections' })}
                  >
                    <ArrowLeftRight size={11} /> نقل ({sp.name}) لقسم آخر
                  </button>
                ))}
              </div>
              <div className="card" style={{ padding: 12, background: '#F5F3FF', border: '1px solid #DDD6FE' }}>
                <div style={{ fontSize: 11.5, color: '#6D28D9', fontWeight: 700 }}>كـ تشغيل قطاعات</div>
                <div style={{ marginTop: 4 }}><SignedBadge val={detailData.balances.extrusion_signed} /></div>
                <div style={{ fontSize: 11, color: '#6D28D9', marginTop: 2 }}>رصيد خام: {fmt(detailData.balances.extrusion_remaining_weight, 1)} كجم</div>
                {(detailData.profiles?.extrusion || []).map((ep) => (
                  <button
                    key={ep.id}
                    type="button"
                    className="btn btn-outline btn-sm"
                    style={{ marginTop: 6, padding: '2px 8px', fontSize: 11, color: '#6D28D9', borderColor: '#C4B5FD', width: '100%' }}
                    onClick={() => setReclassifyBox({ source_role: 'extrusion', source_profile_id: ep.id, profile_name: ep.name, target_role: 'customer_sections' })}
                  >
                    <ArrowLeftRight size={11} /> نقل ({ep.name}) لقسم آخر
                  </button>
                ))}
              </div>
              <div className="card" style={{ padding: 12, background: '#F8FAFC', border: '2px solid #0F172A' }}>
                <div style={{ fontSize: 11.5, color: '#0F172A', fontWeight: 800 }}>صافي الموقف الكلي</div>
                <div style={{ marginTop: 4, fontSize: 15 }}><SignedBadge val={detailData.balances.net_position_for_us} /></div>
              </div>
            </div>

            {/* Quick Reclassify Box */}
            {reclassifyBox && (
              <form onSubmit={handleReclassifyProfile} style={{ padding: 12, borderRadius: 10, background: '#FFF7ED', border: '1px solid #FDBA74', display: 'grid', gap: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <strong style={{ color: '#9A3412', fontSize: 13 }}>
                    نقل جميع حركات ورصيد «{reclassifyBox.profile_name}» ({ROLE_META[reclassifyBox.source_role]?.label}) إلى قسم آخر:
                  </strong>
                  <button type="button" className="btn btn-outline btn-sm" onClick={() => setReclassifyBox(null)}>إغلاق</button>
                </div>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  <select
                    className="form-input"
                    style={{ flex: '1 1 220px' }}
                    value={reclassifyBox.target_role}
                    onChange={(e) => setReclassifyBox((p) => ({ ...p, target_role: e.target.value }))}
                  >
                    <option value="customer_sections">حساب عملاء القطاعات</option>
                    <option value="customer_management">حساب عملاء الإدارة</option>
                    {reclassifyBox.source_role !== 'extrusion' && <option value="extrusion">تشغيل القطاعات (المكابس)</option>}
                    {reclassifyBox.source_role !== 'supplier' && <option value="supplier">موردين الخامات</option>}
                  </select>
                  <button type="submit" className="btn btn-primary btn-sm" disabled={reclassifying}>
                    {reclassifying ? 'جاري النقل...' : 'تأكيد النقل وإعادة التصنيف'}
                  </button>
                </div>
              </form>
            )}

            {/* Cross-Role Settlement Box (when 2+ active roles) */}
            {detailRoles.length >= 2 && (
              <form onSubmit={handleCrossSettle} style={{ padding: 14, borderRadius: 12, background: '#FAF5FF', border: '1px dashed #7C3AED' }}>
                <div style={{ fontWeight: 800, color: '#5B21B6', marginBottom: 10, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <ArrowLeftRight size={16} /> مقاصة / تسوية مالية بين صفات هذا الشخص (لا تغيّر الصافي الكلي)
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8, alignItems: 'end' }}>
                  <div>
                    <label className="form-label" style={{ fontSize: 11.5 }}>خصم من رصيد (له عندنا)</label>
                    <select className="form-input" value={settleForm.from_role} onChange={(e) => setSettleForm((p) => ({ ...p, from_role: e.target.value }))}>
                      {detailRoles.map((r) => <option key={r} value={r}>{ROLE_META[r].label}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="form-label" style={{ fontSize: 11.5 }}>لسداد مديونية (عليه لنا)</label>
                    <select className="form-input" value={settleForm.to_role} onChange={(e) => setSettleForm((p) => ({ ...p, to_role: e.target.value }))}>
                      {detailRoles.map((r) => <option key={r} value={r}>{ROLE_META[r].label}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="form-label" style={{ fontSize: 11.5 }}>المبلغ (ج.م)</label>
                    <input type="number" step="0.01" className="form-input" value={settleForm.amount} onChange={(e) => setSettleForm((p) => ({ ...p, amount: e.target.value }))} required />
                  </div>
                  <div>
                    <label className="form-label" style={{ fontSize: 11.5 }}>التاريخ</label>
                    <input type="date" className="form-input" value={settleForm.date} onChange={(e) => setSettleForm((p) => ({ ...p, date: e.target.value }))} />
                  </div>
                  <div>
                    <button type="submit" className="btn btn-primary btn-sm" disabled={settling} style={{ width: '100%' }}>
                      <CheckCircle2 size={14} /> {settling ? 'جاري...' : 'تنفيذ المقاصة'}
                    </button>
                  </div>
                </div>
              </form>
            )}

            {/* Cross Settlements History */}
            {(detailData.cross_settlements || []).length > 0 && (
              <div>
                <h4 style={{ margin: '0 0 6px', fontSize: 13.5, fontWeight: 800 }}>سجل المقاصات بين الأدوار:</h4>
                <div style={{ display: 'grid', gap: 6 }}>
                  {detailData.cross_settlements.map((cs) => (
                    <div key={cs.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px 12px', background: '#F8FAFC', borderRadius: 8, border: '1px solid #E2E8F0', fontSize: 12.5 }}>
                      <span>
                        {fmtDate(cs.date)} — من <strong>{ROLE_META[cs.from_role]?.label}</strong> إلى <strong>{ROLE_META[cs.to_role]?.label}</strong>: <strong>{fmt(cs.amount)} ج.م</strong>
                      </span>
                      <button type="button" className="btn btn-sm" style={{ color: '#DC2626', background: '#FEE2E2', padding: '2px 8px' }} onClick={() => handleDeleteCrossSettle(cs.id)}>
                        <Trash2 size={13} /> عكس وحذف
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Unified Timeline */}
            <div>
              <h4 style={{ margin: '0 0 8px', fontSize: 14, fontWeight: 800 }}>
                سجل الحركات الموحّد عبر كل الأدوار ({(detailData.timeline || []).length} حركة)
              </h4>
              <div style={{ maxHeight: 300, overflowY: 'auto', border: '1px solid #E2E8F0', borderRadius: 10 }}>
                <table className="datatable">
                  <thead>
                    <tr>
                      <th>التاريخ</th>
                      <th>الصفة</th>
                      <th>الصنف / البيان</th>
                      <th>الوزن</th>
                      <th>عليه لنا (+)</th>
                      <th>له / مسدّد (-)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(detailData.timeline || []).map((t) => (
                      <tr key={t.uid}>
                        <td>{fmtDate(t.date)}</td>
                        <td>
                          <span style={{
                            background: (ROLE_META[t.role] || ROLE_META.customer).bg,
                            color: (ROLE_META[t.role] || ROLE_META.customer).color,
                            padding: '2px 8px', borderRadius: 12, fontSize: 11, fontWeight: 700,
                          }}>
                            {t.role_label}
                          </span>
                        </td>
                        <td>{t.item_name || t.notes || t.type}</td>
                        <td>{t.weight ? `${fmt(t.weight, 1)} كجم` : '-'}</td>
                        <td style={{ color: '#DC2626', fontWeight: 700 }}>{t.debit_for_us > 0 ? fmt(t.debit_for_us) : '-'}</td>
                        <td style={{ color: '#059669', fontWeight: 700 }}>{t.credit_to_party > 0 ? fmt(t.credit_to_party) : '-'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* Manual Merge Modal */}
      <Modal isOpen={isMergeOpen} onClose={() => setIsMergeOpen(false)} title="ربط / دمج اسمين يخصان نفس الشخص" size="md">
        <div style={{ display: 'grid', gap: 12 }}>
          <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
            إذا ظهر نفس الشخص باسمين مختلفين في شيتين (مثلاً: «أشرف الفحام» و«اشرف»)، اختر الاسم الرئيسي والاسم المكرر لدمجهما في ملف موحّد دون التأثير على الحركات السابقة.
          </p>
          <div>
            <label className="form-label">الملف الرئيسي (يُحفظ اسمه)</label>
            <select className="form-input" value={mergeTargetId} onChange={(e) => setMergeTargetId(e.target.value)}>
              <option value="">-- اختر الشخص الرئيسي --</option>
              {parties.map((p) => (
                <option key={p.id} value={p.id}>{p.display_name} ({p.roles.map((r) => ROLE_META[r]?.label).join(' + ')})</option>
              ))}
            </select>
          </div>
          <div>
            <label className="form-label">الاسم الآخر المراد دمجه معه</label>
            <select className="form-input" value={mergeSourceId} onChange={(e) => setMergeSourceId(e.target.value)}>
              <option value="">-- اختر الاسم المراد دمجه --</option>
              {parties.filter((p) => String(p.id) !== String(mergeTargetId)).map((p) => (
                <option key={p.id} value={p.id}>{p.display_name} ({p.roles.map((r) => ROLE_META[r]?.label).join(' + ')})</option>
              ))}
            </select>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn btn-outline" onClick={() => setIsMergeOpen(false)}>إلغاء</button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!mergeTargetId || !mergeSourceId || merging}
              onClick={() => handleMerge(mergeTargetId, mergeSourceId)}
            >
              <GitMerge size={15} /> {merging ? 'جاري الدمج...' : 'تأكيد الدمج'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
};

export default FactoryUnifiedPartiesPage;
