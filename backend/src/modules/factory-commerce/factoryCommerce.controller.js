const pool = require('../../config/db');
const { sendSuccess, sendError, paginate, getEffectiveBranchId } = require('../../utils/helpers');
const { syncInflowToTreasury, syncOutflowToExpenses } = require('../factory-reports/factorySync.helper');

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

const safeDate = (d) =>
  d && /^\d{4}-\d{2}-\d{2}$/.test(String(d).slice(0, 10))
    ? String(d).slice(0, 10)
    : new Date().toISOString().slice(0, 10);

const PARTY_LABELS = {
  customer: 'عميل',
  supplier: 'مورد خامات',
  extrusion: 'مصنع تشغيل',
};

const nextInvoiceNo = async (client, table, branch_id, prefix) => {
  const res = await client.query(`SELECT COUNT(*) FROM ${table} WHERE branch_id = $1`, [branch_id]);
  const seq = parseInt(res.rows[0].count || 0, 10) + 1;
  return `${prefix}-${String(seq).padStart(4, '0')}`;
};

const resolveParty = async (client, branch_id, party_type, party_id) => {
  if (party_type === 'customer') {
    const q = await client.query(
      `SELECT id, name, customer_code AS code FROM factory_customers WHERE id = $1 AND branch_id = $2 AND is_active = true`,
      [party_id, branch_id]
    );
    return q.rows[0] ? { ...q.rows[0], party_type: 'customer', type_label: PARTY_LABELS.customer } : null;
  }
  if (party_type === 'supplier') {
    const q = await client.query(
      `SELECT id, name, supplier_code AS code FROM factory_suppliers WHERE id = $1 AND branch_id = $2 AND is_active = true`,
      [party_id, branch_id]
    );
    return q.rows[0] ? { ...q.rows[0], party_type: 'supplier', type_label: PARTY_LABELS.supplier } : null;
  }
  if (party_type === 'extrusion') {
    const q = await client.query(
      `SELECT id, name, supplier_code AS code FROM factory_extrusion_suppliers WHERE id = $1 AND branch_id = $2 AND is_active = true`,
      [party_id, branch_id]
    );
    return q.rows[0] ? { ...q.rows[0], party_type: 'extrusion', type_label: PARTY_LABELS.extrusion } : null;
  }
  return null;
};

// ═════════════════════════════════════════════════════════════════════════════
// 1. UNIFIED PARTIES (عملاء + موردين خامات + مصانع تشغيل) WITH TYPE LABEL
// ═════════════════════════════════════════════════════════════════════════════

const formatBalanceLabel = (signedForUs) => {
  const val = Number(signedForUs || 0);
  if (val > 0.01) return `عليه مديونية ${val.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ج.م`;
  if (val < -0.01) return `له رصيد ${Math.abs(val).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ج.م`;
  return 'حساب خالص (0.00 ج.م)';
};

const getUnifiedParties = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    const [custRes, supRes, extRes] = await Promise.all([
      pool.query(
        `SELECT fc.id, fc.customer_code AS code, fc.name, fc.account_category,
                (fc.opening_balance + COALESCE(SUM(t.sale_total - t.purchase_total - t.paid_amount), 0)) AS net_balance
         FROM factory_customers fc
         LEFT JOIN factory_customer_transactions t ON t.customer_id = fc.id
         WHERE fc.branch_id = $1 AND fc.is_active = true
         GROUP BY fc.id ORDER BY fc.name ASC`,
        [branch_id]
      ),
      pool.query(
        `SELECT fs.id, fs.supplier_code AS code, fs.name,
                (fs.opening_balance + COALESCE(SUM(t.total_amount - t.paid_amount - t.adjustment_amount), 0)) AS net_balance
         FROM factory_suppliers fs
         LEFT JOIN factory_supplier_transactions t ON t.supplier_id = fs.id
         WHERE fs.branch_id = $1 AND fs.is_active = true
         GROUP BY fs.id ORDER BY fs.name ASC`,
        [branch_id]
      ),
      pool.query(
        `SELECT es.id, es.supplier_code AS code, es.name,
                (es.opening_weight_balance + COALESCE(SUM(t.raw_sent_weight - t.profiles_received_weight), 0)) AS remaining_weight,
                (es.opening_money_balance + COALESCE(SUM(t.operation_total - t.sale_total - t.paid_amount), 0)) AS net_balance
         FROM factory_extrusion_suppliers es
         LEFT JOIN factory_extrusion_transactions t ON t.supplier_id = es.id
         WHERE es.branch_id = $1 AND es.is_active = true
         GROUP BY es.id ORDER BY es.name ASC`,
        [branch_id]
      ),
    ]);

    const parties = [
      ...custRes.rows.map((r) => {
        const nb = num(r.net_balance);
        return {
          key: `customer:${r.id}`,
          party_type: 'customer',
          party_id: r.id,
          code: r.code || '',
          name: r.name,
          type_label: PARTY_LABELS.customer,
          display_name: `[عميل] ${r.name}`,
          current_balance: nb,
          signed_balance_for_us: nb, // >0 عليه، <0 له
          balance_label: formatBalanceLabel(nb),
          remaining_weight: 0,
        };
      }),
      ...supRes.rows.map((r) => {
        const nb = num(r.net_balance); // >0 له مستحقات علينا، <0 لنا عنده
        const signed = -nb;
        return {
          key: `supplier:${r.id}`,
          party_type: 'supplier',
          party_id: r.id,
          code: r.code || '',
          name: r.name,
          type_label: PARTY_LABELS.supplier,
          display_name: `[مورد خامات] ${r.name}`,
          current_balance: nb,
          signed_balance_for_us: signed,
          balance_label: formatBalanceLabel(signed),
          remaining_weight: 0,
        };
      }),
      ...extRes.rows.map((r) => {
        const nb = num(r.net_balance);
        const signed = -nb;
        return {
          key: `extrusion:${r.id}`,
          party_type: 'extrusion',
          party_id: r.id,
          code: r.code || '',
          name: r.name,
          type_label: PARTY_LABELS.extrusion,
          display_name: `[مصنع تشغيل] ${r.name}`,
          current_balance: nb,
          signed_balance_for_us: signed,
          balance_label: formatBalanceLabel(signed),
          remaining_weight: num(r.remaining_weight),
        };
      }),
    ];

    return sendSuccess(res, { parties });
  } catch (err) {
    next(err);
  }
};

// ═════════════════════════════════════════════════════════════════════════════
// 2. CATALOG, SYNC & WAREHOUSE ITEM-TO-ITEM WEIGHT TRANSFER & MOVEMENTS
// ═════════════════════════════════════════════════════════════════════════════

const getCatalog = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    const [invRes, matRes, itemRes] = await Promise.all([
      pool.query(
        `SELECT id, product, company, weight_quantity, issued_quantity, available_quantity, count, issued_rolls, price_per_kg
         FROM inventory WHERE branch_id = $1 ORDER BY available_quantity DESC, product ASC`,
        [branch_id]
      ),
      pool.query(`SELECT id, name, floor_balance FROM factory_production_materials WHERE branch_id = $1 AND is_active = true ORDER BY sort_order ASC, name ASC`, [branch_id]),
      pool.query(`SELECT id, name, unit, default_price, category FROM factory_customer_items WHERE branch_id = $1 AND is_active = true ORDER BY name ASC`, [branch_id]),
    ]);

    const namesMap = new Map();
    for (const r of invRes.rows) {
      namesMap.set(r.product.trim().toLowerCase(), { name: r.product.trim(), source: 'inventory', category: r.company || 'خامات وخردة' });
    }
    for (const m of matRes.rows) {
      const k = m.name.trim().toLowerCase();
      if (!namesMap.has(k)) namesMap.set(k, { name: m.name.trim(), source: 'production_materials', category: 'خامات وخردة' });
    }
    for (const it of itemRes.rows) {
      const k = it.name.trim().toLowerCase();
      if (!namesMap.has(k)) namesMap.set(k, { name: it.name.trim(), source: 'customer_items', category: it.category === 'sections' ? 'قطاعات ألومنيوم' : 'قوالب منتجة', default_price: num(it.default_price) });
    }

    return sendSuccess(res, {
      inventory: invRes.rows.map((r) => ({
        ...r,
        weight_quantity: num(r.weight_quantity),
        issued_quantity: num(r.issued_quantity),
        available_quantity: num(r.available_quantity),
        price_per_kg: num(r.price_per_kg),
      })),
      known_items: Array.from(namesMap.values()),
    });
  } catch (err) {
    next(err);
  }
};

const syncCatalogToInventory = async (req, res, next) => {
  const client = await pool.connect();
  try {
    const branch_id = getEffectiveBranchId(req);
    await client.query('BEGIN');

    const [matRes, itemRes, invRes] = await Promise.all([
      client.query(`SELECT name FROM factory_production_materials WHERE branch_id = $1 AND is_active = true`, [branch_id]),
      client.query(`SELECT name, default_price, category FROM factory_customer_items WHERE branch_id = $1 AND is_active = true`, [branch_id]),
      client.query(`SELECT LOWER(TRIM(product)) AS key FROM inventory WHERE branch_id = $1`, [branch_id]),
    ]);

    const existingKeys = new Set(invRes.rows.map((r) => r.key));
    let added = 0;

    for (const m of matRes.rows) {
      const k = String(m.name || '').trim().toLowerCase();
      if (!k || existingKeys.has(k)) continue;
      existingKeys.add(k);
      await client.query(
        `INSERT INTO inventory (branch_id, date, company, product, weight_quantity, count, roll_price, price_per_kg, issued_quantity, issued_rolls, total, notes)
         VALUES ($1, CURRENT_DATE, 'خامات وخردة', $2, 0, 0, 0, 0, 0, 0, 0, 'تهيئة من دليل خامات التشغيل')`,
        [branch_id, m.name.trim()]
      );
      added++;
    }

    for (const it of itemRes.rows) {
      const k = String(it.name || '').trim().toLowerCase();
      if (!k || existingKeys.has(k)) continue;
      existingKeys.add(k);
      const comp = it.category === 'sections' ? 'قطاعات ألومنيوم' : 'قوالب منتجة';
      await client.query(
        `INSERT INTO inventory (branch_id, date, company, product, weight_quantity, count, roll_price, price_per_kg, issued_quantity, issued_rolls, total, notes)
         VALUES ($1, CURRENT_DATE, $2, $3, 0, 0, 0, $4, 0, 0, 0, 'تهيئة من دليل أصناف المصنع')`,
        [branch_id, comp, it.name.trim(), num(it.default_price)]
      );
      added++;
    }

    await client.query('COMMIT');
    return sendSuccess(res, { added }, 200, added > 0 ? `تم تعريف ${added} صنف/خامة جديد في المخزن` : 'جميع الخامات والأصناف معرّفة بالفعل بالمخزن');
  } catch (err) {
    await client.query('ROLLBACK');
    next(err);
  } finally {
    client.release();
  }
};

const transferWeightBetweenItems = async (req, res, next) => {
  const client = await pool.connect();
  try {
    const branch_id = getEffectiveBranchId(req);
    const { from_inventory_id, to_inventory_id, to_product, to_company = 'قوالب منتجة', weight, date, notes = '' } = req.body;
    const reqW = num(weight);

    if (!from_inventory_id || reqW <= 0) {
      return sendError(res, 'يرجى تحديد الصنف المحول منه والوزن الصحيح أكبر من الصفر');
    }

    await client.query('BEGIN');
    const srcQ = await client.query(`SELECT * FROM inventory WHERE id = $1 AND branch_id = $2 FOR UPDATE`, [from_inventory_id, branch_id]);
    if (srcQ.rows.length === 0) {
      await client.query('ROLLBACK');
      return sendError(res, 'الصنف المصدر غير موجود بالمخزن', 404);
    }
    const src = srcQ.rows[0];
    const avail = num(src.available_quantity);
    if (reqW > avail) {
      await client.query('ROLLBACK');
      return sendError(res, `الوزن المتاح من "${src.product}" هو ${avail} كجم فقط ولا يكفي لترحيل ${reqW} كجم`, 400);
    }

    let destRow = null;
    if (to_inventory_id) {
      if (Number(to_inventory_id) === Number(from_inventory_id)) {
        await client.query('ROLLBACK');
        return sendError(res, 'لا يمكن ترحيل الوزن إلى نفس الصنف');
      }
      const dQ = await client.query(`SELECT * FROM inventory WHERE id = $1 AND branch_id = $2 FOR UPDATE`, [to_inventory_id, branch_id]);
      if (dQ.rows.length === 0) {
        await client.query('ROLLBACK');
        return sendError(res, 'الصنف المحول إليه غير موجود بالمخزن', 404);
      }
      destRow = dQ.rows[0];
    } else if (to_product && String(to_product).trim()) {
      const cleanProd = String(to_product).trim();
      if (cleanProd.toLowerCase() === src.product.trim().toLowerCase() && String(to_company || '').trim().toLowerCase() === String(src.company || '').trim().toLowerCase()) {
        await client.query('ROLLBACK');
        return sendError(res, 'لا يمكن ترحيل الوزن إلى نفس الصنف');
      }
      const dQ = await client.query(
        `SELECT * FROM inventory WHERE branch_id = $1 AND LOWER(TRIM(product)) = LOWER(TRIM($2)) AND LOWER(TRIM(COALESCE(company,''))) = LOWER(TRIM($3)) ORDER BY id DESC LIMIT 1 FOR UPDATE`,
        [branch_id, cleanProd, String(to_company || '').trim()]
      );
      if (dQ.rows.length > 0) {
        destRow = dQ.rows[0];
      } else {
        const ins = await client.query(
          `INSERT INTO inventory (branch_id, date, company, product, weight_quantity, count, roll_price, price_per_kg, issued_quantity, issued_rolls, total, notes)
           VALUES ($1, $2, $3, $4, 0, 0, 0, 0, 0, 0, 0, $5) RETURNING *`,
          [branch_id, safeDate(date), String(to_company || '').trim(), cleanProd, `مستلم بترحيل وزن من ${src.product}`]
        );
        destRow = ins.rows[0];
      }
    } else {
      await client.query('ROLLBACK');
      return sendError(res, 'يرجى تحديد الصنف المحول إليه');
    }

    // Deduct from source & add to destination
    await client.query(`UPDATE inventory SET issued_quantity = COALESCE(issued_quantity, 0) + $1, updated_at = NOW() WHERE id = $2`, [reqW, src.id]);
    await client.query(`UPDATE inventory SET weight_quantity = COALESCE(weight_quantity, 0) + $1, date = $2, updated_at = NOW() WHERE id = $3`, [reqW, safeDate(date), destRow.id]);

    const dt = safeDate(date);
    await client.query(
      `INSERT INTO factory_inventory_movements (branch_id, date, inventory_id, item_name, movement_type, weight_delta, reference_type, reference_id, party_label, notes, created_by)
       VALUES ($1,$2,$3,$4,'transfer_between_items_out',$5,'item_transfer',$6,$7,$8,$9)`,
      [branch_id, dt, src.id, src.product, -reqW, destRow.id, `إلى: ${destRow.product}`, String(notes || '').trim(), req.user?.id || null]
    );
    await client.query(
      `INSERT INTO factory_inventory_movements (branch_id, date, inventory_id, item_name, movement_type, weight_delta, reference_type, reference_id, party_label, notes, created_by)
       VALUES ($1,$2,$3,$4,'transfer_between_items_in',$5,'item_transfer',$6,$7,$8,$9)`,
      [branch_id, dt, destRow.id, destRow.product, reqW, src.id, `من: ${src.product}`, String(notes || '').trim(), req.user?.id || null]
    );

    await client.query('COMMIT');
    return sendSuccess(res, { from_id: src.id, to_id: destRow.id, weight: reqW }, 200, `تم ترحيل ${reqW} كجم من "${src.product}" إلى "${destRow.product}" بنجاح`);
  } catch (err) {
    await client.query('ROLLBACK');
    next(err);
  } finally {
    client.release();
  }
};

const getInventoryMovements = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    const { inventoryId } = req.params;
    const resRows = await pool.query(
      `SELECT * FROM factory_inventory_movements WHERE branch_id = $1 AND inventory_id = $2 ORDER BY date DESC, id DESC LIMIT 100`,
      [branch_id, inventoryId]
    );
    return sendSuccess(res, {
      movements: resRows.rows.map((r) => ({ ...r, weight_delta: num(r.weight_delta) })),
    });
  } catch (err) {
    next(err);
  }
};

// ═════════════════════════════════════════════════════════════════════════════
// 3. FACTORY SALES (مبيعات المصنع المرتبطة بالمخزن والعملاء/الموردين والخزينة)
// ═════════════════════════════════════════════════════════════════════════════

const getSales = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    const { party_type = 'all', dateFrom, dateTo, search, page = 1, limit = 100 } = req.query;
    const { limit: lim, offset } = paginate(page, limit);

    const params = [branch_id];
    let pIdx = 2;
    let where = `WHERE branch_id = $1`;

    if (party_type && party_type !== 'all') {
      where += ` AND party_type = $${pIdx++}`;
      params.push(party_type);
    }
    if (dateFrom) {
      where += ` AND date >= $${pIdx++}`;
      params.push(dateFrom);
    }
    if (dateTo) {
      where += ` AND date <= $${pIdx++}`;
      params.push(dateTo);
    }
    if (search && search.trim()) {
      where += ` AND (party_name ILIKE $${pIdx} OR item_name ILIKE $${pIdx} OR invoice_number ILIKE $${pIdx} OR COALESCE(notes,'') ILIKE $${pIdx})`;
      params.push(`%${search.trim()}%`);
      pIdx++;
    }

    const sumRes = await pool.query(
      `SELECT COUNT(*) AS count, COALESCE(SUM(net_weight),0) AS total_weight, COALESCE(SUM(total_amount),0) AS total_amount, COALESCE(SUM(paid_amount),0) AS total_paid
       FROM factory_sales ${where}`,
      params
    );
    const dataRes = await pool.query(
      `SELECT * FROM factory_sales ${where} ORDER BY date DESC, id DESC LIMIT $${pIdx} OFFSET $${pIdx + 1}`,
      [...params, lim, offset]
    );

    const sRow = sumRes.rows[0] || {};
    const totalCount = parseInt(sRow.count || 0, 10);

    return sendSuccess(res, {
      sales: dataRes.rows.map((r) => ({
        ...r,
        party_type_label: PARTY_LABELS[r.party_type] || r.party_type,
        gross_weight: num(r.gross_weight),
        return_weight: num(r.return_weight),
        discount_weight: num(r.discount_weight),
        net_weight: num(r.net_weight),
        unit_price: num(r.unit_price),
        allowed_discount: num(r.allowed_discount),
        total_amount: num(r.total_amount),
        paid_amount: num(r.paid_amount),
        offset_return_weight: num(r.offset_return_weight),
        offset_return_price: num(r.offset_return_price),
        offset_return_amount: num(r.offset_return_amount),
        apply_return_offset: Boolean(r.apply_return_offset),
      })),
      summary: {
        count: totalCount,
        total_weight: num(sRow.total_weight),
        total_amount: num(sRow.total_amount),
        total_paid: num(sRow.total_paid),
      },
      pagination: { page: parseInt(page, 10), limit: lim, total: totalCount, totalPages: Math.max(1, Math.ceil(totalCount / lim)) },
    });
  } catch (err) {
    next(err);
  }
};

const createSale = async (req, res, next) => {
  const client = await pool.connect();
  try {
    const branch_id = getEffectiveBranchId(req);
    const {
      date,
      party_type = 'customer',
      party_id,
      inventory_id,
      gross_weight = 0,
      return_weight = 0,
      discount_weight = 0,
      unit_price = 0,
      allowed_discount = 0,
      paid_amount = 0,
      payment_channel = 'cash',
      reference_number = '',
      notes = '',
      sync_to_treasury = false,
      // Optional Return & Account Offset (مرتجع ومقاصة على الحساب)
      offset_return_inventory_id = null,
      offset_return_item = '',
      offset_return_weight = 0,
      offset_return_price = 0,
      offset_return_amount = 0,
      apply_return_offset = false,
    } = req.body;

    if (!party_id) return sendError(res, 'يرجى اختيار الطرف (عميل أو مورد)');

    const gross = num(gross_weight);
    const ret = num(return_weight);
    const discW = num(discount_weight);
    const netW = Math.max(0, gross - ret - discW);

    const offsetRetW = num(offset_return_weight);
    const offsetRetPrice = num(offset_return_price);
    const rawOffsetAmt = num(offset_return_amount);
    const offsetAmt = rawOffsetAmt > 0
      ? Number(rawOffsetAmt.toFixed(2))
      : Number((offsetRetW * offsetRetPrice).toFixed(2));
    const useOffset = Boolean(apply_return_offset) && offsetAmt > 0;

    if (netW <= 0 && !useOffset) {
      return sendError(res, 'الوزن الصافي للبيع أو قيمة المرتجع للمقاصة يجب أن يكون أكبر من الصفر');
    }
    if (netW > 0 && !inventory_id) {
      return sendError(res, 'يرجى اختيار الصنف من المخزن');
    }

    const price = num(unit_price);
    const allowDisc = num(allowed_discount);
    const totalAmt = netW > 0 ? Number((netW * price - allowDisc).toFixed(2)) : 0;
    const paidAmt = num(paid_amount);
    const dt = safeDate(date);

    await client.query('BEGIN');

    const party = await resolveParty(client, branch_id, party_type, party_id);
    if (!party) {
      await client.query('ROLLBACK');
      return sendError(res, 'الطرف المحدد غير موجود', 404);
    }

    let inv = null;
    if (netW > 0) {
      const invQ = await client.query(`SELECT * FROM inventory WHERE id = $1 AND branch_id = $2 FOR UPDATE`, [inventory_id, branch_id]);
      if (invQ.rows.length === 0) {
        await client.query('ROLLBACK');
        return sendError(res, 'الصنف غير موجود بالمخزن', 404);
      }
      inv = invQ.rows[0];
      const avail = num(inv.available_quantity);
      if (netW > avail) {
        await client.query('ROLLBACK');
        return sendError(res, `الكمية المتاحة من "${inv.product}" بالمخزن هي ${avail} كجم فقط، ولا تكفي لصرف ${netW} كجم`, 400);
      }
      await client.query(`UPDATE inventory SET issued_quantity = COALESCE(issued_quantity, 0) + $1, updated_at = NOW() WHERE id = $2`, [netW, inv.id]);
    }

    // Handle optional Return Inventory Restock when customer/party returns goods
    let offsetInv = null;
    let offsetItemName = String(offset_return_item || '').trim();
    if (useOffset && offsetRetW > 0 && offset_return_inventory_id) {
      const oInvQ = await client.query(`SELECT * FROM inventory WHERE id = $1 AND branch_id = $2 FOR UPDATE`, [offset_return_inventory_id, branch_id]);
      if (oInvQ.rows.length > 0) {
        offsetInv = oInvQ.rows[0];
        offsetItemName = offsetItemName || offsetInv.product;
        await client.query(
          `UPDATE inventory SET weight_quantity = COALESCE(weight_quantity, 0) + $1, updated_at = NOW() WHERE id = $2`,
          [offsetRetW, offsetInv.id]
        );
      }
    }

    const invoice_number = await nextInvoiceNo(client, 'factory_sales', branch_id, 'FS');

    // Post main sale impact (if netW > 0 or paidAmt > 0)
    let linked_tx_type = '';
    let linked_tx_id = null;

    if (netW > 0 || paidAmt > 0) {
      if (party_type === 'customer') {
        const cat = 'sections';
        const vType = paidAmt >= totalAmt && totalAmt > 0 ? 'cash_sale' : 'credit_sale';
        const txRes = await client.query(
          `INSERT INTO factory_customer_transactions (
            branch_id, customer_id, date, voucher_type, account_category, item_name,
            sale_weight, sale_return_weight, sale_weight_discount, sale_net_weight, sale_price, allowed_discount, sale_total,
            paid_amount, payment_channel, reference_number, description, notes, created_by
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) RETURNING id`,
          [
            branch_id, party.id, dt, vType, cat, inv ? inv.product : (offsetItemName || 'مبيعات'),
            gross, ret, discW, netW, price, allowDisc, totalAmt,
            paidAmt, payment_channel || 'cash', String(reference_number).trim(),
            `فاتورة مبيعات مصنع ${invoice_number}`, String(notes).trim(), req.user?.id || null,
          ]
        );
        linked_tx_type = 'factory_customer_tx';
        linked_tx_id = txRes.rows[0].id;
      } else if (party_type === 'supplier') {
        const txRes = await client.query(
          `INSERT INTO factory_supplier_transactions (
            branch_id, supplier_id, date, voucher_type, item_name,
            actual_weight, return_weight, discount_weight, net_weight, unit_price, total_amount,
            adjustment_amount, paid_amount, payment_method, notes, created_by
          ) VALUES ($1,$2,$3,'settlement',$4,$5,$6,$7,$8,$9,0,$10,$11,$12,$13,$14) RETURNING id`,
          [
            branch_id, party.id, dt, inv ? inv.product : (offsetItemName || 'مبيعات'),
            gross, ret, discW, netW, price,
            totalAmt, -paidAmt, payment_channel || 'cash',
            `مبيعات من المخزن ${invoice_number}${notes ? ' - ' + notes : ''}`, req.user?.id || null,
          ]
        );
        linked_tx_type = 'factory_supplier_tx';
        linked_tx_id = txRes.rows[0].id;
      } else if (party_type === 'extrusion') {
        const txRes = await client.query(
          `INSERT INTO factory_extrusion_transactions (
            branch_id, supplier_id, date, movement_type, item_name,
            sale_weight, sale_price, sale_total, paid_amount, payment_channel, reference_number, notes, created_by
          ) VALUES ($1,$2,$3,'sale',$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
          [
            branch_id, party.id, dt, inv ? inv.product : (offsetItemName || 'مبيعات'),
            netW, price, totalAmt, -paidAmt, payment_channel || 'cash', String(reference_number).trim(),
            `فاتورة مبيعات مصنع ${invoice_number}${notes ? ' - ' + notes : ''}`, req.user?.id || null,
          ]
        );
        linked_tx_type = 'factory_extrusion_tx';
        linked_tx_id = txRes.rows[0].id;
      }
    }

    // Post return offset impact (مرتجع يخصم من مديونية العميل أو يضيف لرصيده)
    let offset_tx_type = '';
    let offset_tx_id = null;
    if (useOffset) {
      if (party_type === 'customer') {
        const oTx = await client.query(
          `INSERT INTO factory_customer_transactions (
            branch_id, customer_id, date, voucher_type, account_category, item_name,
            purchase_net_weight, purchase_price, purchase_total,
            paid_amount, payment_channel, reference_number, description, notes, created_by
          ) VALUES ($1,$2,$3,'return','sections',$4,$5,$6,$7,0,$8,$9,$10,$11,$12) RETURNING id`,
          [
            branch_id, party.id, dt, offsetItemName || (inv ? inv.product : 'مرتجع مبيعات'),
            offsetRetW, offsetRetPrice, offsetAmt, payment_channel || 'cash', invoice_number,
            `مقاصة مرتجع مبيعات (${invoice_number})`, String(notes || '').trim(), req.user?.id || null,
          ]
        );
        offset_tx_type = 'factory_customer_tx';
        offset_tx_id = oTx.rows[0].id;
      } else if (party_type === 'supplier') {
        // Return from supplier decreases what supplier owes us / adds to supplier payable
        const oTx = await client.query(
          `INSERT INTO factory_supplier_transactions (
            branch_id, supplier_id, date, voucher_type, item_name,
            net_weight, unit_price, total_amount, adjustment_amount, paid_amount, payment_method, notes, created_by
          ) VALUES ($1,$2,$3,'return',$4,$5,$6,0,$7,0,$8,$9,$10) RETURNING id`,
          [
            branch_id, party.id, dt, offsetItemName || (inv ? inv.product : 'مرتجع مبيعات'),
            offsetRetW, offsetRetPrice, -offsetAmt, payment_channel || 'cash',
            `مقاصة مرتجع مبيعات ${invoice_number}${notes ? ' - ' + notes : ''}`, req.user?.id || null,
          ]
        );
        offset_tx_type = 'factory_supplier_tx';
        offset_tx_id = oTx.rows[0].id;
      } else if (party_type === 'extrusion') {
        const oTx = await client.query(
          `INSERT INTO factory_extrusion_transactions (
            branch_id, supplier_id, date, movement_type, item_name,
            operation_total, paid_amount, payment_channel, reference_number, notes, created_by
          ) VALUES ($1,$2,$3,'return_offset',$4,$5,0,$6,$7,$8,$9) RETURNING id`,
          [
            branch_id, party.id, dt, offsetItemName || (inv ? inv.product : 'مرتجع مبيعات'),
            offsetAmt, payment_channel || 'cash', invoice_number,
            `مقاصة مرتجع مبيعات ${invoice_number}${notes ? ' - ' + notes : ''}`, req.user?.id || null,
          ]
        );
        offset_tx_type = 'factory_extrusion_tx';
        offset_tx_id = oTx.rows[0].id;
      }
    }

    // 3. Optional Treasury inflow
    let synced_to_treasury = false;
    let treasury_id = null;
    if (sync_to_treasury && paidAmt > 0) {
      const trSync = await syncInflowToTreasury(client, branch_id, {
        date: dt,
        amount: paidAmt,
        channel: payment_channel || 'cash',
        notes: `تحصيل فاتورة مبيعات ${invoice_number} - [${party.type_label}] ${party.name}`,
      });
      if (!trSync.ok) {
        await client.query('ROLLBACK');
        return sendError(res, trSync.message, trSync.status || 400);
      }
      synced_to_treasury = true;
      treasury_id = trSync.id;
      if (linked_tx_type === 'factory_customer_tx' && linked_tx_id) {
        await client.query(`UPDATE factory_customer_transactions SET synced_to_treasury = true, treasury_id = $1 WHERE id = $2`, [treasury_id, linked_tx_id]);
      }
    }

    const saleRes = await client.query(
      `INSERT INTO factory_sales (
        branch_id, invoice_number, date, party_type, party_id, party_name, inventory_id, item_name, company,
        gross_weight, return_weight, discount_weight, net_weight, unit_price, allowed_discount, total_amount,
        paid_amount, payment_channel, reference_number, notes, linked_tx_type, linked_tx_id, synced_to_treasury, treasury_id,
        offset_return_inventory_id, offset_return_item, offset_return_weight, offset_return_price, offset_return_amount, apply_return_offset, offset_tx_type, offset_tx_id,
        created_by
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,$32,$33) RETURNING *`,
      [
        branch_id, invoice_number, dt, party.party_type, party.id, party.name,
        inv ? inv.id : null, inv ? inv.product : (offsetItemName || 'مرتجع مقاصة'), inv ? (inv.company || '') : '',
        gross, ret, discW, netW, price, allowDisc, totalAmt,
        paidAmt, payment_channel || 'cash', String(reference_number).trim(), String(notes).trim(),
        linked_tx_type, linked_tx_id, synced_to_treasury, treasury_id,
        offsetInv ? offsetInv.id : null, offsetItemName, offsetRetW, offsetRetPrice, useOffset ? offsetAmt : 0, useOffset, offset_tx_type, offset_tx_id,
        req.user?.id || null,
      ]
    );
    const sale = saleRes.rows[0];

    if (netW > 0 && inv) {
      await client.query(
        `INSERT INTO factory_inventory_movements (branch_id, date, inventory_id, item_name, movement_type, weight_delta, reference_type, reference_id, party_label, notes, created_by)
         VALUES ($1,$2,$3,$4,'sale',$5,'factory_sale',$6,$7,$8,$9)`,
        [branch_id, dt, inv.id, inv.product, -netW, sale.id, `[${party.type_label}] ${party.name}`, `فاتورة ${invoice_number}`, req.user?.id || null]
      );
    }
    if (offsetInv && offsetRetW > 0) {
      await client.query(
        `INSERT INTO factory_inventory_movements (branch_id, date, inventory_id, item_name, movement_type, weight_delta, reference_type, reference_id, party_label, notes, created_by)
         VALUES ($1,$2,$3,$4,'sale_return_offset',$5,'factory_sale_return',$6,$7,$8,$9)`,
        [branch_id, dt, offsetInv.id, offsetInv.product, offsetRetW, sale.id, `[${party.type_label}] ${party.name}`, `مرتجع مقاصة ${invoice_number}`, req.user?.id || null]
      );
    }

    await client.query('COMMIT');
    return sendSuccess(res, { ...sale, party_type_label: party.type_label }, 201, `تم تسجيل فاتورة المبيعات ${invoice_number} بنجاح`);
  } catch (err) {
    await client.query('ROLLBACK');
    next(err);
  } finally {
    client.release();
  }
};

const deleteSale = async (req, res, next) => {
  const client = await pool.connect();
  try {
    const branch_id = getEffectiveBranchId(req);
    await client.query('BEGIN');
    const q = await client.query(`SELECT * FROM factory_sales WHERE id = $1 AND branch_id = $2 FOR UPDATE`, [req.params.id, branch_id]);
    if (q.rows.length === 0) {
      await client.query('ROLLBACK');
      return sendError(res, 'فاتورة المبيعات غير موجودة', 404);
    }
    const s = q.rows[0];

    if (s.inventory_id && num(s.net_weight) > 0) {
      await client.query(`UPDATE inventory SET issued_quantity = GREATEST(0, COALESCE(issued_quantity, 0) - $1), updated_at = NOW() WHERE id = $2 AND branch_id = $3`, [num(s.net_weight), s.inventory_id, branch_id]);
    }
    if (s.offset_return_inventory_id && num(s.offset_return_weight) > 0) {
      await client.query(`UPDATE inventory SET weight_quantity = GREATEST(0, COALESCE(weight_quantity, 0) - $1), updated_at = NOW() WHERE id = $2 AND branch_id = $3`, [num(s.offset_return_weight), s.offset_return_inventory_id, branch_id]);
    }
    if (s.linked_tx_id) {
      if (s.linked_tx_type === 'factory_customer_tx') await client.query(`DELETE FROM factory_customer_transactions WHERE id = $1 AND branch_id = $2`, [s.linked_tx_id, branch_id]);
      else if (s.linked_tx_type === 'factory_supplier_tx') await client.query(`DELETE FROM factory_supplier_transactions WHERE id = $1 AND branch_id = $2`, [s.linked_tx_id, branch_id]);
      else if (s.linked_tx_type === 'factory_extrusion_tx') await client.query(`DELETE FROM factory_extrusion_transactions WHERE id = $1 AND branch_id = $2`, [s.linked_tx_id, branch_id]);
    }
    if (s.offset_tx_id) {
      if (s.offset_tx_type === 'factory_customer_tx') await client.query(`DELETE FROM factory_customer_transactions WHERE id = $1 AND branch_id = $2`, [s.offset_tx_id, branch_id]);
      else if (s.offset_tx_type === 'factory_supplier_tx') await client.query(`DELETE FROM factory_supplier_transactions WHERE id = $1 AND branch_id = $2`, [s.offset_tx_id, branch_id]);
      else if (s.offset_tx_type === 'factory_extrusion_tx') await client.query(`DELETE FROM factory_extrusion_transactions WHERE id = $1 AND branch_id = $2`, [s.offset_tx_id, branch_id]);
    }
    if (s.synced_to_treasury && s.treasury_id) {
      await client.query(`DELETE FROM treasury WHERE id = $1 AND branch_id = $2`, [s.treasury_id, branch_id]);
    }
    await client.query(`DELETE FROM factory_inventory_movements WHERE reference_type IN ('factory_sale', 'factory_sale_return') AND reference_id = $1 AND branch_id = $2`, [s.id, branch_id]);
    await client.query(`DELETE FROM factory_sales WHERE id = $1`, [s.id]);

    await client.query('COMMIT');
    return sendSuccess(res, null, 200, 'تم حذف فاتورة المبيعات وعكس أثرها على المخزن والحسابات');
  } catch (err) {
    await client.query('ROLLBACK');
    next(err);
  } finally {
    client.release();
  }
};

// ═════════════════════════════════════════════════════════════════════════════
// 4. FACTORY PURCHASES (مشتريات المصنع المرتبطة بالمخزن والموردين/العملاء والخزينة)
// ═════════════════════════════════════════════════════════════════════════════

const getPurchases = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    const { party_type = 'all', dateFrom, dateTo, search, page = 1, limit = 100 } = req.query;
    const { limit: lim, offset } = paginate(page, limit);

    const params = [branch_id];
    let pIdx = 2;
    let where = `WHERE branch_id = $1`;

    if (party_type && party_type !== 'all') {
      where += ` AND party_type = $${pIdx++}`;
      params.push(party_type);
    }
    if (dateFrom) {
      where += ` AND date >= $${pIdx++}`;
      params.push(dateFrom);
    }
    if (dateTo) {
      where += ` AND date <= $${pIdx++}`;
      params.push(dateTo);
    }
    if (search && search.trim()) {
      where += ` AND (party_name ILIKE $${pIdx} OR item_name ILIKE $${pIdx} OR invoice_number ILIKE $${pIdx} OR COALESCE(notes,'') ILIKE $${pIdx})`;
      params.push(`%${search.trim()}%`);
      pIdx++;
    }

    const sumRes = await pool.query(
      `SELECT COUNT(*) AS count, COALESCE(SUM(net_weight),0) AS total_weight, COALESCE(SUM(total_amount),0) AS total_amount, COALESCE(SUM(paid_amount),0) AS total_paid
       FROM factory_purchases ${where}`,
      params
    );
    const dataRes = await pool.query(
      `SELECT * FROM factory_purchases ${where} ORDER BY date DESC, id DESC LIMIT $${pIdx} OFFSET $${pIdx + 1}`,
      [...params, lim, offset]
    );

    const sRow = sumRes.rows[0] || {};
    const totalCount = parseInt(sRow.count || 0, 10);

    return sendSuccess(res, {
      purchases: dataRes.rows.map((r) => ({
        ...r,
        party_type_label: PARTY_LABELS[r.party_type] || r.party_type,
        port_weight: num(r.port_weight),
        car_shortage: num(r.car_shortage),
        actual_weight: num(r.actual_weight),
        return_weight: num(r.return_weight),
        discount_weight: num(r.discount_weight),
        net_weight: num(r.net_weight),
        unit_price: num(r.unit_price),
        total_amount: num(r.total_amount),
        paid_amount: num(r.paid_amount),
        offset_return_weight: num(r.offset_return_weight),
        offset_return_price: num(r.offset_return_price),
        offset_return_amount: num(r.offset_return_amount),
        apply_return_offset: Boolean(r.apply_return_offset),
      })),
      summary: {
        count: totalCount,
        total_weight: num(sRow.total_weight),
        total_amount: num(sRow.total_amount),
        total_paid: num(sRow.total_paid),
      },
      pagination: { page: parseInt(page, 10), limit: lim, total: totalCount, totalPages: Math.max(1, Math.ceil(totalCount / lim)) },
    });
  } catch (err) {
    next(err);
  }
};

const createPurchase = async (req, res, next) => {
  const client = await pool.connect();
  try {
    const branch_id = getEffectiveBranchId(req);
    const {
      date,
      party_type = 'supplier',
      party_id,
      inventory_id,
      item_name = '',
      company = 'خامات وخردة',
      port_weight = 0,
      car_shortage = 0,
      actual_weight = 0,
      return_weight = 0,
      discount_weight = 0,
      unit_price = 0,
      paid_amount = 0,
      payment_method = 'cash',
      bank_name = '',
      check_number = '',
      check_due_date = null,
      notes = '',
      sync_to_expense = false,
      sync_channel,
      offset_return_inventory_id = null,
      offset_return_item = '',
      offset_return_weight = 0,
      offset_return_price = 0,
      offset_return_amount = 0,
      apply_return_offset = false,
    } = req.body;

    if (!party_id) return sendError(res, 'يرجى اختيار الطرف (مورد أو عميل)');
    const cleanProd = String(item_name || '').trim();

    const portW = num(port_weight);
    const shortW = num(car_shortage);
    const actW = num(actual_weight);
    const retW = num(return_weight);
    const discW = num(discount_weight);
    const netW = Math.max(0, actW - retW - discW);

    const offsetRetW = num(offset_return_weight);
    const offsetRetPrice = num(offset_return_price);
    const rawOffsetAmt = num(offset_return_amount);
    const offsetAmt = rawOffsetAmt > 0
      ? Number(rawOffsetAmt.toFixed(2))
      : Number((offsetRetW * offsetRetPrice).toFixed(2));
    const useOffset = Boolean(apply_return_offset) && offsetAmt > 0;

    if (netW <= 0 && !useOffset) {
      return sendError(res, 'الوزن الصافي للشراء أو قيمة المرتجع للمقاصة يجب أن يكون أكبر من الصفر');
    }
    if (netW > 0 && !inventory_id && !cleanProd) {
      return sendError(res, 'يرجى اختيار أو كتابة اسم الصنف / الخامة');
    }

    const price = num(unit_price);
    const totalAmt = netW > 0 ? Number((netW * price).toFixed(2)) : 0;
    const paidAmt = num(paid_amount);
    const dt = safeDate(date);

    await client.query('BEGIN');

    const party = await resolveParty(client, branch_id, party_type, party_id);
    if (!party) {
      await client.query('ROLLBACK');
      return sendError(res, 'الطرف المحدد غير موجود', 404);
    }

    let invRow = null;
    let effProdName = cleanProd;
    let effCompany = String(company || 'خامات وخردة').trim();

    if (netW > 0) {
      if (inventory_id) {
        const iQ = await client.query(`SELECT * FROM inventory WHERE id = $1 AND branch_id = $2 FOR UPDATE`, [inventory_id, branch_id]);
        invRow = iQ.rows[0] || null;
      } else {
        const iQ = await client.query(
          `SELECT * FROM inventory WHERE branch_id = $1 AND LOWER(TRIM(product)) = LOWER(TRIM($2)) AND LOWER(TRIM(COALESCE(company,''))) = LOWER(TRIM($3)) ORDER BY id DESC LIMIT 1 FOR UPDATE`,
          [branch_id, cleanProd, String(company || '').trim()]
        );
        invRow = iQ.rows[0] || null;
      }

      effProdName = invRow ? invRow.product : cleanProd;
      effCompany = invRow ? (invRow.company || '') : String(company || 'خامات وخردة').trim();

      if (invRow) {
        const updInv = await client.query(
          `UPDATE inventory SET weight_quantity = COALESCE(weight_quantity, 0) + $1, price_per_kg = CASE WHEN $2 > 0 THEN $2 ELSE price_per_kg END, date = $3, updated_at = NOW() WHERE id = $4 RETURNING *`,
          [netW, price, dt, invRow.id]
        );
        invRow = updInv.rows[0];
      } else {
        const insInv = await client.query(
          `INSERT INTO inventory (branch_id, date, company, product, weight_quantity, count, roll_price, price_per_kg, issued_quantity, issued_rolls, total, notes)
           VALUES ($1, $2, $3, $4, $5, 0, 0, $6, 0, 0, $7, $8) RETURNING *`,
          [branch_id, dt, effCompany, effProdName, netW, price, totalAmt, `وارد شراء من [${party.type_label}] ${party.name}`]
        );
        invRow = insInv.rows[0];
      }

      await client.query(
        `INSERT INTO inventory_supplies (branch_id, date, company, product, weight_quantity, count, price_per_kg, roll_price, total, notes)
         VALUES ($1, $2, $3, $4, $5, 0, $6, 0, $7, $8)`,
        [branch_id, dt, effCompany, effProdName, netW, price, totalAmt, `مشتريات مصنع - [${party.type_label}] ${party.name}`]
      );
    }

    let offsetInv = null;
    let offsetItemName = String(offset_return_item || '').trim();
    if (useOffset && offsetRetW > 0 && offset_return_inventory_id) {
      const oInvQ = await client.query(`SELECT * FROM inventory WHERE id = $1 AND branch_id = $2 FOR UPDATE`, [offset_return_inventory_id, branch_id]);
      if (oInvQ.rows.length > 0) {
        offsetInv = oInvQ.rows[0];
        offsetItemName = offsetItemName || offsetInv.product;
        const avail = num(offsetInv.available_quantity);
        if (offsetRetW > avail) {
          await client.query('ROLLBACK');
          return sendError(res, `الكمية المتاحة من "${offsetInv.product}" بالمخزن هي ${avail} كجم ولا تكفي لخصم مرتجع ${offsetRetW} كجم`, 400);
        }
        await client.query(
          `UPDATE inventory SET issued_quantity = COALESCE(issued_quantity, 0) + $1, updated_at = NOW() WHERE id = $2`,
          [offsetRetW, offsetInv.id]
        );
      }
    }

    const invoice_number = await nextInvoiceNo(client, 'factory_purchases', branch_id, 'FP');

    let linked_tx_type = '';
    let linked_tx_id = null;

    if (netW > 0 || paidAmt > 0) {
      if (party_type === 'supplier') {
        const txRes = await client.query(
          `INSERT INTO factory_supplier_transactions (
            branch_id, supplier_id, date, voucher_type, item_name,
            port_weight, car_shortage, actual_weight, return_weight, discount_weight, net_weight, unit_price, total_amount,
            paid_amount, payment_method, bank_name, check_number, check_due_date, notes, created_by
          ) VALUES ($1,$2,$3,'purchase',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) RETURNING id`,
          [
            branch_id, party.id, dt, effProdName || offsetItemName || 'مشتريات',
            portW, shortW, actW, retW, discW, netW, price, totalAmt,
            paidAmt, payment_method || 'cash', String(bank_name).trim(), String(check_number).trim(),
            check_due_date ? safeDate(check_due_date) : null,
            `فاتورة مشتريات ${invoice_number}${notes ? ' - ' + notes : ''}`, req.user?.id || null,
          ]
        );
        linked_tx_type = 'factory_supplier_tx';
        linked_tx_id = txRes.rows[0].id;
      } else if (party_type === 'customer') {
        const txRes = await client.query(
          `INSERT INTO factory_customer_transactions (
            branch_id, customer_id, date, voucher_type, account_category, item_name,
            purchase_weight, purchase_return_weight, purchase_weight_discount, purchase_net_weight, purchase_price, purchase_total,
            paid_amount, payment_channel, description, notes, created_by
          ) VALUES ($1,$2,$3,'purchase','management',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id`,
          [
            branch_id, party.id, dt, effProdName || offsetItemName || 'مشتريات',
            actW, retW, discW, netW, price, totalAmt,
            -paidAmt, payment_method || 'cash',
            `فاتورة مشتريات / مقاصة ${invoice_number}`, String(notes).trim(), req.user?.id || null,
          ]
        );
        linked_tx_type = 'factory_customer_tx';
        linked_tx_id = txRes.rows[0].id;
      } else if (party_type === 'extrusion') {
        const txRes = await client.query(
          `INSERT INTO factory_extrusion_transactions (
            branch_id, supplier_id, date, movement_type, item_name,
            operation_total, paid_amount, payment_channel, notes, created_by
          ) VALUES ($1,$2,$3,'adjustment',$4,$5,$6,$7,$8,$9) RETURNING id`,
          [
            branch_id, party.id, dt, effProdName || offsetItemName || 'مشتريات',
            totalAmt, paidAmt, payment_method || 'cash',
            `فاتورة مشتريات مصنع ${invoice_number}${notes ? ' - ' + notes : ''}`, req.user?.id || null,
          ]
        );
        linked_tx_type = 'factory_extrusion_tx';
        linked_tx_id = txRes.rows[0].id;
      }
    }

    let offset_tx_type = '';
    let offset_tx_id = null;
    if (useOffset) {
      if (party_type === 'supplier') {
        const oTx = await client.query(
          `INSERT INTO factory_supplier_transactions (
            branch_id, supplier_id, date, voucher_type, item_name,
            net_weight, unit_price, total_amount, adjustment_amount, paid_amount, payment_method, notes, created_by
          ) VALUES ($1,$2,$3,'return_offset',$4,$5,$6,0,$7,0,$8,$9,$10) RETURNING id`,
          [
            branch_id, party.id, dt, offsetItemName || effProdName || 'مرتجع مشتريات',
            offsetRetW, offsetRetPrice, offsetAmt, payment_method || 'cash',
            `مقاصة مرتجع مشتريات ${invoice_number}${notes ? ' - ' + notes : ''}`, req.user?.id || null,
          ]
        );
        offset_tx_type = 'factory_supplier_tx';
        offset_tx_id = oTx.rows[0].id;
      } else if (party_type === 'customer') {
        const oTx = await client.query(
          `INSERT INTO factory_customer_transactions (
            branch_id, customer_id, date, voucher_type, account_category, item_name,
            sale_net_weight, sale_price, sale_total,
            paid_amount, payment_channel, reference_number, description, notes, created_by
          ) VALUES ($1,$2,$3,'return_offset','management',$4,$5,$6,$7,0,$8,$9,$10,$11,$12) RETURNING id`,
          [
            branch_id, party.id, dt, offsetItemName || effProdName || 'مرتجع مشتريات',
            offsetRetW, offsetRetPrice, offsetAmt, payment_method || 'cash', invoice_number,
            `مقاصة مرتجع مشتريات (${invoice_number})`, String(notes || '').trim(), req.user?.id || null,
          ]
        );
        offset_tx_type = 'factory_customer_tx';
        offset_tx_id = oTx.rows[0].id;
      } else if (party_type === 'extrusion') {
        const oTx = await client.query(
          `INSERT INTO factory_extrusion_transactions (
            branch_id, supplier_id, date, movement_type, item_name,
            sale_weight, sale_price, sale_total, paid_amount, payment_channel, reference_number, notes, created_by
          ) VALUES ($1,$2,$3,'return_offset',$4,$5,$6,$7,0,$8,$9,$10,$11) RETURNING id`,
          [
            branch_id, party.id, dt, offsetItemName || effProdName || 'مرتجع مشتريات',
            offsetRetW, offsetRetPrice, offsetAmt, payment_method || 'cash', invoice_number,
            `مقاصة مرتجع مشتريات ${invoice_number}${notes ? ' - ' + notes : ''}`, req.user?.id || null,
          ]
        );
        offset_tx_type = 'factory_extrusion_tx';
        offset_tx_id = oTx.rows[0].id;
      }
    }

    let synced_to_expense = false;
    let expense_id = null;
    if (sync_to_expense && paidAmt > 0) {
      const exSync = await syncOutflowToExpenses(client, branch_id, {
        date: dt,
        description: `سداد فاتورة مشتريات ${invoice_number} - [${party.type_label}] ${party.name} (${effProdName || offsetItemName || 'مرتجع'})`,
        amount: paidAmt,
        channel: sync_channel || payment_method || 'cash',
        recipient_name: party.name,
        notes: String(notes || '').trim(),
      });
      if (!exSync.ok) {
        await client.query('ROLLBACK');
        return sendError(res, exSync.message, exSync.status || 400);
      }
      synced_to_expense = true;
      expense_id = exSync.id;
      if (linked_tx_type === 'factory_supplier_tx' && linked_tx_id) {
        await client.query(`UPDATE factory_supplier_transactions SET synced_to_expense = true, expense_id = $1 WHERE id = $2`, [expense_id, linked_tx_id]);
      }
    }

    const purRes = await client.query(
      `INSERT INTO factory_purchases (
        branch_id, invoice_number, date, party_type, party_id, party_name, inventory_id, item_name, company,
        port_weight, car_shortage, actual_weight, return_weight, discount_weight, net_weight, unit_price, total_amount,
        paid_amount, payment_method, bank_name, check_number, check_due_date, notes,
        linked_tx_type, linked_tx_id, synced_to_expense, expense_id,
        offset_return_inventory_id, offset_return_item, offset_return_weight, offset_return_price, offset_return_amount, apply_return_offset, offset_tx_type, offset_tx_id,
        created_by
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,$32,$33,$34,$35,$36) RETURNING *`,
      [
        branch_id, invoice_number, dt, party.party_type, party.id, party.name,
        invRow ? invRow.id : null, effProdName || offsetItemName || 'مرتجع مقاصة', effCompany,
        portW, shortW, actW, retW, discW, netW, price, totalAmt,
        paidAmt, payment_method || 'cash', String(bank_name).trim(), String(check_number).trim(),
        check_due_date ? safeDate(check_due_date) : null, String(notes).trim(),
        linked_tx_type, linked_tx_id, synced_to_expense, expense_id,
        offsetInv ? offsetInv.id : null, offsetItemName, offsetRetW, offsetRetPrice, useOffset ? offsetAmt : 0, useOffset, offset_tx_type, offset_tx_id,
        req.user?.id || null,
      ]
    );
    const pur = purRes.rows[0];

    if (netW > 0 && invRow) {
      await client.query(
        `INSERT INTO factory_inventory_movements (branch_id, date, inventory_id, item_name, movement_type, weight_delta, reference_type, reference_id, party_label, notes, created_by)
         VALUES ($1,$2,$3,$4,'purchase',$5,'factory_purchase',$6,$7,$8,$9)`,
        [branch_id, dt, invRow.id, effProdName, netW, pur.id, `[${party.type_label}] ${party.name}`, `فاتورة ${invoice_number}`, req.user?.id || null]
      );
    }
    if (offsetInv && offsetRetW > 0) {
      await client.query(
        `INSERT INTO factory_inventory_movements (branch_id, date, inventory_id, item_name, movement_type, weight_delta, reference_type, reference_id, party_label, notes, created_by)
         VALUES ($1,$2,$3,$4,'purchase_return_offset',$5,'factory_purchase_return',$6,$7,$8,$9)`,
        [branch_id, dt, offsetInv.id, offsetInv.product, -offsetRetW, pur.id, `[${party.type_label}] ${party.name}`, `مرتجع مقاصة ${invoice_number}`, req.user?.id || null]
      );
    }

    await client.query('COMMIT');
    return sendSuccess(res, { ...pur, party_type_label: party.type_label }, 201, `تم تسجيل فاتورة المشتريات ${invoice_number} بنجاح`);
  } catch (err) {
    await client.query('ROLLBACK');
    next(err);
  } finally {
    client.release();
  }
};

const deletePurchase = async (req, res, next) => {
  const client = await pool.connect();
  try {
    const branch_id = getEffectiveBranchId(req);
    await client.query('BEGIN');
    const q = await client.query(`SELECT * FROM factory_purchases WHERE id = $1 AND branch_id = $2 FOR UPDATE`, [req.params.id, branch_id]);
    if (q.rows.length === 0) {
      await client.query('ROLLBACK');
      return sendError(res, 'فاتورة المشتريات غير موجودة', 404);
    }
    const p = q.rows[0];

    if (p.offset_return_inventory_id && num(p.offset_return_weight) > 0) {
      await client.query(`UPDATE inventory SET issued_quantity = GREATEST(0, COALESCE(issued_quantity, 0) - $1), updated_at = NOW() WHERE id = $2 AND branch_id = $3`, [num(p.offset_return_weight), p.offset_return_inventory_id, branch_id]);
    }
    if (p.inventory_id && num(p.net_weight) > 0) {
      const invQ = await client.query(`SELECT available_quantity FROM inventory WHERE id = $1 AND branch_id = $2 FOR UPDATE`, [p.inventory_id, branch_id]);
      if (invQ.rows.length > 0) {
        const avail = num(invQ.rows[0].available_quantity);
        if (avail < num(p.net_weight)) {
          await client.query('ROLLBACK');
          return sendError(res, `لا يمكن حذف فاتورة الشراء لأن جزءاً من الكمية (${num(p.net_weight)} كجم) تم بيعه أو صرفه بالفعل (المتاح: ${avail} كجم)`, 400);
        }
        await client.query(`UPDATE inventory SET weight_quantity = GREATEST(0, COALESCE(weight_quantity, 0) - $1), updated_at = NOW() WHERE id = $2`, [num(p.net_weight), p.inventory_id]);
      }
    }
    if (p.linked_tx_id) {
      if (p.linked_tx_type === 'factory_supplier_tx') await client.query(`DELETE FROM factory_supplier_transactions WHERE id = $1 AND branch_id = $2`, [p.linked_tx_id, branch_id]);
      else if (p.linked_tx_type === 'factory_customer_tx') await client.query(`DELETE FROM factory_customer_transactions WHERE id = $1 AND branch_id = $2`, [p.linked_tx_id, branch_id]);
      else if (p.linked_tx_type === 'factory_extrusion_tx') await client.query(`DELETE FROM factory_extrusion_transactions WHERE id = $1 AND branch_id = $2`, [p.linked_tx_id, branch_id]);
    }
    if (p.offset_tx_id) {
      if (p.offset_tx_type === 'factory_supplier_tx') await client.query(`DELETE FROM factory_supplier_transactions WHERE id = $1 AND branch_id = $2`, [p.offset_tx_id, branch_id]);
      else if (p.offset_tx_type === 'factory_customer_tx') await client.query(`DELETE FROM factory_customer_transactions WHERE id = $1 AND branch_id = $2`, [p.offset_tx_id, branch_id]);
      else if (p.offset_tx_type === 'factory_extrusion_tx') await client.query(`DELETE FROM factory_extrusion_transactions WHERE id = $1 AND branch_id = $2`, [p.offset_tx_id, branch_id]);
    }
    if (p.synced_to_expense && p.expense_id) {
      await client.query(`DELETE FROM expenses WHERE id = $1 AND branch_id = $2`, [p.expense_id, branch_id]);
    }
    await client.query(`DELETE FROM factory_inventory_movements WHERE reference_type IN ('factory_purchase', 'factory_purchase_return') AND reference_id = $1 AND branch_id = $2`, [p.id, branch_id]);
    await client.query(`DELETE FROM factory_purchases WHERE id = $1`, [p.id]);

    await client.query('COMMIT');
    return sendSuccess(res, null, 200, 'تم حذف فاتورة المشتريات وعكس أثرها على المخزن والحسابات');
  } catch (err) {
    await client.query('ROLLBACK');
    next(err);
  } finally {
    client.release();
  }
};

module.exports = {
  getUnifiedParties,
  getCatalog,
  syncCatalogToInventory,
  transferWeightBetweenItems,
  getInventoryMovements,
  getSales,
  createSale,
  deleteSale,
  getPurchases,
  createPurchase,
  deletePurchase,
};
