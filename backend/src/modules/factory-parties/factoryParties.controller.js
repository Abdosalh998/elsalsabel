const pool = require('../../config/db');
const { sendSuccess, sendError, getEffectiveBranchId } = require('../../utils/helpers');
const { normalizeArabicName, cleanDisplayName, nameSimilarity } = require('./arabicName.helper');

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

const safeDate = (d) =>
  d && /^\d{4}-\d{2}-\d{2}$/.test(String(d).slice(0, 10))
    ? String(d).slice(0, 10)
    : new Date().toISOString().slice(0, 10);

const ROLE_LABELS = {
  customer: 'عميل',
  supplier: 'مورد خامات',
  extrusion: 'عميل / مصنع تشغيل',
};

/**
 * Ensures every active row in factory_customers, factory_suppliers, and factory_extrusion_suppliers
 * is linked to a unified factory_master_parties record by normalized Arabic name or alias.
 */
const syncBranchMasterParties = async (client, branch_id) => {
  const [masterRes, custRes, supRes, extRes] = await Promise.all([
    client.query(`SELECT * FROM factory_master_parties WHERE branch_id = $1 AND is_active = true`, [branch_id]),
    client.query(`SELECT id, name, phone, master_party_id FROM factory_customers WHERE branch_id = $1 AND is_active = true`, [branch_id]),
    client.query(`SELECT id, name, phone, master_party_id FROM factory_suppliers WHERE branch_id = $1 AND is_active = true`, [branch_id]),
    client.query(`SELECT id, name, phone, master_party_id FROM factory_extrusion_suppliers WHERE branch_id = $1 AND is_active = true`, [branch_id]),
  ]);

  const byNorm = new Map();
  for (const mp of masterRes.rows) {
    byNorm.set(mp.normalized_name, mp);
    const aliases = Array.isArray(mp.aliases) ? mp.aliases : [];
    for (const al of aliases) {
      const na = normalizeArabicName(al);
      if (na && !byNorm.has(na)) byNorm.set(na, mp);
    }
  }

  const ensureMasterFor = async (displayName, phone = '') => {
    const clean = cleanDisplayName(displayName);
    const norm = normalizeArabicName(clean);
    if (!norm) return null;
    if (byNorm.has(norm)) return byNorm.get(norm);

    const ins = await client.query(
      `INSERT INTO factory_master_parties (branch_id, display_name, normalized_name, aliases, phone)
       VALUES ($1, $2, $3, $4::jsonb, $5)
       ON CONFLICT (branch_id, normalized_name) DO UPDATE
       SET updated_at = NOW()
       RETURNING *`,
      [branch_id, clean, norm, JSON.stringify([clean]), String(phone || '').trim()]
    );
    const created = ins.rows[0];
    byNorm.set(norm, created);
    return created;
  };

  let linkedCount = 0;

  for (const row of custRes.rows) {
    if (row.master_party_id) continue;
    const mp = await ensureMasterFor(row.name, row.phone);
    if (mp) {
      await client.query(`UPDATE factory_customers SET master_party_id = $1 WHERE id = $2`, [mp.id, row.id]);
      linkedCount++;
    }
  }

  for (const row of supRes.rows) {
    if (row.master_party_id) continue;
    const mp = await ensureMasterFor(row.name, row.phone);
    if (mp) {
      await client.query(`UPDATE factory_suppliers SET master_party_id = $1 WHERE id = $2`, [mp.id, row.id]);
      linkedCount++;
    }
  }

  for (const row of extRes.rows) {
    if (row.master_party_id) continue;
    const mp = await ensureMasterFor(row.name, row.phone);
    if (mp) {
      await client.query(`UPDATE factory_extrusion_suppliers SET master_party_id = $1 WHERE id = $2`, [mp.id, row.id]);
      linkedCount++;
    }
  }

  return linkedCount;
};

/**
 * GET /api/factory/parties
 * Unified Multi-Role Party Directory with live balances per role & combined net position
 */
const getMasterParties = async (req, res, next) => {
  const client = await pool.connect();
  try {
    const branch_id = getEffectiveBranchId(req);
    const { search = '', multi_only = 'false', role = 'all' } = req.query;

    await syncBranchMasterParties(client, branch_id);

    const [mastersRes, custBalRes, supBalRes, extBalRes] = await Promise.all([
      client.query(
        `SELECT id, display_name, normalized_name, aliases, phone, notes, created_at
         FROM factory_master_parties
         WHERE branch_id = $1 AND is_active = true
         ORDER BY display_name ASC`,
        [branch_id]
      ),
      client.query(
        `SELECT fc.id, fc.master_party_id, fc.customer_code, fc.name, fc.account_category, fc.opening_balance,
                COALESCE(SUM(t.sale_total), 0) AS total_sales,
                COALESCE(SUM(t.purchase_total), 0) AS total_purchases,
                COALESCE(SUM(t.paid_amount), 0) AS total_paid,
                (fc.opening_balance + COALESCE(SUM(t.sale_total - t.purchase_total - t.paid_amount), 0)) AS net_balance,
                COUNT(t.id)::int AS tx_count
         FROM factory_customers fc
         LEFT JOIN factory_customer_transactions t ON t.customer_id = fc.id
         WHERE fc.branch_id = $1 AND fc.is_active = true
         GROUP BY fc.id`,
        [branch_id]
      ),
      client.query(
        `SELECT fs.id, fs.master_party_id, fs.supplier_code, fs.name, fs.opening_balance,
                COALESCE(SUM(t.total_amount), 0) AS total_purchases,
                COALESCE(SUM(t.paid_amount), 0) AS total_paid,
                COALESCE(SUM(t.adjustment_amount), 0) AS total_adjustments,
                (fs.opening_balance + COALESCE(SUM(t.total_amount - t.paid_amount - t.adjustment_amount), 0)) AS net_balance,
                COUNT(t.id)::int AS tx_count
         FROM factory_suppliers fs
         LEFT JOIN factory_supplier_transactions t ON t.supplier_id = fs.id
         WHERE fs.branch_id = $1 AND fs.is_active = true
         GROUP BY fs.id`,
        [branch_id]
      ),
      client.query(
        `SELECT es.id, es.master_party_id, es.supplier_code, es.name,
                (es.opening_weight_balance + COALESCE(SUM(t.raw_sent_weight - t.profiles_received_weight), 0)) AS remaining_weight,
                (es.opening_money_balance + COALESCE(SUM(t.operation_total - t.sale_total - t.paid_amount), 0)) AS net_balance,
                COUNT(t.id)::int AS tx_count
         FROM factory_extrusion_suppliers es
         LEFT JOIN factory_extrusion_transactions t ON t.supplier_id = es.id
         WHERE es.branch_id = $1 AND es.is_active = true
         GROUP BY es.id`,
        [branch_id]
      ),
    ]);

    const partyMap = new Map();
    for (const m of mastersRes.rows) {
      partyMap.set(m.id, {
        id: m.id,
        display_name: m.display_name,
        normalized_name: m.normalized_name,
        aliases: Array.isArray(m.aliases) ? m.aliases : [],
        phone: m.phone || '',
        notes: m.notes || '',
        roles: [],
        customer_profiles: [],
        supplier_profiles: [],
        extrusion_profiles: [],
        customer_signed: 0,
        supplier_signed: 0,
        extrusion_signed: 0,
        extrusion_remaining_weight: 0,
        total_tx_count: 0,
      });
    }

    for (const c of custBalRes.rows) {
      const p = partyMap.get(c.master_party_id);
      if (!p) continue;
      if (!p.roles.includes('customer')) p.roles.push('customer');
      const bal = num(c.net_balance);
      p.customer_profiles.push({
        id: c.id,
        code: c.customer_code || '',
        name: c.name,
        account_category: c.account_category,
        net_balance: bal,
        tx_count: c.tx_count,
      });
      p.customer_signed += bal;
      p.total_tx_count += c.tx_count;
    }

    for (const s of supBalRes.rows) {
      const p = partyMap.get(s.master_party_id);
      if (!p) continue;
      if (!p.roles.includes('supplier')) p.roles.push('supplier');
      const bal = num(s.net_balance);
      p.supplier_profiles.push({
        id: s.id,
        code: s.supplier_code || '',
        name: s.name,
        net_balance: bal,
        tx_count: s.tx_count,
      });
      p.supplier_signed += -bal;
      p.total_tx_count += s.tx_count;
    }

    for (const e of extBalRes.rows) {
      const p = partyMap.get(e.master_party_id);
      if (!p) continue;
      if (!p.roles.includes('extrusion')) p.roles.push('extrusion');
      const bal = num(e.net_balance);
      const remW = num(e.remaining_weight);
      p.extrusion_profiles.push({
        id: e.id,
        code: e.supplier_code || '',
        name: e.name,
        net_balance: bal,
        remaining_weight: remW,
        tx_count: e.tx_count,
      });
      p.extrusion_signed += -bal;
      p.extrusion_remaining_weight += remW;
      p.total_tx_count += e.tx_count;
    }

    let parties = Array.from(partyMap.values())
      .filter((p) => p.roles.length > 0)
      .map((p) => ({
        ...p,
        roles_count: p.roles.length,
        is_multi_role: p.roles.length > 1,
        net_position_for_us: Number((p.customer_signed + p.supplier_signed + p.extrusion_signed).toFixed(2)),
      }));

    // Summary KPIs before search/tab filtering
    const summary = {
      total_parties: parties.length,
      multi_role_count: parties.filter((p) => p.is_multi_role).length,
      total_receivable_net: parties.reduce((s, p) => s + Math.max(0, p.net_position_for_us), 0),
      total_payable_net: parties.reduce((s, p) => s + Math.max(0, -p.net_position_for_us), 0),
    };

    // Detect potential unmerged duplicates (similar normalized names across single-role parties)
    const potential_duplicates = [];
    for (let i = 0; i < parties.length && potential_duplicates.length < 15; i++) {
      for (let j = i + 1; j < parties.length && potential_duplicates.length < 15; j++) {
        const sim = nameSimilarity(parties[i].display_name, parties[j].display_name);
        if (sim >= 0.72) {
          potential_duplicates.push({
            party_a: { id: parties[i].id, display_name: parties[i].display_name, roles: parties[i].roles },
            party_b: { id: parties[j].id, display_name: parties[j].display_name, roles: parties[j].roles },
            similarity: sim,
          });
        }
      }
    }

    if (multi_only === 'true') {
      parties = parties.filter((p) => p.is_multi_role);
    }
    if (role !== 'all') {
      parties = parties.filter((p) => p.roles.includes(role));
    }
    if (String(search || '').trim()) {
      const qNorm = normalizeArabicName(search);
      const qRaw = String(search).trim().toLowerCase();
      parties = parties.filter((p) =>
        p.normalized_name.includes(qNorm) ||
        p.display_name.toLowerCase().includes(qRaw) ||
        p.aliases.some((al) => normalizeArabicName(al).includes(qNorm))
      );
    }

    parties.sort((a, b) => {
      if (b.roles_count !== a.roles_count) return b.roles_count - a.roles_count;
      return Math.abs(b.net_position_for_us) - Math.abs(a.net_position_for_us);
    });

    return sendSuccess(res, { parties, summary, potential_duplicates });
  } catch (err) {
    next(err);
  } finally {
    client.release();
  }
};

/**
 * GET /api/factory/parties/:id
 * Full 360° statement for one unified person across all active roles
 */
const getMasterParty360 = async (req, res, next) => {
  try {
    const branch_id = getEffectiveBranchId(req);
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) return sendError(res, 'معرف الجهة غير صالح', 400);

    const mpRes = await pool.query(
      `SELECT * FROM factory_master_parties WHERE id = $1 AND branch_id = $2`,
      [id, branch_id]
    );
    if (!mpRes.rows[0]) return sendError(res, 'الملف الموحد غير موجود', 404);
    const master = mpRes.rows[0];

    const [custs, sups, exts, settlementsRes] = await Promise.all([
      pool.query(
        `SELECT fc.*,
                (fc.opening_balance + COALESCE((SELECT SUM(sale_total - purchase_total - paid_amount) FROM factory_customer_transactions WHERE customer_id = fc.id), 0)) AS net_balance
         FROM factory_customers fc WHERE fc.branch_id = $1 AND fc.master_party_id = $2 AND fc.is_active = true`,
        [branch_id, id]
      ),
      pool.query(
        `SELECT fs.*,
                (fs.opening_balance + COALESCE((SELECT SUM(total_amount - paid_amount - adjustment_amount) FROM factory_supplier_transactions WHERE supplier_id = fs.id), 0)) AS net_balance
         FROM factory_suppliers fs WHERE fs.branch_id = $1 AND fs.master_party_id = $2 AND fs.is_active = true`,
        [branch_id, id]
      ),
      pool.query(
        `SELECT es.*,
                (es.opening_weight_balance + COALESCE((SELECT SUM(raw_sent_weight - profiles_received_weight) FROM factory_extrusion_transactions WHERE supplier_id = es.id), 0)) AS remaining_weight,
                (es.opening_money_balance + COALESCE((SELECT SUM(operation_total - sale_total - paid_amount) FROM factory_extrusion_transactions WHERE supplier_id = es.id), 0)) AS net_balance
         FROM factory_extrusion_suppliers es WHERE es.branch_id = $1 AND es.master_party_id = $2 AND es.is_active = true`,
        [branch_id, id]
      ),
      pool.query(
        `SELECT * FROM factory_party_cross_settlements WHERE branch_id = $1 AND master_party_id = $2 ORDER BY date DESC, id DESC`,
        [branch_id, id]
      ),
    ]);

    const custIds = custs.rows.map((r) => r.id);
    const supIds = sups.rows.map((r) => r.id);
    const extIds = exts.rows.map((r) => r.id);

    const [custTxRes, supTxRes, extTxRes] = await Promise.all([
      custIds.length > 0
        ? pool.query(
            `SELECT id, customer_id, date, voucher_type, account_category, item_name,
                    sale_net_weight, sale_total, purchase_net_weight, purchase_total, paid_amount,
                    payment_channel, description, notes
             FROM factory_customer_transactions
             WHERE branch_id = $1 AND customer_id = ANY($2::int[])
             ORDER BY date DESC, id DESC LIMIT 200`,
            [branch_id, custIds]
          )
        : Promise.resolve({ rows: [] }),
      supIds.length > 0
        ? pool.query(
            `SELECT id, supplier_id, date, voucher_type, item_name,
                    net_weight, unit_price, total_amount, adjustment_amount, paid_amount,
                    payment_method, notes
             FROM factory_supplier_transactions
             WHERE branch_id = $1 AND supplier_id = ANY($2::int[])
             ORDER BY date DESC, id DESC LIMIT 200`,
            [branch_id, supIds]
          )
        : Promise.resolve({ rows: [] }),
      extIds.length > 0
        ? pool.query(
            `SELECT id, supplier_id, date, movement_type, item_name,
                    raw_sent_weight, profiles_received_weight, operation_total, sale_total, paid_amount,
                    payment_channel, directed_to, notes
             FROM factory_extrusion_transactions
             WHERE branch_id = $1 AND supplier_id = ANY($2::int[])
             ORDER BY date DESC, id DESC LIMIT 200`,
            [branch_id, extIds]
          )
        : Promise.resolve({ rows: [] }),
    ]);

    const timeline = [
      ...custTxRes.rows.map((t) => ({
        uid: `c:${t.id}`,
        role: 'customer',
        role_label: `${ROLE_LABELS.customer} (${t.account_category === 'sections' ? 'قطاعات' : 'إدارة'})`,
        date: t.date,
        type: t.voucher_type,
        item_name: t.item_name || '',
        weight: num(t.sale_net_weight) || num(t.purchase_net_weight),
        debit_for_us: num(t.sale_total),
        credit_to_party: num(t.purchase_total) + num(t.paid_amount),
        notes: t.description || t.notes || '',
      })),
      ...supTxRes.rows.map((t) => ({
        uid: `s:${t.id}`,
        role: 'supplier',
        role_label: ROLE_LABELS.supplier,
        date: t.date,
        type: t.voucher_type,
        item_name: t.item_name || '',
        weight: num(t.net_weight),
        debit_for_us: num(t.paid_amount) + Math.max(0, num(t.adjustment_amount)),
        credit_to_party: num(t.total_amount) + Math.max(0, -num(t.adjustment_amount)),
        notes: t.notes || '',
      })),
      ...extTxRes.rows.map((t) => ({
        uid: `e:${t.id}`,
        role: 'extrusion',
        role_label: ROLE_LABELS.extrusion,
        date: t.date,
        type: t.movement_type,
        item_name: t.item_name || '',
        weight: num(t.raw_sent_weight) || num(t.profiles_received_weight),
        debit_for_us: num(t.sale_total) + num(t.paid_amount),
        credit_to_party: num(t.operation_total),
        notes: [t.directed_to, t.notes].filter(Boolean).join(' | '),
      })),
    ].sort((a, b) => String(b.date).localeCompare(String(a.date)));

    const customerSigned = custs.rows.reduce((s, r) => s + num(r.net_balance), 0);
    const supplierSigned = sups.rows.reduce((s, r) => s - num(r.net_balance), 0);
    const extrusionSigned = exts.rows.reduce((s, r) => s - num(r.net_balance), 0);
    const extrusionWeight = exts.rows.reduce((s, r) => s + num(r.remaining_weight), 0);

    return sendSuccess(res, {
      master,
      balances: {
        customer_signed: Number(customerSigned.toFixed(2)),
        supplier_signed: Number(supplierSigned.toFixed(2)),
        extrusion_signed: Number(extrusionSigned.toFixed(2)),
        extrusion_remaining_weight: Number(extrusionWeight.toFixed(3)),
        net_position_for_us: Number((customerSigned + supplierSigned + extrusionSigned).toFixed(2)),
      },
      profiles: {
        customers: custs.rows.map((r) => ({ ...r, net_balance: num(r.net_balance) })),
        suppliers: sups.rows.map((r) => ({ ...r, net_balance: num(r.net_balance) })),
        extrusion: exts.rows.map((r) => ({ ...r, net_balance: num(r.net_balance), remaining_weight: num(r.remaining_weight) })),
      },
      timeline,
      cross_settlements: settlementsRes.rows.map((s) => ({ ...s, amount: num(s.amount) })),
    });
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/factory/parties/merge
 * Merge source_master_id into target_master_id (combines aliases & re-points all role records)
 */
const mergeMasterParties = async (req, res, next) => {
  const client = await pool.connect();
  try {
    const branch_id = getEffectiveBranchId(req);
    const { target_master_id, source_master_id } = req.body;
    const targetId = parseInt(target_master_id, 10);
    const sourceId = parseInt(source_master_id, 10);

    if (!Number.isFinite(targetId) || !Number.isFinite(sourceId) || targetId === sourceId) {
      return sendError(res, 'يرجى تحديد ملفيْن مختلفيْن للدمج', 422);
    }

    await client.query('BEGIN');
    const q = await client.query(
      `SELECT * FROM factory_master_parties WHERE branch_id = $1 AND id IN ($2, $3) FOR UPDATE`,
      [branch_id, targetId, sourceId]
    );
    const target = q.rows.find((r) => r.id === targetId);
    const source = q.rows.find((r) => r.id === sourceId);
    if (!target || !source) {
      await client.query('ROLLBACK');
      return sendError(res, 'أحد الملفين غير موجود', 404);
    }

    const mergedAliases = Array.from(
      new Set([
        ...(Array.isArray(target.aliases) ? target.aliases : []),
        target.display_name,
        ...(Array.isArray(source.aliases) ? source.aliases : []),
        source.display_name,
      ].map(cleanDisplayName).filter(Boolean))
    );

    await client.query(`UPDATE factory_customers SET master_party_id = $1 WHERE branch_id = $2 AND master_party_id = $3`, [targetId, branch_id, sourceId]);
    await client.query(`UPDATE factory_suppliers SET master_party_id = $1 WHERE branch_id = $2 AND master_party_id = $3`, [targetId, branch_id, sourceId]);
    await client.query(`UPDATE factory_extrusion_suppliers SET master_party_id = $1 WHERE branch_id = $2 AND master_party_id = $3`, [targetId, branch_id, sourceId]);
    await client.query(`UPDATE factory_party_cross_settlements SET master_party_id = $1 WHERE branch_id = $2 AND master_party_id = $3`, [targetId, branch_id, sourceId]);

    await client.query(
      `UPDATE factory_master_parties SET aliases = $1::jsonb, updated_at = NOW() WHERE id = $2`,
      [JSON.stringify(mergedAliases), targetId]
    );
    await client.query(`DELETE FROM factory_master_parties WHERE id = $1`, [sourceId]);

    await client.query('COMMIT');
    return sendSuccess(res, { target_master_id: targetId, aliases: mergedAliases }, 200, `تم دمج "${source.display_name}" تحت الملف الموحد "${target.display_name}" بنجاح`);
  } catch (err) {
    await client.query('ROLLBACK');
    next(err);
  } finally {
    client.release();
  }
};

/**
 * POST /api/factory/parties/:id/cross-settlement
 * Offset balance between two roles of the same unified person (preserves overall net position)
 */
const createCrossRoleSettlement = async (req, res, next) => {
  const client = await pool.connect();
  try {
    const branch_id = getEffectiveBranchId(req);
    const masterId = parseInt(req.params.id, 10);
    const { date, from_role, to_role, amount, notes = '' } = req.body;
    const amt = Number(num(amount).toFixed(2));

    if (!['customer', 'supplier', 'extrusion'].includes(from_role) || !['customer', 'supplier', 'extrusion'].includes(to_role) || from_role === to_role) {
      return sendError(res, 'يرجى اختيار صفتيْن مختلفتيْن للمقاصة بينهما', 422);
    }
    if (amt <= 0) return sendError(res, 'مبلغ المقاصة يجب أن يكون أكبر من الصفر', 422);

    const dt = safeDate(date);
    await client.query('BEGIN');

    const mpQ = await client.query(`SELECT * FROM factory_master_parties WHERE id = $1 AND branch_id = $2`, [masterId, branch_id]);
    if (!mpQ.rows[0]) {
      await client.query('ROLLBACK');
      return sendError(res, 'الملف الموحد غير موجود', 404);
    }
    const master = mpQ.rows[0];

    const [cQ, sQ, eQ] = await Promise.all([
      client.query(`SELECT id, account_category FROM factory_customers WHERE branch_id = $1 AND master_party_id = $2 AND is_active = true ORDER BY id ASC LIMIT 1`, [branch_id, masterId]),
      client.query(`SELECT id FROM factory_suppliers WHERE branch_id = $1 AND master_party_id = $2 AND is_active = true ORDER BY id ASC LIMIT 1`, [branch_id, masterId]),
      client.query(`SELECT id FROM factory_extrusion_suppliers WHERE branch_id = $1 AND master_party_id = $2 AND is_active = true ORDER BY id ASC LIMIT 1`, [branch_id, masterId]),
    ]);

    const roleProfiles = {
      customer: cQ.rows[0] || null,
      supplier: sQ.rows[0] || null,
      extrusion: eQ.rows[0] || null,
    };

    if (!roleProfiles[from_role] || !roleProfiles[to_role]) {
      await client.query('ROLLBACK');
      return sendError(res, `هذا الشخص لا يملك حساباً مفعّلاً في صفتي "${ROLE_LABELS[from_role]}" و "${ROLE_LABELS[to_role]}"`, 400);
    }

    const linked_txs = [];
    const noteText = `مقاصة داخلية (${ROLE_LABELS[from_role]} ⟵ ${ROLE_LABELS[to_role]})${notes ? ' - ' + notes : ''}`;

    // 1. From Role: signed_for_us increases by +amt (uses party credit on from_role)
    if (from_role === 'supplier') {
      const r = await client.query(
        `INSERT INTO factory_supplier_transactions
           (branch_id, supplier_id, date, voucher_type, item_name, adjustment_amount, paid_amount, payment_method, notes, created_by)
         VALUES ($1, $2, $3, 'settlement', 'مقاصة بين الأدوار', $4, 0, 'settlement', $5, $6) RETURNING id`,
        [branch_id, roleProfiles.supplier.id, dt, amt, noteText, req.user?.id || null]
      );
      linked_txs.push({ table: 'factory_supplier_transactions', id: r.rows[0].id });
    } else if (from_role === 'extrusion') {
      const r = await client.query(
        `INSERT INTO factory_extrusion_transactions
           (branch_id, supplier_id, date, movement_type, item_name, sale_total, paid_amount, payment_channel, notes, created_by)
         VALUES ($1, $2, $3, 'adjustment', 'مقاصة بين الأدوار', $4, 0, 'cash', $5, $6) RETURNING id`,
        [branch_id, roleProfiles.extrusion.id, dt, amt, noteText, req.user?.id || null]
      );
      linked_txs.push({ table: 'factory_extrusion_transactions', id: r.rows[0].id });
    } else if (from_role === 'customer') {
      const cat = roleProfiles.customer.account_category === 'management' ? 'management' : 'sections';
      const r = await client.query(
        `INSERT INTO factory_customer_transactions
           (branch_id, customer_id, date, voucher_type, account_category, item_name, sale_total, paid_amount, description, notes, created_by)
         VALUES ($1, $2, $3, 'settlement', $4, 'مقاصة بين الأدوار', $5, 0, $6, $7, $8) RETURNING id`,
        [branch_id, roleProfiles.customer.id, dt, cat, amt, noteText, notes, req.user?.id || null]
      );
      linked_txs.push({ table: 'factory_customer_transactions', id: r.rows[0].id });
    }

    // 2. To Role: signed_for_us decreases by -amt (pays off debt / credits to_role)
    if (to_role === 'customer') {
      const cat = roleProfiles.customer.account_category === 'management' ? 'management' : 'sections';
      const r = await client.query(
        `INSERT INTO factory_customer_transactions
           (branch_id, customer_id, date, voucher_type, account_category, item_name, sale_total, paid_amount, description, notes, created_by)
         VALUES ($1, $2, $3, 'settlement', $4, 'مقاصة بين الأدوار', 0, $5, $6, $7, $8) RETURNING id`,
        [branch_id, roleProfiles.customer.id, dt, cat, amt, noteText, notes, req.user?.id || null]
      );
      linked_txs.push({ table: 'factory_customer_transactions', id: r.rows[0].id });
    } else if (to_role === 'supplier') {
      const r = await client.query(
        `INSERT INTO factory_supplier_transactions
           (branch_id, supplier_id, date, voucher_type, item_name, adjustment_amount, paid_amount, payment_method, notes, created_by)
         VALUES ($1, $2, $3, 'settlement', 'مقاصة بين الأدوار', $4, 0, 'settlement', $5, $6) RETURNING id`,
        [branch_id, roleProfiles.supplier.id, dt, -amt, noteText, req.user?.id || null]
      );
      linked_txs.push({ table: 'factory_supplier_transactions', id: r.rows[0].id });
    } else if (to_role === 'extrusion') {
      const r = await client.query(
        `INSERT INTO factory_extrusion_transactions
           (branch_id, supplier_id, date, movement_type, item_name, operation_total, paid_amount, payment_channel, notes, created_by)
         VALUES ($1, $2, $3, 'adjustment', 'مقاصة بين الأدوار', $4, 0, 'cash', $5, $6) RETURNING id`,
        [branch_id, roleProfiles.extrusion.id, dt, amt, noteText, req.user?.id || null]
      );
      linked_txs.push({ table: 'factory_extrusion_transactions', id: r.rows[0].id });
    }

    const insRes = await client.query(
      `INSERT INTO factory_party_cross_settlements (branch_id, master_party_id, date, from_role, to_role, amount, notes, linked_txs, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9) RETURNING *`,
      [branch_id, masterId, dt, from_role, to_role, amt, String(notes || '').trim(), JSON.stringify(linked_txs), req.user?.id || null]
    );

    await client.query('COMMIT');
    return sendSuccess(res, insRes.rows[0], 201, `تم تنفيذ مقاصة بقيمة ${amt.toLocaleString('en-US')} ج.م في حساب "${master.display_name}" بنجاح`);
  } catch (err) {
    await client.query('ROLLBACK');
    next(err);
  } finally {
    client.release();
  }
};

/**
 * DELETE /api/factory/parties/cross-settlement/:settlementId
 */
const deleteCrossRoleSettlement = async (req, res, next) => {
  const client = await pool.connect();
  try {
    const branch_id = getEffectiveBranchId(req);
    const sid = parseInt(req.params.settlementId, 10);
    await client.query('BEGIN');

    const q = await client.query(
      `SELECT * FROM factory_party_cross_settlements WHERE id = $1 AND branch_id = $2 FOR UPDATE`,
      [sid, branch_id]
    );
    if (!q.rows[0]) {
      await client.query('ROLLBACK');
      return sendError(res, 'سجل المقاصة غير موجود', 404);
    }
    const row = q.rows[0];
    const allowedTables = new Set(['factory_customer_transactions', 'factory_supplier_transactions', 'factory_extrusion_transactions']);

    for (const ref of (Array.isArray(row.linked_txs) ? row.linked_txs : [])) {
      if (allowedTables.has(ref.table) && Number.isFinite(Number(ref.id))) {
        await client.query(`DELETE FROM ${ref.table} WHERE id = $1 AND branch_id = $2`, [ref.id, branch_id]);
      }
    }
    await client.query(`DELETE FROM factory_party_cross_settlements WHERE id = $1`, [sid]);
    await client.query('COMMIT');
    return sendSuccess(res, null, 200, 'تم حذف المقاصة وعكس أثرها على الصفتين بنجاح');
  } catch (err) {
    await client.query('ROLLBACK');
    next(err);
  } finally {
    client.release();
  }
};

module.exports = {
  syncBranchMasterParties,
  getMasterParties,
  getMasterParty360,
  mergeMasterParties,
  createCrossRoleSettlement,
  deleteCrossRoleSettlement,
};
