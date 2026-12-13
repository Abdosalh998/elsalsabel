const bcrypt = require('bcryptjs');
const pool = require('../../config/db');

async function runSeeds() {
  const client = await pool.connect();
  try {
    console.log('🌱 Running seeds...');

    // Seed Branch 1 (الفؤاد)
    const branchResult = await client.query(`
      INSERT INTO branches (name, code, address, phone)
      VALUES ('الفؤاد', 'BRANCH_45', NULL, NULL)
      ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name
      RETURNING id;
    `);
    const branch45Id = branchResult.rows[0].id;

    // Seed Admin user (no branch)
    const adminHash = await bcrypt.hash('hamdo2026', 12);
    await client.query(`
      INSERT INTO users (username, password_hash, role, branch_id, full_name)
      VALUES ('samh', $1, 'admin', NULL, 'المدير العام')
      ON CONFLICT (username) DO UPDATE SET password_hash = EXCLUDED.password_hash;
    `, [adminHash]);

    // Seed Branch 1 (الفؤاد) user
    const branch45Hash = await bcrypt.hash('a45n2026', 12);
    await client.query(`
      INSERT INTO users (username, password_hash, role, branch_id, full_name)
      VALUES ('admin45', $1, 'branch_user', $2, 'مسؤول الفؤاد')
      ON CONFLICT (username) DO UPDATE SET password_hash = EXCLUDED.password_hash, full_name = EXCLUDED.full_name;
    `, [branch45Hash, branch45Id]);

    // Seed Branch 2 (الفتح)
    const branch45_2Result = await client.query(`
      INSERT INTO branches (name, code, address, phone)
      VALUES ('الفتح', 'BRANCH_45_2', NULL, NULL)
      ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name
      RETURNING id;
    `);
    const branch45_2Id = branch45_2Result.rows[0].id;

    // Seed Branch 2 (الفتح) user
    const branch45_2Hash = await bcrypt.hash('a45n2026-2', 12);
    await client.query(`
      INSERT INTO users (username, password_hash, role, branch_id, full_name)
      VALUES ('admin45-2', $1, 'branch_user', $2, 'مسؤول الفتح')
      ON CONFLICT (username) DO UPDATE SET password_hash = EXCLUDED.password_hash, full_name = EXCLUDED.full_name;
    `, [branch45_2Hash, branch45_2Id]);

    // Seed Factory Branch (فرع المصنع)
    const factoryBranchResult = await client.query(`
      INSERT INTO branches (name, code, branch_type, address, phone)
      VALUES ('المصنع', 'FACTORY', 'factory', NULL, NULL)
      ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, branch_type = 'factory'
      RETURNING id;
    `);
    const factoryBranchId = factoryBranchResult.rows[0].id;

    // Seed Factory Branch user (factory / fact2026)
    const factoryHash = await bcrypt.hash('fact2026', 12);
    await client.query(`
      INSERT INTO users (username, password_hash, role, branch_id, full_name)
      VALUES ('factory', $1, 'branch_user', $2, 'مسؤول المصنع')
      ON CONFLICT (username) DO UPDATE SET password_hash = EXCLUDED.password_hash, branch_id = EXCLUDED.branch_id;
    `, [factoryHash, factoryBranchId]);

    // Seed IT Support user (it / support2026) — independent support role, NOT a branch
    const itHash = await bcrypt.hash('support2026', 12);
    await client.query(`
      INSERT INTO users (username, password_hash, role, branch_id, full_name)
      VALUES ('it', $1, 'it_support', NULL, 'فريق الدعم الفني (IT)')
      ON CONFLICT (username) DO UPDATE SET password_hash = EXCLUDED.password_hash, role = 'it_support', branch_id = NULL, full_name = EXCLUDED.full_name;
    `, [itHash]);

    // Seed default payment types for Branch 45, Branch 45 -2, & Factory
    const paymentTypes = [
      { name: 'كاش', channel: 'cash' },
      { name: 'محفظة إلكترونية', channel: 'wallet' },
      { name: 'انستاباي', channel: 'instapay' },
      { name: 'إيداع بنكي', channel: 'bank' }
    ];
    for (const bId of [branch45Id, branch45_2Id, factoryBranchId]) {
      for (const pt of paymentTypes) {
        await client.query(`
          INSERT INTO payment_types (branch_id, name, channel, is_system)
          VALUES ($1, $2, $3, true)
          ON CONFLICT (branch_id, name) DO UPDATE SET channel = EXCLUDED.channel;
        `, [bId, pt.name, pt.channel]);
      }
    }

    console.log(`✅ Seeds completed. Al-Fouad ID: ${branch45Id}, Al-Fath ID: ${branch45_2Id}, Factory ID: ${factoryBranchId}`);
  } catch (err) {
    console.error('❌ Seed error:', err.message);
    throw err;
  } finally {
    client.release();
  }
}

module.exports = runSeeds;
