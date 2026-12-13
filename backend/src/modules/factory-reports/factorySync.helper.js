const pool = require('../../config/db');
const { getCurrentTreasuryBalance } = require('../treasury/treasury.controller');

const toSqlDate = (d) => {
  if (!d) return new Date().toISOString().slice(0, 10);
  if (d instanceof Date && !isNaN(d.getTime())) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  const s = String(d).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const dt = new Date(s);
  if (!isNaN(dt.getTime())) {
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  }
  return new Date().toISOString().slice(0, 10);
};

const normalizeChannel = (ch) => {
  const s = String(ch || '').toLowerCase();
  if (s.includes('instapay') || s.includes('انستا')) return 'instapay';
  if (s.includes('wallet') || s.includes('محفظ')) return 'wallet';
  if (s.includes('bank') || s.includes('بنك') || s.includes('تحويل') || s.includes('شيك')) return 'bank';
  return 'cash';
};

const CH_NAMES = {
  cash: 'نقدي (كاش)',
  wallet: 'محفظة إلكترونية',
  instapay: 'انستاباي',
  bank: 'إيداع بنكي',
};

/**
 * Sync a cash inflow (e.g., factory customer collection) into the branch's treasury table.
 */
async function syncInflowToTreasury(client, branch_id, { date, amount, channel = 'cash', notes = '' }) {
  const amt = Number(amount || 0);
  if (amt <= 0) return { ok: false, status: 400, message: 'المبلغ يجب أن يكون أكبر من الصفر للترحيل إلى الخزينة' };

  const effChannel = normalizeChannel(channel);
  const ptRes = await client.query(
    `SELECT id FROM payment_types WHERE branch_id = $1 AND channel = $2 AND is_active = true ORDER BY is_system DESC, id ASC LIMIT 1`,
    [branch_id, effChannel]
  );
  let ptId = ptRes.rows[0]?.id || null;
  if (!ptId) {
    const anyPt = await client.query(`SELECT id FROM payment_types WHERE branch_id = $1 AND is_active = true ORDER BY id ASC LIMIT 1`, [branch_id]);
    ptId = anyPt.rows[0]?.id || null;
  }

  const res = await client.query(
    `INSERT INTO treasury (branch_id, date, customer_id, payment_type_id, amount, notes, channel)
     VALUES ($1, $2, NULL, $3, $4, $5, $6) RETURNING id`,
    [branch_id, toSqlDate(date), ptId, amt, notes, effChannel]
  );
  return { ok: true, id: res.rows[0].id, channel: effChannel };
}

/**
 * Sync a cash outflow (supplier payout, freight, extrusion fee, wages, diesel) into the branch's expenses table.
 */
async function syncOutflowToExpenses(client, branch_id, { date, description, amount, channel = 'cash', recipient_name = '', notes = '' }) {
  const amt = Number(amount || 0);
  if (amt <= 0) return { ok: false, status: 400, message: 'المبلغ يجب أن يكون أكبر من الصفر للترحيل إلى المصروفات' };

  const effChannel = normalizeChannel(channel);
  const balInfo = await getCurrentTreasuryBalance(branch_id);
  const chBal = Number(balInfo?.channels?.[effChannel] ?? balInfo?.total ?? 0);

  if (amt > chBal) {
    return {
      ok: false,
      status: 400,
      message: `رصيد الخزينة المتاح في قناة (${CH_NAMES[effChannel] || effChannel}) هو ${chBal.toLocaleString('en-US', { minimumFractionDigits: 2 })} ج.م، ولا يكفي لترحيل مبلغ (${amt.toLocaleString('en-US', { minimumFractionDigits: 2 })} ج.م).`,
    };
  }

  const totalBal = Number(balInfo?.total || 0);
  const res = await client.query(
    `INSERT INTO expenses (branch_id, date, description, amount, treasury_balance_before, treasury_balance_after, notes, recipient_name, channel, items)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, '[]'::jsonb) RETURNING id`,
    [branch_id, toSqlDate(date), description, amt, totalBal, totalBal - amt, notes || null, recipient_name || null, effChannel]
  );
  return { ok: true, id: res.rows[0].id, channel: effChannel };
}

module.exports = {
  normalizeChannel,
  syncInflowToTreasury,
  syncOutflowToExpenses,
};
