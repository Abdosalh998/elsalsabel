const pool = require('../../config/db');
const { sendSuccess, sendError, paginate, getEffectiveBranchId } = require('../../utils/helpers');
const { syncOutflowToExpenses } = require('../factory-reports/factorySync.helper');
const { normalizeArabicName, cleanDisplayName } = require('../factory-parties/arabicName.helper');
const { syncBranchMasterParties } = require('../factory-parties/factoryParties.controller');

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

const safeDate = (d) => (d && /^\d{4}-\d{2}-\d{2}$/.test(String(d).slice(0, 10)) ? String(d).slice(0, 10) : new Date().toISOString().slice(0, 10));

// ═════════════════════════════════════════════════════════════════════════════
// 1. RAW MATERIAL SUPPLIERS & LEDGER
// ═════════════════════════════════════════════════════════════════════════════

const getSuppliers = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    const { search, balance_type = 'all' } = req.query;

    const params = [branch_id];
    let pIdx = 2;
    let where = `WHERE fs.branch_id = $1 AND fs.is_active = true`;

    if (search && search.trim()) {
      where += ` AND (fs.name ILIKE $${pIdx} OR COALESCE(fs.supplier_code, '') ILIKE $${pIdx} OR COALESCE(fs.check_beneficiary, '') ILIKE $${pIdx} OR COALESCE(fs.phone, '') ILIKE $${pIdx})`;
      params.push(`%${search.trim()}%`);
      pIdx++;
    }

    const sql = `
      WITH agg AS (
        SELECT
          fs.*,
          COALESCE(SUM(t.net_weight), 0) AS total_net_weight,
          COALESCE(SUM(t.total_amount), 0) AS total_purchases,
          COALESCE(SUM(t.adjustment_amount), 0) AS total_adjustments,
          COALESCE(SUM(t.paid_amount), 0) AS total_paid,
          COUNT(t.id) AS transactions_count
        FROM factory_suppliers fs
        LEFT JOIN factory_supplier_transactions t ON t.supplier_id = fs.id
        ${where}
        GROUP BY fs.id
      ),
      comp AS (
        SELECT *,
          (total_paid + total_adjustments) AS total_credits,
          (opening_balance + total_purchases - total_paid - total_adjustments) AS net_balance
        FROM agg
      )
      SELECT *,
        GREATEST(0, net_balance) AS payable_amount,
        GREATEST(0, -net_balance) AS receivable_amount
      FROM comp
      ${balance_type === 'payable' ? 'WHERE net_balance > 0.005' : balance_type === 'receivable' ? 'WHERE net_balance < -0.005' : balance_type === 'zero' ? 'WHERE ABS(net_balance) <= 0.005' : ''}
      ORDER BY COALESCE(NULLIF(supplier_code, ''), '999999') ASC, name ASC
    `;

    const result = await pool.query(sql, params);
    const rows = result.rows.map((r) => ({
      ...r,
      opening_balance: num(r.opening_balance),
      total_net_weight: num(r.total_net_weight),
      total_purchases: num(r.total_purchases),
      total_adjustments: num(r.total_adjustments),
      total_paid: num(r.total_paid),
      total_credits: num(r.total_credits),
      net_balance: num(r.net_balance),
      payable_amount: num(r.payable_amount),
      receivable_amount: num(r.receivable_amount),
      transactions_count: parseInt(r.transactions_count || 0, 10),
    }));

    const summary = rows.reduce(
      (acc, r) => {
        acc.suppliers_count += 1;
        acc.total_purchases += r.total_purchases;
        acc.total_adjustments += r.total_adjustments;
        acc.total_paid += r.total_paid;
        acc.total_credits += r.total_credits;
        acc.total_payable += r.payable_amount;
        acc.total_receivable += r.receivable_amount;
        acc.net_balance += r.net_balance;
        return acc;
      },
      {
        suppliers_count: 0,
        total_purchases: 0,
        total_adjustments: 0,
        total_paid: 0,
        total_credits: 0,
        total_payable: 0,
        total_receivable: 0,
        net_balance: 0,
      }
    );

    return sendSuccess(res, { suppliers: rows, summary });
  } catch (err) {
    next(err);
  }
};

const createSupplier = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    const {
      supplier_code = '',
      name,
      check_beneficiary = '',
      phone = '',
      address = '',
      opening_balance = 0,
      opening_balance_type = 'payable', // 'payable' (علينا +) | 'receivable' (لنا -)
      notes = '',
    } = req.body;

    if (!name || !name.trim()) return sendError(res, 'اسم المورد مطلوب');

    const dup = await pool.query(
      `SELECT id FROM factory_suppliers WHERE branch_id = $1 AND LOWER(TRIM(name)) = LOWER(TRIM($2)) AND is_active = true`,
      [branch_id, name.trim()]
    );
    if (dup.rows.length > 0) return sendError(res, `يوجد مورد بنفس الاسم بالفعل: "${name.trim()}"`, 409);

    const raw = Math.abs(num(opening_balance));
    const signed = opening_balance_type === 'receivable' ? -raw : (num(opening_balance) < 0 ? num(opening_balance) : raw);

    const result = await pool.query(
      `INSERT INTO factory_suppliers (branch_id, supplier_code, name, check_beneficiary, phone, address, opening_balance, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
      [branch_id, String(supplier_code || '').trim(), name.trim(), String(check_beneficiary || '').trim(), String(phone || '').trim(), String(address || '').trim(), signed, String(notes || '').trim()]
    );

    return sendSuccess(res, result.rows[0], 201, 'تم إضافة المورد بنجاح');
  } catch (err) {
    next(err);
  }
};

const updateSupplier = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    const { id } = req.params;
    const { supplier_code, name, check_beneficiary, phone, address, opening_balance, opening_balance_type, notes } = req.body;

    const existing = await pool.query(
      `SELECT * FROM factory_suppliers WHERE id = $1 AND branch_id = $2 AND is_active = true`,
      [id, branch_id]
    );
    if (existing.rows.length === 0) return sendError(res, 'المورد غير موجود', 404);
    const cur = existing.rows[0];

    let signedOpening = num(cur.opening_balance);
    if (opening_balance !== undefined) {
      const raw = num(opening_balance);
      if (opening_balance_type === 'receivable') signedOpening = -Math.abs(raw);
      else if (opening_balance_type === 'payable') signedOpening = Math.abs(raw);
      else signedOpening = raw;
    }

    const newName = name !== undefined ? name.trim() : cur.name;
    if (!newName) return sendError(res, 'اسم المورد مطلوب');

    const result = await pool.query(
      `UPDATE factory_suppliers
       SET supplier_code = $1, name = $2, check_beneficiary = $3, phone = $4, address = $5, opening_balance = $6, notes = $7, updated_at = NOW()
       WHERE id = $8 AND branch_id = $9 RETURNING *`,
      [
        supplier_code !== undefined ? String(supplier_code).trim() : cur.supplier_code,
        newName,
        check_beneficiary !== undefined ? String(check_beneficiary).trim() : cur.check_beneficiary,
        phone !== undefined ? String(phone).trim() : cur.phone,
        address !== undefined ? String(address).trim() : cur.address,
        signedOpening,
        notes !== undefined ? String(notes).trim() : cur.notes,
        id,
        branch_id,
      ]
    );
    return sendSuccess(res, result.rows[0], 200, 'تم تحديث بيانات المورد بنجاح');
  } catch (err) {
    next(err);
  }
};

const deleteSupplier = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    const { id } = req.params;
    const txRes = await pool.query(`SELECT COUNT(*) FROM factory_supplier_transactions WHERE supplier_id = $1 AND branch_id = $2`, [id, branch_id]);
    if (parseInt(txRes.rows[0].count, 10) > 0) {
      return sendError(res, 'لا يمكن حذف مورد له حركات مالية؛ احذف الحركات أولاً', 400);
    }
    const del = await pool.query(`DELETE FROM factory_suppliers WHERE id = $1 AND branch_id = $2 RETURNING id`, [id, branch_id]);
    if (del.rows.length === 0) return sendError(res, 'المورد غير موجود', 404);
    return sendSuccess(res, null, 200, 'تم حذف المورد بنجاح');
  } catch (err) {
    next(err);
  }
};

const computeSupplierTx = (body) => {
  const port_weight = num(body.port_weight);
  const car_shortage = num(body.car_shortage);
  const actual_weight = num(body.actual_weight);
  const salsabeel_weight = num(body.salsabeel_weight);
  const return_weight = num(body.return_weight);
  const discount_weight = num(body.discount_weight);
  const net_weight = actual_weight - return_weight - discount_weight;
  const unit_price = num(body.unit_price);
  const total_amount = net_weight * unit_price;
  const adjustment_amount = num(body.adjustment_amount);
  const paid_amount = num(body.paid_amount);

  return {
    port_weight,
    car_shortage,
    actual_weight,
    salsabeel_weight,
    return_weight,
    discount_weight,
    net_weight,
    unit_price,
    total_amount,
    adjustment_amount,
    paid_amount,
  };
};

const getTransactions = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    const { supplier_id, voucher_type = 'all', dateFrom, dateTo, search, sort = 'desc', page = 1, limit = 100 } = req.query;
    const { offset } = paginate(page, limit);

    let where = `WHERE t.branch_id = $1`;
    const params = [branch_id];
    let pIdx = 2;

    if (supplier_id && supplier_id !== 'all') {
      where += ` AND t.supplier_id = $${pIdx++}`;
      params.push(Number(supplier_id));
    }
    if (voucher_type && voucher_type !== 'all') {
      where += ` AND t.voucher_type = $${pIdx++}`;
      params.push(voucher_type);
    }
    if (dateFrom && dateTo) {
      where += ` AND t.date BETWEEN $${pIdx} AND $${pIdx + 1}`;
      params.push(dateFrom, dateTo);
      pIdx += 2;
    } else if (dateFrom) {
      where += ` AND t.date >= $${pIdx++}`;
      params.push(dateFrom);
    } else if (dateTo) {
      where += ` AND t.date <= $${pIdx++}`;
      params.push(dateTo);
    }
    if (search && search.trim()) {
      where += ` AND (
        fs.name ILIKE $${pIdx}
        OR COALESCE(t.item_name, '') ILIKE $${pIdx}
        OR COALESCE(t.notes, '') ILIKE $${pIdx}
        OR COALESCE(t.notes_2, '') ILIKE $${pIdx}
        OR COALESCE(t.check_number, '') ILIKE $${pIdx}
        OR COALESCE(t.bank_name, '') ILIKE $${pIdx}
      )`;
      params.push(`%${search.trim()}%`);
      pIdx++;
    }

    const cte = `
      WITH ledger AS (
        SELECT
          t.*,
          fs.name AS supplier_name,
          fs.supplier_code,
          fs.check_beneficiary,
          (fs.opening_balance + SUM(t.total_amount - t.adjustment_amount - t.paid_amount)
            OVER (PARTITION BY t.supplier_id ORDER BY t.date ASC, t.id ASC)) AS running_balance
        FROM factory_supplier_transactions t
        JOIN factory_suppliers fs ON fs.id = t.supplier_id
        WHERE t.branch_id = $1
      )
    `;

    const summaryRes = await pool.query(
      `${cte}
       SELECT
         COUNT(*) AS total_count,
         COALESCE(SUM(t.port_weight), 0) AS total_port_weight,
         COALESCE(SUM(t.car_shortage), 0) AS total_car_shortage,
         COALESCE(SUM(t.actual_weight), 0) AS total_actual_weight,
         COALESCE(SUM(t.return_weight), 0) AS total_return_weight,
         COALESCE(SUM(t.discount_weight), 0) AS total_discount_weight,
         COALESCE(SUM(t.net_weight), 0) AS total_net_weight,
         COALESCE(SUM(t.total_amount), 0) AS total_purchases,
         COALESCE(SUM(t.adjustment_amount), 0) AS total_adjustments,
         COALESCE(SUM(t.paid_amount), 0) AS total_paid
       FROM ledger t
       JOIN factory_suppliers fs ON fs.id = t.supplier_id
       ${where}`,
      params
    );

    const dir = sort === 'asc' ? 'ASC' : 'DESC';
    const dataRes = await pool.query(
      `${cte}
       SELECT t.*
       FROM ledger t
       JOIN factory_suppliers fs ON fs.id = t.supplier_id
       ${where}
       ORDER BY t.date ${dir}, t.id ${dir}
       LIMIT $${pIdx} OFFSET $${pIdx + 1}`,
      [...params, Number(limit), offset]
    );

    let supplierInfo = null;
    if (supplier_id && supplier_id !== 'all') {
      const sInfo = await pool.query(
        `SELECT fs.*,
           (fs.opening_balance + COALESCE((SELECT SUM(total_amount - adjustment_amount - paid_amount) FROM factory_supplier_transactions WHERE supplier_id = fs.id), 0)) AS current_balance
         FROM factory_suppliers fs WHERE fs.id = $1 AND fs.branch_id = $2`,
        [Number(supplier_id), branch_id]
      );
      if (sInfo.rows.length > 0) supplierInfo = sInfo.rows[0];
    }

    const s = summaryRes.rows[0];
    const totalCount = parseInt(s.total_count || 0, 10);

    return sendSuccess(res, {
      transactions: dataRes.rows.map((r) => ({
        ...r,
        port_weight: num(r.port_weight),
        car_shortage: num(r.car_shortage),
        actual_weight: num(r.actual_weight),
        salsabeel_weight: num(r.salsabeel_weight),
        return_weight: num(r.return_weight),
        discount_weight: num(r.discount_weight),
        net_weight: num(r.net_weight),
        unit_price: num(r.unit_price),
        total_amount: num(r.total_amount),
        adjustment_amount: num(r.adjustment_amount),
        paid_amount: num(r.paid_amount),
        running_balance: num(r.running_balance),
      })),
      supplier: supplierInfo,
      summary: {
        total_count: totalCount,
        total_port_weight: num(s.total_port_weight),
        total_car_shortage: num(s.total_car_shortage),
        total_actual_weight: num(s.total_actual_weight),
        total_return_weight: num(s.total_return_weight),
        total_discount_weight: num(s.total_discount_weight),
        total_net_weight: num(s.total_net_weight),
        total_purchases: num(s.total_purchases),
        total_adjustments: num(s.total_adjustments),
        total_paid: num(s.total_paid),
      },
      pagination: {
        total: totalCount,
        page: Number(page),
        limit: Number(limit),
        totalPages: Math.ceil(totalCount / Number(limit)),
      },
    });
  } catch (err) {
    next(err);
  }
};

const createTransaction = async (req, res, next) => {
  const client = await pool.connect();
  try {
    const branch_id = getEffectiveBranchId(req);
    const {
      supplier_id,
      date = new Date().toISOString().slice(0, 10),
      voucher_type = 'purchase',
      item_name = '',
      payment_method = 'cash',
      bank_name = '',
      check_number = '',
      check_due_date = null,
      scale_ticket_number = '',
      notes = '',
      notes_2 = '',
      also_record_scale = false,
      sync_to_expense = false,
      sync_channel = 'cash',
    } = req.body;

    if (!supplier_id) return sendError(res, 'يرجى اختيار المورد');
    const supCheck = await client.query(`SELECT id, name FROM factory_suppliers WHERE id = $1 AND branch_id = $2`, [supplier_id, branch_id]);
    if (supCheck.rows.length === 0) return sendError(res, 'المورد غير موجود', 404);

    const calc = computeSupplierTx(req.body);
    await client.query('BEGIN');

    const result = await client.query(
      `INSERT INTO factory_supplier_transactions (
        branch_id, supplier_id, date, voucher_type, item_name,
        port_weight, car_shortage, actual_weight, salsabeel_weight, return_weight, discount_weight, net_weight, unit_price, total_amount,
        adjustment_amount, paid_amount, payment_method, bank_name, check_number, check_due_date, scale_ticket_number, notes, notes_2, created_by
      ) VALUES (
        $1, $2, $3, $4, $5,
        $6, $7, $8, $9, $10, $11, $12, $13, $14,
        $15, $16, $17, $18, $19, $20, $21, $22, $23, $24
      ) RETURNING *`,
      [
        branch_id, supplier_id, safeDate(date), voucher_type, String(item_name || '').trim(),
        calc.port_weight, calc.car_shortage, calc.actual_weight, calc.salsabeel_weight, calc.return_weight, calc.discount_weight, calc.net_weight, calc.unit_price, calc.total_amount,
        calc.adjustment_amount, calc.paid_amount, payment_method || 'cash', String(bank_name || '').trim(), String(check_number || '').trim(),
        check_due_date ? safeDate(check_due_date) : null, String(scale_ticket_number || '').trim(), String(notes || '').trim(), String(notes_2 || '').trim(),
        req.user?.id || null,
      ]
    );

    if (also_record_scale && (calc.net_weight > 0 || calc.salsabeel_weight > 0)) {
      await client.query(
        `INSERT INTO factory_supplier_scales (
          branch_id, supplier_id, supplier_name, date, entry_type, item_name,
          supplier_net_weight, salsabeel_weight, unit_price, total_amount, paid_amount, notes, notes_2
        ) VALUES ($1, $2, $3, $4, 'scale', $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          branch_id, supplier_id, supCheck.rows[0].name, safeDate(date), String(item_name || '').trim(),
          calc.net_weight, calc.salsabeel_weight || calc.actual_weight, calc.unit_price, calc.total_amount, calc.paid_amount, String(notes || '').trim(), String(notes_2 || '').trim()
        ]
      );
    }

    let txRow = result.rows[0];
    if (sync_to_expense && calc.paid_amount > 0) {
      const exSync = await syncOutflowToExpenses(client, branch_id, {
        date: safeDate(date),
        description: `سداد مورد خامات: ${supCheck.rows[0].name}${item_name ? ` (${item_name})` : ''}`,
        amount: calc.paid_amount,
        channel: sync_channel || payment_method || 'cash',
        recipient_name: supCheck.rows[0].name,
        notes: String(notes || '').trim(),
      });
      if (!exSync.ok) {
        await client.query('ROLLBACK');
        return sendError(res, exSync.message, exSync.status || 400);
      }
      const upd = await client.query(
        `UPDATE factory_supplier_transactions SET synced_to_expense = true, expense_id = $1 WHERE id = $2 RETURNING *`,
        [exSync.id, txRow.id]
      );
      txRow = upd.rows[0];
    }

    await client.query('COMMIT');
    return sendSuccess(res, txRow, 201, 'تم تسجيل حركة المورد بنجاح');
  } catch (err) {
    await client.query('ROLLBACK');
    next(err);
  } finally {
    client.release();
  }
};

const updateTransaction = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    const { txId } = req.params;
    const ex = await pool.query(`SELECT * FROM factory_supplier_transactions WHERE id = $1 AND branch_id = $2`, [txId, branch_id]);
    if (ex.rows.length === 0) return sendError(res, 'الحركة غير موجودة', 404);

    const m = { ...ex.rows[0], ...req.body };
    const calc = computeSupplierTx(m);

    const result = await pool.query(
      `UPDATE factory_supplier_transactions
       SET supplier_id = $1, date = $2, voucher_type = $3, item_name = $4,
           port_weight = $5, car_shortage = $6, actual_weight = $7, salsabeel_weight = $8,
           return_weight = $9, discount_weight = $10, net_weight = $11, unit_price = $12, total_amount = $13,
           adjustment_amount = $14, paid_amount = $15, payment_method = $16, bank_name = $17,
           check_number = $18, check_due_date = $19, scale_ticket_number = $20, notes = $21, notes_2 = $22, updated_at = NOW()
       WHERE id = $23 AND branch_id = $24 RETURNING *`,
      [
        Number(m.supplier_id), safeDate(m.date), m.voucher_type, String(m.item_name || '').trim(),
        calc.port_weight, calc.car_shortage, calc.actual_weight, calc.salsabeel_weight,
        calc.return_weight, calc.discount_weight, calc.net_weight, calc.unit_price, calc.total_amount,
        calc.adjustment_amount, calc.paid_amount, m.payment_method || 'cash', String(m.bank_name || '').trim(),
        String(m.check_number || '').trim(), m.check_due_date ? safeDate(m.check_due_date) : null,
        String(m.scale_ticket_number || '').trim(), String(m.notes || '').trim(), String(m.notes_2 || '').trim(),
        txId, branch_id,
      ]
    );
    return sendSuccess(res, result.rows[0], 200, 'تم تحديث الحركة بنجاح');
  } catch (err) {
    next(err);
  }
};

const deleteTransaction = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    const { txId } = req.params;
    const del = await pool.query(`DELETE FROM factory_supplier_transactions WHERE id = $1 AND branch_id = $2 RETURNING id`, [txId, branch_id]);
    if (del.rows.length === 0) return sendError(res, 'الحركة غير موجودة', 404);
    return sendSuccess(res, null, 200, 'تم حذف الحركة');
  } catch (err) {
    next(err);
  }
};

// ═════════════════════════════════════════════════════════════════════════════
// 2. SUPPLIER SCALES & MOLD SCALES (الموازين)
// ═════════════════════════════════════════════════════════════════════════════

const getScales = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    const { search, entry_type = 'all', dateFrom, dateTo, page = 1, limit = 100 } = req.query;
    const { offset } = paginate(page, limit);

    let where = `WHERE branch_id = $1`;
    const params = [branch_id];
    let pIdx = 2;

    if (entry_type && entry_type !== 'all') {
      where += ` AND entry_type = $${pIdx++}`;
      params.push(entry_type);
    }
    if (dateFrom && dateTo) {
      where += ` AND date BETWEEN $${pIdx} AND $${pIdx + 1}`;
      params.push(dateFrom, dateTo);
      pIdx += 2;
    }
    if (search && search.trim()) {
      where += ` AND (COALESCE(supplier_name, '') ILIKE $${pIdx} OR COALESCE(item_name, '') ILIKE $${pIdx} OR COALESCE(notes, '') ILIKE $${pIdx})`;
      params.push(`%${search.trim()}%`);
      pIdx++;
    }

    const sumRes = await pool.query(
      `SELECT COUNT(*) AS total_count,
              COALESCE(SUM(supplier_net_weight), 0) AS total_supplier_weight,
              COALESCE(SUM(salsabeel_weight), 0) AS total_salsabeel_weight,
              COALESCE(SUM(weight_diff), 0) AS total_weight_diff,
              COALESCE(SUM(total_amount), 0) AS total_amount,
              COALESCE(SUM(paid_amount), 0) AS total_paid
       FROM factory_supplier_scales ${where}`,
      params
    );

    const dataRes = await pool.query(
      `SELECT * FROM factory_supplier_scales ${where} ORDER BY date DESC, id DESC LIMIT $${pIdx} OFFSET $${pIdx + 1}`,
      [...params, Number(limit), offset]
    );

    const s = sumRes.rows[0];
    const totalCount = parseInt(s.total_count || 0, 10);

    return sendSuccess(res, {
      scales: dataRes.rows.map((r) => ({
        ...r,
        supplier_net_weight: num(r.supplier_net_weight),
        salsabeel_weight: num(r.salsabeel_weight),
        weight_diff: num(r.weight_diff),
        unit_price: num(r.unit_price),
        total_amount: num(r.total_amount),
        paid_amount: num(r.paid_amount),
      })),
      summary: {
        total_count: totalCount,
        total_supplier_weight: num(s.total_supplier_weight),
        total_salsabeel_weight: num(s.total_salsabeel_weight),
        total_weight_diff: num(s.total_weight_diff),
        total_amount: num(s.total_amount),
        total_paid: num(s.total_paid),
      },
      pagination: { total: totalCount, page: Number(page), limit: Number(limit), totalPages: Math.ceil(totalCount / Number(limit)) },
    });
  } catch (err) {
    next(err);
  }
};

const createScale = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    const {
      supplier_id = null,
      supplier_name = '',
      date = new Date().toISOString().slice(0, 10),
      entry_type = 'scale',
      item_name = '',
      supplier_net_weight = 0,
      salsabeel_weight = 0,
      unit_price = 0,
      paid_amount = 0,
      notes = '',
      notes_2 = '',
    } = req.body;

    const sw = num(supplier_net_weight);
    const up = num(unit_price);
    const total_amount = sw * up;

    const result = await pool.query(
      `INSERT INTO factory_supplier_scales (
        branch_id, supplier_id, supplier_name, date, entry_type, item_name,
        supplier_net_weight, salsabeel_weight, unit_price, total_amount, paid_amount, notes, notes_2
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING *`,
      [branch_id, supplier_id || null, String(supplier_name || '').trim(), safeDate(date), entry_type, String(item_name || '').trim(), sw, num(salsabeel_weight), up, total_amount, num(paid_amount), String(notes || '').trim(), String(notes_2 || '').trim()]
    );
    return sendSuccess(res, result.rows[0], 201, 'تم تسجيل وزنة الميزان بنجاح');
  } catch (err) {
    next(err);
  }
};

const updateScale = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    const { id } = req.params;
    const existing = await pool.query(`SELECT * FROM factory_supplier_scales WHERE id = $1 AND branch_id = $2`, [id, branch_id]);
    if (existing.rows.length === 0) return sendError(res, 'السجل غير موجود', 404);
    const cur = existing.rows[0];

    const {
      supplier_id,
      supplier_name,
      date,
      entry_type,
      item_name,
      supplier_net_weight,
      salsabeel_weight,
      unit_price,
      paid_amount,
      notes,
      notes_2,
    } = req.body;

    const sw = supplier_net_weight !== undefined ? num(supplier_net_weight) : num(cur.supplier_net_weight);
    const sal = salsabeel_weight !== undefined ? num(salsabeel_weight) : num(cur.salsabeel_weight);
    const up = unit_price !== undefined ? num(unit_price) : num(cur.unit_price);
    const total_amount = +(sw * up).toFixed(2);

    const upd = await pool.query(
      `UPDATE factory_supplier_scales
       SET supplier_id = $1, supplier_name = $2, date = $3, entry_type = $4, item_name = $5,
           supplier_net_weight = $6, salsabeel_weight = $7, unit_price = $8, total_amount = $9,
           paid_amount = $10, notes = $11, notes_2 = $12
       WHERE id = $13 AND branch_id = $14
       RETURNING *`,
      [
        supplier_id !== undefined ? (supplier_id || null) : cur.supplier_id,
        supplier_name !== undefined ? String(supplier_name || '').trim() : cur.supplier_name,
        date ? safeDate(date) : cur.date,
        entry_type !== undefined ? entry_type : cur.entry_type,
        item_name !== undefined ? String(item_name || '').trim() : cur.item_name,
        sw,
        sal,
        up,
        total_amount,
        paid_amount !== undefined ? num(paid_amount) : num(cur.paid_amount),
        notes !== undefined ? String(notes || '').trim() : cur.notes,
        notes_2 !== undefined ? String(notes_2 || '').trim() : cur.notes_2,
        id,
        branch_id,
      ]
    );
    return sendSuccess(res, upd.rows[0], 200, 'تم تعديل وزنة الميزان بنجاح');
  } catch (err) {
    next(err);
  }
};

const deleteScale = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    await pool.query(`DELETE FROM factory_supplier_scales WHERE id = $1 AND branch_id = $2`, [req.params.id, branch_id]);
    return sendSuccess(res, null, 200, 'تم حذف السجل');
  } catch (err) {
    next(err);
  }
};

// Mold Scales (موازين القوالب وجرد القوالب)
const getMoldScales = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    const listRes = await pool.query(`SELECT * FROM factory_mold_scales WHERE branch_id = $1 ORDER BY date DESC, id DESC`, [branch_id]);
    const summaryRes = await pool.query(
      `SELECT
         item_name,
         COALESCE(SUM(opening_weight), 0) AS opening_weight,
         COALESCE(SUM(from_suppliers), 0) AS from_suppliers,
         COALESCE(SUM(from_factory_production), 0) AS from_factory_production,
         COALESCE(SUM(customer_returns), 0) AS customer_returns,
         COALESCE(SUM(issued_to_customers), 0) AS issued_to_customers,
         COALESCE(SUM(issued_to_production), 0) AS issued_to_production,
         COALESCE(SUM(added_to_kristal), 0) AS added_to_kristal,
         COALESCE(SUM(opening_weight + from_suppliers + from_factory_production + customer_returns - issued_to_customers - issued_to_production - added_to_kristal), 0) AS available_weight
       FROM factory_mold_scales
       WHERE branch_id = $1
       GROUP BY item_name
       ORDER BY item_name ASC`,
      [branch_id]
    );

    return sendSuccess(res, {
      records: listRes.rows,
      summary_by_item: summaryRes.rows.map((r) => ({
        item_name: r.item_name,
        opening_weight: num(r.opening_weight),
        from_suppliers: num(r.from_suppliers),
        from_factory_production: num(r.from_factory_production),
        customer_returns: num(r.customer_returns),
        issued_to_customers: num(r.issued_to_customers),
        issued_to_production: num(r.issued_to_production),
        added_to_kristal: num(r.added_to_kristal),
        available_weight: num(r.available_weight),
      })),
    });
  } catch (err) {
    next(err);
  }
};

const createMoldScale = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    const {
      date = new Date().toISOString().slice(0, 10),
      party_name = '',
      item_name = 'قوالب تشغيل',
      opening_weight = 0,
      from_suppliers = 0,
      from_factory_production = 0,
      customer_returns = 0,
      issued_to_customers = 0,
      issued_to_production = 0,
      added_to_kristal = 0,
      notes = '',
    } = req.body;

    const result = await pool.query(
      `INSERT INTO factory_mold_scales (
        branch_id, date, party_name, item_name, opening_weight, from_suppliers,
        from_factory_production, customer_returns, issued_to_customers, issued_to_production, added_to_kristal, notes
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING *`,
      [
        branch_id, safeDate(date), String(party_name || '').trim(), String(item_name || 'قوالب تشغيل').trim(),
        num(opening_weight), num(from_suppliers), num(from_factory_production), num(customer_returns),
        num(issued_to_customers), num(issued_to_production), num(added_to_kristal), String(notes || '').trim(),
      ]
    );
    return sendSuccess(res, result.rows[0], 201, 'تم تسجيل حركة ميزان القوالب بنجاح');
  } catch (err) {
    next(err);
  }
};

const deleteMoldScale = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    await pool.query(`DELETE FROM factory_mold_scales WHERE id = $1 AND branch_id = $2`, [req.params.id, branch_id]);
    return sendSuccess(res, null, 200, 'تم الحذف');
  } catch (err) {
    next(err);
  }
};

// ═════════════════════════════════════════════════════════════════════════════
// 3. PENDING SORTING & CAR FREIGHT
// ═════════════════════════════════════════════════════════════════════════════

const getPendingSorting = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    const { status = 'all' } = req.query;
    let where = `WHERE branch_id = $1`;
    const params = [branch_id];
    if (status !== 'all') {
      where += ` AND status = $2`;
      params.push(status);
    }
    const result = await pool.query(`SELECT * FROM factory_pending_sorting ${where} ORDER BY date DESC, id DESC`, params);
    return sendSuccess(res, { records: result.rows });
  } catch (err) {
    next(err);
  }
};

const createPendingSorting = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    const { supplier_id = null, supplier_name = '', date, scale_ticket_number = '', item_name = '', total_weight = 0, return_weight = 0, status = 'pending_sorting', sorting_notes = '', notes = '' } = req.body;
    if (!supplier_name.trim() || !item_name.trim()) return sendError(res, 'اسم المورد والصنف مطلوبان');
    const result = await pool.query(
      `INSERT INTO factory_pending_sorting (branch_id, supplier_id, supplier_name, date, scale_ticket_number, item_name, total_weight, return_weight, status, sorting_notes, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *`,
      [branch_id, supplier_id || null, supplier_name.trim(), safeDate(date), String(scale_ticket_number).trim(), item_name.trim(), num(total_weight), num(return_weight), status, String(sorting_notes).trim(), String(notes).trim()]
    );
    return sendSuccess(res, result.rows[0], 201, 'تم تسجيل شحنة الفرز');
  } catch (err) {
    next(err);
  }
};

const updatePendingSorting = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    const { id } = req.params;
    const { status, return_weight, sorting_notes, notes } = req.body;
    const ex = await pool.query(`SELECT * FROM factory_pending_sorting WHERE id = $1 AND branch_id = $2`, [id, branch_id]);
    if (!ex.rows.length) return sendError(res, 'السجل غير موجود', 404);
    const cur = ex.rows[0];
    const result = await pool.query(
      `UPDATE factory_pending_sorting SET status = $1, return_weight = $2, sorting_notes = $3, notes = $4, updated_at = NOW() WHERE id = $5 AND branch_id = $6 RETURNING *`,
      [status || cur.status, return_weight !== undefined ? num(return_weight) : cur.return_weight, sorting_notes !== undefined ? sorting_notes : cur.sorting_notes, notes !== undefined ? notes : cur.notes, id, branch_id]
    );
    return sendSuccess(res, result.rows[0], 200, 'تم تحديث حالة الفرز');
  } catch (err) {
    next(err);
  }
};

const deletePendingSorting = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    await pool.query(`DELETE FROM factory_pending_sorting WHERE id = $1 AND branch_id = $2`, [req.params.id, branch_id]);
    return sendSuccess(res, null, 200, 'تم الحذف');
  } catch (err) {
    next(err);
  }
};

const getFreights = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    const result = await pool.query(`SELECT * FROM factory_car_freights WHERE branch_id = $1 ORDER BY date DESC, id DESC`, [branch_id]);
    const rows = result.rows.map((r) => ({
      ...r,
      weight_qty: num(r.weight_qty),
      cars_count: parseInt(r.cars_count || 1, 10),
      freight_per_car: num(r.freight_per_car),
      total_freight: num(r.total_freight),
      deposit_amount: num(r.deposit_amount),
      remaining_amount: num(r.remaining_amount),
      paid_amount: num(r.paid_amount),
    }));
    const summary = rows.reduce((acc, r) => {
      acc.total_cars += r.cars_count;
      acc.total_weight += r.weight_qty;
      acc.total_freight += r.total_freight;
      acc.total_deposit += r.deposit_amount;
      acc.total_remaining += r.remaining_amount;
      acc.total_paid += r.paid_amount;
      return acc;
    }, { total_cars: 0, total_weight: 0, total_freight: 0, total_deposit: 0, total_remaining: 0, total_paid: 0 });
    return sendSuccess(res, { freights: rows, summary });
  } catch (err) {
    next(err);
  }
};

const createFreight = async (req, res, next) => {
  const client = await pool.connect();
  try {
    const branch_id = getEffectiveBranchId(req);
    const {
      date, supplier_name = '', material_source = '', weight_qty = 0, cars_count = 1,
      freight_per_car = 0, deposit_amount = 0, paid_amount = 0, payment_source = '', notes = '',
      sync_to_expense = false, sync_channel = 'cash',
    } = req.body;
    if (!supplier_name.trim()) return sendError(res, 'اسم المورد / السائق مطلوب');

    await client.query('BEGIN');
    const result = await client.query(
      `INSERT INTO factory_car_freights (branch_id, date, supplier_name, material_source, weight_qty, cars_count, freight_per_car, deposit_amount, paid_amount, payment_source, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *`,
      [branch_id, safeDate(date), supplier_name.trim(), String(material_source).trim(), num(weight_qty), parseInt(cars_count || 1, 10), num(freight_per_car), num(deposit_amount), num(paid_amount), String(payment_source).trim(), String(notes).trim()]
    );
    let row = result.rows[0];
    const payout = num(paid_amount) > 0 ? num(paid_amount) : num(deposit_amount) > 0 ? num(deposit_amount) : (parseInt(cars_count || 1, 10) * num(freight_per_car));
    if (sync_to_expense && payout > 0) {
      const exSync = await syncOutflowToExpenses(client, branch_id, {
        date: safeDate(date),
        description: `نولون سيارة: ${supplier_name.trim()}${material_source ? ` - ${material_source}` : ''}`,
        amount: payout,
        channel: sync_channel || payment_source || 'cash',
        recipient_name: supplier_name.trim(),
        notes: String(notes || '').trim(),
      });
      if (!exSync.ok) {
        await client.query('ROLLBACK');
        return sendError(res, exSync.message, exSync.status || 400);
      }
      const upd = await client.query(`UPDATE factory_car_freights SET synced_to_expense = true, expense_id = $1 WHERE id = $2 RETURNING *`, [exSync.id, row.id]);
      row = upd.rows[0];
    }
    await client.query('COMMIT');
    return sendSuccess(res, row, 201, 'تم تسجيل نولون السيارة بنجاح');
  } catch (err) {
    await client.query('ROLLBACK');
    next(err);
  } finally {
    client.release();
  }
};

const updateFreight = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    const { id } = req.params;
    const existing = await pool.query(`SELECT * FROM factory_car_freights WHERE id = $1 AND branch_id = $2`, [id, branch_id]);
    if (existing.rows.length === 0) return sendError(res, 'سجل النولون غير موجود', 404);
    const cur = existing.rows[0];

    const {
      date, supplier_name, material_source, weight_qty, cars_count,
      freight_per_car, deposit_amount, paid_amount, payment_source, notes,
    } = req.body;

    const nextSupplierName = supplier_name !== undefined ? String(supplier_name || '').trim() : cur.supplier_name;
    if (!nextSupplierName) return sendError(res, 'اسم المورد / السائق مطلوب', 400);

    const upd = await pool.query(
      `UPDATE factory_car_freights
       SET date = $1, supplier_name = $2, material_source = $3, weight_qty = $4, cars_count = $5,
           freight_per_car = $6, deposit_amount = $7, paid_amount = $8, payment_source = $9,
           notes = $10, updated_at = NOW()
       WHERE id = $11 AND branch_id = $12
       RETURNING *`,
      [
        date ? safeDate(date) : cur.date,
        nextSupplierName,
        material_source !== undefined ? String(material_source || '').trim() : cur.material_source,
        weight_qty !== undefined ? num(weight_qty) : num(cur.weight_qty),
        cars_count !== undefined ? parseInt(cars_count || 1, 10) : parseInt(cur.cars_count || 1, 10),
        freight_per_car !== undefined ? num(freight_per_car) : num(cur.freight_per_car),
        deposit_amount !== undefined ? num(deposit_amount) : num(cur.deposit_amount),
        paid_amount !== undefined ? num(paid_amount) : num(cur.paid_amount),
        payment_source !== undefined ? String(payment_source || '').trim() : cur.payment_source,
        notes !== undefined ? String(notes || '').trim() : cur.notes,
        id,
        branch_id,
      ]
    );
    return sendSuccess(res, upd.rows[0], 200, 'تم تعديل نولون السيارة بنجاح');
  } catch (err) {
    next(err);
  }
};

const deleteFreight = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    await pool.query(`DELETE FROM factory_car_freights WHERE id = $1 AND branch_id = $2`, [req.params.id, branch_id]);
    return sendSuccess(res, null, 200, 'تم الحذف');
  } catch (err) {
    next(err);
  }
};

// ═════════════════════════════════════════════════════════════════════════════
// 4. EXTRUSION SUPPLIERS (موردين تشغيل القطاعات)
// ═════════════════════════════════════════════════════════════════════════════

const getExtrusionSuppliers = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    const result = await pool.query(
      `WITH agg AS (
        SELECT
          es.*,
          COALESCE(SUM(t.raw_sent_weight), 0) AS total_raw_sent,
          COALESCE(SUM(t.profiles_received_weight), 0) AS total_profiles_received,
          COALESCE(SUM(t.operation_total), 0) AS total_operation_cost,
          COALESCE(SUM(t.sale_total), 0) AS total_sales,
          COALESCE(SUM(t.paid_amount), 0) AS total_paid,
          COUNT(t.id) AS transactions_count
        FROM factory_extrusion_suppliers es
        LEFT JOIN factory_extrusion_transactions t ON t.supplier_id = es.id
        WHERE es.branch_id = $1 AND es.is_active = true
        GROUP BY es.id
      ),
      comp AS (
        SELECT *,
          (opening_weight_balance + total_raw_sent - total_profiles_received) AS remaining_weight,
          (opening_money_balance + total_operation_cost - total_sales - total_paid) AS net_money_balance
        FROM agg
      )
      SELECT *,
        GREATEST(0, net_money_balance) AS payable_amount,
        GREATEST(0, -net_money_balance) AS receivable_amount
      FROM comp
      ORDER BY COALESCE(NULLIF(supplier_code, ''), '999999') ASC, id ASC`,
      [branch_id]
    );

    const rows = result.rows.map((r) => ({
      ...r,
      opening_weight_balance: num(r.opening_weight_balance),
      opening_money_balance: num(r.opening_money_balance),
      total_raw_sent: num(r.total_raw_sent),
      total_profiles_received: num(r.total_profiles_received),
      remaining_weight: num(r.remaining_weight),
      total_operation_cost: num(r.total_operation_cost),
      total_sales: num(r.total_sales),
      total_paid: num(r.total_paid),
      net_money_balance: num(r.net_money_balance),
      payable_amount: num(r.payable_amount),
      receivable_amount: num(r.receivable_amount),
      transactions_count: parseInt(r.transactions_count || 0, 10),
    }));

    const summary = rows.reduce((acc, r) => {
      acc.suppliers_count += 1;
      acc.total_raw_sent += r.total_raw_sent;
      acc.total_profiles_received += r.total_profiles_received;
      acc.total_remaining_weight += r.remaining_weight;
      acc.total_operation_cost += r.total_operation_cost;
      acc.total_sales += r.total_sales;
      acc.total_paid += r.total_paid;
      acc.total_payable += r.payable_amount;
      acc.total_receivable += r.receivable_amount;
      return acc;
    }, {
      suppliers_count: 0, total_raw_sent: 0, total_profiles_received: 0, total_remaining_weight: 0,
      total_operation_cost: 0, total_sales: 0, total_paid: 0, total_payable: 0, total_receivable: 0,
    });

    return sendSuccess(res, { suppliers: rows, summary });
  } catch (err) {
    next(err);
  }
};

const createExtrusionSupplier = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    const { supplier_code = '', name, phone = '', address = '', opening_weight_balance = 0, opening_money_balance = 0, has_sales_mode = false, notes = '' } = req.body;
    if (!name || !name.trim()) return sendError(res, 'اسم مصنع التشغيل مطلوب');

    const result = await pool.query(
      `INSERT INTO factory_extrusion_suppliers (branch_id, supplier_code, name, phone, address, opening_weight_balance, opening_money_balance, has_sales_mode, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
      [branch_id, String(supplier_code).trim(), name.trim(), String(phone).trim(), String(address).trim(), num(opening_weight_balance), num(opening_money_balance), !!has_sales_mode, String(notes).trim()]
    );
    return sendSuccess(res, result.rows[0], 201, 'تم إضافة مصنع التشغيل بنجاح');
  } catch (err) {
    next(err);
  }
};

const deleteExtrusionSupplier = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    const { id } = req.params;
    const cnt = await pool.query(`SELECT COUNT(*) FROM factory_extrusion_transactions WHERE supplier_id = $1 AND branch_id = $2`, [id, branch_id]);
    if (parseInt(cnt.rows[0].count, 10) > 0) return sendError(res, 'لا يمكن حذف مصنع تشغيل له حركات مسجلة', 400);
    await pool.query(`DELETE FROM factory_extrusion_suppliers WHERE id = $1 AND branch_id = $2`, [id, branch_id]);
    return sendSuccess(res, null, 200, 'تم حذف مصنع التشغيل');
  } catch (err) {
    next(err);
  }
};

const getExtrusionTransactions = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    const { supplier_id = 'all', movement_type = 'all', dateFrom, dateTo, search, sort = 'desc', page = 1, limit = 150 } = req.query;
    const { offset } = paginate(page, limit);

    let where = `WHERE t.branch_id = $1`;
    const params = [branch_id];
    let pIdx = 2;

    if (supplier_id && supplier_id !== 'all') {
      where += ` AND t.supplier_id = $${pIdx++}`;
      params.push(Number(supplier_id));
    }
    if (movement_type && movement_type !== 'all') {
      where += ` AND t.movement_type = $${pIdx++}`;
      params.push(movement_type);
    }
    if (dateFrom && dateTo) {
      where += ` AND t.date BETWEEN $${pIdx} AND $${pIdx + 1}`;
      params.push(dateFrom, dateTo);
      pIdx += 2;
    }
    if (search && search.trim()) {
      where += ` AND (es.name ILIKE $${pIdx} OR COALESCE(t.item_name, '') ILIKE $${pIdx} OR COALESCE(t.directed_to, '') ILIKE $${pIdx} OR COALESCE(t.notes, '') ILIKE $${pIdx})`;
      params.push(`%${search.trim()}%`);
      pIdx++;
    }

    const cte = `
      WITH ledger AS (
        SELECT
          t.*,
          es.name AS supplier_name,
          es.supplier_code,
          (es.opening_weight_balance + SUM(t.raw_sent_weight - t.profiles_received_weight)
            OVER (PARTITION BY t.supplier_id ORDER BY t.date ASC, t.id ASC)) AS running_weight_balance,
          (es.opening_money_balance + SUM(t.operation_total - t.sale_total - t.paid_amount)
            OVER (PARTITION BY t.supplier_id ORDER BY t.date ASC, t.id ASC)) AS running_money_balance
        FROM factory_extrusion_transactions t
        JOIN factory_extrusion_suppliers es ON es.id = t.supplier_id
        WHERE t.branch_id = $1
      )
    `;

    const sumRes = await pool.query(
      `${cte}
       SELECT
         COUNT(*) AS total_count,
         COALESCE(SUM(t.raw_sent_weight), 0) AS total_raw_sent,
         COALESCE(SUM(t.profiles_received_weight), 0) AS total_profiles_received,
         COALESCE(SUM(t.operation_total), 0) AS total_operation_cost,
         COALESCE(SUM(t.sale_total), 0) AS total_sales,
         COALESCE(SUM(t.paid_amount), 0) AS total_paid
       FROM ledger t
       JOIN factory_extrusion_suppliers es ON es.id = t.supplier_id
       ${where}`,
      params
    );

    const dir = sort === 'asc' ? 'ASC' : 'DESC';
    const dataRes = await pool.query(
      `${cte}
       SELECT t.*
       FROM ledger t
       JOIN factory_extrusion_suppliers es ON es.id = t.supplier_id
       ${where}
       ORDER BY t.date ${dir}, t.id ${dir}
       LIMIT $${pIdx} OFFSET $${pIdx + 1}`,
      [...params, Number(limit), offset]
    );

    const s = sumRes.rows[0];
    const totalCount = parseInt(s.total_count || 0, 10);

    return sendSuccess(res, {
      transactions: dataRes.rows.map((r) => ({
        ...r,
        raw_sent_weight: num(r.raw_sent_weight),
        salsabeel_weight: num(r.salsabeel_weight),
        profiles_received_weight: num(r.profiles_received_weight),
        operation_price: num(r.operation_price),
        operation_total: num(r.operation_total),
        sale_weight: num(r.sale_weight),
        sale_price: num(r.sale_price),
        sale_total: num(r.sale_total),
        paid_amount: num(r.paid_amount),
        running_weight_balance: num(r.running_weight_balance),
        running_money_balance: num(r.running_money_balance),
      })),
      summary: {
        total_count: totalCount,
        total_raw_sent: num(s.total_raw_sent),
        total_profiles_received: num(s.total_profiles_received),
        net_weight_diff: num(s.total_raw_sent) - num(s.total_profiles_received),
        total_operation_cost: num(s.total_operation_cost),
        total_sales: num(s.total_sales),
        total_paid: num(s.total_paid),
      },
      pagination: { total: totalCount, page: Number(page), limit: Number(limit), totalPages: Math.ceil(totalCount / Number(limit)) },
    });
  } catch (err) {
    next(err);
  }
};

const createExtrusionTransaction = async (req, res, next) => {
  const client = await pool.connect();
  try {
    const branch_id = getEffectiveBranchId(req);
    const {
      supplier_id,
      date,
      movement_type = 'raw_sent',
      item_name = '',
      raw_sent_weight = 0,
      salsabeel_weight = 0,
      profiles_received_weight = 0,
      operation_price = 0,
      sale_weight = 0,
      sale_price = 0,
      paid_amount = 0,
      payment_channel = 'cash',
      reference_number = '',
      directed_to = '',
      notes = '',
      sync_to_expense = false,
      sync_channel,
    } = req.body;

    if (!supplier_id) return sendError(res, 'يرجى اختيار مصنع التشغيل');

    const supQ = await client.query(`SELECT name FROM factory_extrusion_suppliers WHERE id = $1 AND branch_id = $2`, [supplier_id, branch_id]);
    if (supQ.rows.length === 0) return sendError(res, 'مصنع التشغيل غير موجود', 404);

    const rawW = num(raw_sent_weight);
    const profW = num(profiles_received_weight);
    const opPrice = num(operation_price);
    const baseOpWeight = req.body.operation_weight_basis === 'profiles' || (rawW === 0 && profW > 0) ? profW : rawW;
    const opTotal = req.body.operation_total !== undefined && req.body.operation_total !== '' ? num(req.body.operation_total) : baseOpWeight * opPrice;

    const sw = num(sale_weight);
    const sp = num(sale_price);
    const saleTotal = req.body.sale_total !== undefined && req.body.sale_total !== '' ? num(req.body.sale_total) : sw * sp;
    const paidAmt = num(paid_amount);

    await client.query('BEGIN');
    const result = await client.query(
      `INSERT INTO factory_extrusion_transactions (
        branch_id, supplier_id, date, movement_type, item_name,
        raw_sent_weight, salsabeel_weight, profiles_received_weight, operation_price, operation_total,
        sale_weight, sale_price, sale_total, paid_amount, payment_channel, reference_number, directed_to, notes, created_by
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) RETURNING *`,
      [
        branch_id, supplier_id, safeDate(date), movement_type, String(item_name || '').trim(),
        rawW, num(salsabeel_weight), profW, opPrice, opTotal,
        sw, sp, saleTotal, paidAmt, payment_channel || 'cash', String(reference_number).trim(),
        String(directed_to).trim(), String(notes).trim(), req.user?.id || null,
      ]
    );
    let row = result.rows[0];
    if (sync_to_expense && paidAmt > 0) {
      const exSync = await syncOutflowToExpenses(client, branch_id, {
        date: safeDate(date),
        description: `دفعة مصنع تشغيل قطاعات: ${supQ.rows[0].name}`,
        amount: paidAmt,
        channel: sync_channel || payment_channel || 'cash',
        recipient_name: supQ.rows[0].name,
        notes: String(notes || '').trim(),
      });
      if (!exSync.ok) {
        await client.query('ROLLBACK');
        return sendError(res, exSync.message, exSync.status || 400);
      }
      const upd = await client.query(`UPDATE factory_extrusion_transactions SET synced_to_expense = true, expense_id = $1 WHERE id = $2 RETURNING *`, [exSync.id, row.id]);
      row = upd.rows[0];
    }

    await client.query('COMMIT');
    return sendSuccess(res, row, 201, 'تم تسجيل حركة التشغيل بنجاح');
  } catch (err) {
    await client.query('ROLLBACK');
    next(err);
  } finally {
    client.release();
  }
};

const deleteExtrusionTransaction = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    await pool.query(`DELETE FROM factory_extrusion_transactions WHERE id = $1 AND branch_id = $2`, [req.params.txId, branch_id]);
    return sendSuccess(res, null, 200, 'تم حذف الحركة');
  } catch (err) {
    next(err);
  }
};

// ═════════════════════════════════════════════════════════════════════════════
// 5. EXCEL IMPORT (استيراد شيتات المرحلة الثانية)
// ═════════════════════════════════════════════════════════════════════════════

const importFromExcel = async (req, res, next) => {
  const client = await pool.connect();
  try {
    const branch_id = getEffectiveBranchId(req);
    const {
      import_type = 'suppliers_ledger', // 'suppliers_ledger' | 'scales' | 'extrusion'
      replace_existing = false,
      suppliers = [],
      transactions = [],
      pending_sorting = [],
      freights = [],
      scales = [],
      mold_scales = [],
      extrusion_suppliers = [],
      extrusion_transactions = [],
    } = req.body;

    await client.query('BEGIN');

    let counts = { suppliers: 0, transactions: 0, pending_sorting: 0, freights: 0, scales: 0, mold_scales: 0, extrusion_suppliers: 0, extrusion_transactions: 0 };

    if (import_type === 'suppliers_ledger') {
      if (replace_existing) {
        await client.query(`DELETE FROM factory_supplier_transactions WHERE branch_id = $1`, [branch_id]);
        await client.query(`DELETE FROM factory_pending_sorting WHERE branch_id = $1`, [branch_id]);
        await client.query(`DELETE FROM factory_car_freights WHERE branch_id = $1`, [branch_id]);
      }

      const existing = await client.query(`SELECT id, name FROM factory_suppliers WHERE branch_id = $1 AND is_active = true`, [branch_id]);
      const supMap = new Map(existing.rows.map((r) => [normalizeArabicName(r.name), r.id]));

      const ensureSupplier = async (name, extra = {}) => {
        const clean = cleanDisplayName(name);
        const k = normalizeArabicName(clean);
        if (!clean || !k || clean === '0') return null;
        if (supMap.has(k)) {
          if (extra.supplier_code || extra.check_beneficiary || extra.opening_balance) {
            await client.query(
              `UPDATE factory_suppliers
               SET supplier_code = COALESCE(NULLIF($1, ''), supplier_code),
                   check_beneficiary = COALESCE(NULLIF($2, ''), check_beneficiary),
                   opening_balance = CASE WHEN $3::numeric != 0 THEN $3::numeric ELSE opening_balance END,
                   updated_at = NOW()
               WHERE id = $4`,
              [String(extra.supplier_code || '').trim(), String(extra.check_beneficiary || '').trim(), num(extra.opening_balance), supMap.get(k)]
            );
          }
          return supMap.get(k);
        }
        const ins = await client.query(
          `INSERT INTO factory_suppliers (branch_id, supplier_code, name, check_beneficiary, opening_balance)
           VALUES ($1, $2, $3, $4, $5) RETURNING id`,
          [branch_id, String(extra.supplier_code || '').trim(), clean, String(extra.check_beneficiary || '').trim(), num(extra.opening_balance)]
        );
        supMap.set(k, ins.rows[0].id);
        counts.suppliers++;
        return ins.rows[0].id;
      };

      for (const s of suppliers) await ensureSupplier(s.name, s);

      for (const t of transactions) {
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
            adjustment_amount, paid_amount, payment_method, notes, notes_2, created_by
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)`,
          [
            branch_id, supId, safeDate(t.date), vType, String(t.item_name || '').trim(),
            calc.port_weight, calc.car_shortage, calc.actual_weight, calc.salsabeel_weight, calc.return_weight, calc.discount_weight, calc.net_weight, calc.unit_price, calc.total_amount,
            calc.adjustment_amount, calc.paid_amount, t.payment_method || 'cash', String(t.notes || '').trim(), String(t.notes_2 || '').trim(), req.user?.id || null,
          ]
        );
        counts.transactions++;
      }

      for (const p of pending_sorting) {
        const supId = await ensureSupplier(p.supplier_name);
        await client.query(
          `INSERT INTO factory_pending_sorting (branch_id, supplier_id, supplier_name, date, scale_ticket_number, item_name, total_weight, return_weight, status, sorting_notes, notes)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
          [branch_id, supId, String(p.supplier_name || '').trim(), safeDate(p.date), String(p.scale_ticket_number || '').trim(), String(p.item_name || '').trim(), num(p.total_weight), num(p.return_weight), p.status || 'pending_sorting', String(p.sorting_notes || '').trim(), String(p.notes || '').trim()]
        );
        counts.pending_sorting++;
      }

      for (const f of freights) {
        const supId = await ensureSupplier(f.supplier_name);
        await client.query(
          `INSERT INTO factory_car_freights (branch_id, date, supplier_id, supplier_name, material_source, weight_qty, cars_count, freight_per_car, deposit_amount, paid_amount, payment_source, notes)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
          [branch_id, safeDate(f.date), supId, String(f.supplier_name || '').trim(), String(f.material_source || '').trim(), num(f.weight_qty), parseInt(f.cars_count || 1, 10), num(f.freight_per_car), num(f.deposit_amount), num(f.paid_amount), String(f.payment_source || '').trim(), String(f.notes || '').trim()]
        );
        counts.freights++;
      }
    } else if (import_type === 'scales') {
      if (replace_existing) {
        await client.query(`DELETE FROM factory_supplier_scales WHERE branch_id = $1`, [branch_id]);
        await client.query(`DELETE FROM factory_mold_scales WHERE branch_id = $1`, [branch_id]);
      }

      const existing = await client.query(`SELECT id, name FROM factory_suppliers WHERE branch_id = $1`, [branch_id]);
      const supMap = new Map(existing.rows.map((r) => [String(r.name).trim().toLowerCase(), r.id]));

      for (const sc of scales) {
        const sName = String(sc.supplier_name || '').trim();
        const supId = sName ? (supMap.get(sName.toLowerCase()) || null) : null;
        await client.query(
          `INSERT INTO factory_supplier_scales (
            branch_id, supplier_id, supplier_name, date, entry_type, item_name,
            supplier_net_weight, salsabeel_weight, unit_price, total_amount, paid_amount, notes, notes_2
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
          [
            branch_id, supId, sName, safeDate(sc.date), sc.entry_type || 'scale', String(sc.item_name || '').trim(),
            num(sc.supplier_net_weight), num(sc.salsabeel_weight), num(sc.unit_price), num(sc.total_amount), num(sc.paid_amount),
            String(sc.notes || '').trim(), String(sc.notes_2 || '').trim(),
          ]
        );
        counts.scales++;
      }

      for (const ms of mold_scales) {
        await client.query(
          `INSERT INTO factory_mold_scales (
            branch_id, date, party_name, item_name, opening_weight, from_suppliers,
            from_factory_production, customer_returns, issued_to_customers, issued_to_production, added_to_kristal, notes
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
          [
            branch_id, safeDate(ms.date), String(ms.party_name || '').trim(), String(ms.item_name || 'قوالب تشغيل').trim(),
            num(ms.opening_weight), num(ms.from_suppliers), num(ms.from_factory_production), num(ms.customer_returns),
            num(ms.issued_to_customers), num(ms.issued_to_production), num(ms.added_to_kristal), String(ms.notes || '').trim(),
          ]
        );
        counts.mold_scales++;
      }
    } else if (import_type === 'extrusion') {
      if (replace_existing) {
        await client.query(`DELETE FROM factory_extrusion_transactions WHERE branch_id = $1`, [branch_id]);
      }

      const existing = await client.query(`SELECT id, name FROM factory_extrusion_suppliers WHERE branch_id = $1 AND is_active = true`, [branch_id]);
      const esMap = new Map(existing.rows.map((r) => [normalizeArabicName(r.name), r.id]));

      const ensureExtSupplier = async (name, extra = {}) => {
        const clean = cleanDisplayName(name);
        const k = normalizeArabicName(clean);
        if (!clean || !k || clean === '0') return null;
        if (esMap.has(k)) {
          if (extra.supplier_code || extra.has_sales_mode) {
            await client.query(
              `UPDATE factory_extrusion_suppliers
               SET supplier_code = COALESCE(NULLIF($1, ''), supplier_code),
                   has_sales_mode = has_sales_mode OR $2,
                   updated_at = NOW()
               WHERE id = $3`,
              [String(extra.supplier_code || '').trim(), !!extra.has_sales_mode, esMap.get(k)]
            );
          }
          return esMap.get(k);
        }
        const ins = await client.query(
          `INSERT INTO factory_extrusion_suppliers (branch_id, supplier_code, name, has_sales_mode)
           VALUES ($1, $2, $3, $4) RETURNING id`,
          [branch_id, String(extra.supplier_code || '').trim(), clean, !!extra.has_sales_mode]
        );
        esMap.set(k, ins.rows[0].id);
        counts.extrusion_suppliers++;
        return ins.rows[0].id;
      };

      for (const s of extrusion_suppliers) await ensureExtSupplier(s.name, s);

      for (const t of extrusion_transactions) {
        const supId = await ensureExtSupplier(t.supplier_name, { has_sales_mode: num(t.sale_total) !== 0 });
        if (!supId) continue;

        await client.query(
          `INSERT INTO factory_extrusion_transactions (
            branch_id, supplier_id, date, movement_type, item_name,
            raw_sent_weight, salsabeel_weight, profiles_received_weight, operation_price, operation_total,
            sale_weight, sale_price, sale_total, paid_amount, payment_channel, reference_number, directed_to, notes, created_by
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`,
          [
            branch_id, supId, safeDate(t.date), t.movement_type || 'raw_sent', String(t.item_name || '').trim(),
            num(t.raw_sent_weight), num(t.salsabeel_weight), num(t.profiles_received_weight), num(t.operation_price), num(t.operation_total),
            num(t.sale_weight), num(t.sale_price), num(t.sale_total), num(t.paid_amount), t.payment_channel || 'cash',
            String(t.reference_number || '').trim(), String(t.directed_to || '').trim(), String(t.notes || '').trim(), req.user?.id || null,
          ]
        );
        counts.extrusion_transactions++;
      }
    }

    await syncBranchMasterParties(client, branch_id);
    await client.query('COMMIT');
    return sendSuccess(res, counts, 200, 'تم استيراد بيانات المرحلة الثانية بنجاح');
  } catch (err) {
    await client.query('ROLLBACK');
    next(err);
  } finally {
    client.release();
  }
};

const syncTransactionToExpense = async (req, res, next) => {
  const client = await pool.connect();
  try {
    const branch_id = getEffectiveBranchId(req);
    await client.query('BEGIN');
    const q = await client.query(
      `SELECT t.*, s.name AS supplier_name FROM factory_supplier_transactions t JOIN factory_suppliers s ON s.id = t.supplier_id WHERE t.id = $1 AND t.branch_id = $2 FOR UPDATE`,
      [req.params.txId, branch_id]
    );
    if (q.rows.length === 0) { await client.query('ROLLBACK'); return sendError(res, 'الحركة غير موجودة', 404); }
    const tx = q.rows[0];
    if (tx.synced_to_expense) { await client.query('ROLLBACK'); return sendError(res, 'تم ترحيل هذه الدفعة للمصروفات بالفعل', 400); }
    const amt = Number(tx.paid_amount || 0);
    if (amt <= 0) { await client.query('ROLLBACK'); return sendError(res, 'لا يوجد مبلغ مدفوع موجب للترحيل', 400); }

    const exSync = await syncOutflowToExpenses(client, branch_id, {
      date: tx.date,
      description: `سداد مورد خامات: ${tx.supplier_name}${tx.item_name ? ` (${tx.item_name})` : ''}`,
      amount: amt,
      channel: req.body?.channel || tx.payment_method || 'cash',
      recipient_name: tx.supplier_name,
      notes: tx.notes || '',
    });
    if (!exSync.ok) { await client.query('ROLLBACK'); return sendError(res, exSync.message, exSync.status || 400); }
    const upd = await client.query(`UPDATE factory_supplier_transactions SET synced_to_expense = true, expense_id = $1 WHERE id = $2 RETURNING *`, [exSync.id, tx.id]);
    await client.query('COMMIT');
    return sendSuccess(res, upd.rows[0], 200, 'تم ترحيل الدفعة إلى المصروفات والخزينة بنجاح');
  } catch (err) { await client.query('ROLLBACK'); next(err); } finally { client.release(); }
};

const syncFreightToExpense = async (req, res, next) => {
  const client = await pool.connect();
  try {
    const branch_id = getEffectiveBranchId(req);
    await client.query('BEGIN');
    const q = await client.query(`SELECT * FROM factory_car_freights WHERE id = $1 AND branch_id = $2 FOR UPDATE`, [req.params.id, branch_id]);
    if (q.rows.length === 0) { await client.query('ROLLBACK'); return sendError(res, 'السجل غير موجود', 404); }
    const row = q.rows[0];
    if (row.synced_to_expense) { await client.query('ROLLBACK'); return sendError(res, 'تم ترحيل النولون للمصروفات بالفعل', 400); }
    const amt = Number(row.paid_amount || 0) > 0 ? Number(row.paid_amount) : Number(row.deposit_amount || 0) > 0 ? Number(row.deposit_amount) : Number(row.cars_count || 1) * Number(row.freight_per_car || 0);
    if (amt <= 0) { await client.query('ROLLBACK'); return sendError(res, 'لا يوجد مبلغ نولون للترحيل', 400); }

    const exSync = await syncOutflowToExpenses(client, branch_id, {
      date: row.date,
      description: `نولون سيارة: ${row.supplier_name}${row.material_source ? ` - ${row.material_source}` : ''}`,
      amount: amt,
      channel: req.body?.channel || row.payment_source || 'cash',
      recipient_name: row.supplier_name,
      notes: row.notes || '',
    });
    if (!exSync.ok) { await client.query('ROLLBACK'); return sendError(res, exSync.message, exSync.status || 400); }
    const upd = await client.query(`UPDATE factory_car_freights SET synced_to_expense = true, expense_id = $1 WHERE id = $2 RETURNING *`, [exSync.id, row.id]);
    await client.query('COMMIT');
    return sendSuccess(res, upd.rows[0], 200, 'تم ترحيل النولون إلى المصروفات والخزينة بنجاح');
  } catch (err) { await client.query('ROLLBACK'); next(err); } finally { client.release(); }
};

const syncExtrusionTransactionToExpense = async (req, res, next) => {
  const client = await pool.connect();
  try {
    const branch_id = getEffectiveBranchId(req);
    await client.query('BEGIN');
    const q = await client.query(
      `SELECT t.*, s.name AS supplier_name FROM factory_extrusion_transactions t JOIN factory_extrusion_suppliers s ON s.id = t.supplier_id WHERE t.id = $1 AND t.branch_id = $2 FOR UPDATE`,
      [req.params.txId, branch_id]
    );
    if (q.rows.length === 0) { await client.query('ROLLBACK'); return sendError(res, 'الحركة غير موجودة', 404); }
    const tx = q.rows[0];
    if (tx.synced_to_expense) { await client.query('ROLLBACK'); return sendError(res, 'تم ترحيل هذه الدفعة للمصروفات بالفعل', 400); }
    const amt = Number(tx.paid_amount || 0);
    if (amt <= 0) { await client.query('ROLLBACK'); return sendError(res, 'لا يوجد مبلغ مدفوع موجب للترحيل', 400); }

    const exSync = await syncOutflowToExpenses(client, branch_id, {
      date: tx.date,
      description: `دفعة مصنع تشغيل قطاعات: ${tx.supplier_name}`,
      amount: amt,
      channel: req.body?.channel || tx.payment_channel || 'cash',
      recipient_name: tx.supplier_name,
      notes: tx.notes || '',
    });
    if (!exSync.ok) { await client.query('ROLLBACK'); return sendError(res, exSync.message, exSync.status || 400); }
    const upd = await client.query(`UPDATE factory_extrusion_transactions SET synced_to_expense = true, expense_id = $1 WHERE id = $2 RETURNING *`, [exSync.id, tx.id]);
    await client.query('COMMIT');
    return sendSuccess(res, upd.rows[0], 200, 'تم ترحيل الدفعة إلى المصروفات والخزينة بنجاح');
  } catch (err) { await client.query('ROLLBACK'); next(err); } finally { client.release(); }
};

const updateExtrusionSupplier = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    const { id } = req.params;
    const existing = await pool.query(`SELECT * FROM factory_extrusion_suppliers WHERE id = $1 AND branch_id = $2`, [id, branch_id]);
    if (existing.rows.length === 0) return sendError(res, 'حساب التشغيل غير موجود', 404);
    const cur = existing.rows[0];

    const { name, phone, address, opening_weight_balance, opening_money_balance, has_sales_mode } = req.body;
    const nextName = name !== undefined ? String(name || '').trim() : cur.name;
    if (!nextName) return sendError(res, 'اسم العميل / المصنع مطلوب', 400);

    const upd = await pool.query(
      `UPDATE factory_extrusion_suppliers
       SET name = $1, phone = $2, address = $3, opening_weight_balance = $4,
           opening_money_balance = $5, has_sales_mode = $6, updated_at = NOW()
       WHERE id = $7 AND branch_id = $8
       RETURNING *`,
      [
        nextName,
        phone !== undefined ? String(phone || '').trim() : cur.phone,
        address !== undefined ? String(address || '').trim() : cur.address,
        opening_weight_balance !== undefined ? num(opening_weight_balance) : num(cur.opening_weight_balance),
        opening_money_balance !== undefined ? num(opening_money_balance) : num(cur.opening_money_balance),
        has_sales_mode !== undefined ? Boolean(has_sales_mode) : Boolean(cur.has_sales_mode),
        id,
        branch_id,
      ]
    );
    return sendSuccess(res, upd.rows[0], 200, 'تم تعديل حساب التشغيل بنجاح');
  } catch (err) {
    next(err);
  }
};

const updateExtrusionTransaction = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    const { txId } = req.params;
    const existing = await pool.query(`SELECT * FROM factory_extrusion_transactions WHERE id = $1 AND branch_id = $2`, [txId, branch_id]);
    if (existing.rows.length === 0) return sendError(res, 'حركة التشغيل غير موجودة', 404);
    const cur = existing.rows[0];

    const {
      supplier_id, date, movement_type, item_name,
      raw_sent_weight, salsabeel_weight, profiles_received_weight, operation_price, operation_total,
      sale_weight, sale_price, sale_total, paid_amount, payment_channel, reference_number, directed_to, notes,
    } = req.body;

    const nextRecv = profiles_received_weight !== undefined ? num(profiles_received_weight) : num(cur.profiles_received_weight);
    const nextOpPrice = operation_price !== undefined ? num(operation_price) : num(cur.operation_price);
    const computedOpTotal = +(nextRecv * nextOpPrice).toFixed(2);
    const nextOpTotal =
      operation_total !== undefined && (num(operation_total) > 0 || computedOpTotal === 0)
        ? num(operation_total)
        : computedOpTotal;

    const nextSaleW = sale_weight !== undefined ? num(sale_weight) : num(cur.sale_weight);
    const nextSalePrice = sale_price !== undefined ? num(sale_price) : num(cur.sale_price);
    const computedSaleTotal = +(nextSaleW * nextSalePrice).toFixed(2);
    const nextSaleTotal =
      sale_total !== undefined && (num(sale_total) > 0 || computedSaleTotal === 0)
        ? num(sale_total)
        : computedSaleTotal;

    const upd = await pool.query(
      `UPDATE factory_extrusion_transactions
       SET supplier_id = $1, date = $2, movement_type = $3, item_name = $4,
           raw_sent_weight = $5, salsabeel_weight = $6, profiles_received_weight = $7,
           operation_price = $8, operation_total = $9, sale_weight = $10, sale_price = $11,
           sale_total = $12, paid_amount = $13, payment_channel = $14, reference_number = $15,
           directed_to = $16, notes = $17, updated_at = NOW()
       WHERE id = $18 AND branch_id = $19
       RETURNING *`,
      [
        supplier_id !== undefined ? parseInt(supplier_id, 10) : cur.supplier_id,
        date ? safeDate(date) : cur.date,
        movement_type !== undefined ? movement_type : cur.movement_type,
        item_name !== undefined ? String(item_name || '').trim() : cur.item_name,
        raw_sent_weight !== undefined ? num(raw_sent_weight) : num(cur.raw_sent_weight),
        salsabeel_weight !== undefined ? num(salsabeel_weight) : num(cur.salsabeel_weight),
        nextRecv,
        nextOpPrice,
        nextOpTotal,
        nextSaleW,
        nextSalePrice,
        nextSaleTotal,
        paid_amount !== undefined ? num(paid_amount) : num(cur.paid_amount),
        payment_channel !== undefined ? String(payment_channel || 'cash').trim() : cur.payment_channel,
        reference_number !== undefined ? String(reference_number || '').trim() : cur.reference_number,
        directed_to !== undefined ? String(directed_to || '').trim() : cur.directed_to,
        notes !== undefined ? String(notes || '').trim() : cur.notes,
        txId,
        branch_id,
      ]
    );
    return sendSuccess(res, upd.rows[0], 200, 'تم تعديل حركة التشغيل بنجاح');
  } catch (err) {
    next(err);
  }
};

module.exports = {
  getSuppliers, createSupplier, updateSupplier, deleteSupplier,
  getTransactions, createTransaction, updateTransaction, deleteTransaction, syncTransactionToExpense,
  getScales, createScale, updateScale, deleteScale,
  getMoldScales, createMoldScale, deleteMoldScale,
  getPendingSorting, createPendingSorting, updatePendingSorting, deletePendingSorting,
  getFreights, createFreight, updateFreight, deleteFreight, syncFreightToExpense,
  getExtrusionSuppliers, createExtrusionSupplier, updateExtrusionSupplier, deleteExtrusionSupplier,
  getExtrusionTransactions, createExtrusionTransaction, updateExtrusionTransaction, deleteExtrusionTransaction, syncExtrusionTransactionToExpense,
  importFromExcel,
};
