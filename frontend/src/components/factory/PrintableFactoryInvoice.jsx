import { useRef } from 'react';
import { Printer, X, FileText } from 'lucide-react';
import { format } from 'date-fns';
import '../common/PrintableModal.css';

const fmt = (n, d = 2) =>
  Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });

const fmtDate = (d) => {
  if (!d) return '-';
  try {
    return format(new Date(d), 'yyyy/MM/dd');
  } catch {
    return String(d).slice(0, 10);
  }
};

const CHANNEL_LABELS = {
  cash: 'نقدي (كاش)',
  wallet: 'محفظة إلكترونية',
  instapay: 'انستاباي',
  bank: 'تحويل بنكي',
  check: 'شيك بنكي',
  credit: 'آجل',
};

const PARTY_LABELS = {
  customer: 'عميل',
  supplier: 'مورد خامات',
  extrusion: 'مصنع تشغيل',
};

const PrintableFactoryInvoice = ({ isOpen, onClose, invoice, type = 'sale' }) => {
  const printRef = useRef(null);

  if (!isOpen || !invoice) return null;

  const isSale = type === 'sale';
  const accent = isSale ? '#059669' : '#d97706';
  const accentBg = isSale ? '#ecfdf5' : '#fffbeb';
  const invNumber = invoice.invoice_number || `FAC-${invoice.id || '-'}`;
  const partyName = invoice.party_name || '-';
  const partyType = PARTY_LABELS[invoice.party_type] || invoice.party_type || '-';
  const itemName = invoice.item_name || '-';
  const company = invoice.company || '';
  const grossW = Number(invoice.gross_weight || invoice.weight_quantity || 0);
  const retW = Number(invoice.return_weight || 0);
  const discW = Number(invoice.discount_weight || 0);
  const netW = Number(invoice.net_weight || grossW || 0);
  const unitPrice = Number(invoice.unit_price || 0);
  const allowedDisc = Number(invoice.allowed_discount || 0);
  const totalAmount = Number(invoice.total_amount || 0);
  const paidAmount = Number(invoice.paid_amount || 0);
  const remainingAmount = Number((totalAmount - paidAmount).toFixed(2));
  const channel = CHANNEL_LABELS[invoice.payment_channel || invoice.payment_method] || invoice.payment_channel || invoice.payment_method || 'نقدي';

  const handlePrint = () => {
    const content = printRef.current;
    if (!content) return;
    const printWindow = window.open('', '_blank', 'width=900,height=700');
    if (!printWindow) {
      alert('يرجى السماح بفتح النوافذ المنبثقة لإتمام الطباعة');
      return;
    }
    printWindow.document.write(
      '<!DOCTYPE html><html dir="rtl" lang="ar"><head>' +
      '<meta charset="UTF-8">' +
      `<title>${isSale ? 'فاتورة مبيعات المصنع' : 'فاتورة مشتريات المصنع'} #${invNumber}</title>` +
      '<link href="https://fonts.googleapis.com/css2?family=Tajawal:wght@400;500;700;800&display=swap" rel="stylesheet">' +
      '<style>' +
      '* { box-sizing: border-box; margin: 0; padding: 0; }' +
      'body { font-family: "Tajawal","Segoe UI",Tahoma,sans-serif; direction: rtl; color: #0f172a; background: #fff; -webkit-print-color-adjust: exact; print-color-adjust: exact; }' +
      '@page { size: A4; margin: 12mm 15mm; }' +
      'table { border-collapse: collapse; width: 100%; }' +
      '</style></head><body>' +
      content.innerHTML +
      '</body></html>'
    );
    printWindow.document.close();
    printWindow.focus();
    setTimeout(() => {
      printWindow.print();
      printWindow.close();
    }, 500);
  };

  return (
    <div className="printable-modal-overlay">
      <div className="printable-modal-dialog format-a4">
        <div className="printable-action-bar">
          <div className="printable-action-top">
            <span className="printable-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <FileText size={16} color={accent} />
              {isSale ? 'معاينة فاتورة مبيعات المصنع' : 'معاينة فاتورة مشتريات المصنع'} #{invNumber}
            </span>
            <button type="button" onClick={onClose} className="printable-close-btn mobile-only" title="إغلاق">
              <X size={18} />
            </button>
          </div>
          <div className="printable-action-controls">
            <button type="button" onClick={handlePrint} className="printable-print-btn" style={{ background: accent }}>
              <Printer size={15} /> طباعة الفاتورة
            </button>
            <button type="button" onClick={onClose} className="printable-close-btn desktop-only" title="إغلاق">
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="printable-scroll-viewport">
          <div ref={printRef} className="printable-sheet sheet-a4">
            <div className="printable-a4-header" style={{
              display: 'flex', justifyContent: 'space-between', alignItems: 'center',
              borderBottom: `2.5px solid ${accent}`, paddingBottom: 14, marginBottom: 18
            }}>
              <div className="printable-a4-header-brand" style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <img src="/logo.jpg" alt="شعار السلسبيل"
                  style={{ width: 64, height: 64, objectFit: 'contain', borderRadius: 10, border: '1px solid #e2e8f0' }}
                  onError={(e) => { e.target.style.display = 'none'; }}
                />
                <div>
                  <h1 style={{ margin: 0, fontSize: '1.35rem', fontWeight: 800, color: accent }}>
                    مؤسسة السلسبيل — فرع المصنع
                  </h1>
                  <div style={{ fontSize: '0.84rem', color: '#64748b', marginTop: 2 }}>
                    {isSale ? 'إدارة مبيعات المصنع' : 'إدارة مشتريات وتوريدات المصنع'}
                  </div>
                </div>
              </div>
              <div className="printable-a4-header-meta" style={{ textAlign: 'left' }}>
                <div style={{
                  display: 'inline-block', background: accentBg, color: accent,
                  fontWeight: 800, fontSize: '1.05rem', padding: '6px 14px', borderRadius: 8, marginBottom: 4
                }}>
                  {isSale ? 'فاتورة مبيعات' : 'فاتورة مشتريات'} #{invNumber}
                </div>
                <div style={{ fontSize: '0.84rem', color: '#64748b' }}>
                  التاريخ: <strong>{fmtDate(invoice.date)}</strong>
                </div>
              </div>
            </div>

            <div className="printable-a4-info-grid" style={{
              background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 10,
              padding: '12px 16px', marginBottom: 18, display: 'grid',
              gridTemplateColumns: 'repeat(3, 1fr)', gap: 12, fontSize: '0.86rem'
            }}>
              <div>
                <span style={{ color: '#64748b', fontSize: '0.76rem', display: 'block' }}>{isSale ? 'العميل / الطرف:' : 'المورد / الطرف:'}</span>
                <strong style={{ color: '#0f172a', fontSize: '0.98rem' }}>{partyName}</strong>
                <span style={{ marginRight: 6, fontSize: '0.75rem', color: accent }}>({partyType})</span>
              </div>
              <div>
                <span style={{ color: '#64748b', fontSize: '0.76rem', display: 'block' }}>طريقة السداد / القناة:</span>
                <strong>{channel}</strong>
              </div>
              <div>
                <span style={{ color: '#64748b', fontSize: '0.76rem', display: 'block' }}>المصدر:</span>
                <strong>{invoice.source_label || 'فاتورة مصنع'}</strong>
              </div>
            </div>

            <div className="printable-a4-table-wrap" style={{ marginBottom: 20 }}>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ background: accent, color: '#fff' }}>
                  <th style={{ padding: '10px 10px', textAlign: 'right', fontSize: '0.82rem' }}>الصنف</th>
                  {company && <th style={{ padding: '10px 10px', textAlign: 'center', fontSize: '0.82rem' }}>الشركة</th>}
                  {grossW > 0 && <th style={{ padding: '10px 10px', textAlign: 'center', fontSize: '0.82rem' }}>الوزن القائم</th>}
                  {retW > 0 && <th style={{ padding: '10px 10px', textAlign: 'center', fontSize: '0.82rem' }}>مرتجع</th>}
                  {discW > 0 && <th style={{ padding: '10px 10px', textAlign: 'center', fontSize: '0.82rem' }}>خصم وزن</th>}
                  <th style={{ padding: '10px 10px', textAlign: 'center', fontSize: '0.82rem' }}>الصافي (كجم)</th>
                  <th style={{ padding: '10px 10px', textAlign: 'center', fontSize: '0.82rem' }}>السعر (ج/كجم)</th>
                  <th style={{ padding: '10px 10px', textAlign: 'left', fontSize: '0.82rem' }}>الإجمالي (ج.م)</th>
                </tr>
              </thead>
              <tbody>
                <tr style={{ borderBottom: '1px solid #e2e8f0', background: '#fff' }}>
                  <td style={{ padding: '12px 10px', fontWeight: 700 }}>{itemName}</td>
                  {company && <td style={{ padding: '12px 10px', textAlign: 'center' }}>{company}</td>}
                  {grossW > 0 && <td style={{ padding: '12px 10px', textAlign: 'center' }}>{fmt(grossW, 2)}</td>}
                  {retW > 0 && <td style={{ padding: '12px 10px', textAlign: 'center' }}>{fmt(retW, 2)}</td>}
                  {discW > 0 && <td style={{ padding: '12px 10px', textAlign: 'center' }}>{fmt(discW, 2)}</td>}
                  <td style={{ padding: '12px 10px', textAlign: 'center', fontWeight: 700 }}>{fmt(netW, 2)}</td>
                  <td style={{ padding: '12px 10px', textAlign: 'center', fontWeight: 700, color: accent }}>{fmt(unitPrice)}</td>
                  <td style={{ padding: '12px 10px', textAlign: 'left', fontWeight: 800 }}>{fmt(totalAmount)} ج.م</td>
                </tr>
              </tbody>
              </table>
            </div>

            <div className="printable-a4-summary-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 320px', gap: 18, marginBottom: 20 }}>
              <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 10, padding: '12px 16px', fontSize: '0.84rem' }}>
                <span style={{ fontWeight: 700, color: '#475569', display: 'block', marginBottom: 4 }}>ملاحظات:</span>
                <p style={{ margin: 0, color: invoice.notes ? '#0f172a' : '#94a3b8' }}>{invoice.notes || 'لا توجد ملاحظات مسجلة.'}</p>
              </div>
              <div style={{ background: '#f8fafc', border: '1.5px solid #cbd5e1', borderRadius: 10, padding: '12px 16px', fontSize: '0.88rem' }}>
                {allowedDisc > 0 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0', borderBottom: '1px solid #e2e8f0' }}>
                    <span>خصم مسموح به:</span>
                    <strong>{fmt(allowedDisc)} ج.م</strong>
                  </div>
                )}
                <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderBottom: '1px solid #e2e8f0' }}>
                  <span>إجمالي الفاتورة:</span>
                  <strong>{fmt(totalAmount)} ج.م</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderBottom: '1px solid #e2e8f0', color: '#059669' }}>
                  <span>المدفوع:</span>
                  <strong>{fmt(paidAmount)} ج.م</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', fontWeight: 800, color: remainingAmount > 0 ? '#dc2626' : '#059669' }}>
                  <span>المتبقي:</span>
                  <span>{fmt(remainingAmount)} ج.م</span>
                </div>
              </div>
            </div>

            <div style={{ textAlign: 'center', marginTop: 24, fontSize: '0.75rem', color: '#94a3b8' }}>
              مؤسسة السلسبيل — نظام إدارة الشركة | تاريخ المعاينة: {format(new Date(), 'yyyy/MM/dd HH:mm')}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default PrintableFactoryInvoice;
