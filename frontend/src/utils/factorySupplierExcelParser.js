import * as XLSX from 'xlsx';

const cleanStr = (v) => String(v ?? '').replace(/\u0640+/g, '').replace(/\s+/g, ' ').trim();
const toNum = (v) => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  const s = String(v ?? '').replace(/,/g, '').trim();
  if (!s || s === '-' || s === '0') return 0;
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
};

const toIsoDate = (val) => {
  if (!val) return new Date().toISOString().slice(0, 10);
  if (typeof val === 'number' && val > 20000 && val < 90000) {
    if (XLSX.SSF?.parse_date_code) {
      const parsed = XLSX.SSF.parse_date_code(val);
      if (parsed && parsed.y) {
        return `${parsed.y}-${String(parsed.m).padStart(2, '0')}-${String(parsed.d).padStart(2, '0')}`;
      }
    }
    const utcMs = Date.UTC(1899, 11, 30) + Math.round(val) * 86400000;
    return new Date(utcMs).toISOString().slice(0, 10);
  }
  const s = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const dmY = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (dmY) {
    const yr = dmY[3].length === 2 ? `20${dmY[3]}` : dmY[3];
    return `${yr}-${dmY[2].padStart(2, '0')}-${dmY[1].padStart(2, '0')}`;
  }
  const dt = new Date(s);
  if (!isNaN(dt.getTime())) {
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  }
  return new Date().toISOString().slice(0, 10);
};

const inferMethod = (text) => {
  const s = cleanStr(text);
  if (/شيك/i.test(s)) return 'check';
  if (/انستا|انساباى|insta/i.test(s)) return 'instapay';
  if (/تحويل|بنك|ايداع|إيداع/i.test(s)) return 'bank';
  if (/محفظ/i.test(s)) return 'wallet';
  if (/تسوية/i.test(s)) return 'settlement';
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
 */
export function parseScalesWorkbook(arrayBuffer) {
  const wb = XLSX.read(arrayBuffer, { type: 'array', cellDates: false });
  const scales = [];
  const mold_scales = [];

  const scSheet = wb.Sheets['موازين المورين'] || wb.Sheets[wb.SheetNames.find((n) => cleanStr(n).includes('موازين المور'))];
  if (scSheet) {
    const rows = XLSX.utils.sheet_to_json(scSheet, { header: 'A', defval: '' });
    for (const r of rows) {
      if (r.__rowNum__ < 7) continue;
      // Stop at bottom scratch table (around R7278 where B is blank and E has scratch labels like الاجمالى / خارج الافران)
      if (!r.B && !r.D && !r.M && (cleanStr(r.E).includes('الاجمال') || cleanStr(r.E).includes('خارج الافران'))) break;
      const supName = cleanStr(r.D);
      const itemName = cleanStr(r.E);
      const supW = toNum(r.F);
      const salW = toNum(r.I);
      const paid = toNum(r.M);
      const note = cleanStr(r.L);
      const typeTag = cleanStr(r.C);

      if (!r.B && !supName && !itemName && paid === 0 && supW === 0) continue;
      if (!r.B && (itemName === 'الاجمالى' || itemName === 'خارج الافران')) continue;

      let entry_type = 'scale';
      if (typeTag.includes('رصيد')) entry_type = 'opening';
      else if (typeTag.includes('سداد') || (paid > 0 && supW === 0)) entry_type = 'payment';
      else if (typeTag.includes('بيان') || (note && supW === 0 && salW === 0 && paid === 0)) entry_type = 'note';

      const price = toNum(r.G);
      scales.push({
        date: toIsoDate(r.B),
        entry_type,
        supplier_name: supName === '0' ? '' : supName,
        item_name: itemName,
        supplier_net_weight: supW,
        salsabeel_weight: salW,
        unit_price: price,
        total_amount: supW * price,
        paid_amount: paid,
        notes: note,
        notes_2: cleanStr(r.O),
      });
    }
  }

  const moldSheet = wb.Sheets['موازين موردين  القوالب '] || wb.Sheets[wb.SheetNames.find((n) => cleanStr(n).includes('القوالب'))];
  if (moldSheet) {
    const rows = XLSX.utils.sheet_to_json(moldSheet, { header: 'A', defval: '' });
    for (const r of rows) {
      if (r.__rowNum__ < 6) continue;
      const aStr = cleanStr(r.A);
      if (aStr.toLowerCase().startsWith('total') || aStr.includes('الاجمال') || cleanStr(r.B).includes('رصيد قوالب')) break;

      const openW = toNum(r.D);
      const fromSup = toNum(r.E);
      const fromProd = toNum(r.F);
      const custRet = toNum(r.G);
      const outCust = toNum(r.H);
      const outProd = toNum(r.I);
      const addKris = toNum(r.J);
      if (openW === 0 && fromSup === 0 && fromProd === 0 && custRet === 0 && outCust === 0 && outProd === 0 && addKris === 0) continue;

      mold_scales.push({
        date: toIsoDate(r.A),
        party_name: cleanStr(r.B),
        item_name: cleanStr(r.C) || 'قوالب تشغيل',
        opening_weight: openW,
        from_suppliers: fromSup,
        from_factory_production: fromProd,
        customer_returns: custRet,
        issued_to_customers: outCust,
        issued_to_production: outProd,
        added_to_kristal: addKris,
        notes: cleanStr(r.M),
      });
    }
  }

  return { import_type: 'scales', scales, mold_scales };
}

/**
 * 3) Parse "موردين تشغيل القطاعات (AutoRecovered).xlsx"
 */
export function parseExtrusionWorkbook(arrayBuffer) {
  const wb = XLSX.read(arrayBuffer, { type: 'array', cellDates: false });
  const extrusion_suppliers = [];
  const extrusion_transactions = [];

  // Optional codes from "قاعدة البيانات "
  const dbSheet = wb.Sheets['قاعدة البيانات '] || wb.Sheets[wb.SheetNames.find((n) => cleanStr(n).includes('قاعدة البيانات'))];
  const codeMap = new Map();
  if (dbSheet) {
    const rows = XLSX.utils.sheet_to_json(dbSheet, { header: 'A', defval: '' });
    for (const r of rows) {
      if (r.__rowNum__ < 8) continue;
      const name = cleanStr(r.B);
      const code = cleanStr(r.C);
      if (name) {
        codeMap.set(name.toLowerCase(), code);
        extrusion_suppliers.push({ name, supplier_code: code, has_sales_mode: name.includes('مصر الامارات') });
      }
    }
  }

  // Sheet A: شركة تندا
  const tendaSheet = wb.Sheets['شركة تندا '] || wb.Sheets[wb.SheetNames.find((n) => cleanStr(n).includes('تندا'))];
  if (tendaSheet) {
    const rows = XLSX.utils.sheet_to_json(tendaSheet, { header: 'A', defval: '' });
    for (const r of rows) {
      if (r.__rowNum__ < 4 || r.__rowNum__ > 195) continue;
      const supName = cleanStr(r.C);
      if (!supName) continue;
      const rawW = toNum(r.E);
      const profW = toNum(r.F);
      const price = toNum(r.G);
      const opTotal = toNum(r.H) || (rawW * price);
      const paid = toNum(r.I);
      if (rawW === 0 && profW === 0 && opTotal === 0 && paid === 0) continue;
      extrusion_transactions.push({
        supplier_name: supName,
        date: toIsoDate(r.B),
        movement_type: paid > 0 && rawW === 0 && profW === 0 ? 'payment' : profW > 0 ? 'profiles_received' : 'raw_sent',
        item_name: cleanStr(r.D),
        raw_sent_weight: rawW,
        profiles_received_weight: profW,
        operation_price: price,
        operation_total: opTotal,
        sale_weight: 0,
        sale_price: 0,
        sale_total: 0,
        paid_amount: paid,
        directed_to: cleanStr(r.L),
        notes: [cleanStr(r.K), cleanStr(r.M)].filter(Boolean).join(' | '),
      });
    }
  }

  // Sheet B: محمد طلعت (الاخوة)
  const talatSheet = wb.Sheets['محمد طلعت'] || wb.Sheets[wb.SheetNames.find((n) => cleanStr(n).includes('طلعت'))];
  if (talatSheet) {
    const rows = XLSX.utils.sheet_to_json(talatSheet, { header: 'A', defval: '' });
    for (const r of rows) {
      if (r.__rowNum__ < 4) continue;
      const aStr = cleanStr(r.A);
      if (aStr.includes('الكمية المتبقية') || r.__rowNum__ >= 88) break;
      const supName = cleanStr(r.B);
      if (!supName) continue;
      const rawW = toNum(r.D);
      const profDistW = toNum(r.F); // Breakdown weight where H = F * G
      const profHeaderW = toNum(r.E);
      const profW = profDistW !== 0 ? profDistW : (rawW === 0 && profHeaderW !== 0 && !toNum(r.F) ? profHeaderW : 0);
      const price = toNum(r.G);
      const opTotal = toNum(r.H) || (profW * price);
      const paid = toNum(r.I);
      if (rawW === 0 && profW === 0 && opTotal === 0 && paid === 0) continue;
      extrusion_transactions.push({
        supplier_name: supName,
        date: toIsoDate(r.A),
        movement_type: paid > 0 && rawW === 0 && profW === 0 ? 'payment' : profW > 0 ? 'profiles_received' : 'raw_sent',
        item_name: cleanStr(r.C),
        raw_sent_weight: rawW,
        profiles_received_weight: profW,
        operation_price: price,
        operation_total: opTotal,
        sale_weight: 0,
        sale_price: 0,
        sale_total: 0,
        paid_amount: paid,
        directed_to: cleanStr(r.L),
        notes: cleanStr(r.K),
      });
    }
  }

  // Sheet C: الهلال
  const helalSheet = wb.Sheets['الهلال'] || wb.Sheets[wb.SheetNames.find((n) => cleanStr(n).includes('الهلال'))];
  if (helalSheet) {
    const rows = XLSX.utils.sheet_to_json(helalSheet, { header: 'A', defval: '' });
    for (const r of rows) {
      if (r.__rowNum__ < 5) continue;
      const bStr = cleanStr(r.B);
      if (bStr.includes('الاجمال') || bStr.includes('ملحوظة') || bStr.includes('يخصم') || r.__rowNum__ >= 89) break;
      const supName = cleanStr(r.C) || 'شركة الهلال';
      const rawW = toNum(r.E);
      const profW = toNum(r.F);
      const price = toNum(r.G);
      const opTotal = toNum(r.H) || (rawW * price);
      const paid = toNum(r.I);
      if (rawW === 0 && profW === 0 && opTotal === 0 && paid === 0) continue;
      extrusion_transactions.push({
        supplier_name: supName,
        date: toIsoDate(r.B),
        movement_type: paid > 0 && rawW === 0 && profW === 0 ? 'payment' : profW !== 0 ? 'profiles_received' : 'raw_sent',
        item_name: cleanStr(r.D),
        raw_sent_weight: rawW,
        profiles_received_weight: profW,
        operation_price: price,
        operation_total: opTotal,
        sale_weight: 0,
        sale_price: 0,
        sale_total: 0,
        paid_amount: paid,
        directed_to: cleanStr(r.L),
        notes: cleanStr(r.K),
      });
    }
  }

  // Sheet D: مصر الامارات 2 -الجديد
  const emaratSheet = wb.Sheets['مصر الامارات 2 -الجديد '] || wb.Sheets[wb.SheetNames.find((n) => cleanStr(n).includes('مصر الامارات'))];
  if (emaratSheet) {
    const rows = XLSX.utils.sheet_to_json(emaratSheet, { header: 'A', defval: '' });
    for (const r of rows) {
      if (r.__rowNum__ < 4) continue;
      const aStr = cleanStr(r.A);
      if (aStr.includes('الاجماليات') || cleanStr(r.C).includes('الكمية المتبقية')) break;
      const supName = cleanStr(r.B);
      if (!supName) continue;
      const rawW = toNum(r.D);
      const profW = toNum(r.E);
      const opPrice = toNum(r.F);
      const opTotal = toNum(r.G);
      const saleW = toNum(r.H);
      const salePrice = toNum(r.I);
      const saleTotal = toNum(r.J);
      const paid = toNum(r.K);
      if (rawW === 0 && profW === 0 && opTotal === 0 && saleW === 0 && saleTotal === 0 && paid === 0) continue;
      extrusion_transactions.push({
        supplier_name: supName,
        date: toIsoDate(r.A),
        movement_type: saleTotal !== 0 ? 'sale' : (paid !== 0 && rawW === 0 && profW === 0 ? 'payment' : (profW !== 0 ? 'profiles_received' : 'raw_sent')),
        item_name: cleanStr(r.C),
        raw_sent_weight: rawW,
        profiles_received_weight: profW,
        operation_price: opPrice,
        operation_total: opTotal,
        sale_weight: saleW,
        sale_price: salePrice,
        sale_total: saleTotal,
        paid_amount: paid,
        notes: cleanStr(r.M),
      });
    }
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
