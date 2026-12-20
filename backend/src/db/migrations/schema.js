const pool = require('../../config/db');

async function runMigrations() {
  const client = await pool.connect();
  try {
    console.log('🔄 Running migrations...');

    await client.query(`
      -- Branches table (multi-branch architecture)
      CREATE TABLE IF NOT EXISTS branches (
        id SERIAL PRIMARY KEY,
        name VARCHAR(100) NOT NULL,
        code VARCHAR(20) NOT NULL UNIQUE,
        address TEXT,
        phone VARCHAR(20),
        is_active BOOLEAN DEFAULT true,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );

      -- Users table (role-based)
      CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        username VARCHAR(50) NOT NULL UNIQUE,
        password_hash VARCHAR(255) NOT NULL,
        role VARCHAR(20) NOT NULL CHECK (role IN ('admin', 'branch_user', 'it_support')),
        branch_id INTEGER REFERENCES branches(id) ON DELETE SET NULL,
        full_name VARCHAR(100),
        is_active BOOLEAN DEFAULT true,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );

      -- Customers table
      CREATE TABLE IF NOT EXISTS customers (
        id SERIAL PRIMARY KEY,
        branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        name VARCHAR(150) NOT NULL,
        phone VARCHAR(20),
        total_payments NUMERIC(15,2) DEFAULT 0,
        customer_total NUMERIC(15,2) DEFAULT 0,
        is_active BOOLEAN DEFAULT true,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );

      -- Customer balances table
      CREATE TABLE IF NOT EXISTS customer_balances (
        id SERIAL PRIMARY KEY,
        branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        date DATE NOT NULL,
        customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
        invoice_amount NUMERIC(15,2) DEFAULT 0,
        paid_amount NUMERIC(15,2) DEFAULT 0,
        remaining_balance NUMERIC(15,2) DEFAULT 0,
        customer_credit NUMERIC(15,2) DEFAULT 0,
        source_type VARCHAR(30) DEFAULT 'manual',
        source_id INTEGER,
        notes TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );

      -- Inventory table
      CREATE TABLE IF NOT EXISTS inventory (
        id SERIAL PRIMARY KEY,
        branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        date DATE NOT NULL,
        company VARCHAR(150),
        product VARCHAR(150) NOT NULL,
        weight_quantity NUMERIC(15,3) DEFAULT 0,
        count INTEGER DEFAULT 0,
        roll_price NUMERIC(15,2) DEFAULT 0,
        issued_quantity NUMERIC(15,3) DEFAULT 0,
        available_quantity NUMERIC(15,3) GENERATED ALWAYS AS (weight_quantity - issued_quantity) STORED,
        total NUMERIC(15,2) DEFAULT 0,
        notes TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );

      -- Payment types table (user-extensible)
      CREATE TABLE IF NOT EXISTS payment_types (
        id SERIAL PRIMARY KEY,
        branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        name VARCHAR(50) NOT NULL,
        is_system BOOLEAN DEFAULT false,
        is_active BOOLEAN DEFAULT true,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );

      -- Treasury table
      CREATE TABLE IF NOT EXISTS treasury (
        id SERIAL PRIMARY KEY,
        branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        date DATE NOT NULL,
        customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
        payment_type_id INTEGER REFERENCES payment_types(id) ON DELETE RESTRICT,
        amount NUMERIC(15,2) NOT NULL,
        treasury_balance NUMERIC(15,2) DEFAULT 0,
        notes TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );

      -- Expenses table
      CREATE TABLE IF NOT EXISTS expenses (
        id SERIAL PRIMARY KEY,
        branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        date DATE NOT NULL,
        description VARCHAR(255) NOT NULL,
        amount NUMERIC(15,2) NOT NULL,
        treasury_balance_before NUMERIC(15,2) DEFAULT 0,
        treasury_balance_after NUMERIC(15,2) DEFAULT 0,
        notes TEXT,
        override_reason TEXT,
        payment_type_id INTEGER REFERENCES payment_types(id) ON DELETE SET NULL,
        channel VARCHAR(30) DEFAULT 'cash',
        recipient_name VARCHAR(255),
        items JSONB DEFAULT '[]',
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );

      -- Sales invoices table
      CREATE TABLE IF NOT EXISTS sales (
        id SERIAL PRIMARY KEY,
        branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        invoice_number INTEGER NOT NULL,
        date DATE NOT NULL,
        customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
        inventory_id INTEGER REFERENCES inventory(id) ON DELETE SET NULL,
        quantity NUMERIC(15,3) NOT NULL,
        unit_price NUMERIC(15,2) NOT NULL,
        total NUMERIC(15,2) NOT NULL,
        paid_amount NUMERIC(15,2) DEFAULT 0,
        remaining_balance NUMERIC(15,2) DEFAULT 0,
        customer_credit NUMERIC(15,2) DEFAULT 0,
        notes TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW(),
        UNIQUE(branch_id, invoice_number)
      );

      -- Purchases table
      CREATE TABLE IF NOT EXISTS purchases (
        id SERIAL PRIMARY KEY,
        branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        date DATE NOT NULL,
        customer_id INTEGER REFERENCES customers(id) ON DELETE RESTRICT,
        product VARCHAR(150),
        quantity NUMERIC(15,3) DEFAULT 0,
        discount NUMERIC(15,2) DEFAULT 0,
        quantity_after_discount NUMERIC(15,3) DEFAULT 0,
        total NUMERIC(15,2) NOT NULL,
        treasury_balance NUMERIC(15,2) DEFAULT 0,
        notes TEXT,
        credit_used NUMERIC(15,2) DEFAULT 0,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);

    // Fix existing DB: make customer_id nullable if it was NOT NULL
    await client.query(`
      ALTER TABLE purchases ALTER COLUMN customer_id DROP NOT NULL;
      ALTER TABLE purchases ADD COLUMN IF NOT EXISTS transferred_to_inventory BOOLEAN DEFAULT false;
      ALTER TABLE purchases ADD COLUMN IF NOT EXISTS inventory_id INTEGER REFERENCES inventory(id) ON DELETE SET NULL;
    `).catch(() => { }); // ignore if already nullable

    // Add sale_items table for multi-item invoice support
    await client.query(`
      CREATE TABLE IF NOT EXISTS sale_items (
        id SERIAL PRIMARY KEY,
        sale_id INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
        branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        inventory_id INTEGER REFERENCES inventory(id) ON DELETE SET NULL,
        quantity NUMERIC(15,3) NOT NULL DEFAULT 0,
        unit_price NUMERIC(15,2) NOT NULL DEFAULT 0,
        total NUMERIC(15,2) NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );
    `).catch(() => { }); // ignore if already exists

    // Make old single-product columns nullable on sales (backward compat)
    await client.query(`
      ALTER TABLE sales ALTER COLUMN inventory_id DROP NOT NULL;
      ALTER TABLE sales ALTER COLUMN quantity DROP NOT NULL;
      ALTER TABLE sales ALTER COLUMN unit_price DROP NOT NULL;
    `).catch(() => { });
    await client.query(`
      ALTER TABLE sales ALTER COLUMN quantity SET DEFAULT 0;
      ALTER TABLE sales ALTER COLUMN unit_price SET DEFAULT 0;
    `).catch(() => { });

    // Backfill old sales rows into sale_items if any exist
    await client.query(`
      INSERT INTO sale_items (sale_id, branch_id, inventory_id, quantity, unit_price, total, created_at)
      SELECT s.id, s.branch_id, s.inventory_id, COALESCE(s.quantity, 1), COALESCE(s.unit_price, s.total), s.total, s.created_at
      FROM sales s
      WHERE s.inventory_id IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM sale_items si WHERE si.sale_id = s.id);
    `).catch(() => { });

    // Phase 1: Inventory improvements (image, price_per_kg, weight tracking)
    await client.query(`
      ALTER TABLE inventory ADD COLUMN IF NOT EXISTS image_url TEXT;
      ALTER TABLE inventory ADD COLUMN IF NOT EXISTS price_per_kg NUMERIC(15,2) DEFAULT 0;
      ALTER TABLE inventory ALTER COLUMN roll_price DROP NOT NULL;
      ALTER TABLE inventory ALTER COLUMN count DROP NOT NULL;
    `).catch(() => { });

    // Phase 1: Payment Channels (cash, wallet, instapay)
    await client.query(`
      ALTER TABLE payment_types ADD COLUMN IF NOT EXISTS channel VARCHAR(20) DEFAULT 'cash';
      
      UPDATE payment_types SET channel = 'cash' WHERE name ILIKE '%كاش%' OR name ILIKE '%نقدي%' OR name ILIKE '%cash%';
      UPDATE payment_types SET channel = 'instapay' WHERE name ILIKE '%انستا%' OR name ILIKE '%insta%';
      UPDATE payment_types SET channel = 'wallet' WHERE name ILIKE '%محفظ%' OR name ILIKE '%فودافون%' OR name ILIKE '%wallet%';

      ALTER TABLE expenses ADD COLUMN IF NOT EXISTS payment_type_id INTEGER REFERENCES payment_types(id) ON DELETE SET NULL;
      ALTER TABLE expenses ADD COLUMN IF NOT EXISTS channel VARCHAR(20) DEFAULT 'cash';

      ALTER TABLE purchases ADD COLUMN IF NOT EXISTS payment_type_id INTEGER REFERENCES payment_types(id) ON DELETE SET NULL;
      ALTER TABLE purchases ADD COLUMN IF NOT EXISTS channel VARCHAR(20) DEFAULT 'cash';

      ALTER TABLE treasury ADD COLUMN IF NOT EXISTS channel VARCHAR(20) DEFAULT 'cash';
      UPDATE treasury t SET channel = COALESCE(pt.channel, 'cash') FROM payment_types pt WHERE t.payment_type_id = pt.id AND (t.channel IS NULL OR t.channel = 'cash');

      -- Deduplicate payment_types safely
      UPDATE treasury t
      SET payment_type_id = min_pt.min_id
      FROM (
        SELECT name, branch_id, MIN(id) as min_id
        FROM payment_types
        GROUP BY name, branch_id
      ) min_pt
      JOIN payment_types pt ON pt.name = min_pt.name AND pt.branch_id = min_pt.branch_id
      WHERE t.payment_type_id = pt.id AND t.payment_type_id != min_pt.min_id;

      DELETE FROM payment_types pt1
      USING payment_types pt2
      WHERE pt1.branch_id = pt2.branch_id 
        AND pt1.name = pt2.name 
        AND pt1.id > pt2.id;

      ALTER TABLE payment_types DROP CONSTRAINT IF EXISTS payment_types_branch_name_key;
      ALTER TABLE payment_types ADD CONSTRAINT payment_types_branch_name_key UNIQUE (branch_id, name);

      -- Weight-based sales & inventory roll tracking
      ALTER TABLE inventory ADD COLUMN IF NOT EXISTS issued_rolls INTEGER DEFAULT 0;
      ALTER TABLE sale_items ADD COLUMN IF NOT EXISTS weight NUMERIC(15,3) DEFAULT 0;
      ALTER TABLE sale_items ADD COLUMN IF NOT EXISTS rolls_count INTEGER DEFAULT 0;
      ALTER TABLE sale_items ADD COLUMN IF NOT EXISTS price NUMERIC(15,2) DEFAULT 0;
      UPDATE sale_items SET weight = quantity, price = unit_price WHERE weight = 0 AND quantity > 0;

      -- Inter-Branch Transfers table
      CREATE TABLE IF NOT EXISTS transfers (
        id SERIAL PRIMARY KEY,
        transfer_number VARCHAR(50) NOT NULL UNIQUE,
        from_branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
        to_branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
        type VARCHAR(30) NOT NULL CHECK (type IN ('monetary', 'inventory')),
        status VARCHAR(30) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'rejected', 'cancelled')),
        amount NUMERIC(15,2) DEFAULT 0,
        channel VARCHAR(30) DEFAULT 'cash',
        notes TEXT,
        rejection_reason TEXT,
        created_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        received_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        completed_at TIMESTAMPTZ,
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );

      -- Transfer items table (for inventory/material transfers)
      CREATE TABLE IF NOT EXISTS transfer_items (
        id SERIAL PRIMARY KEY,
        transfer_id INTEGER NOT NULL REFERENCES transfers(id) ON DELETE CASCADE,
        inventory_id INTEGER REFERENCES inventory(id) ON DELETE SET NULL,
        product VARCHAR(150) NOT NULL,
        company VARCHAR(150) NOT NULL,
        weight NUMERIC(15,3) NOT NULL DEFAULT 0,
        rolls_count INTEGER NOT NULL DEFAULT 0,
        notes TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS idx_transfers_from_branch ON transfers(from_branch_id);
      CREATE INDEX IF NOT EXISTS idx_transfers_to_branch ON transfers(to_branch_id);
      CREATE INDEX IF NOT EXISTS idx_transfers_status ON transfers(status);
    `).catch(() => { });

    // Phase 2: Unified Store - add inventory fields to purchases table
    await client.query(`
      ALTER TABLE purchases ADD COLUMN IF NOT EXISTS company VARCHAR(150) DEFAULT '';
      ALTER TABLE purchases ADD COLUMN IF NOT EXISTS weight_quantity NUMERIC(15,3) DEFAULT 0;
      ALTER TABLE purchases ADD COLUMN IF NOT EXISTS count INTEGER DEFAULT 0;
      ALTER TABLE purchases ADD COLUMN IF NOT EXISTS roll_price NUMERIC(15,2) DEFAULT 0;
      ALTER TABLE purchases ADD COLUMN IF NOT EXISTS price_per_kg NUMERIC(15,2) DEFAULT 0;
      ALTER TABLE purchases ADD COLUMN IF NOT EXISTS price_per_ton NUMERIC(15,2) DEFAULT 0;
    `).catch(() => { });

    // Phase 3: Sales Returns Module
    await client.query(`
      CREATE TABLE IF NOT EXISTS returns (
        id SERIAL PRIMARY KEY,
        branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        sale_id INTEGER REFERENCES sales(id) ON DELETE SET NULL,
        customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
        inventory_id INTEGER REFERENCES inventory(id) ON DELETE SET NULL,
        date DATE NOT NULL,
        product VARCHAR(150) NOT NULL,
        company VARCHAR(150) DEFAULT '',
        weight NUMERIC(15,3) NOT NULL DEFAULT 0,
        price_per_ton NUMERIC(15,2) NOT NULL DEFAULT 0,
        total NUMERIC(15,2) NOT NULL DEFAULT 0,
        notes TEXT,
        add_to_balance BOOLEAN DEFAULT true,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS idx_returns_branch ON returns(branch_id);
      CREATE INDEX IF NOT EXISTS idx_returns_sale ON returns(sale_id);
      CREATE INDEX IF NOT EXISTS idx_returns_customer ON returns(customer_id);
      CREATE INDEX IF NOT EXISTS idx_returns_date ON returns(date);

      ALTER TABLE sales ADD COLUMN IF NOT EXISTS returns_total NUMERIC(15,2) DEFAULT 0;
      ALTER TABLE sales ADD COLUMN IF NOT EXISTS gross_total NUMERIC(15,2) DEFAULT 0;
      ALTER TABLE returns ADD COLUMN IF NOT EXISTS rolls_count INTEGER DEFAULT 0;
      ALTER TABLE returns ADD COLUMN IF NOT EXISTS count INTEGER DEFAULT 0;
    `).catch((e) => { console.error('Error creating returns table:', e); });

    // Phase 4: Bank Deposit Channel & Receipt Images
    await client.query(`
      -- Add bank channel payment type for all branches
      INSERT INTO payment_types (branch_id, name, channel, is_system)
      SELECT id, 'إيداع بنكي', 'bank', true FROM branches
      ON CONFLICT (branch_id, name) DO UPDATE SET channel = 'bank', is_system = true;

      -- Update existing instapay channel records to ensure correct channel name
      UPDATE payment_types SET channel = 'bank' WHERE name ILIKE '%بنك%' OR name ILIKE '%bank%' OR name ILIKE '%إيداع بنكي%';

      -- Add receipt_image column to treasury
      ALTER TABLE treasury ADD COLUMN IF NOT EXISTS receipt_image TEXT;

      -- Add receipt_image column to expenses
      ALTER TABLE expenses ADD COLUMN IF NOT EXISTS receipt_image TEXT;

      -- Add receipt_image column to purchases
      ALTER TABLE purchases ADD COLUMN IF NOT EXISTS receipt_image TEXT;

      -- Add scale_ticket_image column to purchases & inventory (كارتة الميزان)
      ALTER TABLE purchases ADD COLUMN IF NOT EXISTS scale_ticket_image TEXT;
      ALTER TABLE inventory ADD COLUMN IF NOT EXISTS scale_ticket_image TEXT;

      -- Add receipt_image column to sales
      ALTER TABLE sales ADD COLUMN IF NOT EXISTS receipt_image TEXT;
    `).catch((e) => { console.error('Phase 4 migration error:', e.message); });

    // Phase 5: Separate Purchases from Inventory + material_type + image_url
    await client.query(`
      ALTER TABLE purchases ADD COLUMN IF NOT EXISTS material_type VARCHAR(30) DEFAULT 'section';
      ALTER TABLE purchases ADD COLUMN IF NOT EXISTS image_url TEXT;
    `).catch((e) => { console.error('Phase 5 migration error:', e.message); });

    // Phase 6: Coloring Orders Module (التلوين)
    await client.query(`
      CREATE TABLE IF NOT EXISTS coloring_orders (
        id SERIAL PRIMARY KEY,
        branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        date DATE NOT NULL DEFAULT CURRENT_DATE,
        order_number VARCHAR(50),
        product VARCHAR(200) NOT NULL,
        inventory_id INTEGER REFERENCES inventory(id) ON DELETE SET NULL,
        issued_weight NUMERIC(15,3) DEFAULT 0,
        issued_rolls INTEGER DEFAULT 0,
        returned_weight NUMERIC(15,3) DEFAULT 0,
        returned_rolls INTEGER DEFAULT 0,
        weight_gain NUMERIC(15,3) DEFAULT 0,
        color VARCHAR(100) DEFAULT '',
        colored_product VARCHAR(200) DEFAULT '',
        coloring_cost NUMERIC(15,2) DEFAULT 0,
        status VARCHAR(20) DEFAULT 'pending',
        result_inventory_id INTEGER REFERENCES inventory(id) ON DELETE SET NULL,
        notes TEXT DEFAULT '',
        image_url TEXT,
        scale_ticket_image TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS idx_coloring_orders_branch ON coloring_orders(branch_id);
      CREATE INDEX IF NOT EXISTS idx_coloring_orders_date ON coloring_orders(date);
      CREATE INDEX IF NOT EXISTS idx_coloring_orders_status ON coloring_orders(status);

      ALTER TABLE inventory ADD COLUMN IF NOT EXISTS issued_to_coloring NUMERIC(15,3) DEFAULT 0;
      ALTER TABLE inventory ADD COLUMN IF NOT EXISTS issued_rolls_coloring INTEGER DEFAULT 0;
      ALTER TABLE coloring_orders ADD COLUMN IF NOT EXISTS payment_type_id INTEGER REFERENCES payment_types(id) ON DELETE SET NULL;
      ALTER TABLE coloring_orders ADD COLUMN IF NOT EXISTS channel VARCHAR(50) DEFAULT 'cash';
      ALTER TABLE coloring_orders ADD COLUMN IF NOT EXISTS expense_id INTEGER REFERENCES expenses(id) ON DELETE SET NULL;
      ALTER TABLE coloring_orders ADD COLUMN IF NOT EXISTS coloring_company VARCHAR(200) DEFAULT '';
    `).catch((e) => { console.error('Phase 6 migration error:', e.message); });

    // Phase 7: Custody Module (العهد)
    await client.query(`
      CREATE TABLE IF NOT EXISTS custodies (
        id SERIAL PRIMARY KEY,
        branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        date DATE NOT NULL DEFAULT CURRENT_DATE,
        person_name VARCHAR(150) NOT NULL,
        phone VARCHAR(20) DEFAULT '',
        type VARCHAR(20) NOT NULL CHECK (type IN ('disbursement', 'collection')),
        amount NUMERIC(15,2) NOT NULL DEFAULT 0,
        payment_type_id INTEGER REFERENCES payment_types(id) ON DELETE SET NULL,
        channel VARCHAR(30) DEFAULT 'cash',
        receipt_number VARCHAR(50),
        receipt_image TEXT,
        notes TEXT DEFAULT '',
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS idx_custodies_branch ON custodies(branch_id);
      CREATE INDEX IF NOT EXISTS idx_custodies_person ON custodies(branch_id, LOWER(TRIM(person_name)));
      CREATE INDEX IF NOT EXISTS idx_custodies_date ON custodies(date);
      CREATE INDEX IF NOT EXISTS idx_custodies_type ON custodies(type);
    `).catch((e) => { console.error('Phase 7 migration error:', e.message); });

    // Phase 8: Permanent Supply Log (سجل التوريدات)
    await client.query(`
      CREATE TABLE IF NOT EXISTS inventory_supplies (
        id SERIAL PRIMARY KEY,
        branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        date DATE NOT NULL,
        company VARCHAR(150),
        product VARCHAR(150) NOT NULL,
        weight_quantity NUMERIC(15,3) NOT NULL DEFAULT 0,
        count INTEGER NOT NULL DEFAULT 0,
        price_per_kg NUMERIC(15,2) DEFAULT 0,
        roll_price NUMERIC(15,2) DEFAULT 0,
        total NUMERIC(15,2) DEFAULT 0,
        supplier_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
        purchase_id INTEGER REFERENCES purchases(id) ON DELETE SET NULL,
        scale_ticket_image TEXT,
        notes TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS idx_inventory_supplies_branch ON inventory_supplies(branch_id);
      CREATE INDEX IF NOT EXISTS idx_inventory_supplies_date ON inventory_supplies(date);
      CREATE INDEX IF NOT EXISTS idx_inventory_supplies_company ON inventory_supplies(branch_id, LOWER(TRIM(company)));
      CREATE INDEX IF NOT EXISTS idx_inventory_supplies_product ON inventory_supplies(branch_id, LOWER(TRIM(product)));
    `).catch((e) => { console.error('Phase 8 migration error:', e.message); });

    // Phase 9: New Features (تحويل القنوات، تحويلات العهد، تسويات أرصدة العملاء)
    await client.query(`
      ALTER TABLE custodies ADD COLUMN IF NOT EXISTS item_description TEXT DEFAULT NULL;
      ALTER TABLE custodies ADD COLUMN IF NOT EXISTS sub_type VARCHAR(30) DEFAULT NULL;

      CREATE TABLE IF NOT EXISTS custody_transfers (
        id              SERIAL PRIMARY KEY,
        branch_id       INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        date            DATE NOT NULL DEFAULT CURRENT_DATE,
        from_person     VARCHAR(200) NOT NULL,
        to_person       VARCHAR(200) NOT NULL,
        amount          NUMERIC(15, 2) NOT NULL,
        receipt_number  VARCHAR(60),
        notes           TEXT,
        created_at      TIMESTAMPTZ DEFAULT NOW(),
        updated_at      TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_custody_transfers_branch ON custody_transfers(branch_id);
      CREATE INDEX IF NOT EXISTS idx_custody_transfers_from ON custody_transfers(branch_id, LOWER(TRIM(from_person)));
      CREATE INDEX IF NOT EXISTS idx_custody_transfers_to ON custody_transfers(branch_id, LOWER(TRIM(to_person)));

      CREATE TABLE IF NOT EXISTS treasury_channel_transfers (
        id            SERIAL PRIMARY KEY,
        branch_id     INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        date          DATE NOT NULL DEFAULT CURRENT_DATE,
        from_channel  VARCHAR(20) NOT NULL,
        to_channel    VARCHAR(20) NOT NULL,
        amount        NUMERIC(15, 2) NOT NULL,
        notes         TEXT,
        created_at    TIMESTAMPTZ DEFAULT NOW(),
        updated_at    TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_treasury_ch_transfers_branch ON treasury_channel_transfers(branch_id);

      CREATE TABLE IF NOT EXISTS customer_balance_adjustments (
        id          SERIAL PRIMARY KEY,
        branch_id   INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
        date        DATE NOT NULL DEFAULT CURRENT_DATE,
        type        VARCHAR(20) NOT NULL,
        amount      NUMERIC(15, 2) NOT NULL,
        reason      TEXT,
        created_at  TIMESTAMPTZ DEFAULT NOW(),
        updated_at  TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_cust_bal_adj_customer ON customer_balance_adjustments(customer_id);

      -- Phase 10: Sales Settlement (تسوية الفواتير)
      ALTER TABLE sales ADD COLUMN IF NOT EXISTS settlement_amount NUMERIC(15,2) DEFAULT 0;

      -- Phase 11: Coloring Stock Synchronization (ربط التلوين الفوري بالمخزون وفرق الوزن)
      ALTER TABLE coloring_orders ADD COLUMN IF NOT EXISTS initial_stocked BOOLEAN DEFAULT FALSE;
      ALTER TABLE coloring_orders ADD COLUMN IF NOT EXISTS gain_stocked BOOLEAN DEFAULT FALSE;
      ALTER TABLE coloring_orders ADD COLUMN IF NOT EXISTS stocked_weight NUMERIC(15,3) DEFAULT 0;
      ALTER TABLE coloring_orders ADD COLUMN IF NOT EXISTS stocked_rolls INTEGER DEFAULT 0;

      -- Phase 12: Multi-Payment Methods for Sales (تعدد بنود الدفع في المبيعات)
      CREATE TABLE IF NOT EXISTS sale_payments (
        id SERIAL PRIMARY KEY,
        sale_id INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
        branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        payment_type_id INTEGER REFERENCES payment_types(id) ON DELETE RESTRICT,
        amount NUMERIC(15,2) NOT NULL,
        channel VARCHAR(30) DEFAULT 'cash',
        notes TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_sale_payments_sale ON sale_payments(sale_id);
      CREATE INDEX IF NOT EXISTS idx_sale_payments_branch ON sale_payments(branch_id);
    `).catch((e) => { console.error('Phase 9-12 migration error:', e.message); });

    // Phase 13: Inventory Sections (أقسام المخزن)
    await client.query(`
      -- جدول أقسام المخزن: كل قسم له وزن إجمالي وأصناف فرعية
      CREATE TABLE IF NOT EXISTS inventory_sections (
        id SERIAL PRIMARY KEY,
        branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        name VARCHAR(150) NOT NULL,
        total_weight NUMERIC(15,3) NOT NULL DEFAULT 0,
        issued_weight NUMERIC(15,3) NOT NULL DEFAULT 0,
        notes TEXT,
        is_active BOOLEAN DEFAULT true,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_inv_sections_branch ON inventory_sections(branch_id);

      -- إضافة عمود ربط الصنف بقسمه (nullable لتوافق الأصناف القديمة)
      ALTER TABLE inventory ADD COLUMN IF NOT EXISTS section_id INTEGER REFERENCES inventory_sections(id) ON DELETE SET NULL;
      CREATE INDEX IF NOT EXISTS idx_inventory_section ON inventory(section_id);

      -- إضافة عمود ربط بند البيع بالقسم لحفظ تاريخ العمليات
      ALTER TABLE sale_items ADD COLUMN IF NOT EXISTS section_id INTEGER REFERENCES inventory_sections(id) ON DELETE SET NULL;
      CREATE INDEX IF NOT EXISTS idx_sale_items_section ON sale_items(section_id);
    `).catch((e) => { console.error('Phase 13 migration error:', e.message); });

    // Phase 14: Independent Jard Module (موديول الجرد المستقل وحركات الوارد والصادر)
    await client.query(`
      -- جدول رصيد الجرد المستقل (jard)
      CREATE TABLE IF NOT EXISTS jard (
        id SERIAL PRIMARY KEY,
        branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        date DATE NOT NULL DEFAULT CURRENT_DATE,
        company VARCHAR(150) NOT NULL,
        section_id INTEGER REFERENCES inventory_sections(id) ON DELETE SET NULL,
        product VARCHAR(150) NOT NULL,
        opening_rolls INTEGER NOT NULL DEFAULT 0,
        opening_weight NUMERIC(15,3) DEFAULT 0,
        incoming_rolls INTEGER NOT NULL DEFAULT 0,
        incoming_weight NUMERIC(15,3) DEFAULT 0,
        outgoing_rolls INTEGER NOT NULL DEFAULT 0,
        outgoing_weight NUMERIC(15,3) DEFAULT 0,
        available_rolls INTEGER GENERATED ALWAYS AS (opening_rolls + incoming_rolls - outgoing_rolls) STORED,
        available_weight NUMERIC(15,3) GENERATED ALWAYS AS (opening_weight + incoming_weight - outgoing_weight) STORED,
        notes TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_jard_branch ON jard(branch_id);
      CREATE INDEX IF NOT EXISTS idx_jard_company ON jard(branch_id, LOWER(TRIM(company)));
      CREATE INDEX IF NOT EXISTS idx_jard_product ON jard(branch_id, LOWER(TRIM(product)));
      CREATE INDEX IF NOT EXISTS idx_jard_section ON jard(section_id);

      -- جدول حركات الوارد والصادر على رصيد الجرد (jard_movements)
      CREATE TABLE IF NOT EXISTS jard_movements (
        id SERIAL PRIMARY KEY,
        branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        jard_id INTEGER NOT NULL REFERENCES jard(id) ON DELETE CASCADE,
        date DATE NOT NULL DEFAULT CURRENT_DATE,
        type VARCHAR(20) NOT NULL CHECK (type IN ('incoming', 'outgoing')),
        source VARCHAR(50) NOT NULL DEFAULT 'manual',
        rolls INTEGER NOT NULL DEFAULT 0,
        weight NUMERIC(15,3) DEFAULT 0,
        reference_id INTEGER,
        notes TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_jard_movements_jard ON jard_movements(jard_id);
      CREATE INDEX IF NOT EXISTS idx_jard_movements_branch ON jard_movements(branch_id);
      CREATE INDEX IF NOT EXISTS idx_jard_movements_date ON jard_movements(date);

      -- إضافة جهة الخصم للمبيعات وبنودها (المخزن العام أو رصيد الجرد)
      ALTER TABLE sales ADD COLUMN IF NOT EXISTS deduction_source VARCHAR(30) DEFAULT 'general';
      ALTER TABLE sale_items ADD COLUMN IF NOT EXISTS deduction_source VARCHAR(30) DEFAULT 'general';
      ALTER TABLE sale_items ADD COLUMN IF NOT EXISTS jard_id INTEGER REFERENCES jard(id) ON DELETE SET NULL;
      ALTER TABLE sale_items ADD COLUMN IF NOT EXISTS is_issue_only BOOLEAN DEFAULT false;
      CREATE INDEX IF NOT EXISTS idx_sale_items_jard ON sale_items(jard_id);
    `).catch((e) => { console.error('Phase 14 (Jard) migration error:', e.message); });

    // Phase 15: Stocktaking Module (موديول الجرد ومطابقة المخزن)
    await client.query(`
      -- جدول جلسات الجرد الرئيسية (stocktakes)
      CREATE TABLE IF NOT EXISTS stocktakes (
        id                      SERIAL PRIMARY KEY,
        branch_id               INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        stocktake_number        VARCHAR(50) NOT NULL,
        date                    DATE NOT NULL DEFAULT CURRENT_DATE,
        title                   VARCHAR(200) NOT NULL,
        type                    VARCHAR(20) NOT NULL DEFAULT 'full' CHECK (type IN ('full', 'section')),
        section_id              INTEGER REFERENCES inventory_sections(id) ON DELETE SET NULL,
        status                  VARCHAR(20) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'in_progress', 'completed', 'settled', 'cancelled')),
        auditor_name            VARCHAR(150),
        notes                   TEXT,
        total_items_counted     INTEGER DEFAULT 0,
        total_system_weight     NUMERIC(15,3) DEFAULT 0,
        total_actual_weight     NUMERIC(15,3) DEFAULT 0,
        total_weight_diff       NUMERIC(15,3) DEFAULT 0,
        total_rolls_diff        INTEGER DEFAULT 0,
        total_financial_diff    NUMERIC(15,2) DEFAULT 0,
        settled_at              TIMESTAMPTZ,
        settled_by              INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at              TIMESTAMPTZ DEFAULT NOW(),
        updated_at              TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_stocktakes_branch ON stocktakes(branch_id);
      CREATE INDEX IF NOT EXISTS idx_stocktakes_date ON stocktakes(branch_id, date);
      CREATE INDEX IF NOT EXISTS idx_stocktakes_status ON stocktakes(branch_id, status);

      -- تأكيد وجود الأعمدة في حالة إنشاء الجدول مسبقاً (Production Migration Fix)
      ALTER TABLE stocktakes ADD COLUMN IF NOT EXISTS settled_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
      ALTER TABLE stocktakes ADD COLUMN IF NOT EXISTS settled_at TIMESTAMPTZ;
      ALTER TABLE stocktakes DROP CONSTRAINT IF EXISTS stocktakes_status_check;
      ALTER TABLE stocktakes ADD CONSTRAINT stocktakes_status_check CHECK (status IN ('draft', 'in_progress', 'completed', 'settled', 'cancelled'));

      -- جدول بنود الجرد التفصيلية (stocktake_items)
      CREATE TABLE IF NOT EXISTS stocktake_items (
        id                SERIAL PRIMARY KEY,
        stocktake_id      INTEGER NOT NULL REFERENCES stocktakes(id) ON DELETE CASCADE,
        branch_id         INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        inventory_id      INTEGER REFERENCES inventory(id) ON DELETE SET NULL,
        section_id        INTEGER REFERENCES inventory_sections(id) ON DELETE SET NULL,
        product           VARCHAR(150) NOT NULL,
        company           VARCHAR(150),
        unit_price        NUMERIC(15,2) DEFAULT 0,
        system_weight     NUMERIC(15,3) DEFAULT 0,
        system_rolls      INTEGER DEFAULT 0,
        actual_weight     NUMERIC(15,3),
        actual_rolls      INTEGER,
        weight_diff       NUMERIC(15,3) DEFAULT 0,
        rolls_diff        INTEGER DEFAULT 0,
        financial_diff    NUMERIC(15,2) DEFAULT 0,
        notes             TEXT,
        is_settled        BOOLEAN DEFAULT false,
        created_at        TIMESTAMPTZ DEFAULT NOW(),
        updated_at        TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_stocktake_items_stocktake ON stocktake_items(stocktake_id);
      CREATE INDEX IF NOT EXISTS idx_stocktake_items_branch ON stocktake_items(branch_id);
      CREATE INDEX IF NOT EXISTS idx_stocktake_items_inventory ON stocktake_items(inventory_id);
      ALTER TABLE stocktake_items ADD COLUMN IF NOT EXISTS is_settled BOOLEAN DEFAULT false;
    `).catch((e) => { console.error('Phase 15 (Stocktaking) migration error:', e.message); });

    // Phase 16: Factory Branch Type + Factory Customers Module (فرع المصنع - المرحلة الأولى: العملاء)
    await client.query(`
      ALTER TABLE branches ADD COLUMN IF NOT EXISTS branch_type VARCHAR(20) NOT NULL DEFAULT 'trading';

      -- جدول دليل عملاء المصنع (قطاعات الإدارة + حسابات الإدارة المزدوجة)
      CREATE TABLE IF NOT EXISTS factory_customers (
        id               SERIAL PRIMARY KEY,
        branch_id        INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        customer_code    VARCHAR(50),
        name             VARCHAR(150) NOT NULL,
        phone            VARCHAR(30) DEFAULT '',
        address          TEXT DEFAULT '',
        account_category VARCHAR(30) NOT NULL DEFAULT 'sections' CHECK (account_category IN ('sections', 'management', 'both')),
        opening_balance  NUMERIC(15,2) NOT NULL DEFAULT 0,
        notes            TEXT DEFAULT '',
        is_active        BOOLEAN DEFAULT true,
        created_at       TIMESTAMPTZ DEFAULT NOW(),
        updated_at       TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_factory_customers_branch ON factory_customers(branch_id);
      CREATE INDEX IF NOT EXISTS idx_factory_customers_name ON factory_customers(branch_id, LOWER(TRIM(name)));

      -- جدول دليل المواد والأصناف المباعة/المشتراة لعملاء المصنع
      CREATE TABLE IF NOT EXISTS factory_customer_items (
        id            SERIAL PRIMARY KEY,
        branch_id     INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        item_code     VARCHAR(50),
        name          VARCHAR(150) NOT NULL,
        unit          VARCHAR(30) DEFAULT 'كيلو',
        default_price NUMERIC(15,2) DEFAULT 0,
        category      VARCHAR(30) DEFAULT 'all',
        is_active     BOOLEAN DEFAULT true,
        created_at    TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_factory_cust_items_branch ON factory_customer_items(branch_id);

      -- جدول حركة وكشف حساب عملاء المصنع (مبيعات / مشتريات مقاصة / دفعات / مرتجعات / تسويات)
      CREATE TABLE IF NOT EXISTS factory_customer_transactions (
        id                       SERIAL PRIMARY KEY,
        branch_id                INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        customer_id              INTEGER NOT NULL REFERENCES factory_customers(id) ON DELETE CASCADE,
        date                     DATE NOT NULL DEFAULT CURRENT_DATE,
        voucher_type             VARCHAR(40) NOT NULL DEFAULT 'credit_sale',
        account_category         VARCHAR(30) DEFAULT 'sections',
        item_name                VARCHAR(150) DEFAULT '',
        sale_weight              NUMERIC(15,3) DEFAULT 0,
        sale_return_weight       NUMERIC(15,3) DEFAULT 0,
        sale_weight_discount     NUMERIC(15,3) DEFAULT 0,
        sale_net_weight          NUMERIC(15,3) DEFAULT 0,
        sale_price               NUMERIC(15,2) DEFAULT 0,
        allowed_discount         NUMERIC(15,2) DEFAULT 0,
        sale_total               NUMERIC(15,2) DEFAULT 0,
        purchase_weight          NUMERIC(15,3) DEFAULT 0,
        purchase_return_weight   NUMERIC(15,3) DEFAULT 0,
        purchase_weight_discount NUMERIC(15,3) DEFAULT 0,
        purchase_net_weight      NUMERIC(15,3) DEFAULT 0,
        purchase_price           NUMERIC(15,2) DEFAULT 0,
        purchase_total           NUMERIC(15,2) DEFAULT 0,
        paid_amount              NUMERIC(15,2) DEFAULT 0,
        payment_channel          VARCHAR(30) DEFAULT 'cash',
        reference_number         VARCHAR(150) DEFAULT '',
        source_name              VARCHAR(150) DEFAULT '',
        description              TEXT DEFAULT '',
        notes                    TEXT DEFAULT '',
        created_by               INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at               TIMESTAMPTZ DEFAULT NOW(),
        updated_at               TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_fct_branch ON factory_customer_transactions(branch_id);
      CREATE INDEX IF NOT EXISTS idx_fct_customer ON factory_customer_transactions(customer_id);
      CREATE INDEX IF NOT EXISTS idx_fct_date ON factory_customer_transactions(branch_id, date);
      CREATE INDEX IF NOT EXISTS idx_fct_category ON factory_customer_transactions(branch_id, account_category);

      -- جدول مطابقة الكميات وفروق الأوزان للعملاء (نموذج كميات الورداني)
      CREATE TABLE IF NOT EXISTS factory_customer_weight_matches (
        id                   SERIAL PRIMARY KEY,
        branch_id            INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        customer_id          INTEGER NOT NULL REFERENCES factory_customers(id) ON DELETE CASCADE,
        date                 DATE NOT NULL DEFAULT CURRENT_DATE,
        item_name            VARCHAR(150) NOT NULL DEFAULT '',
        company1_name        VARCHAR(100) DEFAULT 'تندا',
        company1_weight      NUMERIC(15,3) DEFAULT 0,
        company2_name        VARCHAR(100) DEFAULT 'الهلال',
        company2_weight      NUMERIC(15,3) DEFAULT 0,
        return_weight        NUMERIC(15,3) DEFAULT 0,
        companies_net_weight NUMERIC(15,3) GENERATED ALWAYS AS (company1_weight + company2_weight - return_weight) STORED,
        customer_weight      NUMERIC(15,3) DEFAULT 0,
        weight_diff          NUMERIC(15,3) GENERATED ALWAYS AS (customer_weight - (company1_weight + company2_weight - return_weight)) STORED,
        notes                TEXT DEFAULT '',
        created_at           TIMESTAMPTZ DEFAULT NOW(),
        updated_at           TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_fcwm_branch ON factory_customer_weight_matches(branch_id);
      CREATE INDEX IF NOT EXISTS idx_fcwm_customer ON factory_customer_weight_matches(customer_id);
    `).catch((e) => { console.error('Phase 16 (Factory Customers) migration error:', e.message); });

    // Phase 17: Factory Suppliers, Scales, Freight & Extrusion Module (فرع المصنع - المرحلة الثانية: الموردين والموازين)
    await client.query(`
      -- 1. دليل موردي الخامات
      CREATE TABLE IF NOT EXISTS factory_suppliers (
        id                SERIAL PRIMARY KEY,
        branch_id         INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        supplier_code     VARCHAR(50) DEFAULT '',
        name              VARCHAR(150) NOT NULL,
        check_beneficiary VARCHAR(200) DEFAULT '',
        phone             VARCHAR(30) DEFAULT '',
        address           TEXT DEFAULT '',
        opening_balance   NUMERIC(15,2) NOT NULL DEFAULT 0,
        notes             TEXT DEFAULT '',
        is_active         BOOLEAN DEFAULT true,
        created_at        TIMESTAMPTZ DEFAULT NOW(),
        updated_at        TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_factory_suppliers_branch ON factory_suppliers(branch_id);
      CREATE INDEX IF NOT EXISTS idx_factory_suppliers_name ON factory_suppliers(branch_id, LOWER(TRIM(name)));

      -- 2. حركة وكشف حساب موردي الخامات (ح - الموردين)
      CREATE TABLE IF NOT EXISTS factory_supplier_transactions (
        id                  SERIAL PRIMARY KEY,
        branch_id           INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        supplier_id         INTEGER NOT NULL REFERENCES factory_suppliers(id) ON DELETE CASCADE,
        date                DATE NOT NULL DEFAULT CURRENT_DATE,
        voucher_type        VARCHAR(30) NOT NULL DEFAULT 'purchase',
        item_name           VARCHAR(150) DEFAULT '',
        port_weight         NUMERIC(15,3) DEFAULT 0,
        car_shortage        NUMERIC(15,3) DEFAULT 0,
        actual_weight       NUMERIC(15,3) DEFAULT 0,
        salsabeel_weight    NUMERIC(15,3) DEFAULT 0,
        return_weight       NUMERIC(15,3) DEFAULT 0,
        discount_weight     NUMERIC(15,3) DEFAULT 0,
        net_weight          NUMERIC(15,3) DEFAULT 0,
        unit_price          NUMERIC(15,2) DEFAULT 0,
        total_amount        NUMERIC(15,2) DEFAULT 0,
        adjustment_amount   NUMERIC(15,2) DEFAULT 0,
        paid_amount         NUMERIC(15,2) DEFAULT 0,
        payment_method      VARCHAR(50) DEFAULT 'cash',
        bank_name           VARCHAR(120) DEFAULT '',
        check_number        VARCHAR(80) DEFAULT '',
        check_due_date      DATE,
        scale_ticket_number VARCHAR(80) DEFAULT '',
        notes               TEXT DEFAULT '',
        notes_2             TEXT DEFAULT '',
        created_by          INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at          TIMESTAMPTZ DEFAULT NOW(),
        updated_at          TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_fst_branch ON factory_supplier_transactions(branch_id);
      CREATE INDEX IF NOT EXISTS idx_fst_supplier ON factory_supplier_transactions(supplier_id);
      CREATE INDEX IF NOT EXISTS idx_fst_date ON factory_supplier_transactions(branch_id, date);

      -- 3. دفتر موازين الموردين ومقارنة الأوزان (موازين المورين)
      CREATE TABLE IF NOT EXISTS factory_supplier_scales (
        id                  SERIAL PRIMARY KEY,
        branch_id           INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        supplier_id         INTEGER REFERENCES factory_suppliers(id) ON DELETE SET NULL,
        supplier_name       VARCHAR(150) DEFAULT '',
        date                DATE NOT NULL DEFAULT CURRENT_DATE,
        entry_type          VARCHAR(30) DEFAULT 'scale',
        item_name           VARCHAR(150) DEFAULT '',
        supplier_net_weight NUMERIC(15,3) DEFAULT 0,
        salsabeel_weight    NUMERIC(15,3) DEFAULT 0,
        weight_diff         NUMERIC(15,3) GENERATED ALWAYS AS (supplier_net_weight - salsabeel_weight) STORED,
        unit_price          NUMERIC(15,2) DEFAULT 0,
        total_amount        NUMERIC(15,2) DEFAULT 0,
        paid_amount         NUMERIC(15,2) DEFAULT 0,
        notes               TEXT DEFAULT '',
        notes_2             TEXT DEFAULT '',
        created_at          TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_fss_branch ON factory_supplier_scales(branch_id);
      CREATE INDEX IF NOT EXISTS idx_fss_date ON factory_supplier_scales(branch_id, date);

      -- 4. دفتر موازين القوالب (موازين موردين القوالب)
      CREATE TABLE IF NOT EXISTS factory_mold_scales (
        id                     SERIAL PRIMARY KEY,
        branch_id              INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        date                   DATE NOT NULL DEFAULT CURRENT_DATE,
        party_name             VARCHAR(150) DEFAULT '',
        item_name              VARCHAR(150) NOT NULL DEFAULT 'قوالب تشغيل',
        opening_weight         NUMERIC(15,3) DEFAULT 0,
        from_suppliers         NUMERIC(15,3) DEFAULT 0,
        from_factory_production NUMERIC(15,3) DEFAULT 0,
        customer_returns       NUMERIC(15,3) DEFAULT 0,
        issued_to_customers    NUMERIC(15,3) DEFAULT 0,
        issued_to_production   NUMERIC(15,3) DEFAULT 0,
        added_to_kristal       NUMERIC(15,3) DEFAULT 0,
        notes                  TEXT DEFAULT '',
        created_at             TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_fms_branch ON factory_mold_scales(branch_id);

      -- 5. الشحنات تحت الفرز والمرتجعات (المرتجعات)
      CREATE TABLE IF NOT EXISTS factory_pending_sorting (
        id                  SERIAL PRIMARY KEY,
        branch_id           INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        supplier_id         INTEGER REFERENCES factory_suppliers(id) ON DELETE SET NULL,
        supplier_name       VARCHAR(150) NOT NULL DEFAULT '',
        date                DATE NOT NULL DEFAULT CURRENT_DATE,
        scale_ticket_number VARCHAR(80) DEFAULT '',
        item_name           VARCHAR(150) NOT NULL DEFAULT '',
        total_weight        NUMERIC(15,3) DEFAULT 0,
        return_weight       NUMERIC(15,3) DEFAULT 0,
        status              VARCHAR(30) DEFAULT 'pending_sorting' CHECK (status IN ('pending_sorting', 'sorted')),
        sorting_notes       TEXT DEFAULT '',
        notes               TEXT DEFAULT '',
        created_at          TIMESTAMPTZ DEFAULT NOW(),
        updated_at          TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_fps_branch ON factory_pending_sorting(branch_id);

      -- 6. حركة نولون السيارات
      CREATE TABLE IF NOT EXISTS factory_car_freights (
        id               SERIAL PRIMARY KEY,
        branch_id        INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        date             DATE NOT NULL DEFAULT CURRENT_DATE,
        supplier_id      INTEGER REFERENCES factory_suppliers(id) ON DELETE SET NULL,
        supplier_name    VARCHAR(150) NOT NULL DEFAULT '',
        material_source  VARCHAR(150) DEFAULT '',
        weight_qty       NUMERIC(15,3) DEFAULT 0,
        cars_count       INTEGER DEFAULT 1,
        freight_per_car  NUMERIC(15,2) DEFAULT 0,
        total_freight    NUMERIC(15,2) GENERATED ALWAYS AS (cars_count * freight_per_car) STORED,
        deposit_amount   NUMERIC(15,2) DEFAULT 0,
        remaining_amount NUMERIC(15,2) GENERATED ALWAYS AS ((cars_count * freight_per_car) - deposit_amount) STORED,
        paid_amount      NUMERIC(15,2) DEFAULT 0,
        payment_source   VARCHAR(150) DEFAULT '',
        notes            TEXT DEFAULT '',
        created_at       TIMESTAMPTZ DEFAULT NOW(),
        updated_at       TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_fcf_branch ON factory_car_freights(branch_id);

      -- 7. دليل مصانع تشغيل القطاعات (تندا، محمد طلعت/الأخوة، الهلال، مصر الإمارات)
      CREATE TABLE IF NOT EXISTS factory_extrusion_suppliers (
        id                     SERIAL PRIMARY KEY,
        branch_id              INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        supplier_code          VARCHAR(50) DEFAULT '',
        name                   VARCHAR(150) NOT NULL,
        phone                  VARCHAR(30) DEFAULT '',
        address                TEXT DEFAULT '',
        opening_weight_balance NUMERIC(15,3) NOT NULL DEFAULT 0,
        opening_money_balance  NUMERIC(15,2) NOT NULL DEFAULT 0,
        has_sales_mode         BOOLEAN DEFAULT false,
        notes                  TEXT DEFAULT '',
        is_active              BOOLEAN DEFAULT true,
        created_at             TIMESTAMPTZ DEFAULT NOW(),
        updated_at             TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_fes_branch ON factory_extrusion_suppliers(branch_id);

      -- 8. حركة وكشف حساب تشغيل القطاعات
      CREATE TABLE IF NOT EXISTS factory_extrusion_transactions (
        id                       SERIAL PRIMARY KEY,
        branch_id                INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        supplier_id              INTEGER NOT NULL REFERENCES factory_extrusion_suppliers(id) ON DELETE CASCADE,
        date                     DATE NOT NULL DEFAULT CURRENT_DATE,
        movement_type            VARCHAR(30) NOT NULL DEFAULT 'raw_sent',
        item_name                VARCHAR(150) DEFAULT '',
        raw_sent_weight          NUMERIC(15,3) DEFAULT 0,
        salsabeel_weight         NUMERIC(15,3) DEFAULT 0,
        profiles_received_weight NUMERIC(15,3) DEFAULT 0,
        operation_price          NUMERIC(15,2) DEFAULT 0,
        operation_total          NUMERIC(15,2) DEFAULT 0,
        sale_weight              NUMERIC(15,3) DEFAULT 0,
        sale_price               NUMERIC(15,2) DEFAULT 0,
        sale_total               NUMERIC(15,2) DEFAULT 0,
        paid_amount              NUMERIC(15,2) DEFAULT 0,
        payment_channel          VARCHAR(40) DEFAULT 'cash',
        reference_number         VARCHAR(150) DEFAULT '',
        directed_to              VARCHAR(150) DEFAULT '',
        notes                    TEXT DEFAULT '',
        created_by               INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at               TIMESTAMPTZ DEFAULT NOW(),
        updated_at               TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_fet_branch ON factory_extrusion_transactions(branch_id);
      CREATE INDEX IF NOT EXISTS idx_fet_supplier ON factory_extrusion_transactions(supplier_id);
      CREATE INDEX IF NOT EXISTS idx_fet_date ON factory_extrusion_transactions(branch_id, date);
    `).catch((e) => { console.error('Phase 17 (Factory Suppliers & Scales) migration error:', e.message); });

    // Phase 18: Factory Branch Phase 3 — Production (حساب تشغيل القوالب، صالة الأفران، الأجور، السولار)
    await client.query(`
      -- 1. دليل خامات التشغيل ورصيد أرضية الأفران
      CREATE TABLE IF NOT EXISTS factory_production_materials (
        id            SERIAL PRIMARY KEY,
        branch_id     INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        name          VARCHAR(150) NOT NULL,
        sort_order    INTEGER DEFAULT 0,
        floor_balance NUMERIC(15,3) DEFAULT 0,
        notes         TEXT DEFAULT '',
        is_active     BOOLEAN DEFAULT true,
        created_at    TIMESTAMPTZ DEFAULT NOW(),
        updated_at    TIMESTAMPTZ DEFAULT NOW(),
        UNIQUE (branch_id, name)
      );
      CREATE INDEX IF NOT EXISTS idx_fpm_branch ON factory_production_materials(branch_id);

      -- 2. سجل التشغيلات (حساب تشغيل القوالب)
      CREATE TABLE IF NOT EXISTS factory_production_batches (
        id                      SERIAL PRIMARY KEY,
        branch_id               INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        batch_number            VARCHAR(40) NOT NULL DEFAULT '',
        date                    DATE NOT NULL DEFAULT CURRENT_DATE,
        day_name                VARCHAR(40) DEFAULT '',
        furnace_operator        VARCHAR(150) DEFAULT '',
        start_time              VARCHAR(40) DEFAULT '',
        end_time                VARCHAR(40) DEFAULT '',
        total_input_weight      NUMERIC(15,3) DEFAULT 0,
        ingots_output_weight    NUMERIC(15,3) DEFAULT 0,
        expected_output_weight  NUMERIC(15,3) DEFAULT 0,
        variance_weight         NUMERIC(15,3) DEFAULT 0,
        actual_yield_pct        NUMERIC(8,3) DEFAULT 0,
        analysis_note           VARCHAR(200) DEFAULT '',
        notes                   TEXT DEFAULT '',
        created_by              INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at              TIMESTAMPTZ DEFAULT NOW(),
        updated_at              TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_fpb_branch ON factory_production_batches(branch_id);
      CREATE INDEX IF NOT EXISTS idx_fpb_date ON factory_production_batches(branch_id, date);

      -- 3. تفاصيل مدخلات ونسب استخلاص كل تشغيلة (بدون نسب افتراضية إجبارية)
      CREATE TABLE IF NOT EXISTS factory_production_batch_items (
        id                      SERIAL PRIMARY KEY,
        branch_id               INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        batch_id                INTEGER NOT NULL REFERENCES factory_production_batches(id) ON DELETE CASCADE,
        material_name           VARCHAR(150) NOT NULL,
        received_weight         NUMERIC(15,3) DEFAULT 0,
        returned_weight         NUMERIC(15,3) DEFAULT 0,
        net_input_weight        NUMERIC(15,3) DEFAULT 0,
        yield_ratio             NUMERIC(8,4) DEFAULT NULL,
        expected_output_weight  NUMERIC(15,3) DEFAULT 0,
        notes                   TEXT DEFAULT ''
      );
      CREATE INDEX IF NOT EXISTS idx_fpbi_batch ON factory_production_batch_items(batch_id);
      CREATE INDEX IF NOT EXISTS idx_fpbi_branch ON factory_production_batch_items(branch_id);

      -- 4. حركة صالة الأفران والمرتجعات ويوميات الأفران (تفاصيل + يومية الفرن)
      CREATE TABLE IF NOT EXISTS factory_furnace_floor_logs (
        id              SERIAL PRIMARY KEY,
        branch_id       INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        date            DATE NOT NULL DEFAULT CURRENT_DATE,
        batch_number    VARCHAR(40) DEFAULT '',
        furnace_name    VARCHAR(120) DEFAULT '',
        log_type        VARCHAR(30) NOT NULL DEFAULT 'entry',
        materials_json  JSONB DEFAULT '{}'::jsonb,
        total_weight    NUMERIC(15,3) DEFAULT 0,
        ingots_count    NUMERIC(15,3) DEFAULT 0,
        notes           TEXT DEFAULT '',
        created_by      INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at      TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_fffl_branch ON factory_furnace_floor_logs(branch_id);
      CREATE INDEX IF NOT EXISTS idx_fffl_date ON factory_furnace_floor_logs(branch_id, date);

      -- 5. أجور ومرتبات عمال الأفران والسلف
      CREATE TABLE IF NOT EXISTS factory_furnace_wages (
        id                   SERIAL PRIMARY KEY,
        branch_id            INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        period_title         VARCHAR(200) DEFAULT '',
        furnace_name         VARCHAR(150) DEFAULT '',
        date                 DATE DEFAULT NULL,
        day_name             VARCHAR(40) DEFAULT '',
        batch_number         VARCHAR(40) DEFAULT '',
        row_type             VARCHAR(30) DEFAULT 'production',
        production_qty       NUMERIC(15,3) DEFAULT 0,
        unit_rate            NUMERIC(12,4) DEFAULT 0,
        bazzaz_qty           NUMERIC(15,3) DEFAULT 0,
        bazzaz_ratio         NUMERIC(8,4) DEFAULT 0,
        bazzaz_metal_qty     NUMERIC(15,3) DEFAULT 0,
        net_ingots_qty       NUMERIC(15,3) DEFAULT 0,
        bazzaz_labor_cost    NUMERIC(15,2) DEFAULT 0,
        material_labor_cost  NUMERIC(15,2) DEFAULT 0,
        total_wage           NUMERIC(15,2) DEFAULT 0,
        advance_amount       NUMERIC(15,2) DEFAULT 0,
        advance_hossam       NUMERIC(15,2) DEFAULT 0,
        advance_ahmed        NUMERIC(15,2) DEFAULT 0,
        net_due              NUMERIC(15,2) DEFAULT 0,
        notes                TEXT DEFAULT '',
        created_by           INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at           TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_ffw_branch ON factory_furnace_wages(branch_id);

      -- 6. استهلاك السولار / الجاز للأفران والكلارك
      CREATE TABLE IF NOT EXISTS factory_furnace_diesel (
        id                 SERIAL PRIMARY KEY,
        branch_id          INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        date               DATE NOT NULL DEFAULT CURRENT_DATE,
        total_liters       NUMERIC(15,3) DEFAULT 0,
        clark_cars_liters  NUMERIC(15,3) DEFAULT 0,
        net_furnace_liters NUMERIC(15,3) DEFAULT 0,
        unit_price         NUMERIC(12,2) DEFAULT 0,
        total_cost         NUMERIC(15,2) DEFAULT 0,
        notes              TEXT DEFAULT '',
        created_by         INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at         TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_ffd_branch ON factory_furnace_diesel(branch_id);
      CREATE INDEX IF NOT EXISTS idx_ffd_date ON factory_furnace_diesel(branch_id, date);
    `).catch((e) => { console.error('Phase 18 (Factory Production) migration error:', e.message); });

    // Phase 19: Factory Branch Phase 4 — Optional Treasury & Expense Sync Tracking + Inventory Category
    await client.query(`
      ALTER TABLE factory_customer_transactions ADD COLUMN IF NOT EXISTS synced_to_treasury BOOLEAN DEFAULT false;
      ALTER TABLE factory_customer_transactions ADD COLUMN IF NOT EXISTS treasury_id INTEGER REFERENCES treasury(id) ON DELETE SET NULL;

      ALTER TABLE factory_supplier_transactions ADD COLUMN IF NOT EXISTS synced_to_expense BOOLEAN DEFAULT false;
      ALTER TABLE factory_supplier_transactions ADD COLUMN IF NOT EXISTS expense_id INTEGER REFERENCES expenses(id) ON DELETE SET NULL;

      ALTER TABLE factory_car_freights ADD COLUMN IF NOT EXISTS synced_to_expense BOOLEAN DEFAULT false;
      ALTER TABLE factory_car_freights ADD COLUMN IF NOT EXISTS expense_id INTEGER REFERENCES expenses(id) ON DELETE SET NULL;

      ALTER TABLE factory_extrusion_transactions ADD COLUMN IF NOT EXISTS synced_to_expense BOOLEAN DEFAULT false;
      ALTER TABLE factory_extrusion_transactions ADD COLUMN IF NOT EXISTS expense_id INTEGER REFERENCES expenses(id) ON DELETE SET NULL;

      ALTER TABLE factory_furnace_wages ADD COLUMN IF NOT EXISTS synced_to_expense BOOLEAN DEFAULT false;
      ALTER TABLE factory_furnace_wages ADD COLUMN IF NOT EXISTS expense_id INTEGER REFERENCES expenses(id) ON DELETE SET NULL;

      ALTER TABLE factory_furnace_diesel ADD COLUMN IF NOT EXISTS synced_to_expense BOOLEAN DEFAULT false;
      ALTER TABLE factory_furnace_diesel ADD COLUMN IF NOT EXISTS expense_id INTEGER REFERENCES expenses(id) ON DELETE SET NULL;
    `).catch((e) => { console.error('Phase 19 (Factory Phase 4 Sync) migration error:', e.message); });

    // Phase 20: Factory Commerce (Sales, Purchases, Warehouse Item Movements, Production Stock Sync)
    await client.query(`
      ALTER TABLE factory_production_batches ADD COLUMN IF NOT EXISTS synced_to_inventory BOOLEAN DEFAULT false;

      -- 1. فواتير مبيعات المصنع (تؤثر على المخزن + كشف حساب العميل أو المورد + الخزينة اختيارياً)
      CREATE TABLE IF NOT EXISTS factory_sales (
        id                SERIAL PRIMARY KEY,
        branch_id         INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        invoice_number    VARCHAR(50) NOT NULL,
        date              DATE NOT NULL DEFAULT CURRENT_DATE,
        party_type        VARCHAR(20) NOT NULL DEFAULT 'customer', -- 'customer' | 'supplier' | 'extrusion'
        party_id          INTEGER NOT NULL,
        party_name        VARCHAR(200) NOT NULL,
        inventory_id      INTEGER REFERENCES inventory(id) ON DELETE SET NULL,
        item_name         VARCHAR(150) NOT NULL,
        company           VARCHAR(150) DEFAULT '',
        gross_weight      NUMERIC(15,3) DEFAULT 0,
        return_weight     NUMERIC(15,3) DEFAULT 0,
        discount_weight   NUMERIC(15,3) DEFAULT 0,
        net_weight        NUMERIC(15,3) NOT NULL DEFAULT 0,
        unit_price        NUMERIC(15,2) DEFAULT 0,
        allowed_discount  NUMERIC(15,2) DEFAULT 0,
        total_amount      NUMERIC(15,2) DEFAULT 0,
        paid_amount       NUMERIC(15,2) DEFAULT 0,
        payment_channel   VARCHAR(40) DEFAULT 'cash',
        reference_number  VARCHAR(150) DEFAULT '',
        notes             TEXT DEFAULT '',
        linked_tx_type    VARCHAR(30) DEFAULT '',
        linked_tx_id      INTEGER DEFAULT NULL,
        synced_to_treasury BOOLEAN DEFAULT false,
        treasury_id       INTEGER REFERENCES treasury(id) ON DELETE SET NULL,
        created_by        INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at        TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_fsales_branch ON factory_sales(branch_id);
      CREATE INDEX IF NOT EXISTS idx_fsales_date ON factory_sales(branch_id, date);

      -- 2. فواتير مشتريات المصنع (تؤثر على المخزن + كشف حساب المورد أو العميل + المصروفات/الخزينة اختيارياً)
      CREATE TABLE IF NOT EXISTS factory_purchases (
        id                SERIAL PRIMARY KEY,
        branch_id         INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        invoice_number    VARCHAR(50) NOT NULL,
        date              DATE NOT NULL DEFAULT CURRENT_DATE,
        party_type        VARCHAR(20) NOT NULL DEFAULT 'supplier', -- 'supplier' | 'customer' | 'extrusion'
        party_id          INTEGER NOT NULL,
        party_name        VARCHAR(200) NOT NULL,
        inventory_id      INTEGER REFERENCES inventory(id) ON DELETE SET NULL,
        item_name         VARCHAR(150) NOT NULL,
        company           VARCHAR(150) DEFAULT '',
        port_weight       NUMERIC(15,3) DEFAULT 0,
        car_shortage      NUMERIC(15,3) DEFAULT 0,
        actual_weight     NUMERIC(15,3) DEFAULT 0,
        return_weight     NUMERIC(15,3) DEFAULT 0,
        discount_weight   NUMERIC(15,3) DEFAULT 0,
        net_weight        NUMERIC(15,3) NOT NULL DEFAULT 0,
        unit_price        NUMERIC(15,2) DEFAULT 0,
        total_amount      NUMERIC(15,2) DEFAULT 0,
        paid_amount       NUMERIC(15,2) DEFAULT 0,
        payment_method    VARCHAR(40) DEFAULT 'cash',
        bank_name         VARCHAR(120) DEFAULT '',
        check_number      VARCHAR(100) DEFAULT '',
        check_due_date    DATE DEFAULT NULL,
        notes             TEXT DEFAULT '',
        linked_tx_type    VARCHAR(30) DEFAULT '',
        linked_tx_id      INTEGER DEFAULT NULL,
        synced_to_expense BOOLEAN DEFAULT false,
        expense_id        INTEGER REFERENCES expenses(id) ON DELETE SET NULL,
        created_by        INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at        TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_fpur_branch ON factory_purchases(branch_id);
      CREATE INDEX IF NOT EXISTS idx_fpur_date ON factory_purchases(branch_id, date);

      -- 3. سجل حركات أصناف مخزن المصنع (شراء، بيع، ترحيل بين الأصناف، استهلاك/إنتاج الأفران)
      CREATE TABLE IF NOT EXISTS factory_inventory_movements (
        id             SERIAL PRIMARY KEY,
        branch_id      INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        date           DATE NOT NULL DEFAULT CURRENT_DATE,
        inventory_id   INTEGER REFERENCES inventory(id) ON DELETE CASCADE,
        item_name      VARCHAR(150) NOT NULL,
        movement_type  VARCHAR(40) NOT NULL,
        weight_delta   NUMERIC(15,3) NOT NULL DEFAULT 0,
        reference_type VARCHAR(40) DEFAULT '',
        reference_id   INTEGER DEFAULT NULL,
        party_label    VARCHAR(220) DEFAULT '',
        notes          TEXT DEFAULT '',
        created_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at     TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_fim_branch ON factory_inventory_movements(branch_id);
      CREATE INDEX IF NOT EXISTS idx_fim_inv ON factory_inventory_movements(inventory_id);
    `).catch((e) => { console.error('Phase 20 (Factory Commerce) migration error:', e.message); });

    // Phase 21: IT Support Ticket System & Mandatory Announcements (نظام الدعم الفني وتذاكر الـ IT)
    await client.query(`
      ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
      ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('admin', 'branch_user', 'it_support'));

      CREATE TABLE IF NOT EXISTS support_tickets (
        id              SERIAL PRIMARY KEY,
        ticket_number   VARCHAR(30) NOT NULL UNIQUE,
        branch_id       INTEGER REFERENCES branches(id) ON DELETE SET NULL,
        user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        title           VARCHAR(255) NOT NULL,
        category        VARCHAR(60) NOT NULL DEFAULT 'technical',
        module_name     VARCHAR(100) DEFAULT '',
        priority        VARCHAR(20) NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high', 'urgent')),
        description     TEXT NOT NULL,
        screenshot_data TEXT,
        status          VARCHAR(20) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'resolved', 'closed')),
        resolved_at     TIMESTAMPTZ,
        created_at      TIMESTAMPTZ DEFAULT NOW(),
        updated_at      TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_st_branch ON support_tickets(branch_id);
      CREATE INDEX IF NOT EXISTS idx_st_status ON support_tickets(status);

      CREATE TABLE IF NOT EXISTS support_ticket_replies (
        id              SERIAL PRIMARY KEY,
        ticket_id       INTEGER NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
        user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        sender_role     VARCHAR(20) NOT NULL,
        message         TEXT NOT NULL,
        screenshot_data TEXT,
        created_at      TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_str_ticket ON support_ticket_replies(ticket_id);

      CREATE TABLE IF NOT EXISTS it_announcements (
        id               SERIAL PRIMARY KEY,
        title            VARCHAR(255) NOT NULL,
        message          TEXT NOT NULL,
        priority         VARCHAR(20) NOT NULL DEFAULT 'info' CHECK (priority IN ('info', 'warning', 'urgent')),
        target_scope     VARCHAR(30) NOT NULL DEFAULT 'branches' CHECK (target_scope IN ('all', 'branches', 'branch', 'admin')),
        target_branch_id INTEGER REFERENCES branches(id) ON DELETE CASCADE,
        include_admin    BOOLEAN DEFAULT false,
        created_by       INTEGER REFERENCES users(id) ON DELETE SET NULL,
        is_active        BOOLEAN DEFAULT true,
        created_at       TIMESTAMPTZ DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS it_announcement_acks (
        id              SERIAL PRIMARY KEY,
        announcement_id INTEGER NOT NULL REFERENCES it_announcements(id) ON DELETE CASCADE,
        user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        branch_id       INTEGER REFERENCES branches(id) ON DELETE SET NULL,
        acknowledged_at TIMESTAMPTZ DEFAULT NOW(),
        UNIQUE (announcement_id, user_id)
      );
      CREATE INDEX IF NOT EXISTS idx_iaa_ann ON it_announcement_acks(announcement_id);
    `).catch((e) => { console.error('Phase 21 (IT Support) migration error:', e.message); });

    // Phase 22: Factory Commerce Return Offsets & IT Support Paid Service Controls
    await client.query(`
      ALTER TABLE factory_sales
        ADD COLUMN IF NOT EXISTS offset_return_inventory_id INTEGER REFERENCES inventory(id) ON DELETE SET NULL,
        ADD COLUMN IF NOT EXISTS offset_return_item VARCHAR(150) DEFAULT '',
        ADD COLUMN IF NOT EXISTS offset_return_weight NUMERIC(15,3) DEFAULT 0,
        ADD COLUMN IF NOT EXISTS offset_return_price NUMERIC(15,2) DEFAULT 0,
        ADD COLUMN IF NOT EXISTS offset_return_amount NUMERIC(15,2) DEFAULT 0,
        ADD COLUMN IF NOT EXISTS apply_return_offset BOOLEAN DEFAULT false,
        ADD COLUMN IF NOT EXISTS offset_tx_type VARCHAR(30) DEFAULT '',
        ADD COLUMN IF NOT EXISTS offset_tx_id INTEGER DEFAULT NULL;

      ALTER TABLE factory_purchases
        ADD COLUMN IF NOT EXISTS offset_return_inventory_id INTEGER REFERENCES inventory(id) ON DELETE SET NULL,
        ADD COLUMN IF NOT EXISTS offset_return_item VARCHAR(150) DEFAULT '',
        ADD COLUMN IF NOT EXISTS offset_return_weight NUMERIC(15,3) DEFAULT 0,
        ADD COLUMN IF NOT EXISTS offset_return_price NUMERIC(15,2) DEFAULT 0,
        ADD COLUMN IF NOT EXISTS offset_return_amount NUMERIC(15,2) DEFAULT 0,
        ADD COLUMN IF NOT EXISTS apply_return_offset BOOLEAN DEFAULT false,
        ADD COLUMN IF NOT EXISTS offset_tx_type VARCHAR(30) DEFAULT '',
        ADD COLUMN IF NOT EXISTS offset_tx_id INTEGER DEFAULT NULL;

      CREATE TABLE IF NOT EXISTS support_service_settings (
        id               SERIAL PRIMARY KEY,
        scope_key        VARCHAR(50) NOT NULL UNIQUE,
        mode             VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (mode IN ('inherit', 'active', 'locked', 'hidden')),
        disabled_message TEXT NOT NULL DEFAULT 'خدمة الدعم الفني مدفوعة وغير مفعلة حالياً لهذا الحساب. يرجى التواصل مع فريق الدعم الفني (IT) للتفعيل.',
        updated_by       INTEGER REFERENCES users(id) ON DELETE SET NULL,
        updated_at       TIMESTAMPTZ DEFAULT NOW()
      );

      INSERT INTO support_service_settings (scope_key, mode, disabled_message)
      VALUES ('global', 'active', 'خدمة الدعم الفني مدفوعة وغير مفعلة حالياً لهذا الحساب. يرجى التواصل مع فريق الدعم الفني (IT) للتفعيل.')
      ON CONFLICT (scope_key) DO NOTHING;
    `).catch((e) => { console.error('Phase 22 migration error:', e.message); });

    // Phase 23: Factory Unified Master Parties (360° Multi-Role) + Smart Import Source Tracking
    await client.query(`
      CREATE TABLE IF NOT EXISTS factory_master_parties (
        id              SERIAL PRIMARY KEY,
        branch_id       INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        display_name    VARCHAR(180) NOT NULL,
        normalized_name VARCHAR(180) NOT NULL,
        aliases         JSONB NOT NULL DEFAULT '[]'::jsonb,
        phone           VARCHAR(40) DEFAULT '',
        notes           TEXT DEFAULT '',
        is_active       BOOLEAN DEFAULT true,
        created_at      TIMESTAMPTZ DEFAULT NOW(),
        updated_at      TIMESTAMPTZ DEFAULT NOW(),
        UNIQUE (branch_id, normalized_name)
      );
      CREATE INDEX IF NOT EXISTS idx_fmp_branch ON factory_master_parties(branch_id);

      CREATE TABLE IF NOT EXISTS factory_import_batches (
        id            SERIAL PRIMARY KEY,
        branch_id     INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        batch_label   VARCHAR(255) NOT NULL DEFAULT '',
        files_summary JSONB NOT NULL DEFAULT '[]'::jsonb,
        stats_json    JSONB NOT NULL DEFAULT '{}'::jsonb,
        status        VARCHAR(20) NOT NULL DEFAULT 'committed' CHECK (status IN ('committed', 'reverted')),
        created_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at    TIMESTAMPTZ DEFAULT NOW(),
        reverted_at   TIMESTAMPTZ DEFAULT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_fib_branch ON factory_import_batches(branch_id);

      CREATE TABLE IF NOT EXISTS factory_party_cross_settlements (
        id              SERIAL PRIMARY KEY,
        branch_id       INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
        master_party_id INTEGER NOT NULL REFERENCES factory_master_parties(id) ON DELETE CASCADE,
        date            DATE NOT NULL DEFAULT CURRENT_DATE,
        from_role       VARCHAR(20) NOT NULL CHECK (from_role IN ('customer', 'supplier', 'extrusion')),
        to_role         VARCHAR(20) NOT NULL CHECK (to_role IN ('customer', 'supplier', 'extrusion')),
        amount          NUMERIC(15,2) NOT NULL DEFAULT 0,
        notes           TEXT DEFAULT '',
        linked_txs      JSONB NOT NULL DEFAULT '[]'::jsonb,
        created_by      INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at      TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_fpcs_branch ON factory_party_cross_settlements(branch_id);
      CREATE INDEX IF NOT EXISTS idx_fpcs_master ON factory_party_cross_settlements(master_party_id);

      ALTER TABLE factory_customers
        ADD COLUMN IF NOT EXISTS master_party_id INTEGER REFERENCES factory_master_parties(id) ON DELETE SET NULL;
      ALTER TABLE factory_suppliers
        ADD COLUMN IF NOT EXISTS master_party_id INTEGER REFERENCES factory_master_parties(id) ON DELETE SET NULL;
      ALTER TABLE factory_extrusion_suppliers
        ADD COLUMN IF NOT EXISTS master_party_id INTEGER REFERENCES factory_master_parties(id) ON DELETE SET NULL;

      ALTER TABLE factory_customer_transactions
        ADD COLUMN IF NOT EXISTS import_batch_id INTEGER REFERENCES factory_import_batches(id) ON DELETE SET NULL,
        ADD COLUMN IF NOT EXISTS import_source_key VARCHAR(255) DEFAULT '';
      ALTER TABLE factory_customer_weight_matches
        ADD COLUMN IF NOT EXISTS import_batch_id INTEGER REFERENCES factory_import_batches(id) ON DELETE SET NULL,
        ADD COLUMN IF NOT EXISTS import_source_key VARCHAR(255) DEFAULT '';
      ALTER TABLE factory_supplier_transactions
        ADD COLUMN IF NOT EXISTS import_batch_id INTEGER REFERENCES factory_import_batches(id) ON DELETE SET NULL,
        ADD COLUMN IF NOT EXISTS import_source_key VARCHAR(255) DEFAULT '';
      ALTER TABLE factory_supplier_scales
        ADD COLUMN IF NOT EXISTS import_batch_id INTEGER REFERENCES factory_import_batches(id) ON DELETE SET NULL,
        ADD COLUMN IF NOT EXISTS import_source_key VARCHAR(255) DEFAULT '';
      ALTER TABLE factory_mold_scales
        ADD COLUMN IF NOT EXISTS import_batch_id INTEGER REFERENCES factory_import_batches(id) ON DELETE SET NULL,
        ADD COLUMN IF NOT EXISTS import_source_key VARCHAR(255) DEFAULT '';
      ALTER TABLE factory_pending_sorting
        ADD COLUMN IF NOT EXISTS import_batch_id INTEGER REFERENCES factory_import_batches(id) ON DELETE SET NULL,
        ADD COLUMN IF NOT EXISTS import_source_key VARCHAR(255) DEFAULT '';
      ALTER TABLE factory_car_freights
        ADD COLUMN IF NOT EXISTS import_batch_id INTEGER REFERENCES factory_import_batches(id) ON DELETE SET NULL,
        ADD COLUMN IF NOT EXISTS import_source_key VARCHAR(255) DEFAULT '';
      ALTER TABLE factory_extrusion_transactions
        ADD COLUMN IF NOT EXISTS import_batch_id INTEGER REFERENCES factory_import_batches(id) ON DELETE SET NULL,
        ADD COLUMN IF NOT EXISTS import_source_key VARCHAR(255) DEFAULT '';
      ALTER TABLE factory_production_batches
        ADD COLUMN IF NOT EXISTS import_batch_id INTEGER REFERENCES factory_import_batches(id) ON DELETE SET NULL,
        ADD COLUMN IF NOT EXISTS import_source_key VARCHAR(255) DEFAULT '';
      ALTER TABLE factory_furnace_floor_logs
        ADD COLUMN IF NOT EXISTS import_batch_id INTEGER REFERENCES factory_import_batches(id) ON DELETE SET NULL,
        ADD COLUMN IF NOT EXISTS import_source_key VARCHAR(255) DEFAULT '';
      ALTER TABLE factory_furnace_wages
        ADD COLUMN IF NOT EXISTS import_batch_id INTEGER REFERENCES factory_import_batches(id) ON DELETE SET NULL,
        ADD COLUMN IF NOT EXISTS import_source_key VARCHAR(255) DEFAULT '';
      ALTER TABLE factory_furnace_diesel
        ADD COLUMN IF NOT EXISTS import_batch_id INTEGER REFERENCES factory_import_batches(id) ON DELETE SET NULL,
        ADD COLUMN IF NOT EXISTS import_source_key VARCHAR(255) DEFAULT '';
    `).catch((e) => { console.error('Phase 23 (Unified Master Parties) migration error:', e.message); });

    console.log('✅ Migrations completed successfully.');
  } catch (err) {
    console.error('❌ Migration error:', err.message);
    throw err;
  } finally {
    client.release();
  }
}

module.exports = runMigrations;
