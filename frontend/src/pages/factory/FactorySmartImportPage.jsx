import { useState, useEffect, useCallback } from 'react';
import {
  UploadCloud, FileSpreadsheet, CheckCircle2, AlertTriangle, RotateCcw,
  Layers, Users, History, ShieldCheck, ChevronDown, ChevronUp, Play
} from 'lucide-react';
import toast from 'react-hot-toast';
import { format } from 'date-fns';
import { factoryPartiesService } from '../../services/factoryParties.service';
import {
  analyzeBulkExcelFiles,
  parseSheetByTarget,
  buildQuickConfirmationSummary,
  TARGET_MODULE_LABELS,
} from '../../utils/smartFactoryExcelEngine';
import '../../components/common/DataTable.css';

const fmtDateTime = (d) => {
  if (!d) return '-';
  try { return format(new Date(d), 'yyyy/MM/dd - hh:mm a'); } catch { return String(d).slice(0, 16); }
};

const FactorySmartImportPage = () => {
  const [activeTab, setActiveTab] = useState('upload'); // 'upload' | 'history'
  const [analyzing, setAnalyzing] = useState(false);
  const [analysis, setAnalysis] = useState(null); // { sheets, multiRoleParties, allPartiesCount, rowAlerts, skippedRows }
  const [syncMode, setSyncMode] = useState('smart_sync'); // 'smart_sync' | 'append' | 'replace_module'
  const [confirmedMultiRole, setConfirmedMultiRole] = useState(true);
  const [importing, setImporting] = useState(false);
  const [showSkipped, setShowSkipped] = useState(false);
  const [showAlerts, setShowAlerts] = useState(false);

  const [batches, setBatches] = useState([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [undoingId, setUndoingId] = useState(null);

  const loadHistory = useCallback(async () => {
    setLoadingHistory(true);
    try {
      const res = await factoryPartiesService.getImportBatches();
      if (res.success) setBatches(res.data.batches || []);
    } catch {
      toast.error('تعذر تحميل سجل دفعات الاستيراد');
    } finally {
      setLoadingHistory(false);
    }
  }, []);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  const handleFilesPicked = async (fileList) => {
    const files = Array.from(fileList || []).filter((f) => /\.(xlsx|xls)$/i.test(f.name));
    if (files.length === 0) {
      toast.error('يرجى اختيار ملفات إكسيل بصيغة .xlsx أو .xls');
      return;
    }
    setAnalyzing(true);
    try {
      const res = await analyzeBulkExcelFiles(files);
      setAnalysis(res);
      setConfirmedMultiRole(res.multiRoleParties.length === 0 ? true : false);
      toast.success(`تم تحليل ${files.length} ملف (${res.sheets.length} ورقة عمل) بنجاح`);
    } catch (err) {
      console.error(err);
      toast.error('حدث خطأ أثناء تحليل ملفات الإكسيل');
    } finally {
      setAnalyzing(false);
    }
  };

  const handleOverrideTarget = (sheetId, newTarget) => {
    if (!analysis) return;
    const updatedSheets = analysis.sheets.map((sh) => {
      if (sh.id !== sheetId) return sh;
      const { payload, audit } = parseSheetByTarget(newTarget, sh.sheetName, sh.rows, sh.fileName);
      const recordCount =
        payload.customers.length +
        payload.items.length +
        payload.customer_transactions.length +
        payload.weight_matches.length +
        payload.suppliers.length +
        payload.supplier_transactions.length +
        payload.pending_sorting.length +
        payload.freights.length +
        payload.scales.length +
        payload.mold_scales.length +
        payload.extrusion_suppliers.length +
        payload.extrusion_transactions.length +
        payload.materials.length +
        payload.batches.length +
        payload.floor_logs.length +
        payload.wages.length +
        payload.diesel.length;
      return { ...sh, selectedTarget: newTarget, payload, audit, recordCount };
    });
    const rebuilt = buildQuickConfirmationSummary(updatedSheets);
    setAnalysis(rebuilt);
    if (rebuilt.multiRoleParties.length === 0) setConfirmedMultiRole(true);
  };

  const handleCommitImport = async () => {
    if (!analysis) return;
    const activeSheets = analysis.sheets.filter((s) => s.selectedTarget !== 'ignore' && s.recordCount > 0);
    if (activeSheets.length === 0) {
      toast.error('لا توجد أوراق صالحة تحتوي على سجلات للاستيراد');
      return;
    }
    if (analysis.multiRoleParties.length > 0 && !confirmedMultiRole) {
      toast.error('يرجى تأكيد ربط الأشخاص متعددي الأدوار في صندوق التأكيد السريع أولاً');
      return;
    }

    setImporting(true);
    try {
      const datasets = activeSheets.map((s) => ({
        fileName: s.fileName,
        sheetName: s.sheetName,
        target: s.selectedTarget,
        sourceKey: s.payload.sourceKey,
        customers: s.payload.customers,
        items: s.payload.items,
        customer_transactions: s.payload.customer_transactions,
        weight_matches: s.payload.weight_matches,
        suppliers: s.payload.suppliers,
        supplier_transactions: s.payload.supplier_transactions,
        pending_sorting: s.payload.pending_sorting,
        freights: s.payload.freights,
        scales: s.payload.scales,
        mold_scales: s.payload.mold_scales,
        extrusion_suppliers: s.payload.extrusion_suppliers,
        extrusion_transactions: s.payload.extrusion_transactions,
        materials: s.payload.materials,
        batches: s.payload.batches,
        floor_logs: s.payload.floor_logs,
        wages: s.payload.wages,
        diesel: s.payload.diesel,
      }));

      const uniqueFiles = Array.from(new Set(activeSheets.map((s) => s.fileName)));
      const res = await factoryPartiesService.bulkImportWorkbooks({
        batch_label: `رفع مجمّع (${uniqueFiles.length} ملف / ${activeSheets.length} ورقة)`,
        sync_mode: syncMode,
        datasets,
      });

      if (res.success) {
        toast.success(res.message || 'تم تنفيذ الاستيراد المجمّع بنجاح');
        setAnalysis(null);
        setActiveTab('history');
        loadHistory();
      }
    } catch (err) {
      toast.error(err?.response?.data?.message || 'حدث خطأ أثناء اعتماد الاستيراد المجمّع');
    } finally {
      setImporting(false);
    }
  };

  const handleUndoBatch = async (batch) => {
    if (!window.confirm(`هل تريد التراجع عن "${batch.batch_label}" وحذف جميع السجلات التي استُوردت في هذه الدفعة؟ (لن تتأثر أي قيود أُدخلت يدوياً)`)) return;
    setUndoingId(batch.id);
    try {
      const res = await factoryPartiesService.undoImportBatch(batch.id);
      toast.success(res.message || 'تم التراجع عن الدفعة بنجاح');
      loadHistory();
    } catch (err) {
      toast.error(err?.response?.data?.message || 'تعذر التراجع عن الدفعة');
    } finally {
      setUndoingId(null);
    }
  };

  const totalParsedRecords = (analysis?.sheets || [])
    .filter((s) => s.selectedTarget !== 'ignore')
    .reduce((acc, s) => acc + s.recordCount, 0);

  return (
    <div className="page-container" style={{ direction: 'rtl' }}>
      <div className="page-header" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 18 }}>
        <div>
          <h1 className="page-title" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <UploadCloud size={26} color="var(--primary)" />
            مركز الاستيراد الذكي المجمّع (Bulk Excel Import)
          </h1>
          <p className="page-subtitle">
            ارفع جميع شيتات المصنع دفعة واحدة — يتعرف النظام تلقائياً على نوع كل ورقة، يربط الأشخاص متعددي الأدوار بعد التأكيد، ويحمي القيود اليدوية عند التعديل وإعادة الرفع
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button
            type="button"
            className={`btn btn-sm ${activeTab === 'upload' ? 'btn-primary' : 'btn-outline'}`}
            onClick={() => setActiveTab('upload')}
          >
            <UploadCloud size={15} /> رفع وتحليل الشيتات
          </button>
          <button
            type="button"
            className={`btn btn-sm ${activeTab === 'history' ? 'btn-primary' : 'btn-outline'}`}
            onClick={() => { setActiveTab('history'); loadHistory(); }}
          >
            <History size={15} /> سجل الدفعات والتراجع ({batches.length})
          </button>
        </div>
      </div>

      {activeTab === 'upload' ? (
        <div style={{ display: 'grid', gap: 16 }}>
          {/* Multi-file Drop Zone */}
          <div className="card" style={{ padding: 24, border: '2px dashed #93C5FD', background: '#F8FAFC', textAlign: 'center' }}>
            <UploadCloud size={42} color="#2563EB" style={{ margin: '0 auto 10px' }} />
            <h3 style={{ margin: '0 0 6px', fontSize: 17, fontWeight: 800 }}>اختر ملفات الإكسيل الخاصة بالمصنع (ملف واحد أو عدة ملفات معاً)</h3>
            <p style={{ margin: '0 0 14px', fontSize: 13, color: '#64748B' }}>
              يدعم: عملاء القطاعات، عملاء الإدارة، الموردين والنولون، الموازين، تشغيل القطاعات (أياً كان اسم المصنع/الورقة)، وحساب تشغيل القوالب والأفران
            </p>
            <label className="btn btn-primary" style={{ cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <FileSpreadsheet size={18} />
              {analyzing ? 'جاري تحليل الشيتات والأعمدة...' : 'تحديد ملفات الإكسيل (.xlsx / .xls)'}
              <input
                type="file"
                accept=".xlsx,.xls"
                multiple
                style={{ display: 'none' }}
                disabled={analyzing}
                onChange={(e) => handleFilesPicked(e.target.files)}
              />
            </label>
          </div>

          {analysis && (
            <>
              {/* Sync Strategy & Quick KPIs */}
              <div className="card" style={{ padding: 18 }}>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12, marginBottom: 16 }}>
                  <div style={{ background: '#EFF6FF', border: '1px solid #BFDBFE', borderRadius: 10, padding: 12 }}>
                    <div style={{ fontSize: 12, color: '#1D4ED8' }}>الأوراق المكتشفة</div>
                    <div style={{ fontSize: 21, fontWeight: 800, color: '#1D4ED8' }}>{analysis.sheets.length}</div>
                  </div>
                  <div style={{ background: '#F0FDF4', border: '1px solid #BBF7D0', borderRadius: 10, padding: 12 }}>
                    <div style={{ fontSize: 12, color: '#15803D' }}>إجمالي السجلات الجاهزة</div>
                    <div style={{ fontSize: 21, fontWeight: 800, color: '#15803D' }}>{totalParsedRecords}</div>
                  </div>
                  <div style={{ background: '#FAF5FF', border: '1px solid #DDD6FE', borderRadius: 10, padding: 12 }}>
                    <div style={{ fontSize: 12, color: '#6D28D9' }}>أشخاص متعددو الأدوار</div>
                    <div style={{ fontSize: 21, fontWeight: 800, color: '#6D28D9' }}>{analysis.multiRoleParties.length}</div>
                  </div>
                  <div style={{ background: analysis.skippedRows.length > 0 ? '#FFFBEB' : '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: 10, padding: 12 }}>
                    <div style={{ fontSize: 12, color: '#64748B' }}>تنبيهات / سطور متخطاة</div>
                    <div style={{ fontSize: 21, fontWeight: 800, color: analysis.skippedRows.length > 0 ? '#B45309' : '#0F172A' }}>
                      {analysis.rowAlerts.length + analysis.skippedRows.length}
                    </div>
                  </div>
                </div>

                {/* Sync Mode */}
                <div style={{ padding: 14, borderRadius: 10, background: '#F8FAFC', border: '1px solid #E2E8F0' }}>
                  <label className="form-label" style={{ fontWeight: 800, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <ShieldCheck size={16} color="#059669" /> أسلوب المزامنة عند رفع ملفات معدّلة:
                  </label>
                  <select className="form-input" value={syncMode} onChange={(e) => setSyncMode(e.target.value)}>
                    <option value="smart_sync">
                      🔄 مزامنة ذكية ببصمة الملف (موصى به) — يستبدل سطور نفس الملفات السابقة فقط ويحمي أي قيود أُدخلت يدوياً على النظام
                    </option>
                    <option value="append">
                      ➕ إضافة فقط — يضيف السطور دون حذف أي بيانات سابقة
                    </option>
                    <option value="replace_module">
                      ⚠️ استبدال شامل للموديول — يمسح كافة الحركات السابقة للموديولات المختارة قبل الاستيراد
                    </option>
                  </select>
                </div>
              </div>

              {/* Quick Confirmation for Multi-Role Parties (Question 2 requirement!) */}
              {analysis.multiRoleParties.length > 0 && (
                <div className="card" style={{ padding: 18, border: '2px solid #C4B5FD', background: '#FAF5FF' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 10, marginBottom: 10 }}>
                    <div>
                      <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: '#5B21B6', display: 'flex', alignItems: 'center', gap: 8 }}>
                        <Users size={19} /> تأكيد سريع: تم رصد {analysis.multiRoleParties.length} شخص في أكثر من صفة (عميل / مورد / تشغيل)
                      </h3>
                      <p style={{ margin: '4px 0 0', fontSize: 12.5, color: '#6D28D9' }}>
                        سيقوم النظام بإبقاء كل حركة في موديولها الصحيح مع ربط كل صفات الشخص تحت ملف موحّد 360°:
                      </p>
                    </div>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 8, marginBottom: 14 }}>
                    {analysis.multiRoleParties.slice(0, 24).map((p) => (
                      <div key={p.norm} style={{ background: '#FFFFFF', border: '1px solid #DDD6FE', borderRadius: 10, padding: '8px 12px', fontSize: 12.5 }}>
                        <div style={{ fontWeight: 800, color: '#0F172A' }}>{p.display_name}</div>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 4 }}>
                          {p.roles.map((r) => (
                            <span key={r.role} style={{ background: '#EDE9FE', color: '#5B21B6', padding: '1px 8px', borderRadius: 12, fontSize: 11, fontWeight: 700 }}>
                              {r.role} ({r.count})
                            </span>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>

                  <label style={{
                    display: 'inline-flex', alignItems: 'center', gap: 8, cursor: 'pointer',
                    background: '#FFFFFF', padding: '8px 14px', borderRadius: 10, border: '1px solid #8B5CF6',
                    fontWeight: 800, fontSize: 13.5, color: '#4C1D95',
                  }}>
                    <input
                      type="checkbox"
                      checked={confirmedMultiRole}
                      onChange={(e) => setConfirmedMultiRole(e.target.checked)}
                    />
                    أؤكد صحة توزيع هذه الأسماء وربطها في الملف الشخصي الموحد 360°
                  </label>
                </div>
              )}

              {/* Detected Sheets Table with Interactive Target Override */}
              <div className="datatable-card">
                <div className="datatable-header">
                  <div className="datatable-header-top">
                    <h3 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <Layers size={18} /> مراجعة وتوجيه أوراق العمل قبل الحفظ ({analysis.sheets.length} ورقة)
                    </h3>
                  </div>
                </div>
                <div className="datatable-wrapper">
                  <table className="datatable">
                    <thead>
                      <tr>
                        <th>الملف</th>
                        <th>اسم الورقة (Sheet)</th>
                        <th>التوجيه التلقائي / التعديل اليدوي</th>
                        <th>عدد السجلات المقروءة</th>
                        <th>ملاحظات التدقيق</th>
                      </tr>
                    </thead>
                    <tbody>
                      {analysis.sheets.map((sh) => (
                        <tr key={sh.id} style={{ opacity: sh.selectedTarget === 'ignore' ? 0.55 : 1 }}>
                          <td style={{ fontWeight: 600 }}>{sh.fileName}</td>
                          <td style={{ fontWeight: 800, color: 'var(--primary)' }}>{sh.sheetName}</td>
                          <td>
                            <select
                              className="form-input"
                              style={{ minWidth: 230, fontWeight: 700 }}
                              value={sh.selectedTarget}
                              onChange={(e) => handleOverrideTarget(sh.id, e.target.value)}
                            >
                              {Object.entries(TARGET_MODULE_LABELS).map(([k, lbl]) => (
                                <option key={k} value={k}>{lbl}</option>
                              ))}
                            </select>
                          </td>
                          <td style={{ fontWeight: 800, color: sh.recordCount > 0 ? '#059669' : '#64748B' }}>
                            {sh.recordCount} سجل
                          </td>
                          <td style={{ fontSize: 12 }}>
                            {sh.audit?.skipped_rows?.length > 0 && (
                              <span style={{ color: '#B45309', fontWeight: 700, display: 'block' }}>
                                متخطى: {sh.audit.skipped_rows.length} صف
                              </span>
                            )}
                            {sh.audit?.row_alerts?.length > 0 && (
                              <span style={{ color: '#7C3AED', fontWeight: 700, display: 'block' }}>
                                تنبيه صفوف: {sh.audit.row_alerts.length}
                              </span>
                            )}
                            {!sh.audit?.skipped_rows?.length && !sh.audit?.row_alerts?.length && (
                              <span style={{ color: '#059669' }}>سليمة ✓</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Row Alerts & Skipped Rows Details */}
              {(analysis.rowAlerts.length > 0 || analysis.skippedRows.length > 0) && (
                <div className="card" style={{ padding: 14 }}>
                  <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                    {analysis.rowAlerts.length > 0 && (
                      <button type="button" className="btn btn-outline btn-sm" onClick={() => setShowAlerts(!showAlerts)}>
                        <AlertTriangle size={14} color="#7C3AED" />
                        تنبيهات تشابه الدور داخل السطور ({analysis.rowAlerts.length})
                        {showAlerts ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                      </button>
                    )}
                    {analysis.skippedRows.length > 0 && (
                      <button type="button" className="btn btn-outline btn-sm" onClick={() => setShowSkipped(!showSkipped)}>
                        <AlertTriangle size={14} color="#D97706" />
                        تفاصيل الصفوف التي لم تُقرأ ({analysis.skippedRows.length})
                        {showSkipped ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                      </button>
                    )}
                  </div>

                  {showAlerts && analysis.rowAlerts.length > 0 && (
                    <div style={{ marginTop: 10, maxHeight: 180, overflowY: 'auto', fontSize: 12.5, display: 'grid', gap: 4 }}>
                      {analysis.rowAlerts.slice(0, 40).map((al, i) => (
                        <div key={i} style={{ padding: '5px 10px', background: '#FAF5FF', borderRadius: 6 }}>
                          <strong>{al.fileName} / {al.sheet} (صف {al.row})</strong> — {al.party}: {al.hint}
                        </div>
                      ))}
                    </div>
                  )}

                  {showSkipped && analysis.skippedRows.length > 0 && (
                    <div style={{ marginTop: 10, maxHeight: 180, overflowY: 'auto', fontSize: 12.5, display: 'grid', gap: 4 }}>
                      {analysis.skippedRows.slice(0, 40).map((sk, i) => (
                        <div key={i} style={{ padding: '5px 10px', background: '#FFFBEB', borderRadius: 6 }}>
                          <strong>{sk.fileName} / {sk.sheetName} (صف {sk.row})</strong>: {sk.reason}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Commit Action */}
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
                <button type="button" className="btn btn-outline" onClick={() => setAnalysis(null)}>
                  إلغاء وتفريغ المعاينة
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={importing || totalParsedRecords === 0}
                  onClick={handleCommitImport}
                  style={{ padding: '10px 26px', fontSize: 15, fontWeight: 800 }}
                >
                  <Play size={17} /> {importing ? 'جاري الاستيراد والمزامنة...' : `اعتماد واستيراد ${totalParsedRecords} سجل`}
                </button>
              </div>
            </>
          )}
        </div>
      ) : (
        <div className="datatable-card">
          <div className="datatable-header">
            <div className="datatable-header-top">
              <h3 className="card-title">سجل دفعات الاستيراد المجمّع (مع إمكانية التراجع الآمن)</h3>
            </div>
          </div>
          {loadingHistory ? (
            <div style={{ padding: 36, textAlign: 'center', color: 'var(--text-muted)' }}>جاري التحميل...</div>
          ) : batches.length === 0 ? (
            <div style={{ padding: 36, textAlign: 'center', color: 'var(--text-muted)' }}>لا توجد دفعات استيراد مجمّع مسجلة بعد.</div>
          ) : (
            <div className="datatable-wrapper">
              <table className="datatable">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>الدفعة</th>
                    <th>الأوراق المستوردة</th>
                    <th>الإحصائيات</th>
                    <th>الحالة</th>
                    <th>تاريخ الرفع</th>
                    <th style={{ textAlign: 'center' }}>تراجع (Undo)</th>
                  </tr>
                </thead>
                <tbody>
                  {batches.map((b) => {
                    const st = b.stats_json || {};
                    return (
                      <tr key={b.id}>
                        <td style={{ fontWeight: 700 }}>#{b.id}</td>
                        <td style={{ fontWeight: 700 }}>{b.batch_label}</td>
                        <td style={{ fontSize: 12 }}>
                          {(b.files_summary || []).map((f) => `${f.sheetName} (${TARGET_MODULE_LABELS[f.target] || f.target})`).slice(0, 4).join('، ')}
                          {(b.files_summary || []).length > 4 ? ` ... (+${b.files_summary.length - 4})` : ''}
                        </td>
                        <td style={{ fontSize: 12 }}>
                          {st.customer_transactions ? `عملاء: ${st.customer_transactions} | ` : ''}
                          {st.supplier_transactions ? `موردين: ${st.supplier_transactions} | ` : ''}
                          {st.extrusion_transactions ? `تشغيل: ${st.extrusion_transactions} | ` : ''}
                          {st.batches ? `أفران: ${st.batches} | ` : ''}
                          {st.scales ? `موازين: ${st.scales}` : ''}
                        </td>
                        <td>
                          <span style={{
                            background: b.status === 'committed' ? '#DCFCE7' : '#F1F5F9',
                            color: b.status === 'committed' ? '#15803D' : '#64748B',
                            padding: '3px 10px', borderRadius: 20, fontSize: 12, fontWeight: 700,
                          }}>
                            {b.status === 'committed' ? 'معتمد' : 'تم التراجع'}
                          </span>
                        </td>
                        <td>{fmtDateTime(b.created_at)}</td>
                        <td style={{ textAlign: 'center' }}>
                          {b.status === 'committed' ? (
                            <button
                              type="button"
                              className="btn btn-sm"
                              style={{ background: '#FEE2E2', color: '#B91C1C' }}
                              disabled={undoingId === b.id}
                              onClick={() => handleUndoBatch(b)}
                            >
                              <RotateCcw size={14} /> {undoingId === b.id ? 'جاري...' : 'تراجع عن الدفعة'}
                            </button>
                          ) : (
                            <span style={{ fontSize: 12, color: '#64748B' }}>تم التراجع</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default FactorySmartImportPage;
