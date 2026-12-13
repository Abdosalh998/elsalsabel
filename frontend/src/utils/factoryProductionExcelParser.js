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
  const dmY = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})$/);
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

const sheetToBoundedRows = (ws, maxRows = 3000, maxCols = 40) => {
  if (!ws || !ws['!ref']) return [];
  const r = XLSX.utils.decode_range(ws['!ref']);
  const endR = Math.min(r.e.r, maxRows);
  const endC = Math.min(r.e.c, maxCols);
  const out = [];
  for (let row = 0; row <= endR; row++) {
    const arr = [];
    let hasVal = false;
    for (let col = 0; col <= endC; col++) {
      const cell = ws[XLSX.utils.encode_cell({ r: row, c: col })];
      const v = cell ? cell.v : null;
      if (v !== null && v !== undefined && v !== '') hasVal = true;
      arr.push(v);
    }
    out[row] = hasVal ? arr : null;
  }
  return out;
};

const findSheet = (wb, candidates) => {
  for (const cand of candidates) {
    const found = wb.SheetNames.find((n) => cleanStr(n) === cleanStr(cand) || cleanStr(n).includes(cleanStr(cand)));
    if (found) return wb.Sheets[found];
  }
  return null;
};

/**
 * Parse `حساب تشغيل القوالب.xlsx` into normalized Phase 3 records:
 * - materials (from `حساب التشغيل ` headers + `الموجود رصيد للافران ` floor_balance)
 * - batches (from `حساب التشغيل ` rows + ratios in row `النسب`)
 * - floor_logs (from `تفاصيل ` and `Sheet1` / `فرن حسام`)
 * - wages (from `اجور`)
 * - diesel (from `السولار`)
 */
export const parseProductionWorkbook = (arrayBuffer) => {
  const wb = XLSX.read(new Uint8Array(arrayBuffer), { type: 'array' });

  // ── 1. FLOOR BALANCE (`الموجود رصيد للافران `) ─────────────────────────────
  const floorBalanceMap = {};
  const wsFloor = findSheet(wb, ['الموجود رصيد للافران', 'رصيد للافران']);
  if (wsFloor) {
    const rows = sheetToBoundedRows(wsFloor, 100, 10);
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (!row) continue;
      const name = cleanStr(row[1] ?? row[0]);
      const qty = toNum(row[2] ?? row[1]);
      if (!name || name.includes('الصنف') || name.includes('رصيد بارضية') || qty === 0) continue;
      floorBalanceMap[name] = (floorBalanceMap[name] || 0) + qty;
    }
  }

  // ── 2. SUMMARY BATCHES (`حساب التشغيل `) ─────────────────────────────────
  const batches = [];
  const materialsMap = new Map();

  const wsSum = findSheet(wb, ['حساب التشغيل']);
  if (wsSum) {
    const rows = sheetToBoundedRows(wsSum, 500, 36);
    // Locate header row containing 'رقم التشغيلة'
    let headerIdx = -1;
    for (let i = 0; i < Math.min(rows.length, 15); i++) {
      const row = rows[i];
      if (row && row.some((c) => cleanStr(c).includes('رقم التشغيلة'))) {
        headerIdx = i;
        break;
      }
    }

    if (headerIdx >= 0) {
      const hdr = rows[headerIdx];
      let totalCol = -1;
      let outputCol = -1;
      let noteCol = -1;
      const matCols = [];

      for (let c = 3; c < hdr.length; c++) {
        const label = cleanStr(hdr[c]);
        if (!label) continue;
        if (label.includes('اجمالى المدخلات')) {
          totalCol = c;
          if (c + 1 < hdr.length) outputCol = c + 1;
          noteCol = c + 3; // col AE ('محمد فرج' / 'حسام' / 'قوالب بدون تحليل')
          break;
        }
        matCols.push({ col: c, name: label });
        materialsMap.set(label, {
          name: label,
          sort_order: matCols.length,
          floor_balance: floorBalanceMap[label] || 0,
        });
      }

      // Locate 'النسب' row (near row 69)
      const ratiosByCol = {};
      for (let i = headerIdx + 1; i < rows.length; i++) {
        const row = rows[i];
        if (!row) continue;
        if (cleanStr(row[2]) === 'النسب' || cleanStr(row[0]) === 'النسب') {
          for (const mc of matCols) {
            const rVal = row[mc.col];
            if (rVal !== null && rVal !== undefined && rVal !== '' && toNum(rVal) > 0) {
              ratiosByCol[mc.col] = toNum(rVal);
            }
          }
          break;
        }
      }

      // Read batch rows until 'كمية التشغيل' or 'اجمالى'
      for (let i = headerIdx + 1; i < rows.length; i++) {
        const row = rows[i];
        if (!row) continue;
        const colA = cleanStr(row[0]);
        const colB = cleanStr(row[1]);
        const colC = cleanStr(row[2]);

        if (colA.includes('كمية التشغيل') || colA.includes('اجمالى') || colC === 'النسب' || colC === 'الصافى') break;
        if (colA.includes('رصيد اليو')) continue;

        const batchNo = colC;
        const rowDateRaw = row[0];
        const totalInFromCol = totalCol >= 0 ? toNum(row[totalCol]) : 0;
        const outputQty = outputCol >= 0 ? toNum(row[outputCol]) : 0;
        const opNote = noteCol >= 0 ? cleanStr(row[noteCol]) : '';

        const items = [];
        for (const mc of matCols) {
          const w = toNum(row[mc.col]);
          if (w === 0) continue;
          const ratio = ratiosByCol[mc.col] !== undefined ? ratiosByCol[mc.col] : null;
          items.push({
            material_name: mc.name,
            received_weight: w,
            returned_weight: 0,
            net_input_weight: w,
            yield_ratio: ratio,
            expected_output_weight: ratio !== null ? Number((w * ratio).toFixed(3)) : 0,
            notes: '',
          });
        }

        if (!batchNo && items.length === 0 && totalInFromCol === 0 && outputQty === 0) continue;

        batches.push({
          batch_number: batchNo || String(batches.length + 1),
          date: toIsoDate(rowDateRaw),
          day_name: colB,
          furnace_operator: opNote,
          ingots_output_weight: outputQty,
          total_input_weight: items.length > 0 ? items.reduce((s, it) => s + it.net_input_weight, 0) : totalInFromCol,
          analysis_note: colB.includes('بدون تحليل') || opNote.includes('بدون تحليل') ? 'بدون تحليل' : '',
          notes: '',
          items,
        });
      }
    }
  }

  // Ensure any floor_balance items not in header are also included in materialsMap
  for (const [name, bal] of Object.entries(floorBalanceMap)) {
    if (!materialsMap.has(name)) {
      materialsMap.set(name, { name, sort_order: materialsMap.size + 1, floor_balance: bal });
    }
  }

  // ── 3. FURNACE FLOOR LOGS (`تفاصيل ` & `Sheet1` / `فرن حسام`) ──────────────
  const floor_logs = [];
  const wsDet = findSheet(wb, ['تفاصيل']);
  if (wsDet) {
    const rows = sheetToBoundedRows(wsDet, 500, 22);
    let hdrIdx = -1;
    for (let i = 0; i < Math.min(rows.length, 15); i++) {
      if (rows[i] && rows[i].some((c) => cleanStr(c).includes('رقم التشغيلة'))) {
        hdrIdx = i;
        break;
      }
    }
    if (hdrIdx >= 0) {
      const hdr = rows[hdrIdx];
      const matCols = [];
      let totalCol = -1;
      for (let c = 3; c < hdr.length; c++) {
        const lbl = cleanStr(hdr[c]);
        if (!lbl) continue;
        if (lbl.includes('الاجمالى')) {
          totalCol = c;
          break;
        }
        matCols.push({ col: c, name: lbl });
      }
      for (let i = hdrIdx + 1; i < rows.length; i++) {
        const row = rows[i];
        if (!row) continue;
        const colA = cleanStr(row[0]);
        const colC = cleanStr(row[2]);
        if (colA === 'Total' || colA.includes('ملخص') || colC.includes('البيان') || colC.includes('استلام البضاعة')) break;
        if (!colC) continue;

        let log_type = 'entry';
        if (colC.includes('خروج')) log_type = 'consumed';
        else if (colC.includes('مرتجع')) log_type = 'return';

        const materials_json = {};
        let matSum = 0;
        for (const mc of matCols) {
          const v = toNum(row[mc.col]);
          if (v !== 0) {
            materials_json[mc.name] = v;
            matSum += v;
          }
        }
        const total_weight = totalCol >= 0 ? toNum(row[totalCol]) : matSum;
        if (total_weight === 0 && Object.keys(materials_json).length === 0) continue;

        floor_logs.push({
          date: toIsoDate(row[1]),
          batch_number: colA,
          furnace_name: 'صالة التشغيل',
          log_type,
          materials_json,
          total_weight,
          ingots_count: 0,
          notes: colC,
        });
      }
    }
  }

  // `Sheet1` (`فرن حسام`)
  const wsSheet1 = wb.Sheets['Sheet1'];
  if (wsSheet1) {
    const rows = sheetToBoundedRows(wsSheet1, 150, 15);
    const furnaceTitle = cleanStr(rows[0]?.[1] || 'فرن حسام');
    let hdrIdx = -1;
    for (let i = 0; i < Math.min(rows.length, 10); i++) {
      if (rows[i] && rows[i].some((c) => cleanStr(c) === 'التاريخ')) {
        hdrIdx = i;
        break;
      }
    }
    if (hdrIdx >= 0) {
      const hdr = rows[hdrIdx];
      const matCols = [];
      let totCol = -1;
      let ingotsCol = -1;
      for (let c = 2; c < hdr.length; c++) {
        const lbl = cleanStr(hdr[c]);
        if (!lbl) continue;
        if (lbl.includes('الاجمالى')) { totCol = c; continue; }
        if (lbl.includes('القوالب')) { ingotsCol = c; continue; }
        matCols.push({ col: c, name: lbl });
      }
      for (let i = hdrIdx + 1; i < rows.length; i++) {
        const row = rows[i];
        if (!row) continue;
        const colA = cleanStr(row[0]);
        const colB = cleanStr(row[1]);
        if (colA.includes('الاجماليات') || colA.includes('ملخص')) break;
        if (!colB || colB.includes('الصافى')) continue; // Keep استلام & مرتجع (and ingots on الصافى -> capture if needed)

        const materials_json = {};
        let matSum = 0;
        for (const mc of matCols) {
          const v = toNum(row[mc.col]);
          if (v !== 0) {
            materials_json[mc.name] = v;
            matSum += v;
          }
        }
        const total_weight = totCol >= 0 ? toNum(row[totCol]) : matSum;
        const ingots_count = ingotsCol >= 0 ? toNum(row[ingotsCol]) : 0;
        if (total_weight === 0 && ingots_count === 0) continue;

        floor_logs.push({
          date: toIsoDate(row[0]),
          batch_number: '',
          furnace_name: furnaceTitle || 'فرن حسام',
          log_type: colB.includes('مرتجع') ? 'return' : 'entry',
          materials_json,
          total_weight,
          ingots_count,
          notes: colB,
        });
      }
    }
  }

  // ── 4. FURNACE WAGES (`اجور`) ─────────────────────────────────────────────
  const wages = [];
  const wsWages = findSheet(wb, ['اجور', 'أجور']);
  if (wsWages) {
    const rows = sheetToBoundedRows(wsWages, 400, 20);
    let currentFurnace = '';
    let currentPeriod = '';
    let mode = null; // 'simple' | 'bazzaz'

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (!row) continue;
      const colB = cleanStr(row[1]);
      const colE = cleanStr(row[4]);

      if (colB.includes('فرن') || colB.includes('مسبك')) {
        currentFurnace = colB;
      }
      if (colE.includes('الاجور') || colB.includes('اجور ومرتبات')) {
        currentPeriod = colE || colB;
      }

      if (colB === 'التاريخ' || cleanStr(row[2]) === 'اليوم') {
        const hdrJoined = row.map((x) => cleanStr(x)).join('|');
        mode = hdrJoined.includes('البظاظ') ? 'bazzaz' : 'simple';
        continue;
      }

      if (!mode) continue;

      // Summary / end of section rows: skip numeric SUM rows
      const hasQty = toNum(row[4]) !== 0;
      const hasAdvSimple = mode === 'simple' && toNum(row[7]) !== 0;
      const hasAdvBazzaz = mode === 'bazzaz' && toNum(row[12]) !== 0;
      const isSummaryLine =
        !colB && !cleanStr(row[2]) && !cleanStr(row[3]) &&
        (hasQty || hasAdvSimple || hasAdvBazzaz);
      if (isSummaryLine || colB.includes('الاجمال') || colB.includes('كنز')) {
        if (isSummaryLine) mode = null; // End of current table block
        continue;
      }

      const isAdvance = colB.includes('سلف');
      const isSettlement = colB.includes('تصفية');
      const isDatedRow = typeof row[1] === 'number' || /^\d{4}-\d{2}-\d{2}/.test(colB);

      if (!isDatedRow && !isAdvance && !isSettlement) continue;

      if (mode === 'simple') {
        const prod = toNum(row[4]);
        const rate = toNum(row[5]);
        const totWage = toNum(row[6]);
        const adv = toNum(row[7]);
        const net = toNum(row[8]);
        if (prod === 0 && totWage === 0 && adv === 0) continue;
        wages.push({
          period_title: currentPeriod,
          furnace_name: currentFurnace,
          date: isDatedRow ? toIsoDate(row[1]) : null,
          day_name: cleanStr(row[2]),
          batch_number: cleanStr(row[3]),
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
        const prod = toNum(row[4]);
        const bQty = toNum(row[5]);
        const bRatio = toNum(row[6]);
        const bMetal = toNum(row[7]);
        const netIng = toNum(row[8]);
        const bLabor = toNum(row[9]);
        const mLabor = toNum(row[10]);
        const totWage = toNum(row[11]);
        const adv = toNum(row[12]);
        const net = toNum(row[13]);
        const advHossam = toNum(row[15]);
        const advAhmed = toNum(row[16]);
        if (prod === 0 && bQty === 0 && totWage === 0 && adv === 0 && advHossam === 0 && advAhmed === 0) continue;

        wages.push({
          period_title: currentPeriod,
          furnace_name: currentFurnace,
          date: isDatedRow ? toIsoDate(row[1]) : null,
          day_name: cleanStr(row[2]),
          batch_number: cleanStr(row[3]),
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
  }

  // ── 5. DIESEL (`السولار`) ─────────────────────────────────────────────────
  const diesel = [];
  const wsDiesel = findSheet(wb, ['السولار', 'سولار', 'الجاز']);
  if (wsDiesel) {
    const rows = sheetToBoundedRows(wsDiesel, 200, 15);
    let hdrIdx = -1;
    for (let i = 0; i < Math.min(rows.length, 10); i++) {
      if (rows[i] && rows[i].some((c) => cleanStr(c).includes('اجمالى'))) {
        hdrIdx = i;
        break;
      }
    }
    if (hdrIdx >= 0) {
      for (let i = hdrIdx + 1; i < rows.length; i++) {
        const row = rows[i];
        if (!row) continue;
        const dateVal = row[1];
        if (!dateVal || (typeof dateVal === 'string' && (cleanStr(dateVal).includes('مستهلك') || cleanStr(dateVal).includes('مصهور')))) break;
        const totL = toNum(row[3]);
        const clarkL = toNum(row[4]);
        const netL = toNum(row[5]);
        const note = cleanStr(row[6]);
        const cost = toNum(row[10]);
        if (totL === 0 && netL === 0) continue;
        diesel.push({
          date: toIsoDate(dateVal),
          total_liters: totL,
          clark_cars_liters: clarkL,
          net_furnace_liters: netL || (totL - clarkL),
          unit_price: totL > 0 && cost > 0 ? Number((cost / totL).toFixed(2)) : 0,
          total_cost: cost,
          notes: note,
        });
      }
    }
  }

  return {
    materials: Array.from(materialsMap.values()),
    batches,
    floor_logs,
    wages,
    diesel,
  };
};

/**
 * Download an empty Phase 3 Production template (.xlsx) for clean manual start
 */
export const downloadProductionTemplate = () => {
  const wb = XLSX.utils.book_new();
  const batchWs = XLSX.utils.aoa_to_sheet([
    ['التاريخ', 'اليوم', 'رقم التشغيلة', 'الفرن / المشغل', 'حله وغطاء', 'خامات', 'بخاخات', 'قوالب (مخرجات)', 'ملاحظات'],
    ['2026-12-11', 'الخميس', '1', 'فرن حسام', 500, 300, 200, 890, 'مثال تشغيلة'],
  ]);
  const dieselWs = XLSX.utils.aoa_to_sheet([
    ['التاريخ', 'إجمالي / اللتر', 'استهلاك الكلارك والسيارات', 'التكلفة', 'البيان'],
    ['2026-12-11', 1000, 60, 21000, 'ملئ تنك الجاز للافران'],
  ]);
  XLSX.utils.book_append_sheet(wb, batchWs, 'حساب التشغيل');
  XLSX.utils.book_append_sheet(wb, dieselWs, 'السولار');
  XLSX.writeFile(wb, 'قالب_تشغيل_القوالب_المصنع.xlsx');
};
