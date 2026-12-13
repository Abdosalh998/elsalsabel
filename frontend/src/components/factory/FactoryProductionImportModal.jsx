import { useState } from 'react';
import { Download } from 'lucide-react';
import toast from 'react-hot-toast';
import Modal from '../common/Modal';
import { factoryProductionService } from '../../services/factoryProduction.service';
import { parseProductionWorkbook, downloadProductionTemplate } from '../../utils/factoryProductionExcelParser';

const fmt = (n, d = 2) => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });

const FactoryProductionImportModal = ({ isOpen, onClose, onSuccess }) => {
  const [preview, setPreview] = useState(null);
  const [replaceExisting, setReplaceExisting] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const handleFileChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const parsed = parseProductionWorkbook(buf);
      setPreview({
        ...parsed,
        fileName: file.name,
        totIn: parsed.batches.reduce((s, b) => s + Number(b.total_input_weight || 0), 0),
        totOut: parsed.batches.reduce((s, b) => s + Number(b.ingots_output_weight || 0), 0),
      });
      toast.success(`تمت قراءة ${parsed.batches.length} تشغيلة، ${parsed.floor_logs.length} حركة أفران، ${parsed.wages.length} بند أجور، و${parsed.diesel.length} سجل سولار`);
    } catch (err) {
      console.error(err);
      toast.error('تعذر قراءة ملف الإكسيل — تأكد من مطابقة شيت حساب تشغيل القوالب');
    }
  };

  const handleConfirm = async () => {
    if (!preview) return;
    setSubmitting(true);
    try {
      const res = await factoryProductionService.importFromExcel({
        replace_existing: replaceExisting,
        materials: preview.materials,
        batches: preview.batches,
        floor_logs: preview.floor_logs,
        wages: preview.wages,
        diesel: preview.diesel,
      });
      toast.success(res.message || 'تم الاستيراد بنجاح');
      setPreview(null);
      onClose();
      if (onSuccess) onSuccess();
    } catch (err) {
      toast.error(err.response?.data?.message || 'حدث خطأ أثناء الاستيراد');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="استيراد شيت حساب تشغيل القوالب (.xlsx)" maxWidth="620px">
      <div style={{ display: 'grid', gap: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <p style={{ margin: 0, fontSize: '0.85rem', color: 'var(--text-muted)', flex: 1 }}>
            اختر ملف <strong>حساب تشغيل القوالب</strong> لاستيراد التشغيلات، نسب التشغيل، حركات صالة الأفران والمرتجعات، الأجور، والسولار، أو حمّل القالب الفارغ للبدء من جديد.
          </p>
          <button type="button" className="btn btn-outline btn-sm" onClick={downloadProductionTemplate}>
            <Download size={14} /> تحميل قالب فارغ
          </button>
        </div>

        <input type="file" accept=".xlsx,.xls" className="form-input" onChange={handleFileChange} />

        {preview && (
          <div style={{ padding: 12, borderRadius: 8, background: '#F0FDF4', border: '1px solid #BBF7D0', fontSize: '0.84rem', display: 'grid', gap: 4 }}>
            <div><strong>الملف:</strong> {preview.fileName}</div>
            <div><strong>التشغيلات:</strong> {preview.batches.length} تشغيلة | مدخلات: {fmt(preview.totIn, 1)} كجم | مخرجات قوالب: {fmt(preview.totOut, 1)} كجم</div>
            <div><strong>صالة الأفران والمرتجعات:</strong> {preview.floor_logs.length} حركة | أصناف الدليل: {preview.materials.length}</div>
            <div><strong>الأجور والسلف:</strong> {preview.wages.length} سجل | <strong>السولار:</strong> {preview.diesel.length} سجل</div>
          </div>
        )}

        <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: '0.84rem' }}>
          <input type="checkbox" checked={replaceExisting} onChange={(e) => setReplaceExisting(e.target.checked)} />
          استبدال بيانات المرحلة الثالثة (التشغيل والأفران والأجور والسولار) الحالية قبل الاستيراد
        </label>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="btn btn-outline" onClick={onClose}>إلغاء</button>
          <button type="button" className="btn btn-primary" disabled={!preview || submitting} onClick={handleConfirm}>
            {submitting ? 'جاري الاستيراد...' : 'تأكيد الاستيراد'}
          </button>
        </div>
      </div>
    </Modal>
  );
};

export default FactoryProductionImportModal;
