const pool = require('../../config/db');
const { sendSuccess, sendError, getEffectiveBranchId } = require('../../utils/helpers');
const { normalizeArabicName, cleanDisplayName } = require('./arabicName.helper');
const { syncBranchMasterParties } = require('./factoryParties.controller');

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

const safeDate = (d) =>
  d && /^\d{4}-\d{2}-\d{2}$/.test(String(d).slice(0, 10))
    ? String(d).slice(0, 10)
    : new Date().toISOString().slice(0, 10);

const computeCustomerTx = (b) => {
  const sale_weight = num(b.sale_weight);
  const sale_return_weight = num(b.sale_return_weight);
  const sale_weight_discount = num(b.sale_weight_discount);
  const sale_net_weight = sale_weight - sale_return_weight - sale_weight_discount;
  const sale_price = num(b.sale_price);
  const allowed_discount = num(b.allowed_discount);
  const sale_total = (sale_net_weight * sale_price) - allowed_discount;

  const purchase_weight = num(b.purchase_weight);
  const purchase_return_weight = num(b.purchase_return_weight);
  const purchase_weight_discount = num(b.purchase_weight_discount);
  const purchase_net_weight = purchase_weight - purchase_return_weight - purchase_weight_discount;
  const purchase_price = num(b.purchase_price);
  const purchase_total = purchase_net_weight * purchase_price;
  const paid_amount = num(b.paid_amount);

  return {
    sale_weight, sale_return_weight, sale_weight_discount, sale_net_weight,
    sale_price, allowed_discount, sale_total,
    purchase_weight, purchase_return_weight, purchase_weight_discount, purchase_net_weight,
    purchase_price, purchase_total, paid_amount,
  };
};

const computeSupplierTx = (b) => {
  const port_weight = num(b.port_weight);
  const car_shortage = num(b.car_shortage);
  const actual_weight = num(b.actual_weight);
  const salsabeel_weight = num(b.salsabeel_weight);
  const return_weight = num(b.return_weight);
  const discount_weight = num(b.discount_weight);
  const net_weight = actual_weight - return_weight - discount_weight;
  const unit_price = num(b.unit_price);
  const total_amount = net_weight * unit_price;
  const adjustment_amount = num(b.adjustment_amount);
  const paid_amount = num(b.paid_amount);
  return {
    port_weight, car_shortage, actual_weight, salsabeel_weight,
    return_weight, discount_weight, net_weight, unit_price,
    total_amount, adjustment_amount, paid_amount,
  };
};

/**
 * POST /api/factory/parties/bulk-import
 * Smart multi-file, multi-sheet import with source-tagged sync & multi-role master linking
 */
const bulkImportWorkbooks = async (req, res, next) => {
  const client = await pool.connect();
  try {
    const branch_id = getEffectiveBranchId(req);
    const userId = req.user?.id || null;
    const {
      batch_label = 'استيراد مجمّع',
      sync_mode = 'smart_sync', // 'smart_sync' | 'append' | 'replace_module'
      datasets = [],
      alias_overrides = {}, // { [normName]: canonicalDisplayName }
    } = req.body;

    if (!Array.isArray(datasets) || datasets.length === 0) {
      return sendError(res, 'لا توجد أوراق صالحة للاستيراد', 422);
    }

    const resolveAliasName = (rawName) => {
      const clean = cleanDisplayName(rawName);
      const norm = normalizeArabicName(clean);
      if (norm && alias_overrides[norm]) {
        return cleanDisplayName(alias_overrides[norm]);
      }
      return clean;
    };

    await client.query('BEGIN');

    const filesSummary = datasets.map((d) => ({
      fileName: d.fileName || '',
      sheetName: d.sheetName || '',
      target: d.target,
      sourceKey: d.sourceKey || '',
    }));

    const batchIns = await client.query(
      `INSERT INTO factory_import_batches (branch_id, batch_label, files_summary, status, created_by)
       VALUES ($1, $2, $3::jsonb, 'committed', $4) RETURNING id`,
      [branch_id, String(batch_label).trim(), JSON.stringify(filesSummary), userId]
    );
    const batchId = batchIns.rows[0].id;

    // Preload existing entities keyed by normalized Arabic name
    const [custRows, itemRows, supRows, extRows] = await Promise.all([
      client.query(`SELECT id, name, account_category FROM factory_customers WHERE branch_id = $1`, [branch_id]),
      client.query(`SELECT id, name FROM factory_customer_items WHERE branch_id = $1`, [branch_id]),
      client.query(`SELECT id, name FROM factory_suppliers WHERE branch_id = $1`, [branch_id]),
      client.query(`SELECT id, name FROM factory_extrusion_suppliers WHERE branch_id = $1`, [branch_id]),
    ]);

    const custMap = new Map();
    for (const r of custRows.rows) custMap.set(normalizeArabicName(r.name), r);

    const itemSet = new Set(itemRows.rows.map((r) => normalizeArabicName(r.name)));

    const supMap = new Map();
    for (const r of supRows.rows) supMap.set(normalizeArabicName(r.name), r);

    const extMap = new Map();
    for (const r of extRows.rows) extMap.set(normalizeArabicName(r.name), r);

    const ensureCustomer = async (rawName, extra = {}) => {
      const clean = resolveAliasName(rawName);
      const norm = normalizeArabicName(clean);
      if (!norm || norm === '0') return null;
      const cat = extra.account_category || 'sections';
      const existing = custMap.get(norm);
      if (existing) {
        const mergedCat = existing.account_category !== cat ? 'both' : existing.account_category;
        if (mergedCat !== existing.account_category || extra.customer_code || extra.phone || extra.address || num(extra.opening_balance) !== 0) {
          await client.query(
            `UPDATE factory_customers
             SET customer_code = COALESCE(NULLIF($1, ''), customer_code),
                 phone = COALESCE(NULLIF($2, ''), phone),
                 address = COALESCE(NULLIF($3, ''), address),
                 account_category = $4,
                 opening_balance = CASE WHEN $5::numeric != 0 THEN $5::numeric ELSE opening_balance END,
                 is_active = true,
                 updated_at = NOW()
             WHERE id = $6`,
            [String(extra.customer_code || '').trim(), String(extra.phone || '').trim(), String(extra.address || '').trim(), mergedCat, num(extra.opening_balance), existing.id]
          );
          existing.account_category = mergedCat;
        }
        return existing;
      }
      const ins = await client.query(
        `INSERT INTO factory_customers (branch_id, customer_code, name, phone, address, account_category, opening_balance)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, name, account_category`,
        [branch_id, String(extra.customer_code || '').trim(), clean, String(extra.phone || '').trim(), String(extra.address || '').trim(), cat, num(extra.opening_balance)]
      );
      custMap.set(norm, ins.rows[0]);
      stats.customers++;
      return ins.rows[0];
    };

    const ensureSupplier = async (rawName, extra = {}) => {
      const clean = resolveAliasName(rawName);
      const norm = normalizeArabicName(clean);
      if (!norm || norm === '0') return null;
      const existing = supMap.get(norm);
      if (existing) {
        if (extra.supplier_code || extra.check_beneficiary || num(extra.opening_balance) !== 0) {
          await client.query(
            `UPDATE factory_suppliers
             SET supplier_code = COALESCE(NULLIF($1, ''), supplier_code),
                 check_beneficiary = COALESCE(NULLIF($2, ''), check_beneficiary),
                 opening_balance = CASE WHEN $3::numeric != 0 THEN $3::numeric ELSE opening_balance END,
                 is_active = true,
                 updated_at = NOW()
             WHERE id = $4`,
            [String(extra.supplier_code || '').trim(), String(extra.check_beneficiary || '').trim(), num(extra.opening_balance), existing.id]
          );
        }
        return existing.id;
      }
      const ins = await client.query(
        `INSERT INTO factory_suppliers (branch_id, supplier_code, name, check_beneficiary, opening_balance)
         VALUES ($1,$2,$3,$4,$5) RETURNING id, name`,
        [branch_id, String(extra.supplier_code || '').trim(), clean, String(extra.check_beneficiary || '').trim(), num(extra.opening_balance)]
      );
      supMap.set(norm, ins.rows[0]);
      stats.suppliers++;
      return ins.rows[0].id;
    };

    const ensureExtrusion = async (rawName, extra = {}) => {
      const clean = resolveAliasName(rawName);
      const norm = normalizeArabicName(clean);
      if (!norm || norm === '0') return null;
      const existing = extMap.get(norm);
      if (existing) {
        if (extra.supplier_code || extra.has_sales_mode) {
          await client.query(
            `UPDATE factory_extrusion_suppliers
             SET supplier_code = COALESCE(NULLIF($1, ''), supplier_code),
                 has_sales_mode = has_sales_mode OR $2,
                 is_active = true,
                 updated_at = NOW()
             WHERE id = $3`,
            [String(extra.supplier_code || '').trim(), !!extra.has_sales_mode, existing.id]
          );
        }
        return existing.id;
      }
      const ins = await client.query(
        `INSERT INTO factory_extrusion_suppliers (branch_id, supplier_code, name, has_sales_mode)
         VALUES ($1,$2,$3,$4) RETURNING id, name`,
        [branch_id, String(extra.supplier_code || '').trim(), clean, !!extra.has_sales_mode]
      );
      extMap.set(norm, ins.rows[0]);
      stats.extrusion_suppliers++;
      return ins.rows[0].id;
    };

    const stats = {
      customers: 0,
      items: 0,
      customer_transactions: 0,
      weight_matches: 0,
      suppliers: 0,
      supplier_transactions: 0,
      pending_sorting: 0,
      freights: 0,
      scales: 0,
      mold_scales: 0,
      extrusion_suppliers: 0,
      extrusion_transactions: 0,
      materials: 0,
      batches: 0,
      floor_logs: 0,
      wages: 0,
      diesel: 0,
      synced_sources_cleared: 0,
    };

    // Track which module tables were wiped in replace_module mode so we don't wipe twice in the same batch
    const replacedModules = new Set();

    const clearSourceIfNeeded = async (table, sourceKey, target) => {
      if (sync_mode === 'smart_sync' && sourceKey) {
        const del = await client.query(`DELETE FROM ${table} WHERE branch_id = $1 AND import_source_key = $2`, [branch_id, sourceKey]);
        stats.synced_sources_cleared += del.rowCount || 0;
      } else if (sync_mode === 'replace_module' && !replacedModules.has(`${table}:${target}`)) {
        replacedModules.add(`${table}:${target}`);
        if (table === 'factory_customer_transactions') {
          const cat = target === 'customers_management' ? 'management' : 'sections';
          await client.query(`DELETE FROM factory_customer_transactions WHERE branch_id = $1 AND account_category = $2`, [branch_id, cat]);
        } else {
          await client.query(`DELETE FROM ${table} WHERE branch_id = $1`, [branch_id]);
        }
      }
    };

    for (const ds of datasets) {
      const target = ds.target;
      if (!target || target === 'ignore') continue;
      const sourceKey = String(ds.sourceKey || `${ds.fileName || ''}::${ds.sheetName || ''}`).trim();

      // Clear previous version of same sourceKey (protects manual entries!)
      if (target === 'customers_sections' || target === 'customers_management') {
        await clearSourceIfNeeded('factory_customer_transactions', sourceKey, target);
      } else if (target === 'weight_matches') {
        await clearSourceIfNeeded('factory_customer_weight_matches', sourceKey, target);
      } else if (target === 'suppliers_ledger') {
        await clearSourceIfNeeded('factory_supplier_transactions', sourceKey, target);
      } else if (target === 'pending_sorting') {
        await clearSourceIfNeeded('factory_pending_sorting', sourceKey, target);
      } else if (target === 'car_freights') {
        await clearSourceIfNeeded('factory_car_freights', sourceKey, target);
      } else if (target === 'scales_suppliers') {
        await clearSourceIfNeeded('factory_supplier_scales', sourceKey, target);
      } else if (target === 'scales_molds') {
        await clearSourceIfNeeded('factory_mold_scales', sourceKey, target);
      } else if (target === 'extrusion') {
        await clearSourceIfNeeded('factory_extrusion_transactions', sourceKey, target);
      } else if (target === 'production_batches') {
        await clearSourceIfNeeded('factory_production_batches', sourceKey, target);
      } else if (target === 'production_floor_logs') {
        await clearSourceIfNeeded('factory_furnace_floor_logs', sourceKey, target);
      } else if (target === 'production_wages') {
        await clearSourceIfNeeded('factory_furnace_wages', sourceKey, target);
      } else if (target === 'production_diesel') {
        await clearSourceIfNeeded('factory_furnace_diesel', sourceKey, target);
      }

      // Insert records
      for (const c of ds.customers || []) {
        await ensureCustomer(c.name, c);
      }

      for (const it of ds.items || []) {
        const cleanItem = cleanDisplayName(it.name);
        const normItem = normalizeArabicName(cleanItem);
        if (!normItem || itemSet.has(normItem)) continue;
        await client.query(
          `INSERT INTO factory_customer_items (branch_id, item_code, name, unit, default_price, category)
           VALUES ($1,$2,$3,$4,$5,$6)`,
          [branch_id, String(it.item_code || '').trim(), cleanItem, it.unit || 'كيلو', num(it.default_price), it.category || 'sections']
        );
        itemSet.add(normItem);
        stats.items++;
      }

      for (const tx of ds.customer_transactions || []) {
        const cust = await ensureCustomer(tx.customer_name, { customer_code: tx.customer_code, account_category: tx.account_category || 'sections' });
        if (!cust) continue;
        const calc = computeCustomerTx(tx);
        if (calc.sale_weight === 0 && calc.sale_return_weight === 0 && calc.sale_weight_discount === 0 && calc.allowed_discount === 0 &&
            calc.purchase_weight === 0 && calc.purchase_return_weight === 0 && calc.purchase_weight_discount === 0 && calc.paid_amount === 0) {
          continue;
        }
        let vType = tx.voucher_type || 'credit_sale';
        if (!tx.voucher_type) {
          if (calc.purchase_total > 0) vType = 'purchase_offset';
          else if (calc.paid_amount > 0 && calc.sale_total === 0) vType = 'payment';
          else if (calc.sale_return_weight > 0 && calc.sale_weight === 0) vType = 'sale_return';
          else if (calc.allowed_discount !== 0 && calc.sale_net_weight === 0) vType = 'settlement';
        }
        await client.query(
          `INSERT INTO factory_customer_transactions (
            branch_id, customer_id, date, voucher_type, account_category, item_name,
            sale_weight, sale_return_weight, sale_weight_discount, sale_net_weight, sale_price, allowed_discount, sale_total,
            purchase_weight, purchase_return_weight, purchase_weight_discount, purchase_net_weight, purchase_price, purchase_total,
            paid_amount, payment_channel, reference_number, source_name, description, notes, created_by, import_batch_id, import_source_key
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28)`,
          [
            branch_id, cust.id, safeDate(tx.date), vType, tx.account_category || 'sections', cleanDisplayName(tx.item_name),
            calc.sale_weight, calc.sale_return_weight, calc.sale_weight_discount, calc.sale_net_weight, calc.sale_price, calc.allowed_discount, calc.sale_total,
            calc.purchase_weight, calc.purchase_return_weight, calc.purchase_weight_discount, calc.purchase_net_weight, calc.purchase_price, calc.purchase_total,
            calc.paid_amount, tx.payment_channel || 'cash', String(tx.reference_number || '').trim(), String(tx.source_name || '').trim(),
            String(tx.description || '').trim(), String(tx.notes || '').trim(), userId, batchId, sourceKey,
          ]
        );
        stats.customer_transactions++;
      }

      for (const wm of ds.weight_matches || []) {
        const cust = await ensureCustomer(wm.customer_name, { account_category: 'sections' });
        if (!cust) continue;
        await client.query(
          `INSERT INTO factory_customer_weight_matches (
            branch_id, customer_id, date, item_name, company1_name, company1_weight, company2_name, company2_weight,
            return_weight, customer_weight, notes, import_batch_id, import_source_key
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
          [
            branch_id, cust.id, safeDate(wm.date), cleanDisplayName(wm.item_name),
            wm.company1_name || 'تندا', num(wm.company1_weight), wm.company2_name || 'الهلال', num(wm.company2_weight),
            num(wm.return_weight), num(wm.customer_weight), String(wm.notes || '').trim(), batchId, sourceKey,
          ]
        );
        stats.weight_matches++;
      }

      for (const s of ds.suppliers || []) {
        await ensureSupplier(s.name, s);
      }

      for (const t of ds.supplier_transactions || []) {
        const supId = await ensureSupplier(t.supplier_name);
        if (!supId) continue;
        const calc = computeSupplierTx(t);
        if (calc.total_amount === 0 && calc.adjustment_amount === 0 && calc.paid_amount === 0 && calc.actual_weight === 0) continue;
        let vType = t.voucher_type || 'purchase';
        if (!t.voucher_type) {
          if (calc.paid_amount > 0 && calc.total_amount === 0) vType = 'payment';
          else if (calc.adjustment_amount !== 0 && calc.total_amount === 0) vType = 'settlement';
          else if (calc.return_weight > 0 && calc.actual_weight === 0) vType = 'return';
        }
        await client.query(
          `INSERT INTO factory_supplier_transactions (
            branch_id, supplier_id, date, voucher_type, item_name,
            port_weight, car_shortage, actual_weight, salsabeel_weight, return_weight, discount_weight, net_weight, unit_price, total_amount,
            adjustment_amount, paid_amount, payment_method, notes, notes_2, created_by, import_batch_id, import_source_key
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)`,
          [
            branch_id, supId, safeDate(t.date), vType, cleanDisplayName(t.item_name),
            calc.port_weight, calc.car_shortage, calc.actual_weight, calc.salsabeel_weight, calc.return_weight, calc.discount_weight, calc.net_weight, calc.unit_price, calc.total_amount,
            calc.adjustment_amount, calc.paid_amount, t.payment_method || 'cash', String(t.notes || '').trim(), String(t.notes_2 || '').trim(),
            userId, batchId, sourceKey,
          ]
        );
        stats.supplier_transactions++;
      }

      for (const p of ds.pending_sorting || []) {
        const supId = await ensureSupplier(p.supplier_name);
        await client.query(
          `INSERT INTO factory_pending_sorting (branch_id, supplier_id, supplier_name, date, scale_ticket_number, item_name, total_weight, return_weight, status, sorting_notes, notes, import_batch_id, import_source_key)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
          [branch_id, supId, resolveAliasName(p.supplier_name), safeDate(p.date), String(p.scale_ticket_number || '').trim(), cleanDisplayName(p.item_name), num(p.total_weight), num(p.return_weight), p.status || 'pending_sorting', String(p.sorting_notes || '').trim(), String(p.notes || '').trim(), batchId, sourceKey]
        );
        stats.pending_sorting++;
      }

      for (const f of ds.freights || []) {
        const supId = await ensureSupplier(f.supplier_name);
        await client.query(
          `INSERT INTO factory_car_freights (branch_id, date, supplier_id, supplier_name, material_source, weight_qty, cars_count, freight_per_car, deposit_amount, paid_amount, payment_source, notes, import_batch_id, import_source_key)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
          [branch_id, safeDate(f.date), supId, resolveAliasName(f.supplier_name), String(f.material_source || '').trim(), num(f.weight_qty), parseInt(f.cars_count || 1, 10), num(f.freight_per_car), num(f.deposit_amount), num(f.paid_amount), String(f.payment_source || '').trim(), String(f.notes || '').trim(), batchId, sourceKey]
        );
        stats.freights++;
      }

      for (const sc of ds.scales || []) {
        const sName = resolveAliasName(sc.supplier_name);
        const supId = sName ? (supMap.get(normalizeArabicName(sName))?.id || null) : null;
        await client.query(
          `INSERT INTO factory_supplier_scales (
            branch_id, supplier_id, supplier_name, date, entry_type, item_name,
            supplier_net_weight, salsabeel_weight, unit_price, total_amount, paid_amount, notes, notes_2, import_batch_id, import_source_key
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
          [branch_id, supId, sName, safeDate(sc.date), sc.entry_type || 'scale', cleanDisplayName(sc.item_name), num(sc.supplier_net_weight), num(sc.salsabeel_weight), num(sc.unit_price), num(sc.total_amount), num(sc.paid_amount), String(sc.notes || '').trim(), String(sc.notes_2 || '').trim(), batchId, sourceKey]
        );
        stats.scales++;
      }

      for (const ms of ds.mold_scales || []) {
        await client.query(
          `INSERT INTO factory_mold_scales (
            branch_id, date, party_name, item_name, opening_weight, from_suppliers, from_factory_production,
            customer_returns, issued_to_customers, issued_to_production, added_to_kristal, notes, import_batch_id, import_source_key
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
          [branch_id, safeDate(ms.date), resolveAliasName(ms.party_name), cleanDisplayName(ms.item_name) || 'قوالب تشغيل', num(ms.opening_weight), num(ms.from_suppliers), num(ms.from_factory_production), num(ms.customer_returns), num(ms.issued_to_customers), num(ms.issued_to_production), num(ms.added_to_kristal), String(ms.notes || '').trim(), batchId, sourceKey]
        );
        stats.mold_scales++;
      }

      for (const es of ds.extrusion_suppliers || []) {
        await ensureExtrusion(es.name, es);
      }

      for (const t of ds.extrusion_transactions || []) {
        const extId = await ensureExtrusion(t.supplier_name, { has_sales_mode: num(t.sale_total) !== 0 });
        if (!extId) continue;
        await client.query(
          `INSERT INTO factory_extrusion_transactions (
            branch_id, supplier_id, date, movement_type, item_name,
            raw_sent_weight, salsabeel_weight, profiles_received_weight, operation_price, operation_total,
            sale_weight, sale_price, sale_total, paid_amount, payment_channel, reference_number, directed_to, notes, created_by, import_batch_id, import_source_key
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)`,
          [
            branch_id, extId, safeDate(t.date), t.movement_type || 'raw_sent', cleanDisplayName(t.item_name),
            num(t.raw_sent_weight), num(t.salsabeel_weight), num(t.profiles_received_weight), num(t.operation_price), num(t.operation_total),
            num(t.sale_weight), num(t.sale_price), num(t.sale_total), num(t.paid_amount), t.payment_channel || 'cash',
            String(t.reference_number || '').trim(), String(t.directed_to || '').trim(), String(t.notes || '').trim(),
            userId, batchId, sourceKey,
          ]
        );
        stats.extrusion_transactions++;
      }

      for (let i = 0; i < (ds.materials || []).length; i++) {
        const m = ds.materials[i];
        const mName = cleanDisplayName(m.name);
        if (!mName) continue;
        await client.query(
          `INSERT INTO factory_production_materials (branch_id, name, sort_order, floor_balance, notes, is_active)
           VALUES ($1,$2,$3,$4,$5,true)
           ON CONFLICT (branch_id, name) DO UPDATE
           SET floor_balance = CASE WHEN EXCLUDED.floor_balance <> 0 THEN EXCLUDED.floor_balance ELSE factory_production_materials.floor_balance END,
               updated_at = NOW()`,
          [branch_id, mName, parseInt(m.sort_order ?? i + 1, 10), num(m.floor_balance), String(m.notes || '').trim()]
        );
        stats.materials++;
      }

      for (const b of ds.batches || []) {
        const items = Array.isArray(b.items) ? b.items : [];
        const totalIn = num(b.total_input_weight) || items.reduce((s, it) => s + num(it.net_input_weight), 0);
        const ingotsOut = num(b.ingots_output_weight);
        const expectedOut = items.reduce((s, it) => s + num(it.expected_output_weight), 0);
        const variance = expectedOut > 0 || ingotsOut > 0 ? Number((ingotsOut - expectedOut).toFixed(3)) : 0;
        const yieldPct = totalIn > 0 ? Number(((ingotsOut / totalIn) * 100).toFixed(3)) : 0;

        const bRes = await client.query(
          `INSERT INTO factory_production_batches
            (branch_id, batch_number, date, day_name, furnace_operator, total_input_weight, ingots_output_weight,
             expected_output_weight, variance_weight, actual_yield_pct, analysis_note, notes, created_by, import_batch_id, import_source_key)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id`,
          [branch_id, String(b.batch_number || '').trim(), safeDate(b.date), String(b.day_name || '').trim(), String(b.furnace_operator || '').trim(), totalIn, ingotsOut, expectedOut, variance, yieldPct, String(b.analysis_note || '').trim(), String(b.notes || '').trim(), userId, batchId, sourceKey]
        );
        const prodBatchId = bRes.rows[0].id;
        for (const it of items) {
          await client.query(`INSERT INTO factory_production_materials (branch_id, name, is_active) VALUES ($1,$2,true) ON CONFLICT (branch_id, name) DO NOTHING`, [branch_id, it.material_name]);
          await client.query(
            `INSERT INTO factory_production_batch_items (branch_id, batch_id, material_name, received_weight, returned_weight, net_input_weight, yield_ratio, expected_output_weight, notes)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
            [branch_id, prodBatchId, it.material_name, num(it.received_weight), num(it.returned_weight), num(it.net_input_weight), it.yield_ratio ?? null, num(it.expected_output_weight), String(it.notes || '').trim()]
          );
        }
        stats.batches++;
      }

      for (const fl of ds.floor_logs || []) {
        const matObj = fl.materials_json && typeof fl.materials_json === 'object' ? fl.materials_json : {};
        await client.query(
          `INSERT INTO factory_furnace_floor_logs
            (branch_id, date, batch_number, furnace_name, log_type, materials_json, total_weight, ingots_count, notes, created_by, import_batch_id, import_source_key)
           VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,$11,$12)`,
          [
            branch_id,
            safeDate(fl.date),
            String(fl.batch_number || '').trim(),
            String(fl.furnace_name || '').trim(),
            fl.log_type || 'entry',
            JSON.stringify(matObj),
            num(fl.total_weight),
            num(fl.ingots_count),
            String(fl.notes || '').trim(),
            userId,
            batchId,
            sourceKey,
          ]
        );
        stats.floor_logs++;
      }

      for (const w of ds.wages || []) {
        await client.query(
          `INSERT INTO factory_furnace_wages
            (branch_id, period_title, furnace_name, date, day_name, batch_number, row_type,
             production_qty, unit_rate, bazzaz_qty, bazzaz_ratio, bazzaz_metal_qty, net_ingots_qty,
             bazzaz_labor_cost, material_labor_cost, total_wage, advance_amount, advance_hossam, advance_ahmed, net_due, notes,
             created_by, import_batch_id, import_source_key)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24)`,
          [
            branch_id,
            String(w.period_title || '').trim(),
            String(w.furnace_name || '').trim(),
            w.date ? safeDate(w.date) : null,
            String(w.day_name || '').trim(),
            String(w.batch_number || '').trim(),
            w.row_type || 'production',
            num(w.production_qty),
            num(w.unit_rate),
            num(w.bazzaz_qty),
            num(w.bazzaz_ratio),
            num(w.bazzaz_metal_qty),
            num(w.net_ingots_qty),
            num(w.bazzaz_labor_cost),
            num(w.material_labor_cost),
            num(w.total_wage),
            num(w.advance_amount),
            num(w.advance_hossam),
            num(w.advance_ahmed),
            num(w.net_due),
            String(w.notes || '').trim(),
            userId,
            batchId,
            sourceKey,
          ]
        );
        stats.wages++;
      }

      for (const d of ds.diesel || []) {
        await client.query(
          `INSERT INTO factory_furnace_diesel
            (branch_id, date, total_liters, clark_cars_liters, net_furnace_liters, unit_price, total_cost, notes, created_by, import_batch_id, import_source_key)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
          [branch_id, safeDate(d.date), num(d.total_liters), num(d.clark_cars_liters), num(d.net_furnace_liters), num(d.unit_price), num(d.total_cost), String(d.notes || '').trim(), userId, batchId, sourceKey]
        );
        stats.diesel++;
      }
    }

    // Link all existing + newly imported profiles to unified 360° master parties
    const linkedMasterCount = await syncBranchMasterParties(client, branch_id);

    await client.query(
      `UPDATE factory_import_batches SET stats_json = $1::jsonb WHERE id = $2`,
      [JSON.stringify({ ...stats, linked_master_parties: linkedMasterCount }), batchId]
    );

    await client.query('COMMIT');
    return sendSuccess(
      res,
      { batch_id: batchId, stats: { ...stats, linked_master_parties: linkedMasterCount } },
      201,
      'تم تنفيذ الاستيراد المجمّع وربط الحسابات الموحدة بنجاح'
    );
  } catch (err) {
    await client.query('ROLLBACK');
    next(err);
  } finally {
    client.release();
  }
};

/**
 * GET /api/factory/parties/import-batches
 */
const getImportBatches = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    const resQ = await pool.query(
      `SELECT id, batch_label, files_summary, stats_json, status, created_at, reverted_at
       FROM factory_import_batches
       WHERE branch_id = $1
       ORDER BY id DESC LIMIT 50`,
      [branch_id]
    );
    return sendSuccess(res, { batches: resQ.rows });
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/factory/parties/import-batches/:batchId/undo
 * Safely reverts every record imported by this specific batch (manual entries untouched)
 */
const undoImportBatch = async (req, res, next) => {
  const client = await pool.connect();
  try {
    const branch_id = getEffectiveBranchId(req);
    const batchId = parseInt(req.params.batchId, 10);
    await client.query('BEGIN');

    const bQ = await client.query(
      `SELECT * FROM factory_import_batches WHERE id = $1 AND branch_id = $2 FOR UPDATE`,
      [batchId, branch_id]
    );
    if (!bQ.rows[0]) {
      await client.query('ROLLBACK');
      return sendError(res, 'دفعة الاستيراد غير موجودة', 404);
    }
    if (bQ.rows[0].status === 'reverted') {
      await client.query('ROLLBACK');
      return sendError(res, 'تم التراجع عن هذه الدفعة بالفعل', 400);
    }

    const tables = [
      'factory_customer_transactions',
      'factory_customer_weight_matches',
      'factory_supplier_transactions',
      'factory_supplier_scales',
      'factory_mold_scales',
      'factory_pending_sorting',
      'factory_car_freights',
      'factory_extrusion_transactions',
      'factory_production_batches',
      'factory_furnace_floor_logs',
      'factory_furnace_wages',
      'factory_furnace_diesel',
    ];

    let deletedRows = 0;
    for (const tbl of tables) {
      const del = await client.query(`DELETE FROM ${tbl} WHERE branch_id = $1 AND import_batch_id = $2`, [branch_id, batchId]);
      deletedRows += del.rowCount || 0;
    }

    await client.query(`UPDATE factory_import_batches SET status = 'reverted', reverted_at = NOW() WHERE id = $1`, [batchId]);
    await client.query('COMMIT');
    return sendSuccess(res, { batch_id: batchId, deleted_rows: deletedRows }, 200, `تم التراجع عن الدفعة وحذف ${deletedRows} سجل مستورد بنجاح دون المساس بالقيود اليدوية`);
  } catch (err) {
    await client.query('ROLLBACK');
    next(err);
  } finally {
    client.release();
  }
};

module.exports = {
  bulkImportWorkbooks,
  getImportBatches,
  undoImportBatch,
};
