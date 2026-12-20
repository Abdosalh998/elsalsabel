import * as XLSX from 'xlsx';
import { cleanStr, toNum, toIsoDate, normAr, analyzeWorkbookSync, buildQuickConfirmationSummary } from './smartFactoryExcelEngine.js';

const inferMethod = (text) => {
  const s = normAr(text);
  if (/شيك/.test(s)) return 'check';
  if (/انستا|انساباي|insta/.test(s)) return 'instapay';
  if (/تحويل|بنك|ايداع/.test(s)) return 'bank';
  if (/محفظ/.test(s)) return 'wallet';
  if (/تسويه/.test(s)) return 'settlement';
  return 'cash';
};

/**
 * 1) Parse "1 ... ح الموردين - Copy.xlsx"
 */
export function parseRawSuppliersWorkbook(arrayBuffer) {
  const wb = XLSX.read(arrayBuffer, { type: 'array', cellDates: false });
  const suppliers = [];
  const supLookup = new Map();
  const transactions = [];
  const pending_sorting = [];
  const freights = [];

  // Parse supplier codes & check beneficiaries from "ارصدة الموردين "
  const balSheet = wb.Sheets['ارصدة الموردين '] || wb.Sheets[wb.SheetNames.find((n) => cleanStr(n).includes('ارصدة الموردين'))];
  if (balSheet) {
    const rows = XLSX.utils.sheet_to_json(balSheet, { header: 'A', defval: '' });
    for (const r of rows) {
      if (r.__rowNum__ < 5) continue;
      const name = cleanStr(r.C);
      if (!name || name === '-' || name === '0' || name.includes('اجمالى')) break;
      const item = {
        supplier_code: cleanStr(r.B),
        name,
        check_beneficiary: cleanStr(r.K),
        opening_balance: 0,
      };
      suppliers.push(item);
      supLookup.set(name.toLowerCase(), item);
    }
  }

  // Parse "ح - الموردين"
  const ledSheet = wb.Sheets['ح - الموردين'] || wb.Sheets[wb.SheetNames.find((n) => cleanStr(n) === 'ح - الموردين')];
  if (ledSheet) {
    const rows = XLSX.utils.sheet_to_json(ledSheet, { header: 'A', defval: '' });
    for (const r of rows) {
      if (r.__rowNum__ < 5) continue;
      const dStr = cleanStr(r.D);
      if (dStr.toLowerCase().startsWith('total') || dStr.includes('الاجمالى')) break;
      const supName = cleanStr(r.E);
      if (!supName || supName === '0') continue;

      const actualW = toNum(r.I);
      const retW = toNum(r.J);
      const discW = toNum(r.K);
      const price = toNum(r.M);
      const adj = toNum(r.O);
      const paid = toNum(r.P);
      const qNote = cleanStr(r.Q);
      const sNote = cleanStr(r.S);

      if (actualW === 0 && retW === 0 && discW === 0 && adj === 0 && paid === 0) continue;

      transactions.push({
        date: toIsoDate(r.D),
        supplier_name: supName,
        item_name: cleanStr(r.F),
        port_weight: toNum(r.G),
        car_shortage: toNum(r.H),
        actual_weight: actualW,
        return_weight: retW,
        discount_weight: discW,
        unit_price: price,
        adjustment_amount: adj,
        paid_amount: paid,
        payment_method: paid > 0 ? inferMethod(qNote) : (adj !== 0 ? 'settlement' : 'cash'),
        notes: qNote,
        notes_2: sNote,
      });
    }
  }

  // Parse "المرتجعات " (تحت الفرز)
  const retSheet = wb.Sheets['المرتجعات '] || wb.Sheets[wb.SheetNames.find((n) => cleanStr(n).includes('المرتجعات'))];
  if (retSheet) {
    const rows = XLSX.utils.sheet_to_json(retSheet, { header: 'A', defval: '' });
    for (const r of rows) {
      if (r.__rowNum__ < 3) continue;
      const supName = cleanStr(r.D);
      const itemName = cleanStr(r.E);
      if (!supName || !itemName) continue;
      const sortText = cleanStr(r.H);
      pending_sorting.push({
        date: toIsoDate(r.B),
        scale_ticket_number: cleanStr(r.C),
        supplier_name: supName,
        item_name: itemName,
        total_weight: toNum(r.F),
        return_weight: toNum(r.G),
        status: sortText.includes('تم الفرز') ? 'sorted' : 'pending_sorting',
        sorting_notes: sortText,
        notes: cleanStr(r.I),
      });
    }
  }

  // Parse "حركة نولون السيارة "
  const freightSheet = wb.Sheets['حركة نولون السيارة '] || wb.Sheets[wb.SheetNames.find((n) => cleanStr(n).includes('نولون'))];
  if (freightSheet) {
    const rows = XLSX.utils.sheet_to_json(freightSheet, { header: 'A', defval: '' });
    for (const r of rows) {
      if (r.__rowNum__ < 2) continue;
      const supName = cleanStr(r.C);
      if (!supName || supName.includes('اجمال')) continue;
      freights.push({
        date: toIsoDate(r.B),
        supplier_name: supName,
        material_source: cleanStr(r.D),
        weight_qty: toNum(r.E),
        cars_count: parseInt(toNum(r.F) || 1, 10),
        freight_per_car: toNum(r.G),
        deposit_amount: toNum(r.I),
        paid_amount: toNum(r.K),
        payment_source: cleanStr(r.L),
      });
    }
  }

  return { import_type: 'suppliers_ledger', suppliers, transactions, pending_sorting, freights };
}

/**
 * 2) Parse "موازين الموردين - Copy.xlsx"
 * Unified through smartFactoryExcelEngine so totals and cutoff rules match 100%.
 */
export function parseScalesWorkbook(arrayBuffer) {
  const wb = XLSX.read(arrayBuffer, { type: 'array', cellDates: false });
  const analyzed = analyzeWorkbookSync(wb, 'موازين الموردين.xlsx');
  const scales = [];
  const mold_scales = [];
  for (const sh of analyzed) {
    if (sh.selectedTarget === 'scales_suppliers') scales.push(...(sh.payload.scales || []));
    else if (sh.selectedTarget === 'scales_molds') mold_scales.push(...(sh.payload.mold_scales || []));
  }
  return { import_type: 'scales', scales, mold_scales };
}

/**
 * 3) Parse "موردين تشغيل القطاعات (AutoRecovered).xlsx"
 * Unified through smartFactoryExcelEngine so summary parity and codes match 100%.
 */
export function parseExtrusionWorkbook(arrayBuffer) {
  const wb = XLSX.read(arrayBuffer, { type: 'array', cellDates: false });
  const analyzed = analyzeWorkbookSync(wb, 'موردين تشغيل القطاعات.xlsx');
  const summary = buildQuickConfirmationSummary(analyzed);
  const extrusion_suppliers = [];
  const extrusion_transactions = [];
  for (const sh of summary.sheets) {
    if (sh.selectedTarget !== 'extrusion') continue;
    extrusion_suppliers.push(...(sh.payload.extrusion_suppliers || []));
    extrusion_transactions.push(...(sh.payload.extrusion_transactions || []));
  }
  return { import_type: 'extrusion', extrusion_suppliers, extrusion_transactions };
}

/**
 * Download opening balances template for raw material suppliers
 */
export function downloadRawSupplierTemplate() {
  const rows = [
    {
      'كود المورد': '1',
      'اسم المورد': 'مثال: مورد خامات',
      'الشيكات باسم': 'الاسم على الشيك',
      'التليفون': '01000000000',
      'رصيد اول المدة علينا (دائن)': 0,
      'رصيد اول المدة لنا (مدين)': 0,
    },
  ];
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'ارصدة_الموردين');
  XLSX.writeFile(wb, 'قالب_ارصدة_موردين_المصنع.xlsx');
}
