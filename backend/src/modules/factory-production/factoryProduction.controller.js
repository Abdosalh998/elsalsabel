const pool = require('../../config/db');
const { sendSuccess, sendError, paginate, getEffectiveBranchId } = require('../../utils/helpers');
const { syncOutflowToExpenses } = require('../factory-reports/factorySync.helper');

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

const optNum = (v) => {
  if (v === '' || v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

const safeDate = (d) =>
  d && /^\d{4}-\d{2}-\d{2}$/.test(String(d).slice(0, 10))
    ? String(d).slice(0, 10)
    : new Date().toISOString().slice(0, 10);

// ═════════════════════════════════════════════════════════════════════════════
// 1. MATERIALS & FLOOR STOCK (دليل خامات التشغيل ورصيد أرضية الأفران)
// ═════════════════════════════════════════════════════════════════════════════

const getMaterials = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    const sql = `
      SELECT
        m.*,
        COALESCE(SUM(bi.net_input_weight), 0) AS total_used_weight,
        COALESCE(SUM(bi.expected_output_weight), 0) AS total_expected_output,
        COUNT(DISTINCT bi.batch_id) AS batches_used_count
      FROM factory_production_materials m
      LEFT JOIN factory_production_batch_items bi
        ON bi.branch_id = m.branch_id AND LOWER(TRIM(bi.material_name)) = LOWER(TRIM(m.name))
      WHERE m.branch_id = $1 AND m.is_active = true
      GROUP BY m.id
      ORDER BY m.sort_order ASC, m.id ASC
    `;
    const result = await pool.query(sql, [branch_id]);
    const materials = result.rows.map((r) => ({
      ...r,
      floor_balance: num(r.floor_balance),
      total_used_weight: num(r.total_used_weight),
      total_expected_output: num(r.total_expected_output),
      batches_used_count: parseInt(r.batches_used_count || 0, 10),
    }));
    const total_floor_balance = materials.reduce((s, m) => s + m.floor_balance, 0);
    return sendSuccess(res, { materials, summary: { materials_count: materials.length, total_floor_balance } });
  } catch (err) {
    next(err);
  }
};

const upsertMaterial = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    const { name, floor_balance = 0, sort_order = 0, notes = '' } = req.body;
    if (!name || !name.trim()) return sendError(res, 'اسم الخامة مطلوب');

    const result = await pool.query(
      `INSERT INTO factory_production_materials (branch_id, name, sort_order, floor_balance, notes, is_active)
       VALUES ($1, $2, $3, $4, $5, true)
       ON CONFLICT (branch_id, name) DO UPDATE
       SET floor_balance = EXCLUDED.floor_balance,
           sort_order = COALESCE(NULLIF(EXCLUDED.sort_order, 0), factory_production_materials.sort_order),
           notes = EXCLUDED.notes,
           is_active = true,
           updated_at = NOW()
       RETURNING *`,
      [branch_id, name.trim(), parseInt(sort_order || 0, 10), num(floor_balance), String(notes || '').trim()]
    );
    return sendSuccess(res, { ...result.rows[0], floor_balance: num(result.rows[0].floor_balance) }, 201, 'تم حفظ الصنف بنجاح');
  } catch (err) {
    next(err);
  }
};

const updateMaterial = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    const { id } = req.params;
    const { name, floor_balance, sort_order, notes } = req.body;

    const existing = await pool.query(`SELECT * FROM factory_production_materials WHERE id = $1 AND branch_id = $2`, [id, branch_id]);
    if (existing.rows.length === 0) return sendError(res, 'الصنف غير موجود', 404);
    const cur = existing.rows[0];

    const result = await pool.query(
      `UPDATE factory_production_materials
       SET name = $1, floor_balance = $2, sort_order = $3, notes = $4, updated_at = NOW()
       WHERE id = $5 AND branch_id = $6 RETURNING *`,
      [
        name !== undefined ? String(name).trim() : cur.name,
        floor_balance !== undefined ? num(floor_balance) : num(cur.floor_balance),
        sort_order !== undefined ? parseInt(sort_order || 0, 10) : cur.sort_order,
        notes !== undefined ? String(notes).trim() : cur.notes,
        id,
        branch_id,
      ]
    );
    return sendSuccess(res, { ...result.rows[0], floor_balance: num(result.rows[0].floor_balance) }, 200, 'تم التحديث بنجاح');
  } catch (err) {
    next(err);
  }
};

const deleteMaterial = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    const { id } = req.params;
    const del = await pool.query(`DELETE FROM factory_production_materials WHERE id = $1 AND branch_id = $2 RETURNING id`, [id, branch_id]);
    if (del.rows.length === 0) return sendError(res, 'الصنف غير موجود', 404);
    return sendSuccess(res, null, 200, 'تم الحذف بنجاح');
  } catch (err) {
    next(err);
  }
};

// ═════════════════════════════════════════════════════════════════════════════
// 2. PRODUCTION BATCHES (تشغيل القوالب — حساب التشغيل)
// ═════════════════════════════════════════════════════════════════════════════

const normalizeBatchPayload = (body) => {
  const rawItems = Array.isArray(body.items) ? body.items : [];
  const items = rawItems
    .filter((it) => it && String(it.material_name || '').trim())
    .map((it) => {
      const received_weight = num(it.received_weight);
      const returned_weight = num(it.returned_weight);
      const hasExplicitNet = it.net_input_weight !== undefined && it.net_input_weight !== '' && it.net_input_weight !== null;
      const net_input_weight = hasExplicitNet ? num(it.net_input_weight) : (received_weight - returned_weight);
      const yield_ratio = optNum(it.yield_ratio); // null if user did not specify (no default!)
      const expected_output_weight =
        it.expected_output_weight !== undefined && it.expected_output_weight !== '' && it.expected_output_weight !== null
          ? num(it.expected_output_weight)
          : yield_ratio !== null
          ? Number((net_input_weight * yield_ratio).toFixed(3))
          : 0;
      return {
        material_name: String(it.material_name).trim(),
        received_weight,
        returned_weight,
        net_input_weight,
        yield_ratio,
        expected_output_weight,
        notes: String(it.notes || '').trim(),
      };
    });

  const computedInput = items.reduce((s, it) => s + it.net_input_weight, 0);
  const total_input_weight = items.length > 0 ? computedInput : num(body.total_input_weight);
  const ingots_output_weight = num(body.ingots_output_weight);

  const computedExpected = items.reduce((s, it) => s + it.expected_output_weight, 0);
  const hasExplicitExp = body.expected_output_weight !== undefined && body.expected_output_weight !== '' && body.expected_output_weight !== null;
  const expected_output_weight = hasExplicitExp ? num(body.expected_output_weight) : computedExpected;

  const variance_weight = expected_output_weight > 0 || ingots_output_weight > 0
    ? Number((ingots_output_weight - expected_output_weight).toFixed(3))
    : 0;

  const actual_yield_pct =
    total_input_weight > 0 ? Number(((ingots_output_weight / total_input_weight) * 100).toFixed(3)) : 0;

  return {
    batch_number: String(body.batch_number || '').trim(),
    date: safeDate(body.date),
    day_name: String(body.day_name || '').trim(),
    furnace_operator: String(body.furnace_operator || '').trim(),
    start_time: String(body.start_time || '').trim(),
    end_time: String(body.end_time || '').trim(),
    total_input_weight,
    ingots_output_weight,
    expected_output_weight,
    variance_weight,
    actual_yield_pct,
    analysis_note: String(body.analysis_note || '').trim(),
    notes: String(body.notes || '').trim(),
    items,
  };
};

const getBatches = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    const { dateFrom, dateTo, furnace_operator, search, page = 1, limit = 100 } = req.query;
    const { limit: lim, offset } = paginate(page, limit);

    const params = [branch_id];
    let pIdx = 2;
    let where = `WHERE b.branch_id = $1`;

    if (dateFrom) {
      where += ` AND b.date >= $${pIdx}`;
      params.push(dateFrom);
      pIdx++;
    }
    if (dateTo) {
      where += ` AND b.date <= $${pIdx}`;
      params.push(dateTo);
      pIdx++;
    }
    if (furnace_operator && furnace_operator !== 'all') {
      where += ` AND b.furnace_operator = $${pIdx}`;
      params.push(furnace_operator);
      pIdx++;
    }
    if (search && search.trim()) {
      where += ` AND (COALESCE(b.batch_number, '') ILIKE $${pIdx} OR COALESCE(b.furnace_operator, '') ILIKE $${pIdx} OR COALESCE(b.analysis_note, '') ILIKE $${pIdx} OR COALESCE(b.notes, '') ILIKE $${pIdx})`;
      params.push(`%${search.trim()}%`);
      pIdx++;
    }

    const summarySql = `
      SELECT
        COUNT(*) AS total_count,
        COALESCE(SUM(total_input_weight), 0) AS total_input_weight,
        COALESCE(SUM(ingots_output_weight), 0) AS total_ingots_output,
        COALESCE(SUM(expected_output_weight), 0) AS total_expected_output,
        COALESCE(SUM(variance_weight), 0) AS total_variance
      FROM factory_production_batches b
      ${where}
    `;
    const sumRes = await pool.query(summarySql, params);
    const sRow = sumRes.rows[0] || {};
    const totalCount = parseInt(sRow.total_count || 0, 10);
    const totalIn = num(sRow.total_input_weight);
    const totalOut = num(sRow.total_ingots_output);
    const totalExp = num(sRow.total_expected_output);

    const matBreakdownSql = `
      SELECT
        bi.material_name,
        COALESCE(SUM(bi.net_input_weight), 0) AS total_net_weight,
        COALESCE(SUM(bi.received_weight), 0) AS total_received_weight,
        COALESCE(SUM(bi.returned_weight), 0) AS total_returned_weight,
        COALESCE(SUM(bi.expected_output_weight), 0) AS total_expected_output
      FROM factory_production_batch_items bi
      JOIN factory_production_batches b ON b.id = bi.batch_id
      ${where}
      GROUP BY bi.material_name
      ORDER BY total_net_weight DESC, bi.material_name ASC
    `;
    const matRes = await pool.query(matBreakdownSql, params);

    const dataSql = `
      SELECT
        b.*,
        COALESCE(
          (SELECT json_agg(bi ORDER BY bi.id ASC)
           FROM factory_production_batch_items bi
           WHERE bi.batch_id = b.id),
          '[]'::json
        ) AS items
      FROM factory_production_batches b
      ${where}
      ORDER BY b.date DESC, NULLIF(regexp_replace(b.batch_number, '[^0-9]', '', 'g'), '')::int DESC NULLS LAST, b.id DESC
      LIMIT $${pIdx} OFFSET $${pIdx + 1}
    `;
    const dataRes = await pool.query(dataSql, [...params, lim, offset]);

    const batches = dataRes.rows.map((r) => ({
      ...r,
      total_input_weight: num(r.total_input_weight),
      ingots_output_weight: num(r.ingots_output_weight),
      expected_output_weight: num(r.expected_output_weight),
      variance_weight: num(r.variance_weight),
      actual_yield_pct: num(r.actual_yield_pct),
      items: (r.items || []).map((it) => ({
        ...it,
        received_weight: num(it.received_weight),
        returned_weight: num(it.returned_weight),
        net_input_weight: num(it.net_input_weight),
        yield_ratio: it.yield_ratio !== null && it.yield_ratio !== undefined ? num(it.yield_ratio) : null,
        expected_output_weight: num(it.expected_output_weight),
      })),
    }));

    const opRes = await pool.query(
      `SELECT DISTINCT furnace_operator FROM factory_production_batches WHERE branch_id = $1 AND furnace_operator <> '' ORDER BY furnace_operator ASC`,
      [branch_id]
    );

    return sendSuccess(res, {
      batches,
      operators: opRes.rows.map((r) => r.furnace_operator),
      material_breakdown: matRes.rows.map((m) => ({
        material_name: m.material_name,
        total_net_weight: num(m.total_net_weight),
        total_received_weight: num(m.total_received_weight),
        total_returned_weight: num(m.total_returned_weight),
        total_expected_output: num(m.total_expected_output),
      })),
      summary: {
        batches_count: totalCount,
        total_input_weight: totalIn,
        total_ingots_output: totalOut,
        total_expected_output: totalExp,
        total_variance: num(sRow.total_variance),
        avg_yield_pct: totalIn > 0 ? Number(((totalOut / totalIn) * 100).toFixed(2)) : 0,
      },
      pagination: {
        page: parseInt(page, 10),
        limit: lim,
        total: totalCount,
        totalPages: Math.max(1, Math.ceil(totalCount / lim)),
      },
    });
  } catch (err) {
    next(err);
  }
};

const applyBatchInventorySync = async (client, branch_id, batchId, batchNumber, dt, items, ingotsOutput, userId, syncMode = 'strict') => {
  if (syncMode !== 'output_only') {
    const shortages = [];
    const resolvedRows = [];

    for (const it of items) {
      const reqW = num(it.net_input_weight);
      if (reqW <= 0) continue;
      const invQ = await client.query(
        `SELECT id, product, available_quantity FROM inventory
         WHERE branch_id = $1 AND LOWER(TRIM(product)) = LOWER(TRIM($2))
         ORDER BY available_quantity DESC, id DESC LIMIT 1 FOR UPDATE`,
        [branch_id, it.material_name]
      );
      if (invQ.rows.length === 0) {
        if (syncMode === 'allow_deficit') {
          const ins = await client.query(
            `INSERT INTO inventory (branch_id, date, company, product, weight_quantity, count, roll_price, price_per_kg, issued_quantity, issued_rolls, total, notes)
             VALUES ($1,$2,'خامات وخردة',$3,0,0,0,0,0,0,0,'تهيئة تلقائية عند ترحيل التشغيلة') RETURNING id, product, available_quantity`,
            [branch_id, dt, it.material_name.trim()]
          );
          resolvedRows.push({ row: ins.rows[0], reqW });
        } else {
          shortages.push({ material_name: it.material_name, required_weight: reqW, available_weight: 0, missing: true });
        }
      } else {
        const row = invQ.rows[0];
        const avail = num(row.available_quantity);
        if (avail < reqW && syncMode === 'strict') {
          shortages.push({ material_name: row.product, required_weight: reqW, available_weight: avail, missing: false });
        } else {
          resolvedRows.push({ row, reqW });
        }
      }
    }

    if (shortages.length > 0 && syncMode === 'strict') {
      const first = shortages[0];
      const msg = first.missing
        ? `الخامة "${first.material_name}" غير معرّفة في المخزن؛ عرّفها أولاً أو اختر وضع الترحيل المناسب`
        : `المتاح في المخزن من "${first.material_name}" هو ${first.available_weight} كجم فقط ولا يكفي لخصم ${first.required_weight} كجم للتشغيلة`;
      return { ok: false, code: 'INVENTORY_DEFICIT', message: msg, shortages };
    }

    for (const { row, reqW } of resolvedRows) {
      await client.query(`UPDATE inventory SET issued_quantity = COALESCE(issued_quantity, 0) + $1, updated_at = NOW() WHERE id = $2`, [reqW, row.id]);
      await client.query(
        `INSERT INTO factory_inventory_movements (branch_id, date, inventory_id, item_name, movement_type, weight_delta, reference_type, reference_id, party_label, notes, created_by)
         VALUES ($1,$2,$3,$4,'production_consume',$5,'factory_batch',$6,$7,$8,$9)`,
        [branch_id, dt, row.id, row.product, -reqW, batchId, `تشغيلة #${batchNumber}`, 'مدخلات تشغيل الأفران', userId]
      );
    }
  }

  const outW = num(ingotsOutput);
  if (outW > 0) {
    const outQ = await client.query(
      `SELECT id, product FROM inventory
       WHERE branch_id = $1 AND LOWER(TRIM(product)) = LOWER(TRIM('قوالب ألومنيوم'))
       ORDER BY id DESC LIMIT 1 FOR UPDATE`,
      [branch_id]
    );
    let outId = outQ.rows[0]?.id;
    if (outId) {
      await client.query(`UPDATE inventory SET weight_quantity = COALESCE(weight_quantity, 0) + $1, date = $2, updated_at = NOW() WHERE id = $3`, [outW, dt, outId]);
    } else {
      const ins = await client.query(
        `INSERT INTO inventory (branch_id, date, company, product, weight_quantity, count, roll_price, price_per_kg, issued_quantity, issued_rolls, total, notes)
         VALUES ($1,$2,'قوالب منتجة','قوالب ألومنيوم',$3,0,0,0,0,0,0,'إنتاج أفران المصنع') RETURNING id`,
        [branch_id, dt, outW]
      );
      outId = ins.rows[0].id;
    }
    await client.query(
      `INSERT INTO factory_inventory_movements (branch_id, date, inventory_id, item_name, movement_type, weight_delta, reference_type, reference_id, party_label, notes, created_by)
       VALUES ($1,$2,$3,'قوالب ألومنيوم','production_output',$4,'factory_batch',$5,$6,$7,$8)`,
      [branch_id, dt, outId, outW, batchId, `تشغيلة #${batchNumber}`, 'إنتاج قوالب من الأفران', userId]
    );
  }

  await client.query(`UPDATE factory_production_batches SET synced_to_inventory = true WHERE id = $1`, [batchId]);
  return { ok: true };
};

const createBatch = async (req, res, next) => {
  const client = await pool.connect();
  try {
    const branch_id = getEffectiveBranchId(req);
    const data = normalizeBatchPayload(req.body);
    const sync_to_inventory = req.body.sync_to_inventory === true || req.body.sync_to_inventory === 'true';
    if (!data.batch_number && data.total_input_weight === 0 && data.ingots_output_weight === 0) {
      return sendError(res, 'يرجى إدخال رقم التشغيلة أو كميات التشغيل');
    }

    await client.query('BEGIN');
    const bRes = await client.query(
      `INSERT INTO factory_production_batches
        (branch_id, batch_number, date, day_name, furnace_operator, start_time, end_time,
         total_input_weight, ingots_output_weight, expected_output_weight, variance_weight, actual_yield_pct,
         analysis_note, notes, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING *`,
      [
        branch_id, data.batch_number, data.date, data.day_name, data.furnace_operator,
        data.start_time, data.end_time, data.total_input_weight, data.ingots_output_weight,
        data.expected_output_weight, data.variance_weight, data.actual_yield_pct,
        data.analysis_note, data.notes, req.user?.id || null,
      ]
    );
    let batch = bRes.rows[0];

    for (const it of data.items) {
      await client.query(
        `INSERT INTO factory_production_materials (branch_id, name, is_active)
         VALUES ($1, $2, true) ON CONFLICT (branch_id, name) DO NOTHING`,
        [branch_id, it.material_name]
      );
      await client.query(
        `INSERT INTO factory_production_batch_items
          (branch_id, batch_id, material_name, received_weight, returned_weight, net_input_weight, yield_ratio, expected_output_weight, notes)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [branch_id, batch.id, it.material_name, it.received_weight, it.returned_weight, it.net_input_weight, it.yield_ratio, it.expected_output_weight, it.notes]
      );
    }

    if (sync_to_inventory) {
      const invSync = await applyBatchInventorySync(
        client, branch_id, batch.id, batch.batch_number, data.date, data.items, data.ingots_output_weight, req.user?.id || null
      );
      if (!invSync.ok) {
        await client.query('ROLLBACK');
        return sendError(res, invSync.message, 400);
      }
      batch.synced_to_inventory = true;
    }

    await client.query('COMMIT');
    return sendSuccess(res, batch, 201, 'تم تسجيل التشغيلة بنجاح');
  } catch (err) {
    await client.query('ROLLBACK');
    next(err);
  } finally {
    client.release();
  }
};

const syncBatchToInventory = async (req, res, next) => {
  const client = await pool.connect();
  try {
    const branch_id = getEffectiveBranchId(req);
    const { id } = req.params;
    const sync_mode = ['strict', 'output_only', 'allow_deficit'].includes(req.body?.sync_mode) ? req.body.sync_mode : 'strict';
    await client.query('BEGIN');
    const bQ = await client.query(`SELECT * FROM factory_production_batches WHERE id = $1 AND branch_id = $2 FOR UPDATE`, [id, branch_id]);
    if (bQ.rows.length === 0) {
      await client.query('ROLLBACK');
      return sendError(res, 'التشغيلة غير موجودة', 404);
    }
    const batch = bQ.rows[0];
    if (batch.synced_to_inventory) {
      await client.query('ROLLBACK');
      return sendError(res, 'تم ترحيل هذه التشغيلة للمخزن بالفعل', 400);
    }
    const itQ = await client.query(`SELECT * FROM factory_production_batch_items WHERE batch_id = $1`, [id]);
    const dt = batch.date instanceof Date
      ? `${batch.date.getFullYear()}-${String(batch.date.getMonth() + 1).padStart(2, '0')}-${String(batch.date.getDate()).padStart(2, '0')}`
      : safeDate(batch.date);

    const invSync = await applyBatchInventorySync(
      client, branch_id, batch.id, batch.batch_number, dt, itQ.rows, batch.ingots_output_weight, req.user?.id || null, sync_mode
    );
    if (!invSync.ok) {
      await client.query('ROLLBACK');
      return res.status(400).json({
        success: false,
        message: invSync.message,
        code: invSync.code || 'SYNC_FAILED',
        shortages: invSync.shortages || [],
      });
    }
    await client.query('COMMIT');
    const successMsg = sync_mode === 'output_only'
      ? 'تم إضافة القوالب المنتجة فقط إلى المخزن بنجاح'
      : 'تم خصم الخامات وإضافة القوالب المنتجة إلى المخزن بنجاح';
    return sendSuccess(res, { ...batch, synced_to_inventory: true }, 200, successMsg);
  } catch (err) {
    await client.query('ROLLBACK');
    next(err);
  } finally {
    client.release();
  }
};

const updateBatch = async (req, res, next) => {
  const client = await pool.connect();
  try {
    const branch_id = getEffectiveBranchId(req);
    const { id } = req.params;
    const existing = await client.query(`SELECT id FROM factory_production_batches WHERE id = $1 AND branch_id = $2`, [id, branch_id]);
    if (existing.rows.length === 0) return sendError(res, 'التشغيلة غير موجودة', 404);

    const data = normalizeBatchPayload(req.body);
    await client.query('BEGIN');
    const bRes = await client.query(
      `UPDATE factory_production_batches
       SET batch_number=$1, date=$2, day_name=$3, furnace_operator=$4, start_time=$5, end_time=$6,
           total_input_weight=$7, ingots_output_weight=$8, expected_output_weight=$9, variance_weight=$10,
           actual_yield_pct=$11, analysis_note=$12, notes=$13, updated_at=NOW()
       WHERE id=$14 AND branch_id=$15 RETURNING *`,
      [
        data.batch_number, data.date, data.day_name, data.furnace_operator, data.start_time, data.end_time,
        data.total_input_weight, data.ingots_output_weight, data.expected_output_weight, data.variance_weight,
        data.actual_yield_pct, data.analysis_note, data.notes, id, branch_id,
      ]
    );

    await client.query(`DELETE FROM factory_production_batch_items WHERE batch_id = $1 AND branch_id = $2`, [id, branch_id]);
    for (const it of data.items) {
      await client.query(
        `INSERT INTO factory_production_materials (branch_id, name, is_active)
         VALUES ($1, $2, true) ON CONFLICT (branch_id, name) DO NOTHING`,
        [branch_id, it.material_name]
      );
      await client.query(
        `INSERT INTO factory_production_batch_items
          (branch_id, batch_id, material_name, received_weight, returned_weight, net_input_weight, yield_ratio, expected_output_weight, notes)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [branch_id, id, it.material_name, it.received_weight, it.returned_weight, it.net_input_weight, it.yield_ratio, it.expected_output_weight, it.notes]
      );
    }

    await client.query('COMMIT');
    return sendSuccess(res, bRes.rows[0], 200, 'تم تحديث التشغيلة بنجاح');
  } catch (err) {
    await client.query('ROLLBACK');
    next(err);
  } finally {
    client.release();
  }
};

const deleteBatch = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    const { id } = req.params;
    const del = await pool.query(`DELETE FROM factory_production_batches WHERE id = $1 AND branch_id = $2 RETURNING id`, [id, branch_id]);
    if (del.rows.length === 0) return sendError(res, 'التشغيلة غير موجودة', 404);
    return sendSuccess(res, null, 200, 'تم حذف التشغيلة بنجاح');
  } catch (err) {
    next(err);
  }
};

// ═════════════════════════════════════════════════════════════════════════════
// 3. FURNACE FLOOR LOGS & RETURNS (تفاصيل دخول/خروج/مرتجع الأفران ويومية الفرن)
// ═════════════════════════════════════════════════════════════════════════════

const getFloorLogs = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    const { log_type = 'all', furnace_name, batch_number, dateFrom, dateTo, search, page = 1, limit = 150 } = req.query;
    const { limit: lim, offset } = paginate(page, limit);

    const params = [branch_id];
    let pIdx = 2;
    let where = `WHERE branch_id = $1`;

    if (log_type && log_type !== 'all') {
      where += ` AND log_type = $${pIdx}`;
      params.push(log_type);
      pIdx++;
    }
    if (furnace_name && furnace_name !== 'all') {
      where += ` AND furnace_name = $${pIdx}`;
      params.push(furnace_name);
      pIdx++;
    }
    if (batch_number && batch_number.trim()) {
      where += ` AND batch_number = $${pIdx}`;
      params.push(batch_number.trim());
      pIdx++;
    }
    if (dateFrom) {
      where += ` AND date >= $${pIdx}`;
      params.push(dateFrom);
      pIdx++;
    }
    if (dateTo) {
      where += ` AND date <= $${pIdx}`;
      params.push(dateTo);
      pIdx++;
    }
    if (search && search.trim()) {
      where += ` AND (COALESCE(furnace_name,'') ILIKE $${pIdx} OR COALESCE(batch_number,'') ILIKE $${pIdx} OR COALESCE(notes,'') ILIKE $${pIdx} OR materials_json::text ILIKE $${pIdx})`;
      params.push(`%${search.trim()}%`);
      pIdx++;
    }

    const sumRes = await pool.query(
      `SELECT
         COUNT(*) AS total_count,
         COALESCE(SUM(CASE WHEN log_type = 'entry' THEN total_weight ELSE 0 END), 0) AS total_entry_weight,
         COALESCE(SUM(CASE WHEN log_type = 'consumed' THEN total_weight ELSE 0 END), 0) AS total_consumed_weight,
         COALESCE(SUM(CASE WHEN log_type = 'return' THEN total_weight ELSE 0 END), 0) AS total_return_weight,
         COALESCE(SUM(ingots_count), 0) AS total_ingots_count
       FROM factory_furnace_floor_logs ${where}`,
      params
    );
    const sr = sumRes.rows[0] || {};
    const totalCount = parseInt(sr.total_count || 0, 10);

    const dataRes = await pool.query(
      `SELECT * FROM factory_furnace_floor_logs ${where}
       ORDER BY date DESC, id DESC LIMIT $${pIdx} OFFSET $${pIdx + 1}`,
      [...params, lim, offset]
    );

    const fnRes = await pool.query(
      `SELECT DISTINCT furnace_name FROM factory_furnace_floor_logs WHERE branch_id = $1 AND furnace_name <> '' ORDER BY furnace_name ASC`,
      [branch_id]
    );

    return sendSuccess(res, {
      records: dataRes.rows.map((r) => ({
        ...r,
        total_weight: num(r.total_weight),
        ingots_count: num(r.ingots_count),
        materials_json: r.materials_json || {},
      })),
      furnaces: fnRes.rows.map((r) => r.furnace_name),
      summary: {
        total_count: totalCount,
        total_entry_weight: num(sr.total_entry_weight),
        total_consumed_weight: num(sr.total_consumed_weight),
        total_return_weight: num(sr.total_return_weight),
        total_ingots_count: num(sr.total_ingots_count),
      },
      pagination: { page: parseInt(page, 10), limit: lim, total: totalCount, totalPages: Math.max(1, Math.ceil(totalCount / lim)) },
    });
  } catch (err) {
    next(err);
  }
};

const createFloorLog = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    const { date, batch_number = '', furnace_name = '', log_type = 'entry', materials_json = {}, total_weight, ingots_count = 0, notes = '' } = req.body;
    const matObj = materials_json && typeof materials_json === 'object' ? materials_json : {};
    const computedSum = Object.values(matObj).reduce((s, v) => s + num(v), 0);
    const finalTotal = total_weight !== undefined && total_weight !== '' ? num(total_weight) : computedSum;

    const result = await pool.query(
      `INSERT INTO factory_furnace_floor_logs
        (branch_id, date, batch_number, furnace_name, log_type, materials_json, total_weight, ingots_count, notes, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [branch_id, safeDate(date), String(batch_number).trim(), String(furnace_name).trim(), log_type, JSON.stringify(matObj), finalTotal, num(ingots_count), String(notes).trim(), req.user?.id || null]
    );
    return sendSuccess(res, result.rows[0], 201, 'تم تسجيل حركة صالة الأفران بنجاح');
  } catch (err) {
    next(err);
  }
};

const deleteFloorLog = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    const { id } = req.params;
    const del = await pool.query(`DELETE FROM factory_furnace_floor_logs WHERE id = $1 AND branch_id = $2 RETURNING id`, [id, branch_id]);
    if (del.rows.length === 0) return sendError(res, 'السجل غير موجود', 404);
    return sendSuccess(res, null, 200, 'تم الحذف بنجاح');
  } catch (err) {
    next(err);
  }
};

// ═════════════════════════════════════════════════════════════════════════════
// 4. FURNACE WAGES & ADVANCES (أجور ومرتبات عمال الأفران والسلف)
// ═════════════════════════════════════════════════════════════════════════════

const computeWageRow = (b) => {
  const production_qty = num(b.production_qty);
  const unit_rate = num(b.unit_rate);
  const bazzaz_qty = num(b.bazzaz_qty);
  const bazzaz_ratio = num(b.bazzaz_ratio);
  const bazzaz_metal_qty =
    b.bazzaz_metal_qty !== undefined && b.bazzaz_metal_qty !== '' && b.bazzaz_metal_qty !== null
      ? num(b.bazzaz_metal_qty)
      : Number((bazzaz_qty * bazzaz_ratio).toFixed(3));
  const net_ingots_qty =
    b.net_ingots_qty !== undefined && b.net_ingots_qty !== '' && b.net_ingots_qty !== null
      ? num(b.net_ingots_qty)
      : Number((production_qty - bazzaz_metal_qty).toFixed(3));

  const bazzaz_labor_cost = num(b.bazzaz_labor_cost);
  const material_labor_cost =
    b.material_labor_cost !== undefined && b.material_labor_cost !== '' && b.material_labor_cost !== null
      ? num(b.material_labor_cost)
      : Number((net_ingots_qty * unit_rate).toFixed(2));

  const total_wage =
    b.total_wage !== undefined && b.total_wage !== '' && b.total_wage !== null
      ? num(b.total_wage)
      : Number((bazzaz_labor_cost + material_labor_cost).toFixed(2));

  const advance_hossam = num(b.advance_hossam);
  const advance_ahmed = num(b.advance_ahmed);
  const advance_amount =
    b.advance_amount !== undefined && b.advance_amount !== '' && b.advance_amount !== null
      ? num(b.advance_amount)
      : Number((advance_hossam + advance_ahmed).toFixed(2));

  const net_due =
    b.net_due !== undefined && b.net_due !== '' && b.net_due !== null
      ? num(b.net_due)
      : Number((total_wage - advance_amount).toFixed(2));

  return {
    period_title: String(b.period_title || '').trim(),
    furnace_name: String(b.furnace_name || '').trim(),
    date: b.date ? safeDate(b.date) : null,
    day_name: String(b.day_name || '').trim(),
    batch_number: String(b.batch_number || '').trim(),
    row_type: b.row_type || 'production',
    production_qty,
    unit_rate,
    bazzaz_qty,
    bazzaz_ratio,
    bazzaz_metal_qty,
    net_ingots_qty,
    bazzaz_labor_cost,
    material_labor_cost,
    total_wage,
    advance_amount,
    advance_hossam,
    advance_ahmed,
    net_due,
    notes: String(b.notes || '').trim(),
  };
};

const getWages = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    const { furnace_name = 'all', period_title = 'all', row_type = 'all', search } = req.query;

    const params = [branch_id];
    let pIdx = 2;
    let where = `WHERE branch_id = $1`;

    if (furnace_name && furnace_name !== 'all') {
      where += ` AND furnace_name = $${pIdx}`;
      params.push(furnace_name);
      pIdx++;
    }
    if (period_title && period_title !== 'all') {
      where += ` AND period_title = $${pIdx}`;
      params.push(period_title);
      pIdx++;
    }
    if (row_type && row_type !== 'all') {
      where += ` AND row_type = $${pIdx}`;
      params.push(row_type);
      pIdx++;
    }
    if (search && search.trim()) {
      where += ` AND (COALESCE(furnace_name,'') ILIKE $${pIdx} OR COALESCE(period_title,'') ILIKE $${pIdx} OR COALESCE(batch_number,'') ILIKE $${pIdx} OR COALESCE(notes,'') ILIKE $${pIdx})`;
      params.push(`%${search.trim()}%`);
      pIdx++;
    }

    const resRows = await pool.query(`SELECT * FROM factory_furnace_wages ${where} ORDER BY date DESC NULLS LAST, id DESC`, params);
    const records = resRows.rows.map((r) => ({
      ...r,
      production_qty: num(r.production_qty),
      unit_rate: num(r.unit_rate),
      bazzaz_qty: num(r.bazzaz_qty),
      bazzaz_ratio: num(r.bazzaz_ratio),
      bazzaz_metal_qty: num(r.bazzaz_metal_qty),
      net_ingots_qty: num(r.net_ingots_qty),
      bazzaz_labor_cost: num(r.bazzaz_labor_cost),
      material_labor_cost: num(r.material_labor_cost),
      total_wage: num(r.total_wage),
      advance_amount: num(r.advance_amount),
      advance_hossam: num(r.advance_hossam),
      advance_ahmed: num(r.advance_ahmed),
      net_due: num(r.net_due),
    }));

    const summary = records.reduce(
      (acc, r) => {
        acc.total_production_qty += r.production_qty;
        acc.total_bazzaz_qty += r.bazzaz_qty;
        acc.total_net_ingots_qty += r.net_ingots_qty;
        acc.total_wage += r.total_wage;
        acc.total_advances += r.advance_amount;
        acc.total_net_due += r.net_due;
        return acc;
      },
      { total_count: records.length, total_production_qty: 0, total_bazzaz_qty: 0, total_net_ingots_qty: 0, total_wage: 0, total_advances: 0, total_net_due: 0 }
    );

    const [fnRes, prRes] = await Promise.all([
      pool.query(`SELECT DISTINCT furnace_name FROM factory_furnace_wages WHERE branch_id = $1 AND furnace_name <> '' ORDER BY furnace_name ASC`, [branch_id]),
      pool.query(`SELECT DISTINCT period_title FROM factory_furnace_wages WHERE branch_id = $1 AND period_title <> '' ORDER BY period_title ASC`, [branch_id]),
    ]);

    return sendSuccess(res, {
      records,
      summary,
      furnaces: fnRes.rows.map((r) => r.furnace_name),
      periods: prRes.rows.map((r) => r.period_title),
    });
  } catch (err) {
    next(err);
  }
};

const createWage = async (req, res, next) => {
  const client = await pool.connect();
  try {
    const branch_id = getEffectiveBranchId(req);
    const w = computeWageRow(req.body);
    const { sync_to_expense = false, sync_channel = 'cash', sync_amount } = req.body;

    await client.query('BEGIN');
    const result = await client.query(
      `INSERT INTO factory_furnace_wages
        (branch_id, period_title, furnace_name, date, day_name, batch_number, row_type,
         production_qty, unit_rate, bazzaz_qty, bazzaz_ratio, bazzaz_metal_qty, net_ingots_qty,
         bazzaz_labor_cost, material_labor_cost, total_wage, advance_amount, advance_hossam, advance_ahmed, net_due, notes, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22) RETURNING *`,
      [
        branch_id, w.period_title, w.furnace_name, w.date, w.day_name, w.batch_number, w.row_type,
        w.production_qty, w.unit_rate, w.bazzaz_qty, w.bazzaz_ratio, w.bazzaz_metal_qty, w.net_ingots_qty,
        w.bazzaz_labor_cost, w.material_labor_cost, w.total_wage, w.advance_amount, w.advance_hossam, w.advance_ahmed, w.net_due, w.notes, req.user?.id || null,
      ]
    );
    let row = result.rows[0];
    const payout = num(sync_amount) > 0 ? num(sync_amount) : (w.advance_amount > 0 ? w.advance_amount : Math.max(0, w.net_due));
    if (sync_to_expense && payout > 0) {
      const exSync = await syncOutflowToExpenses(client, branch_id, {
        date: w.date || safeDate(null),
        description: `أجور / سلف أفران: ${w.furnace_name || 'الأفران'}${w.batch_number ? ` (تشغيلة #${w.batch_number})` : ''}`,
        amount: payout,
        channel: sync_channel || 'cash',
        recipient_name: w.furnace_name || '',
        notes: w.notes || w.period_title || '',
      });
      if (!exSync.ok) {
        await client.query('ROLLBACK');
        return sendError(res, exSync.message, exSync.status || 400);
      }
      const upd = await client.query(`UPDATE factory_furnace_wages SET synced_to_expense = true, expense_id = $1 WHERE id = $2 RETURNING *`, [exSync.id, row.id]);
      row = upd.rows[0];
    }
    await client.query('COMMIT');
    return sendSuccess(res, row, 201, 'تم تسجيل بند الأجور بنجاح');
  } catch (err) {
    await client.query('ROLLBACK');
    next(err);
  } finally {
    client.release();
  }
};

const syncWageToExpense = async (req, res, next) => {
  const client = await pool.connect();
  try {
    const branch_id = getEffectiveBranchId(req);
    await client.query('BEGIN');
    const q = await client.query(`SELECT * FROM factory_furnace_wages WHERE id = $1 AND branch_id = $2 FOR UPDATE`, [req.params.id, branch_id]);
    if (q.rows.length === 0) { await client.query('ROLLBACK'); return sendError(res, 'السجل غير موجود', 404); }
    const w = q.rows[0];
    if (w.synced_to_expense) { await client.query('ROLLBACK'); return sendError(res, 'تم ترحيل هذا البند للمصروفات بالفعل', 400); }
    const amt = num(req.body?.amount) > 0 ? num(req.body.amount) : (num(w.advance_amount) > 0 ? num(w.advance_amount) : Math.max(0, num(w.net_due)));
    if (amt <= 0) { await client.query('ROLLBACK'); return sendError(res, 'لا يوجد مبلغ موجب للترحيل للمصروفات', 400); }

    const exSync = await syncOutflowToExpenses(client, branch_id, {
      date: w.date || null,
      description: `أجور / سلف أفران: ${w.furnace_name || 'الأفران'}${w.batch_number ? ` (تشغيلة #${w.batch_number})` : ''}`,
      amount: amt,
      channel: req.body?.channel || 'cash',
      recipient_name: w.furnace_name || '',
      notes: w.notes || w.period_title || '',
    });
    if (!exSync.ok) { await client.query('ROLLBACK'); return sendError(res, exSync.message, exSync.status || 400); }
    const upd = await client.query(`UPDATE factory_furnace_wages SET synced_to_expense = true, expense_id = $1 WHERE id = $2 RETURNING *`, [exSync.id, w.id]);
    await client.query('COMMIT');
    return sendSuccess(res, upd.rows[0], 200, 'تم ترحيل بند الأجور إلى المصروفات والخزينة بنجاح');
  } catch (err) { await client.query('ROLLBACK'); next(err); } finally { client.release(); }
};

const deleteWage = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    const { id } = req.params;
    const del = await pool.query(`DELETE FROM factory_furnace_wages WHERE id = $1 AND branch_id = $2 RETURNING id`, [id, branch_id]);
    if (del.rows.length === 0) return sendError(res, 'السجل غير موجود', 404);
    return sendSuccess(res, null, 200, 'تم الحذف بنجاح');
  } catch (err) {
    next(err);
  }
};

// ═════════════════════════════════════════════════════════════════════════════
// 5. FURNACE DIESEL CONSUMPTION (استهلاك السولار / الجاز للأفران)
// ═════════════════════════════════════════════════════════════════════════════

const getDiesel = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    const { dateFrom, dateTo, search } = req.query;

    const params = [branch_id];
    let pIdx = 2;
    let where = `WHERE branch_id = $1`;

    if (dateFrom) {
      where += ` AND date >= $${pIdx}`;
      params.push(dateFrom);
      pIdx++;
    }
    if (dateTo) {
      where += ` AND date <= $${pIdx}`;
      params.push(dateTo);
      pIdx++;
    }
    if (search && search.trim()) {
      where += ` AND COALESCE(notes,'') ILIKE $${pIdx}`;
      params.push(`%${search.trim()}%`);
      pIdx++;
    }

    const [rowsRes, prodRes] = await Promise.all([
      pool.query(`SELECT * FROM factory_furnace_diesel ${where} ORDER BY date DESC, id DESC`, params),
      pool.query(`SELECT COALESCE(SUM(total_input_weight),0) AS molten_kg, COALESCE(SUM(ingots_output_weight),0) AS ingots_kg FROM factory_production_batches WHERE branch_id = $1`, [branch_id]),
    ]);

    const records = rowsRes.rows.map((r) => ({
      ...r,
      total_liters: num(r.total_liters),
      clark_cars_liters: num(r.clark_cars_liters),
      net_furnace_liters: num(r.net_furnace_liters),
      unit_price: num(r.unit_price),
      total_cost: num(r.total_cost),
    }));

    const total_liters = records.reduce((s, r) => s + r.total_liters, 0);
    const total_clark_cars_liters = records.reduce((s, r) => s + r.clark_cars_liters, 0);
    const total_net_furnace_liters = records.reduce((s, r) => s + r.net_furnace_liters, 0);
    const total_cost = records.reduce((s, r) => s + r.total_cost, 0);

    const moltenKg = num(prodRes.rows[0]?.molten_kg);
    const ingotsKg = num(prodRes.rows[0]?.ingots_kg);

    return sendSuccess(res, {
      records,
      summary: {
        total_count: records.length,
        total_liters,
        total_clark_cars_liters,
        total_net_furnace_liters,
        total_cost,
        total_molten_input_kg: moltenKg,
        total_ingots_kg: ingotsKg,
        liters_per_ton_input: moltenKg > 0 ? Number(((total_net_furnace_liters / moltenKg) * 1000).toFixed(2)) : 0,
        liters_per_ton_ingots: ingotsKg > 0 ? Number(((total_net_furnace_liters / ingotsKg) * 1000).toFixed(2)) : 0,
      },
    });
  } catch (err) {
    next(err);
  }
};

const createDiesel = async (req, res, next) => {
  const client = await pool.connect();
  try {
    const branch_id = getEffectiveBranchId(req);
    const { date, total_liters = 0, clark_cars_liters = 0, net_furnace_liters, unit_price = 0, total_cost, notes = '', sync_to_expense = false, sync_channel = 'cash' } = req.body;
    const totL = num(total_liters);
    const clarkL = num(clark_cars_liters);
    const netL = net_furnace_liters !== undefined && net_furnace_liters !== '' ? num(net_furnace_liters) : Number((totL - clarkL).toFixed(3));
    const uPrice = num(unit_price);
    const cost = total_cost !== undefined && total_cost !== '' ? num(total_cost) : Number((totL * uPrice).toFixed(2));

    await client.query('BEGIN');
    const result = await client.query(
      `INSERT INTO factory_furnace_diesel
        (branch_id, date, total_liters, clark_cars_liters, net_furnace_liters, unit_price, total_cost, notes, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [branch_id, safeDate(date), totL, clarkL, netL, uPrice, cost, String(notes || '').trim(), req.user?.id || null]
    );
    let row = result.rows[0];
    if (sync_to_expense && cost > 0) {
      const exSync = await syncOutflowToExpenses(client, branch_id, {
        date: safeDate(date),
        description: `سولار / جاز للأفران (${totL} لتر)`,
        amount: cost,
        channel: sync_channel || 'cash',
        notes: String(notes || '').trim(),
      });
      if (!exSync.ok) {
        await client.query('ROLLBACK');
        return sendError(res, exSync.message, exSync.status || 400);
      }
      const upd = await client.query(`UPDATE factory_furnace_diesel SET synced_to_expense = true, expense_id = $1 WHERE id = $2 RETURNING *`, [exSync.id, row.id]);
      row = upd.rows[0];
    }
    await client.query('COMMIT');
    return sendSuccess(res, row, 201, 'تم تسجيل استهلاك السولار بنجاح');
  } catch (err) {
    await client.query('ROLLBACK');
    next(err);
  } finally {
    client.release();
  }
};

const syncDieselToExpense = async (req, res, next) => {
  const client = await pool.connect();
  try {
    const branch_id = getEffectiveBranchId(req);
    await client.query('BEGIN');
    const q = await client.query(`SELECT * FROM factory_furnace_diesel WHERE id = $1 AND branch_id = $2 FOR UPDATE`, [req.params.id, branch_id]);
    if (q.rows.length === 0) { await client.query('ROLLBACK'); return sendError(res, 'السجل غير موجود', 404); }
    const d = q.rows[0];
    if (d.synced_to_expense) { await client.query('ROLLBACK'); return sendError(res, 'تم ترحيل السولار للمصروفات بالفعل', 400); }
    const amt = num(d.total_cost);
    if (amt <= 0) { await client.query('ROLLBACK'); return sendError(res, 'لا توجد تكلفة موجبة للسولار للترحيل', 400); }

    const exSync = await syncOutflowToExpenses(client, branch_id, {
      date: d.date,
      description: `سولار / جاز للأفران (${num(d.total_liters)} لتر)`,
      amount: amt,
      channel: req.body?.channel || 'cash',
      notes: d.notes || '',
    });
    if (!exSync.ok) { await client.query('ROLLBACK'); return sendError(res, exSync.message, exSync.status || 400); }
    const upd = await client.query(`UPDATE factory_furnace_diesel SET synced_to_expense = true, expense_id = $1 WHERE id = $2 RETURNING *`, [exSync.id, d.id]);
    await client.query('COMMIT');
    return sendSuccess(res, upd.rows[0], 200, 'تم ترحيل السولار إلى المصروفات والخزينة بنجاح');
  } catch (err) { await client.query('ROLLBACK'); next(err); } finally { client.release(); }
};

const deleteDiesel = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    const { id } = req.params;
    const del = await pool.query(`DELETE FROM factory_furnace_diesel WHERE id = $1 AND branch_id = $2 RETURNING id`, [id, branch_id]);
    if (del.rows.length === 0) return sendError(res, 'السجل غير موجود', 404);
    return sendSuccess(res, null, 200, 'تم الحذف بنجاح');
  } catch (err) {
    next(err);
  }
};

// ═════════════════════════════════════════════════════════════════════════════
// 6. EXCEL BULK IMPORT (استيراد شيت حساب تشغيل القوالب بالكامل)
// ═════════════════════════════════════════════════════════════════════════════

const importFromExcel = async (req, res, next) => {
  const client = await pool.connect();
  try {
    const branch_id = getEffectiveBranchId(req);
    const userId = req.user?.id || null;
    const {
      replace_existing = false,
      materials = [],
      batches = [],
      floor_logs = [],
      wages = [],
      diesel = [],
    } = req.body;

    await client.query('BEGIN');

    if (replace_existing) {
      await client.query(`DELETE FROM factory_production_batch_items WHERE branch_id = $1`, [branch_id]);
      await client.query(`DELETE FROM factory_production_batches WHERE branch_id = $1`, [branch_id]);
      await client.query(`DELETE FROM factory_production_materials WHERE branch_id = $1`, [branch_id]);
      await client.query(`DELETE FROM factory_furnace_floor_logs WHERE branch_id = $1`, [branch_id]);
      await client.query(`DELETE FROM factory_furnace_wages WHERE branch_id = $1`, [branch_id]);
      await client.query(`DELETE FROM factory_furnace_diesel WHERE branch_id = $1`, [branch_id]);
    }

    let matCount = 0;
    for (let i = 0; i < materials.length; i++) {
      const m = materials[i];
      if (!m || !String(m.name || '').trim()) continue;
      await client.query(
        `INSERT INTO factory_production_materials (branch_id, name, sort_order, floor_balance, notes, is_active)
         VALUES ($1,$2,$3,$4,$5,true)
         ON CONFLICT (branch_id, name) DO UPDATE
         SET floor_balance = CASE WHEN EXCLUDED.floor_balance <> 0 THEN EXCLUDED.floor_balance ELSE factory_production_materials.floor_balance END,
             sort_order = EXCLUDED.sort_order,
             updated_at = NOW()`,
        [branch_id, String(m.name).trim(), parseInt(m.sort_order ?? i + 1, 10), num(m.floor_balance), String(m.notes || '').trim()]
      );
      matCount++;
    }

    let batchCount = 0;
    for (const rawB of batches) {
      const b = normalizeBatchPayload(rawB);
      const bRes = await client.query(
        `INSERT INTO factory_production_batches
          (branch_id, batch_number, date, day_name, furnace_operator, start_time, end_time,
           total_input_weight, ingots_output_weight, expected_output_weight, variance_weight, actual_yield_pct,
           analysis_note, notes, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id`,
        [
          branch_id, b.batch_number, b.date, b.day_name, b.furnace_operator, b.start_time, b.end_time,
          b.total_input_weight, b.ingots_output_weight, b.expected_output_weight, b.variance_weight,
          b.actual_yield_pct, b.analysis_note, b.notes, userId,
        ]
      );
      const batchId = bRes.rows[0].id;
      for (const it of b.items) {
        await client.query(
          `INSERT INTO factory_production_materials (branch_id, name, is_active)
           VALUES ($1, $2, true) ON CONFLICT (branch_id, name) DO NOTHING`,
          [branch_id, it.material_name]
        );
        await client.query(
          `INSERT INTO factory_production_batch_items
            (branch_id, batch_id, material_name, received_weight, returned_weight, net_input_weight, yield_ratio, expected_output_weight, notes)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [branch_id, batchId, it.material_name, it.received_weight, it.returned_weight, it.net_input_weight, it.yield_ratio, it.expected_output_weight, it.notes]
        );
      }
      batchCount++;
    }

    let floorCount = 0;
    for (const fl of floor_logs) {
      const matObj = fl.materials_json && typeof fl.materials_json === 'object' ? fl.materials_json : {};
      await client.query(
        `INSERT INTO factory_furnace_floor_logs
          (branch_id, date, batch_number, furnace_name, log_type, materials_json, total_weight, ingots_count, notes, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [
          branch_id, safeDate(fl.date), String(fl.batch_number || '').trim(), String(fl.furnace_name || '').trim(),
          fl.log_type || 'entry', JSON.stringify(matObj), num(fl.total_weight), num(fl.ingots_count), String(fl.notes || '').trim(), userId,
        ]
      );
      floorCount++;
    }

    let wageCount = 0;
    for (const rw of wages) {
      const w = computeWageRow(rw);
      await client.query(
        `INSERT INTO factory_furnace_wages
          (branch_id, period_title, furnace_name, date, day_name, batch_number, row_type,
           production_qty, unit_rate, bazzaz_qty, bazzaz_ratio, bazzaz_metal_qty, net_ingots_qty,
           bazzaz_labor_cost, material_labor_cost, total_wage, advance_amount, advance_hossam, advance_ahmed, net_due, notes, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)`,
        [
          branch_id, w.period_title, w.furnace_name, w.date, w.day_name, w.batch_number, w.row_type,
          w.production_qty, w.unit_rate, w.bazzaz_qty, w.bazzaz_ratio, w.bazzaz_metal_qty, w.net_ingots_qty,
          w.bazzaz_labor_cost, w.material_labor_cost, w.total_wage, w.advance_amount, w.advance_hossam, w.advance_ahmed, w.net_due, w.notes, userId,
        ]
      );
      wageCount++;
    }

    let dieselCount = 0;
    for (const rd of diesel) {
      const totL = num(rd.total_liters);
      const clarkL = num(rd.clark_cars_liters);
      const netL = rd.net_furnace_liters !== undefined ? num(rd.net_furnace_liters) : Number((totL - clarkL).toFixed(3));
      await client.query(
        `INSERT INTO factory_furnace_diesel
          (branch_id, date, total_liters, clark_cars_liters, net_furnace_liters, unit_price, total_cost, notes, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [branch_id, safeDate(rd.date), totL, clarkL, netL, num(rd.unit_price), num(rd.total_cost), String(rd.notes || '').trim(), userId]
      );
      dieselCount++;
    }

    await client.query('COMMIT');
    return sendSuccess(
      res,
      { imported: { materials: matCount, batches: batchCount, floor_logs: floorCount, wages: wageCount, diesel: dieselCount } },
      200,
      `تم استيراد ${batchCount} تشغيلة، ${floorCount} حركة صالة أفران، ${wageCount} بند أجور، و${dieselCount} سجل سولار بنجاح`
    );
  } catch (err) {
    await client.query('ROLLBACK');
    next(err);
  } finally {
    client.release();
  }
};

module.exports = {
  getMaterials,
  upsertMaterial,
  updateMaterial,
  deleteMaterial,
  getBatches,
  createBatch,
  syncBatchToInventory,
  updateBatch,
  deleteBatch,
  getFloorLogs,
  createFloorLog,
  deleteFloorLog,
  getWages,
  createWage,
  syncWageToExpense,
  deleteWage,
  getDiesel,
  createDiesel,
  syncDieselToExpense,
  deleteDiesel,
  importFromExcel,
};
