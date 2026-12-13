const pool = require('../../config/db');
const { sendSuccess, sendError, paginate, getEffectiveBranchId } = require('../../utils/helpers');
const { syncInflowToTreasury } = require('../factory-reports/factorySync.helper');

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

// ─── CUSTOMERS DIRECTORY & BALANCES ──────────────────────────────────────────

/**
 * GET /api/factory/customers
 * Returns factory customers with computed debit/credit totals and net balance
 */
const getCustomers = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    const { search, account_category = 'all', balance_type = 'all' } = req.query;

    const params = [];
    let pIdx = 1;
    let where = `WHERE fc.is_active = true`;

    if (branch_id) {
      where += ` AND fc.branch_id = $${pIdx++}`;
      params.push(branch_id);
    }

    if (account_category && account_category !== 'all') {
      where += ` AND (fc.account_category = $${pIdx++} OR fc.account_category = 'both')`;
      params.push(account_category);
    }

    if (search && search.trim()) {
      where += ` AND (fc.name ILIKE $${pIdx} OR COALESCE(fc.customer_code, '') ILIKE $${pIdx} OR COALESCE(fc.phone, '') ILIKE $${pIdx})`;
      params.push(`%${search.trim()}%`);
      pIdx++;
    }

    const baseSql = `
      WITH customer_agg AS (
        SELECT
          fc.id,
          fc.branch_id,
          fc.customer_code,
          fc.name,
          fc.phone,
          fc.address,
          fc.account_category,
          fc.opening_balance,
          fc.notes,
          fc.created_at,
          COALESCE(SUM(t.sale_weight), 0) AS total_sale_weight,
          COALESCE(SUM(t.sale_return_weight), 0) AS total_sale_return_weight,
          COALESCE(SUM(t.sale_weight_discount), 0) AS total_sale_weight_discount,
          COALESCE(SUM(t.sale_net_weight), 0) AS total_sale_net_weight,
          COALESCE(SUM(t.allowed_discount), 0) AS total_allowed_discount,
          COALESCE(SUM(t.sale_total), 0) AS total_sales,
          COALESCE(SUM(t.purchase_weight), 0) AS total_purchase_weight,
          COALESCE(SUM(t.purchase_net_weight), 0) AS total_purchase_net_weight,
          COALESCE(SUM(t.purchase_total), 0) AS total_purchases,
          COALESCE(SUM(t.paid_amount), 0) AS total_paid,
          COUNT(t.id) AS transactions_count
        FROM factory_customers fc
        LEFT JOIN factory_customer_transactions t ON t.customer_id = fc.id
        ${where}
        GROUP BY fc.id
      ),
      computed AS (
        SELECT *,
          (total_purchases + total_paid) AS total_credits,
          (opening_balance + total_sales - total_purchases - total_paid) AS net_balance
        FROM customer_agg
      )
      SELECT *,
        GREATEST(0, net_balance) AS receivable_amount,
        GREATEST(0, -net_balance) AS payable_amount
      FROM computed
    `;

    let balWhere = '';
    if (balance_type === 'debtor') balWhere = ` WHERE net_balance > 0.005`;
    else if (balance_type === 'creditor') balWhere = ` WHERE net_balance < -0.005`;
    else if (balance_type === 'zero') balWhere = ` WHERE ABS(net_balance) <= 0.005`;

    const result = await pool.query(
      `${baseSql} ${balWhere} ORDER BY COALESCE(NULLIF(customer_code, ''), '999999') ASC, name ASC`,
      params
    );

    const rows = result.rows.map((r) => ({
      ...r,
      opening_balance: num(r.opening_balance),
      total_sale_weight: num(r.total_sale_weight),
      total_sale_net_weight: num(r.total_sale_net_weight),
      total_allowed_discount: num(r.total_allowed_discount),
      total_sales: num(r.total_sales),
      total_purchase_weight: num(r.total_purchase_weight),
      total_purchase_net_weight: num(r.total_purchase_net_weight),
      total_purchases: num(r.total_purchases),
      total_paid: num(r.total_paid),
      total_credits: num(r.total_credits),
      net_balance: num(r.net_balance),
      receivable_amount: num(r.receivable_amount),
      payable_amount: num(r.payable_amount),
      transactions_count: parseInt(r.transactions_count || 0, 10),
    }));

    const summary = rows.reduce(
      (acc, r) => {
        acc.customers_count += 1;
        acc.total_sales += r.total_sales;
        acc.total_purchases += r.total_purchases;
        acc.total_paid += r.total_paid;
        acc.total_credits += r.total_credits;
        acc.total_receivable += r.receivable_amount;
        acc.total_payable += r.payable_amount;
        acc.net_balance += r.net_balance;
        return acc;
      },
      {
        customers_count: 0,
        total_sales: 0,
        total_purchases: 0,
        total_paid: 0,
        total_credits: 0,
        total_receivable: 0,
        total_payable: 0,
        net_balance: 0,
      }
    );

    return sendSuccess(res, { customers: rows, summary });
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/factory/customers
 */
const createCustomer = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    const {
      customer_code = '',
      name,
      phone = '',
      address = '',
      account_category = 'sections',
      opening_balance = 0,
      opening_balance_type = 'debit', // 'debit' (لنا) | 'credit' (علينا)
      notes = '',
    } = req.body;

    if (!branch_id) return sendError(res, 'معرف الفرع مطلوب');
    if (!name || !name.trim()) return sendError(res, 'اسم العميل مطلوب');

    const dup = await pool.query(
      `SELECT id FROM factory_customers WHERE branch_id = $1 AND LOWER(TRIM(name)) = LOWER(TRIM($2)) AND is_active = true`,
      [branch_id, name.trim()]
    );
    if (dup.rows.length > 0) {
      return sendError(res, `يوجد عميل بنفس الاسم بالفعل: "${name.trim()}"`, 409);
    }

    const rawBal = Math.abs(num(opening_balance));
    const signedOpening = opening_balance_type === 'credit' ? -rawBal : (num(opening_balance) < 0 ? num(opening_balance) : rawBal);
    const cat = ['sections', 'management', 'both'].includes(account_category) ? account_category : 'sections';

    const result = await pool.query(
      `INSERT INTO factory_customers (branch_id, customer_code, name, phone, address, account_category, opening_balance, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING *`,
      [branch_id, String(customer_code || '').trim(), name.trim(), String(phone || '').trim(), String(address || '').trim(), cat, signedOpening, String(notes || '').trim()]
    );

    return sendSuccess(res, result.rows[0], 201, 'تم إضافة العميل بنجاح');
  } catch (err) {
    next(err);
  }
};

/**
 * PUT /api/factory/customers/:id
 */
const updateCustomer = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    const { id } = req.params;
    const {
      customer_code,
      name,
      phone,
      address,
      account_category,
      opening_balance,
      opening_balance_type,
      notes,
    } = req.body;

    const existing = await pool.query(
      `SELECT * FROM factory_customers WHERE id = $1 AND branch_id = $2 AND is_active = true`,
      [id, branch_id]
    );
    if (existing.rows.length === 0) return sendError(res, 'العميل غير موجود', 404);

    const cur = existing.rows[0];
    let signedOpening = num(cur.opening_balance);
    if (opening_balance !== undefined) {
      const raw = num(opening_balance);
      if (opening_balance_type === 'credit') signedOpening = -Math.abs(raw);
      else if (opening_balance_type === 'debit') signedOpening = Math.abs(raw);
      else signedOpening = raw;
    }

    const newName = name !== undefined ? name.trim() : cur.name;
    if (!newName) return sendError(res, 'اسم العميل مطلوب');

    const cat = account_category && ['sections', 'management', 'both'].includes(account_category)
      ? account_category
      : cur.account_category;

    const result = await pool.query(
      `UPDATE factory_customers
       SET customer_code = $1,
           name = $2,
           phone = $3,
           address = $4,
           account_category = $5,
           opening_balance = $6,
           notes = $7,
           updated_at = NOW()
       WHERE id = $8 AND branch_id = $9
       RETURNING *`,
      [
        customer_code !== undefined ? String(customer_code).trim() : cur.customer_code,
        newName,
        phone !== undefined ? String(phone).trim() : cur.phone,
        address !== undefined ? String(address).trim() : cur.address,
        cat,
        signedOpening,
        notes !== undefined ? String(notes).trim() : cur.notes,
        id,
        branch_id,
      ]
    );

    return sendSuccess(res, result.rows[0], 200, 'تم تحديث بيانات العميل بنجاح');
  } catch (err) {
    next(err);
  }
};

/**
 * DELETE /api/factory/customers/:id
 */
const deleteCustomer = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    const { id } = req.params;

    const txCount = await pool.query(
      `SELECT COUNT(*) FROM factory_customer_transactions WHERE customer_id = $1 AND branch_id = $2`,
      [id, branch_id]
    );
    if (parseInt(txCount.rows[0].count, 10) > 0) {
      return sendError(res, 'لا يمكن حذف عميل مسجل له حركات مالية؛ احذف الحركات أولاً أو عدّل بياناته', 400);
    }

    const resDel = await pool.query(
      `DELETE FROM factory_customers WHERE id = $1 AND branch_id = $2 RETURNING id`,
      [id, branch_id]
    );
    if (resDel.rows.length === 0) return sendError(res, 'العميل غير موجود', 404);

    return sendSuccess(res, null, 200, 'تم حذف العميل بنجاح');
  } catch (err) {
    next(err);
  }
};

// ─── ITEMS CATALOG ───────────────────────────────────────────────────────────

/**
 * GET /api/factory/customers/items
 */
const getItems = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    const { category = 'all' } = req.query;
    const params = [branch_id];
    let where = `WHERE branch_id = $1 AND is_active = true`;
    if (category && category !== 'all') {
      where += ` AND (category = $2 OR category = 'all')`;
      params.push(category);
    }

    const result = await pool.query(
      `SELECT * FROM factory_customer_items ${where} ORDER BY COALESCE(NULLIF(item_code, ''), '999999') ASC, id ASC`,
      params
    );
    return sendSuccess(res, { items: result.rows });
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/factory/customers/items
 */
const createItem = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    const { item_code = '', name, unit = 'كيلو', default_price = 0, category = 'all' } = req.body;
    if (!name || !name.trim()) return sendError(res, 'اسم الصنف مطلوب');

    const result = await pool.query(
      `INSERT INTO factory_customer_items (branch_id, item_code, name, unit, default_price, category)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [branch_id, String(item_code || '').trim(), name.trim(), unit || 'كيلو', num(default_price), category || 'all']
    );
    return sendSuccess(res, result.rows[0], 201, 'تم إضافة الصنف للدليل بنجاح');
  } catch (err) {
    next(err);
  }
};

/**
 * DELETE /api/factory/customers/items/:itemId
 */
const deleteItem = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    const { itemId } = req.params;
    await pool.query(`DELETE FROM factory_customer_items WHERE id = $1 AND branch_id = $2`, [itemId, branch_id]);
    return sendSuccess(res, null, 200, 'تم حذف الصنف بنجاح');
  } catch (err) {
    next(err);
  }
};

// ─── TRANSACTIONS LEDGER ─────────────────────────────────────────────────────

const computeTransactionAmounts = (body) => {
  const sale_weight = num(body.sale_weight);
  const sale_return_weight = num(body.sale_return_weight);
  const sale_weight_discount = num(body.sale_weight_discount);
  const sale_net_weight = sale_weight - sale_return_weight - sale_weight_discount;
  const sale_price = num(body.sale_price);
  const allowed_discount = num(body.allowed_discount);
  const sale_total = (sale_net_weight * sale_price) - allowed_discount;

  const purchase_weight = num(body.purchase_weight);
  const purchase_return_weight = num(body.purchase_return_weight);
  const purchase_weight_discount = num(body.purchase_weight_discount);
  const purchase_net_weight = purchase_weight - purchase_return_weight - purchase_weight_discount;
  const purchase_price = num(body.purchase_price);
  const purchase_total = purchase_net_weight * purchase_price;

  const paid_amount = num(body.paid_amount);

  return {
    sale_weight,
    sale_return_weight,
    sale_weight_discount,
    sale_net_weight,
    sale_price,
    allowed_discount,
    sale_total,
    purchase_weight,
    purchase_return_weight,
    purchase_weight_discount,
    purchase_net_weight,
    purchase_price,
    purchase_total,
    paid_amount,
  };
};

/**
 * GET /api/factory/customers/transactions
 * Returns paginated ledger entries with per-customer chronological running balance
 */
const getTransactions = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    const {
      customer_id,
      account_category = 'all',
      voucher_type = 'all',
      item_name,
      dateFrom,
      dateTo,
      search,
      sort = 'desc',
      page = 1,
      limit = 100,
    } = req.query;

    const { offset } = paginate(page, limit);

    // Build chronological running balance per customer first, then filter
    let filterWhere = `WHERE t.branch_id = $1`;
    const params = [branch_id];
    let pIdx = 2;

    if (customer_id && customer_id !== 'all') {
      filterWhere += ` AND t.customer_id = $${pIdx++}`;
      params.push(Number(customer_id));
    }

    if (account_category && account_category !== 'all') {
      filterWhere += ` AND t.account_category = $${pIdx++}`;
      params.push(account_category);
    }

    if (voucher_type && voucher_type !== 'all') {
      filterWhere += ` AND t.voucher_type = $${pIdx++}`;
      params.push(voucher_type);
    }

    if (item_name && item_name.trim()) {
      filterWhere += ` AND t.item_name ILIKE $${pIdx++}`;
      params.push(`%${item_name.trim()}%`);
    }

    if (dateFrom && dateTo) {
      filterWhere += ` AND t.date BETWEEN $${pIdx} AND $${pIdx + 1}`;
      params.push(dateFrom, dateTo);
      pIdx += 2;
    } else if (dateFrom) {
      filterWhere += ` AND t.date >= $${pIdx++}`;
      params.push(dateFrom);
    } else if (dateTo) {
      filterWhere += ` AND t.date <= $${pIdx++}`;
      params.push(dateTo);
    }

    if (search && search.trim()) {
      filterWhere += ` AND (
        fc.name ILIKE $${pIdx}
        OR COALESCE(fc.customer_code, '') ILIKE $${pIdx}
        OR COALESCE(t.item_name, '') ILIKE $${pIdx}
        OR COALESCE(t.description, '') ILIKE $${pIdx}
        OR COALESCE(t.reference_number, '') ILIKE $${pIdx}
        OR COALESCE(t.source_name, '') ILIKE $${pIdx}
        OR COALESCE(t.notes, '') ILIKE $${pIdx}
      )`;
      params.push(`%${search.trim()}%`);
      pIdx++;
    }

    const cte = `
      WITH ledger_with_balance AS (
        SELECT
          t.*,
          fc.name AS customer_name,
          fc.customer_code,
          fc.opening_balance AS customer_opening_balance,
          (fc.opening_balance + SUM(t.sale_total - t.purchase_total - t.paid_amount)
            OVER (PARTITION BY t.customer_id ORDER BY t.date ASC, t.id ASC)) AS running_balance
        FROM factory_customer_transactions t
        JOIN factory_customers fc ON fc.id = t.customer_id
        WHERE t.branch_id = $1
      )
    `;

    const summaryRes = await pool.query(
      `${cte}
       SELECT
         COUNT(*) AS total_count,
         COALESCE(SUM(t.sale_weight), 0) AS total_sale_weight,
         COALESCE(SUM(t.sale_return_weight), 0) AS total_sale_return_weight,
         COALESCE(SUM(t.sale_weight_discount), 0) AS total_sale_weight_discount,
         COALESCE(SUM(t.sale_net_weight), 0) AS total_sale_net_weight,
         COALESCE(SUM(t.allowed_discount), 0) AS total_allowed_discount,
         COALESCE(SUM(t.sale_total), 0) AS total_sales,
         COALESCE(SUM(t.purchase_weight), 0) AS total_purchase_weight,
         COALESCE(SUM(t.purchase_return_weight), 0) AS total_purchase_return_weight,
         COALESCE(SUM(t.purchase_weight_discount), 0) AS total_purchase_weight_discount,
         COALESCE(SUM(t.purchase_net_weight), 0) AS total_purchase_net_weight,
         COALESCE(SUM(t.purchase_total), 0) AS total_purchases,
         COALESCE(SUM(t.paid_amount), 0) AS total_paid
       FROM ledger_with_balance t
       JOIN factory_customers fc ON fc.id = t.customer_id
       ${filterWhere}`,
      params
    );

    const orderDir = sort === 'asc' ? 'ASC' : 'DESC';
    const dataRes = await pool.query(
      `${cte}
       SELECT t.*
       FROM ledger_with_balance t
       JOIN factory_customers fc ON fc.id = t.customer_id
       ${filterWhere}
       ORDER BY t.date ${orderDir}, t.id ${orderDir}
       LIMIT $${pIdx} OFFSET $${pIdx + 1}`,
      [...params, Number(limit), offset]
    );

    // Include customer info if filtered by specific customer
    let customerInfo = null;
    if (customer_id && customer_id !== 'all') {
      const cRes = await pool.query(
        `SELECT fc.*,
          (fc.opening_balance + COALESCE((SELECT SUM(sale_total - purchase_total - paid_amount) FROM factory_customer_transactions WHERE customer_id = fc.id), 0)) AS current_balance
         FROM factory_customers fc WHERE fc.id = $1 AND fc.branch_id = $2`,
        [Number(customer_id), branch_id]
      );
      if (cRes.rows.length > 0) customerInfo = cRes.rows[0];
    }

    const s = summaryRes.rows[0];
    const totalCount = parseInt(s.total_count || 0, 10);

    return sendSuccess(res, {
      transactions: dataRes.rows.map((r) => ({
        ...r,
        sale_weight: num(r.sale_weight),
        sale_return_weight: num(r.sale_return_weight),
        sale_weight_discount: num(r.sale_weight_discount),
        sale_net_weight: num(r.sale_net_weight),
        sale_price: num(r.sale_price),
        allowed_discount: num(r.allowed_discount),
        sale_total: num(r.sale_total),
        purchase_weight: num(r.purchase_weight),
        purchase_return_weight: num(r.purchase_return_weight),
        purchase_weight_discount: num(r.purchase_weight_discount),
        purchase_net_weight: num(r.purchase_net_weight),
        purchase_price: num(r.purchase_price),
        purchase_total: num(r.purchase_total),
        paid_amount: num(r.paid_amount),
        running_balance: num(r.running_balance),
      })),
      customer: customerInfo,
      summary: {
        total_count: totalCount,
        total_sale_weight: num(s.total_sale_weight),
        total_sale_return_weight: num(s.total_sale_return_weight),
        total_sale_weight_discount: num(s.total_sale_weight_discount),
        total_sale_net_weight: num(s.total_sale_net_weight),
        total_allowed_discount: num(s.total_allowed_discount),
        total_sales: num(s.total_sales),
        total_purchase_weight: num(s.total_purchase_weight),
        total_purchase_net_weight: num(s.total_purchase_net_weight),
        total_purchases: num(s.total_purchases),
        total_paid: num(s.total_paid),
        net_transactions: num(s.total_sales) - num(s.total_purchases) - num(s.total_paid),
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

/**
 * POST /api/factory/customers/transactions
 */
const createTransaction = async (req, res, next) => {
  const client = await pool.connect();
  try {
    const branch_id = getEffectiveBranchId(req);
    const {
      customer_id,
      date = new Date().toISOString().slice(0, 10),
      voucher_type = 'credit_sale',
      account_category = 'sections',
      item_name = '',
      payment_channel = 'cash',
      reference_number = '',
      source_name = '',
      description = '',
      notes = '',
      sync_to_treasury = false,
    } = req.body;

    if (!customer_id) return sendError(res, 'يرجى اختيار العميل');
    const custCheck = await client.query(
      `SELECT id, name FROM factory_customers WHERE id = $1 AND branch_id = $2 AND is_active = true`,
      [customer_id, branch_id]
    );
    if (custCheck.rows.length === 0) return sendError(res, 'العميل غير موجود في هذا الفرع', 404);

    const calc = computeTransactionAmounts(req.body);
    await client.query('BEGIN');

    const result = await client.query(
      `INSERT INTO factory_customer_transactions (
        branch_id, customer_id, date, voucher_type, account_category, item_name,
        sale_weight, sale_return_weight, sale_weight_discount, sale_net_weight, sale_price, allowed_discount, sale_total,
        purchase_weight, purchase_return_weight, purchase_weight_discount, purchase_net_weight, purchase_price, purchase_total,
        paid_amount, payment_channel, reference_number, source_name, description, notes, created_by
      ) VALUES (
        $1, $2, $3, $4, $5, $6,
        $7, $8, $9, $10, $11, $12, $13,
        $14, $15, $16, $17, $18, $19,
        $20, $21, $22, $23, $24, $25, $26
      ) RETURNING *`,
      [
        branch_id,
        customer_id,
        date,
        voucher_type,
        account_category,
        String(item_name || '').trim(),
        calc.sale_weight,
        calc.sale_return_weight,
        calc.sale_weight_discount,
        calc.sale_net_weight,
        calc.sale_price,
        calc.allowed_discount,
        calc.sale_total,
        calc.purchase_weight,
        calc.purchase_return_weight,
        calc.purchase_weight_discount,
        calc.purchase_net_weight,
        calc.purchase_price,
        calc.purchase_total,
        calc.paid_amount,
        payment_channel || 'cash',
        String(reference_number || '').trim(),
        String(source_name || '').trim(),
        String(description || '').trim(),
        String(notes || '').trim(),
        req.user?.id || null,
      ]
    );

    let txRow = result.rows[0];
    if (sync_to_treasury && calc.paid_amount > 0) {
      const trSync = await syncInflowToTreasury(client, branch_id, {
        date,
        amount: calc.paid_amount,
        channel: payment_channel || 'cash',
        notes: `تحصيل عميل مصنع: ${custCheck.rows[0].name}${reference_number ? ` (${reference_number})` : ''}${notes ? ' - ' + notes : ''}`,
      });
      if (!trSync.ok) {
        await client.query('ROLLBACK');
        return sendError(res, trSync.message, trSync.status || 400);
      }
      const upd = await client.query(
        `UPDATE factory_customer_transactions SET synced_to_treasury = true, treasury_id = $1 WHERE id = $2 RETURNING *`,
        [trSync.id, txRow.id]
      );
      txRow = upd.rows[0];
    }

    await client.query('COMMIT');
    return sendSuccess(res, txRow, 201, 'تم تسجيل الحركة في حساب العميل بنجاح');
  } catch (err) {
    await client.query('ROLLBACK');
    next(err);
  } finally {
    client.release();
  }
};

const syncTransactionToTreasury = async (req, res, next) => {
  const client = await pool.connect();
  try {
    const branch_id = getEffectiveBranchId(req);
    const { txId } = req.params;
    const { channel } = req.body || {};

    await client.query('BEGIN');
    const q = await client.query(
      `SELECT t.*, c.name AS customer_name
       FROM factory_customer_transactions t
       JOIN factory_customers c ON c.id = t.customer_id
       WHERE t.id = $1 AND t.branch_id = $2 FOR UPDATE`,
      [txId, branch_id]
    );
    if (q.rows.length === 0) {
      await client.query('ROLLBACK');
      return sendError(res, 'الحركة غير موجودة', 404);
    }
    const tx = q.rows[0];
    if (tx.synced_to_treasury) {
      await client.query('ROLLBACK');
      return sendError(res, 'تم ترحيل هذه الحركة للخزينة بالفعل', 400);
    }
    if (Number(tx.paid_amount || 0) <= 0) {
      await client.query('ROLLBACK');
      return sendError(res, 'لا يوجد مبلغ تحصيل موجب لترحيله إلى الخزينة', 400);
    }

    const trSync = await syncInflowToTreasury(client, branch_id, {
      date: tx.date,
      amount: Number(tx.paid_amount),
      channel: channel || tx.payment_channel || 'cash',
      notes: `تحصيل عميل مصنع: ${tx.customer_name}${tx.reference_number ? ` (${tx.reference_number})` : ''}`,
    });
    if (!trSync.ok) {
      await client.query('ROLLBACK');
      return sendError(res, trSync.message, trSync.status || 400);
    }
    const upd = await client.query(
      `UPDATE factory_customer_transactions SET synced_to_treasury = true, treasury_id = $1 WHERE id = $2 RETURNING *`,
      [trSync.id, tx.id]
    );
    await client.query('COMMIT');
    return sendSuccess(res, upd.rows[0], 200, 'تم ترحيل التحصيل إلى الخزينة بنجاح');
  } catch (err) {
    await client.query('ROLLBACK');
    next(err);
  } finally {
    client.release();
  }
};

/**
 * PUT /api/factory/customers/transactions/:txId
 */
const updateTransaction = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    const { txId } = req.params;

    const existing = await pool.query(
      `SELECT * FROM factory_customer_transactions WHERE id = $1 AND branch_id = $2`,
      [txId, branch_id]
    );
    if (existing.rows.length === 0) return sendError(res, 'الحركة غير موجودة', 404);

    const cur = existing.rows[0];
    const merged = { ...cur, ...req.body };
    const calc = computeTransactionAmounts(merged);

    const result = await pool.query(
      `UPDATE factory_customer_transactions
       SET customer_id = $1,
           date = $2,
           voucher_type = $3,
           account_category = $4,
           item_name = $5,
           sale_weight = $6,
           sale_return_weight = $7,
           sale_weight_discount = $8,
           sale_net_weight = $9,
           sale_price = $10,
           allowed_discount = $11,
           sale_total = $12,
           purchase_weight = $13,
           purchase_return_weight = $14,
           purchase_weight_discount = $15,
           purchase_net_weight = $16,
           purchase_price = $17,
           purchase_total = $18,
           paid_amount = $19,
           payment_channel = $20,
           reference_number = $21,
           source_name = $22,
           description = $23,
           notes = $24,
           updated_at = NOW()
       WHERE id = $25 AND branch_id = $26
       RETURNING *`,
      [
        Number(merged.customer_id),
        merged.date,
        merged.voucher_type,
        merged.account_category,
        String(merged.item_name || '').trim(),
        calc.sale_weight,
        calc.sale_return_weight,
        calc.sale_weight_discount,
        calc.sale_net_weight,
        calc.sale_price,
        calc.allowed_discount,
        calc.sale_total,
        calc.purchase_weight,
        calc.purchase_return_weight,
        calc.purchase_weight_discount,
        calc.purchase_net_weight,
        calc.purchase_price,
        calc.purchase_total,
        calc.paid_amount,
        merged.payment_channel || 'cash',
        String(merged.reference_number || '').trim(),
        String(merged.source_name || '').trim(),
        String(merged.description || '').trim(),
        String(merged.notes || '').trim(),
        txId,
        branch_id,
      ]
    );

    return sendSuccess(res, result.rows[0], 200, 'تم تحديث الحركة بنجاح');
  } catch (err) {
    next(err);
  }
};

/**
 * DELETE /api/factory/customers/transactions/:txId
 */
const deleteTransaction = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    const { txId } = req.params;
    const delRes = await pool.query(
      `DELETE FROM factory_customer_transactions WHERE id = $1 AND branch_id = $2 RETURNING id`,
      [txId, branch_id]
    );
    if (delRes.rows.length === 0) return sendError(res, 'الحركة غير موجودة', 404);
    return sendSuccess(res, null, 200, 'تم حذف الحركة بنجاح');
  } catch (err) {
    next(err);
  }
};

// ─── WEIGHT MATCHING (نموذج مطابقة كميات العميل / الورداني) ────────────────

/**
 * GET /api/factory/customers/weight-matches
 */
const getWeightMatches = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    const { customer_id, dateFrom, dateTo } = req.query;
    let where = `WHERE wm.branch_id = $1`;
    const params = [branch_id];
    let pIdx = 2;

    if (customer_id && customer_id !== 'all') {
      where += ` AND wm.customer_id = $${pIdx++}`;
      params.push(Number(customer_id));
    }
    if (dateFrom && dateTo) {
      where += ` AND wm.date BETWEEN $${pIdx} AND $${pIdx + 1}`;
      params.push(dateFrom, dateTo);
      pIdx += 2;
    }

    const result = await pool.query(
      `SELECT wm.*, fc.name AS customer_name, fc.customer_code
       FROM factory_customer_weight_matches wm
       JOIN factory_customers fc ON fc.id = wm.customer_id
       ${where}
       ORDER BY wm.date DESC, wm.id DESC`,
      params
    );

    const rows = result.rows.map((r) => ({
      ...r,
      company1_weight: num(r.company1_weight),
      company2_weight: num(r.company2_weight),
      return_weight: num(r.return_weight),
      companies_net_weight: num(r.companies_net_weight),
      customer_weight: num(r.customer_weight),
      weight_diff: num(r.weight_diff),
    }));

    const summary = rows.reduce(
      (acc, r) => {
        acc.total_company1 += r.company1_weight;
        acc.total_company2 += r.company2_weight;
        acc.total_return += r.return_weight;
        acc.total_companies_net += r.companies_net_weight;
        acc.total_customer_weight += r.customer_weight;
        acc.total_diff += r.weight_diff;
        return acc;
      },
      { total_company1: 0, total_company2: 0, total_return: 0, total_companies_net: 0, total_customer_weight: 0, total_diff: 0 }
    );

    return sendSuccess(res, { matches: rows, summary });
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/factory/customers/weight-matches
 */
const createWeightMatch = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    const {
      customer_id,
      date = new Date().toISOString().slice(0, 10),
      item_name = '',
      company1_name = 'تندا',
      company1_weight = 0,
      company2_name = 'الهلال',
      company2_weight = 0,
      return_weight = 0,
      customer_weight = 0,
      notes = '',
    } = req.body;

    if (!customer_id) return sendError(res, 'يرجى اختيار العميل');

    const result = await pool.query(
      `INSERT INTO factory_customer_weight_matches (
        branch_id, customer_id, date, item_name,
        company1_name, company1_weight, company2_name, company2_weight,
        return_weight, customer_weight, notes
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
      RETURNING *`,
      [
        branch_id,
        customer_id,
        date,
        String(item_name || '').trim(),
        company1_name || 'تندا',
        num(company1_weight),
        company2_name || 'الهلال',
        num(company2_weight),
        num(return_weight),
        num(customer_weight),
        String(notes || '').trim(),
      ]
    );

    return sendSuccess(res, result.rows[0], 201, 'تم تسجيل مطابقة الوزن بنجاح');
  } catch (err) {
    next(err);
  }
};

/**
 * DELETE /api/factory/customers/weight-matches/:id
 */
const deleteWeightMatch = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    const { id } = req.params;
    const resDel = await pool.query(
      `DELETE FROM factory_customer_weight_matches WHERE id = $1 AND branch_id = $2 RETURNING id`,
      [id, branch_id]
    );
    if (resDel.rows.length === 0) return sendError(res, 'السجل غير موجود', 404);
    return sendSuccess(res, null, 200, 'تم حذف السجل بنجاح');
  } catch (err) {
    next(err);
  }
};

// ─── EXCEL IMPORT (استيراد من الإكسيل أو الأرصدة الافتتاحية) ───────────────

/**
 * POST /api/factory/customers/import
 * Imports parsed customers, items, transactions, and weight matches from Excel sheets
 */
const importFromExcel = async (req, res, next) => {
  const client = await pool.connect();
  try {
    const branch_id = getEffectiveBranchId(req);
    const {
      customers = [],
      items = [],
      transactions = [],
      weight_matches = [],
      account_category = 'sections',
      replace_existing = false,
    } = req.body;

    await client.query('BEGIN');

    if (replace_existing) {
      await client.query(
        `DELETE FROM factory_customer_transactions WHERE branch_id = $1 AND account_category = $2`,
        [branch_id, account_category]
      );
    }

    // Map lowercased name -> customer id
    const existingCusts = await client.query(
      `SELECT id, name, account_category FROM factory_customers WHERE branch_id = $1`,
      [branch_id]
    );
    const custMap = new Map();
    for (const c of existingCusts.rows) {
      custMap.set(String(c.name).trim().toLowerCase(), c);
    }

    let customersAdded = 0;
    let customersUpdated = 0;

    for (const c of customers) {
      const cleanName = String(c.name || '').trim();
      if (!cleanName || cleanName === '0') continue;
      const key = cleanName.toLowerCase();
      const existing = custMap.get(key);
      const cat = c.account_category || account_category || 'sections';

      if (existing) {
        const mergedCat = existing.account_category !== cat ? 'both' : existing.account_category;
        await client.query(
          `UPDATE factory_customers
           SET customer_code = COALESCE(NULLIF($1, ''), customer_code),
               phone = COALESCE(NULLIF($2, ''), phone),
               address = COALESCE(NULLIF($3, ''), address),
               account_category = $4,
               opening_balance = CASE WHEN $5::numeric != 0 THEN $5::numeric ELSE opening_balance END,
               updated_at = NOW()
           WHERE id = $6`,
          [
            String(c.customer_code || '').trim(),
            String(c.phone || '').trim(),
            String(c.address || '').trim(),
            mergedCat,
            num(c.opening_balance),
            existing.id,
          ]
        );
        existing.account_category = mergedCat;
        customersUpdated++;
      } else {
        const ins = await client.query(
          `INSERT INTO factory_customers (branch_id, customer_code, name, phone, address, account_category, opening_balance)
           VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id, name, account_category`,
          [
            branch_id,
            String(c.customer_code || '').trim(),
            cleanName,
            String(c.phone || '').trim(),
            String(c.address || '').trim(),
            cat,
            num(c.opening_balance),
          ]
        );
        custMap.set(key, ins.rows[0]);
        customersAdded++;
      }
    }

    // Import items catalog
    const existingItems = await client.query(
      `SELECT id, name FROM factory_customer_items WHERE branch_id = $1`,
      [branch_id]
    );
    const itemSet = new Set(existingItems.rows.map((i) => String(i.name).trim().toLowerCase()));
    let itemsAdded = 0;
    for (const it of items) {
      const cleanItem = String(it.name || '').trim();
      if (!cleanItem || itemSet.has(cleanItem.toLowerCase())) continue;
      await client.query(
        `INSERT INTO factory_customer_items (branch_id, item_code, name, unit, default_price, category)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [branch_id, String(it.item_code || '').trim(), cleanItem, it.unit || 'كيلو', num(it.default_price), it.category || account_category]
      );
      itemSet.add(cleanItem.toLowerCase());
      itemsAdded++;
    }

    // Import transactions (auto-creating missing customers if referenced in ledger)
    let transactionsAdded = 0;
    for (const tx of transactions) {
      const custName = String(tx.customer_name || '').trim();
      if (!custName || custName === '0') continue;
      const key = custName.toLowerCase();
      let cust = custMap.get(key);
      if (!cust) {
        const ins = await client.query(
          `INSERT INTO factory_customers (branch_id, customer_code, name, account_category)
           VALUES ($1, $2, $3, $4) RETURNING id, name, account_category`,
          [branch_id, String(tx.customer_code || '').trim(), custName, tx.account_category || account_category]
        );
        cust = ins.rows[0];
        custMap.set(key, cust);
        customersAdded++;
      }

      const calc = computeTransactionAmounts(tx);
      // Skip completely empty rows
      if (
        calc.sale_weight === 0 &&
        calc.sale_return_weight === 0 &&
        calc.sale_weight_discount === 0 &&
        calc.allowed_discount === 0 &&
        calc.purchase_weight === 0 &&
        calc.purchase_return_weight === 0 &&
        calc.purchase_weight_discount === 0 &&
        calc.paid_amount === 0
      ) {
        continue;
      }

      const txDate = tx.date && /^\d{4}-\d{2}-\d{2}$/.test(String(tx.date))
        ? tx.date
        : new Date().toISOString().slice(0, 10);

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
          paid_amount, payment_channel, reference_number, source_name, description, notes, created_by
        ) VALUES (
          $1, $2, $3, $4, $5, $6,
          $7, $8, $9, $10, $11, $12, $13,
          $14, $15, $16, $17, $18, $19,
          $20, $21, $22, $23, $24, $25, $26
        )`,
        [
          branch_id,
          cust.id,
          txDate,
          vType,
          tx.account_category || account_category,
          String(tx.item_name || '').trim(),
          calc.sale_weight,
          calc.sale_return_weight,
          calc.sale_weight_discount,
          calc.sale_net_weight,
          calc.sale_price,
          calc.allowed_discount,
          calc.sale_total,
          calc.purchase_weight,
          calc.purchase_return_weight,
          calc.purchase_weight_discount,
          calc.purchase_net_weight,
          calc.purchase_price,
          calc.purchase_total,
          calc.paid_amount,
          tx.payment_channel || 'cash',
          String(tx.reference_number || '').trim(),
          String(tx.source_name || '').trim(),
          String(tx.description || '').trim(),
          String(tx.notes || '').trim(),
          req.user?.id || null,
        ]
      );
      transactionsAdded++;
    }

    // Import weight matches
    let matchesAdded = 0;
    for (const wm of weight_matches) {
      const custName = String(wm.customer_name || '').trim();
      if (!custName) continue;
      let cust = custMap.get(custName.toLowerCase());
      if (!cust) {
        const ins = await client.query(
          `INSERT INTO factory_customers (branch_id, name, account_category) VALUES ($1, $2, 'sections') RETURNING id, name, account_category`,
          [branch_id, custName]
        );
        cust = ins.rows[0];
        custMap.set(custName.toLowerCase(), cust);
        customersAdded++;
      }
      const wmDate = wm.date && /^\d{4}-\d{2}-\d{2}$/.test(String(wm.date))
        ? wm.date
        : new Date().toISOString().slice(0, 10);

      await client.query(
        `INSERT INTO factory_customer_weight_matches (
          branch_id, customer_id, date, item_name,
          company1_name, company1_weight, company2_name, company2_weight,
          return_weight, customer_weight, notes
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [
          branch_id,
          cust.id,
          wmDate,
          String(wm.item_name || '').trim(),
          wm.company1_name || 'تندا',
          num(wm.company1_weight),
          wm.company2_name || 'الهلال',
          num(wm.company2_weight),
          num(wm.return_weight),
          num(wm.customer_weight),
          String(wm.notes || '').trim(),
        ]
      );
      matchesAdded++;
    }

    await client.query('COMMIT');
    return sendSuccess(
      res,
      { customersAdded, customersUpdated, itemsAdded, transactionsAdded, matchesAdded },
      200,
      `تم الاستيراد بنجاح: ${customersAdded} عميل جديد، ${itemsAdded} صنف، ${transactionsAdded} حركة، ${matchesAdded} مطابقة وزن`
    );
  } catch (err) {
    await client.query('ROLLBACK');
    next(err);
  } finally {
    client.release();
  }
};

module.exports = {
  getCustomers,
  createCustomer,
  updateCustomer,
  deleteCustomer,
  getItems,
  createItem,
  deleteItem,
  getTransactions,
  createTransaction,
  syncTransactionToTreasury,
  updateTransaction,
  deleteTransaction,
  getWeightMatches,
  createWeightMatch,
  deleteWeightMatch,
  importFromExcel,
};
