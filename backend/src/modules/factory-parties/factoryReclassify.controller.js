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

const SOURCE_ROLES = ['customer', 'supplier', 'extrusion'];
const TARGET_ROLES = ['customer_sections', 'customer_management', 'supplier', 'extrusion'];

const ROLE_ARABIC = {
  customer: 'العملاء',
  customer_sections: 'عملاء القطاعات',
  customer_management: 'عملاء الإدارة',
  supplier: 'موردين الخامات',
  extrusion: 'تشغيل القطاعات',
};

const makeCode = (prefix) => `${prefix}-${Date.now().toString(36).toUpperCase().slice(-5)}${Math.floor(10 + Math.random() * 89)}`;

/**
 * Ensures or fetches a factory_master_parties record for a clean name in the branch.
 */
async function ensureMasterParty(client, branch_id, preferredMasterId, displayName, phone = '') {
  if (preferredMasterId) {
    const chk = await client.query(
      `SELECT * FROM factory_master_parties WHERE id = $1 AND branch_id = $2`,
      [preferredMasterId, branch_id]
    );
    if (chk.rows.length > 0) return chk.rows[0];
  }

  const clean = cleanDisplayName(displayName);
  const norm = normalizeArabicName(clean);
  if (!norm) return null;

  const existing = await client.query(
    `SELECT * FROM factory_master_parties
     WHERE branch_id = $1 AND is_active = true
       AND (normalized_name = $2 OR aliases ? $3)
     LIMIT 1`,
    [branch_id, norm, clean]
  );
  if (existing.rows.length > 0) return existing.rows[0];

  const ins = await client.query(
    `INSERT INTO factory_master_parties (branch_id, display_name, normalized_name, aliases, phone)
     VALUES ($1, $2, $3, $4::jsonb, $5)
     ON CONFLICT (branch_id, normalized_name) DO UPDATE SET is_active = true, updated_at = NOW()
     RETURNING *`,
    [branch_id, clean, norm, JSON.stringify([clean]), String(phone || '').trim()]
  );
  return ins.rows[0];
}

/**
 * Finds or creates a target profile in customer / supplier / extrusion linked to masterParty.
 */
async function resolveTargetProfile(client, branch_id, targetRole, masterParty, displayName, phone = '', address = '') {
  const clean = cleanDisplayName(displayName || masterParty?.display_name || '');
  const norm = normalizeArabicName(clean);

  if (targetRole === 'customer_sections' || targetRole === 'customer_management') {
    const targetCat = targetRole === 'customer_sections' ? 'sections' : 'management';
    let rows = [];
    if (masterParty) {
      const r = await client.query(
        `SELECT * FROM factory_customers WHERE branch_id = $1 AND master_party_id = $2 AND is_active = true ORDER BY id ASC LIMIT 1`,
        [branch_id, masterParty.id]
      );
      rows = r.rows;
    }
    if (rows.length === 0) {
      const all = await client.query(
        `SELECT * FROM factory_customers WHERE branch_id = $1 AND is_active = true`,
        [branch_id]
      );
      const match = all.rows.find((c) => normalizeArabicName(c.name) === norm);
      if (match) rows = [match];
    }

    if (rows.length > 0) {
      const cur = rows[0];
      const nextCat = cur.account_category === targetCat ? targetCat : 'both';
      const upd = await client.query(
        `UPDATE factory_customers
         SET account_category = $1,
             master_party_id = COALESCE(master_party_id, $2),
             updated_at = NOW()
         WHERE id = $3
         RETURNING *`,
        [nextCat, masterParty?.id || null, cur.id]
      );
      return { profile: upd.rows[0], created: false };
    }

    const ins = await client.query(
      `INSERT INTO factory_customers (branch_id, master_party_id, customer_code, name, phone, address, account_category, opening_balance)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 0)
       RETURNING *`,
      [branch_id, masterParty?.id || null, makeCode('CUS-MV'), clean, String(phone || ''), String(address || ''), targetCat]
    );
    return { profile: ins.rows[0], created: true };
  }

  if (targetRole === 'supplier') {
    let rows = [];
    if (masterParty) {
      const r = await client.query(
        `SELECT * FROM factory_suppliers WHERE branch_id = $1 AND master_party_id = $2 AND is_active = true ORDER BY id ASC LIMIT 1`,
        [branch_id, masterParty.id]
      );
      rows = r.rows;
    }
    if (rows.length === 0) {
      const all = await client.query(
        `SELECT * FROM factory_suppliers WHERE branch_id = $1 AND is_active = true`,
        [branch_id]
      );
      const match = all.rows.find((s) => normalizeArabicName(s.name) === norm);
      if (match) rows = [match];
    }
    if (rows.length > 0) {
      const cur = rows[0];
      if (!cur.master_party_id && masterParty) {
        await client.query(`UPDATE factory_suppliers SET master_party_id = $1 WHERE id = $2`, [masterParty.id, cur.id]);
      }
      return { profile: cur, created: false };
    }

    const ins = await client.query(
      `INSERT INTO factory_suppliers (branch_id, master_party_id, supplier_code, name, phone, address, opening_balance)
       VALUES ($1, $2, $3, $4, $5, $6, 0)
       RETURNING *`,
      [branch_id, masterParty?.id || null, makeCode('SUP-MV'), clean, String(phone || ''), String(address || '')]
    );
    return { profile: ins.rows[0], created: true };
  }

  // targetRole === 'extrusion'
  let rows = [];
  if (masterParty) {
    const r = await client.query(
      `SELECT * FROM factory_extrusion_suppliers WHERE branch_id = $1 AND master_party_id = $2 AND is_active = true ORDER BY id ASC LIMIT 1`,
      [branch_id, masterParty.id]
    );
    rows = r.rows;
  }
  if (rows.length === 0) {
    const all = await client.query(
      `SELECT * FROM factory_extrusion_suppliers WHERE branch_id = $1 AND is_active = true`,
      [branch_id]
    );
    const match = all.rows.find((e) => normalizeArabicName(e.name) === norm);
    if (match) rows = [match];
  }
  if (rows.length > 0) {
    const cur = rows[0];
    if (!cur.master_party_id && masterParty) {
      await client.query(`UPDATE factory_extrusion_suppliers SET master_party_id = $1 WHERE id = $2`, [masterParty.id, cur.id]);
    }
    return { profile: cur, created: false };
  }

  const ins = await client.query(
    `INSERT INTO factory_extrusion_suppliers (branch_id, master_party_id, supplier_code, name, phone, address, opening_weight_balance, opening_money_balance, has_sales_mode)
     VALUES ($1, $2, $3, $4, $5, $6, 0, 0, false)
     RETURNING *`,
    [branch_id, masterParty?.id || null, makeCode('EXT-MV'), clean, String(phone || ''), String(address || '')]
  );
  return { profile: ins.rows[0], created: true };
}

/**
 * Re-computes customer.account_category ('sections' | 'management' | 'both') based on remaining transactions.
 */
async function refreshCustomerCategory(client, branch_id, customerId, fallbackCat = 'sections') {
  const catsRes = await client.query(
    `SELECT DISTINCT COALESCE(NULLIF(account_category, ''), 'sections') AS cat
     FROM factory_customer_transactions
     WHERE customer_id = $1 AND branch_id = $2`,
    [customerId, branch_id]
  );
  const cats = catsRes.rows.map((r) => r.cat);
  let nextCat = fallbackCat;
  if (cats.includes('sections') && cats.includes('management')) nextCat = 'both';
  else if (cats.includes('management')) nextCat = 'management';
  else if (cats.includes('sections')) nextCat = 'sections';

  await client.query(
    `UPDATE factory_customers SET account_category = $1, updated_at = NOW() WHERE id = $2 AND branch_id = $3`,
    [nextCat, customerId, branch_id]
  );
}

/**
 * POST /api/factory/parties/reclassify
 * Moves selected transactions (or all transactions + opening balance of a profile)
 * from any Factory module ('customer' | 'supplier' | 'extrusion')
 * to any target role ('customer_sections' | 'customer_management' | 'supplier' | 'extrusion').
 */
const reclassifyRecords = async (req, res, next) => {
  const client = await pool.connect();
  try {
    const branch_id = getEffectiveBranchId(req);
    const {
      source_role,
      source_profile_id = null,
      transaction_ids = [],
      all_for_source = false,
      target_role,
      target_name = '',
      deactivate_empty_source = true,
    } = req.body || {};

    if (!SOURCE_ROLES.includes(source_role)) {
      return sendError(res, 'source_role غير صالح (customer | supplier | extrusion)', 400);
    }
    if (!TARGET_ROLES.includes(target_role)) {
      return sendError(res, 'target_role غير صالح (customer_sections | customer_management | supplier | extrusion)', 400);
    }

    const txIds = Array.isArray(transaction_ids)
      ? transaction_ids.map((x) => parseInt(x, 10)).filter((n) => Number.isInteger(n) && n > 0)
      : [];

    if (!all_for_source && txIds.length === 0) {
      return sendError(res, 'يجب تحديد حركات للنقل أو تفعيل نقل كامل الحساب', 400);
    }
    if (all_for_source && !source_profile_id) {
      return sendError(res, 'يجب تحديد source_profile_id عند نقل كامل الحساب', 400);
    }

    // Prevent no-op self move on supplier/extrusion unless moving between customer sections & management
    if (
      (source_role === 'supplier' && target_role === 'supplier') ||
      (source_role === 'extrusion' && target_role === 'extrusion')
    ) {
      return sendError(res, 'القسم الهدف مطابق للقسم الحالي بالفعل', 400);
    }

    await client.query('BEGIN');

    // ─── FAST PATH: Customer transactions moving between 'sections' and 'management' ───
    if (source_role === 'customer' && (target_role === 'customer_sections' || target_role === 'customer_management')) {
      const targetCat = target_role === 'customer_sections' ? 'sections' : 'management';
      let affectedCustomerIds = [];
      let movedCount = 0;

      if (all_for_source && source_profile_id) {
        const upd = await client.query(
          `UPDATE factory_customer_transactions
           SET account_category = $1, updated_at = NOW()
           WHERE branch_id = $2 AND customer_id = $3
           RETURNING id`,
          [targetCat, branch_id, source_profile_id]
        );
        movedCount = upd.rows.length;
        affectedCustomerIds = [parseInt(source_profile_id, 10)];
      } else {
        const upd = await client.query(
          `UPDATE factory_customer_transactions
           SET account_category = $1, updated_at = NOW()
           WHERE branch_id = $2 AND id = ANY($3::int[])
           RETURNING id, customer_id`,
          [targetCat, branch_id, txIds]
        );
        movedCount = upd.rows.length;
        affectedCustomerIds = [...new Set(upd.rows.map((r) => r.customer_id))];
      }

      for (const cid of affectedCustomerIds) {
        await refreshCustomerCategory(client, branch_id, cid, targetCat);
      }

      await client.query('COMMIT');
      return sendSuccess(res, {
        fast_path: true,
        moved_count: movedCount,
        target_role,
        affected_customer_ids: affectedCustomerIds,
      }, 200, `تم نقل ${movedCount} حركة إلى ${ROLE_ARABIC[target_role]} بنجاح`);
    }

    // ─── CROSS-MODULE PATH ───
    const srcTable =
      source_role === 'customer'
        ? { p: 'factory_customers', t: 'factory_customer_transactions', fk: 'customer_id' }
        : source_role === 'supplier'
          ? { p: 'factory_suppliers', t: 'factory_supplier_transactions', fk: 'supplier_id' }
          : { p: 'factory_extrusion_suppliers', t: 'factory_extrusion_transactions', fk: 'supplier_id' };

    let txRows = [];
    if (all_for_source && source_profile_id) {
      const r = await client.query(
        `SELECT * FROM ${srcTable.t} WHERE branch_id = $1 AND ${srcTable.fk} = $2 ORDER BY date ASC, id ASC`,
        [branch_id, source_profile_id]
      );
      txRows = r.rows;
    } else {
      const r = await client.query(
        `SELECT * FROM ${srcTable.t} WHERE branch_id = $1 AND id = ANY($2::int[]) ORDER BY date ASC, id ASC`,
        [branch_id, txIds]
      );
      txRows = r.rows;
    }

    // Collect distinct source profile IDs (handles zero-tx profile move when all_for_source is true)
    const profileIds = [...new Set([
      ...(txRows.map((r) => r[srcTable.fk])),
      ...(all_for_source && source_profile_id ? [parseInt(source_profile_id, 10)] : []),
    ])];

    if (profileIds.length === 0) {
      await client.query('ROLLBACK');
      return sendError(res, 'لم يتم العثور على سجلات أو حسابات للنقل', 404);
    }

    const profilesRes = await client.query(
      `SELECT * FROM ${srcTable.p} WHERE branch_id = $1 AND id = ANY($2::int[])`,
      [branch_id, profileIds]
    );
    const profilesById = new Map(profilesRes.rows.map((p) => [p.id, p]));

    if (profilesById.size === 0) {
      await client.query('ROLLBACK');
      return sendError(res, 'الحساب المصدر غير موجود في هذا الفرع', 404);
    }

    const movedIds = [];
    const targetProfiles = [];
    const deactivatedProfiles = [];
    let needsSalesMode = false;

    for (const srcProfId of profileIds) {
      const srcProf = profilesById.get(srcProfId);
      if (!srcProf) continue;

      const profTx = txRows.filter((t) => t[srcTable.fk] === srcProfId);
      const effectiveTargetName = cleanDisplayName(target_name || srcProf.name);
      const mp = await ensureMasterParty(client, branch_id, srcProf.master_party_id, effectiveTargetName, srcProf.phone);
      const { profile: targetProf } = await resolveTargetProfile(
        client, branch_id, target_role, mp, effectiveTargetName, srcProf.phone, srcProf.address
      );
      targetProfiles.push(targetProf);

      // Transfer opening balance if moving the entire profile
      if (all_for_source) {
        if (source_role === 'extrusion') {
          const opMoney = num(srcProf.opening_money_balance);
          if (opMoney !== 0) {
            if (target_role === 'customer_sections' || target_role === 'customer_management') {
              await client.query(`UPDATE factory_customers SET opening_balance = COALESCE(opening_balance, 0) + $1 WHERE id = $2`, [opMoney, targetProf.id]);
            } else if (target_role === 'supplier') {
              await client.query(`UPDATE factory_suppliers SET opening_balance = COALESCE(opening_balance, 0) + $1 WHERE id = $2`, [opMoney, targetProf.id]);
            }
            await client.query(`UPDATE factory_extrusion_suppliers SET opening_money_balance = 0, opening_weight_balance = 0 WHERE id = $1`, [srcProf.id]);
          }
        } else {
          const opBal = num(srcProf.opening_balance);
          if (opBal !== 0) {
            if (target_role === 'customer_sections' || target_role === 'customer_management') {
              await client.query(`UPDATE factory_customers SET opening_balance = COALESCE(opening_balance, 0) + $1 WHERE id = $2`, [opBal, targetProf.id]);
            } else if (target_role === 'supplier') {
              await client.query(`UPDATE factory_suppliers SET opening_balance = COALESCE(opening_balance, 0) + $1 WHERE id = $2`, [opBal, targetProf.id]);
            } else if (target_role === 'extrusion') {
              await client.query(`UPDATE factory_extrusion_suppliers SET opening_money_balance = COALESCE(opening_money_balance, 0) + $1 WHERE id = $2`, [opBal, targetProf.id]);
            }
            await client.query(`UPDATE ${srcTable.p} SET opening_balance = 0 WHERE id = $1`, [srcProf.id]);
          }
        }
      }

      // Translate each transaction row
      for (const r of profTx) {
        const tagNote = `[منقول من ${ROLE_ARABIC[source_role]}]`;
        const mergedNotes = [String(r.notes || '').trim(), tagNote].filter(Boolean).join(' ').trim();

        // Extract canonical quantities
        let cSaleW = 0; let cSaleP = 0; let cSaleTotal = 0;
        let cPurW = 0; let cPurP = 0; let cPurTotal = 0;
        let cPaid = num(r.paid_amount);
        let cRawSentW = 0; let cSalsabeelW = 0;
        let cItem = String(r.item_name || '').trim();
        let cVoucher = String(r.voucher_type || r.movement_type || '').trim();
        let cChannel = String(r.payment_channel || r.payment_method || 'cash').trim();
        let cRef = String(r.reference_number || '').trim();

        if (source_role === 'customer') {
          cSaleW = num(r.sale_net_weight) || num(r.sale_weight);
          cSaleP = num(r.sale_price);
          cSaleTotal = num(r.sale_total);
          cPurW = num(r.purchase_net_weight) || num(r.purchase_weight);
          cPurP = num(r.purchase_price);
          cPurTotal = num(r.purchase_total);
        } else if (source_role === 'supplier') {
          cPurW = num(r.net_weight) || num(r.actual_weight);
          cSalsabeelW = num(r.salsabeel_weight);
          cPurP = num(r.unit_price);
          cPurTotal = num(r.total_amount);
        } else {
          // source_role === 'extrusion'
          cRawSentW = num(r.raw_sent_weight);
          cSalsabeelW = num(r.salsabeel_weight);
          cPurW = num(r.profiles_received_weight);
          cPurP = num(r.operation_price);
          cPurTotal = num(r.operation_total);
          cSaleW = num(r.sale_weight);
          cSaleP = num(r.sale_price);
          cSaleTotal = num(r.sale_total);
        }

        // Insert into target table
        if (target_role === 'customer_sections' || target_role === 'customer_management') {
          const targetCat = target_role === 'customer_sections' ? 'sections' : 'management';
          const outSaleW = cSaleW > 0 ? cSaleW : (source_role === 'extrusion' && cRawSentW > 0 && cPurTotal === 0 ? cRawSentW : 0);
          const outSaleP = cSaleP;
          const outSaleTotal = cSaleTotal;
          const outPurW = cPurW;
          const outPurP = cPurP;
          const outPurTotal = cPurTotal;

          await client.query(
            `INSERT INTO factory_customer_transactions (
              branch_id, customer_id, date, voucher_type, account_category, item_name,
              sale_weight, sale_return_weight, sale_weight_discount, sale_net_weight, sale_price, allowed_discount, sale_total,
              purchase_weight, purchase_return_weight, purchase_weight_discount, purchase_net_weight, purchase_price, purchase_total,
              paid_amount, payment_channel, reference_number, notes, created_by, import_batch_id, import_source_key
            ) VALUES ($1,$2,$3,$4,$5,$6, $7,0,0,$7,$8,0,$9, $10,0,0,$10,$11,$12, $13,$14,$15,$16,$17,$18,$19)`,
            [
              branch_id, targetProf.id, safeDate(r.date),
              cVoucher || (outSaleTotal > 0 ? 'مبيعات' : outPurTotal > 0 ? 'توريد' : 'تحصيل'),
              targetCat, cItem,
              outSaleW, outSaleP, outSaleTotal,
              outPurW, outPurP, outPurTotal,
              cPaid, cChannel, cRef, mergedNotes,
              req.user?.id || null, r.import_batch_id || null, r.import_source_key || null,
            ]
          );
          await refreshCustomerCategory(client, branch_id, targetProf.id, targetCat);
        } else if (target_role === 'supplier') {
          const outWeight = cPurW > 0 ? cPurW : cSaleW > 0 ? cSaleW : cRawSentW;
          const outPrice = cPurP > 0 ? cPurP : cSaleP;
          const outTotal = cPurTotal > 0 ? cPurTotal : cSaleTotal;

          await client.query(
            `INSERT INTO factory_supplier_transactions (
              branch_id, supplier_id, date, voucher_type, item_name,
              port_weight, car_shortage, actual_weight, salsabeel_weight, return_weight, discount_weight, net_weight,
              unit_price, total_amount, adjustment_amount, paid_amount, payment_method, notes, notes_2,
              created_by, import_batch_id, import_source_key
            ) VALUES ($1,$2,$3,$4,$5, $6,0,$6,$7,0,0,$6, $8,$9,0,$10,$11,$12,$13, $14,$15,$16)`,
            [
              branch_id, targetProf.id, safeDate(r.date),
              cVoucher || (outTotal > 0 ? 'توريد خامات' : 'دفعة'),
              cItem, outWeight, cSalsabeelW,
              outPrice, outTotal, cPaid, cChannel, mergedNotes, String(r.notes_2 || ''),
              req.user?.id || null, r.import_batch_id || null, r.import_source_key || null,
            ]
          );
        } else {
          // target_role === 'extrusion'
          let movement_type = 'payment';
          if (cSaleTotal > 0 || cSaleW > 0) {
            movement_type = 'sale';
            needsSalesMode = true;
          } else if (cPurTotal > 0 || cPurW > 0) {
            movement_type = 'profiles_received';
          } else if (cRawSentW > 0) {
            movement_type = 'raw_sent';
          }

          await client.query(
            `INSERT INTO factory_extrusion_transactions (
              branch_id, supplier_id, date, movement_type, item_name,
              raw_sent_weight, salsabeel_weight, profiles_received_weight, operation_price, operation_total,
              sale_weight, sale_price, sale_total, paid_amount, payment_channel, reference_number, notes,
              created_by, import_batch_id, import_source_key
            ) VALUES ($1,$2,$3,$4,$5, $6,$7,$8,$9,$10, $11,$12,$13,$14,$15,$16,$17, $18,$19,$20)`,
            [
              branch_id, targetProf.id, safeDate(r.date), movement_type, cItem,
              cRawSentW, cSalsabeelW, cPurW, cPurP, cPurTotal,
              cSaleW, cSaleP, cSaleTotal, cPaid, cChannel, cRef, mergedNotes,
              req.user?.id || null, r.import_batch_id || null, r.import_source_key || null,
            ]
          );

          if (needsSalesMode) {
            await client.query(`UPDATE factory_extrusion_suppliers SET has_sales_mode = true WHERE id = $1`, [targetProf.id]);
          }
        }

        movedIds.push(r.id);
      }

      // Delete moved source rows
      if (profTx.length > 0) {
        const idsToDel = profTx.map((t) => t.id);
        await client.query(`DELETE FROM ${srcTable.t} WHERE branch_id = $1 AND id = ANY($2::int[])`, [branch_id, idsToDel]);
      }

      // Re-evaluate source customer category or deactivate empty source profile
      const remRes = await client.query(
        `SELECT COUNT(*)::int AS cnt FROM ${srcTable.t} WHERE branch_id = $1 AND ${srcTable.fk} = $2`,
        [branch_id, srcProf.id]
      );
      const remCount = remRes.rows[0]?.cnt || 0;
      const srcOpening =
        source_role === 'extrusion'
          ? Math.abs(num(srcProf.opening_money_balance)) + Math.abs(num(srcProf.opening_weight_balance))
          : Math.abs(num(srcProf.opening_balance));

      if (remCount === 0 && (srcOpening === 0 || all_for_source) && deactivate_empty_source !== false) {
        await client.query(`UPDATE ${srcTable.p} SET is_active = false, updated_at = NOW() WHERE id = $1`, [srcProf.id]);
        deactivatedProfiles.push(srcProf.id);
      } else if (source_role === 'customer') {
        await refreshCustomerCategory(client, branch_id, srcProf.id);
      }
    }

    await syncBranchMasterParties(client, branch_id);
    await client.query('COMMIT');

    const primaryTarget = targetProfiles[0] || null;
    return sendSuccess(res, {
      fast_path: false,
      moved_count: movedIds.length,
      target_role,
      target_profile_id: primaryTarget?.id || null,
      target_profile_name: primaryTarget?.name || cleanDisplayName(target_name),
      deactivated_source_profiles: deactivatedProfiles,
    }, 200, `تم نقل ${movedIds.length} حركة إلى ${ROLE_ARABIC[target_role]} بنجاح`);
  } catch (err) {
    await client.query('ROLLBACK');
    next(err);
  } finally {
    client.release();
  }
};

module.exports = {
  reclassifyRecords,
};
