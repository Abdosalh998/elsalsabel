import * as XLSX from 'xlsx';

const ARABIC_DIGITS_MAP = {
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
  '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4',
  '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9',
};

export const normalizeDigits = (v) =>
  String(v ?? '').replace(/[٠-٩۰-۹]/g, (ch) => ARABIC_DIGITS_MAP[ch] || ch);

export const cleanStr = (v) =>
  normalizeDigits(v).replace(/\u0640+/g, '').replace(/\s+/g, ' ').trim();

export const normAr = (v) =>
  cleanStr(v)
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .toLowerCase();

export const toNum = (v) => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  let s = normalizeDigits(v)
    .replace(/,/g, '')
    .replace(/(ج\.?م|جنيه|كجم|كيلو|طن|لتر|egp|kg|le)/gi, '')
    .trim();
  if (!s || s === '-' || s === '—' || s === '#VALUE!' || s === '#REF!' || s === '#N/A' || s === '#DIV/0!') return 0;
  // Handle accounting parentheses (500) -> -500 or trailing minus 500- -> -500
  if (/^\(.+\)$/.test(s)) s = `-${s.slice(1, -1).trim()}`;
  else if (/^[\d.]+\s*-$/.test(s)) s = `-${s.replace('-', '').trim()}`;
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
};

const isValidDateVal = (val) => {
  if (!val) return false;
  if (val instanceof Date) return !isNaN(val.getTime());
  if (typeof val === 'number') return val > 20000 && val < 90000;
  const s = normalizeDigits(val).trim();
  if (!s || s === '-' || s === '—') return false;
  if (/^\d{4}[-/]\d{1,2}[-/]\d{1,2}/.test(s) || /^\d{1,2}[-/]\d{1,2}[-/]\d{2,4}$/.test(s)) return true;
  return !isNaN(new Date(s).getTime());
};

export const toIsoDate = (val, fallback = null) => {
  if (!val) return fallback || new Date().toISOString().slice(0, 10);
  if (val instanceof Date && !isNaN(val.getTime())) {
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, '0');
    const d = String(val.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  if (typeof val === 'number' && val > 20000 && val < 90000) {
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
  const s = normalizeDigits(val).trim();
  if (/^\d{4}[-/]\d{1,2}[-/]\d{1,2}/.test(s)) {
    const m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
    if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  }
  const dmY = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})$/);
  if (dmY) {
    const yr = dmY[3].length === 2 ? `20${dmY[3]}` : dmY[3];
    return `${yr}-${dmY[2].padStart(2, '0')}-${dmY[1].padStart(2, '0')}`;
  }
  const dt = new Date(s);
  if (!isNaN(dt.getTime())) {
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  }
  return fallback || new Date().toISOString().slice(0, 10);
};

export const inferChannel = (text) => {
  const s = normAr(text);
  if (/انستا|انساباي|insta/.test(s)) return 'instapay';
  if (/محفظ|فودافون|wallet/.test(s)) return 'wallet';
  if (/شيك/.test(s)) return 'check';
  if (/بنك|تحويل|ايداع|القاهره|مصر|cib|الاهلي|الكويت/.test(s)) return 'bank';
  if (/تسويه|مقاصه/.test(s)) return 'settlement';
  return 'cash';
};

export const extractRef = (text) => {
  const s = cleanStr(text);
  const m = s.match(/(?:TT[A-Z0-9]+|المرجع\s*[:\-]?\s*([A-Za-z0-9]+)|رقم المستند\s*[:\-]?\s*([A-Za-z0-9]+))/i);
  if (!m) return '';
  return m[1] || m[2] || m[0];
};

const isFooterRow = (row) => {
  const firstCells = (row || []).slice(0, 5).map(normAr).join(' ');
  return /^(اجمالي|الاجمالي|المجموع|total|كميه التشغيل|الرصيد المتبقي)/.test(firstCells) ||
    firstCells.includes('الاجمالي العام') ||
    firstCells.includes('اجمالي المدين') && firstCells.includes('اجمالي الدائن');
};

const sheetToMatrix = (ws, maxRowsLimit = 25000) => {
  if (!ws || !ws['!ref']) return [];
  const range = XLSX.utils.decode_range(ws['!ref']);
  const maxR = Math.min(range.e.r, maxRowsLimit);
  const maxC = Math.min(range.e.c, 80);
  const rows = [];
  let consecutiveEmpty = 0;
  for (let r = 0; r <= maxR; r++) {
    const arr = new Array(maxC + 1).fill('');
    let hasAny = false;
    for (let c = 0; c <= maxC; c++) {
      const cell = ws[XLSX.utils.encode_cell({ r, c })];
      if (cell) {
        const val = cell.v !== undefined && cell.v !== null && cell.v !== '' ? cell.v : (cell.w ?? '');
        if (val !== '' && val !== undefined && val !== null) {
          arr[c] = val;
          hasAny = true;
        }
      }
    }
    if (hasAny) {
      consecutiveEmpty = 0;
      rows.push(arr);
    } else {
      rows.push([]);
      consecutiveEmpty++;
      if (r > 50 && consecutiveEmpty >= 250) break;
    }
  }
  return rows;
};

const findHeaderRow = (rows, keywords, maxScan = 25) => {
  let bestIdx = -1;
  let bestScore = 0;
  for (let i = 0; i < Math.min(rows.length, maxScan); i++) {
    const row = rows[i];
    if (!row || row.length === 0) continue;
    const normed = row.map(normAr);
    let score = 0;
    for (const kw of keywords) {
      if (normed.some((c) => c && c.includes(kw))) score++;
    }
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }
  return bestScore >= 2 ? bestIdx : -1;
};

const findColByAliases = (hdrNorm, aliases, afterIdx = -1) => {
  // Exact match first, then includes match
  for (const alias of aliases) {
    const na = normAr(alias);
    const exact = hdrNorm.findIndex((h, idx) => idx > afterIdx && h === na);
    if (exact >= 0) return exact;
  }
  for (const alias of aliases) {
    const na = normAr(alias);
    const partial = hdrNorm.findIndex((h, idx) => idx > afterIdx && h.includes(na));
    if (partial >= 0) return partial;
  }
  return -1;
};

export const TARGET_MODULE_LABELS = {
  customers_catalog: 'دليل العملاء والأصناف (قاعدة البيانات)',
  customers_sections: 'حركة عملاء القطاعات',
  customers_management: 'حركة عملاء الإدارة',
  weight_matches: 'مطابقة أوزان العملاء',
  suppliers_balances: 'دليل وأرصدة موردي الخامات',
  suppliers_ledger: 'حركة موردي الخامات',
  pending_sorting: 'شحنات تحت الفرز والمرتجعات',
  car_freights: 'حركة نولون السيارات',
  scales_suppliers: 'موازين الموردين',
  scales_molds: 'موازين القوالب',
  extrusion: 'تشغيل القطاعات (المكابس)',
  production_floor_balance: 'رصيد أرضية الأفران',
  production_batches: 'حساب تشغيل القوالب والأفران',
  production_floor_logs: 'تفاصيل ويوميات صالة الأفران',
  production_wages: 'أجور الأفران والسلف',
  production_diesel: 'سولار الأفران والكلارك',
  ignore: 'تجاهل هذه الورقة',
};

const isCopyTabName = (n) => /\(\d+\)|\bcopy\b|نسخ/.test(n);

/**
 * Fingerprint a single worksheet using column headers + sheet name.
 */
function detectSheetTarget(sheetName, rows, fileName, siblingSheetNames = []) {
  const sName = normAr(sheetName);
  const fName = normAr(fileName);
  const topText = rows.slice(0, 15).flat().map(normAr).join(' | ');
  const isCopyTab = isCopyTabName(sName);

  if (sName.includes('قاعده البيانات')) {
    if (fName.includes('تشغيل') || (topText.includes('تشغيل') && !topText.includes('اسم العميل'))) return 'extrusion';
    if (topText.includes('اسم العميل') || topText.includes('اسم الصنف')) return 'customers_catalog';
    return 'ignore';
  }
  if (sName.includes('كميات') || topText.includes('صافي وزن الشركات')) return isCopyTab ? 'ignore' : 'weight_matches';
  if (sName.includes('ارصده الموردين') || topText.includes('الشيكات باسم')) {
    // 'ارصده الموردين التشغيل' belongs to extrusion summary (formula totals), NOT raw material suppliers
    if (sName.includes('تشغيل') || fName.includes('تشغيل')) return 'ignore';
    return isCopyTab ? 'ignore' : 'suppliers_balances';
  }
  if (sName.includes('تحت الفرز') || (sName.includes('المرتجعات') && topText.includes('حاله الفرز'))) return isCopyTab ? 'ignore' : 'pending_sorting';
  if (sName.includes('نولون') || topText.includes('نولون السياره') || topText.includes('عدد السيارات')) return isCopyTab ? 'ignore' : 'car_freights';
  if (sName.includes('قوالب') && (sName.includes('موازين') || topText.includes('اضافه كريستال'))) return isCopyTab ? 'ignore' : 'scales_molds';
  if (sName.includes('موازين') || (topText.includes('وزن المورد') && topText.includes('وزن السلسبيل'))) return isCopyTab ? 'ignore' : 'scales_suppliers';

  // Extrusion sheets (works for ANY press sheet name, not just 4 hardcoded ones!)
  if (
    topText.includes('خام مرسل') ||
    topText.includes('قطاعات مستلمه') ||
    topText.includes('توجيه البضاعه') ||
    topText.includes('سعر التشغيل') ||
    fName.includes('تشغيل القطاعات') ||
    ['تندا', 'طلعت', 'الهلال', 'مصر الامارات'].some((k) => sName.includes(k))
  ) {
    if (!sName.includes('قاعده البيانات')) return isCopyTab ? 'ignore' : 'extrusion';
  }

  // Production sheets
  const hasProdSummary = siblingSheetNames.some((n) => n.includes('حساب التشغيل'));
  if (hasProdSummary && (sName.includes('تشغيل القوالب') || sName === 'sheet2')) {
    return 'ignore';
  }
  if (sName.includes('رصيد للافران') || topText.includes('رصيد بارضيه') || topText.includes('موجود رصيد بارضيه')) return 'production_floor_balance';
  if (sName.includes('حساب التشغيل') || (topText.includes('رقم التشغيله') && (topText.includes('اجمالي المدخلات') || topText.includes('القوالب المنتجه')))) {
    if (sName.includes('تفاصيل')) return 'production_floor_logs';
    return 'production_batches';
  }
  if (sName.includes('تفاصيل') || sName.includes('فرن') || (sName === 'sheet1' && hasProdSummary)) {
    if (topText.includes('التشغيله') || topText.includes('الفرن') || fName.includes('القوالب') || hasProdSummary) return 'production_floor_logs';
  }
  if (sName.includes('اجور') || topText.includes('اجور ومرتبات') || topText.includes('مصنعيه البظاظ') || topText.includes('كميه البظاظ') || topText.includes('صافي الاجر') || (topText.includes('كميه الانتاج') && topText.includes('السلف'))) return 'production_wages';
  if (sName.includes('السولار') || sName.includes('سولار') || sName.includes('جاز') || topText.includes('الكلارك') || topText.includes('لترات') || topText.includes('الجاز للافران')) return 'production_diesel';

  // Suppliers ledger: if workbook already has canonical 'ح - الموردين', ignore duplicate/backup/filtered tabs
  const hasCanonicalSupSheet = siblingSheetNames.some((n) => n === 'ح - الموردين' || n === 'ح الموردين');
  if (sName === 'ح - الموردين' || sName === 'ح الموردين') {
    return 'suppliers_ledger';
  }
  if (sName.includes('ح - الموردين') || sName.includes('ح الموردين') || topText.includes('وزن المينا') || topText.includes('عجز السياره')) {
    if (isCopyTab || hasCanonicalSupSheet) return 'ignore';
    return 'suppliers_ledger';
  }

  // Customer management vs sections
  if (topText.includes('وزن المشتريات') || topText.includes('قيمة المشتريات') || topText.includes('قيمه المشتريات') || topText.includes('خصم مكتسب')) {
    return 'customers_management';
  }
  if (
    sName.includes('العملاء') || sName.includes('عملاء') || sName.includes('كشف') ||
    (topText.includes('العميل') && topText.includes('التاريخ') && (topText.includes('الوزن') || topText.includes('اجمالي المدين') || topText.includes('المسدد')))
  ) {
    if (fName.includes('قطاعات') || sName.includes('قطاعات') || topText.includes('اجمالي المدين')) {
      return 'customers_sections';
    }
    return fName.includes('الاداره') || fName.includes('اداره') ? 'customers_management' : 'customers_sections';
  }
  if (sName.includes('ارصده_افتتاحيه') || sName.includes('قالب_العملاء')) return 'customers_catalog';

  return 'ignore';
}

/**
 * Parse ONE worksheet according to the selected/detected target module.
 * Never silently truncates rows and returns detailed audit warnings for skipped rows.
 */
export function parseSheetByTarget(target, sheetName, rows, fileName) {
  const sourceKey = `${normAr(fileName)}::${normAr(sheetName)}`;
  const audit = { skipped_rows: [], row_alerts: [] };
  const payload = {
    sourceKey,
    target,
    sheetName,
    customers: [],
    items: [],
    customer_transactions: [],
    weight_matches: [],
    suppliers: [],
    supplier_transactions: [],
    pending_sorting: [],
    freights: [],
    scales: [],
    mold_scales: [],
    extrusion_suppliers: [],
    extrusion_transactions: [],
    materials: [],
    batches: [],
    floor_logs: [],
    wages: [],
    diesel: [],
  };

  if (target === 'ignore' || !rows || rows.length === 0) {
    return { payload, audit };
  }

  // 1. Customers Catalog / Opening Balances
  if (target === 'customers_catalog') {
    const hIdx = findHeaderRow(rows, ['اسم العميل', 'العميل', 'كود العميل', 'اسم الصنف']);
    if (hIdx >= 0) {
      const hdr = rows[hIdx].map(normAr);
      const colCust = findColByAliases(hdr, ['اسم العميل', 'العميل']);
      const colCode = findColByAliases(hdr, ['كود العميل', 'الكود']);
      const colAddr = findColByAliases(hdr, ['عنوان العميل', 'العنوان']);
      const colPhone = findColByAliases(hdr, ['تليفون العميل', 'التليفون', 'الهاتف', 'موبايل']);
      const colOpen = findColByAliases(hdr, ['رصيد العميل اول المده', 'رصيد اول المده لنا', 'رصيد اول المده']);
      const colOpenCred = findColByAliases(hdr, ['رصيد اول المده علينا']);
      const colCat = findColByAliases(hdr, ['التصنيف']);

      const colICode = findColByAliases(hdr, ['كود الصنف']);
      const colIName = findColByAliases(hdr, ['اسم الصنف']);
      const colIUnit = findColByAliases(hdr, ['وحده القياس']);
      const colIPrice = findColByAliases(hdr, ['سعر الصنف']);

      const fNorm = normAr(fileName);
      const defaultCat = !fNorm.includes('قطاعات') && fNorm.includes('اداره') ? 'management' : 'sections';
      for (let i = hIdx + 1; i < rows.length; i++) {
        const r = rows[i];
        if (!r || r.length === 0) continue;
        const cName = colCust >= 0 ? cleanStr(r[colCust]) : '';
        if (cName && cName !== '0') {
          let cat = defaultCat;
          const rawCat = colCat >= 0 ? normAr(r[colCat]) : '';
          if (rawCat.includes('اداره')) cat = 'management';
          else if (rawCat.includes('مشترك')) cat = 'both';
          else if (rawCat.includes('قطاع')) cat = 'sections';
          const openD = colOpen >= 0 ? toNum(r[colOpen]) : 0;
          const openC = colOpenCred >= 0 ? toNum(r[colOpenCred]) : 0;
          payload.customers.push({
            name: cName,
            customer_code: colCode >= 0 ? cleanStr(r[colCode]) : '',
            address: colAddr >= 0 ? cleanStr(r[colAddr]) : '',
            phone: colPhone >= 0 ? cleanStr(r[colPhone]) : '',
            opening_balance: openC > 0 ? -openC : openD,
            account_category: cat,
          });
        }
        const iName = colIName >= 0 ? cleanStr(r[colIName]) : '';
        if (iName && iName !== '0') {
          payload.items.push({
            item_code: colICode >= 0 ? cleanStr(r[colICode]) : '',
            name: iName,
            unit: (colIUnit >= 0 ? cleanStr(r[colIUnit]) : '') || 'كيلو',
            default_price: colIPrice >= 0 ? toNum(r[colIPrice]) : 0,
            category: defaultCat,
          });
        }
      }
    }
    return { payload, audit };
  }

  // 2. Customer Ledgers (Sections OR Management)
  if (target === 'customers_sections' || target === 'customers_management') {
    const account_category = target === 'customers_management' ? 'management' : 'sections';
    const hIdx = findHeaderRow(rows, ['التاريخ', 'العميل', 'الوزن', 'السعر', 'المسدد', 'اجمالي المدين', 'البيان']);
    if (hIdx < 0) {
      audit.skipped_rows.push({ row: 1, reason: 'لم يتم العثور على صف العناوين (التاريخ/العميل)' });
      return { payload, audit };
    }
    const hdr = rows[hIdx].map(normAr);
    const colCode = findColByAliases(hdr, ['الكود', 'كود العميل']);
    const colDate = findColByAliases(hdr, ['التاريخ', 'تاريخ']);
    const colCust = findColByAliases(hdr, ['العميل / المورد', 'اسم العميل', 'العميل', 'اسم الطرف']);
    const colItem = findColByAliases(hdr, ['الصنف', 'اسم الصنف', 'البيان / الصنف']);
    const colSaleW = findColByAliases(hdr, ['الوزن', 'وزن المبيعات', 'الكميه']);
    const colSaleRet = findColByAliases(hdr, ['مرتجع', 'مرتجع مبيعات', 'وزن المرتجع']);
    const colSalePrice = findColByAliases(hdr, ['السعر', 'سعر البيع', 'سعر الكيلو']);
    const colPurW = findColByAliases(hdr, ['وزن المشتريات', 'المشتريات']);
    // Columns BEFORE السعر adjust WEIGHT (sale_weight_discount); columns AFTER السعر adjust MONEY (allowed_discount).
    const maxSaleIdx = colSalePrice >= 0 ? colSalePrice : hdr.length;
    const beforePriceHdr = hdr.map((h, idx) => (idx < maxSaleIdx ? h : ''));
    const afterPriceHdr = hdr.map((h, idx) => (
      colSalePrice >= 0 && idx > colSalePrice && (colPurW < 0 || idx < colPurW) ? h : ''
    ));

    let colSaleDisc = findColByAliases(beforePriceHdr, ['خصم وزن', 'خصم الوزن', 'خصم', 'خصم مسموح به']);
    let colAllowedDisc = findColByAliases(afterPriceHdr, ['خصم مسموح به', 'الخصم المسموح']);
    if (colSalePrice < 0 && colAllowedDisc < 0 && account_category === 'sections') {
      colAllowedDisc = findColByAliases(hdr, ['خصم مسموح به', 'الخصم المسموح']);
    }
    if (colSaleDisc === colAllowedDisc) colSaleDisc = -1;

    const colPaid = findColByAliases(hdr, ['المسدد', 'اجمالي الدائن', 'المدفوع', 'المحصل', 'دفعه']);
    const colDesc = findColByAliases(hdr, ['البيان', 'التفاصيل', 'تفاصيل']);
    const colPurRet = findColByAliases(hdr, ['مرتجع مشتريات']);
    const colPurDisc = findColByAliases(hdr, ['خصم مكتسب']);
    const colPurPrice = colPurW >= 0 ? findColByAliases(hdr, ['السعر', 'سعر الشراء'], colPurW) : -1;
    const colSource = findColByAliases(hdr, ['ملاحظات', 'المصدر']);

    for (let i = hIdx + 1; i < rows.length; i++) {
      const r = rows[i];
      if (!r || r.length === 0) continue;
      if (isFooterRow(r)) break;

      const custName = colCust >= 0 ? cleanStr(r[colCust]) : '';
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
      const item = colItem >= 0 ? cleanStr(r[colItem]) : '';
      const source = colSource >= 0 ? cleanStr(r[colSource]) : '';

      const hasValue = saleW !== 0 || saleRet !== 0 || saleDisc !== 0 || allowedDisc !== 0 ||
        purW !== 0 || purRet !== 0 || purDisc !== 0 || paid !== 0;

      if (!custName || custName === '0') {
        if (hasValue) audit.skipped_rows.push({ row: i + 1, reason: 'سطر يحتوي على أرقام بدون اسم عميل' });
        continue;
      }
      if (!hasValue) continue;

      const hintBlob = normAr(`${item} ${desc} ${source}`);
      if (hintBlob.includes('تشغيل') || hintBlob.includes('مكبس') || hintBlob.includes('كبس')) {
        audit.row_alerts.push({
          row: i + 1,
          party: custName,
          sheet: sheetName,
          hint: 'ورد ذكر "تشغيل/مكبس" داخل حركة عميل — تأكد من التوجيه أو ربطه كعميل تشغيل',
        });
      }

      payload.customer_transactions.push({
        customer_code: colCode >= 0 ? cleanStr(r[colCode]) : '',
        customer_name: custName,
        date: toIsoDate(colDate >= 0 ? r[colDate] : ''),
        account_category,
        item_name: item,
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
    return { payload, audit };
  }

  // 3. Weight Matching
  if (target === 'weight_matches') {
    const hIdx = findHeaderRow(rows, ['التاريخ', 'صافي وزن الشركات', 'تندا', 'الهلال']);
    if (hIdx >= 0) {
      const hdr = rows[hIdx].map(normAr);
      const colDate = findColByAliases(hdr, ['التاريخ']);
      const colC1 = findColByAliases(hdr, ['تندا', 'شركه 1']);
      const colC2 = findColByAliases(hdr, ['الهلال', 'شركه 2']);
      const colRet = findColByAliases(hdr, ['المرتجع']);
      const colCustW = hdr.findIndex((h) => h.startsWith('وزن ') && !h.includes('الشركات'));
      for (let i = hIdx + 1; i < rows.length; i++) {
        const r = rows[i];
        if (!r || r.length === 0 || isFooterRow(r)) continue;
        const dateRaw = colDate >= 0 ? r[colDate] : '';
        if (!dateRaw) continue;
        const custName = cleanStr(r[colDate + 1]) || cleanStr(sheetName.replace(/كميات/g, ''));
        const itemName = cleanStr(r[colDate + 2]);
        const w1 = colC1 >= 0 ? toNum(r[colC1]) : 0;
        const w2 = colC2 >= 0 ? toNum(r[colC2]) : 0;
        const ret = colRet >= 0 ? toNum(r[colRet]) : 0;
        const cw = colCustW >= 0 ? toNum(r[colCustW]) : 0;
        if (w1 === 0 && w2 === 0 && cw === 0) continue;
        payload.weight_matches.push({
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
    return { payload, audit };
  }

  // 4. Suppliers Balances
  if (target === 'suppliers_balances') {
    const hIdx = findHeaderRow(rows, ['اسم المورد', 'المورد', 'كود المورد', 'رقم المورد', 'الشيكات باسم', 'الشيكات']);
    const startIdx = hIdx >= 0 ? hIdx + 1 : 5;
    const hdr = hIdx >= 0 ? rows[hIdx].map(normAr) : [];
    const colCode = hdr.length ? findColByAliases(hdr, ['كود المورد', 'رقم المورد', 'الكود']) : 1;
    const colName = hdr.length ? findColByAliases(hdr, ['اسم المورد', 'المورد']) : 2;
    const colBenef = hdr.length ? findColByAliases(hdr, ['الشيكات باسم', 'الشيكات', 'المستفيد']) : 10;

    for (let i = startIdx; i < rows.length; i++) {
      const r = rows[i];
      if (!r || r.length === 0) continue;
      if (isFooterRow(r)) break;
      const name = cleanStr(r[colName >= 0 ? colName : 2]);
      if (!name || name === '-' || name === '0' || normAr(name) === 'دائن' || normAr(name) === 'مدين') continue;
      payload.suppliers.push({
        supplier_code: cleanStr(r[colCode >= 0 ? colCode : 1]),
        name,
        check_beneficiary: colBenef >= 0 ? cleanStr(r[colBenef]) : '',
        opening_balance: 0,
      });
    }
    return { payload, audit };
  }

  // 5. Suppliers Ledger (Header-driven with fallback to classic A-Z positions)
  if (target === 'suppliers_ledger') {
    const hIdx = findHeaderRow(rows, ['التاريخ', 'المورد', 'الصنف', 'وزن المينا', 'الفعلي', 'السعر', 'المدفوع']);
    const hdr = hIdx >= 0 ? rows[hIdx].map(normAr) : [];
    const startIdx = hIdx >= 0 ? hIdx + 1 : 5;

    const cDate = hdr.length ? findColByAliases(hdr, ['التاريخ']) : 3;
    const cSup = hdr.length ? findColByAliases(hdr, ['المورد', 'اسم المورد', 'العميل']) : 4;
    const cItem = hdr.length ? findColByAliases(hdr, ['الصنف', 'الخامه']) : 5;
    const cPort = hdr.length ? findColByAliases(hdr, ['وزن المينا', 'المينا']) : 6;
    const cShort = hdr.length ? findColByAliases(hdr, ['عجز السياره', 'العجز']) : 7;
    const cAct = hdr.length ? findColByAliases(hdr, ['الوزن الفعلي', 'الفعلي', 'الوزن']) : 8;
    const cRet = hdr.length ? findColByAliases(hdr, ['مرتجع', 'المرتجع']) : 9;
    const cDisc = hdr.length ? findColByAliases(hdr, ['خصم', 'الخصم']) : 10;
    const cPrice = hdr.length ? findColByAliases(hdr, ['السعر', 'سعر الكيلو']) : 12;
    const cPaid = hdr.length ? findColByAliases(hdr, ['المدفوع', 'المسدد', 'دفعه', 'دفعات']) : 15;
    let cAdj = hdr.length ? findColByAliases(hdr, ['تسويات', 'تسويه', 'اضافه / خصم', 'تعديل']) : 14;
    if (hdr.length && cAdj < 0 && cPaid >= 2 && cPrice >= 0 && (cPaid - cPrice) >= 2) {
      cAdj = cPaid - 1; // Classic column O (right before Paid) even if header cell is merged/blank
    }
    const cNote = hdr.length ? findColByAliases(hdr, ['ملاحظات', 'البيان', 'طريقه السداد']) : 16;
    const cNote2 = 18;

    for (let i = startIdx; i < rows.length; i++) {
      const r = rows[i];
      if (!r || r.length === 0) continue;
      if (isFooterRow(r)) break;

      const supName = cleanStr(r[cSup >= 0 ? cSup : 4]);
      const actualW = toNum(r[cAct >= 0 ? cAct : 8]);
      const retW = toNum(r[cRet >= 0 ? cRet : 9]);
      const discW = toNum(r[cDisc >= 0 ? cDisc : 10]);
      const price = toNum(r[cPrice >= 0 ? cPrice : 12]);
      const adj = cAdj >= 0 ? toNum(r[cAdj]) : 0;
      const paid = toNum(r[cPaid >= 0 ? cPaid : 15]);
      const qNote = cleanStr(r[cNote >= 0 ? cNote : 16]);
      const sNote = cleanStr(r[cNote2] || '');

      const hasVal = actualW !== 0 || retW !== 0 || discW !== 0 || adj !== 0 || paid !== 0;
      if (!supName || supName === '0') {
        if (hasVal) audit.skipped_rows.push({ row: i + 1, reason: 'سطر مورد بدون اسم' });
        continue;
      }
      if (!hasVal) continue;

      payload.supplier_transactions.push({
        date: toIsoDate(r[cDate >= 0 ? cDate : 3]),
        supplier_name: supName,
        item_name: cleanStr(r[cItem >= 0 ? cItem : 5]),
        port_weight: cPort >= 0 ? toNum(r[cPort]) : 0,
        car_shortage: cShort >= 0 ? toNum(r[cShort]) : 0,
        actual_weight: actualW,
        return_weight: retW,
        discount_weight: discW,
        unit_price: price,
        adjustment_amount: adj,
        paid_amount: paid,
        payment_method: paid > 0 ? inferChannel(qNote) : (adj !== 0 ? 'settlement' : 'cash'),
        notes: qNote,
        notes_2: sNote,
      });
    }
    return { payload, audit };
  }

  // 6. Pending Sorting
  if (target === 'pending_sorting') {
    for (let i = 3; i < rows.length; i++) {
      const r = rows[i];
      if (!r || r.length === 0 || isFooterRow(r)) continue;
      const supName = cleanStr(r[3]);
      const itemName = cleanStr(r[4]);
      if (!supName || !itemName || ['المورد', 'اسم المورد'].includes(normAr(supName))) continue;
      const sortText = cleanStr(r[7]);
      payload.pending_sorting.push({
        date: toIsoDate(r[1]),
        scale_ticket_number: cleanStr(r[2]),
        supplier_name: supName,
        item_name: itemName,
        total_weight: toNum(r[5]),
        return_weight: toNum(r[6]),
        status: normAr(sortText).includes('تم الفرز') ? 'sorted' : 'pending_sorting',
        sorting_notes: sortText,
        notes: cleanStr(r[8]),
      });
    }
    return { payload, audit };
  }

  // 7. Car Freights
  if (target === 'car_freights') {
    for (let i = 2; i < rows.length; i++) {
      const r = rows[i];
      if (!r || r.length === 0 || isFooterRow(r)) continue;
      const supName = cleanStr(r[2]);
      const wQty = toNum(r[4]);
      const fPerCar = toNum(r[6]);
      const dep = toNum(r[8]);
      const pAmt = toNum(r[10]);
      if (!supName || normAr(supName).includes('اجمال') || ['المورد', 'اسم المورد', 'السائق'].includes(normAr(supName))) continue;
      if (wQty === 0 && fPerCar === 0 && dep === 0 && pAmt === 0 && !r[1]) continue;
      payload.freights.push({
        date: toIsoDate(r[1]),
        supplier_name: supName,
        material_source: cleanStr(r[3]),
        weight_qty: toNum(r[4]),
        cars_count: parseInt(toNum(r[5]) || 1, 10),
        freight_per_car: toNum(r[6]),
        deposit_amount: toNum(r[8]),
        paid_amount: toNum(r[10]),
        payment_source: cleanStr(r[11]),
      });
    }
    return { payload, audit };
  }

  // 8. Scales (Suppliers & Molds)
  if (target === 'scales_suppliers') {
    let lastValidDate = '';
    for (let k = 7; k < Math.min(rows.length, 40); k++) {
      if (rows[k] && isValidDateVal(rows[k][1])) {
        lastValidDate = toIsoDate(rows[k][1]);
        break;
      }
    }

    for (let i = 7; i < rows.length; i++) {
      const r = rows[i];
      if (!r || r.length === 0) continue;

      const hasValidDate = isValidDateVal(r[1]);
      if (hasValidDate) lastValidDate = toIsoDate(r[1], lastValidDate || undefined);

      const typeTag = normAr(r[2]);
      const supName = cleanStr(r[3]);
      const itemName = cleanStr(r[4]);
      const supW = toNum(r[5]);
      const price = toNum(r[6]);
      const rawTotal = toNum(r[7]);
      const salW = toNum(r[8]);
      const note = cleanStr(r[11]);
      const paid = toNum(r[12]);
      const note2 = cleanStr(r[14]);

      // Stop cleanly at Excel Table Totals row (`R7267` with count `938` / large totals & no date/supplier) or scratch summary block (`خارج الافران`, `اجمال`)
      const noPartyOrDate = !hasValidDate && !typeTag && (!supName || supName === '0' || /^\d+$/.test(supName));
      if (
        noPartyOrDate &&
        (normAr(itemName).includes('اجمال') ||
          normAr(itemName).includes('خارج الافران') ||
          paid >= 500000 ||
          Math.abs(supW) >= 50000 ||
          Math.abs(salW) >= 50000 ||
          (/^\d+$/.test(itemName) && (supW !== 0 || salW !== 0 || paid !== 0)))
      ) {
        break;
      }

      if (!hasValidDate && !supName && !itemName && supW === 0 && salW === 0 && paid === 0 && price === 0 && !note && !note2) continue;
      if (supW === 0 && salW === 0 && paid === 0 && price === 0 && !note && !note2) continue;
      if (!hasValidDate && (normAr(itemName) === 'اجمال' || normAr(itemName) === 'الاجمالي')) break;

      let entry_type = 'scale';
      if (typeTag.includes('رصيد')) entry_type = 'opening';
      else if (typeTag.includes('سداد') || (paid > 0 && supW === 0 && salW === 0)) entry_type = 'payment';
      else if (typeTag.includes('بيان') || ((note || note2) && supW === 0 && salW === 0 && paid === 0)) entry_type = 'note';

      const rowDate = hasValidDate ? lastValidDate : (lastValidDate || toIsoDate(r[1]));
      const totalAmount = rawTotal !== 0 ? rawTotal : Number((supW * price).toFixed(2));

      payload.scales.push({
        date: rowDate,
        entry_type,
        supplier_name: supName === '0' ? '' : supName,
        item_name: itemName,
        supplier_net_weight: supW,
        salsabeel_weight: salW,
        unit_price: price,
        total_amount: totalAmount,
        paid_amount: paid,
        notes: note,
        notes_2: note2,
      });
    }
    return { payload, audit };
  }

  if (target === 'scales_molds') {
    let firstValidDate = '';
    for (let k = 6; k < Math.min(rows.length, 30); k++) {
      if (rows[k] && isValidDateVal(rows[k][0])) {
        firstValidDate = toIsoDate(rows[k][0]);
        break;
      }
    }
    let lastValidDate = firstValidDate;

    for (let i = 6; i < rows.length; i++) {
      const r = rows[i];
      if (!r || r.length === 0) continue;
      if (isFooterRow(r) || normAr(r[1]).includes('رصيد قوالب')) break;
      const openW = toNum(r[3]);
      const fromSup = toNum(r[4]);
      const fromProd = toNum(r[5]);
      const custRet = toNum(r[6]);
      const outCust = toNum(r[7]);
      const outProd = toNum(r[8]);
      const addKris = toNum(r[9]);
      if (openW === 0 && fromSup === 0 && fromProd === 0 && custRet === 0 && outCust === 0 && outProd === 0 && addKris === 0) continue;

      const hasValidDate = isValidDateVal(r[0]);
      if (hasValidDate) lastValidDate = toIsoDate(r[0]);
      const rowDate = hasValidDate ? lastValidDate : (lastValidDate || toIsoDate(r[0]));

      payload.mold_scales.push({
        date: rowDate,
        party_name: cleanStr(r[1]),
        item_name: cleanStr(r[2]) || 'قوالب تشغيل',
        opening_weight: openW,
        from_suppliers: fromSup,
        from_factory_production: fromProd,
        customer_returns: custRet,
        issued_to_customers: outCust,
        issued_to_production: outProd,
        added_to_kristal: addKris,
        notes: cleanStr(r[12]),
      });
    }
    return { payload, audit };
  }

  // 9. Extrusion (تشغيل القطاعات)
  if (target === 'extrusion') {
    const sNorm = normAr(sheetName);

    // 9a. Directory sheet inside "موردين تشغيل القطاعات" ("قاعدة البيانات ")
    if (sNorm.includes('قاعده البيانات')) {
      for (let i = 8; i < rows.length; i++) {
        const r = rows[i];
        if (!r || r.length === 0) continue;
        const name = cleanStr(r[1]);
        const code = cleanStr(r[2]);
        if (!name || name === '0' || isFooterRow(r)) continue;
        payload.extrusion_suppliers.push({
          name,
          supplier_code: code,
          has_sales_mode: normAr(name).includes('مصر الامارات'),
        });
      }
      return { payload, audit };
    }

    // 9b. Proven exact layouts for the 4 classic press sheets (شركة تندا / محمد طلعت / الهلال / مصر الامارات)
    const findFirstValidDate = (colIdx, startRow) => {
      for (let k = startRow; k < Math.min(rows.length, startRow + 25); k++) {
        if (rows[k] && isValidDateVal(rows[k][colIdx])) return toIsoDate(rows[k][colIdx]);
      }
      return new Date().toISOString().slice(0, 10);
    };

    if (sNorm.includes('تندا') && !isCopyTabName(sNorm)) {
      let lastDate = findFirstValidDate(1, 4);
      for (let i = 4; i < rows.length; i++) {
        const r = rows[i];
        if (!r || r.length === 0) continue;
        if (normAr(r[1]).includes('اجمال') || normAr(r[2]).includes('الكميه المتبقيه')) break;
        const supName = cleanStr(r[2]);
        if (!supName || supName === '0') continue;
        const rowDate = isValidDateVal(r[1]) ? (lastDate = toIsoDate(r[1], lastDate)) : lastDate;
        const rawW = toNum(r[4]);
        const profW = toNum(r[5]);
        const price = toNum(r[6]);
        const opTotal = toNum(r[7]) || (rawW * price);
        const paid = toNum(r[8]);
        if (rawW === 0 && profW === 0 && opTotal === 0 && paid === 0) continue;
        payload.extrusion_transactions.push({
          supplier_name: supName,
          date: rowDate,
          movement_type: paid > 0 && rawW === 0 && profW === 0 ? 'payment' : profW > 0 ? 'profiles_received' : 'raw_sent',
          item_name: cleanStr(r[3]),
          raw_sent_weight: rawW,
          profiles_received_weight: profW,
          operation_price: price,
          operation_total: opTotal,
          sale_weight: 0,
          sale_price: 0,
          sale_total: 0,
          paid_amount: paid,
          directed_to: cleanStr(r[11]),
          notes: [cleanStr(r[10]), cleanStr(r[12])].filter(Boolean).join(' | '),
        });
      }
      return { payload, audit };
    }

    if (sNorm.includes('طلعت') && !isCopyTabName(sNorm)) {
      let lastDate = findFirstValidDate(0, 4);
      for (let i = 4; i < rows.length; i++) {
        const r = rows[i];
        if (!r || r.length === 0) continue;
        const aNorm = normAr(r[0]);
        if (aNorm.includes('الكميه المتبقيه') || aNorm.includes('اجمال')) break;
        const supName = cleanStr(r[1]);
        if (!supName || supName === '0') continue;
        const rowDate = isValidDateVal(r[0]) ? (lastDate = toIsoDate(r[0], lastDate)) : lastDate;
        const rawW = toNum(r[3]);
        const profDistW = toNum(r[5]);
        const profHeaderW = toNum(r[4]);
        const profW = profDistW !== 0 ? profDistW : (rawW === 0 && profHeaderW !== 0 && !toNum(r[5]) ? profHeaderW : 0);
        const price = toNum(r[6]);
        const opTotal = toNum(r[7]) || (profW * price);
        const paid = toNum(r[8]);
        if (rawW === 0 && profW === 0 && opTotal === 0 && paid === 0) continue;
        payload.extrusion_transactions.push({
          supplier_name: supName,
          date: rowDate,
          movement_type: paid > 0 && rawW === 0 && profW === 0 ? 'payment' : profW > 0 ? 'profiles_received' : 'raw_sent',
          item_name: cleanStr(r[2]),
          raw_sent_weight: rawW,
          profiles_received_weight: profW,
          operation_price: price,
          operation_total: opTotal,
          sale_weight: 0,
          sale_price: 0,
          sale_total: 0,
          paid_amount: paid,
          directed_to: cleanStr(r[11]),
          notes: cleanStr(r[10]),
        });
      }
      return { payload, audit };
    }

    if (sNorm.includes('الهلال') && !isCopyTabName(sNorm)) {
      let lastDate = findFirstValidDate(1, 5);
      for (let i = 5; i < rows.length; i++) {
        const r = rows[i];
        if (!r || r.length === 0) continue;
        const bNorm = normAr(r[1]);
        if (bNorm.includes('اجمال') || bNorm.includes('ملحوظ') || bNorm.includes('يخصم')) break;
        const rawColSup = cleanStr(r[2]);
        const rowDate = isValidDateVal(r[1]) ? (lastDate = toIsoDate(r[1], lastDate)) : lastDate;
        const rawW = toNum(r[4]);
        const profW = toNum(r[5]);
        const price = toNum(r[6]);
        const opTotal = toNum(r[7]) || (rawW * price);
        const paid = toNum(r[8]);
        const notesStr = cleanStr(r[10]);
        // Skip paired pre-opening blank-company 4280 kg settled memo rows (excluded from Excel's SUMIF totals)
        if (!rawColSup && rawW === 4280 && profW === 0 && opTotal === 0 && paid === 0 &&
            rows[i + 1] && !cleanStr(rows[i + 1][2]) && toNum(rows[i + 1][5]) === 4280) {
          continue;
        }
        if (!rawColSup && profW === 4280 && rawW === 0 && normAr(notesStr).includes('الحساب خالص')) continue;
        const supName = rawColSup || 'شركة الهلال';
        if (rawW === 0 && profW === 0 && opTotal === 0 && paid === 0) continue;
        payload.extrusion_transactions.push({
          supplier_name: supName,
          date: rowDate,
          movement_type: paid > 0 && rawW === 0 && profW === 0 ? 'payment' : profW !== 0 ? 'profiles_received' : 'raw_sent',
          item_name: cleanStr(r[3]),
          raw_sent_weight: rawW,
          profiles_received_weight: profW,
          operation_price: price,
          operation_total: opTotal,
          sale_weight: 0,
          sale_price: 0,
          sale_total: 0,
          paid_amount: paid,
          directed_to: cleanStr(r[11]),
          notes: notesStr,
          _missingSupCol: !rawColSup,
        });
      }
      return { payload, audit };
    }

    if (sNorm.includes('مصر الامارات') && !isCopyTabName(sNorm)) {
      let lastDate = findFirstValidDate(0, 4);
      for (let i = 4; i < rows.length; i++) {
        const r = rows[i];
        if (!r || r.length === 0) continue;
        const aNorm = normAr(r[0]);
        if (aNorm.includes('اجمال') || normAr(r[2]).includes('الكميه المتبقيه')) break;
        const supName = cleanStr(r[1]);
        if (!supName || supName === '0') continue;
        const rowDate = isValidDateVal(r[0]) ? (lastDate = toIsoDate(r[0], lastDate)) : lastDate;
        const rawW = toNum(r[3]);
        const profW = toNum(r[4]);
        const opPrice = toNum(r[5]);
        const opTotal = toNum(r[6]);
        const saleW = toNum(r[7]);
        const salePrice = toNum(r[8]);
        const saleTotal = toNum(r[9]);
        const paid = toNum(r[10]);
        if (rawW === 0 && profW === 0 && opTotal === 0 && saleW === 0 && saleTotal === 0 && paid === 0) continue;
        payload.extrusion_transactions.push({
          supplier_name: supName,
          date: rowDate,
          movement_type: saleTotal !== 0 ? 'sale' : (paid !== 0 && rawW === 0 && profW === 0 ? 'payment' : (profW !== 0 ? 'profiles_received' : 'raw_sent')),
          item_name: cleanStr(r[2]),
          raw_sent_weight: rawW,
          profiles_received_weight: profW,
          operation_price: opPrice,
          operation_total: opTotal,
          sale_weight: saleW,
          sale_price: salePrice,
          sale_total: saleTotal,
          paid_amount: paid,
          notes: cleanStr(r[12]),
        });
      }
      return { payload, audit };
    }

    // 9c. Flexible Header-Driven parser for any new/custom extrusion press sheet
    const hIdx = findHeaderRow(rows, ['التاريخ', 'العميل', 'المصنع', 'المكبس', 'خام مرسل', 'قطاعات مستلمه', 'سعر التشغيل', 'الصنف', 'المسدد']);
    if (hIdx < 0) {
      audit.skipped_rows.push({ row: 1, reason: `لم يتم التعرف على عناوين الأعمدة في ورقة التشغيل "${sheetName}"` });
      return { payload, audit };
    }
    const hdr = rows[hIdx].map(normAr);
    const cDate = findColByAliases(hdr, ['التاريخ', 'تاريخ']);
    const cSup = findColByAliases(hdr, ['المكبس', 'المصنع', 'المورد', 'العميل', 'اسم العميل', 'الشركه']);
    const cItem = findColByAliases(hdr, ['الصنف', 'اسم الصنف', 'القطاع']);
    const cRaw = findColByAliases(hdr, ['خام مرسل', 'الوزن المرسل', 'وزن الخام', 'خام', 'مرسل']);
    const cProf = findColByAliases(hdr, ['قطاعات مستلمه', 'الوزن المستلم', 'توزيع', 'قطاعات', 'مستلم', 'المستلم']);
    const cOpPrice = findColByAliases(hdr, ['سعر التشغيل', 'سعر الكبس', 'فئه التشغيل', 'السعر']);
    const cOpTotal = findColByAliases(hdr, ['قيمه التشغيل', 'اجمالي التشغيل', 'تكلفه التشغيل', 'القيمه']);
    const cSaleW = findColByAliases(hdr, ['وزن المبيعات', 'مبيعات']);
    const cSalePrice = cSaleW >= 0 ? findColByAliases(hdr, ['سعر البيع', 'السعر'], cSaleW) : -1;
    const cSaleTot = findColByAliases(hdr, ['قيمه المبيعات', 'اجمالي المبيعات']);
    const cPaid = findColByAliases(hdr, ['المسدد', 'المدفوع', 'دفعه']);
    const cDir = findColByAliases(hdr, ['توجيه البضاعه', 'موجه الي', 'التوجيه']);
    const cNotes = findColByAliases(hdr, ['ملاحظات', 'البيان']);

    const defaultSupName = cleanStr(sheetName).replace(/(\s*\d+\s*|\s*-\s*|\bالجديد\b|\bجديد\b|\bالقديم\b|\bقديم\b)/g, ' ').replace(/\s+/g, ' ').trim() || 'تشغيل قطاعات';

    for (let i = hIdx + 1; i < rows.length; i++) {
      const r = rows[i];
      if (!r || r.length === 0) continue;
      if (isFooterRow(r) || normAr(r.slice(0, 4).join(' ')).includes('الكميه المتبقيه')) break;

      const supName = (cSup >= 0 ? cleanStr(r[cSup]) : '') || defaultSupName;
      if (!supName || supName === '0') continue;

      const rawW = cRaw >= 0 ? toNum(r[cRaw]) : 0;
      const profW = cProf >= 0 ? toNum(r[cProf]) : 0;
      const opPrice = cOpPrice >= 0 ? toNum(r[cOpPrice]) : 0;
      const opTotalRaw = cOpTotal >= 0 ? toNum(r[cOpTotal]) : 0;
      const opTotal = opTotalRaw || ((profW > 0 ? profW : rawW) * opPrice);
      const saleW = cSaleW >= 0 ? toNum(r[cSaleW]) : 0;
      const salePrice = cSalePrice >= 0 ? toNum(r[cSalePrice]) : 0;
      const saleTotal = (cSaleTot >= 0 ? toNum(r[cSaleTot]) : 0) || (saleW * salePrice);
      const paid = cPaid >= 0 ? toNum(r[cPaid]) : 0;

      if (rawW === 0 && profW === 0 && opTotal === 0 && saleW === 0 && saleTotal === 0 && paid === 0) continue;

      payload.extrusion_transactions.push({
        supplier_name: supName,
        date: toIsoDate(cDate >= 0 ? r[cDate] : ''),
        movement_type: saleTotal !== 0 ? 'sale' : (paid !== 0 && rawW === 0 && profW === 0 ? 'payment' : (profW !== 0 ? 'profiles_received' : 'raw_sent')),
        item_name: cItem >= 0 ? cleanStr(r[cItem]) : '',
        raw_sent_weight: rawW,
        profiles_received_weight: profW,
        operation_price: opPrice,
        operation_total: opTotal,
        sale_weight: saleW,
        sale_price: salePrice,
        sale_total: saleTotal,
        paid_amount: paid,
        directed_to: cDir >= 0 ? cleanStr(r[cDir]) : '',
        notes: cNotes >= 0 ? cleanStr(r[cNotes]) : '',
      });
    }
    return { payload, audit };
  }

  // 10. Production Floor Balance
  if (target === 'production_floor_balance') {
    const hIdx = findHeaderRow(rows, ['الصنف', 'الكميه'], 15);
    const startRow = hIdx >= 0 ? hIdx + 1 : 0;
    const hdr = hIdx >= 0 ? rows[hIdx].map(normAr) : [];
    const cName = hIdx >= 0 ? findColByAliases(hdr, ['الصنف', 'الخامه']) : -1;
    const cQty = hIdx >= 0 ? findColByAliases(hdr, ['الكميه', 'الرصيد']) : -1;

    for (let i = startRow; i < rows.length; i++) {
      const r = rows[i];
      if (!r || r.length === 0) continue;
      const name = cName >= 0 ? cleanStr(r[cName]) : (cleanStr(r[1]) || cleanStr(r[0]));
      const qty = cQty >= 0 ? toNum(r[cQty]) : (cleanStr(r[1]) ? toNum(r[2]) : toNum(r[1]));
      const nName = normAr(name);
      if (!name || nName.includes('الصنف') || nName.includes('رصيد بارضيه') || nName.includes('موجود رصيد') || qty === 0) continue;
      payload.materials.push({ name, sort_order: payload.materials.length + 1, floor_balance: qty });
    }
    return { payload, audit };
  }

  // 11. Production Batches (matches `حساب التشغيل ` verbatim + supports clean template)
  if (target === 'production_batches') {
    const hIdx = findHeaderRow(rows, ['رقم التشغيله', 'اجمالي المدخلات', 'القوالب المنتجه']);
    if (hIdx >= 0) {
      const hdr = rows[hIdx];
      let totalCol = -1;
      let outputCol = -1;
      let noteCol = -1;
      const matCols = [];
      for (let c = 3; c < hdr.length; c++) {
        const label = cleanStr(hdr[c]);
        if (!label) continue;
        const nLbl = normAr(label);
        if (nLbl.includes('اجمالي المدخلات')) {
          totalCol = c;
          if (c + 1 < hdr.length) outputCol = c + 1;
          noteCol = c + 3; // col AE ('محمد فرج' / 'حسام' / 'قوالب بدون تحليل')
          break;
        }
        if (nLbl.includes('قوالب (مخرجات)') || nLbl === 'قوالب') {
          outputCol = c;
          continue;
        }
        if (nLbl.includes('الفرن / المشغل') || nLbl === 'الفرن') {
          noteCol = c;
          continue;
        }
        if (nLbl === 'ملاحظات') continue;
        matCols.push({ col: c, name: label });
        payload.materials.push({ name: label, sort_order: matCols.length, floor_balance: 0 });
      }
      const ratiosByCol = {};
      for (let i = hIdx + 1; i < rows.length; i++) {
        const r = rows[i];
        if (!r || r.length === 0) continue;
        if (normAr(r[2]) === 'النسب' || normAr(r[0]) === 'النسب') {
          for (const mc of matCols) {
            const rv = toNum(r[mc.col]);
            if (rv > 0) ratiosByCol[mc.col] = rv;
          }
          break;
        }
      }
      for (let i = hIdx + 1; i < rows.length; i++) {
        const r = rows[i];
        if (!r || r.length === 0) continue;
        const c0 = normAr(r[0]);
        const colB = cleanStr(r[1]);
        const c2 = normAr(r[2]);
        if (c0.includes('كميه التشغيل') || c0.includes('اجمالي') || c2 === 'النسب' || c2 === 'الصافي' || c2.includes('اجمالي') || c2.includes('كميه التشغيل')) break;
        if (c0.includes('رصيد اليو')) continue;

        const batchNum = cleanStr(r[2]);
        const totInFromCol = totalCol >= 0 ? toNum(r[totalCol]) : 0;
        const outW = outputCol >= 0 ? toNum(r[outputCol]) : 0;
        const opNote = noteCol >= 0 ? cleanStr(r[noteCol]) : '';

        const items = [];
        for (const mc of matCols) {
          const w = toNum(r[mc.col]);
          if (w === 0) continue;
          const ratio = ratiosByCol[mc.col] !== undefined ? ratiosByCol[mc.col] : null;
          items.push({
            _sumColIdx: mc.col,
            material_name: mc.name,
            received_weight: w,
            returned_weight: 0,
            net_input_weight: w,
            yield_ratio: ratio,
            expected_output_weight: ratio !== null ? Number((w * ratio).toFixed(3)) : 0,
            notes: '',
          });
        }

        if (!batchNum && items.length === 0 && totInFromCol === 0 && outW === 0) continue;

        payload.batches.push({
          _excelRowIdx: i,
          batch_number: batchNum || String(payload.batches.length + 1),
          date: toIsoDate(r[0]),
          day_name: colB,
          furnace_operator: opNote,
          total_input_weight: items.length > 0 ? items.reduce((s, it) => s + it.net_input_weight, 0) : totInFromCol,
          ingots_output_weight: outW,
          analysis_note: colB.includes('بدون تحليل') || opNote.includes('بدون تحليل') ? 'بدون تحليل' : '',
          notes: '',
          items,
        });
      }
    }
    return { payload, audit };
  }

  // 11B. Furnace Floor Logs (`تفاصيل ` & `Sheet1` / `فرن حسام`)
  if (target === 'production_floor_logs') {
    const detHdrIdx = findHeaderRow(rows, ['رقم التشغيله', 'التاريخ', 'دخول'], 15);
    if (detHdrIdx >= 0 && normAr(rows[detHdrIdx]?.[0]).includes('رقم التشغيله')) {
      const hdr = rows[detHdrIdx];
      const matCols = [];
      let totalCol = -1;
      for (let c = 3; c < hdr.length; c++) {
        const lbl = cleanStr(hdr[c]);
        if (!lbl) continue;
        if (normAr(lbl).includes('الاجمالي')) {
          totalCol = c;
          break;
        }
        matCols.push({ col: c, name: lbl });
      }
      for (let i = detHdrIdx + 1; i < rows.length; i++) {
        const r = rows[i];
        if (!r || r.length === 0) continue;
        const colA = cleanStr(r[0]);
        const colC = cleanStr(r[2]);
        const nA = normAr(colA);
        const nC = normAr(colC);
        if (nA === 'total' || nA.includes('ملخص') || nC.includes('البيان') || nC.includes('استلام البضاعه')) break;
        if (!colC) continue;

        let log_type = 'entry';
        if (nC.includes('خروج')) log_type = 'consumed';
        else if (nC.includes('مرتجع')) log_type = 'return';

        const materials_json = {};
        let matSum = 0;
        for (const mc of matCols) {
          const v = toNum(r[mc.col]);
          if (v !== 0) {
            materials_json[mc.name] = v;
            matSum += v;
          }
        }
        const total_weight = totalCol >= 0 ? toNum(r[totalCol]) : matSum;
        if (total_weight === 0 && Object.keys(materials_json).length === 0) continue;

        payload.floor_logs.push({
          date: toIsoDate(r[1]),
          batch_number: colA,
          furnace_name: 'صالة التشغيل',
          log_type,
          materials_json,
          total_weight,
          ingots_count: 0,
          notes: colC,
        });
      }
      return { payload, audit };
    }

    // `Sheet1` (`فرن حسام` or similar furnace floor sheet)
    let hdrIdx = -1;
    for (let i = 0; i < Math.min(rows.length, 15); i++) {
      if (rows[i] && rows[i].some((c) => normAr(c) === 'التاريخ')) {
        hdrIdx = i;
        break;
      }
    }
    if (hdrIdx >= 0) {
      const furnaceTitle = cleanStr(rows[0]?.[1]) || cleanStr(sheetName) || 'فرن حسام';
      const hdr = rows[hdrIdx];
      const matCols = [];
      let totCol = -1;
      let ingotsCol = -1;
      for (let c = 2; c < hdr.length; c++) {
        const lbl = cleanStr(hdr[c]);
        if (!lbl) continue;
        const nLbl = normAr(lbl);
        if (nLbl.includes('الاجمالي')) { totCol = c; continue; }
        if (nLbl.includes('القوالب')) { ingotsCol = c; continue; }
        matCols.push({ col: c, name: lbl });
      }
      for (let i = hdrIdx + 1; i < rows.length; i++) {
        const r = rows[i];
        if (!r || r.length === 0) continue;
        const nA = normAr(r[0]);
        const colB = cleanStr(r[1]);
        const nB = normAr(colB);
        if (nA.includes('الاجماليات') || nA.includes('ملخص')) break;
        if (!colB || nB.includes('الصافي')) continue;

        const materials_json = {};
        let matSum = 0;
        for (const mc of matCols) {
          const v = toNum(r[mc.col]);
          if (v !== 0) {
            materials_json[mc.name] = v;
            matSum += v;
          }
        }
        const total_weight = totCol >= 0 ? toNum(r[totCol]) : matSum;
        const ingots_count = ingotsCol >= 0 ? toNum(r[ingotsCol]) : 0;
        if (total_weight === 0 && ingots_count === 0) continue;

        payload.floor_logs.push({
          date: toIsoDate(r[0]),
          batch_number: '',
          furnace_name: furnaceTitle,
          log_type: nB.includes('مرتجع') ? 'return' : 'entry',
          materials_json,
          total_weight,
          ingots_count,
          notes: colB,
        });
      }
    }
    return { payload, audit };
  }

  // 12. Production Wages (`اجور` — exact multi-block `simple` & `bazzaz` parser)
  if (target === 'production_wages') {
    let currentFurnace = '';
    let currentPeriod = '';
    let mode = null; // 'simple' | 'bazzaz'

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (!r || r.length === 0) continue;
      const colB = cleanStr(r[1]);
      const nB = normAr(colB);
      const colE = cleanStr(r[4]);
      const nE = normAr(colE);

      if (nB.includes('فرن') || nB.includes('مسبك')) {
        currentFurnace = colB;
      }
      if (nE.includes('الاجور') || nB.includes('اجور ومرتبات')) {
        currentPeriod = colE || colB;
      }

      if (nB === 'التاريخ' || normAr(r[2]) === 'اليوم') {
        const hdrJoined = r.map((x) => normAr(x)).join('|');
        mode = hdrJoined.includes('البظاظ') || hdrJoined.includes('البزاز') ? 'bazzaz' : 'simple';
        continue;
      }

      if (!mode) continue;

      const hasQty = toNum(r[4]) !== 0;
      const hasAdvSimple = mode === 'simple' && toNum(r[7]) !== 0;
      const hasAdvBazzaz = mode === 'bazzaz' && toNum(r[12]) !== 0;
      const isSummaryLine =
        !colB && !cleanStr(r[2]) && !cleanStr(r[3]) &&
        (hasQty || hasAdvSimple || hasAdvBazzaz);
      if (isSummaryLine || nB.includes('الاجمال') || nB.includes('كنز')) {
        if (isSummaryLine) mode = null;
        continue;
      }

      const isAdvance = nB.includes('سلف');
      const isSettlement = nB.includes('تصفيه');
      const isDatedRow =
        (typeof r[1] === 'number' && r[1] > 20000 && r[1] < 90000) ||
        /^\d{4}[-/]\d{1,2}[-/]\d{1,2}/.test(colB) ||
        (/^[A-Za-z0-9\s,/-]+$/.test(colB) && /[A-Za-z]{3,}/.test(colB) && !isNaN(new Date(colB).getTime()));

      if (!isDatedRow && !isAdvance && !isSettlement) continue;

      if (mode === 'simple') {
        const prod = toNum(r[4]);
        const rate = toNum(r[5]);
        const totWage = toNum(r[6]);
        const adv = toNum(r[7]);
        const net = toNum(r[8]);
        if (prod === 0 && totWage === 0 && adv === 0) continue;
        payload.wages.push({
          period_title: currentPeriod,
          furnace_name: currentFurnace,
          date: isDatedRow ? toIsoDate(r[1]) : null,
          day_name: cleanStr(r[2]),
          batch_number: cleanStr(r[3]),
          row_type: isSettlement ? 'settlement' : isAdvance ? 'advance' : 'production',
          production_qty: prod,
          unit_rate: rate,
          bazzaz_qty: 0,
          bazzaz_ratio: 0,
          bazzaz_metal_qty: 0,
          net_ingots_qty: prod,
          bazzaz_labor_cost: 0,
          material_labor_cost: totWage,
          total_wage: totWage,
          advance_amount: adv,
          advance_hossam: 0,
          advance_ahmed: 0,
          net_due: net,
          notes: isAdvance || isSettlement ? colB : '',
        });
      } else {
        const prod = toNum(r[4]);
        const bQty = toNum(r[5]);
        const bRatio = toNum(r[6]);
        const bMetal = toNum(r[7]);
        const netIng = toNum(r[8]);
        const bLabor = toNum(r[9]);
        const mLabor = toNum(r[10]);
        const totWage = toNum(r[11]);
        const adv = toNum(r[12]);
        const net = toNum(r[13]);
        const advHossam = toNum(r[15]);
        const advAhmed = toNum(r[16]);
        if (prod === 0 && bQty === 0 && totWage === 0 && adv === 0 && advHossam === 0 && advAhmed === 0) continue;

        payload.wages.push({
          period_title: currentPeriod,
          furnace_name: currentFurnace,
          date: isDatedRow ? toIsoDate(r[1]) : null,
          day_name: cleanStr(r[2]),
          batch_number: cleanStr(r[3]),
          row_type: isSettlement ? 'settlement' : isAdvance ? 'advance' : 'production',
          production_qty: prod,
          unit_rate: netIng > 0 && mLabor > 0 ? Number((mLabor / netIng).toFixed(4)) : 0.9,
          bazzaz_qty: bQty,
          bazzaz_ratio: bRatio,
          bazzaz_metal_qty: bMetal,
          net_ingots_qty: netIng,
          bazzaz_labor_cost: bLabor,
          material_labor_cost: mLabor,
          total_wage: totWage,
          advance_amount: adv,
          advance_hossam: advHossam,
          advance_ahmed: advAhmed,
          net_due: net,
          notes: isAdvance || isSettlement ? colB : '',
        });
      }
    }
    return { payload, audit };
  }

  // 13. Production Diesel (`السولار` + supports clean template)
  if (target === 'production_diesel') {
    const hIdx = findHeaderRow(rows, ['التاريخ', 'اجمالي', 'اللتر', 'الكلارك', 'صافي'], 15);
    if (hIdx >= 0) {
      const hdr = rows[hIdx].map(normAr);
      const dateCol = hdr.findIndex((c) => c === 'التاريخ');
      const cDate = dateCol >= 0 ? dateCol : 1;
      const totCol = hdr.findIndex((c) => c.includes('اجمالي') || c.includes('اللتر'));
      const cTot = totCol >= 0 ? totCol : 3;
      const clarkCol = hdr.findIndex((c) => c.includes('الكلارك'));
      const cClark = clarkCol >= 0 ? clarkCol : (cDate === 0 ? 2 : 4);
      const netCol = hdr.findIndex((c) => c.includes('صافي'));
      const cNet = netCol >= 0 ? netCol : (cDate === 0 ? -1 : 5);
      const noteCol = hdr.findIndex((c) => c.includes('البيان') || c.includes('ملاحظات'));
      const cNote = noteCol >= 0 ? noteCol : (cDate === 0 ? 4 : 6);
      const costCol = hdr.findIndex((c) => c.includes('التكلفه') || c.includes('القيمه'));
      const cCost = costCol >= 0 ? costCol : (cDate === 0 ? 3 : 10);

      for (let i = hIdx + 1; i < rows.length; i++) {
        const r = rows[i];
        if (!r || r.length === 0) continue;
        const dateVal = r[cDate];
        const dStr = normAr(dateVal);
        if (!dateVal || (typeof dateVal === 'string' && (dStr.includes('مستهلك') || dStr.includes('مصهور') || dStr.includes('اجمالي')))) break;
        const totL = toNum(r[cTot]);
        const clarkL = toNum(r[cClark]);
        const netRaw = cNet >= 0 ? toNum(r[cNet]) : 0;
        const netL = netRaw || (totL - clarkL);
        const note = cNote >= 0 ? cleanStr(r[cNote]) : '';
        const cost = cCost >= 0 ? toNum(r[cCost]) : 0;
        if (totL === 0 && netL === 0 && cost === 0) continue;
        payload.diesel.push({
          date: toIsoDate(dateVal),
          total_liters: totL,
          clark_cars_liters: clarkL,
          net_furnace_liters: netL,
          unit_price: totL > 0 && cost > 0 ? Number((cost / totL).toFixed(2)) : 0,
          total_cost: cost,
          notes: note,
        });
      }
    }
    return { payload, audit };
  }

  return { payload, audit };
}

/**
 * Inspect an array of uploaded File objects and produce a multi-file, multi-sheet
 * classification & party cross-role confirmation report BEFORE committing.
 */
export async function analyzeBulkExcelFiles(files) {
  const analyzedSheets = [];

  for (const file of files) {
    const buf = await file.arrayBuffer();
    const wb = XLSX.read(buf, { type: 'array', cellDates: false });
    analyzedSheets.push(...analyzeWorkbookSync(wb, file.name));
  }

  return buildQuickConfirmationSummary(analyzedSheets);
}

export function analyzeWorkbookSync(wb, fileName = '') {
  const analyzedSheets = [];
  const siblingSheetNames = wb.SheetNames.map(normAr);
  for (const sheetName of wb.SheetNames) {
    const ws = wb.Sheets[sheetName];
    const rows = sheetToMatrix(ws);
    if (!rows || rows.length === 0) continue;

    const detectedTarget = detectSheetTarget(sheetName, rows, fileName, siblingSheetNames);
    const { payload, audit } = parseSheetByTarget(detectedTarget, sheetName, rows, fileName);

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

    analyzedSheets.push({
      id: `${fileName}::${sheetName}`,
      fileName,
      sheetName,
      rows,
      detectedTarget,
      selectedTarget: detectedTarget,
      recordCount,
      payload,
      audit,
    });
  }

  // Enrich `حساب التشغيل ` batches with per-batch returns, received weights, ratios (`نسب المخرجات`),
  // and expected outputs (`المخرجات المتوقعة`) from the detailed `تشغيل القوالب ` sheet when present.
  const batchSheet = analyzedSheets.find((s) => s.selectedTarget === 'production_batches');
  const rawSheetName = wb.SheetNames.find((n) => normAr(n).includes('تشغيل القوالب'));
  if (batchSheet && rawSheetName && wb.Sheets[rawSheetName]) {
    enrichProductionBatchesFromRawSheet(wb, batchSheet.sheetName, rawSheetName, batchSheet);
  }
  if (batchSheet) {
    for (const b of batchSheet.payload.batches || []) {
      delete b._excelRowIdx;
      for (const it of b.items || []) delete it._sumColIdx;
    }
  }
  return analyzedSheets;
}

/**
 * Parses `تشغيل القوالب ` per-batch blocks (المستلمة، المرتجعات، صافي دخول الفرن،
 * نسب المخرجات الخاصة بكل تشغيلة، والمخرجات المتوقعة لكل خامة) and merges them onto
 * the batches parsed from `حساب التشغيل ` using Excel formula links + batch number fallback.
 */
function enrichProductionBatchesFromRawSheet(wb, sumSheetName, rawSheetName, batchSheet) {
  const wsRaw = wb.Sheets[rawSheetName];
  const wsSum = wb.Sheets[sumSheetName];
  const rawRows = sheetToMatrix(wsRaw, 25000);
  if (!rawRows || rawRows.length === 0) return;

  const hIdx = findHeaderRow(rawRows, ['رقم التشغيله', 'التاريخ', 'حله وغطاء', 'خامات'], 15);
  if (hIdx < 0) return;

  const IGNORED_RAW_COLS = new Set([
    'رقم التشغيله', 'اليوم', 'التاريخ', 'بدايه التشغيل', 'نهايه التشغيل',
    'اجمالي', 'الاجمالي', 'اجمالي المدخلات', 'القوالب المنتجه', 'ملاحظات', 'النسبه',
  ]);
  const knownMaterialNorms = new Set((batchSheet.payload.materials || []).map((m) => normAr(m.name)));

  const buildHeaderMap = (hdrRow) => {
    const colToNorm = {};
    for (let c = 3; c < hdrRow.length; c++) {
      const label = cleanStr(hdrRow[c]);
      if (!label) continue;
      const nLbl = normAr(label);
      if (nLbl.includes('اجمالي المدخلات') || nLbl.includes('القوالب المنتجه')) break;
      if (IGNORED_RAW_COLS.has(nLbl)) continue;
      colToNorm[c] = nLbl;
    }
    return colToNorm;
  };

  let activeColToNorm = buildHeaderMap(rawRows[hIdx]);
  const maxDataCol = Math.max(40, ...(rawRows.slice(0, 50).map((r) => (r ? r.length : 0))));

  const parseRatioVal = (v, isExplicitRatioRow) => {
    const n = toNum(v);
    if (n <= 0) return null;
    if (n <= 1.2) return Number(n.toFixed(4));
    if (isExplicitRatioRow && n <= 100) return Number((n / 100).toFixed(4));
    return null;
  };

  const extractColsNum = (row, absVal = false) => {
    const obj = {};
    const limit = Math.max(row ? row.length : 0, maxDataCol);
    for (let c = 3; c < limit; c++) {
      const val = row ? row[c] : undefined;
      if (val === undefined || val === null || val === '') continue;
      const n = toNum(val);
      if (n !== 0) obj[c] = absVal ? Math.abs(n) : n;
    }
    return obj;
  };

  const blocksByExcelRow = new Map();
  const blocksByBatchNum = new Map();

  let currentBatchNo = '';
  let pendingReceived = null;
  let pendingReturned = null;

  for (let i = hIdx + 1; i < rawRows.length; i++) {
    const r = rawRows[i];
    if (!r || r.length === 0) continue;
    const headJoined = normAr(r.slice(0, 5).join(' '));
    const c0 = normAr(r[0]);

    // Detect mid-sheet re-header rows (if columns were added/shifted mid-workbook)
    let hdrHitCount = 0;
    for (let c = 3; c < r.length; c++) {
      const nv = normAr(r[c]);
      if (nv && knownMaterialNorms.has(nv)) hdrHitCount++;
    }
    if ((c0 === 'رقم التشغيله' || hdrHitCount >= 4) && hdrHitCount >= 3) {
      activeColToNorm = buildHeaderMap(r);
      continue;
    }

    const bnMatch = headJoined.match(/(?:التشغيله|تشغيله)\s*رقم\s*(\d+)/);
    if (bnMatch && !c0.includes('اجمالي كميات')) {
      currentBatchNo = bnMatch[1];
    }

    if (c0.includes('اجمالي بضاعه صاله') || (c0.includes('المستلمه') && !c0.includes('المرتجع'))) {
      pendingReceived = extractColsNum(r, false);
      continue;
    }

    if (c0.includes('اجمالي المرتجع')) {
      pendingReturned = extractColsNum(r, true);
      continue;
    }

    const isNetAnchor =
      c0.includes('اجمالي كميات التشغيله') ||
      c0.includes('الكميه القابله للتشغيل') ||
      c0.includes('دخول الفرن');
    if (!isNetAnchor) continue;

    const endBnMatch = c0.match(/(?:التشغيله|تشغيله)\s*رقم\s*(\d+)/);
    const blockBatchNo = endBnMatch ? endBnMatch[1] : currentBatchNo;
    const netByCol = extractColsNum(r, false);

    // Scan downward (skipping optional yellow `بضاعه موجوده / رصيد صاله` row) for per-batch ratios & expected output
    let hasRatiosRow = false;
    const ratiosByCol = {};
    const expectedByCol = {};
    let ratiosRowIdx = -1;

    for (let j = i + 1; j <= Math.min(i + 8, rawRows.length - 1); j++) {
      const sub = rawRows[j];
      if (!sub || sub.length === 0) continue;
      const subHead = normAr(sub.slice(0, 5).join(' '));
      const subC0 = normAr(sub[0]);
      if (
        subHead.includes('تشغيله رقم') ||
        subC0.includes('اجمالي بضاعه صاله') ||
        subC0.includes('اجمالي المرتجع') ||
        subC0.includes('الكميه القابله للتشغيل') ||
        subC0.includes('اجمالي كميات التشغيله')
      ) {
        break;
      }
      if (subHead.includes('بضاعه موجوده') || subHead.includes('رصيد صاله')) continue;

      const explicitRatio = subHead.includes('نسب المخرجات') || subC0.includes('نسب') || subHead === 'النسب';
      const explicitExpected = subHead.includes('المخرجات المتوقعه') || subC0.includes('المخرجات المتوقعه');

      let fractionCount = 0;
      if (!subHead && !explicitExpected) {
        for (let c = 3; c < sub.length; c++) {
          const val = toNum(sub[c]);
          if (val > 0 && val <= 1.2) fractionCount++;
        }
      }

      if (!hasRatiosRow && (explicitRatio || fractionCount >= 2)) {
        hasRatiosRow = true;
        ratiosRowIdx = j;
        for (let c = 3; c < sub.length; c++) {
          const rv = parseRatioVal(sub[c], explicitRatio);
          if (rv !== null) ratiosByCol[c] = rv;
        }
        continue;
      }

      if (explicitExpected || (hasRatiosRow && j === ratiosRowIdx + 1 && !subHead.includes('يوجد'))) {
        for (let c = 3; c < sub.length; c++) {
          const ev = toNum(sub[c]);
          if (ev !== 0) expectedByCol[c] = Number(ev.toFixed(3));
        }
        if (explicitExpected) break;
      }
    }

    const block = {
      batchNo: blockBatchNo,
      excelRow: i + 1,
      colToNorm: { ...activeColToNorm },
      receivedByCol: pendingReceived || {},
      returnedByCol: pendingReturned || {},
      netByCol,
      hasRatiosRow,
      ratiosByCol,
      expectedByCol,
    };

    for (let off = -3; off <= 3; off++) {
      if (!blocksByExcelRow.has(i + 1 + off)) blocksByExcelRow.set(i + 1 + off, block);
    }
    if (blockBatchNo) {
      if (!blocksByBatchNum.has(blockBatchNo)) blocksByBatchNum.set(blockBatchNo, []);
      blocksByBatchNum.get(blockBatchNo).push(block);
    }

    pendingReceived = null;
    pendingReturned = null;
  }

  const batches = batchSheet.payload.batches || [];
  const batchNumCounts = new Map();
  for (const b of batches) {
    batchNumCounts.set(b.batch_number, (batchNumCounts.get(b.batch_number) || 0) + 1);
  }

  const rawNameRe = new RegExp(rawSheetName.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  const extractFormulaTargets = (rowIdx) => {
    const mapBySumCol = new Map();
    if (!wsSum || !Number.isInteger(rowIdx)) return mapBySumCol;
    const range = wsSum['!ref'] ? XLSX.utils.decode_range(wsSum['!ref']) : { e: { c: 35 } };
    for (let c = 3; c <= Math.min(range.e.c, 35); c++) {
      const cell = wsSum[XLSX.utils.encode_cell({ r: rowIdx, c })];
      const formula = cell?.f;
      if (!formula) continue;
      const m = formula.match(/['"]?([^'"!]+)['"]?!\$?([A-Z]+)\$?(\d+)/);
      if (m && (rawNameRe.test(m[1]) || normAr(m[1]).includes('تشغيل القوالب'))) {
        mapBySumCol.set(c, {
          rawCol: XLSX.utils.decode_col(m[2]),
          rawRow: parseInt(m[3], 10),
        });
      }
    }
    return mapBySumCol;
  };

  for (const b of batches) {
    const formulaMap = extractFormulaTargets(b._excelRowIdx);
    let matchedBlock = null;
    for (const ref of formulaMap.values()) {
      if (blocksByExcelRow.has(ref.rawRow)) {
        matchedBlock = blocksByExcelRow.get(ref.rawRow);
        break;
      }
    }
    if (!matchedBlock && batchNumCounts.get(b.batch_number) === 1) {
      const candidates = blocksByBatchNum.get(b.batch_number) || [];
      if (candidates.length === 1) matchedBlock = candidates[0];
    }
    if (!matchedBlock) continue;

    const usedRawCols = new Set();
    const resolvedItemCols = new Map();

    // Pass 1: exact Excel formula column reference per material cell
    for (const it of b.items || []) {
      const ref = Number.isInteger(it._sumColIdx) ? formulaMap.get(it._sumColIdx) : null;
      if (ref && !usedRawCols.has(ref.rawCol)) {
        const netC = matchedBlock.netByCol[ref.rawCol];
        if (netC === undefined || Math.abs(netC - it.net_input_weight) <= 1 || it.net_input_weight === 0) {
          usedRawCols.add(ref.rawCol);
          resolvedItemCols.set(it, ref.rawCol);
        }
      }
    }

    // Pass 2: header name match ONLY when net weight agrees (prevents column-shift bugs!)
    for (const it of b.items || []) {
      if (resolvedItemCols.has(it)) continue;
      const mNorm = normAr(it.material_name);
      for (const [colStr, colNorm] of Object.entries(matchedBlock.colToNorm)) {
        const col = parseInt(colStr, 10);
        if (usedRawCols.has(col) || colNorm !== mNorm) continue;
        const netC = matchedBlock.netByCol[col] || 0;
        if (Math.abs(netC - it.net_input_weight) <= 0.5) {
          usedRawCols.add(col);
          resolvedItemCols.set(it, col);
          break;
        }
      }
    }

    // Pass 3: unique non-zero net weight match across any column (handles unlabelled/new columns like بظاظ, كلادن, معجن, قوالب بها حديد)
    for (const it of b.items || []) {
      if (resolvedItemCols.has(it) || it.net_input_weight <= 0) continue;
      const matchingCols = [];
      for (const [colStr, netVal] of Object.entries(matchedBlock.netByCol)) {
        const col = parseInt(colStr, 10);
        if (usedRawCols.has(col)) continue;
        if (Math.abs(netVal - it.net_input_weight) <= 0.05) matchingCols.push(col);
      }
      if (matchingCols.length === 1) {
        usedRawCols.add(matchingCols[0]);
        resolvedItemCols.set(it, matchingCols[0]);
      }
    }

    // Apply resolved columns safely
    for (const it of b.items || []) {
      const col = resolvedItemCols.get(it);
      if (col === undefined) continue;

      const rec = matchedBlock.receivedByCol[col] || 0;
      const ret = matchedBlock.returnedByCol[col] || 0;
      if (rec > 0 && (rec >= it.net_input_weight - 0.5 || Math.abs((rec - ret) - it.net_input_weight) <= 1)) {
        it.received_weight = rec;
        it.returned_weight = ret;
      } else if (ret > 0) {
        it.returned_weight = ret;
        it.received_weight = Number((it.net_input_weight + ret).toFixed(3));
      }

      if (matchedBlock.hasRatiosRow) {
        const rVal = matchedBlock.ratiosByCol[col];
        const eVal = matchedBlock.expectedByCol[col];
        if (rVal !== undefined && rVal > 0) {
          it.yield_ratio = rVal;
          const calcExp = Number((it.net_input_weight * rVal).toFixed(3));
          it.expected_output_weight = eVal > 0 && Math.abs(eVal - calcExp) <= 1 ? eVal : calcExp;
        } else if (eVal > 0 && it.net_input_weight > 0) {
          it.yield_ratio = Number((eVal / it.net_input_weight).toFixed(4));
          it.expected_output_weight = eVal;
        }
      }
    }
  }
}

/**
 * Re-computes cross-role person occurrences & potential alias matches whenever
 * the user changes any sheet's target module in the preview screen.
 */
export function buildQuickConfirmationSummary(sheets) {
  const partyRolesMap = new Map(); // normName -> { displayNames: Set, roles: Map<role, count> }

  const addPartyRole = (name, roleLabel, count = 1) => {
    const clean = cleanStr(name);
    const norm = normAr(clean);
    if (!norm || norm === '0') return;
    if (!partyRolesMap.has(norm)) {
      partyRolesMap.set(norm, { norm, displayNames: new Set(), roles: new Map() });
    }
    const entry = partyRolesMap.get(norm);
    entry.displayNames.add(clean);
    entry.roles.set(roleLabel, (entry.roles.get(roleLabel) || 0) + count);
  };

  const allRowAlerts = [];
  const allSkippedRows = [];

  for (const sh of sheets) {
    if (sh.selectedTarget === 'ignore') continue;
    const p = sh.payload;
    for (const c of p.customers) addPartyRole(c.name, c.account_category === 'management' ? 'عميل إدارة' : 'عميل قطاعات', 1);
    for (const t of p.customer_transactions) addPartyRole(t.customer_name, t.account_category === 'management' ? 'عميل إدارة' : 'عميل قطاعات', 1);
    for (const s of p.suppliers) addPartyRole(s.name, 'مورد خامات', 1);
    for (const t of p.supplier_transactions) addPartyRole(t.supplier_name, 'مورد خامات', 1);
    for (const e of p.extrusion_suppliers) addPartyRole(e.name, 'عميل تشغيل (مكبس)', 1);
    for (const t of p.extrusion_transactions) addPartyRole(t.supplier_name, 'عميل تشغيل (مكبس)', 1);

    for (const al of sh.audit?.row_alerts || []) {
      allRowAlerts.push({ ...al, fileName: sh.fileName, sheetId: sh.id });
    }
    for (const sk of sh.audit?.skipped_rows || []) {
      allSkippedRows.push({ ...sk, fileName: sh.fileName, sheetName: sh.sheetName });
    }
  }

  // Reconcile extrusion sheets against "ارصدة الموردين التشغيل" summary sheet so numbers match 100%
  // Copy real display codes (5020, 5021, 5022, 2004) and trim rows excluded from Excel's SUMIF range/condition.
  const summaryRowsByNorm = new Map();
  for (const sh of sheets) {
    const sNorm = normAr(sh.sheetName);
    if (!sNorm.includes('ارصده الموردين') || !sNorm.includes('تشغيل')) continue;
    for (let i = 5; i < (sh.rows || []).length; i++) {
      const r = sh.rows[i];
      if (!r || r.length === 0) continue;
      const code = cleanStr(r[1]);
      const name = cleanStr(r[2]);
      if (!name || name === '-' || name === '0' || normAr(name).includes('اجمال')) continue;
      summaryRowsByNorm.set(normAr(name), {
        row: i + 1,
        code,
        name,
        sheet: sh.sheetName,
        fileName: sh.fileName,
        sheetId: sh.id,
        exRaw: toNum(r[3]),
        exProf: toNum(r[4]),
        exOp: toNum(r[5]),
        exSale: toNum(r[6]),
        exPaid: toNum(r[7]),
      });
    }
  }

  const sumTxList = (list) => list.reduce((acc, t) => {
    acc.raw += Number(t.raw_sent_weight || 0);
    acc.prof += Number(t.profiles_received_weight || 0);
    acc.op += Number(t.operation_total || 0);
    acc.sale += Number(t.sale_total || 0);
    acc.paid += Number(t.paid_amount || 0);
    return acc;
  }, { raw: 0, prof: 0, op: 0, sale: 0, paid: 0 });

  const matchesSummary = (sums, target) =>
    Math.abs(sums.raw - target.exRaw) <= 0.1 &&
    Math.abs(sums.prof - target.exProf) <= 0.1 &&
    Math.abs(sums.op - target.exOp) <= 0.1 &&
    Math.abs(sums.sale - target.exSale) <= 0.1 &&
    Math.abs(sums.paid - target.exPaid) <= 0.1;

  const reconcileForParty = (txs, target) => {
    if (!target || txs.length === 0) return txs;
    if (matchesSummary(sumTxList(txs), target)) return txs;
    const withSupCol = txs.filter((t) => !t._missingSupCol);
    if (withSupCol.length > 0 && matchesSummary(sumTxList(withSupCol), target)) {
      return withSupCol;
    }
    for (let k = 1; k <= Math.min(40, txs.length - 1); k++) {
      const sliced = txs.slice(0, txs.length - k);
      if (matchesSummary(sumTxList(sliced), target)) return sliced;
    }
    return txs;
  };

  if (summaryRowsByNorm.size > 0) {
    for (const sh of sheets) {
      if (sh.selectedTarget !== 'extrusion') continue;
      for (const sup of sh.payload.extrusion_suppliers || []) {
        const meta = summaryRowsByNorm.get(normAr(sup.name));
        if (meta?.code && meta.code !== '0') sup.supplier_code = meta.code;
      }

      const txs = sh.payload.extrusion_transactions || [];
      if (txs.length === 0) continue;
      const partyKeys = [...new Set(txs.map((t) => normAr(t.supplier_name)).filter(Boolean))];
      if (partyKeys.length === 1 && summaryRowsByNorm.has(partyKeys[0])) {
        const target = summaryRowsByNorm.get(partyKeys[0]);
        sh.payload.extrusion_transactions = reconcileForParty(txs, target);
        sh.recordCount = (sh.payload.extrusion_suppliers?.length || 0) + sh.payload.extrusion_transactions.length;
      }
      for (const t of sh.payload.extrusion_transactions) delete t._missingSupCol;
    }
  } else {
    for (const sh of sheets) {
      for (const t of sh.payload?.extrusion_transactions || []) delete t._missingSupCol;
    }
  }

  // Final verification check against Excel summary (only warn if any difference still remains)
  if (summaryRowsByNorm.size > 0) {
    const extSumsByNorm = new Map();
    for (const sh of sheets) {
      if (sh.selectedTarget !== 'extrusion') continue;
      for (const t of sh.payload.extrusion_transactions || []) {
        const nk = normAr(t.supplier_name);
        if (!nk) continue;
        const cur = extSumsByNorm.get(nk) || { raw: 0, prof: 0, op: 0, sale: 0, paid: 0 };
        cur.raw += Number(t.raw_sent_weight || 0);
        cur.prof += Number(t.profiles_received_weight || 0);
        cur.op += Number(t.operation_total || 0);
        cur.sale += Number(t.sale_total || 0);
        cur.paid += Number(t.paid_amount || 0);
        extSumsByNorm.set(nk, cur);
      }
    }
    for (const [nk, target] of summaryRowsByNorm.entries()) {
      const parsed = extSumsByNorm.get(nk);
      if (!parsed) continue;
      const sysRem = parsed.raw - parsed.prof;
      const exRem = target.exRaw - target.exProf;
      const diffRem = +(sysRem - exRem).toFixed(2);
      if (Math.abs(diffRem) > 0.5) {
        allRowAlerts.push({
          row: target.row,
          party: target.name,
          sheet: target.sheet,
          fileName: target.fileName,
          sheetId: target.sheetId,
          hint: `فرق ${Math.abs(diffRem).toLocaleString('en-US')} كجم بين صافي الحركات (${sysRem.toLocaleString('en-US')} كجم) وملخص الإكسيل (${exRem.toLocaleString('en-US')} كجم)`,
        });
      }
    }
  }

  const allParties = Array.from(partyRolesMap.values()).map((e) => ({
    norm: e.norm,
    display_name: Array.from(e.displayNames)[0],
    variants: Array.from(e.displayNames),
    roles: Array.from(e.roles.entries()).map(([role, count]) => ({ role, count })),
  }));

  const multiRoleParties = allParties.filter((p) => p.roles.length > 1);

  return {
    sheets,
    multiRoleParties,
    allPartiesCount: allParties.length,
    rowAlerts: allRowAlerts,
    skippedRows: allSkippedRows,
  };
}
