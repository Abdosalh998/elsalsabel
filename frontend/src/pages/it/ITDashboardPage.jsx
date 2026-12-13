import { useState, useEffect, useCallback } from 'react';
import {
  LifeBuoy, BellRing, Search, Send, CheckCircle2, Clock, Eye, Plus,
  Power, Trash2, Paperclip, X, Image as ImageIcon, ShieldAlert, Users, RefreshCw,
  Settings, Lock, EyeOff, Unlock, Save
} from 'lucide-react';
import toast from 'react-hot-toast';
import { format } from 'date-fns';
import { supportService } from '../../services/support.service';
import Modal from '../../components/common/Modal';
import '../../components/common/DataTable.css';

const fmtDateTime = (d) => {
  if (!d) return '-';
  try { return format(new Date(d), 'yyyy/MM/dd - hh:mm a'); } catch { return String(d).slice(0, 16); }
};

const STATUS_META = {
  open: { label: 'مفتوحة', bg: '#DBEAFE', color: '#1D4ED8' },
  in_progress: { label: 'جاري العمل', bg: '#FEF3C7', color: '#B45309' },
  resolved: { label: 'تم الحل', bg: '#DCFCE7', color: '#15803D' },
  closed: { label: 'مغلقة', bg: '#F1F5F9', color: '#475569' },
};

const PRIORITY_META = {
  low: { label: 'منخفضة', bg: '#F1F5F9', color: '#475569' },
  medium: { label: 'متوسطة', bg: '#E0F2FE', color: '#0369A1' },
  high: { label: 'عالية', bg: '#FFEDD5', color: '#C2410C' },
  urgent: { label: 'عاجلة', bg: '#FEE2E2', color: '#B91C1C' },
};

const CATEGORY_LABELS = {
  technical: 'عطل تقني / برمجي',
  data: 'خطأ بيانات أو فواتير',
  inventory: 'المخزن والأرصدة',
  feature: 'طلب تعديل / ميزة جديدة',
  other: 'أخرى',
};

const compressImageFile = (file) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('فشل قراءة الصورة'));
    reader.onload = (ev) => {
      const img = new Image();
      img.onerror = () => reject(new Error('صورة غير صالحة'));
      img.onload = () => {
        const maxW = 1400;
        const scale = img.width > maxW ? maxW / img.width : 1;
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.8));
      };
      img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
  });

const ITDashboardPage = ({ mode = 'tickets' }) => {
  const [tickets, setTickets] = useState([]);
  const [counts, setCounts] = useState({});
  const [branches, setBranches] = useState([]);
  const [announcements, setAnnouncements] = useState([]);
  const [loading, setLoading] = useState(true);

  // Access Settings (Paid Service Control)
  const [globalSetting, setGlobalSetting] = useState({ mode: 'active', disabled_message: '' });
  const [targetSettings, setTargetSettings] = useState([]);
  const [savingScope, setSavingScope] = useState('');
  // Ticket Filters
  const [branchFilter, setBranchFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [priorityFilter, setPriorityFilter] = useState('all');
  const [search, setSearch] = useState('');

  // Active Ticket Modal
  const [activeTicketData, setActiveTicketData] = useState(null);
  const [loadingDetails, setLoadingDetails] = useState(false);
  const [replyMsg, setReplyMsg] = useState('');
  const [replyScreenshot, setReplyScreenshot] = useState('');
  const [sendingReply, setSendingReply] = useState(false);
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [zoomImage, setZoomImage] = useState('');

  // New Announcement Modal
  const [isAnnModalOpen, setIsAnnModalOpen] = useState(false);
  const [savingAnn, setSavingAnn] = useState(false);
  const [annForm, setAnnForm] = useState({
    title: '',
    message: '',
    priority: 'info',
    target_scope: 'all', // 'all' | 'branches' | 'branch' | 'admin'
    target_branch_id: '',
    include_admin: false,
  });

  const loadTickets = useCallback(async () => {
    setLoading(true);
    try {
      const res = await supportService.getTickets({
        branch_id: branchFilter !== 'all' ? branchFilter : undefined,
        status: statusFilter !== 'all' ? statusFilter : undefined,
        priority: priorityFilter !== 'all' ? priorityFilter : undefined,
        search: search.trim() || undefined,
      });
      if (res.success) {
        setTickets(res.data.tickets || []);
        setCounts(res.data.counts || {});
        setBranches(res.data.branches || []);
      }
    } catch {
      toast.error('تعذر تحميل التذاكر');
    } finally {
      setLoading(false);
    }
  }, [branchFilter, statusFilter, priorityFilter, search]);

  const loadAnnouncements = useCallback(async () => {
    setLoading(true);
    try {
      const res = await supportService.getITAnnouncementsManage();
      if (res.success) {
        setAnnouncements(res.data.announcements || []);
        setBranches(res.data.branches || []);
      }
    } catch {
      toast.error('تعذر تحميل رسائل الدعم الفني');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadAccessSettings = useCallback(async () => {
    setLoading(true);
    try {
      const res = await supportService.getAccessSettings();
      if (res.success) {
        setGlobalSetting(res.data.global || { mode: 'active', disabled_message: '' });
        setTargetSettings(res.data.targets || []);
      }
    } catch {
      toast.error('تعذر تحميل إعدادات تفعيل الخدمة');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (mode === 'announcements') loadAnnouncements();
    else if (mode === 'access') loadAccessSettings();
    else loadTickets();
  }, [mode, loadTickets, loadAnnouncements, loadAccessSettings]);

  const openTicketModal = async (ticketId) => {
    setLoadingDetails(true);
    setActiveTicketData({ ticket: { id: ticketId }, replies: [] });
    try {
      const res = await supportService.getTicketDetails(ticketId);
      if (res.success) setActiveTicketData(res.data);
    } catch {
      toast.error('تعذر تحميل تفاصيل التذكرة');
      setActiveTicketData(null);
    } finally {
      setLoadingDetails(false);
    }
  };

  const handleStatusChange = async (ticketId, newStatus) => {
    setUpdatingStatus(true);
    try {
      const res = await supportService.updateTicketStatus(ticketId, newStatus);
      if (res.success) {
        toast.success('تم تحديث حالة التذكرة');
        if (activeTicketData?.ticket?.id === ticketId) {
          setActiveTicketData((prev) => prev ? { ...prev, ticket: { ...prev.ticket, status: newStatus } } : prev);
        }
        loadTickets();
      }
    } catch {
      toast.error('تعذر تحديث الحالة');
    } finally {
      setUpdatingStatus(false);
    }
  };

  const handleSendReply = async (e) => {
    e.preventDefault();
    if (!activeTicketData?.ticket?.id) return;
    if (!replyMsg.trim() && !replyScreenshot) {
      toast.error('يرجى كتابة الرد');
      return;
    }
    setSendingReply(true);
    try {
      const res = await supportService.addReply(activeTicketData.ticket.id, {
        message: replyMsg.trim(),
        screenshot_data: replyScreenshot || null,
      });
      if (res.success) {
        toast.success('تم إرسال الرد للفرع');
        setReplyMsg('');
        setReplyScreenshot('');
        openTicketModal(activeTicketData.ticket.id);
        loadTickets();
      }
    } catch {
      toast.error('تعذر إرسال الرد');
    } finally {
      setSendingReply(false);
    }
  };

  const handleReplyFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const url = await compressImageFile(file);
      setReplyScreenshot(url);
    } catch {
      toast.error('تعذر معالجة الصورة');
    }
  };

  const handleCreateAnnouncement = async (e) => {
    e.preventDefault();
    if (!annForm.title.trim() || !annForm.message.trim()) {
      toast.error('يرجى إدخال عنوان ونص الرسالة');
      return;
    }
    if (annForm.target_scope === 'branch' && !annForm.target_branch_id) {
      toast.error('يرجى اختيار الفرع المستهدف');
      return;
    }
    setSavingAnn(true);
    try {
      const res = await supportService.createITAnnouncement(annForm);
      if (res.success) {
        toast.success(res.message || 'تم إرسال الرسالة بنجاح');
        setIsAnnModalOpen(false);
        setAnnForm({ title: '', message: '', priority: 'info', target_scope: 'all', target_branch_id: '', include_admin: false });
        loadAnnouncements();
      }
    } catch (err) {
      toast.error(err?.response?.data?.message || 'تعذر إرسال الرسالة');
    } finally {
      setSavingAnn(false);
    }
  };

  const handleToggleAnn = async (id) => {
    try {
      const res = await supportService.toggleITAnnouncement(id);
      if (res.success) {
        toast.success(res.message);
        loadAnnouncements();
      }
    } catch {
      toast.error('تعذر تعديل حالة الرسالة');
    }
  };

  const handleDeleteAnn = async (id) => {
    if (!window.confirm('هل أنت متأكد من حذف هذه الرسالة؟')) return;
    try {
      const res = await supportService.deleteITAnnouncement(id);
      if (res.success) {
        toast.success('تم حذف الرسالة');
        loadAnnouncements();
      }
    } catch {
      toast.error('تعذر حذف الرسالة');
    }
  };

  const scopeLabel = (a) => {
    if (a.target_scope === 'all') return 'جميع الفروع + المدير العام';
    if (a.target_scope === 'branches') return 'جميع الفروع فقط';
    if (a.target_scope === 'admin') return 'المدير العام فقط';
    if (a.target_scope === 'branch') {
      return `فرع: ${a.target_branch_name || '#' + a.target_branch_id}${a.include_admin ? ' + المدير العام' : ''}`;
    }
    return a.target_scope;
  };

  const handleSaveGlobalAccess = async (applyToAll = false) => {
    setSavingScope(applyToAll ? 'global_all' : 'global');
    try {
      const res = await supportService.updateAccessSettings({
        scope_key: 'global',
        mode: globalSetting.mode,
        disabled_message: globalSetting.disabled_message,
        apply_to_all: applyToAll,
      });
      if (res.success) {
        toast.success(applyToAll ? 'تم تطبيق الإعدادات على جميع الفروع والمدير العام بنجاح' : 'تم حفظ الإعداد العام بنجاح');
        loadAccessSettings();
      }
    } catch (err) {
      toast.error(err?.response?.data?.message || 'تعذر حفظ الإعدادات');
    } finally {
      setSavingScope('');
    }
  };

  const handleSaveTargetAccess = async (target) => {
    setSavingScope(target.scope_key);
    try {
      const res = await supportService.updateAccessSettings({
        scope_key: target.scope_key,
        mode: target.mode,
        disabled_message: target.disabled_message,
      });
      if (res.success) {
        toast.success(`تم تحديث إعداد "${target.label}" بنجاح`);
        loadAccessSettings();
      }
    } catch (err) {
      toast.error(err?.response?.data?.message || 'تعذر حفظ الإعداد');
    } finally {
      setSavingScope('');
    }
  };

  if (mode === 'access') {
    const modeBadges = {
      active: { label: 'مفعّل ويعمل', bg: '#DCFCE7', color: '#15803D', icon: Unlock },
      locked: { label: 'ظاهر ومقفول برسالة', bg: '#FEF3C7', color: '#B45309', icon: Lock },
      hidden: { label: 'مخفي تماماً من القائمة', bg: '#FEE2E2', color: '#B91C1C', icon: EyeOff },
      inherit: { label: 'يتبع الإعداد العام', bg: '#F1F5F9', color: '#475569', icon: Settings },
    };

    return (
      <div className="page-container" style={{ direction: 'rtl' }}>
        <div className="page-header" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 18 }}>
          <div>
            <h1 className="page-title" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <Settings size={26} color="var(--primary)" />
              إعدادات تفعيل وإظهار خدمة الدعم الفني (IT)
            </h1>
            <p className="page-subtitle">التحكم في إظهار أو قفل أو إخفاء موديول الدعم الفني للكل أو لكل فرع والمدير العام مع تحديد رسالة السبب</p>
          </div>
          <button type="button" className="btn btn-outline btn-sm" onClick={loadAccessSettings}>
            <RefreshCw size={15} /> تحديث
          </button>
        </div>

        {loading ? (
          <div className="card" style={{ padding: 36, textAlign: 'center', color: 'var(--text-muted)' }}>جاري التحميل...</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
            {/* Global Setting Card */}
            <div className="card" style={{ padding: 20, border: '2px solid #DBEAFE', background: '#F8FAFC' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
                <div>
                  <h3 style={{ margin: 0, fontSize: 17, fontWeight: 800, color: '#0F172A' }}>🌐 الإعداد العام الافتراضي (الكل)</h3>
                  <p style={{ margin: '4px 0 0', fontSize: 12.5, color: '#64748B' }}>يُطبق على أي فرع أو المدير العام ما لم يتم تخصيص حالة مختلفة له بالأسفل</p>
                </div>
                <span style={{
                  background: (modeBadges[globalSetting.mode] || modeBadges.active).bg,
                  color: (modeBadges[globalSetting.mode] || modeBadges.active).color,
                  padding: '5px 14px', borderRadius: 20, fontSize: 12.5, fontWeight: 800,
                }}>
                  {(modeBadges[globalSetting.mode] || modeBadges.active).label}
                </span>
              </div>

              <div style={{ display: 'grid', gap: 12 }}>
                <div>
                  <label className="form-label">حالة الموديول العامة</label>
                  <select
                    className="form-input"
                    value={globalSetting.mode}
                    onChange={(e) => setGlobalSetting((p) => ({ ...p, mode: e.target.value }))}
                  >
                    <option value="active">✅ مفعّل ومفتوح (يعمل بشكل طبيعي)</option>
                    <option value="locked">🔒 ظاهر ومقفول برسالة (يظهر في الـ Sidebar وعند الضغط تظهر الرسالة)</option>
                    <option value="hidden">🚫 مخفي تماماً من القائمة الجانبية (ومقفل عند محاولة الوصول)</option>
                  </select>
                </div>

                <div>
                  <label className="form-label">رسالة التوضيح / سبب الإغلاق (تظهر للمسؤول عند فتح الموديول وهو مغلق)</label>
                  <textarea
                    className="form-input"
                    rows={3}
                    placeholder="مثال: خدمة الدعم الفني مدفوعة وغير مفعلة حالياً لعدم تجديد الاشتراك الشهري..."
                    value={globalSetting.disabled_message}
                    onChange={(e) => setGlobalSetting((p) => ({ ...p, disabled_message: e.target.value }))}
                  />
                </div>

                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={Boolean(savingScope)}
                    onClick={() => handleSaveGlobalAccess(false)}
                  >
                    <Save size={16} /> {savingScope === 'global' ? 'جاري الحفظ...' : 'حفظ الإعداد العام'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline"
                    disabled={Boolean(savingScope)}
                    onClick={() => handleSaveGlobalAccess(true)}
                  >
                    <Users size={16} /> {savingScope === 'global_all' ? 'جاري التطبيق...' : 'تطبيق هذا الوضع على الكل وإلغاء التخصيصات'}
                  </button>
                </div>
              </div>
            </div>

            {/* Per-Target Customizations */}
            <div className="card" style={{ padding: 20 }}>
              <h3 style={{ margin: '0 0 6px', fontSize: 16.5, fontWeight: 800 }}>🎯 تخصيص حالة الخدمة لكل فرع وللمدير العام</h3>
              <p style={{ margin: '0 0 16px', fontSize: 12.5, color: '#64748B' }}>
                يمكنك تفعيل الخدمة لفرع معين وإغلاقها أو إخفاؤها عن فرع آخر أو عن المدير العام بشكل مستقل
              </p>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 14 }}>
                {targetSettings.map((t) => {
                  const effectiveMode = t.mode === 'inherit' ? globalSetting.mode : t.mode;
                  const badge = modeBadges[effectiveMode] || modeBadges.active;
                  return (
                    <div key={t.scope_key} style={{ border: '1px solid #E2E8F0', borderRadius: 12, padding: 14, background: '#FFFFFF' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, gap: 8 }}>
                        <strong style={{ fontSize: 14.5, color: '#0F172A' }}>{t.label}</strong>
                        <span style={{ background: badge.bg, color: badge.color, padding: '3px 10px', borderRadius: 20, fontSize: 11.5, fontWeight: 700 }}>
                          {t.mode === 'inherit' ? `عام (${badge.label})` : badge.label}
                        </span>
                      </div>

                      <div style={{ display: 'grid', gap: 8 }}>
                        <div>
                          <label className="form-label" style={{ fontSize: 12 }}>حالة الوصول</label>
                          <select
                            className="form-input"
                            value={t.mode}
                            onChange={(e) => setTargetSettings((prev) => prev.map((x) => x.scope_key === t.scope_key ? { ...x, mode: e.target.value } : x))}
                          >
                            <option value="inherit">اتّباع الإعداد العام</option>
                            <option value="active">✅ مفعّل ومفتوح</option>
                            <option value="locked">🔒 ظاهر ومقفول برسالة</option>
                            <option value="hidden">🚫 مخفي تماماً من القائمة</option>
                          </select>
                        </div>

                        {t.mode !== 'inherit' && t.mode !== 'active' && (
                          <div>
                            <label className="form-label" style={{ fontSize: 12 }}>رسالة مخصصة (اتركه فارغاً لاستخدام الرسالة العامة)</label>
                            <textarea
                              className="form-input"
                              rows={2}
                              placeholder={globalSetting.disabled_message || 'سبب الإغلاق لهذا الحساب...'}
                              value={t.disabled_message || ''}
                              onChange={(e) => setTargetSettings((prev) => prev.map((x) => x.scope_key === t.scope_key ? { ...x, disabled_message: e.target.value } : x))}
                            />
                          </div>
                        )}

                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          disabled={savingScope === t.scope_key}
                          onClick={() => handleSaveTargetAccess(t)}
                          style={{ marginTop: 4 }}
                        >
                          <Save size={14} /> {savingScope === t.scope_key ? 'جاري الحفظ...' : `حفظ لـ ${t.label}`}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  if (mode === 'announcements') {
    return (
      <div className="page-container" style={{ direction: 'rtl' }}>
        <div className="page-header" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 18 }}>
          <div>
            <h1 className="page-title" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <BellRing size={26} color="var(--primary)" />
              إرسال رسائل وتنبيهات الفروع والمدير العام
            </h1>
            <p className="page-subtitle">رسائل إجبارية تظهر عند فتح الحساب ولا تختفي حتى يضغط المسؤول على "موافق — تم الاستلام" مع تتبع حالة كل مستلم</p>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn-outline btn-sm" onClick={loadAnnouncements}>
              <RefreshCw size={15} /> تحديث
            </button>
            <button type="button" className="btn btn-primary" onClick={() => setIsAnnModalOpen(true)}>
              <Plus size={18} /> إرسال رسالة جديدة
            </button>
          </div>
        </div>

        {loading ? (
          <div className="card" style={{ padding: 36, textAlign: 'center', color: 'var(--text-muted)' }}>جاري التحميل...</div>
        ) : announcements.length === 0 ? (
          <div className="card" style={{ padding: 40, textAlign: 'center', color: 'var(--text-muted)' }}>
            لم يتم إرسال أي رسائل أو تنبيهات للفروع بعد.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {announcements.map((a) => (
              <div
                key={a.id}
                className="card"
                style={{
                  padding: 18,
                  opacity: a.is_active ? 1 : 0.7,
                  borderRight: `5px solid ${a.priority === 'urgent' ? '#DC2626' : a.priority === 'warning' ? '#D97706' : '#2563EB'}`,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12 }}>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <h3 style={{ margin: 0, fontSize: 16.5, fontWeight: 800 }}>{a.title}</h3>
                      <span style={{
                        background: a.is_active ? '#DCFCE7' : '#F1F5F9',
                        color: a.is_active ? '#15803D' : '#64748B',
                        padding: '2px 10px', borderRadius: 20, fontSize: 11.5, fontWeight: 700,
                      }}>
                        {a.is_active ? 'نشطة' : 'متوقفة'}
                      </span>
                      <span style={{ background: '#EFF6FF', color: '#1D4ED8', padding: '2px 10px', borderRadius: 20, fontSize: 11.5, fontWeight: 700 }}>
                        المستهدف: {scopeLabel(a)}
                      </span>
                    </div>
                    <div style={{ fontSize: 12, color: '#64748B', marginTop: 4 }}>
                      تاريخ الإرسال: {fmtDateTime(a.created_at)} | تم الاستلام: <strong>{a.acknowledged_count}</strong> من <strong>{a.total_recipients}</strong>
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button type="button" className="btn btn-outline btn-sm" onClick={() => handleToggleAnn(a.id)} title={a.is_active ? 'إيقاف' : 'تفعيل'}>
                      <Power size={14} /> {a.is_active ? 'إيقاف' : 'تفعيل'}
                    </button>
                    <button type="button" className="btn btn-sm" style={{ background: '#FEE2E2', color: '#B91C1C' }} onClick={() => handleDeleteAnn(a.id)}>
                      <Trash2 size={14} /> حذف
                    </button>
                  </div>
                </div>

                <p style={{ margin: '10px 0 14px', whiteSpace: 'pre-wrap', lineHeight: 1.7, background: '#F8FAFC', padding: 12, borderRadius: 10, border: '1px solid #E2E8F0' }}>
                  {a.message}
                </p>

                {/* Recipients Live Tracking */}
                <div>
                  <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Users size={14} /> حالة الاستلام والموافقة لكل مسؤول:
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 8 }}>
                    {(a.recipients || []).map((rec) => (
                      <div
                        key={rec.user_id}
                        style={{
                          padding: '8px 12px',
                          borderRadius: 10,
                          border: `1px solid ${rec.acknowledged ? '#BBF7D0' : '#FDE68A'}`,
                          background: rec.acknowledged ? '#F0FDF4' : '#FFFBEB',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 3,
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontWeight: 700, fontSize: 13 }}>
                          <span>{rec.branch_name} ({rec.full_name})</span>
                          {rec.acknowledged ? (
                            <CheckCircle2 size={16} color="#15803D" />
                          ) : (
                            <Clock size={16} color="#B45309" />
                          )}
                        </div>
                        <div style={{ fontSize: 11.5, color: rec.acknowledged ? '#15803D' : '#92400E' }}>
                          {rec.acknowledged ? `وافق واستلم: ${fmtDateTime(rec.acknowledged_at)}` : 'لم يستلم / لم يوافق بعد'}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Broadcast Modal */}
        <Modal isOpen={isAnnModalOpen} onClose={() => setIsAnnModalOpen(false)} title="إرسال رسالة تنبيهية جديدة من الـ IT" size="md">
          <form onSubmit={handleCreateAnnouncement} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div>
              <label className="form-label">عنوان الرسالة *</label>
              <input
                type="text"
                className="form-input"
                placeholder="مثال: تحديث هام على النظام أو صيانة مجدولة..."
                value={annForm.title}
                onChange={(e) => setAnnForm((p) => ({ ...p, title: e.target.value }))}
                required
              />
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <div>
                <label className="form-label">الأهمية</label>
                <select className="form-input" value={annForm.priority} onChange={(e) => setAnnForm((p) => ({ ...p, priority: e.target.value }))}>
                  <option value="info">معلومة / إرشاد</option>
                  <option value="warning">تنبيه هام</option>
                  <option value="urgent">تنبيه عاجل</option>
                </select>
              </div>
              <div>
                <label className="form-label">الجهة المستهدفة</label>
                <select className="form-input" value={annForm.target_scope} onChange={(e) => setAnnForm((p) => ({ ...p, target_scope: e.target.value }))}>
                  <option value="all">جميع الفروع + المدير العام</option>
                  <option value="branches">جميع الفروع فقط</option>
                  <option value="branch">فرع محدد</option>
                  <option value="admin">المدير العام فقط</option>
                </select>
              </div>
            </div>

            {annForm.target_scope === 'branch' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div>
                  <label className="form-label">اختر الفرع المستهدف *</label>
                  <select className="form-input" value={annForm.target_branch_id} onChange={(e) => setAnnForm((p) => ({ ...p, target_branch_id: e.target.value }))} required>
                    <option value="">-- اختر الفرع --</option>
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>{b.name}</option>
                    ))}
                  </select>
                </div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 13.5, fontWeight: 600 }}>
                  <input
                    type="checkbox"
                    checked={annForm.include_admin}
                    onChange={(e) => setAnnForm((p) => ({ ...p, include_admin: e.target.checked }))}
                  />
                  إظهار هذه الرسالة للمدير العام أيضاً
                </label>
              </div>
            )}

            <div>
              <label className="form-label">نص الرسالة *</label>
              <textarea
                className="form-input"
                rows={4}
                placeholder="اكتب محتوى الرسالة التي ستظهر للمستخدم عند فتح الحساب..."
                value={annForm.message}
                onChange={(e) => setAnnForm((p) => ({ ...p, message: e.target.value }))}
                required
              />
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 6 }}>
              <button type="button" className="btn btn-outline" onClick={() => setIsAnnModalOpen(false)}>إلغاء</button>
              <button type="submit" className="btn btn-primary" disabled={savingAnn}>
                <Send size={15} /> {savingAnn ? 'جاري الإرسال...' : 'إرسال الرسالة'}
              </button>
            </div>
          </form>
        </Modal>
      </div>
    );
  }

  return (
    <div className="page-container" style={{ direction: 'rtl' }}>
      <div className="page-header" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 18 }}>
        <div>
          <h1 className="page-title" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <LifeBuoy size={26} color="var(--primary)" />
            لوحة تحكم فريق الدعم الفني (IT Tickets)
          </h1>
          <p className="page-subtitle">استقبال شكاوى وأعطال الفروع والمدير العام، معاينة الصور المرفقة، الرد المباشر، وتحديث حالة التذاكر</p>
        </div>
        <button type="button" className="btn btn-outline btn-sm" onClick={loadTickets}>
          <RefreshCw size={15} /> تحديث القائمة
        </button>
      </div>

      {/* KPIs */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(165px, 1fr))', gap: 12, marginBottom: 18 }}>
        <div className="card" style={{ padding: 14, border: '1px solid #BFDBFE', background: '#EFF6FF' }}>
          <div style={{ fontSize: 12, color: '#1D4ED8', fontWeight: 600 }}>مفتوحة جديدة</div>
          <div style={{ fontSize: 22, fontWeight: 800, color: '#1D4ED8', marginTop: 4 }}>{counts.open || 0}</div>
        </div>
        <div className="card" style={{ padding: 14, border: '1px solid #FDE68A', background: '#FFFBEB' }}>
          <div style={{ fontSize: 12, color: '#B45309', fontWeight: 600 }}>جاري العمل عليها</div>
          <div style={{ fontSize: 22, fontWeight: 800, color: '#B45309', marginTop: 4 }}>{counts.in_progress || 0}</div>
        </div>
        <div className="card" style={{ padding: 14, border: '1px solid #FECACA', background: '#FEF2F2' }}>
          <div style={{ fontSize: 12, color: '#B91C1C', fontWeight: 600, display: 'flex', alignItems: 'center', gap: 4 }}>
            <ShieldAlert size={14} /> عاجلة نشطة
          </div>
          <div style={{ fontSize: 22, fontWeight: 800, color: '#B91C1C', marginTop: 4 }}>{counts.urgent_active || 0}</div>
        </div>
        <div className="card" style={{ padding: 14, border: '1px solid #BBF7D0', background: '#F0FDF4' }}>
          <div style={{ fontSize: 12, color: '#15803D', fontWeight: 600 }}>تم الحل</div>
          <div style={{ fontSize: 22, fontWeight: 800, color: '#15803D', marginTop: 4 }}>{counts.resolved || 0}</div>
        </div>
        <div className="card" style={{ padding: 14 }}>
          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>مغلقة / الإجمالي</div>
          <div style={{ fontSize: 22, fontWeight: 800, marginTop: 4 }}>{counts.closed || 0} / {counts.total || 0}</div>
        </div>
      </div>

      {/* Tickets Table */}
      <div className="datatable-card">
        <div className="datatable-header">
          <div className="datatable-header-top">
            <h3 className="card-title">جميع تذاكر النظام ({tickets.length})</h3>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <div style={{ position: 'relative' }}>
                <Search size={15} style={{ position: 'absolute', right: 10, top: 10, color: '#94A3B8' }} />
                <input
                  type="text"
                  className="form-input"
                  style={{ paddingRight: 32, minWidth: 200 }}
                  placeholder="بحث رقم / عنوان / فرع..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
              <select className="form-input" style={{ width: 'auto' }} value={branchFilter} onChange={(e) => setBranchFilter(e.target.value)}>
                <option value="all">كل الفروع والجهات</option>
                <option value="admin">الإدارة العامة (المدير العام)</option>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
              <select className="form-input" style={{ width: 'auto' }} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                <option value="all">كل الحالات</option>
                <option value="open">مفتوحة</option>
                <option value="in_progress">جاري العمل</option>
                <option value="resolved">تم الحل</option>
                <option value="closed">مغلقة</option>
              </select>
              <select className="form-input" style={{ width: 'auto' }} value={priorityFilter} onChange={(e) => setPriorityFilter(e.target.value)}>
                <option value="all">كل الأولويات</option>
                <option value="urgent">عاجلة</option>
                <option value="high">عالية</option>
                <option value="medium">متوسطة</option>
                <option value="low">منخفضة</option>
              </select>
            </div>
          </div>
        </div>

        {loading ? (
          <div style={{ padding: 36, textAlign: 'center', color: 'var(--text-muted)' }}>جاري التحميل...</div>
        ) : tickets.length === 0 ? (
          <div style={{ padding: 36, textAlign: 'center', color: 'var(--text-muted)' }}>لا توجد تذاكر مطابقة للبحث.</div>
        ) : (
          <div className="datatable-wrapper">
            <table className="datatable">
              <thead>
                <tr>
                  <th>رقم التذكرة</th>
                  <th>الفرع / الجهة</th>
                  <th>المرسل</th>
                  <th>العنوان</th>
                  <th>التصنيف</th>
                  <th>الأولوية</th>
                  <th>المرفق</th>
                  <th>الحالة</th>
                  <th>الردود</th>
                  <th>آخر تحديث</th>
                  <th style={{ textAlign: 'center' }}>إجراء</th>
                </tr>
              </thead>
              <tbody>
                {tickets.map((t) => {
                  const st = STATUS_META[t.status] || STATUS_META.open;
                  const pr = PRIORITY_META[t.priority] || PRIORITY_META.medium;
                  return (
                    <tr key={t.id}>
                      <td style={{ fontWeight: 700, color: 'var(--primary)' }}>{t.ticket_number}</td>
                      <td>
                        <span style={{ background: '#F1F5F9', padding: '3px 10px', borderRadius: 12, fontSize: 12, fontWeight: 700 }}>
                          {t.branch_name}
                        </span>
                      </td>
                      <td>{t.sender_name}</td>
                      <td style={{ fontWeight: 700, maxWidth: 240, overflow: 'hidden', textOverflow: 'ellipsis' }}>{t.title}</td>
                      <td>{CATEGORY_LABELS[t.category] || t.category}</td>
                      <td>
                        <span style={{ background: pr.bg, color: pr.color, padding: '3px 10px', borderRadius: 20, fontSize: 12, fontWeight: 700 }}>
                          {pr.label}
                        </span>
                      </td>
                      <td>
                        {t.has_screenshot ? (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: '#0284C7', fontSize: 12, fontWeight: 700 }}>
                            <ImageIcon size={14} /> صورة
                          </span>
                        ) : '-'}
                      </td>
                      <td>
                        <span style={{ background: st.bg, color: st.color, padding: '3px 10px', borderRadius: 20, fontSize: 12, fontWeight: 700 }}>
                          {st.label}
                        </span>
                      </td>
                      <td style={{ fontWeight: 700 }}>{t.replies_count || 0}</td>
                      <td>{fmtDateTime(t.updated_at)}</td>
                      <td style={{ textAlign: 'center' }}>
                        <button type="button" className="btn btn-primary btn-sm" onClick={() => openTicketModal(t.id)}>
                          <Eye size={14} /> فتح والرد
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <div className="datatable-footer">إجمالي التذاكر: {tickets.length}</div>
      </div>

      {/* Ticket Detail & IT Controls Modal */}
      <Modal
        isOpen={Boolean(activeTicketData)}
        onClose={() => { setActiveTicketData(null); setReplyMsg(''); setReplyScreenshot(''); }}
        title={activeTicketData?.ticket?.ticket_number ? `معالجة التذكرة ${activeTicketData.ticket.ticket_number}` : 'تفاصيل التذكرة'}
        size="lg"
      >
        {loadingDetails || !activeTicketData?.ticket?.title ? (
          <div style={{ padding: 30, textAlign: 'center', color: 'var(--text-muted)' }}>جاري تحميل التفاصيل...</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: 12, padding: 14 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10, alignItems: 'center', marginBottom: 8 }}>
                <div>
                  <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800 }}>{activeTicketData.ticket.title}</h3>
                  <div style={{ fontSize: 12, color: '#64748B', marginTop: 4 }}>
                    الجهة: <strong>{activeTicketData.ticket.branch_name}</strong> ({activeTicketData.ticket.sender_name}) |
                    التصنيف: {CATEGORY_LABELS[activeTicketData.ticket.category] || activeTicketData.ticket.category}
                    {activeTicketData.ticket.module_name ? ` | القسم: ${activeTicketData.ticket.module_name}` : ''}
                  </div>
                </div>

                {/* IT-ONLY Status Switcher */}
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <label style={{ fontSize: 12, fontWeight: 700 }}>تغيير الحالة:</label>
                  <select
                    className="form-input"
                    style={{ width: 'auto', fontWeight: 700 }}
                    disabled={updatingStatus}
                    value={activeTicketData.ticket.status}
                    onChange={(e) => handleStatusChange(activeTicketData.ticket.id, e.target.value)}
                  >
                    <option value="open">مفتوحة</option>
                    <option value="in_progress">جاري العمل</option>
                    <option value="resolved">تم الحل</option>
                    <option value="closed">مغلقة</option>
                  </select>
                </div>
              </div>

              <p style={{ margin: '8px 0 0', whiteSpace: 'pre-wrap', lineHeight: 1.75 }}>{activeTicketData.ticket.description}</p>

              {activeTicketData.ticket.screenshot_data && (
                <div style={{ marginTop: 12 }}>
                  <div style={{ fontSize: 12, fontWeight: 700, color: '#0284C7', marginBottom: 4 }}>الصورة المرفقة من الفرع (اضغط للتكبير):</div>
                  <img
                    src={activeTicketData.ticket.screenshot_data}
                    alt="screenshot"
                    onClick={() => setZoomImage(activeTicketData.ticket.screenshot_data)}
                    style={{ maxWidth: '100%', maxHeight: 260, borderRadius: 8, border: '1px solid #CBD5E1', cursor: 'zoom-in' }}
                  />
                </div>
              )}
            </div>

            {/* Conversation */}
            <div style={{ maxHeight: 280, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 10, padding: 4 }}>
              {(activeTicketData.replies || []).length === 0 ? (
                <div style={{ textAlign: 'center', color: 'var(--text-muted)', padding: 14, fontSize: 13 }}>
                  لا توجد ردود حتى الآن — اكتب ردك للفرع بالأسفل.
                </div>
              ) : (
                activeTicketData.replies.map((r) => {
                  const isIT = r.sender_role === 'it_support';
                  return (
                    <div
                      key={r.id}
                      style={{
                        padding: '10px 14px',
                        borderRadius: 12,
                        background: isIT ? '#EFF6FF' : '#F8FAFC',
                        border: `1px solid ${isIT ? '#BFDBFE' : '#E2E8F0'}`,
                        alignSelf: isIT ? 'flex-end' : 'flex-start',
                        width: '92%',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 4 }}>
                        <span style={{ fontWeight: 800, color: isIT ? '#1D4ED8' : '#0F172A' }}>
                          {isIT ? '🛠️ فريق الدعم الفني (IT)' : `${r.sender_branch} — ${r.sender_name}`}
                        </span>
                        <span style={{ color: '#64748B' }}>{fmtDateTime(r.created_at)}</span>
                      </div>
                      <div style={{ whiteSpace: 'pre-wrap', lineHeight: 1.65 }}>{r.message}</div>
                      {r.screenshot_data && (
                        <img
                          src={r.screenshot_data}
                          alt="reply attachment"
                          onClick={() => setZoomImage(r.screenshot_data)}
                          style={{ marginTop: 8, maxWidth: '100%', maxHeight: 180, borderRadius: 8, cursor: 'zoom-in', border: '1px solid #CBD5E1' }}
                        />
                      )}
                    </div>
                  );
                })
              )}
            </div>

            {/* IT Reply Box */}
            <form onSubmit={handleSendReply} style={{ display: 'flex', flexDirection: 'column', gap: 8, borderTop: '1px solid #E2E8F0', paddingTop: 12 }}>
              <textarea
                className="form-input"
                rows={2}
                placeholder="اكتب رد فريق الـ IT على الفرع..."
                value={replyMsg}
                onChange={(e) => setReplyMsg(e.target.value)}
              />
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <label className="btn btn-outline btn-sm" style={{ cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <Paperclip size={14} /> إرفاق صورة توضيحية
                    <input type="file" accept="image/*" style={{ display: 'none' }} onChange={handleReplyFile} />
                  </label>
                  {replyScreenshot && (
                    <button type="button" className="btn btn-sm" style={{ background: '#FEE2E2', color: '#B91C1C' }} onClick={() => setReplyScreenshot('')}>
                      <X size={13} /> إزالة الصورة
                    </button>
                  )}
                </div>
                <button type="submit" className="btn btn-primary btn-sm" disabled={sendingReply}>
                  <Send size={14} /> {sendingReply ? 'جاري الإرسال...' : 'إرسال الرد'}
                </button>
              </div>
            </form>
          </div>
        )}
      </Modal>

      {zoomImage && (
        <div
          onClick={() => setZoomImage('')}
          style={{
            position: 'fixed', inset: 0, zIndex: 10000, background: 'rgba(0,0,0,0.85)',
            display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20, cursor: 'zoom-out'
          }}
        >
          <img src={zoomImage} alt="full" style={{ maxWidth: '95vw', maxHeight: '92vh', borderRadius: 10 }} />
        </div>
      )}
    </div>
  );
};

export default ITDashboardPage;
