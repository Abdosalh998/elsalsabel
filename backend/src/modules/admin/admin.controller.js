const pool = require('../../config/db');
const bcrypt = require('bcryptjs');
const { sendSuccess, sendError, paginate } = require('../../utils/helpers');
const { getCurrentTreasuryBalance, getTreasuryDetailedBreakdown } = require('../treasury/treasury.controller');

// ─── BRANCHES ────────────────────────────────────────────────────────────────

const getBranches = async (req, res, next) => {
  try {
    const result = await pool.query(`
      SELECT b.id, b.name, b.code, COALESCE(b.branch_type, 'trading') as branch_type, b.address, b.is_active, b.created_at,
        (SELECT COUNT(*) FROM users u WHERE u.branch_id = b.id AND u.is_active = true) as user_count,
        CASE WHEN COALESCE(b.branch_type, 'trading') = 'factory' THEN
          COALESCE((SELECT SUM(fct.sale_total) FROM factory_customer_transactions fct WHERE fct.branch_id = b.id), 0)
          + COALESCE((SELECT SUM(fs.total_amount) FROM factory_sales fs WHERE fs.branch_id = b.id AND fs.party_type != 'customer'), 0)
        ELSE (SELECT COALESCE(SUM(s.total), 0) FROM sales s WHERE s.branch_id = b.id) END as sales_total,
        (SELECT COALESCE(SUM(e.amount), 0) FROM expenses e WHERE e.branch_id = b.id) as expenses_total,
        CASE WHEN COALESCE(b.branch_type, 'trading') = 'factory' THEN
          COALESCE((SELECT SUM(fst.total_amount) FROM factory_supplier_transactions fst WHERE fst.branch_id = b.id), 0)
          + COALESCE((SELECT SUM(fp.total_amount) FROM factory_purchases fp WHERE fp.branch_id = b.id AND fp.party_type != 'supplier'), 0)
        ELSE (SELECT COALESCE(SUM(p.total), 0) FROM purchases p WHERE p.branch_id = b.id) END as purchases_total,
        CASE WHEN COALESCE(b.branch_type, 'trading') = 'factory' THEN
          COALESCE((SELECT SUM(fpb.ingots_output_weight) FROM factory_production_batches fpb WHERE fpb.branch_id = b.id), 0)
        ELSE 0 END as factory_ingots_total
      FROM branches b
      ORDER BY b.id ASC
    `);
    const branches = await Promise.all(
      result.rows.map(async (b) => {
        const bal = await getCurrentTreasuryBalance(b.id);
        return {
          ...b,
          treasury_total: bal.total, // cash only on summary card
          treasury_channels: bal.channels,
        };
      })
    );
    return sendSuccess(res, { branches });
  } catch (err) {
    next(err);
  }
};

const addBranch = async (req, res, next) => {
  try {
    const { name, code, address, branch_type = 'trading' } = req.body;
    if (!name || !code) return sendError(res, 'الاسم والكود مطلوبان');
    const safeType = branch_type === 'factory' ? 'factory' : 'trading';
    const result = await pool.query(
      `INSERT INTO branches (name, code, branch_type, address, is_active) VALUES ($1, $2, $3, $4, true) RETURNING *`,
      [name.trim(), code.trim().toUpperCase(), safeType, address || '']
    );
    return sendSuccess(res, result.rows[0], 201, 'تم إنشاء الفرع بنجاح');
  } catch (err) {
    if (err.code === '23505') return sendError(res, 'كود الفرع مستخدم بالفعل', 409);
    next(err);
  }
};

const updateBranch = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { name, code, address, is_active, branch_type } = req.body;
    const safeType = branch_type === 'factory' ? 'factory' : 'trading';
    const result = await pool.query(
      `UPDATE branches SET name=$1, code=$2, branch_type=COALESCE($3, branch_type), address=$4, is_active=$5 WHERE id=$6 RETURNING *`,
      [name, code, branch_type ? safeType : null, address, is_active, id]
    );
    if (result.rows.length === 0) return sendError(res, 'الفرع غير موجود', 404);
    return sendSuccess(res, result.rows[0], 200, 'تم تحديث الفرع بنجاح');
  } catch (err) {
    next(err);
  }
};

const deleteBranch = async (req, res, next) => {
  try {
    const { id } = req.params;
    const hasUsers = await pool.query(`SELECT COUNT(*) FROM users WHERE branch_id=$1`, [id]);
    if (parseInt(hasUsers.rows[0].count) > 0)
      return sendError(res, 'لا يمكن حذف فرع له مستخدمون', 400);
    const result = await pool.query(`DELETE FROM branches WHERE id=$1 RETURNING id`, [id]);
    if (result.rows.length === 0) return sendError(res, 'الفرع غير موجود', 404);
    return sendSuccess(res, null, 200, 'تم حذف الفرع بنجاح');
  } catch (err) {
    next(err);
  }
};

// ─── USERS ───────────────────────────────────────────────────────────────────

const getUsers = async (req, res, next) => {
  try {
    const result = await pool.query(`
      SELECT u.id, u.username, u.full_name, u.role, u.is_active, u.created_at,
             b.name as branch_name, b.id as branch_id, b.code as branch_code
      FROM users u
      LEFT JOIN branches b ON b.id = u.branch_id
      ORDER BY u.role ASC, u.id ASC
    `);
    return sendSuccess(res, { users: result.rows });
  } catch (err) {
    next(err);
  }
};

const addUser = async (req, res, next) => {
  try {
    const { username, full_name, password, role, branch_id } = req.body;
    if (!username || !password || !full_name || !role)
      return sendError(res, 'جميع الحقول مطلوبة');
    if (role === 'branch_user' && !branch_id)
      return sendError(res, 'يجب تحديد الفرع لمسؤول الفرع');
    const salt = await bcrypt.genSalt(10);
    const password_hash = await bcrypt.hash(password, salt);
    const result = await pool.query(
      `INSERT INTO users (username, full_name, password_hash, role, branch_id, is_active)
       VALUES ($1, $2, $3, $4, $5, true) RETURNING id, username, full_name, role, branch_id, is_active`,
      [username.trim(), full_name.trim(), password_hash, role, branch_id || null]
    );
    return sendSuccess(res, result.rows[0], 201, 'تم إنشاء المستخدم بنجاح');
  } catch (err) {
    if (err.code === '23505') return sendError(res, 'اسم المستخدم مستخدم بالفعل', 409);
    next(err);
  }
};

const updateUser = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { full_name, role, branch_id, is_active, password } = req.body;

    let password_hash;
    if (password && password.trim()) {
      const salt = await bcrypt.genSalt(10);
      password_hash = await bcrypt.hash(password, salt);
    }

    const result = await pool.query(
      `UPDATE users SET 
        full_name = $1,
        role = $2,
        branch_id = $3,
        is_active = $4
        ${password_hash ? ', password_hash = $6' : ''}
       WHERE id = $5 RETURNING id, username, full_name, role, branch_id, is_active`,
      password_hash
        ? [full_name, role, branch_id || null, is_active, id, password_hash]
        : [full_name, role, branch_id || null, is_active, id]
    );
    if (result.rows.length === 0) return sendError(res, 'المستخدم غير موجود', 404);
    return sendSuccess(res, result.rows[0], 200, 'تم تحديث المستخدم بنجاح');
  } catch (err) {
    next(err);
  }
};

const deleteUser = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (req.user.id === parseInt(id)) return sendError(res, 'لا يمكنك حذف حسابك الخاص', 400);
    const result = await pool.query(`DELETE FROM users WHERE id=$1 RETURNING id`, [id]);
    if (result.rows.length === 0) return sendError(res, 'المستخدم غير موجود', 404);
    return sendSuccess(res, null, 200, 'تم حذف المستخدم بنجاح');
  } catch (err) {
    next(err);
  }
};

// ─── CROSS-BRANCH STATS (Admin Dashboard KPIs) ───────────────────────────────

const getAdminStats = async (req, res, next) => {
  try {
    const [branchesCountRes, allBranchesRes, salesRes, fSalesRes, purchasesRes, fPurchasesRes, expensesRes, customersRes, fCustomersRes] = await Promise.all([
      pool.query(`SELECT COUNT(*) as count FROM branches WHERE is_active=true`),
      pool.query(`SELECT id FROM branches ORDER BY id ASC`),
      pool.query(`SELECT COALESCE(SUM(total), 0) as total FROM sales`),
      pool.query(`
        SELECT COALESCE((SELECT SUM(sale_total) FROM factory_customer_transactions), 0)
             + COALESCE((SELECT SUM(total_amount) FROM factory_sales WHERE party_type != 'customer'), 0) as total
      `),
      pool.query(`SELECT COALESCE(SUM(total), 0) as total FROM purchases`),
      pool.query(`
        SELECT COALESCE((SELECT SUM(total_amount) FROM factory_supplier_transactions), 0)
             + COALESCE((SELECT SUM(total_amount) FROM factory_purchases WHERE party_type != 'supplier'), 0) as total
      `),
      pool.query(`SELECT COALESCE(SUM(amount), 0) as total FROM expenses`),
      pool.query(`SELECT COUNT(*) as count FROM customers WHERE is_active=true`),
      pool.query(`SELECT COUNT(*) as count FROM factory_customers WHERE is_active=true`),
    ]);

    const branchBalances = await Promise.all(
      allBranchesRes.rows.map((b) => getCurrentTreasuryBalance(b.id))
    );
    const totalCashTreasury = branchBalances.reduce((s, b) => s + Number(b.total || 0), 0);
    const totalChannels = branchBalances.reduce(
      (acc, b) => {
        acc.cash += Number(b.channels?.cash || 0);
        acc.instapay += Number(b.channels?.instapay || 0);
        acc.wallet += Number(b.channels?.wallet || 0);
        acc.bank += Number(b.channels?.bank || 0);
        return acc;
      },
      { cash: 0, instapay: 0, wallet: 0, bank: 0 }
    );

    return sendSuccess(res, {
      branches_count: parseInt(branchesCountRes.rows[0].count),
      total_sales: parseFloat(salesRes.rows[0].total) + parseFloat(fSalesRes.rows[0].total),
      total_purchases: parseFloat(purchasesRes.rows[0].total) + parseFloat(fPurchasesRes.rows[0].total),
      total_expenses: parseFloat(expensesRes.rows[0].total),
      total_treasury: Number(totalCashTreasury.toFixed(2)),
      treasury_channels: totalChannels,
      total_customers: parseInt(customersRes.rows[0].count) + parseInt(fCustomersRes.rows[0].count),
    });
  } catch (err) {
    next(err);
  }
};

// ─── VIEW BRANCH DATA (Admin reads any branch) ───────────────────────────────

const getBranchSales = async (req, res, next) => {
  try {
    const { branchId } = req.params;
    const { page = 1, limit = 100, dateFrom, dateTo, search } = req.query;
    const { offset } = paginate(page, limit);
    let where = `WHERE s.branch_id = $1`;
    const params = [branchId];
    let idx = 2;
    if (dateFrom) { where += ` AND s.date >= $${idx++}`; params.push(dateFrom); }
    if (dateTo) { where += ` AND s.date <= $${idx++}`; params.push(dateTo); }
    if (search) {
      where += ` AND (c.name ILIKE $${idx} OR i.product ILIKE $${idx} OR s.invoice_number::text ILIKE $${idx})`;
      params.push(`%${search.trim()}%`);
      idx++;
    }

    const result = await pool.query(
      `SELECT s.*, c.name as customer_name, i.product FROM sales s
       LEFT JOIN customers c ON c.id = s.customer_id
       LEFT JOIN inventory i ON i.id = s.inventory_id
       ${where} ORDER BY s.date DESC, s.id DESC LIMIT $${idx} OFFSET $${idx + 1}`,
      [...params, limit, offset]
    );

    const statsRes = await pool.query(
      `SELECT 
         COUNT(*) as count,
         COALESCE(SUM(s.total), 0) as total_amount,
         COALESCE(SUM(s.paid_amount), 0) as total_paid,
         COALESCE(SUM(s.remaining_balance), 0) as total_remaining,
         COALESCE(SUM(s.settlement_amount), 0) as total_settlements
       FROM sales s
       LEFT JOIN customers c ON c.id = s.customer_id
       LEFT JOIN inventory i ON i.id = s.inventory_id
       ${where}`,
      params
    );

    return sendSuccess(res, {
      sales: result.rows,
      total: parseInt(statsRes.rows[0].count, 10),
      summary: {
        total_amount: parseFloat(statsRes.rows[0].total_amount),
        total_paid: parseFloat(statsRes.rows[0].total_paid),
        total_remaining: parseFloat(statsRes.rows[0].total_remaining),
        total_settlements: parseFloat(statsRes.rows[0].total_settlements),
      }
    });
  } catch (err) { next(err); }
};

const getBranchTreasury = async (req, res, next) => {
  try {
    const { branchId } = req.params;
    const { dateFrom, dateTo } = req.query;

    let tDateWhere = '';
    let eDateWhere = '';
    let pDateWhere = '';
    let trfDateWhere = '';
    const dateParams = [];
    let pIdx = 2;

    if (dateFrom) {
      tDateWhere += ` AND date >= $${pIdx}`;
      eDateWhere += ` AND date >= $${pIdx}`;
      pDateWhere += ` AND date >= $${pIdx}`;
      trfDateWhere += ` AND t.created_at::date >= $${pIdx}`;
      dateParams.push(dateFrom);
      pIdx++;
    }
    if (dateTo) {
      tDateWhere += ` AND date <= $${pIdx}`;
      eDateWhere += ` AND date <= $${pIdx}`;
      pDateWhere += ` AND date <= $${pIdx}`;
      trfDateWhere += ` AND t.created_at::date <= $${pIdx}`;
      dateParams.push(dateTo);
      pIdx++;
    }

    // Treasury records (payments received)
    const tRes = await pool.query(
      `SELECT id, date, amount, notes, channel, 'treasury' as source, created_at FROM treasury WHERE branch_id=$1 ${tDateWhere} ORDER BY date DESC, id DESC`,
      [branchId, ...dateParams]
    );
    // Expenses (money out)
    const eRes = await pool.query(
      `SELECT id, date, amount, description as notes, channel, 'expense' as source, created_at FROM expenses WHERE branch_id=$1 ${eDateWhere}`,
      [branchId, ...dateParams]
    );
    // Purchases paid from treasury
    const pRes = await pool.query(
      `SELECT id, date, treasury_balance as amount, CONCAT('مشتريات: ', product) as notes, channel, 'purchase' as source, created_at FROM purchases WHERE branch_id=$1 AND treasury_balance > 0 ${pDateWhere}`,
      [branchId, ...dateParams]
    );

    // Outgoing monetary transfers
    const trfOutRes = await pool.query(
      `SELECT t.id, t.created_at as date, t.amount, CONCAT('تحويل صادر إلى فرع: ', to_b.name, ' - ', t.transfer_number) as notes, 'transfer_out' as source, t.created_at 
       FROM transfers t 
       JOIN branches to_b ON to_b.id = t.to_branch_id
       WHERE t.from_branch_id=$1 AND t.type='monetary' AND t.status IN ('pending', 'completed') ${trfDateWhere}`,
      [branchId, ...dateParams]
    );

    // Incoming monetary transfers
    const trfInRes = await pool.query(
      `SELECT t.id, t.created_at as date, t.amount, CONCAT('تحويل وارد من فرع: ', from_b.name, ' - ', t.transfer_number) as notes, 'transfer_in' as source, t.created_at 
       FROM transfers t 
       JOIN branches from_b ON from_b.id = t.from_branch_id
       WHERE t.to_branch_id=$1 AND t.type='monetary' AND t.status='completed' ${trfDateWhere}`,
      [branchId, ...dateParams]
    );

    const totalIn = tRes.rows.reduce((s, r) => s + Number(r.amount), 0)
      + trfInRes.rows.reduce((s, r) => s + Number(r.amount), 0);
    const totalOut = eRes.rows.reduce((s, r) => s + Number(r.amount), 0)
      + pRes.rows.reduce((s, r) => s + Number(r.amount), 0)
      + trfOutRes.rows.reduce((s, r) => s + Number(r.amount), 0);

    return sendSuccess(res, {
      records: tRes.rows,
      expenses: eRes.rows,
      purchases: pRes.rows,
      transfers_out: trfOutRes.rows,
      transfers_in: trfInRes.rows,
      totals: {
        total_in: totalIn,
        total_out: totalOut,
        net: totalIn - totalOut
      }
    });
  } catch (err) { next(err); }
};

const getBranchCustomers = async (req, res, next) => {
  try {
    const { branchId } = req.params;
    const { page = 1, limit = 100, search } = req.query;
    const { offset } = paginate(page, limit);
    let where = `WHERE branch_id=$1 AND is_active=true`;
    const params = [branchId];
    let idx = 2;
    if (search) {
      where += ` AND (name ILIKE $${idx} OR phone ILIKE $${idx})`;
      params.push(`%${search.trim()}%`);
      idx++;
    }

    const result = await pool.query(
      `SELECT id, name, phone, customer_total, total_payments,
              (customer_total - total_payments) as remaining_balance
       FROM customers ${where}
       ORDER BY (customer_total - total_payments) DESC, name ASC LIMIT $${idx} OFFSET $${idx + 1}`,
      [...params, limit, offset]
    );
    const countRes = await pool.query(`SELECT COUNT(*) as count, COALESCE(SUM(customer_total - total_payments), 0) as total_debt FROM customers ${where}`, params);
    return sendSuccess(res, {
      customers: result.rows,
      total: parseInt(countRes.rows[0].count, 10),
      total_debt: parseFloat(countRes.rows[0].total_debt)
    });
  } catch (err) { next(err); }
};

const getBranchPurchases = async (req, res, next) => {
  try {
    const { branchId } = req.params;
    const { page = 1, limit = 100, dateFrom, dateTo, search } = req.query;
    const { offset } = paginate(page, limit);
    let where = `WHERE p.branch_id=$1`;
    const params = [branchId];
    let idx = 2;
    if (dateFrom) { where += ` AND p.date >= $${idx++}`; params.push(dateFrom); }
    if (dateTo) { where += ` AND p.date <= $${idx++}`; params.push(dateTo); }
    if (search) {
      where += ` AND (p.product ILIKE $${idx} OR c.name ILIKE $${idx})`;
      params.push(`%${search.trim()}%`);
      idx++;
    }

    const result = await pool.query(
      `SELECT p.*, c.name as supplier_name, COALESCE(c.name, 'بدون مورد') as customer_name FROM purchases p
       LEFT JOIN customers c ON c.id = p.customer_id
       ${where} ORDER BY p.date DESC, p.id DESC LIMIT $${idx} OFFSET $${idx + 1}`,
      [...params, limit, offset]
    );
    const countRes = await pool.query(`SELECT COUNT(*) as count, COALESCE(SUM(p.total), 0) as total_amount FROM purchases p LEFT JOIN customers c ON c.id = p.customer_id ${where}`, params);
    return sendSuccess(res, {
      purchases: result.rows,
      total: parseInt(countRes.rows[0].count, 10),
      summary: { total_amount: parseFloat(countRes.rows[0].total_amount) }
    });
  } catch (err) { next(err); }
};

const getBranchExpenses = async (req, res, next) => {
  try {
    const { branchId } = req.params;
    const { page = 1, limit = 100, dateFrom, dateTo, search } = req.query;
    const { offset } = paginate(page, limit);
    let where = `WHERE branch_id=$1`;
    const params = [branchId];
    let idx = 2;
    if (dateFrom) { where += ` AND date >= $${idx++}`; params.push(dateFrom); }
    if (dateTo) { where += ` AND date <= $${idx++}`; params.push(dateTo); }
    if (search) {
      where += ` AND (description ILIKE $${idx} OR notes ILIKE $${idx})`;
      params.push(`%${search.trim()}%`);
      idx++;
    }

    const result = await pool.query(
      `SELECT * FROM expenses ${where} ORDER BY date DESC, id DESC LIMIT $${idx} OFFSET $${idx + 1}`,
      [...params, limit, offset]
    );
    const countRes = await pool.query(`SELECT COUNT(*) as count, COALESCE(SUM(amount), 0) as total_amount FROM expenses ${where}`, params);
    return sendSuccess(res, {
      expenses: result.rows,
      total: parseInt(countRes.rows[0].count, 10),
      summary: { total_amount: parseFloat(countRes.rows[0].total_amount) }
    });
  } catch (err) { next(err); }
};

const getBranchInventory = async (req, res, next) => {
  try {
    const { branchId } = req.params;
    const { search, available_only } = req.query;
    let where = `WHERE branch_id=$1`;
    const params = [branchId];
    let idx = 2;
    if (search) {
      where += ` AND (product ILIKE $${idx} OR company ILIKE $${idx})`;
      params.push(`%${search.trim()}%`);
      idx++;
    }
    if (available_only === 'true') {
      where += ` AND (weight_quantity - COALESCE(issued_quantity, 0)) > 0`;
    }

    const result = await pool.query(
      `SELECT *,
         COALESCE(weight_quantity - COALESCE(issued_quantity, 0), 0) as available_weight,
         COALESCE(count - COALESCE(issued_rolls, 0), 0) as available_rolls
       FROM inventory ${where} ORDER BY date DESC, id DESC`,
      params
    );

    const statsRes = await pool.query(
      `SELECT 
         COUNT(*) as total_items,
         COALESCE(SUM(weight_quantity), 0) as total_weight,
         COALESCE(SUM(weight_quantity - COALESCE(issued_quantity, 0)), 0) as total_available_weight,
         COALESCE(SUM(total), 0) as total_inventory_value
       FROM inventory ${where}`,
      params
    );

    return sendSuccess(res, {
      inventory: result.rows,
      summary: {
        total_items: parseInt(statsRes.rows[0].total_items, 10),
        total_weight: parseFloat(statsRes.rows[0].total_weight),
        total_available_weight: parseFloat(statsRes.rows[0].total_available_weight),
        total_inventory_value: parseFloat(statsRes.rows[0].total_inventory_value),
      }
    });
  } catch (err) { next(err); }
};

// ─── NEW MONITORING MODULES FOR BRANCH ───────────────────────────────────────

const getBranchColoring = async (req, res, next) => {
  try {
    const { branchId } = req.params;
    const { dateFrom, dateTo, search, status } = req.query;
    let where = `WHERE branch_id=$1`;
    const params = [branchId];
    let idx = 2;
    if (dateFrom) { where += ` AND date >= $${idx++}`; params.push(dateFrom); }
    if (dateTo) { where += ` AND date <= $${idx++}`; params.push(dateTo); }
    if (status) { where += ` AND status = $${idx++}`; params.push(status); }
    if (search) {
      where += ` AND (product ILIKE $${idx} OR colored_product ILIKE $${idx} OR order_number ILIKE $${idx} OR color ILIKE $${idx} OR coloring_company ILIKE $${idx})`;
      params.push(`%${search.trim()}%`);
      idx++;
    }

    const result = await pool.query(
      `SELECT * FROM coloring_orders ${where} ORDER BY date DESC, id DESC`,
      params
    );

    const summaryRes = await pool.query(
      `SELECT 
         COUNT(*) as count,
         COALESCE(SUM(issued_weight), 0) as total_issued_weight,
         COALESCE(SUM(returned_weight), 0) as total_returned_weight,
         COALESCE(SUM(weight_gain), 0) as total_gain,
         COALESCE(SUM(coloring_cost), 0) as total_cost
       FROM coloring_orders ${where}`,
      params
    );

    return sendSuccess(res, {
      coloring: result.rows,
      summary: {
        count: parseInt(summaryRes.rows[0].count, 10),
        total_issued_weight: parseFloat(summaryRes.rows[0].total_issued_weight),
        total_returned_weight: parseFloat(summaryRes.rows[0].total_returned_weight),
        total_gain: parseFloat(summaryRes.rows[0].total_gain),
        total_cost: parseFloat(summaryRes.rows[0].total_cost),
      }
    });
  } catch (err) { next(err); }
};

const getBranchCustody = async (req, res, next) => {
  try {
    const { branchId } = req.params;
    const { search, type, dateFrom, dateTo } = req.query;

    let where = `WHERE c.branch_id = $1`;
    const params = [branchId];
    let idx = 2;
    if (dateFrom) { where += ` AND c.date >= $${idx++}`; params.push(dateFrom); }
    if (dateTo) { where += ` AND c.date <= $${idx++}`; params.push(dateTo); }
    if (type) { where += ` AND c.type = $${idx++}`; params.push(type); }
    if (search) {
      where += ` AND (c.person_name ILIKE $${idx} OR c.phone ILIKE $${idx} OR c.receipt_number ILIKE $${idx} OR c.notes ILIKE $${idx})`;
      params.push(`%${search.trim()}%`);
      idx++;
    }

    const result = await pool.query(
      `SELECT c.*, pt.name as payment_type_name
       FROM custodies c
       LEFT JOIN payment_types pt ON pt.id = c.payment_type_id
       ${where}
       ORDER BY c.date DESC, c.id DESC`,
      params
    );

    const summaryRes = await pool.query(
      `SELECT 
         COUNT(*) as count,
         COALESCE(SUM(CASE WHEN c.type = 'disbursement' THEN c.amount ELSE 0 END), 0) as total_disbursed,
         COALESCE(SUM(CASE WHEN c.type = 'collection' THEN c.amount ELSE 0 END), 0) as total_collected
       FROM custodies c
       ${where}`,
      params
    );

    const totalDisbursed = parseFloat(summaryRes.rows[0].total_disbursed);
    const totalCollected = parseFloat(summaryRes.rows[0].total_collected);
    const totalRemaining = totalDisbursed - totalCollected;

    return sendSuccess(res, {
      custody: result.rows,
      summary: {
        count: parseInt(summaryRes.rows[0].count, 10),
        total_disbursed: totalDisbursed,
        total_collected: totalCollected,
        total_remaining: totalRemaining,
      }
    });
  } catch (err) { next(err); }
};

const getBranchTransfers = async (req, res, next) => {
  try {
    const { branchId } = req.params;
    const { type, status } = req.query;
    let where = `WHERE (t.from_branch_id = $1 OR t.to_branch_id = $1)`;
    const params = [branchId];
    let idx = 2;
    if (type) { where += ` AND t.type = $${idx++}`; params.push(type); }
    if (status) { where += ` AND t.status = $${idx++}`; params.push(status); }

    const result = await pool.query(
      `SELECT t.*, 
         fb.name as from_branch_name,
         tb.name as to_branch_name
       FROM transfers t
       LEFT JOIN branches fb ON fb.id = t.from_branch_id
       LEFT JOIN branches tb ON tb.id = t.to_branch_id
       ${where}
       ORDER BY t.created_at DESC`,
      params
    );

    return sendSuccess(res, { transfers: result.rows });
  } catch (err) { next(err); }
};

const getBranchSummary = async (req, res, next) => {
  try {
    const { branchId } = req.params;
    const { dateFrom, dateTo } = req.query;

    const bRes = await pool.query(`SELECT * FROM branches WHERE id = $1`, [branchId]);
    if (!bRes.rows.length) return sendError(res, 'الفرع غير موجود', 404);
    const branch = bRes.rows[0];

    if (branch.branch_type === 'factory') {
      const buildDate = (col) => {
        let w = '';
        if (dateFrom) w += ` AND ${col} >= $2`;
        if (dateTo) w += ` AND ${col} <= $${dateFrom ? 3 : 2}`;
        return w;
      };
      const fParams = [branchId, ...(dateFrom ? [dateFrom] : []), ...(dateTo ? [dateTo] : [])];

      const [fCustStats, fSupStats, fExtStats, fProdStats, fDieselStats, fWagesStats, fCustBal, invStats, expStats, treasuryStats] = await Promise.all([
        pool.query(`SELECT COUNT(*) AS count, COALESCE(SUM(sale_total), 0) AS total, COALESCE(SUM(paid_amount), 0) AS paid FROM factory_customer_transactions WHERE branch_id = $1 ${buildDate('date')}`, fParams),
        pool.query(`SELECT COUNT(*) AS count, COALESCE(SUM(total_amount), 0) AS total, COALESCE(SUM(paid_amount), 0) AS paid FROM factory_supplier_transactions WHERE branch_id = $1 ${buildDate('date')}`, fParams),
        pool.query(`SELECT COUNT(*) AS count, COALESCE(SUM(raw_sent_weight), 0) AS raw_sent, COALESCE(SUM(profiles_received_weight), 0) AS profiles_received, COALESCE(SUM(operation_total), 0) AS op_cost FROM factory_extrusion_transactions WHERE branch_id = $1 ${buildDate('date')}`, fParams),
        pool.query(`SELECT COUNT(*) AS count, COALESCE(SUM(total_input_weight), 0) AS in_w, COALESCE(SUM(ingots_output_weight), 0) AS out_w FROM factory_production_batches WHERE branch_id = $1 ${buildDate('date')}`, fParams),
        pool.query(`SELECT COALESCE(SUM(net_furnace_liters), 0) AS net_l, COALESCE(SUM(total_cost), 0) AS cost FROM factory_furnace_diesel WHERE branch_id = $1 ${buildDate('date')}`, fParams),
        pool.query(`SELECT COALESCE(SUM(total_wage), 0) AS wage, COALESCE(SUM(advance_amount), 0) AS adv FROM factory_furnace_wages WHERE branch_id = $1 ${buildDate('date')}`, fParams),
        pool.query(`
          WITH bal AS (
            SELECT fc.id, (fc.opening_balance + COALESCE(SUM(t.sale_total),0) - COALESCE(SUM(t.purchase_total),0) - COALESCE(SUM(t.paid_amount),0)) AS net
            FROM factory_customers fc LEFT JOIN factory_customer_transactions t ON t.customer_id = fc.id
            WHERE fc.branch_id = $1 AND fc.is_active = true GROUP BY fc.id
          )
          SELECT COUNT(*) AS count, COALESCE(SUM(GREATEST(0, net)), 0) AS total_debt, COALESCE(SUM(GREATEST(0, -net)), 0) AS total_credit FROM bal
        `, [branchId]),
        pool.query(`SELECT COUNT(*) as items_count, COALESCE(SUM(GREATEST(0, available_quantity)), 0) as total_avail_w, COALESCE(SUM(total), 0) as total_val FROM inventory WHERE branch_id = $1`, [branchId]),
        pool.query(`SELECT COUNT(*) as count, COALESCE(SUM(amount), 0) as total FROM expenses WHERE branch_id = $1 ${buildDate('date')}`, fParams),
        getCurrentTreasuryBalance(branchId),
      ]);

      const tSales = parseFloat(fCustStats.rows[0].total || 0);
      const tPur = parseFloat(fSupStats.rows[0].total || 0);
      const tExp = parseFloat(expStats.rows[0].total || 0);
      return sendSuccess(res, {
        branch,
        sales: { count: parseInt(fCustStats.rows[0].count, 10), total: tSales, paid: parseFloat(fCustStats.rows[0].paid || 0), remaining: Math.max(0, tSales - parseFloat(fCustStats.rows[0].paid || 0)) },
        purchases: { count: parseInt(fSupStats.rows[0].count, 10), total: tPur },
        expenses: { count: parseInt(expStats.rows[0].count, 10), total: tExp },
        treasury: { net: Number(treasuryStats.total || 0), channels: treasuryStats.channels },
        customers: { count: parseInt(fCustBal.rows[0].count, 10), total_debt: parseFloat(fCustBal.rows[0].total_debt || 0), total_credit: parseFloat(fCustBal.rows[0].total_credit || 0) },
        inventory: { items_count: parseInt(invStats.rows[0].items_count, 10), total_avail_weight: parseFloat(invStats.rows[0].total_avail_w || 0), total_value: parseFloat(invStats.rows[0].total_val || 0) },
        factory_production: {
          batches_count: parseInt(fProdStats.rows[0].count, 10),
          total_input_weight: parseFloat(fProdStats.rows[0].in_w || 0),
          total_ingots_output: parseFloat(fProdStats.rows[0].out_w || 0),
          diesel_liters: parseFloat(fDieselStats.rows[0].net_l || 0),
          diesel_cost: parseFloat(fDieselStats.rows[0].cost || 0),
          wages_total: parseFloat(fWagesStats.rows[0].wage || 0),
          extrusion_raw_sent: parseFloat(fExtStats.rows[0].raw_sent || 0),
          extrusion_profiles_received: parseFloat(fExtStats.rows[0].profiles_received || 0),
          extrusion_op_cost: parseFloat(fExtStats.rows[0].op_cost || 0),
        },
        net_profit_estimate: tSales - tPur - tExp,
      });
    }

    let sWhere = 'WHERE branch_id = $1';
    let pWhere = 'WHERE branch_id = $1';
    let eWhere = 'WHERE branch_id = $1';
    const params = [branchId];
    let idx = 2;
    if (dateFrom) {
      sWhere += ` AND date >= $${idx}`;
      pWhere += ` AND date >= $${idx}`;
      eWhere += ` AND date >= $${idx}`;
      params.push(dateFrom);
      idx++;
    }
    if (dateTo) {
      sWhere += ` AND date <= $${idx}`;
      pWhere += ` AND date <= $${idx}`;
      eWhere += ` AND date <= $${idx}`;
      params.push(dateTo);
      idx++;
    }

    const [salesStats, purStats, expStats, debtStats, invStats, treasuryStats] = await Promise.all([
      pool.query(`SELECT COUNT(*) as count, COALESCE(SUM(total), 0) as total, COALESCE(SUM(paid_amount), 0) as paid, COALESCE(SUM(remaining_balance), 0) as remaining FROM sales ${sWhere}`, params),
      pool.query(`SELECT COUNT(*) as count, COALESCE(SUM(total), 0) as total FROM purchases ${pWhere}`, params),
      pool.query(`SELECT COUNT(*) as count, COALESCE(SUM(amount), 0) as total FROM expenses ${eWhere}`, params),
      pool.query(`SELECT COUNT(*) as count, COALESCE(SUM(customer_total - total_payments), 0) as total_debt FROM customers WHERE branch_id = $1 AND is_active = true`, [branchId]),
      pool.query(`SELECT COUNT(*) as items_count, 
        COALESCE(SUM(CASE WHEN section_id IS NULL THEN GREATEST(0, weight_quantity - COALESCE(issued_quantity, 0)) ELSE 0 END), 0) +
        COALESCE((SELECT SUM(GREATEST(0, total_weight - issued_weight)) FROM inventory_sections WHERE branch_id = $1 AND is_active = true), 0) as total_avail_w, 
        COALESCE(SUM(total), 0) as total_val FROM inventory WHERE branch_id = $1`, [branchId]),
      getCurrentTreasuryBalance(branchId)
    ]);

    const totalSales = parseFloat(salesStats.rows[0].total);
    const totalPurchases = parseFloat(purStats.rows[0].total);
    const totalExpenses = parseFloat(expStats.rows[0].total);
    const netProfitEst = totalSales - totalPurchases - totalExpenses;

    return sendSuccess(res, {
      branch,
      sales: {
        count: parseInt(salesStats.rows[0].count, 10),
        total: totalSales,
        paid: parseFloat(salesStats.rows[0].paid),
        remaining: parseFloat(salesStats.rows[0].remaining),
      },
      purchases: {
        count: parseInt(purStats.rows[0].count, 10),
        total: totalPurchases,
      },
      expenses: {
        count: parseInt(expStats.rows[0].count, 10),
        total: totalExpenses,
      },
      treasury: {
        net: Number(treasuryStats.total || 0),
        channels: treasuryStats.channels,
      },
      customers: {
        count: parseInt(debtStats.rows[0].count, 10),
        total_debt: parseFloat(debtStats.rows[0].total_debt),
      },
      inventory: {
        items_count: parseInt(invStats.rows[0].items_count, 10),
        total_avail_weight: parseFloat(invStats.rows[0].total_avail_w),
        total_value: parseFloat(invStats.rows[0].total_val),
      },
      net_profit_estimate: netProfitEst,
    });
  } catch (err) { next(err); }
};

const getBranchFactoryDetails = async (req, res, next) => {
  try {
    const { branchId } = req.params;
    const { dateFrom, dateTo } = req.query;
    const buildDate = (col) => {
      let w = '';
      if (dateFrom) w += ` AND ${col} >= $2`;
      if (dateTo) w += ` AND ${col} <= $${dateFrom ? 3 : 2}`;
      return w;
    };
    const fParams = [branchId, ...(dateFrom ? [dateFrom] : []), ...(dateTo ? [dateTo] : [])];

    const [customers, suppliers, extrusion, batches, sales, purchases] = await Promise.all([
      pool.query(`
        SELECT fc.id, fc.customer_code, fc.name, fc.account_category, fc.opening_balance,
               COALESCE(SUM(t.sale_total),0) AS total_sales, COALESCE(SUM(t.purchase_total),0) AS total_purchases, COALESCE(SUM(t.paid_amount),0) AS total_paid,
               (fc.opening_balance + COALESCE(SUM(t.sale_total),0) - COALESCE(SUM(t.purchase_total),0) - COALESCE(SUM(t.paid_amount),0)) AS net_balance
        FROM factory_customers fc LEFT JOIN factory_customer_transactions t ON t.customer_id = fc.id
        WHERE fc.branch_id = $1 AND fc.is_active = true GROUP BY fc.id ORDER BY fc.name ASC
      `, [branchId]),
      pool.query(`
        SELECT fs.id, fs.supplier_code, fs.name, fs.opening_balance,
               COALESCE(SUM(t.total_amount),0) AS total_purchases, COALESCE(SUM(t.paid_amount),0) AS total_paid, COALESCE(SUM(t.adjustment_amount),0) AS total_adjustments,
               (fs.opening_balance + COALESCE(SUM(t.total_amount),0) - COALESCE(SUM(t.paid_amount),0) - COALESCE(SUM(t.adjustment_amount),0)) AS net_balance
        FROM factory_suppliers fs LEFT JOIN factory_supplier_transactions t ON t.supplier_id = fs.id
        WHERE fs.branch_id = $1 AND fs.is_active = true GROUP BY fs.id ORDER BY fs.name ASC
      `, [branchId]),
      pool.query(`
        SELECT es.id, es.name,
               (es.opening_weight_balance + COALESCE(SUM(t.raw_sent_weight),0) - COALESCE(SUM(t.profiles_received_weight),0)) AS remaining_weight,
               (es.opening_money_balance + COALESCE(SUM(t.operation_total),0) - COALESCE(SUM(t.sale_total),0) - COALESCE(SUM(t.paid_amount),0)) AS net_money_balance
        FROM factory_extrusion_suppliers es LEFT JOIN factory_extrusion_transactions t ON t.supplier_id = es.id
        WHERE es.branch_id = $1 AND es.is_active = true GROUP BY es.id ORDER BY es.name ASC
      `, [branchId]),
      pool.query(`SELECT id, batch_number, date, day_name, furnace_operator, total_input_weight, ingots_output_weight, expected_output_weight, variance_weight, actual_yield_pct FROM factory_production_batches WHERE branch_id = $1 ${buildDate('date')} ORDER BY date DESC, id DESC LIMIT 100`, fParams),
      pool.query(`SELECT * FROM factory_sales WHERE branch_id = $1 ${buildDate('date')} ORDER BY date DESC, id DESC LIMIT 100`, fParams),
      pool.query(`SELECT * FROM factory_purchases WHERE branch_id = $1 ${buildDate('date')} ORDER BY date DESC, id DESC LIMIT 100`, fParams),
    ]);

    return sendSuccess(res, {
      customers: customers.rows,
      suppliers: suppliers.rows,
      extrusion: extrusion.rows,
      batches: batches.rows,
      sales: sales.rows,
      purchases: purchases.rows,
    });
  } catch (err) { next(err); }
};

/**
 * GET /api/admin/branches/:branchId/treasury-breakdown
 * Live real-time breakdown directly from treasury module for a branch
 */
const getBranchTreasuryBreakdown = async (req, res, next) => {
  try {
    const { branchId } = req.params;
    const bRes = await pool.query(`SELECT id, name, code, COALESCE(branch_type, 'trading') AS branch_type FROM branches WHERE id = $1`, [branchId]);
    if (!bRes.rows.length) return sendError(res, 'الفرع غير موجود', 404);
    const breakdown = await getTreasuryDetailedBreakdown(branchId);
    return sendSuccess(res, {
      branch: bRes.rows[0],
      fetched_at: new Date().toISOString(),
      ...breakdown,
    });
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/admin/treasury-overview
 * Real-time cross-branch treasury breakdown across all branches and channels
 */
const getAdminTreasuryOverview = async (req, res, next) => {
  try {
    const bRes = await pool.query(`SELECT id, name, code, COALESCE(branch_type, 'trading') AS branch_type, is_active FROM branches ORDER BY id ASC`);
    const branchBreakdowns = await Promise.all(
      bRes.rows.map(async (b) => {
        const bd = await getTreasuryDetailedBreakdown(b.id);
        return { branch: b, ...bd };
      })
    );

    const aggChannels = { cash: 0, instapay: 0, wallet: 0, bank: 0 };
    const channelTotalsMap = new Map();

    for (const item of branchBreakdowns) {
      for (const cd of item.channel_details) {
        aggChannels[cd.key] = Number(((aggChannels[cd.key] || 0) + cd.balance).toFixed(2));
        if (!channelTotalsMap.has(cd.key)) {
          channelTotalsMap.set(cd.key, {
            key: cd.key,
            label: cd.label,
            balance: 0,
            inflows: { treasury: 0, transfers_in: 0, custody_in: 0, channel_transfers_in: 0, total: 0 },
            outflows: { expenses: 0, purchases: 0, transfers_out: 0, custody_out: 0, channel_transfers_out: 0, total: 0 },
          });
        }
        const t = channelTotalsMap.get(cd.key);
        t.balance = Number((t.balance + cd.balance).toFixed(2));
        for (const k of Object.keys(t.inflows)) t.inflows[k] = Number((t.inflows[k] + (cd.inflows[k] || 0)).toFixed(2));
        for (const k of Object.keys(t.outflows)) t.outflows[k] = Number((t.outflows[k] + (cd.outflows[k] || 0)).toFixed(2));
      }
    }

    const cash_balance = aggChannels.cash;
    const all_channels_total = Number(
      (aggChannels.cash + aggChannels.instapay + aggChannels.wallet + aggChannels.bank).toFixed(2)
    );

    return sendSuccess(res, {
      fetched_at: new Date().toISOString(),
      cash_balance,
      all_channels_total,
      channels: aggChannels,
      channel_details: Array.from(channelTotalsMap.values()),
      branches: branchBreakdowns.map((x) => ({
        branch: x.branch,
        cash_balance: x.cash_balance,
        all_channels_total: x.all_channels_total,
        channels: x.channels,
      })),
    });
  } catch (err) {
    next(err);
  }
};

module.exports = {
  getBranches, addBranch, updateBranch, deleteBranch,
  getUsers, addUser, updateUser, deleteUser,
  getAdminStats, getAdminTreasuryOverview,
  getBranchSales, getBranchTreasury, getBranchTreasuryBreakdown, getBranchCustomers,
  getBranchPurchases, getBranchExpenses, getBranchInventory,
  getBranchColoring, getBranchCustody, getBranchTransfers, getBranchSummary,
  getBranchFactoryDetails,
};
