import * as XLSX from 'xlsx';

const cleanStr = (v) => String(v ?? '').replace(/\u0640+/g, '').replace(/\s+/g, ' ').trim();
const toNum = (v) => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  const s = String(v ?? '').replace(/,/g, '').trim();
  if (!s || s === '-') return 0;
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
};

const toIsoDate = (val) => {
  if (!val) return new Date().toISOString().slice(0, 10);
  if (val instanceof Date && !isNaN(val.getTime())) {
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, '0');
    const d = String(val.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  if (typeof val === 'number') {
    const ssf = XLSX.SSF || XLSX.default?.SSF;
    if (ssf?.parse_date_code) {
      const parsed = ssf.parse_date_code(val);
      if (parsed && parsed.y) {
        return `${parsed.y}-${String(parsed.m).padStart(2, '0')}-${String(parsed.d).padStart(2, '0')}`;
      }
    }
    const utcMs = Date.UTC(1899, 11, 30) + Math.round(val) * 86400000;
    return new Date(utcMs).toISOString().slice(0, 10);
  }
  const s = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  // Handle d/m/yyyy
  const dmY = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (dmY) {
    return `${dmY[3]}-${dmY[2].padStart(2, '0')}-${dmY[1].padStart(2, '0')}`;
  }
  const dt = new Date(s);
  if (!isNaN(dt.getTime())) {
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const d = String(dt.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return new Date().toISOString().slice(0, 10);
};

const inferChannel = (text) => {
  const s = cleanStr(text);
  if (/انستا|insta/i.test(s)) return 'instapay';
  if (/محفظ|فودافون|wallet/i.test(s)) return 'wallet';
  if (/شيك/i.test(s)) return 'check';
  if (/بنك|تحويل|ايداع|إيداع|القاهرة|مصر|cib|الأهلى|الاهلى|الكويت/i.test(s)) return 'bank';
  return 'cash';
};

const extractRef = (text) => {
  const s = cleanStr(text);
  const m = s.match(/(?:TT[A-Z0-9]+|المرجع\s*[:\-]?\s*([A-Za-z0-9]+)|رقم المستند\s*[:\-]?\s*([A-Za-z0-9]+))/i);
  if (!m) return '';
  return m[1] || m[2] || m[0];
};

/**
 * Parse uploaded Excel workbook (.xlsx) matching either:
 * 1) عملاء قطاعات الادارة
 * 2) حسابات عملاء الادارة
 * 3) Custom opening balance template
 */
export function parseFactoryCustomerWorkbook(arrayBuffer, defaultCategory = 'sections') {
  const wb = XLSX.read(arrayBuffer, { type: 'array', cellDates: false });
  const sheetNames = wb.SheetNames;

  // Detect category automatically if sheet "عملاء " has مشتريات columns
  let detectedCategory = defaultCategory;
  const ledgerSheetName = sheetNames.find((n) => cleanStr(n) === 'العملاء' || cleanStr(n) === 'عملاء');
  if (ledgerSheetName) {
    const ws = wb.Sheets[ledgerSheetName];
    const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
    const headerStr = rows.slice(0, 8).flat().map(cleanStr).join(' ');
    if (headerStr.includes('وزن المشتريات') || headerStr.includes('قيمة المشتريات')) {
      detectedCategory = 'management';
    } else if (headerStr.includes('اجمالى المدين')) {
      detectedCategory = 'sections';
    }
  }

  const customers = [];
  const items = [];
  const transactions = [];
  const weight_matches = [];

  // 1. Parse "قاعدة البيانات "
  const dbSheetName = sheetNames.find((n) => cleanStr(n).includes('قاعدة البيانات'));
  if (dbSheetName) {
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[dbSheetName], { header: 1, defval: '' });
    let headerIdx = rows.findIndex((r) => r.some((c) => cleanStr(c).includes('اسم العميل')));
    if (headerIdx !== -1) {
      const hdr = rows[headerIdx].map(cleanStr);
      const colCustName = hdr.findIndex((h) => h === 'اسم العميل');
      const colCustCode = hdr.findIndex((h) => h === 'كود العميل');
      const colCustAddr = hdr.findIndex((h) => h === 'عنوان العميل');
      const colCustOpen = hdr.findIndex((h) => h.includes('رصيد العميل اول المدة'));
      const colCustPhone = hdr.findIndex((h) => h.includes('تليفون العميل'));

      const colItemCode = hdr.findIndex((h) => h === 'كود الصنف');
      const colItemName = hdr.findIndex((h) => h === 'اسم الصنف');
      const colItemUnit = hdr.findIndex((h) => h === 'وحدة القياس');
      const colItemPrice = hdr.findIndex((h) => h === 'سعر الصنف');

      for (let i = headerIdx + 1; i < rows.length; i++) {
        const r = rows[i];
        const cName = colCustName >= 0 ? cleanStr(r[colCustName]) : '';
        if (cName && cName !== '0') {
          customers.push({
            name: cName,
            customer_code: colCustCode >= 0 ? cleanStr(r[colCustCode]) : '',
            address: colCustAddr >= 0 ? cleanStr(r[colCustAddr]) : '',
            opening_balance: colCustOpen >= 0 ? toNum(r[colCustOpen]) : 0,
            phone: colCustPhone >= 0 ? cleanStr(r[colCustPhone]) : '',
            account_category: detectedCategory,
          });
        }
        const iName = colItemName >= 0 ? cleanStr(r[colItemName]) : '';
        if (iName && iName !== '0') {
          items.push({
            item_code: colItemCode >= 0 ? cleanStr(r[colItemCode]) : '',
            name: iName,
            unit: (colItemUnit >= 0 ? cleanStr(r[colItemUnit]) : '') || 'كيلو',
            default_price: colItemPrice >= 0 ? toNum(r[colItemPrice]) : 0,
            category: detectedCategory,
          });
        }
      }
    }
  }

  // 2. Parse Ledger sheet ("العملاء " or "عملاء ")
  if (ledgerSheetName) {
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[ledgerSheetName], { header: 1, defval: '' });
    const headerIdx = rows.findIndex((r) => {
      const joined = r.map(cleanStr).join('|');
      return (joined.includes('العميل') || joined.includes('العميل / المورد')) && joined.includes('التاريخ');
    });

    if (headerIdx !== -1) {
      const hdr = rows[headerIdx].map(cleanStr);
      const findCol = (pred) => hdr.findIndex(pred);

      const colCode = findCol((h) => h === 'الكود');
      const colDate = findCol((h) => h === 'التاريخ');
      const colCust = findCol((h) => h === 'العميل' || h === 'العميل / المورد');
      const colItem = findCol((h) => h === 'الصنف');
      const colSaleW = findCol((h) => h === 'الوزن');
      const colSaleRet = findCol((h) => h === 'مرتجع');
      const colSaleDisc = detectedCategory === 'sections'
        ? findCol((h) => h === 'خصم')
        : findCol((h) => h === 'خصم مسموح بة' || h === 'خصم مسموح به');
      const colSalePrice = findCol((h) => h === 'السعر');
      const colAllowedDisc = detectedCategory === 'sections'
        ? findCol((h) => h === 'خصم مسموح بة' || h === 'خصم مسموح به')
        : -1;
      const colPaid = detectedCategory === 'sections'
        ? findCol((h) => h.includes('اجمالى الدائن'))
        : findCol((h) => h === 'المسدد');
      const colDesc = findCol((h) => h.includes('البيان'));

      // Management dual columns (Purchases offset)
      const colPurW = findCol((h) => h === 'وزن المشتريات');
      const colPurRet = findCol((h) => h === 'مرتجع مشتريات');
      const colPurDisc = findCol((h) => h === 'خصم مكتسب');
      // Second "السعر" column after purchase columns
      const colPurPrice = colPurW >= 0
        ? hdr.findIndex((h, idx) => idx > colPurW && h === 'السعر')
        : -1;
      const colSource = findCol((h) => h === 'ملاحظات');

      for (let i = headerIdx + 1; i < rows.length; i++) {
        const r = rows[i];
        const dateRaw = colDate >= 0 ? r[colDate] : '';
        if (cleanStr(dateRaw).toLowerCase().startsWith('total') || cleanStr(dateRaw).includes('الاجمالى')) {
          break;
        }
        const custName = colCust >= 0 ? cleanStr(r[colCust]) : '';
        if (!custName || custName === '0') continue;

        const saleW = colSaleW >= 0 ? toNum(r[colSaleW]) : 0;
        const saleRet = colSaleRet >= 0 ? toNum(r[colSaleRet]) : 0;
        const saleDisc = colSaleDisc >= 0 ? toNum(r[colSaleDisc]) : 0;
        const salePrice = colSalePrice >= 0 ? toNum(r[colSalePrice]) : 0;
        const allowedDisc = colAllowedDisc >= 0 ? toNum(r[colAllowedDisc]) : 0;

        const purW = colPurW >= 0 ? toNum(r[colPurW]) : 0;
        const purRet = colPurRet >= 0 ? toNum(r[colPurRet]) : 0;
        const purDisc = colPurDisc >= 0 ? toNum(r[colPurDisc]) : 0;
        const purPrice = colPurPrice >= 0 ? toNum(r[colPurPrice]) : 0;

        const paid = colPaid >= 0 ? toNum(r[colPaid]) : 0;
        const desc = colDesc >= 0 ? cleanStr(r[colDesc]) : '';
        const source = colSource >= 0 ? cleanStr(r[colSource]) : '';

        if (saleW === 0 && saleRet === 0 && saleDisc === 0 && allowedDisc === 0 && purW === 0 && purRet === 0 && purDisc === 0 && paid === 0) {
          continue;
        }

        transactions.push({
          customer_code: colCode >= 0 ? cleanStr(r[colCode]) : '',
          customer_name: custName,
          date: toIsoDate(dateRaw),
          account_category: detectedCategory,
          item_name: colItem >= 0 ? cleanStr(r[colItem]) : '',
          sale_weight: saleW,
          sale_return_weight: saleRet,
          sale_weight_discount: saleDisc,
          sale_price: salePrice,
          allowed_discount: allowedDisc,
          purchase_weight: purW,
          purchase_return_weight: purRet,
          purchase_weight_discount: purDisc,
          purchase_price: purPrice,
          paid_amount: paid,
          payment_channel: paid > 0 ? inferChannel(desc) : 'cash',
          reference_number: paid > 0 ? extractRef(desc) : '',
          source_name: source,
          description: desc,
        });
      }
    }
  }

  // 3. Parse Weight Matching sheet (e.g. "كميات الوردانى")
  const wmSheetName = sheetNames.find((n) => cleanStr(n).includes('كميات'));
  if (wmSheetName) {
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[wmSheetName], { header: 1, defval: '' });
    const headerIdx = rows.findIndex((r) => r.some((c) => cleanStr(c).includes('صافى وزن الشركات')));
    if (headerIdx !== -1) {
      const hdr = rows[headerIdx].map(cleanStr);
      const colDate = hdr.findIndex((h) => h === 'التاريخ');
      const colC1 = hdr.findIndex((h) => h.includes('تندا') || h.includes('شركة 1'));
      const colC2 = hdr.findIndex((h) => h.includes('الهلال') || h.includes('شركة 2'));
      const colRet = hdr.findIndex((h) => h === 'المرتجع');
      const colCustW = hdr.findIndex((h) => h.startsWith('وزن ') && !h.includes('الشركات'));

      for (let i = headerIdx + 1; i < rows.length; i++) {
        const r = rows[i];
        const dateRaw = colDate >= 0 ? r[colDate] : '';
        if (!dateRaw) continue;
        // Customer name usually sits right after date (col D / index 3) and item in index 4
        const custName = cleanStr(r[colDate + 1]) || cleanStr(wmSheetName.replace('كميات', ''));
        const itemName = cleanStr(r[colDate + 2]);
        const w1 = colC1 >= 0 ? toNum(r[colC1]) : 0;
        const w2 = colC2 >= 0 ? toNum(r[colC2]) : 0;
        const ret = colRet >= 0 ? toNum(r[colRet]) : 0;
        const cw = colCustW >= 0 ? toNum(r[colCustW]) : 0;
        if (w1 === 0 && w2 === 0 && cw === 0) continue;

        weight_matches.push({
          date: toIsoDate(dateRaw),
          customer_name: custName,
          item_name: itemName,
          company1_name: 'تندا',
          company1_weight: w1,
          company2_name: 'الهلال',
          company2_weight: w2,
          return_weight: ret,
          customer_weight: cw,
          notes: cleanStr(r[colCustW + 3] || ''),
        });
      }
    }
  }

  // 4. Support simple Opening Balances template sheet ("ارصدة_افتتاحية")
  const simpleSheetName = sheetNames.find((n) => cleanStr(n).includes('ارصدة_افتتاحية') || cleanStr(n).includes('قالب_العملاء'));
  if (simpleSheetName) {
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[simpleSheetName], { defval: '' });
    for (const r of rows) {
      const name = cleanStr(r['اسم العميل'] || r['العميل']);
      if (!name) continue;
      const catRaw = cleanStr(r['التصنيف']);
      let cat = defaultCategory;
      if (catRaw.includes('ادارة') || catRaw.includes('إدارة')) cat = 'management';
      else if (catRaw.includes('مشترك')) cat = 'both';
      else if (catRaw.includes('قطاع')) cat = 'sections';

      const debit = toNum(r['رصيد اول المدة لنا (مدين)'] || r['رصيد اول المدة']);
      const credit = toNum(r['رصيد اول المدة علينا (دائن)']);
      customers.push({
        customer_code: cleanStr(r['كود العميل'] || r['الكود']),
        name,
        phone: cleanStr(r['التليفون']),
        address: cleanStr(r['العنوان']),
        account_category: cat,
        opening_balance: credit > 0 ? -credit : debit,
      });
    }
  }

  return {
    detectedCategory,
    customers,
    items,
    transactions,
    weight_matches,
  };
}

/**
 * Download an Excel template for entering fresh opening balances
 */
export function downloadFactoryCustomerTemplate() {
  const rows = [
    {
      'كود العميل': '5020',
      'اسم العميل': 'مثال: عميل قطاعات',
      'التليفون': '01000000000',
      'العنوان': 'العنوان',
      'التصنيف': 'قطاعات الإدارة',
      'رصيد اول المدة لنا (مدين)': 0,
      'رصيد اول المدة علينا (دائن)': 0,
    },
  ];
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'ارصدة_افتتاحية');
  XLSX.writeFile(wb, 'قالب_ارصدة_عملاء_المصنع.xlsx');
}
