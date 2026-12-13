import { useState, useEffect, useCallback } from 'react';
import {
  LifeBuoy, Plus, Search, MessageSquare, Image as ImageIcon, Send,
  CheckCircle2, Clock, AlertCircle, X, BellRing, Paperclip, Eye, Lock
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

// Compress image client-side to keep payload snappy while sharp
const compressImageFile = (file) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('فشل قراءة الصورة'));
    reader.onload = (ev) => {
      const img = new Image();
      img.onerror = () => reject(new Error('ملف صورة غير صالح'));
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

const SupportPage = () => {
  const [activeTab, setActiveTab] = useState('tickets'); // 'tickets' | 'announcements'
  const [tickets, setTickets] = useState([]);
  const [counts, setCounts] = useState({});
  const [announcements, setAnnouncements] = useState([]);
  const [loading, setLoading] = useState(true);
  const [accessStatus, setAccessStatus] = useState({ checked: false, mode: 'active', disabled_message: '' });

  const [statusFilter, setStatusFilter] = useState('all');
  const [search, setSearch] = useState('');

  // New Ticket Modal
  const [isNewOpen, setIsNewOpen] = useState(false);
  const [savingTicket, setSavingTicket] = useState(false);
  const [form, setForm] = useState({
    title: '',
    category: 'technical',
    module_name: '',
    priority: 'medium',
    description: '',
    screenshot_data: '',
  });

  // Ticket Thread Modal
  const [activeTicketData, setActiveTicketData] = useState(null);
  const [loadingDetails, setLoadingDetails] = useState(false);
  const [replyMsg, setReplyMsg] = useState('');
  const [replyScreenshot, setReplyScreenshot] = useState('');
  const [sendingReply, setSendingReply] = useState(false);
  const [zoomImage, setZoomImage] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const accRes = await supportService.getAccessStatus();
      const acc = accRes?.data || { mode: 'active', disabled_message: '' };
      setAccessStatus({ checked: true, mode: acc.mode || 'active', disabled_message: acc.disabled_message || '' });

      if (acc.mode && acc.mode !== 'active') {
        setLoading(false);
        return;
      }

      const [tRes, aRes] = await Promise.all([
        supportService.getTickets({
          status: statusFilter !== 'all' ? statusFilter : undefined,
          search: search.trim() || undefined,
        }),
        supportService.getAnnouncementsHistory(),
      ]);
      if (tRes.success) {
        setTickets(tRes.data.tickets || []);
        setCounts(tRes.data.counts || {});
      }
      if (aRes.success) {
        setAnnouncements(aRes.data || []);
      }
    } catch {
      toast.error('تعذر تحميل بيانات الدعم الفني');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, search]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleFilePick = async (e, target = 'ticket') => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      toast.error('يرجى اختيار ملف صورة فقط (PNG / JPG)');
      return;
    }
    try {
      const dataUrl = await compressImageFile(file);
      if (target === 'ticket') setForm((p) => ({ ...p, screenshot_data: dataUrl }));
      else setReplyScreenshot(dataUrl);
    } catch {
      toast.error('تعذر معالجة الصورة المختارة');
    }
  };

  const handleCreateTicket = async (e) => {
    e.preventDefault();
    if (!form.title.trim() || !form.description.trim()) {
      toast.error('يرجى إدخال عنوان الشكوى وتفاصيل المشكلة');
      return;
    }
    setSavingTicket(true);
    try {
      const res = await supportService.createTicket(form);
      if (res.success) {
        toast.success(res.message || 'تم إرسال الشكوى لفريق الدعم الفني');
        setIsNewOpen(false);
        setForm({ title: '', category: 'technical', module_name: '', priority: 'medium', description: '', screenshot_data: '' });
        loadData();
      }
    } catch (err) {
      toast.error(err?.response?.data?.message || 'تعذر إرسال التذكرة');
    } finally {
      setSavingTicket(false);
    }
  };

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

  const handleSendReply = async (e) => {
    e.preventDefault();
    if (!activeTicketData?.ticket?.id) return;
    if (!replyMsg.trim() && !replyScreenshot) {
      toast.error('يرجى كتابة رد أو إرفاق صورة');
      return;
    }
    setSendingReply(true);
    try {
      const res = await supportService.addReply(activeTicketData.ticket.id, {
        message: replyMsg.trim(),
        screenshot_data: replyScreenshot || null,
      });
      if (res.success) {
        toast.success('تم إرسال الرد');
        setReplyMsg('');
        setReplyScreenshot('');
        openTicketModal(activeTicketData.ticket.id);
        loadData();
      }
    } catch {
      toast.error('تعذر إرسال الرد');
    } finally {
      setSendingReply(false);
    }
  };

  const handleAckAnnouncement = async (id) => {
    try {
      const res = await supportService.acknowledgeAnnouncement(id);
      if (res.success) {
        toast.success('تم تأكيد استلام الرسالة');
        loadData();
      }
    } catch {
      toast.error('تعذر تأكيد الاستلام');
    }
  };

  const unreadAnnCount = announcements.filter((a) => !a.acknowledged_at).length;

  if (accessStatus.checked && accessStatus.mode !== 'active') {
    return (
      <div className="page-container" style={{ direction: 'rtl', display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '65vh' }}>
        <div className="card" style={{
          maxWidth: 560,
          width: '100%',
          padding: '34px 28px',
          textAlign: 'center',
          border: '2px solid #FDE68A',
          background: '#FFFBEB',
          borderRadius: 18,
        }}>
          <div style={{
            width: 68, height: 68, borderRadius: '50%', margin: '0 auto 16px',
            background: '#FEF3C7', color: '#B45309',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}>
            <Lock size={34} />
          </div>
          <h2 style={{ margin: '0 0 10px', fontSize: 21, fontWeight: 800, color: '#0F172A' }}>
            خدمة الدعم الفني غير متاحة حالياً
          </h2>
          <div style={{
            background: '#FFFFFF',
            border: '1px solid #FDE68A',
            borderRadius: 12,
            padding: '16px 18px',
            fontSize: 15,
            lineHeight: 1.85,
            color: '#334155',
            whiteSpace: 'pre-wrap',
            marginTop: 12,
          }}>
            {accessStatus.disabled_message || 'هذه الخدمة مدفوعة وموقوفة حالياً لهذا الحساب. يرجى التواصل مع فريق الدعم الفني (IT) لإعادة التفعيل.'}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="page-container" style={{ direction: 'rtl' }}>
      {/* Header */}
      <div className="page-header" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 18 }}>
        <div>
          <h1 className="page-title" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <LifeBuoy size={26} color="var(--primary)" />
            مركز الدعم الفني (IT Support)
          </h1>
          <p className="page-subtitle">إرسال الشكاوى والأعطال لفريق الـ IT، متابعة الردود، والاطلاع على تنبيهات الدعم الفني</p>
        </div>
        <button className="btn btn-primary" onClick={() => setIsNewOpen(true)}>
          <Plus size={18} /> إرسال شكوى / تذكرة جديدة
        </button>
      </div>

      {/* KPIs */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: 12, marginBottom: 18 }}>
        <div className="card" style={{ padding: 14 }}>
          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>إجمالي التذاكر</div>
          <div style={{ fontSize: 22, fontWeight: 800, marginTop: 4 }}>{counts.total || 0}</div>
        </div>
        <div className="card" style={{ padding: 14, border: '1px solid #BFDBFE', background: '#EFF6FF' }}>
          <div style={{ fontSize: 12, color: '#1D4ED8', fontWeight: 600 }}>مفتوحة (بانتظار الرد)</div>
          <div style={{ fontSize: 22, fontWeight: 800, color: '#1D4ED8', marginTop: 4 }}>{counts.open || 0}</div>
        </div>
        <div className="card" style={{ padding: 14, border: '1px solid #FDE68A', background: '#FFFBEB' }}>
          <div style={{ fontSize: 12, color: '#B45309', fontWeight: 600 }}>جاري العمل عليها</div>
          <div style={{ fontSize: 22, fontWeight: 800, color: '#B45309', marginTop: 4 }}>{counts.in_progress || 0}</div>
        </div>
        <div className="card" style={{ padding: 14, border: '1px solid #BBF7D0', background: '#F0FDF4' }}>
          <div style={{ fontSize: 12, color: '#15803D', fontWeight: 600 }}>تم الحل / مغلقة</div>
          <div style={{ fontSize: 22, fontWeight: 800, color: '#15803D', marginTop: 4 }}>{(counts.resolved || 0) + (counts.closed || 0)}</div>
        </div>
      </div>

      {/* Tabs */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 16, flexWrap: 'wrap' }}>
        <button
          type="button"
          className={`btn btn-sm ${activeTab === 'tickets' ? 'btn-primary' : 'btn-outline'}`}
          onClick={() => setActiveTab('tickets')}
        >
          <MessageSquare size={15} /> الشكاوى والتذاكر ({tickets.length})
        </button>
        <button
          type="button"
          className={`btn btn-sm ${activeTab === 'announcements' ? 'btn-primary' : 'btn-outline'}`}
          onClick={() => setActiveTab('announcements')}
        >
          <BellRing size={15} /> رسائل وتنبيهات الـ IT ({announcements.length})
          {unreadAnnCount > 0 && (
            <span style={{ background: '#EF4444', color: '#fff', borderRadius: 12, padding: '1px 7px', fontSize: 11, marginRight: 6 }}>
              {unreadAnnCount}
            </span>
          )}
        </button>
      </div>

      {activeTab === 'tickets' ? (
        <div className="datatable-card">
          <div className="datatable-header">
            <div className="datatable-header-top">
              <h3 className="card-title">سجل التذاكر والشكاوى</h3>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                <div style={{ position: 'relative' }}>
                  <Search size={15} style={{ position: 'absolute', right: 10, top: 10, color: '#94A3B8' }} />
                  <input
                    type="text"
                    className="form-input"
                    style={{ paddingRight: 32, minWidth: 220 }}
                    placeholder="بحث برقم التذكرة أو العنوان..."
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </div>
                <select className="form-input" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} style={{ width: 'auto' }}>
                  <option value="all">كل الحالات</option>
                  <option value="open">مفتوحة</option>
                  <option value="in_progress">جاري العمل</option>
                  <option value="resolved">تم الحل</option>
                  <option value="closed">مغلقة</option>
                </select>
              </div>
            </div>
          </div>

          {loading ? (
            <div style={{ padding: 36, textAlign: 'center', color: 'var(--text-muted)' }}>جاري التحميل...</div>
          ) : tickets.length === 0 ? (
            <div style={{ padding: 36, textAlign: 'center', color: 'var(--text-muted)' }}>
              لا توجد شكاوى أو تذاكر مسجلة حتى الآن.
            </div>
          ) : (
            <div className="datatable-wrapper">
              <table className="datatable">
                <thead>
                  <tr>
                    <th>رقم التذكرة</th>
                    <th>العنوان</th>
                    <th>التصنيف</th>
                    <th>الأولوية</th>
                    <th>المرفق</th>
                    <th>الحالة</th>
                    <th>الردود</th>
                    <th>تاريخ الإنشاء</th>
                    <th style={{ textAlign: 'center' }}>متابعة</th>
                  </tr>
                </thead>
                <tbody>
                  {tickets.map((t) => {
                    const st = STATUS_META[t.status] || STATUS_META.open;
                    const pr = PRIORITY_META[t.priority] || PRIORITY_META.medium;
                    return (
                      <tr key={t.id}>
                        <td style={{ fontWeight: 700, color: 'var(--primary)' }}>{t.ticket_number}</td>
                        <td style={{ fontWeight: 700, maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis' }}>{t.title}</td>
                        <td>{CATEGORY_LABELS[t.category] || t.category}</td>
                        <td>
                          <span style={{ background: pr.bg, color: pr.color, padding: '3px 10px', borderRadius: 20, fontSize: 12, fontWeight: 700 }}>
                            {pr.label}
                          </span>
                        </td>
                        <td>
                          {t.has_screenshot ? (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: '#0284C7', fontSize: 12, fontWeight: 600 }}>
                              <ImageIcon size={14} /> صورة
                            </span>
                          ) : '-'}
                        </td>
                        <td>
                          <span style={{ background: st.bg, color: st.color, padding: '3px 10px', borderRadius: 20, fontSize: 12, fontWeight: 700 }}>
                            {st.label}
                          </span>
                        </td>
                        <td>
                          <span style={{ fontWeight: 700 }}>{t.replies_count || 0}</span>
                          {t.last_reply_role === 'it_support' && (
                            <span style={{ marginRight: 6, fontSize: 11, background: '#DCFCE7', color: '#15803D', padding: '1px 6px', borderRadius: 8 }}>
                              رد جديد من IT
                            </span>
                          )}
                        </td>
                        <td>{fmtDateTime(t.created_at)}</td>
                        <td style={{ textAlign: 'center' }}>
                          <button type="button" className="btn btn-outline btn-sm" onClick={() => openTicketModal(t.id)}>
                            <Eye size={14} /> عرض ورد
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <div className="datatable-footer">إجمالي التذاكر المعروضة: {tickets.length}</div>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {announcements.length === 0 ? (
            <div className="card" style={{ padding: 36, textAlign: 'center', color: 'var(--text-muted)' }}>
              لا توجد رسائل أو تنبيهات من فريق الـ IT حتى الآن.
            </div>
          ) : (
            announcements.map((a) => (
              <div
                key={a.id}
                className="card"
                style={{
                  padding: 18,
                  borderRight: `4px solid ${a.priority === 'urgent' ? '#DC2626' : a.priority === 'warning' ? '#D97706' : '#2563EB'}`,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
                  <div>
                    <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800 }}>{a.title}</h3>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
                      من: {a.sender_name || 'فريق الدعم الفني'} | {fmtDateTime(a.created_at)}
                    </div>
                  </div>
                  {a.acknowledged_at ? (
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: '#DCFCE7', color: '#15803D', padding: '5px 12px', borderRadius: 20, fontSize: 12.5, fontWeight: 700 }}>
                      <CheckCircle2 size={15} /> تم الاستلام: {fmtDateTime(a.acknowledged_at)}
                    </span>
                  ) : (
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => handleAckAnnouncement(a.id)}>
                      <CheckCircle2 size={15} /> موافق — تم الاستلام
                    </button>
                  )}
                </div>
                <p style={{ margin: '12px 0 0', lineHeight: 1.8, whiteSpace: 'pre-wrap', color: 'var(--text-primary)' }}>
                  {a.message}
                </p>
              </div>
            ))
          )}
        </div>
      )}

      {/* New Ticket Modal */}
      <Modal isOpen={isNewOpen} onClose={() => setIsNewOpen(false)} title="إرسال شكوى / بلاغ لفريق الدعم الفني (IT)" size="md">
        <form onSubmit={handleCreateTicket} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div>
            <label className="form-label">عنوان المشكلة / الشكوى *</label>
            <input
              type="text"
              className="form-input"
              placeholder="مثال: خطأ عند حفظ فاتورة أو طباعة التقرير..."
              value={form.title}
              onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))}
              required
            />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div>
              <label className="form-label">التصنيف</label>
              <select className="form-input" value={form.category} onChange={(e) => setForm((p) => ({ ...p, category: e.target.value }))}>
                {Object.entries(CATEGORY_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="form-label">درجة الأولوية</label>
              <select className="form-input" value={form.priority} onChange={(e) => setForm((p) => ({ ...p, priority: e.target.value }))}>
                <option value="low">منخفضة</option>
                <option value="medium">متوسطة</option>
                <option value="high">عالية</option>
                <option value="urgent">عاجلة (توقف عمل)</option>
              </select>
            </div>
          </div>

          <div>
            <label className="form-label">القسم / الصفحة المتأثرة (اختياري)</label>
            <input
              type="text"
              className="form-input"
              placeholder="مثال: المبيعات، المخزن، الجرد، التقارير..."
              value={form.module_name}
              onChange={(e) => setForm((p) => ({ ...p, module_name: e.target.value }))}
            />
          </div>

          <div>
            <label className="form-label">شرح المشكلة بالتفصيل *</label>
            <textarea
              className="form-input"
              rows={4}
              placeholder="اكتب الخطوات التي أدت للمشكلة أو ما يظهر أمامك..."
              value={form.description}
              onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))}
              required
            />
          </div>

          <div>
            <label className="form-label">إرفاق صورة شاشة (سكرين شوت - اختياري)</label>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <label className="btn btn-outline btn-sm" style={{ cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Paperclip size={15} /> اختيار صورة من الجهاز
                <input type="file" accept="image/*" style={{ display: 'none' }} onChange={(e) => handleFilePick(e, 'ticket')} />
              </label>
              {form.screenshot_data && (
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{ background: '#FEE2E2', color: '#B91C1C' }}
                  onClick={() => setForm((p) => ({ ...p, screenshot_data: '' }))}
                >
                  <X size={14} /> إزالة الصورة
                </button>
              )}
            </div>
            {form.screenshot_data && (
              <div style={{ marginTop: 10, border: '1px solid #E2E8F0', borderRadius: 10, padding: 6, background: '#F8FAFC' }}>
                <img src={form.screenshot_data} alt="preview" style={{ maxWidth: '100%', maxHeight: 200, borderRadius: 8, display: 'block' }} />
              </div>
            )}
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 6 }}>
            <button type="button" className="btn btn-outline" onClick={() => setIsNewOpen(false)}>إلغاء</button>
            <button type="submit" className="btn btn-primary" disabled={savingTicket}>
              {savingTicket ? 'جاري الإرسال...' : 'إرسال التذكرة'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Ticket Conversation Modal */}
      <Modal
        isOpen={Boolean(activeTicketData)}
        onClose={() => { setActiveTicketData(null); setReplyMsg(''); setReplyScreenshot(''); }}
        title={activeTicketData?.ticket?.ticket_number ? `تفاصيل التذكرة ${activeTicketData.ticket.ticket_number}` : 'تفاصيل التذكرة'}
        size="lg"
      >
        {loadingDetails || !activeTicketData?.ticket?.title ? (
          <div style={{ padding: 30, textAlign: 'center', color: 'var(--text-muted)' }}>جاري تحميل التفاصيل...</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {/* Ticket Summary */}
            <div style={{ background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: 12, padding: 14 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
                <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800 }}>{activeTicketData.ticket.title}</h3>
                <div style={{ display: 'flex', gap: 6 }}>
                  <span style={{
                    background: (PRIORITY_META[activeTicketData.ticket.priority] || PRIORITY_META.medium).bg,
                    color: (PRIORITY_META[activeTicketData.ticket.priority] || PRIORITY_META.medium).color,
                    padding: '3px 10px', borderRadius: 20, fontSize: 12, fontWeight: 700,
                  }}>
                    {(PRIORITY_META[activeTicketData.ticket.priority] || PRIORITY_META.medium).label}
                  </span>
                  <span style={{
                    background: (STATUS_META[activeTicketData.ticket.status] || STATUS_META.open).bg,
                    color: (STATUS_META[activeTicketData.ticket.status] || STATUS_META.open).color,
                    padding: '3px 10px', borderRadius: 20, fontSize: 12, fontWeight: 700,
                  }}>
                    {(STATUS_META[activeTicketData.ticket.status] || STATUS_META.open).label}
                  </span>
                </div>
              </div>
              <div style={{ fontSize: 12, color: '#64748B', marginBottom: 8 }}>
                التصنيف: {CATEGORY_LABELS[activeTicketData.ticket.category] || activeTicketData.ticket.category}
                {activeTicketData.ticket.module_name ? ` | القسم: ${activeTicketData.ticket.module_name}` : ''}
                {` | بتاريخ: ${fmtDateTime(activeTicketData.ticket.created_at)}`}
              </div>
              <p style={{ margin: 0, whiteSpace: 'pre-wrap', lineHeight: 1.75 }}>{activeTicketData.ticket.description}</p>

              {activeTicketData.ticket.screenshot_data && (
                <div style={{ marginTop: 12 }}>
                  <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 4, color: '#0284C7' }}>السكرين شوت المرفق (اضغط للتكبير):</div>
                  <img
                    src={activeTicketData.ticket.screenshot_data}
                    alt="ticket screenshot"
                    onClick={() => setZoomImage(activeTicketData.ticket.screenshot_data)}
                    style={{ maxWidth: '100%', maxHeight: 240, borderRadius: 8, border: '1px solid #CBD5E1', cursor: 'zoom-in' }}
                  />
                </div>
              )}

              <div style={{ marginTop: 10, fontSize: 11.5, color: '#64748B', display: 'flex', alignItems: 'center', gap: 5 }}>
                <AlertCircle size={13} /> تغيير حالة التذكرة يقتصر على فريق الدعم الفني (IT).
              </div>
            </div>

            {/* Replies Thread */}
            <div style={{ maxHeight: 280, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 10, padding: 4 }}>
              {(activeTicketData.replies || []).length === 0 ? (
                <div style={{ textAlign: 'center', color: 'var(--text-muted)', padding: 14, fontSize: 13 }}>
                  لا توجد ردود حتى الآن — بانتظار استجابة فريق الـ IT.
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
                        alignSelf: isIT ? 'flex-start' : 'flex-end',
                        width: '92%',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 4 }}>
                        <span style={{ fontWeight: 800, color: isIT ? '#1D4ED8' : '#0F172A' }}>
                          {isIT ? '🛠️ فريق الدعم الفني (IT)' : r.sender_name}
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

            {/* Reply Form */}
            {activeTicketData.ticket.status !== 'closed' && (
              <form onSubmit={handleSendReply} style={{ display: 'flex', flexDirection: 'column', gap: 8, borderTop: '1px solid #E2E8F0', paddingTop: 12 }}>
                <textarea
                  className="form-input"
                  rows={2}
                  placeholder="أضف رداً أو توضيحاً إضافياً لفريق الـ IT..."
                  value={replyMsg}
                  onChange={(e) => setReplyMsg(e.target.value)}
                />
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <label className="btn btn-outline btn-sm" style={{ cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                      <Paperclip size={14} /> إرفاق صورة
                      <input type="file" accept="image/*" style={{ display: 'none' }} onChange={(e) => handleFilePick(e, 'reply')} />
                    </label>
                    {replyScreenshot && (
                      <button type="button" className="btn btn-sm" style={{ background: '#FEE2E2', color: '#B91C1C' }} onClick={() => setReplyScreenshot('')}>
                        <X size={13} /> حذف الصورة
                      </button>
                    )}
                  </div>
                  <button type="submit" className="btn btn-primary btn-sm" disabled={sendingReply}>
                    <Send size={14} /> {sendingReply ? 'جاري الإرسال...' : 'إرسال الرد'}
                  </button>
                </div>
              </form>
            )}
          </div>
        )}
      </Modal>

      {/* Fullscreen Image Zoom */}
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

export default SupportPage;
