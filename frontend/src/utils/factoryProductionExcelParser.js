import * as XLSX from 'xlsx';
import { analyzeWorkbookSync } from './smartFactoryExcelEngine.js';

/**
 * Parse `حساب تشغيل القوالب.xlsx` into normalized Phase 3 records via the shared
 * unified engine in `smartFactoryExcelEngine.js` (single source of truth):
 * - materials (from `حساب التشغيل ` headers + `الموجود رصيد للافران ` floor_balance)
 * - batches (from `حساب التشغيل ` rows + ratios in row `النسب`)
 * - floor_logs (from `تفاصيل ` and `Sheet1` / `فرن حسام`)
 * - wages (from `اجور`)
 * - diesel (from `السولار`)
 */
export const parseProductionWorkbook = (arrayBuffer) => {
  const wb = XLSX.read(new Uint8Array(arrayBuffer), { type: 'array', cellDates: false });
  const analyzed = analyzeWorkbookSync(wb, 'حساب تشغيل القوالب.xlsx');

  const floorBalanceMap = {};
  const materialsMap = new Map();
  const batches = [];
  const floor_logs = [];
  const wages = [];
  const diesel = [];

  for (const sh of analyzed) {
    if (sh.selectedTarget === 'ignore') continue;
    const p = sh.payload;
    if (sh.selectedTarget === 'production_floor_balance') {
      for (const m of p.materials) {
        floorBalanceMap[m.name] = (floorBalanceMap[m.name] || 0) + (m.floor_balance || 0);
      }
    } else if (sh.selectedTarget === 'production_batches') {
      for (const m of p.materials) {
        if (!materialsMap.has(m.name)) {
          materialsMap.set(m.name, { name: m.name, sort_order: m.sort_order || materialsMap.size + 1, floor_balance: 0 });
        }
      }
      batches.push(...p.batches);
    } else if (sh.selectedTarget === 'production_floor_logs') {
      floor_logs.push(...p.floor_logs);
    } else if (sh.selectedTarget === 'production_wages') {
      wages.push(...p.wages);
    } else if (sh.selectedTarget === 'production_diesel') {
      diesel.push(...p.diesel);
    }
  }

  for (const [name, bal] of Object.entries(floorBalanceMap)) {
    if (materialsMap.has(name)) {
      materialsMap.get(name).floor_balance = bal;
    } else {
      materialsMap.set(name, { name, sort_order: materialsMap.size + 1, floor_balance: bal });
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
