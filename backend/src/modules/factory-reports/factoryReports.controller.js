const pool = require('../../config/db');
const { sendSuccess, sendError, getEffectiveBranchId } = require('../../utils/helpers');
const { getCurrentTreasuryBalance } = require('../treasury/treasury.controller');

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/**
 * GET /api/factory/reports/dashboard
 * Consolidated executive KPIs for the Factory branch dashboard
 */
const getFactoryDashboard = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req) || req.user?.branch_id;

    const [
      treasuryBal,
      expensesRes,
      custodyRes,
      transfersStatsRes,
      recentTransfersRes,
      inventoryRes,
      custRes,
      supRes,
      extRes,
      prodRes,
      dieselRes,
    ] = await Promise.all([
      getCurrentTreasuryBalance(branch_id),
      pool.query(
        `SELECT
           COALESCE(SUM(CASE WHEN date >= date_trunc('month', CURRENT_DATE) THEN amount ELSE 0 END), 0) AS month_expenses,
           COALESCE(SUM(amount), 0) AS total_expenses,
           COUNT(*) AS total_count
         FROM expenses WHERE branch_id = $1`,
        [branch_id]
      ),
      pool.query(
        `SELECT
           COALESCE(SUM(CASE WHEN type = 'disbursement' THEN amount ELSE 0 END), 0) AS total_disbursed,
           COALESCE(SUM(CASE WHEN type = 'collection' THEN amount ELSE 0 END), 0) AS total_collected,
           COALESCE(SUM(CASE WHEN type = 'disbursement' THEN amount ELSE -amount END), 0) AS net_outstanding,
           COUNT(DISTINCT LOWER(TRIM(person_name))) AS persons_count
         FROM custodies WHERE branch_id = $1`,
        [branch_id]
      ),
      pool.query(
        `SELECT
           COUNT(*) FILTER (WHERE to_branch_id = $1 AND status = 'pending') AS pending_incoming,
           COUNT(*) FILTER (WHERE from_branch_id = $1 AND status = 'pending') AS pending_outgoing,
           COUNT(*) FILTER (WHERE (from_branch_id = $1 OR to_branch_id = $1) AND status = 'completed') AS completed_count
         FROM transfers`,
        [branch_id]
      ),
      pool.query(
        `SELECT t.id, t.transfer_number, t.from_branch_id, fb.name AS from_branch_name,
                t.to_branch_id, tb.name AS to_branch_name, t.type, t.status, t.amount, t.channel, t.created_at
         FROM transfers t
         JOIN branches fb ON fb.id = t.from_branch_id
         JOIN branches tb ON tb.id = t.to_branch_id
         WHERE t.from_branch_id = $1 OR t.to_branch_id = $1
         ORDER BY t.created_at DESC LIMIT 6`,
        [branch_id]
      ),
      pool.query(
        `SELECT COUNT(*) AS items_count,
                COALESCE(SUM(GREATEST(0, available_quantity)), 0) AS total_available_weight,
                COALESCE(SUM(GREATEST(0, count - COALESCE(issued_rolls, 0))), 0) AS total_rolls
         FROM inventory WHERE branch_id = $1`,
        [branch_id]
      ),
      pool.query(
        `WITH bal AS (
           SELECT fc.id,
                  (fc.opening_balance + COALESCE(SUM(t.sale_total), 0) - COALESCE(SUM(t.purchase_total), 0) - COALESCE(SUM(t.paid_amount), 0)) AS net_bal
           FROM factory_customers fc
           LEFT JOIN factory_customer_transactions t ON t.customer_id = fc.id
           WHERE fc.branch_id = $1 AND fc.is_active = true
           GROUP BY fc.id
         )
         SELECT COUNT(*) AS count,
                COALESCE(SUM(GREATEST(0, net_bal)), 0) AS total_receivable,
                COALESCE(SUM(GREATEST(0, -net_bal)), 0) AS total_payable
         FROM bal`,
        [branch_id]
      ),
      pool.query(
        `WITH bal AS (
           SELECT fs.id,
                  (fs.opening_balance + COALESCE(SUM(t.total_amount), 0) - COALESCE(SUM(t.paid_amount), 0) - COALESCE(SUM(t.adjustment_amount), 0)) AS net_bal
           FROM factory_suppliers fs
           LEFT JOIN factory_supplier_transactions t ON t.supplier_id = fs.id
           WHERE fs.branch_id = $1 AND fs.is_active = true
           GROUP BY fs.id
         )
         SELECT COUNT(*) AS count,
                COALESCE(SUM(GREATEST(0, net_bal)), 0) AS total_payable,
                COALESCE(SUM(GREATEST(0, -net_bal)), 0) AS total_receivable
         FROM bal`,
        [branch_id]
      ),
      pool.query(
        `WITH bal AS (
           SELECT es.id,
                  (es.opening_weight_balance + COALESCE(SUM(t.raw_sent_weight), 0) - COALESCE(SUM(t.profiles_received_weight), 0)) AS rem_weight,
                  (es.opening_money_balance + COALESCE(SUM(t.operation_total), 0) - COALESCE(SUM(t.sale_total), 0) - COALESCE(SUM(t.paid_amount), 0)) AS net_money
           FROM factory_extrusion_suppliers es
           LEFT JOIN factory_extrusion_transactions t ON t.supplier_id = es.id
           WHERE es.branch_id = $1 AND es.is_active = true
           GROUP BY es.id
         )
         SELECT COUNT(*) AS count,
                COALESCE(SUM(rem_weight), 0) AS total_remaining_weight,
                COALESCE(SUM(GREATEST(0, net_money)), 0) AS total_payable,
                COALESCE(SUM(GREATEST(0, -net_money)), 0) AS total_receivable
         FROM bal`,
        [branch_id]
      ),
      pool.query(
        `SELECT COUNT(*) AS batches_count,
                COALESCE(SUM(total_input_weight), 0) AS total_input_weight,
                COALESCE(SUM(ingots_output_weight), 0) AS total_ingots_output,
                COALESCE(SUM(variance_weight), 0) AS total_variance
         FROM factory_production_batches WHERE branch_id = $1`,
        [branch_id]
      ),
      pool.query(
        `SELECT COALESCE(SUM(net_furnace_liters), 0) AS total_net_diesel,
                COALESCE(SUM(total_cost), 0) AS total_diesel_cost
         FROM factory_furnace_diesel WHERE branch_id = $1`,
        [branch_id]
      ),
    ]);

    const pRow = prodRes.rows[0] || {};
    const dRow = dieselRes.rows[0] || {};
    const pIn = num(pRow.total_input_weight);
    const pOut = num(pRow.total_ingots_output);
    const netDiesel = num(dRow.total_net_diesel);

    return sendSuccess(res, {
      treasury: {
        current_balance: num(treasuryBal.total),
        channels: treasuryBal.channels,
      },
      expenses: {
        month_expenses: num(expensesRes.rows[0]?.month_expenses),
        total_expenses: num(expensesRes.rows[0]?.total_expenses),
        total_count: parseInt(expensesRes.rows[0]?.total_count || 0, 10),
      },
      custody: {
        total_disbursed: num(custodyRes.rows[0]?.total_disbursed),
        total_collected: num(custodyRes.rows[0]?.total_collected),
        net_outstanding: num(custodyRes.rows[0]?.net_outstanding),
        persons_count: parseInt(custodyRes.rows[0]?.persons_count || 0, 10),
      },
      transfers: {
        pending_incoming: parseInt(transfersStatsRes.rows[0]?.pending_incoming || 0, 10),
        pending_outgoing: parseInt(transfersStatsRes.rows[0]?.pending_outgoing || 0, 10),
        completed_count: parseInt(transfersStatsRes.rows[0]?.completed_count || 0, 10),
        recent: recentTransfersRes.rows,
      },
      inventory: {
        items_count: parseInt(inventoryRes.rows[0]?.items_count || 0, 10),
        total_available_weight: num(inventoryRes.rows[0]?.total_available_weight),
        total_rolls: parseInt(inventoryRes.rows[0]?.total_rolls || 0, 10),
      },
      customers: {
        count: parseInt(custRes.rows[0]?.count || 0, 10),
        total_receivable: num(custRes.rows[0]?.total_receivable),
        total_payable: num(custRes.rows[0]?.total_payable),
      },
      suppliers: {
        count: parseInt(supRes.rows[0]?.count || 0, 10),
        total_payable: num(supRes.rows[0]?.total_payable),
        total_receivable: num(supRes.rows[0]?.total_receivable),
      },
      extrusion: {
        count: parseInt(extRes.rows[0]?.count || 0, 10),
        total_remaining_weight: num(extRes.rows[0]?.total_remaining_weight),
        total_payable: num(extRes.rows[0]?.total_payable),
        total_receivable: num(extRes.rows[0]?.total_receivable),
      },
      production: {
        batches_count: parseInt(pRow.batches_count || 0, 10),
        total_input_weight: pIn,
        total_ingots_output: pOut,
        total_variance: num(pRow.total_variance),
        avg_yield_pct: pIn > 0 ? Number(((pOut / pIn) * 100).toFixed(2)) : 0,
        total_net_diesel: netDiesel,
        total_diesel_cost: num(dRow.total_diesel_cost),
        liters_per_ton_input: pIn > 0 ? Number(((netDiesel / pIn) * 1000).toFixed(2)) : 0,
      },
    });
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/factory/reports/comprehensive?dateFrom=...&dateTo=...
 * Full period-filtered factory report covering Phases 1-4
 */
const getFactoryComprehensiveReport = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req) || req.user?.branch_id;
    const { dateFrom, dateTo } = req.query;

    const buildDateClause = (col, startIdx) => {
      const args = [];
      let sql = '';
      if (dateFrom) { sql += ` AND ${col} >= $${startIdx + args.length}`; args.push(dateFrom); }
      if (dateTo) { sql += ` AND ${col} <= $${startIdx + args.length}`; args.push(dateTo); }
      return { sql, args };
    };

    const dfCust = buildDateClause('t.date', 2);
    const dfSup = buildDateClause('t.date', 2);
    const dfExt = buildDateClause('t.date', 2);
    const dfProd = buildDateClause('date', 2);
    const dfExp = buildDateClause('date', 2);
    const dfTr = buildDateClause('date', 2);
    const dfCus = buildDateClause('date', 2);
    const dfTrf = buildDateClause('t.created_at::date', 2);

    const [
      custPeriodRes,
      custRowsRes,
      supPeriodRes,
      supRowsRes,
      extPeriodRes,
      extRowsRes,
      prodPeriodRes,
      wagesPeriodRes,
      dieselPeriodRes,
      invRowsRes,
      treasuryBal,
      trPeriodRes,
      expPeriodRes,
      cusPeriodRes,
      trfRowsRes,
    ] = await Promise.all([
      pool.query(
        `SELECT COUNT(*) AS tx_count,
                COALESCE(SUM(t.sale_net_weight), 0) AS sale_weight,
                COALESCE(SUM(t.sale_total), 0) AS sale_total,
                COALESCE(SUM(t.purchase_net_weight), 0) AS purchase_weight,
                COALESCE(SUM(t.purchase_total), 0) AS purchase_total,
                COALESCE(SUM(t.paid_amount), 0) AS paid_total
         FROM factory_customer_transactions t
         WHERE t.branch_id = $1 ${dfCust.sql}`,
        [branch_id, ...dfCust.args]
      ),
      pool.query(
        `SELECT fc.id, fc.customer_code, fc.name, fc.account_category, fc.opening_balance,
                COALESCE(SUM(t.sale_total), 0) AS total_sales,
                COALESCE(SUM(t.purchase_total), 0) AS total_purchases,
                COALESCE(SUM(t.paid_amount), 0) AS total_paid,
                (fc.opening_balance + COALESCE(SUM(t.sale_total), 0) - COALESCE(SUM(t.purchase_total), 0) - COALESCE(SUM(t.paid_amount), 0)) AS net_balance
         FROM factory_customers fc
         LEFT JOIN factory_customer_transactions t ON t.customer_id = fc.id
         WHERE fc.branch_id = $1 AND fc.is_active = true
         GROUP BY fc.id ORDER BY ABS(fc.opening_balance + COALESCE(SUM(t.sale_total), 0) - COALESCE(SUM(t.purchase_total), 0) - COALESCE(SUM(t.paid_amount), 0)) DESC`,
        [branch_id]
      ),
      pool.query(
        `SELECT COUNT(*) AS tx_count,
                COALESCE(SUM(t.net_weight), 0) AS net_weight,
                COALESCE(SUM(t.total_amount), 0) AS purchases_total,
                COALESCE(SUM(t.paid_amount), 0) AS paid_total,
                COALESCE(SUM(t.adjustment_amount), 0) AS adjustments_total
         FROM factory_supplier_transactions t
         WHERE t.branch_id = $1 ${dfSup.sql}`,
        [branch_id, ...dfSup.args]
      ),
      pool.query(
        `SELECT fs.id, fs.supplier_code, fs.name, fs.opening_balance,
                COALESCE(SUM(t.total_amount), 0) AS total_purchases,
                COALESCE(SUM(t.paid_amount), 0) AS total_paid,
                COALESCE(SUM(t.adjustment_amount), 0) AS total_adjustments,
                (fs.opening_balance + COALESCE(SUM(t.total_amount), 0) - COALESCE(SUM(t.paid_amount), 0) - COALESCE(SUM(t.adjustment_amount), 0)) AS net_balance
         FROM factory_suppliers fs
         LEFT JOIN factory_supplier_transactions t ON t.supplier_id = fs.id
         WHERE fs.branch_id = $1 AND fs.is_active = true
         GROUP BY fs.id ORDER BY ABS(fs.opening_balance + COALESCE(SUM(t.total_amount), 0) - COALESCE(SUM(t.paid_amount), 0) - COALESCE(SUM(t.adjustment_amount), 0)) DESC`,
        [branch_id]
      ),
      pool.query(
        `SELECT COUNT(*) AS tx_count,
                COALESCE(SUM(t.raw_sent_weight), 0) AS raw_sent,
                COALESCE(SUM(t.profiles_received_weight), 0) AS profiles_received,
                COALESCE(SUM(t.operation_total), 0) AS operation_cost,
                COALESCE(SUM(t.sale_total), 0) AS sales_total,
                COALESCE(SUM(t.paid_amount), 0) AS paid_total
         FROM factory_extrusion_transactions t
         WHERE t.branch_id = $1 ${dfExt.sql}`,
        [branch_id, ...dfExt.args]
      ),
      pool.query(
        `SELECT es.id, es.name, es.opening_weight_balance, es.opening_money_balance,
                (es.opening_weight_balance + COALESCE(SUM(t.raw_sent_weight), 0) - COALESCE(SUM(t.profiles_received_weight), 0)) AS remaining_weight,
                (es.opening_money_balance + COALESCE(SUM(t.operation_total), 0) - COALESCE(SUM(t.sale_total), 0) - COALESCE(SUM(t.paid_amount), 0)) AS net_money_balance
         FROM factory_extrusion_suppliers es
         LEFT JOIN factory_extrusion_transactions t ON t.supplier_id = es.id
         WHERE es.branch_id = $1 AND es.is_active = true
         GROUP BY es.id ORDER BY es.name ASC`,
        [branch_id]
      ),
      pool.query(
        `SELECT COUNT(*) AS batches_count,
                COALESCE(SUM(total_input_weight), 0) AS total_input_weight,
                COALESCE(SUM(ingots_output_weight), 0) AS total_ingots_output,
                COALESCE(SUM(expected_output_weight), 0) AS total_expected_output,
                COALESCE(SUM(variance_weight), 0) AS total_variance
         FROM factory_production_batches
         WHERE branch_id = $1 ${dfProd.sql}`,
        [branch_id, ...dfProd.args]
      ),
      pool.query(
        `SELECT COALESCE(SUM(production_qty), 0) AS production_qty,
                COALESCE(SUM(total_wage), 0) AS total_wage,
                COALESCE(SUM(advance_amount), 0) AS total_advances,
                COALESCE(SUM(net_due), 0) AS total_net_due
         FROM factory_furnace_wages
         WHERE branch_id = $1 ${dfProd.sql}`,
        [branch_id, ...dfProd.args]
      ),
      pool.query(
        `SELECT COALESCE(SUM(total_liters), 0) AS total_liters,
                COALESCE(SUM(clark_cars_liters), 0) AS clark_liters,
                COALESCE(SUM(net_furnace_liters), 0) AS net_furnace_liters,
                COALESCE(SUM(total_cost), 0) AS total_cost
         FROM factory_furnace_diesel
         WHERE branch_id = $1 ${dfProd.sql}`,
        [branch_id, ...dfProd.args]
      ),
      pool.query(
        `SELECT id, date, company, product, weight_quantity, issued_quantity, available_quantity, count, issued_rolls, notes
         FROM inventory WHERE branch_id = $1 ORDER BY available_quantity DESC, id DESC`,
        [branch_id]
      ),
      getCurrentTreasuryBalance(branch_id),
      pool.query(
        `SELECT COALESCE(SUM(amount), 0) AS inflows, COUNT(*) AS inflows_count
         FROM treasury WHERE branch_id = $1 ${dfTr.sql}`,
        [branch_id, ...dfTr.args]
      ),
      pool.query(
        `SELECT COALESCE(SUM(amount), 0) AS expenses_total, COUNT(*) AS expenses_count
         FROM expenses WHERE branch_id = $1 ${dfExp.sql}`,
        [branch_id, ...dfExp.args]
      ),
      pool.query(
        `SELECT COALESCE(SUM(CASE WHEN type = 'disbursement' THEN amount ELSE 0 END), 0) AS disbursed,
                COALESCE(SUM(CASE WHEN type = 'collection' THEN amount ELSE 0 END), 0) AS collected
         FROM custodies WHERE branch_id = $1 ${dfCus.sql}`,
        [branch_id, ...dfCus.args]
      ),
      pool.query(
        `SELECT t.id, t.transfer_number, t.type, t.status, t.amount, t.channel,
                fb.name AS from_branch_name, tb.name AS to_branch_name, t.from_branch_id, t.to_branch_id, t.created_at
         FROM transfers t
         JOIN branches fb ON fb.id = t.from_branch_id
         JOIN branches tb ON tb.id = t.to_branch_id
         WHERE (t.from_branch_id = $1 OR t.to_branch_id = $1) ${dfTrf.sql}
         ORDER BY t.created_at DESC LIMIT 100`,
        [branch_id, ...dfTrf.args]
      ),
    ]);

    const pSum = prodPeriodRes.rows[0] || {};
    const dSum = dieselPeriodRes.rows[0] || {};
    const pIn = num(pSum.total_input_weight);
    const pOut = num(pSum.total_ingots_output);
    const dNet = num(dSum.net_furnace_liters);

    return sendSuccess(res, {
      customers: {
        period: {
          tx_count: parseInt(custPeriodRes.rows[0]?.tx_count || 0, 10),
          sale_weight: num(custPeriodRes.rows[0]?.sale_weight),
          sale_total: num(custPeriodRes.rows[0]?.sale_total),
          purchase_weight: num(custPeriodRes.rows[0]?.purchase_weight),
          purchase_total: num(custPeriodRes.rows[0]?.purchase_total),
          paid_total: num(custPeriodRes.rows[0]?.paid_total),
        },
        balances: custRowsRes.rows.map((r) => ({ ...r, opening_balance: num(r.opening_balance), total_sales: num(r.total_sales), total_purchases: num(r.total_purchases), total_paid: num(r.total_paid), net_balance: num(r.net_balance) })),
      },
      suppliers: {
        period: {
          tx_count: parseInt(supPeriodRes.rows[0]?.tx_count || 0, 10),
          net_weight: num(supPeriodRes.rows[0]?.net_weight),
          purchases_total: num(supPeriodRes.rows[0]?.purchases_total),
          paid_total: num(supPeriodRes.rows[0]?.paid_total),
          adjustments_total: num(supPeriodRes.rows[0]?.adjustments_total),
        },
        balances: supRowsRes.rows.map((r) => ({ ...r, opening_balance: num(r.opening_balance), total_purchases: num(r.total_purchases), total_paid: num(r.total_paid), total_adjustments: num(r.total_adjustments), net_balance: num(r.net_balance) })),
      },
      extrusion: {
        period: {
          tx_count: parseInt(extPeriodRes.rows[0]?.tx_count || 0, 10),
          raw_sent: num(extPeriodRes.rows[0]?.raw_sent),
          profiles_received: num(extPeriodRes.rows[0]?.profiles_received),
          operation_cost: num(extPeriodRes.rows[0]?.operation_cost),
          sales_total: num(extPeriodRes.rows[0]?.sales_total),
          paid_total: num(extPeriodRes.rows[0]?.paid_total),
        },
        balances: extRowsRes.rows.map((r) => ({ ...r, remaining_weight: num(r.remaining_weight), net_money_balance: num(r.net_money_balance) })),
      },
      production: {
        batches_count: parseInt(pSum.batches_count || 0, 10),
        total_input_weight: pIn,
        total_ingots_output: pOut,
        total_expected_output: num(pSum.total_expected_output),
        total_variance: num(pSum.total_variance),
        avg_yield_pct: pIn > 0 ? Number(((pOut / pIn) * 100).toFixed(2)) : 0,
        wages: {
          production_qty: num(wagesPeriodRes.rows[0]?.production_qty),
          total_wage: num(wagesPeriodRes.rows[0]?.total_wage),
          total_advances: num(wagesPeriodRes.rows[0]?.total_advances),
          total_net_due: num(wagesPeriodRes.rows[0]?.total_net_due),
        },
        diesel: {
          total_liters: num(dSum.total_liters),
          clark_liters: num(dSum.clark_liters),
          net_furnace_liters: dNet,
          total_cost: num(dSum.total_cost),
          liters_per_ton_input: pIn > 0 ? Number(((dNet / pIn) * 1000).toFixed(2)) : 0,
        },
      },
      inventory: {
        items: invRowsRes.rows.map((r) => ({ ...r, weight_quantity: num(r.weight_quantity), issued_quantity: num(r.issued_quantity), available_quantity: num(r.available_quantity) })),
        total_available_weight: invRowsRes.rows.reduce((s, r) => s + Math.max(0, num(r.available_quantity)), 0),
      },
      financial: {
        treasury: { current_balance: num(treasuryBal.total), channels: treasuryBal.channels, period_inflows: num(trPeriodRes.rows[0]?.inflows), inflows_count: parseInt(trPeriodRes.rows[0]?.inflows_count || 0, 10) },
        expenses: { period_total: num(expPeriodRes.rows[0]?.expenses_total), count: parseInt(expPeriodRes.rows[0]?.expenses_count || 0, 10) },
        custody: { disbursed: num(cusPeriodRes.rows[0]?.disbursed), collected: num(cusPeriodRes.rows[0]?.collected), net: num(cusPeriodRes.rows[0]?.disbursed) - num(cusPeriodRes.rows[0]?.collected) },
      },
      transfers: trfRowsRes.rows,
    });
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/factory/reports/module
 * Unified filterable & chart-ready report endpoint for all Factory modules:
 * comprehensive | sales | purchases | customers | suppliers | extrusion |
 * production | inventory | treasury | expenses | custody | branch_transfers
 */
const getFactoryModuleReport = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req) || req.user?.branch_id;
    const {
      module: mod = 'comprehensive',
      startDate,
      endDate,
      search = '',
      partyType = 'all',
      partyKey = '',
      balanceType = 'all',
      category = 'all',
      channel = 'all',
      company = 'all',
      operator = 'all',
      custodyType = 'all',
      transferType = 'all',
      transferStatus = 'all',
      movementType = 'all',
    } = req.query;

    const cleanSearch = String(search || '').trim();
    const searchLike = cleanSearch ? `%${cleanSearch}%` : null;

    const addDateFilter = (col, params, conditions) => {
      if (startDate) {
        params.push(startDate);
        conditions.push(`${col} >= $${params.length}`);
      }
      if (endDate) {
        params.push(endDate);
        conditions.push(`${col} <= $${params.length}`);
      }
    };

    const filter_options = {
      parties: [],
      categories: [],
      channels: ['cash', 'wallet', 'instapay', 'bank'],
      companies: [],
      operators: [],
      items: [],
    };

    if (mod === 'comprehensive') {
      const dfCust = (() => {
        const args = [];
        let sql = '';
        if (startDate) { args.push(startDate); sql += ` AND t.date >= $${1 + args.length}`; }
        if (endDate) { args.push(endDate); sql += ` AND t.date <= $${1 + args.length}`; }
        return { sql, args };
      })();
      const dfPlain = (() => {
        const args = [];
        let sql = '';
        if (startDate) { args.push(startDate); sql += ` AND date >= $${1 + args.length}`; }
        if (endDate) { args.push(endDate); sql += ` AND date <= $${1 + args.length}`; }
        return { sql, args };
      })();
      const dfTrf = (() => {
        const args = [];
        let sql = '';
        if (startDate) { args.push(startDate); sql += ` AND t.created_at::date >= $${1 + args.length}`; }
        if (endDate) { args.push(endDate); sql += ` AND t.created_at::date <= $${1 + args.length}`; }
        return { sql, args };
      })();

      const [
        custPeriodRes,
        custBalancesRes,
        supPeriodRes,
        supBalancesRes,
        extPeriodRes,
        extBalancesRes,
        prodPeriodRes,
        wagesPeriodRes,
        dieselPeriodRes,
        invRes,
        treasuryBal,
        trPeriodRes,
        expPeriodRes,
        cusPeriodRes,
        trfRes,
        directSalesRes,
        directPurRes,
      ] = await Promise.all([
        pool.query(
          `SELECT COUNT(*) AS tx_count,
                  COALESCE(SUM(t.sale_net_weight), 0) AS sale_weight,
                  COALESCE(SUM(t.sale_total), 0) AS sale_total,
                  COALESCE(SUM(t.purchase_net_weight), 0) AS purchase_weight,
                  COALESCE(SUM(t.purchase_total), 0) AS purchase_total,
                  COALESCE(SUM(t.paid_amount), 0) AS paid_total
           FROM factory_customer_transactions t
           WHERE t.branch_id = $1 ${dfCust.sql}`,
          [branch_id, ...dfCust.args]
        ),
        pool.query(
          `SELECT fc.id, fc.name, fc.account_category,
                  (fc.opening_balance + COALESCE(SUM(t.sale_total), 0) - COALESCE(SUM(t.purchase_total), 0) - COALESCE(SUM(t.paid_amount), 0)) AS net_balance
           FROM factory_customers fc
           LEFT JOIN factory_customer_transactions t ON t.customer_id = fc.id
           WHERE fc.branch_id = $1 AND fc.is_active = true
           GROUP BY fc.id ORDER BY ABS(fc.opening_balance + COALESCE(SUM(t.sale_total), 0) - COALESCE(SUM(t.purchase_total), 0) - COALESCE(SUM(t.paid_amount), 0)) DESC`,
          [branch_id]
        ),
        pool.query(
          `SELECT COUNT(*) AS tx_count,
                  COALESCE(SUM(t.net_weight), 0) AS net_weight,
                  COALESCE(SUM(t.total_amount), 0) AS purchases_total,
                  COALESCE(SUM(t.paid_amount), 0) AS paid_total,
                  COALESCE(SUM(t.adjustment_amount), 0) AS adjustments_total
           FROM factory_supplier_transactions t
           WHERE t.branch_id = $1 ${dfCust.sql}`,
          [branch_id, ...dfCust.args]
        ),
        pool.query(
          `SELECT fs.id, fs.name,
                  (fs.opening_balance + COALESCE(SUM(t.total_amount), 0) - COALESCE(SUM(t.paid_amount), 0) - COALESCE(SUM(t.adjustment_amount), 0)) AS net_balance
           FROM factory_suppliers fs
           LEFT JOIN factory_supplier_transactions t ON t.supplier_id = fs.id
           WHERE fs.branch_id = $1 AND fs.is_active = true
           GROUP BY fs.id ORDER BY ABS(fs.opening_balance + COALESCE(SUM(t.total_amount), 0) - COALESCE(SUM(t.paid_amount), 0) - COALESCE(SUM(t.adjustment_amount), 0)) DESC`,
          [branch_id]
        ),
        pool.query(
          `SELECT COUNT(*) AS tx_count,
                  COALESCE(SUM(t.raw_sent_weight), 0) AS raw_sent,
                  COALESCE(SUM(t.profiles_received_weight), 0) AS profiles_received,
                  COALESCE(SUM(t.operation_total), 0) AS operation_cost,
                  COALESCE(SUM(t.sale_total), 0) AS sales_total,
                  COALESCE(SUM(t.paid_amount), 0) AS paid_total
           FROM factory_extrusion_transactions t
           WHERE t.branch_id = $1 ${dfCust.sql}`,
          [branch_id, ...dfCust.args]
        ),
        pool.query(
          `SELECT es.id, es.name,
                  (es.opening_weight_balance + COALESCE(SUM(t.raw_sent_weight), 0) - COALESCE(SUM(t.profiles_received_weight), 0)) AS remaining_weight,
                  (es.opening_money_balance + COALESCE(SUM(t.operation_total), 0) - COALESCE(SUM(t.sale_total), 0) - COALESCE(SUM(t.paid_amount), 0)) AS net_money_balance
           FROM factory_extrusion_suppliers es
           LEFT JOIN factory_extrusion_transactions t ON t.supplier_id = es.id
           WHERE es.branch_id = $1 AND es.is_active = true
           GROUP BY es.id`,
          [branch_id]
        ),
        pool.query(
          `SELECT COUNT(*) AS batches_count,
                  COALESCE(SUM(total_input_weight), 0) AS total_input_weight,
                  COALESCE(SUM(ingots_output_weight), 0) AS total_ingots_output,
                  COALESCE(SUM(expected_output_weight), 0) AS total_expected_output,
                  COALESCE(SUM(variance_weight), 0) AS total_variance
           FROM factory_production_batches
           WHERE branch_id = $1 ${dfPlain.sql}`,
          [branch_id, ...dfPlain.args]
        ),
        pool.query(
          `SELECT COALESCE(SUM(total_wage), 0) AS total_wage,
                  COALESCE(SUM(advance_amount), 0) AS total_advances,
                  COALESCE(SUM(net_due), 0) AS total_net_due
           FROM factory_furnace_wages
           WHERE branch_id = $1 ${dfPlain.sql}`,
          [branch_id, ...dfPlain.args]
        ),
        pool.query(
          `SELECT COALESCE(SUM(net_furnace_liters), 0) AS net_furnace_liters,
                  COALESCE(SUM(total_cost), 0) AS total_cost
           FROM factory_furnace_diesel
           WHERE branch_id = $1 ${dfPlain.sql}`,
          [branch_id, ...dfPlain.args]
        ),
        pool.query(
          `SELECT id, company, product, weight_quantity, issued_quantity, available_quantity
           FROM inventory WHERE branch_id = $1`,
          [branch_id]
        ),
        getCurrentTreasuryBalance(branch_id),
        pool.query(
          `SELECT COALESCE(SUM(amount), 0) AS inflows, COUNT(*) AS inflows_count
           FROM treasury WHERE branch_id = $1 ${dfPlain.sql}`,
          [branch_id, ...dfPlain.args]
        ),
        pool.query(
          `SELECT COALESCE(SUM(amount), 0) AS expenses_total, COUNT(*) AS expenses_count
           FROM expenses WHERE branch_id = $1 ${dfPlain.sql}`,
          [branch_id, ...dfPlain.args]
        ),
        pool.query(
          `SELECT COALESCE(SUM(CASE WHEN type = 'disbursement' THEN amount ELSE 0 END), 0) AS disbursed,
                  COALESCE(SUM(CASE WHEN type = 'collection' THEN amount ELSE 0 END), 0) AS collected
           FROM custodies WHERE branch_id = $1 ${dfPlain.sql}`,
          [branch_id, ...dfPlain.args]
        ),
        pool.query(
          `SELECT COUNT(*) AS count,
                  COALESCE(SUM(CASE WHEN t.type = 'monetary' AND t.status = 'completed' AND t.to_branch_id = $1 THEN t.amount ELSE 0 END), 0) AS monetary_in,
                  COALESCE(SUM(CASE WHEN t.type = 'monetary' AND t.status IN ('pending','completed') AND t.from_branch_id = $1 THEN t.amount ELSE 0 END), 0) AS monetary_out
           FROM transfers t
           WHERE (t.from_branch_id = $1 OR t.to_branch_id = $1) ${dfTrf.sql}`,
          [branch_id, ...dfTrf.args]
        ),
        pool.query(
          `SELECT COALESCE(SUM(CASE WHEN party_type <> 'customer' THEN total_amount ELSE 0 END), 0) AS extra_sales_total,
                  COALESCE(SUM(CASE WHEN party_type <> 'customer' THEN net_weight ELSE 0 END), 0) AS extra_sales_weight,
                  COALESCE(SUM(CASE WHEN party_type <> 'customer' THEN paid_amount ELSE 0 END), 0) AS extra_sales_paid,
                  COUNT(*) AS invoice_count
           FROM factory_sales WHERE branch_id = $1 ${dfPlain.sql}`,
          [branch_id, ...dfPlain.args]
        ),
        pool.query(
          `SELECT COALESCE(SUM(CASE WHEN party_type <> 'supplier' THEN total_amount ELSE 0 END), 0) AS extra_pur_total,
                  COALESCE(SUM(CASE WHEN party_type <> 'supplier' THEN net_weight ELSE 0 END), 0) AS extra_pur_weight,
                  COALESCE(SUM(CASE WHEN party_type <> 'supplier' THEN paid_amount ELSE 0 END), 0) AS extra_pur_paid,
                  COUNT(*) AS invoice_count
           FROM factory_purchases WHERE branch_id = $1 ${dfPlain.sql}`,
          [branch_id, ...dfPlain.args]
        ),
      ]);

      const cP = custPeriodRes.rows[0] || {};
      const sP = supPeriodRes.rows[0] || {};
      const eP = extPeriodRes.rows[0] || {};
      const pP = prodPeriodRes.rows[0] || {};
      const wP = wagesPeriodRes.rows[0] || {};
      const dP = dieselPeriodRes.rows[0] || {};
      const trP = trPeriodRes.rows[0] || {};
      const exP = expPeriodRes.rows[0] || {};
      const cuP = cusPeriodRes.rows[0] || {};
      const tfP = trfRes.rows[0] || {};
      const dsP = directSalesRes.rows[0] || {};
      const dpP = directPurRes.rows[0] || {};

      const totalSalesAmount = num(cP.sale_total) + num(dsP.extra_sales_total) + num(eP.sales_total);
      const totalSalesWeight = num(cP.sale_weight) + num(dsP.extra_sales_weight);
      const totalPurchasesAmount = num(sP.purchases_total) + num(dpP.extra_pur_total) + num(cP.purchase_total);
      const totalPurchasesWeight = num(sP.net_weight) + num(dpP.extra_pur_weight) + num(cP.purchase_weight);

      const custNetDebt = custBalancesRes.rows.reduce((s, r) => s + Math.max(0, num(r.net_balance)), 0);
      const custNetCredit = custBalancesRes.rows.reduce((s, r) => s + Math.max(0, -num(r.net_balance)), 0);
      const supNetPayable = supBalancesRes.rows.reduce((s, r) => s + Math.max(0, num(r.net_balance)), 0);
      const supNetAdvance = supBalancesRes.rows.reduce((s, r) => s + Math.max(0, -num(r.net_balance)), 0);
      const extWeightRem = extBalancesRes.rows.reduce((s, r) => s + num(r.remaining_weight), 0);
      const extMoneyNet = extBalancesRes.rows.reduce((s, r) => s + num(r.net_money_balance), 0);
      const invAvailable = invRes.rows.reduce((s, r) => s + Math.max(0, num(r.available_quantity)), 0);
      const pIn = num(pP.total_input_weight);
      const pOut = num(pP.total_ingots_output);

      const summary = {
        treasury_balance: num(treasuryBal.total),
        treasury_channels: treasuryBal.channels,
        treasury_inflows: num(trP.inflows),
        total_expenses: num(exP.expenses_total),
        expenses_count: parseInt(exP.expenses_count || 0, 10),
        total_sales: totalSalesAmount,
        total_sales_weight: totalSalesWeight,
        total_purchases: totalPurchasesAmount,
        total_purchases_weight: totalPurchasesWeight,
        customers_receivable: custNetDebt,
        customers_credit: custNetCredit,
        customers_paid: num(cP.paid_total) + num(dsP.extra_sales_paid),
        suppliers_payable: supNetPayable,
        suppliers_advance: supNetAdvance,
        suppliers_paid: num(sP.paid_total) + num(dpP.extra_pur_paid),
        extrusion_raw_sent: num(eP.raw_sent),
        extrusion_profiles_received: num(eP.profiles_received),
        extrusion_remaining_weight: extWeightRem,
        extrusion_operation_cost: num(eP.operation_cost),
        extrusion_money_net: extMoneyNet,
        production_batches: parseInt(pP.batches_count || 0, 10),
        production_input: pIn,
        production_output: pOut,
        production_yield_pct: pIn > 0 ? Number(((pOut / pIn) * 100).toFixed(2)) : 0,
        furnace_wages_due: num(wP.total_net_due),
        diesel_net_liters: num(dP.net_furnace_liters),
        diesel_cost: num(dP.total_cost),
        inventory_items: invRes.rows.length,
        inventory_available_weight: invAvailable,
        custody_disbursed: num(cuP.disbursed),
        custody_collected: num(cuP.collected),
        custody_net: num(cuP.disbursed) - num(cuP.collected),
        transfers_count: parseInt(tfP.count || 0, 10),
        transfers_monetary_in: num(tfP.monetary_in),
        transfers_monetary_out: num(tfP.monetary_out),
      };

      const rows = [
        { section: 'المبيعات والمقبوضات (العملاء + فواتير البيع)', metric: `${summary.total_sales_weight.toFixed(2)} كجم`, value: summary.total_sales, details: `تحصيل الفترة: ${summary.customers_paid.toLocaleString('en-US')} ج.م` },
        { section: 'المشتريات وتوريدات الخامات', metric: `${summary.total_purchases_weight.toFixed(2)} كجم`, value: summary.total_purchases, details: `مدفوع للموردين: ${summary.suppliers_paid.toLocaleString('en-US')} ج.م` },
        { section: 'التشغيل والسبك (القوالب والأفران)', metric: `${summary.production_batches} تشغيلة (${summary.production_yield_pct}%)`, value: summary.furnace_wages_due + summary.diesel_cost, details: `مدخلات: ${summary.production_input.toFixed(1)} كجم | مخرجات: ${summary.production_output.toFixed(1)} كجم` },
        { section: 'تشغيل القطاعات (المكابس)', metric: `${summary.extrusion_remaining_weight.toFixed(2)} كجم رصيد بالمكبس`, value: summary.extrusion_operation_cost, details: `خام مرسل: ${summary.extrusion_raw_sent.toFixed(1)} كجم | مستلم: ${summary.extrusion_profiles_received.toFixed(1)} كجم` },
        { section: 'المخزن والخامات المتاحة', metric: `${summary.inventory_items} صنف`, value: summary.inventory_available_weight, details: `متاح بالمخزن: ${summary.inventory_available_weight.toFixed(2)} كجم` },
        { section: 'الخزينة والمصروفات', metric: `${summary.expenses_count} مصروف`, value: summary.treasury_balance, details: `إيداعات الفترة: ${summary.treasury_inflows.toLocaleString('en-US')} | مصروفات: ${summary.total_expenses.toLocaleString('en-US')} ج.م` },
        { section: 'العهد النقدية', metric: `صافي: ${summary.custody_net.toLocaleString('en-US')} ج.م`, value: summary.custody_disbursed, details: `صرف: ${summary.custody_disbursed.toLocaleString('en-US')} | استرداد: ${summary.custody_collected.toLocaleString('en-US')} ج.م` },
        { section: 'التحويلات بين الفروع', metric: `${summary.transfers_count} تحويل`, value: summary.transfers_monetary_in - summary.transfers_monetary_out, details: `وارد نقدي: ${summary.transfers_monetary_in.toLocaleString('en-US')} | صادر: ${summary.transfers_monetary_out.toLocaleString('en-US')} ج.م` },
      ];

      const charts = {
        overviewBar: [
          { name: 'المبيعات', value: summary.total_sales },
          { name: 'المشتريات', value: summary.total_purchases },
          { name: 'إيداعات الخزينة', value: summary.treasury_inflows },
          { name: 'المصروفات', value: summary.total_expenses },
          { name: 'أجور وسولار', value: summary.furnace_wages_due + summary.diesel_cost },
          { name: 'تكلفة المكابس', value: summary.extrusion_operation_cost },
        ],
        channelsPie: [
          { name: 'النقدي', value: Math.max(0, num(treasuryBal.channels?.cash)) },
          { name: 'فودافون كاش', value: Math.max(0, num(treasuryBal.channels?.wallet)) },
          { name: 'إنستا باي', value: Math.max(0, num(treasuryBal.channels?.instapay)) },
          { name: 'الحساب البنكي', value: Math.max(0, num(treasuryBal.channels?.bank)) },
        ].filter((x) => x.value > 0),
        balancesBar: [
          { name: 'مديونية العملاء', value: custNetDebt },
          { name: 'مستحقات الموردين', value: supNetPayable },
          { name: 'مستحقات المكابس', value: Math.max(0, extMoneyNet) },
          { name: 'رصيد العهد', value: Math.max(0, summary.custody_net) },
        ],
      };

      return sendSuccess(res, { module: mod, summary, rows, charts, filter_options });
    }

    if (mod === 'sales') {
      const pA = [branch_id];
      const condA = ['t.branch_id = $1', '(COALESCE(t.sale_total, 0) > 0 OR COALESCE(t.sale_net_weight, 0) > 0)'];
      addDateFilter('t.date', pA, condA);
      if (partyType !== 'all' && partyType !== 'customer') condA.push('1 = 0');
      if (partyKey) { pA.push(partyKey); condA.push(`('customer:' || fc.id::text) = $${pA.length}`); }
      if (channel !== 'all') { pA.push(channel); condA.push(`COALESCE(t.payment_channel, 'cash') = $${pA.length}`); }
      if (searchLike) {
        pA.push(searchLike);
        const idx = pA.length;
        condA.push(`(fc.name ILIKE $${idx} OR t.item_name ILIKE $${idx} OR COALESCE(t.reference_number,'') ILIKE $${idx} OR COALESCE(t.notes,'') ILIKE $${idx})`);
      }

      const pB = [branch_id];
      const condB = ['s.branch_id = $1', "s.party_type <> 'customer'"];
      addDateFilter('s.date', pB, condB);
      if (partyType !== 'all') { pB.push(partyType); condB.push(`s.party_type = $${pB.length}`); }
      if (partyKey) { pB.push(partyKey); condB.push(`(s.party_type || ':' || s.party_id::text) = $${pB.length}`); }
      if (channel !== 'all') { pB.push(channel); condB.push(`COALESCE(s.payment_channel, 'cash') = $${pB.length}`); }
      if (company !== 'all') { pB.push(company); condB.push(`COALESCE(s.company, '') = $${pB.length}`); }
      if (searchLike) {
        pB.push(searchLike);
        const idx = pB.length;
        condB.push(`(s.party_name ILIKE $${idx} OR s.item_name ILIKE $${idx} OR s.invoice_number ILIKE $${idx} OR COALESCE(s.notes,'') ILIKE $${idx})`);
      }

      const [resA, resB, optParties] = await Promise.all([
        pool.query(
          `SELECT t.id, t.date, 'حساب عميل' AS source_label,
                  ('customer:' || fc.id::text) AS party_key, 'customer' AS party_type, fc.name AS party_name,
                  COALESCE(t.reference_number, 'TRX-' || t.id) AS invoice_number,
                  t.item_name, '' AS company,
                  COALESCE(t.sale_net_weight, 0) AS net_weight,
                  COALESCE(t.sale_price, 0) AS unit_price,
                  COALESCE(t.allowed_discount, 0) AS allowed_discount,
                  COALESCE(t.sale_total, 0) AS total_amount,
                  COALESCE(t.paid_amount, 0) AS paid_amount,
                  COALESCE(t.payment_channel, 'cash') AS payment_channel,
                  COALESCE(t.notes, t.description, '') AS notes
           FROM factory_customer_transactions t
           JOIN factory_customers fc ON fc.id = t.customer_id
           WHERE ${condA.join(' AND ')}
           ORDER BY t.date DESC, t.id DESC LIMIT 400`,
          pA
        ),
        pool.query(
          `SELECT s.id, s.date, 'فاتورة بيع' AS source_label,
                  (s.party_type || ':' || s.party_id::text) AS party_key, s.party_type, s.party_name,
                  s.invoice_number, s.item_name, COALESCE(s.company, '') AS company,
                  COALESCE(s.net_weight, 0) AS net_weight,
                  COALESCE(s.unit_price, 0) AS unit_price,
                  COALESCE(s.allowed_discount, 0) AS allowed_discount,
                  COALESCE(s.total_amount, 0) AS total_amount,
                  COALESCE(s.paid_amount, 0) AS paid_amount,
                  COALESCE(s.payment_channel, 'cash') AS payment_channel,
                  COALESCE(s.notes, '') AS notes
           FROM factory_sales s
           WHERE ${condB.join(' AND ')}
           ORDER BY s.date DESC, s.id DESC LIMIT 400`,
          pB
        ),
        pool.query(
          `SELECT ('customer:' || id::text) AS key, name || ' (عميل)' AS label FROM factory_customers WHERE branch_id = $1 AND is_active = true
           UNION ALL
           SELECT ('supplier:' || id::text) AS key, name || ' (مورد)' AS label FROM factory_suppliers WHERE branch_id = $1 AND is_active = true
           UNION ALL
           SELECT ('extrusion:' || id::text) AS key, name || ' (مكبس)' AS label FROM factory_extrusion_suppliers WHERE branch_id = $1 AND is_active = true`,
          [branch_id]
        ),
      ]);

      const rows = [...resB.rows, ...resA.rows]
        .map((r) => ({
          ...r,
          net_weight: num(r.net_weight),
          unit_price: num(r.unit_price),
          allowed_discount: num(r.allowed_discount),
          total_amount: num(r.total_amount),
          paid_amount: num(r.paid_amount),
          remaining_amount: num(r.total_amount) - num(r.paid_amount),
        }))
        .sort((a, b) => String(b.date).localeCompare(String(a.date)) || b.id - a.id);

      const summary = {
        count: rows.length,
        total_weight: rows.reduce((s, r) => s + r.net_weight, 0),
        total_amount: rows.reduce((s, r) => s + r.total_amount, 0),
        total_paid: rows.reduce((s, r) => s + r.paid_amount, 0),
        total_remaining: rows.reduce((s, r) => s + (r.total_amount - r.paid_amount), 0),
        avg_price_per_kg: 0,
      };
      summary.avg_price_per_kg = summary.total_weight > 0 ? Number((summary.total_amount / summary.total_weight).toFixed(2)) : 0;

      const byParty = {};
      const byItem = {};
      const byDate = {};
      rows.forEach((r) => {
        const p = r.party_name || 'غير محدد';
        byParty[p] = (byParty[p] || 0) + r.total_amount;
        const it = r.item_name || 'عام';
        byItem[it] = (byItem[it] || 0) + r.net_weight;
        const dt = String(r.date).slice(0, 10);
        byDate[dt] = (byDate[dt] || 0) + r.total_amount;
      });

      const charts = {
        topPartiesBar: Object.entries(byParty).map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value).slice(0, 8),
        itemsPie: Object.entries(byItem).map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value).slice(0, 7),
        dailyTrend: Object.entries(byDate).sort((a, b) => a[0].localeCompare(b[0])).map(([date, value]) => ({ date, value })),
      };
      filter_options.parties = optParties.rows;
      return sendSuccess(res, { module: mod, summary, rows, charts, filter_options });
    }

    if (mod === 'purchases') {
      const pA = [branch_id];
      const condA = ['t.branch_id = $1', '(COALESCE(t.total_amount, 0) > 0 OR COALESCE(t.net_weight, 0) > 0)'];
      addDateFilter('t.date', pA, condA);
      if (partyType !== 'all' && partyType !== 'supplier') condA.push('1 = 0');
      if (partyKey) { pA.push(partyKey); condA.push(`('supplier:' || fs.id::text) = $${pA.length}`); }
      if (channel !== 'all') { pA.push(channel); condA.push(`COALESCE(t.payment_method, 'cash') = $${pA.length}`); }
      if (searchLike) {
        pA.push(searchLike);
        const idx = pA.length;
        condA.push(`(fs.name ILIKE $${idx} OR t.item_name ILIKE $${idx} OR COALESCE(t.scale_ticket_number,'') ILIKE $${idx} OR COALESCE(t.notes,'') ILIKE $${idx})`);
      }

      const pB = [branch_id];
      const condB = ['p.branch_id = $1', "p.party_type <> 'supplier'"];
      addDateFilter('p.date', pB, condB);
      if (partyType !== 'all') { pB.push(partyType); condB.push(`p.party_type = $${pB.length}`); }
      if (partyKey) { pB.push(partyKey); condB.push(`(p.party_type || ':' || p.party_id::text) = $${pB.length}`); }
      if (channel !== 'all') { pB.push(channel); condB.push(`COALESCE(p.payment_method, 'cash') = $${pB.length}`); }
      if (searchLike) {
        pB.push(searchLike);
        const idx = pB.length;
        condB.push(`(p.party_name ILIKE $${idx} OR p.item_name ILIKE $${idx} OR p.invoice_number ILIKE $${idx} OR COALESCE(p.notes,'') ILIKE $${idx})`);
      }

      const [resA, resB, optParties] = await Promise.all([
        pool.query(
          `SELECT t.id, t.date, 'توريد مورد' AS source_label,
                  ('supplier:' || fs.id::text) AS party_key, 'supplier' AS party_type, fs.name AS party_name,
                  COALESCE(NULLIF(t.scale_ticket_number,''), 'SUP-' || t.id) AS invoice_number,
                  t.item_name,
                  COALESCE(t.net_weight, 0) AS net_weight,
                  COALESCE(t.unit_price, 0) AS unit_price,
                  COALESCE(t.total_amount, 0) AS total_amount,
                  COALESCE(t.paid_amount, 0) AS paid_amount,
                  COALESCE(t.payment_method, 'cash') AS payment_method,
                  COALESCE(t.notes, '') AS notes
           FROM factory_supplier_transactions t
           JOIN factory_suppliers fs ON fs.id = t.supplier_id
           WHERE ${condA.join(' AND ')}
           ORDER BY t.date DESC, t.id DESC LIMIT 400`,
          pA
        ),
        pool.query(
          `SELECT p.id, p.date, 'فاتورة شراء' AS source_label,
                  (p.party_type || ':' || p.party_id::text) AS party_key, p.party_type, p.party_name,
                  p.invoice_number, p.item_name,
                  COALESCE(p.net_weight, 0) AS net_weight,
                  COALESCE(p.unit_price, 0) AS unit_price,
                  COALESCE(p.total_amount, 0) AS total_amount,
                  COALESCE(p.paid_amount, 0) AS paid_amount,
                  COALESCE(p.payment_method, 'cash') AS payment_method,
                  COALESCE(p.notes, '') AS notes
           FROM factory_purchases p
           WHERE ${condB.join(' AND ')}
           ORDER BY p.date DESC, p.id DESC LIMIT 400`,
          pB
        ),
        pool.query(
          `SELECT ('supplier:' || id::text) AS key, name || ' (مورد)' AS label FROM factory_suppliers WHERE branch_id = $1 AND is_active = true
           UNION ALL
           SELECT ('customer:' || id::text) AS key, name || ' (عميل)' AS label FROM factory_customers WHERE branch_id = $1 AND is_active = true
           UNION ALL
           SELECT ('extrusion:' || id::text) AS key, name || ' (مكبس)' AS label FROM factory_extrusion_suppliers WHERE branch_id = $1 AND is_active = true`,
          [branch_id]
        ),
      ]);

      const rows = [...resB.rows, ...resA.rows]
        .map((r) => ({
          ...r,
          net_weight: num(r.net_weight),
          unit_price: num(r.unit_price),
          total_amount: num(r.total_amount),
          paid_amount: num(r.paid_amount),
          remaining_amount: num(r.total_amount) - num(r.paid_amount),
        }))
        .sort((a, b) => String(b.date).localeCompare(String(a.date)) || b.id - a.id);

      const summary = {
        count: rows.length,
        total_weight: rows.reduce((s, r) => s + r.net_weight, 0),
        total_amount: rows.reduce((s, r) => s + r.total_amount, 0),
        total_paid: rows.reduce((s, r) => s + r.paid_amount, 0),
        total_remaining: rows.reduce((s, r) => s + (r.total_amount - r.paid_amount), 0),
      };

      const byParty = {};
      const byItem = {};
      const byDate = {};
      rows.forEach((r) => {
        const p = r.party_name || 'غير محدد';
        byParty[p] = (byParty[p] || 0) + r.total_amount;
        const it = r.item_name || 'خامات';
        byItem[it] = (byItem[it] || 0) + r.net_weight;
        const dt = String(r.date).slice(0, 10);
        byDate[dt] = (byDate[dt] || 0) + r.total_amount;
      });

      const charts = {
        topPartiesBar: Object.entries(byParty).map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value).slice(0, 8),
        itemsPie: Object.entries(byItem).map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value).slice(0, 7),
        dailyTrend: Object.entries(byDate).sort((a, b) => a[0].localeCompare(b[0])).map(([date, value]) => ({ date, value })),
      };
      filter_options.parties = optParties.rows;
      return sendSuccess(res, { module: mod, summary, rows, charts, filter_options });
    }

    if (mod === 'customers') {
      const params = [branch_id];
      let dateJoin = '';
      if (startDate) { params.push(startDate); dateJoin += ` AND t.date >= $${params.length}`; }
      if (endDate) { params.push(endDate); dateJoin += ` AND t.date <= $${params.length}`; }

      const cond = ['fc.branch_id = $1', 'fc.is_active = true'];
      if (category !== 'all') { params.push(category); cond.push(`fc.account_category = $${params.length}`); }
      if (searchLike) { params.push(searchLike); cond.push(`(fc.name ILIKE $${params.length} OR fc.customer_code ILIKE $${params.length} OR fc.phone ILIKE $${params.length})`); }

      const resQ = await pool.query(
        `SELECT fc.id, fc.customer_code, fc.name, fc.phone, fc.account_category, fc.opening_balance,
                COUNT(t.id) AS tx_count,
                COALESCE(SUM(t.sale_net_weight), 0) AS sale_weight,
                COALESCE(SUM(t.sale_total), 0) AS period_sales,
                COALESCE(SUM(t.purchase_net_weight), 0) AS purchase_weight,
                COALESCE(SUM(t.purchase_total), 0) AS period_purchases,
                COALESCE(SUM(t.paid_amount), 0) AS period_paid,
                (fc.opening_balance
                 + COALESCE((SELECT SUM(sale_total - purchase_total - paid_amount) FROM factory_customer_transactions WHERE customer_id = fc.id), 0)
                ) AS current_balance
         FROM factory_customers fc
         LEFT JOIN factory_customer_transactions t ON t.customer_id = fc.id ${dateJoin}
         WHERE ${cond.join(' AND ')}
         GROUP BY fc.id
         ORDER BY ABS(fc.opening_balance + COALESCE((SELECT SUM(sale_total - purchase_total - paid_amount) FROM factory_customer_transactions WHERE customer_id = fc.id), 0)) DESC`,
        params
      );

      let rows = resQ.rows.map((r) => ({
        ...r,
        opening_balance: num(r.opening_balance),
        tx_count: parseInt(r.tx_count || 0, 10),
        sale_weight: num(r.sale_weight),
        period_sales: num(r.period_sales),
        purchase_weight: num(r.purchase_weight),
        period_purchases: num(r.period_purchases),
        period_paid: num(r.period_paid),
        current_balance: num(r.current_balance),
      }));

      if (balanceType === 'debtors') rows = rows.filter((r) => r.current_balance > 0.01);
      else if (balanceType === 'creditors') rows = rows.filter((r) => r.current_balance < -0.01);
      else if (balanceType === 'settled') rows = rows.filter((r) => Math.abs(r.current_balance) <= 0.01);

      const summary = {
        customers_count: rows.length,
        total_sales: rows.reduce((s, r) => s + r.period_sales, 0),
        total_purchases: rows.reduce((s, r) => s + r.period_purchases, 0),
        total_paid: rows.reduce((s, r) => s + r.period_paid, 0),
        total_receivable: rows.reduce((s, r) => s + Math.max(0, r.current_balance), 0),
        total_credit: rows.reduce((s, r) => s + Math.max(0, -r.current_balance), 0),
        net_balance: rows.reduce((s, r) => s + r.current_balance, 0),
      };

      const charts = {
        topDebtorsBar: rows.filter((r) => r.current_balance > 0).slice(0, 8).map((r) => ({ name: r.name, value: r.current_balance })),
        categoryPie: [
          { name: 'قطاعات', value: rows.filter((r) => r.account_category === 'sections').length },
          { name: 'إدارة', value: rows.filter((r) => r.account_category === 'management').length },
          { name: 'مشترك', value: rows.filter((r) => r.account_category === 'both').length },
        ].filter((x) => x.value > 0),
      };
      filter_options.categories = [
        { key: 'sections', label: 'حساب قطاعات' },
        { key: 'management', label: 'حساب إدارة' },
        { key: 'both', label: 'حساب مشترك' },
      ];
      return sendSuccess(res, { module: mod, summary, rows, charts, filter_options });
    }

    if (mod === 'suppliers') {
      const params = [branch_id];
      let dateJoin = '';
      if (startDate) { params.push(startDate); dateJoin += ` AND t.date >= $${params.length}`; }
      if (endDate) { params.push(endDate); dateJoin += ` AND t.date <= $${params.length}`; }
      const cond = ['fs.branch_id = $1', 'fs.is_active = true'];
      if (searchLike) { params.push(searchLike); cond.push(`(fs.name ILIKE $${params.length} OR fs.supplier_code ILIKE $${params.length})`); }

      const pScales = [branch_id];
      const condScales = ['branch_id = $1'];
      addDateFilter('date', pScales, condScales);
      if (searchLike) { pScales.push(searchLike); condScales.push(`(supplier_name ILIKE $${pScales.length} OR item_name ILIKE $${pScales.length})`); }

      const pFreights = [branch_id];
      const condFreights = ['branch_id = $1'];
      addDateFilter('date', pFreights, condFreights);
      if (searchLike) { pFreights.push(searchLike); condFreights.push(`(supplier_name ILIKE $${pFreights.length} OR material_source ILIKE $${pFreights.length})`); }

      const [resQ, scalesRes, freightsRes] = await Promise.all([
        pool.query(
          `SELECT fs.id, fs.supplier_code, fs.name, fs.phone, fs.opening_balance,
                  COUNT(t.id) AS tx_count,
                  COALESCE(SUM(t.net_weight), 0) AS net_weight,
                  COALESCE(SUM(t.total_amount), 0) AS period_purchases,
                  COALESCE(SUM(t.paid_amount), 0) AS period_paid,
                  COALESCE(SUM(t.adjustment_amount), 0) AS period_adjustments,
                  (fs.opening_balance
                   + COALESCE((SELECT SUM(total_amount - paid_amount - adjustment_amount) FROM factory_supplier_transactions WHERE supplier_id = fs.id), 0)
                  ) AS current_balance
           FROM factory_suppliers fs
           LEFT JOIN factory_supplier_transactions t ON t.supplier_id = fs.id ${dateJoin}
           WHERE ${cond.join(' AND ')}
           GROUP BY fs.id
           ORDER BY ABS(fs.opening_balance + COALESCE((SELECT SUM(total_amount - paid_amount - adjustment_amount) FROM factory_supplier_transactions WHERE supplier_id = fs.id), 0)) DESC`,
          params
        ),
        pool.query(
          `SELECT COUNT(*) AS count,
                  COALESCE(SUM(supplier_net_weight), 0) AS supplier_weight,
                  COALESCE(SUM(salsabeel_weight), 0) AS salsabeel_weight,
                  COALESCE(SUM(weight_diff), 0) AS weight_diff,
                  COALESCE(SUM(total_amount), 0) AS scales_total
           FROM factory_supplier_scales WHERE ${condScales.join(' AND ')}`,
          pScales
        ),
        pool.query(
          `SELECT COUNT(*) AS count,
                  COALESCE(SUM(cars_count), 0) AS cars_count,
                  COALESCE(SUM(total_freight), 0) AS total_freight,
                  COALESCE(SUM(paid_amount), 0) AS paid_freight
           FROM factory_car_freights WHERE ${condFreights.join(' AND ')}`,
          pFreights
        ),
      ]);

      let rows = resQ.rows.map((r) => ({
        ...r,
        opening_balance: num(r.opening_balance),
        tx_count: parseInt(r.tx_count || 0, 10),
        net_weight: num(r.net_weight),
        period_purchases: num(r.period_purchases),
        period_paid: num(r.period_paid),
        period_adjustments: num(r.period_adjustments),
        current_balance: num(r.current_balance),
      }));

      if (balanceType === 'payable') rows = rows.filter((r) => r.current_balance > 0.01);
      else if (balanceType === 'advance') rows = rows.filter((r) => r.current_balance < -0.01);
      else if (balanceType === 'settled') rows = rows.filter((r) => Math.abs(r.current_balance) <= 0.01);

      const sc = scalesRes.rows[0] || {};
      const fr = freightsRes.rows[0] || {};
      const summary = {
        suppliers_count: rows.length,
        total_weight: rows.reduce((s, r) => s + r.net_weight, 0),
        total_purchases: rows.reduce((s, r) => s + r.period_purchases, 0),
        total_paid: rows.reduce((s, r) => s + r.period_paid, 0),
        total_payable: rows.reduce((s, r) => s + Math.max(0, r.current_balance), 0),
        total_advance: rows.reduce((s, r) => s + Math.max(0, -r.current_balance), 0),
        scales_count: parseInt(sc.count || 0, 10),
        scales_diff_weight: num(sc.weight_diff),
        freights_cars: parseInt(fr.cars_count || 0, 10),
        freights_total: num(fr.total_freight),
      };

      const charts = {
        topSuppliersBar: rows.slice(0, 8).map((r) => ({ name: r.name, value: Math.abs(r.current_balance) })),
        weightsPie: rows.filter((r) => r.net_weight > 0).slice(0, 7).map((r) => ({ name: r.name, value: r.net_weight })),
      };
      return sendSuccess(res, { module: mod, summary, rows, charts, filter_options });
    }

    if (mod === 'extrusion') {
      const pSup = [branch_id];
      let dateJoin = '';
      if (startDate) { pSup.push(startDate); dateJoin += ` AND t.date >= $${pSup.length}`; }
      if (endDate) { pSup.push(endDate); dateJoin += ` AND t.date <= $${pSup.length}`; }

      const pTx = [branch_id];
      const condTx = ['t.branch_id = $1'];
      addDateFilter('t.date', pTx, condTx);
      if (partyKey) { pTx.push(partyKey); condTx.push(`t.supplier_id::text = $${pTx.length}`); }
      if (movementType !== 'all') { pTx.push(movementType); condTx.push(`t.movement_type = $${pTx.length}`); }
      if (searchLike) {
        pTx.push(searchLike);
        const idx = pTx.length;
        condTx.push(`(es.name ILIKE $${idx} OR t.item_name ILIKE $${idx} OR COALESCE(t.directed_to,'') ILIKE $${idx} OR COALESCE(t.notes,'') ILIKE $${idx})`);
      }

      const [balancesRes, txRes, supListRes] = await Promise.all([
        pool.query(
          `SELECT es.id, es.name, es.opening_weight_balance, es.opening_money_balance,
                  COALESCE(SUM(t.raw_sent_weight), 0) AS raw_sent,
                  COALESCE(SUM(t.profiles_received_weight), 0) AS profiles_received,
                  COALESCE(SUM(t.operation_total), 0) AS operation_total,
                  COALESCE(SUM(t.sale_total), 0) AS sale_total,
                  COALESCE(SUM(t.paid_amount), 0) AS paid_amount,
                  (es.opening_weight_balance + COALESCE((SELECT SUM(raw_sent_weight - profiles_received_weight) FROM factory_extrusion_transactions WHERE supplier_id = es.id), 0)) AS remaining_weight,
                  (es.opening_money_balance + COALESCE((SELECT SUM(operation_total - sale_total - paid_amount) FROM factory_extrusion_transactions WHERE supplier_id = es.id), 0)) AS net_money_balance
           FROM factory_extrusion_suppliers es
           LEFT JOIN factory_extrusion_transactions t ON t.supplier_id = es.id ${dateJoin}
           WHERE es.branch_id = $1 AND es.is_active = true
           GROUP BY es.id ORDER BY es.name ASC`,
          pSup
        ),
        pool.query(
          `SELECT t.id, t.date, es.name AS supplier_name, t.movement_type, t.item_name,
                  t.raw_sent_weight, t.profiles_received_weight, t.operation_price, t.operation_total,
                  t.sale_weight, t.sale_total, t.paid_amount, t.payment_channel, t.directed_to, t.notes
           FROM factory_extrusion_transactions t
           JOIN factory_extrusion_suppliers es ON es.id = t.supplier_id
           WHERE ${condTx.join(' AND ')}
           ORDER BY t.date DESC, t.id DESC LIMIT 400`,
          pTx
        ),
        pool.query(`SELECT id::text AS key, name AS label FROM factory_extrusion_suppliers WHERE branch_id = $1 AND is_active = true ORDER BY name`, [branch_id]),
      ]);

      const rows = txRes.rows.map((r) => ({
        ...r,
        raw_sent_weight: num(r.raw_sent_weight),
        profiles_received_weight: num(r.profiles_received_weight),
        operation_total: num(r.operation_total),
        sale_total: num(r.sale_total),
        paid_amount: num(r.paid_amount),
      }));

      const balances = balancesRes.rows.map((b) => ({
        ...b,
        raw_sent: num(b.raw_sent),
        profiles_received: num(b.profiles_received),
        remaining_weight: num(b.remaining_weight),
        net_money_balance: num(b.net_money_balance),
      }));

      const summary = {
        suppliers_count: balances.length,
        tx_count: rows.length,
        raw_sent: rows.reduce((s, r) => s + r.raw_sent_weight, 0),
        profiles_received: rows.reduce((s, r) => s + r.profiles_received_weight, 0),
        remaining_weight: balances.reduce((s, b) => s + b.remaining_weight, 0),
        operation_total: rows.reduce((s, r) => s + r.operation_total, 0),
        sales_total: rows.reduce((s, r) => s + r.sale_total, 0),
        paid_total: rows.reduce((s, r) => s + r.paid_amount, 0),
        net_money_balance: balances.reduce((s, b) => s + b.net_money_balance, 0),
      };

      const charts = {
        suppliersCompareBar: balances.map((b) => ({
          name: b.name,
          raw_sent: b.raw_sent,
          profiles_received: b.profiles_received,
          remaining: Math.max(0, b.remaining_weight),
        })),
        weightPie: balances.filter((b) => b.remaining_weight > 0).map((b) => ({ name: b.name, value: b.remaining_weight })),
      };
      filter_options.parties = supListRes.rows;
      return sendSuccess(res, { module: mod, summary, rows, balances, charts, filter_options });
    }

    if (mod === 'production') {
      const pB = [branch_id];
      const condB = ['branch_id = $1'];
      addDateFilter('date', pB, condB);
      if (operator !== 'all') { pB.push(operator); condB.push(`furnace_operator = $${pB.length}`); }
      if (searchLike) {
        pB.push(searchLike);
        const idx = pB.length;
        condB.push(`(batch_number ILIKE $${idx} OR furnace_operator ILIKE $${idx} OR COALESCE(analysis_note,'') ILIKE $${idx})`);
      }

      const pPlain = [branch_id];
      const condPlain = ['branch_id = $1'];
      addDateFilter('date', pPlain, condPlain);

      const [batchesRes, wagesRes, dieselRes, opsRes] = await Promise.all([
        pool.query(
          `SELECT id, batch_number, date, day_name, furnace_operator,
                  total_input_weight, ingots_output_weight, expected_output_weight,
                  variance_weight, actual_yield_pct, analysis_note, notes
           FROM factory_production_batches
           WHERE ${condB.join(' AND ')}
           ORDER BY date DESC, id DESC LIMIT 400`,
          pB
        ),
        pool.query(
          `SELECT COUNT(*) AS count,
                  COALESCE(SUM(production_qty), 0) AS production_qty,
                  COALESCE(SUM(total_wage), 0) AS total_wage,
                  COALESCE(SUM(advance_amount), 0) AS total_advances,
                  COALESCE(SUM(net_due), 0) AS total_net_due
           FROM factory_furnace_wages WHERE ${condPlain.join(' AND ')}`,
          pPlain
        ),
        pool.query(
          `SELECT COUNT(*) AS count,
                  COALESCE(SUM(total_liters), 0) AS total_liters,
                  COALESCE(SUM(clark_cars_liters), 0) AS clark_liters,
                  COALESCE(SUM(net_furnace_liters), 0) AS net_furnace_liters,
                  COALESCE(SUM(total_cost), 0) AS total_cost
           FROM factory_furnace_diesel WHERE ${condPlain.join(' AND ')}`,
          pPlain
        ),
        pool.query(
          `SELECT DISTINCT furnace_operator FROM factory_production_batches WHERE branch_id = $1 AND COALESCE(furnace_operator,'') <> '' ORDER BY furnace_operator`,
          [branch_id]
        ),
      ]);

      const rows = batchesRes.rows.map((r) => ({
        ...r,
        total_input_weight: num(r.total_input_weight),
        ingots_output_weight: num(r.ingots_output_weight),
        expected_output_weight: num(r.expected_output_weight),
        variance_weight: num(r.variance_weight),
        actual_yield_pct: num(r.actual_yield_pct),
      }));

      const w = wagesRes.rows[0] || {};
      const d = dieselRes.rows[0] || {};
      const totalIn = rows.reduce((s, r) => s + r.total_input_weight, 0);
      const totalOut = rows.reduce((s, r) => s + r.ingots_output_weight, 0);
      const netLiters = num(d.net_furnace_liters);

      const summary = {
        batches_count: rows.length,
        total_input_weight: totalIn,
        total_ingots_output: totalOut,
        total_expected_output: rows.reduce((s, r) => s + r.expected_output_weight, 0),
        total_variance: rows.reduce((s, r) => s + r.variance_weight, 0),
        avg_yield_pct: totalIn > 0 ? Number(((totalOut / totalIn) * 100).toFixed(2)) : 0,
        wages_total: num(w.total_wage),
        wages_advances: num(w.total_advances),
        wages_net_due: num(w.total_net_due),
        diesel_net_liters: netLiters,
        diesel_cost: num(d.total_cost),
        liters_per_ton: totalIn > 0 ? Number(((netLiters / totalIn) * 1000).toFixed(2)) : 0,
      };

      const charts = {
        batchesTrend: [...rows].reverse().slice(-15).map((r) => ({
          name: r.batch_number || String(r.date).slice(5, 10),
          input: r.total_input_weight,
          output: r.ingots_output_weight,
          yield_pct: r.actual_yield_pct,
        })),
        costBreakdownPie: [
          { name: 'صافي أجور الفرن', value: summary.wages_net_due },
          { name: 'سلف الأجور', value: summary.wages_advances },
          { name: 'تكلفة السولار', value: summary.diesel_cost },
        ].filter((x) => x.value > 0),
      };
      filter_options.operators = opsRes.rows.map((o) => o.furnace_operator);
      return sendSuccess(res, { module: mod, summary, rows, charts, filter_options });
    }

    if (mod === 'inventory') {
      const pInv = [branch_id];
      const condInv = ['branch_id = $1'];
      if (company !== 'all') { pInv.push(company); condInv.push(`COALESCE(company,'') = $${pInv.length}`); }
      if (searchLike) { pInv.push(searchLike); condInv.push(`(product ILIKE $${pInv.length} OR COALESCE(company,'') ILIKE $${pInv.length} OR COALESCE(notes,'') ILIKE $${pInv.length})`); }

      const pMov = [branch_id];
      const condMov = ['branch_id = $1'];
      addDateFilter('date', pMov, condMov);
      if (movementType !== 'all') { pMov.push(movementType); condMov.push(`movement_type = $${pMov.length}`); }
      if (searchLike) { pMov.push(searchLike); condMov.push(`(item_name ILIKE $${pMov.length} OR COALESCE(party_label,'') ILIKE $${pMov.length} OR COALESCE(notes,'') ILIKE $${pMov.length})`); }

      const [invRes, movRes, compRes] = await Promise.all([
        pool.query(
          `SELECT id, date, company, product, weight_quantity, issued_quantity, available_quantity, count, notes
           FROM inventory WHERE ${condInv.join(' AND ')}
           ORDER BY available_quantity DESC, id DESC`,
          pInv
        ),
        pool.query(
          `SELECT id, date, item_name, movement_type, weight_delta, party_label, notes
           FROM factory_inventory_movements WHERE ${condMov.join(' AND ')}
           ORDER BY date DESC, id DESC LIMIT 250`,
          pMov
        ),
        pool.query(
          `SELECT DISTINCT company FROM inventory WHERE branch_id = $1 AND COALESCE(company,'') <> '' ORDER BY company`,
          [branch_id]
        ),
      ]);

      const rows = invRes.rows.map((r) => ({
        ...r,
        weight_quantity: num(r.weight_quantity),
        issued_quantity: num(r.issued_quantity),
        available_quantity: num(r.available_quantity),
      }));

      const movements = movRes.rows.map((m) => ({
        ...m,
        weight_delta: num(m.weight_delta),
      }));

      const summary = {
        items_count: rows.length,
        total_weight_in: rows.reduce((s, r) => s + r.weight_quantity, 0),
        total_issued: rows.reduce((s, r) => s + r.issued_quantity, 0),
        total_available: rows.reduce((s, r) => s + Math.max(0, r.available_quantity), 0),
        movements_count: movements.length,
        low_stock_count: rows.filter((r) => r.available_quantity <= 100).length,
      };

      const charts = {
        topItemsBar: rows.slice(0, 10).map((r) => ({
          name: r.product,
          available: Math.max(0, r.available_quantity),
          issued: r.issued_quantity,
        })),
        companiesPie: Object.entries(
          rows.reduce((acc, r) => {
            const k = r.company || 'أخرى';
            acc[k] = (acc[k] || 0) + Math.max(0, r.available_quantity);
            return acc;
          }, {})
        ).map(([name, value]) => ({ name, value })).filter((x) => x.value > 0),
      };
      filter_options.companies = compRes.rows.map((c) => c.company);
      return sendSuccess(res, { module: mod, summary, rows, movements, charts, filter_options });
    }

    if (mod === 'treasury') {
      const pT = [branch_id];
      const condT = ['t.branch_id = $1'];
      addDateFilter('t.date', pT, condT);
      if (channel !== 'all') { pT.push(channel); condT.push(`COALESCE(t.channel, pt.channel, 'cash') = $${pT.length}`); }
      if (searchLike) { pT.push(searchLike); condT.push(`(COALESCE(pt.name,'') ILIKE $${pT.length} OR COALESCE(t.notes,'') ILIKE $${pT.length})`); }

      const [trRes, treasuryBal] = await Promise.all([
        pool.query(
          `SELECT t.id, t.date, COALESCE(pt.name, 'إيداع خزينة') AS payment_type_name,
                  COALESCE(t.channel, pt.channel, 'cash') AS channel,
                  t.amount, t.treasury_balance, COALESCE(t.notes, '') AS notes
           FROM treasury t
           LEFT JOIN payment_types pt ON pt.id = t.payment_type_id
           WHERE ${condT.join(' AND ')}
           ORDER BY t.date DESC, t.id DESC LIMIT 400`,
          pT
        ),
        getCurrentTreasuryBalance(branch_id),
      ]);

      const rows = trRes.rows.map((r) => ({
        ...r,
        amount: num(r.amount),
        treasury_balance: num(r.treasury_balance),
      }));

      const summary = {
        current_balance: num(treasuryBal.total),
        channels: treasuryBal.channels,
        inflows_count: rows.length,
        period_inflows: rows.reduce((s, r) => s + r.amount, 0),
      };

      const byChannel = { cash: 0, wallet: 0, instapay: 0, bank: 0 };
      const byDate = {};
      rows.forEach((r) => {
        byChannel[r.channel] = (byChannel[r.channel] || 0) + r.amount;
        const dt = String(r.date).slice(0, 10);
        byDate[dt] = (byDate[dt] || 0) + r.amount;
      });

      const channelLabels = { cash: 'نقدي', wallet: 'فودافون كاش', instapay: 'إنستا باي', bank: 'حساب بنكي' };
      const charts = {
        channelsPie: Object.entries(treasuryBal.channels || {}).map(([k, v]) => ({ name: channelLabels[k] || k, value: Math.max(0, num(v)) })).filter((x) => x.value > 0),
        periodByChannelBar: Object.entries(byChannel).map(([k, v]) => ({ name: channelLabels[k] || k, value: v })),
        dailyTrend: Object.entries(byDate).sort((a, b) => a[0].localeCompare(b[0])).map(([date, value]) => ({ date, value })),
      };
      return sendSuccess(res, { module: mod, summary, rows, charts, filter_options });
    }

    if (mod === 'expenses') {
      const pE = [branch_id];
      const condE = ['e.branch_id = $1'];
      addDateFilter('e.date', pE, condE);
      if (channel !== 'all') { pE.push(channel); condE.push(`COALESCE(e.channel, 'cash') = $${pE.length}`); }
      if (searchLike) {
        pE.push(searchLike);
        const idx = pE.length;
        condE.push(`(e.description ILIKE $${idx} OR COALESCE(e.recipient_name,'') ILIKE $${idx} OR COALESCE(e.notes,'') ILIKE $${idx})`);
      }

      const expRes = await pool.query(
        `SELECT e.id, e.date, e.description, e.amount, COALESCE(e.channel, 'cash') AS channel,
                COALESCE(e.recipient_name, '') AS recipient_name, COALESCE(e.notes, '') AS notes
         FROM expenses e
         WHERE ${condE.join(' AND ')}
         ORDER BY e.date DESC, e.id DESC LIMIT 400`,
        pE
      );

      const rows = expRes.rows.map((r) => ({ ...r, amount: num(r.amount) }));
      const total = rows.reduce((s, r) => s + r.amount, 0);
      const summary = {
        count: rows.length,
        total_expenses: total,
        avg_expense: rows.length > 0 ? Number((total / rows.length).toFixed(2)) : 0,
      };

      const byDesc = {};
      const byChannel = {};
      const byDate = {};
      const channelLabels = { cash: 'نقدي', wallet: 'فودافون كاش', instapay: 'إنستا باي', bank: 'حساب بنكي' };
      rows.forEach((r) => {
        byDesc[r.description] = (byDesc[r.description] || 0) + r.amount;
        byChannel[r.channel] = (byChannel[r.channel] || 0) + r.amount;
        const dt = String(r.date).slice(0, 10);
        byDate[dt] = (byDate[dt] || 0) + r.amount;
      });

      const charts = {
        topCategoriesBar: Object.entries(byDesc).map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value).slice(0, 8),
        channelsPie: Object.entries(byChannel).map(([k, v]) => ({ name: channelLabels[k] || k, value: v })),
        dailyTrend: Object.entries(byDate).sort((a, b) => a[0].localeCompare(b[0])).map(([date, value]) => ({ date, value })),
      };
      return sendSuccess(res, { module: mod, summary, rows, charts, filter_options });
    }

    if (mod === 'custody') {
      const pC = [branch_id];
      const condC = ['branch_id = $1'];
      addDateFilter('date', pC, condC);
      if (custodyType !== 'all') { pC.push(custodyType); condC.push(`type = $${pC.length}`); }
      if (channel !== 'all') { pC.push(channel); condC.push(`COALESCE(channel, 'cash') = $${pC.length}`); }
      if (searchLike) {
        pC.push(searchLike);
        const idx = pC.length;
        condC.push(`(person_name ILIKE $${idx} OR COALESCE(receipt_number,'') ILIKE $${idx} OR COALESCE(notes,'') ILIKE $${idx})`);
      }

      const cusRes = await pool.query(
        `SELECT id, date, person_name, phone, type, amount, COALESCE(channel, 'cash') AS channel,
                COALESCE(receipt_number, '') AS receipt_number, COALESCE(notes, '') AS notes
         FROM custodies
         WHERE ${condC.join(' AND ')}
         ORDER BY date DESC, id DESC LIMIT 400`,
        pC
      );

      const rows = cusRes.rows.map((r) => ({ ...r, amount: num(r.amount) }));
      const disbursed = rows.filter((r) => r.type === 'disbursement').reduce((s, r) => s + r.amount, 0);
      const collected = rows.filter((r) => r.type === 'collection').reduce((s, r) => s + r.amount, 0);

      const byPerson = {};
      rows.forEach((r) => {
        if (!byPerson[r.person_name]) byPerson[r.person_name] = { name: r.person_name, disbursed: 0, collected: 0 };
        if (r.type === 'disbursement') byPerson[r.person_name].disbursed += r.amount;
        else byPerson[r.person_name].collected += r.amount;
      });

      const summary = {
        count: rows.length,
        disbursed,
        collected,
        net_custody: disbursed - collected,
        persons_count: Object.keys(byPerson).length,
      };

      const charts = {
        personsBar: Object.values(byPerson).map((p) => ({ ...p, net: p.disbursed - p.collected })).sort((a, b) => Math.abs(b.net) - Math.abs(a.net)).slice(0, 8),
        typePie: [
          { name: 'صرف عهدة', value: disbursed },
          { name: 'تحصيل/استرداد عهدة', value: collected },
        ].filter((x) => x.value > 0),
      };
      return sendSuccess(res, { module: mod, summary, rows, charts, filter_options });
    }

    if (mod === 'branch_transfers') {
      const pT = [branch_id];
      const condT = ['(t.from_branch_id = $1 OR t.to_branch_id = $1)'];
      addDateFilter('t.created_at::date', pT, condT);
      if (transferType !== 'all') { pT.push(transferType); condT.push(`t.type = $${pT.length}`); }
      if (transferStatus !== 'all') { pT.push(transferStatus); condT.push(`t.status = $${pT.length}`); }
      if (searchLike) {
        pT.push(searchLike);
        const idx = pT.length;
        condT.push(`(t.transfer_number ILIKE $${idx} OR fb.name ILIKE $${idx} OR tb.name ILIKE $${idx} OR COALESCE(t.notes,'') ILIKE $${idx})`);
      }

      const trfRes = await pool.query(
        `SELECT t.id, t.transfer_number, t.type, t.status, t.amount, COALESCE(t.channel, 'cash') AS channel,
                t.from_branch_id, fb.name AS from_branch_name,
                t.to_branch_id, tb.name AS to_branch_name,
                COALESCE(t.notes, '') AS notes, t.created_at::date AS date,
                COALESCE(
                  (SELECT SUM(ti.weight) FROM transfer_items ti WHERE ti.transfer_id = t.id), 0
                ) AS items_weight,
                COALESCE(
                  (SELECT STRING_AGG(ti.product || ' (' || ti.weight || ' كجم)', '، ') FROM transfer_items ti WHERE ti.transfer_id = t.id), ''
                ) AS items_summary
         FROM transfers t
         JOIN branches fb ON fb.id = t.from_branch_id
         JOIN branches tb ON tb.id = t.to_branch_id
         WHERE ${condT.join(' AND ')}
         ORDER BY t.created_at DESC LIMIT 300`,
        pT
      );

      const rows = trfRes.rows.map((r) => ({
        ...r,
        direction: r.from_branch_id === Number(branch_id) ? 'صادر' : 'وارد',
        amount: num(r.amount),
        items_weight: num(r.items_weight),
      }));

      const summary = {
        count: rows.length,
        monetary_in: rows.filter((r) => r.type === 'monetary' && r.to_branch_id === Number(branch_id) && r.status === 'completed').reduce((s, r) => s + r.amount, 0),
        monetary_out: rows.filter((r) => r.type === 'monetary' && r.from_branch_id === Number(branch_id) && ['pending', 'completed'].includes(r.status)).reduce((s, r) => s + r.amount, 0),
        inventory_weight_in: rows.filter((r) => r.type === 'inventory' && r.to_branch_id === Number(branch_id) && r.status === 'completed').reduce((s, r) => s + r.items_weight, 0),
        inventory_weight_out: rows.filter((r) => r.type === 'inventory' && r.from_branch_id === Number(branch_id) && ['pending', 'completed'].includes(r.status)).reduce((s, r) => s + r.items_weight, 0),
      };

      const charts = {
        directionBar: [
          { name: 'تحويلات مالية واردة', value: summary.monetary_in },
          { name: 'تحويلات مالية صادرة', value: summary.monetary_out },
        ],
        statusPie: [
          { name: 'مكتمل', value: rows.filter((r) => r.status === 'completed').length },
          { name: 'قيد الانتظار', value: rows.filter((r) => r.status === 'pending').length },
          { name: 'مرفوض/ملغي', value: rows.filter((r) => ['rejected', 'cancelled'].includes(r.status)).length },
        ].filter((x) => x.value > 0),
      };
      return sendSuccess(res, { module: mod, summary, rows, charts, filter_options });
    }

    return sendSuccess(res, { module: mod, summary: {}, rows: [], charts: {}, filter_options });
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/factory/reports/reset-branch
 * Permanently resets ONLY the Factory branch operational data (branch_type = 'factory'),
 * strictly leaving all trading branches (الفؤاد / الفتح), users, branches, cross-branch transfers,
 * and IT support data completely untouched.
 */
const resetFactoryBranchData = async (req, res, next) => {
  const client = await pool.connect();
  try {
    let targetBranchId = getEffectiveBranchId(req);
    if (!targetBranchId && req.user?.role === 'admin') {
      const fb = await client.query(`SELECT id FROM branches WHERE branch_type = 'factory' ORDER BY id ASC LIMIT 1`);
      targetBranchId = fb.rows[0]?.id || null;
    }

    if (!targetBranchId) {
      return sendError(res, 'لم يتم تحديد فرع المصنع', 400);
    }

    await client.query('BEGIN');

    const bCheck = await client.query(`SELECT id, name, branch_type FROM branches WHERE id = $1`, [targetBranchId]);
    if (bCheck.rows.length === 0 || bCheck.rows[0].branch_type !== 'factory') {
      await client.query('ROLLBACK');
      return sendError(res, 'إعادة التهيئة مسموحة لفرع المصنع فقط لحماية الفروع الأخرى والمدير العام', 403);
    }

    // Release any cross-branch transfer_items FK pointing to factory inventory without touching transfers
    await client.query(
      `UPDATE transfer_items SET inventory_id = NULL WHERE inventory_id IN (SELECT id FROM inventory WHERE branch_id = $1)`,
      [targetBranchId]
    );

    const tablesInOrder = [
      'factory_party_cross_settlements',
      'factory_customer_weight_matches',
      'factory_customer_transactions',
      'factory_customer_items',
      'factory_customers',
      'factory_supplier_transactions',
      'factory_supplier_scales',
      'factory_mold_scales',
      'factory_pending_sorting',
      'factory_car_freights',
      'factory_suppliers',
      'factory_extrusion_transactions',
      'factory_extrusion_suppliers',
      'factory_production_batch_items',
      'factory_production_batches',
      'factory_production_materials',
      'factory_furnace_floor_logs',
      'factory_furnace_wages',
      'factory_furnace_diesel',
      'factory_sales',
      'factory_purchases',
      'factory_inventory_movements',
      'factory_import_batches',
      'factory_master_parties',
      'stocktake_items',
      'stocktakes',
      'jard_movements',
      'jard',
      'inventory_supplies',
      'sale_payments',
      'sale_items',
      'returns',
      'sales',
      'purchases',
      'coloring_orders',
      'custody_transfers',
      'custodies',
      'treasury_channel_transfers',
      'expenses',
      'treasury',
      'customer_balance_adjustments',
      'customer_balances',
      'customers',
      'inventory',
      'inventory_sections',
    ];

    const details = {};
    let totalDeleted = 0;
    for (const tbl of tablesInOrder) {
      const delRes = await client.query(`DELETE FROM ${tbl} WHERE branch_id = $1`, [targetBranchId]);
      const count = delRes.rowCount || 0;
      if (count > 0) details[tbl] = count;
      totalDeleted += count;
    }

    await client.query('COMMIT');
    return sendSuccess(
      res,
      {
        branch_id: targetBranchId,
        branch_name: bCheck.rows[0].name,
        deleted_rows: totalDeleted,
        details,
      },
      200,
      `تمت إعادة تهيئة بيانات فرع «${bCheck.rows[0].name}» بنجاح (${totalDeleted} سجل)`
    );
  } catch (err) {
    await client.query('ROLLBACK');
    next(err);
  } finally {
    client.release();
  }
};

module.exports = {
  getFactoryDashboard,
  getFactoryComprehensiveReport,
  getFactoryModuleReport,
  resetFactoryBranchData,
};
