const pool = require('../../config/db');
const { sendSuccess, sendError } = require('../../utils/helpers');

const VALID_PRIORITIES = ['low', 'medium', 'high', 'urgent'];
const VALID_STATUSES = ['open', 'in_progress', 'resolved', 'closed'];
const VALID_ANN_PRIORITIES = ['info', 'warning', 'urgent'];
const VALID_SCOPES = ['all', 'branches', 'branch', 'admin'];

const VALID_ACCESS_MODES = ['inherit', 'active', 'locked', 'hidden'];
const DEFAULT_DISABLED_MSG = 'خدمة الدعم الفني مدفوعة وغير مفعلة حالياً لهذا الحساب. يرجى التواصل مع فريق الدعم الفني (IT) للتفعيل.';

const resolveSupportAccess = async (user) => {
  if (!user || user.role === 'it_support') {
    return { mode: 'active', disabled_message: '', scope_key: 'it_support' };
  }
  const userScope = user.role === 'admin' ? 'admin' : `branch:${user.branch_id}`;
  const res = await pool.query(
    `SELECT scope_key, mode, disabled_message FROM support_service_settings WHERE scope_key IN ('global', $1)`,
    [userScope]
  );
  const globalRow = res.rows.find((r) => r.scope_key === 'global') || { mode: 'active', disabled_message: DEFAULT_DISABLED_MSG };
  const targetRow = res.rows.find((r) => r.scope_key === userScope);

  if (targetRow && targetRow.mode !== 'inherit') {
    return {
      mode: targetRow.mode,
      disabled_message: targetRow.disabled_message || globalRow.disabled_message || DEFAULT_DISABLED_MSG,
      scope_key: userScope,
      overridden: true,
    };
  }
  return {
    mode: globalRow.mode === 'inherit' ? 'active' : globalRow.mode,
    disabled_message: globalRow.disabled_message || DEFAULT_DISABLED_MSG,
    scope_key: userScope,
    overridden: false,
  };
};

const canAccessTicket = (user, ticket) => {
  if (!ticket || !user) return false;
  if (user.role === 'it_support') return true;
  if (user.role === 'admin') {
    return ticket.branch_id === null || ticket.user_id === user.id;
  }
  return Number(ticket.branch_id) === Number(user.branch_id);
};

/**
 * GET /api/support/badge
 * Lightweight counts for sidebar badge
 */
const getSupportBadge = async (req, res, next) => {
  try {
    if (req.user.role === 'it_support') {
      const resQ = await pool.query(`
        SELECT
          COUNT(*) FILTER (WHERE status = 'open') AS open_count,
          COUNT(*) FILTER (WHERE status = 'in_progress') AS in_progress_count,
          COUNT(*) FILTER (WHERE status IN ('open', 'in_progress') AND priority = 'urgent') AS urgent_count
        FROM support_tickets
      `);
      const r = resQ.rows[0] || {};
      return sendSuccess(res, {
        open_count: parseInt(r.open_count || 0, 10),
        in_progress_count: parseInt(r.in_progress_count || 0, 10),
        urgent_count: parseInt(r.urgent_count || 0, 10),
      });
    }

    const isAdmin = req.user.role === 'admin';
    const branchId = req.user.branch_id;

    const [tRes, aRes] = await Promise.all([
      pool.query(
        isAdmin
          ? `SELECT COUNT(*) FILTER (WHERE status IN ('open', 'in_progress')) AS active_tickets
             FROM support_tickets WHERE branch_id IS NULL OR user_id = $1`
          : `SELECT COUNT(*) FILTER (WHERE status IN ('open', 'in_progress')) AS active_tickets
             FROM support_tickets WHERE branch_id = $1`,
        [isAdmin ? req.user.id : branchId]
      ),
      pool.query(
        isAdmin
          ? `SELECT COUNT(*) AS pending_announcements
             FROM it_announcements a
             WHERE a.is_active = true
               AND (a.target_scope IN ('all', 'admin') OR a.include_admin = true)
               AND NOT EXISTS (
                 SELECT 1 FROM it_announcement_acks ack
                 WHERE ack.announcement_id = a.id AND ack.user_id = $1
               )`
          : `SELECT COUNT(*) AS pending_announcements
             FROM it_announcements a
             WHERE a.is_active = true
               AND (a.target_scope IN ('all', 'branches') OR (a.target_scope = 'branch' AND a.target_branch_id = $2))
               AND NOT EXISTS (
                 SELECT 1 FROM it_announcement_acks ack
                 WHERE ack.announcement_id = a.id AND ack.user_id = $1
               )`,
        isAdmin ? [req.user.id] : [req.user.id, branchId]
      ),
    ]);

    return sendSuccess(res, {
      active_tickets: parseInt(tRes.rows[0]?.active_tickets || 0, 10),
      pending_announcements: parseInt(aRes.rows[0]?.pending_announcements || 0, 10),
    });
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/support/tickets
 * IT sees all tickets; Branch/Admin see their own tickets
 */
const getTickets = async (req, res, next) => {
  try {
    const access = await resolveSupportAccess(req.user);
    if (access.mode !== 'active') {
      return sendError(res, access.disabled_message, 403);
    }
    const { status = 'all', priority = 'all', category = 'all', branch_id = 'all', search = '' } = req.query;
    const params = [];
    const conds = [];

    if (req.user.role === 'admin') {
      params.push(req.user.id);
      conds.push(`(t.branch_id IS NULL OR t.user_id = $${params.length})`);
    } else if (req.user.role !== 'it_support') {
      params.push(req.user.branch_id);
      conds.push(`t.branch_id = $${params.length}`);
    } else if (branch_id !== 'all') {
      if (branch_id === 'admin') {
        conds.push('t.branch_id IS NULL');
      } else {
        params.push(parseInt(branch_id, 10));
        conds.push(`t.branch_id = $${params.length}`);
      }
    }

    if (status !== 'all') {
      params.push(status);
      conds.push(`t.status = $${params.length}`);
    }
    if (priority !== 'all') {
      params.push(priority);
      conds.push(`t.priority = $${params.length}`);
    }
    if (category !== 'all') {
      params.push(category);
      conds.push(`t.category = $${params.length}`);
    }
    if (String(search || '').trim()) {
      params.push(`%${String(search).trim()}%`);
      const idx = params.length;
      conds.push(`(t.ticket_number ILIKE $${idx} OR t.title ILIKE $${idx} OR t.description ILIKE $${idx} OR COALESCE(b.name,'المدير العام') ILIKE $${idx} OR COALESCE(u.full_name,u.username) ILIKE $${idx})`);
    }

    const whereClause = conds.length ? `WHERE ${conds.join(' AND ')}` : '';

    const ticketsRes = await pool.query(
      `SELECT t.id, t.ticket_number, t.branch_id, t.user_id, t.title, t.category, t.module_name,
              t.priority, t.description,
              (t.screenshot_data IS NOT NULL AND t.screenshot_data <> '') AS has_screenshot,
              t.status, t.resolved_at, t.created_at, t.updated_at,
              COALESCE(b.name, 'الإدارة العامة') AS branch_name,
              COALESCE(b.branch_type, 'admin') AS branch_type,
              COALESCE(u.full_name, u.username) AS sender_name,
              u.username AS sender_username,
              (SELECT COUNT(*)::int FROM support_ticket_replies r WHERE r.ticket_id = t.id) AS replies_count,
              (SELECT r.sender_role FROM support_ticket_replies r WHERE r.ticket_id = t.id ORDER BY r.created_at DESC, r.id DESC LIMIT 1) AS last_reply_role
       FROM support_tickets t
       LEFT JOIN branches b ON b.id = t.branch_id
       JOIN users u ON u.id = t.user_id
       ${whereClause}
       ORDER BY
         CASE WHEN t.status = 'open' THEN 0 WHEN t.status = 'in_progress' THEN 1 WHEN t.status = 'resolved' THEN 2 ELSE 3 END,
         CASE WHEN t.priority = 'urgent' THEN 0 WHEN t.priority = 'high' THEN 1 WHEN t.priority = 'medium' THEN 2 ELSE 3 END,
         t.updated_at DESC, t.id DESC
       LIMIT 300`,
      params
    );

    // Summary counts (role-scoped without filters)
    const countParams = [];
    let countWhere = '';
    if (req.user.role === 'admin') {
      countParams.push(req.user.id);
      countWhere = 'WHERE (branch_id IS NULL OR user_id = $1)';
    } else if (req.user.role !== 'it_support') {
      countParams.push(req.user.branch_id);
      countWhere = 'WHERE branch_id = $1';
    }

    const [countsRes, branchesRes] = await Promise.all([
      pool.query(
        `SELECT
           COUNT(*)::int AS total,
           COUNT(*) FILTER (WHERE status = 'open')::int AS open,
           COUNT(*) FILTER (WHERE status = 'in_progress')::int AS in_progress,
           COUNT(*) FILTER (WHERE status = 'resolved')::int AS resolved,
           COUNT(*) FILTER (WHERE status = 'closed')::int AS closed,
           COUNT(*) FILTER (WHERE status IN ('open', 'in_progress') AND priority = 'urgent')::int AS urgent_active
         FROM support_tickets ${countWhere}`,
        countParams
      ),
      req.user.role === 'it_support'
        ? pool.query(`SELECT id, name, code, branch_type FROM branches WHERE is_active = true ORDER BY id ASC`)
        : Promise.resolve({ rows: [] }),
    ]);

    return sendSuccess(res, {
      tickets: ticketsRes.rows,
      counts: countsRes.rows[0] || { total: 0, open: 0, in_progress: 0, resolved: 0, closed: 0, urgent_active: 0 },
      branches: branchesRes.rows,
    });
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/support/tickets
 * Create a new support ticket (with optional screenshot)
 */
const createTicket = async (req, res, next) => {
  try {
    const access = await resolveSupportAccess(req.user);
    if (access.mode !== 'active') {
      return sendError(res, access.disabled_message, 403);
    }
    const {
      title,
      category = 'technical',
      module_name = '',
      priority = 'medium',
      description,
      screenshot_data = null,
    } = req.body;

    if (!String(title || '').trim() || !String(description || '').trim()) {
      return sendError(res, 'يرجى كتابة عنوان الشكوى وتفاصيل المشكلة.', 422);
    }

    const cleanPriority = VALID_PRIORITIES.includes(priority) ? priority : 'medium';

    if (screenshot_data && typeof screenshot_data === 'string') {
      if (!screenshot_data.startsWith('data:image/')) {
        return sendError(res, 'صيغة الصورة المرفقة غير صالحة.', 422);
      }
      if (screenshot_data.length > 6 * 1024 * 1024) {
        return sendError(res, 'حجم الصورة المرفقة كبير جداً (الحد الأقصى 4 ميجابايت).', 422);
      }
    }

    const year = new Date().getFullYear();
    const seqRes = await pool.query(`SELECT COALESCE(MAX(id), 0) + 1 AS next_id FROM support_tickets`);
    const nextNum = String(seqRes.rows[0]?.next_id || 1).padStart(4, '0');
    const ticket_number = `TKT-${year}-${nextNum}`;

    const branchId = req.user.role === 'branch_user' ? req.user.branch_id : null;

    const insertRes = await pool.query(
      `INSERT INTO support_tickets
         (ticket_number, branch_id, user_id, title, category, module_name, priority, description, screenshot_data, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'open')
       RETURNING id, ticket_number, branch_id, user_id, title, category, module_name, priority, description, status, created_at`,
      [
        ticket_number,
        branchId,
        req.user.id,
        String(title).trim(),
        String(category || 'technical').trim(),
        String(module_name || '').trim(),
        cleanPriority,
        String(description).trim(),
        screenshot_data || null,
      ]
    );

    return sendSuccess(res, insertRes.rows[0], 201, `تم إرسال التذكرة بنجاح (${ticket_number})`);
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/support/tickets/:id
 * Full ticket details + screenshot + conversation replies
 */
const getTicketDetails = async (req, res, next) => {
  try {
    const access = await resolveSupportAccess(req.user);
    if (access.mode !== 'active') {
      return sendError(res, access.disabled_message, 403);
    }
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) return sendError(res, 'رقم التذكرة غير صالح.', 400);

    const tRes = await pool.query(
      `SELECT t.*,
              COALESCE(b.name, 'الإدارة العامة') AS branch_name,
              COALESCE(u.full_name, u.username) AS sender_name,
              u.username AS sender_username
       FROM support_tickets t
       LEFT JOIN branches b ON b.id = t.branch_id
       JOIN users u ON u.id = t.user_id
       WHERE t.id = $1`,
      [id]
    );

    const ticket = tRes.rows[0];
    if (!ticket) return sendError(res, 'التذكرة غير موجودة.', 404);
    if (!canAccessTicket(req.user, ticket)) {
      return sendError(res, 'ليس لديك صلاحية عرض هذه التذكرة.', 403);
    }

    const rRes = await pool.query(
      `SELECT r.id, r.ticket_id, r.user_id, r.sender_role, r.message, r.screenshot_data, r.created_at,
              COALESCE(u.full_name, u.username) AS sender_name,
              COALESCE(b.name, CASE WHEN r.sender_role = 'it_support' THEN 'فريق الدعم الفني' ELSE 'الإدارة العامة' END) AS sender_branch
       FROM support_ticket_replies r
       JOIN users u ON u.id = r.user_id
       LEFT JOIN branches b ON b.id = u.branch_id
       WHERE r.ticket_id = $1
       ORDER BY r.created_at ASC, r.id ASC`,
      [id]
    );

    return sendSuccess(res, { ticket, replies: rRes.rows });
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/support/tickets/:id/replies
 * Add reply to ticket (IT, Branch, or Admin)
 */
const addTicketReply = async (req, res, next) => {
  try {
    const access = await resolveSupportAccess(req.user);
    if (access.mode !== 'active') {
      return sendError(res, access.disabled_message, 403);
    }
    const id = parseInt(req.params.id, 10);
    const { message, screenshot_data = null } = req.body;
    if (!Number.isFinite(id)) return sendError(res, 'رقم التذكرة غير صالح.', 400);
    if (!String(message || '').trim() && !screenshot_data) {
      return sendError(res, 'يرجى كتابة نص الرد.', 422);
    }

    if (screenshot_data && typeof screenshot_data === 'string' && !screenshot_data.startsWith('data:image/')) {
      return sendError(res, 'صيغة الصورة المرفقة غير صالحة.', 422);
    }

    const tRes = await pool.query(`SELECT * FROM support_tickets WHERE id = $1`, [id]);
    const ticket = tRes.rows[0];
    if (!ticket) return sendError(res, 'التذكرة غير موجودة.', 404);
    if (!canAccessTicket(req.user, ticket)) {
      return sendError(res, 'ليس لديك صلاحية الرد على هذه التذكرة.', 403);
    }

    const replyRes = await pool.query(
      `INSERT INTO support_ticket_replies (ticket_id, user_id, sender_role, message, screenshot_data)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [id, req.user.id, req.user.role, String(message || '').trim() || '(صورة مرفقة)', screenshot_data || null]
    );

    // If IT replies to an open ticket, auto-move to in_progress
    if (req.user.role === 'it_support' && ticket.status === 'open') {
      await pool.query(`UPDATE support_tickets SET status = 'in_progress', updated_at = NOW() WHERE id = $1`, [id]);
    } else {
      await pool.query(`UPDATE support_tickets SET updated_at = NOW() WHERE id = $1`, [id]);
    }

    return sendSuccess(res, replyRes.rows[0], 201, 'تم إرسال الرد بنجاح.');
  } catch (err) {
    next(err);
  }
};

/**
 * PATCH /api/support/tickets/:id/status
 * IT ONLY: Update ticket status
 */
const updateTicketStatus = async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    const { status } = req.body;
    if (!Number.isFinite(id)) return sendError(res, 'رقم التذكرة غير صالح.', 400);
    if (!VALID_STATUSES.includes(status)) {
      return sendError(res, 'حالة التذكرة غير صالحة.', 422);
    }

    const resolvedSql = (status === 'resolved' || status === 'closed') ? 'NOW()' : 'NULL';
    const updRes = await pool.query(
      `UPDATE support_tickets
       SET status = $1, resolved_at = ${resolvedSql}, updated_at = NOW()
       WHERE id = $2
       RETURNING *`,
      [status, id]
    );

    if (!updRes.rows[0]) return sendError(res, 'التذكرة غير موجودة.', 404);
    return sendSuccess(res, updRes.rows[0], 200, 'تم تحديث حالة التذكرة بنجاح.');
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/support/announcements/pending
 * For Branch Users & General Manager: unacknowledged active IT messages
 */
const getPendingAnnouncements = async (req, res, next) => {
  try {
    if (req.user.role === 'it_support') {
      return sendSuccess(res, []);
    }

    const isAdmin = req.user.role === 'admin';
    const branchId = req.user.branch_id;

    const result = await pool.query(
      isAdmin
        ? `SELECT a.id, a.title, a.message, a.priority, a.target_scope, a.created_at,
                  COALESCE(u.full_name, u.username, 'فريق الدعم الفني') AS sender_name
           FROM it_announcements a
           LEFT JOIN users u ON u.id = a.created_by
           WHERE a.is_active = true
             AND (a.target_scope IN ('all', 'admin') OR a.include_admin = true)
             AND NOT EXISTS (
               SELECT 1 FROM it_announcement_acks ack
               WHERE ack.announcement_id = a.id AND ack.user_id = $1
             )
           ORDER BY
             CASE WHEN a.priority = 'urgent' THEN 0 WHEN a.priority = 'warning' THEN 1 ELSE 2 END,
             a.created_at ASC`
        : `SELECT a.id, a.title, a.message, a.priority, a.target_scope, a.created_at,
                  COALESCE(u.full_name, u.username, 'فريق الدعم الفني') AS sender_name
           FROM it_announcements a
           LEFT JOIN users u ON u.id = a.created_by
           WHERE a.is_active = true
             AND (a.target_scope IN ('all', 'branches') OR (a.target_scope = 'branch' AND a.target_branch_id = $2))
             AND NOT EXISTS (
               SELECT 1 FROM it_announcement_acks ack
               WHERE ack.announcement_id = a.id AND ack.user_id = $1
             )
           ORDER BY
             CASE WHEN a.priority = 'urgent' THEN 0 WHEN a.priority = 'warning' THEN 1 ELSE 2 END,
             a.created_at ASC`,
      isAdmin ? [req.user.id] : [req.user.id, branchId]
    );

    return sendSuccess(res, result.rows);
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/support/announcements/history
 * All announcements relevant to the logged-in user (acknowledged or pending)
 */
const getMyAnnouncementsHistory = async (req, res, next) => {
  try {
    if (req.user.role === 'it_support') return sendSuccess(res, []);
    const isAdmin = req.user.role === 'admin';
    const branchId = req.user.branch_id;

    const result = await pool.query(
      isAdmin
        ? `SELECT a.*, ack.acknowledged_at,
                  COALESCE(u.full_name, u.username, 'فريق الدعم الفني') AS sender_name
           FROM it_announcements a
           LEFT JOIN users u ON u.id = a.created_by
           LEFT JOIN it_announcement_acks ack ON ack.announcement_id = a.id AND ack.user_id = $1
           WHERE (a.target_scope IN ('all', 'admin') OR a.include_admin = true)
           ORDER BY a.created_at DESC LIMIT 100`
        : `SELECT a.*, ack.acknowledged_at,
                  COALESCE(u.full_name, u.username, 'فريق الدعم الفني') AS sender_name
           FROM it_announcements a
           LEFT JOIN users u ON u.id = a.created_by
           LEFT JOIN it_announcement_acks ack ON ack.announcement_id = a.id AND ack.user_id = $1
           WHERE (a.target_scope IN ('all', 'branches') OR (a.target_scope = 'branch' AND a.target_branch_id = $2))
           ORDER BY a.created_at DESC LIMIT 100`,
      isAdmin ? [req.user.id] : [req.user.id, branchId]
    );

    return sendSuccess(res, result.rows);
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/support/announcements/:id/ack
 * Acknowledge / confirm receipt of an IT announcement
 */
const acknowledgeAnnouncement = async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) return sendError(res, 'معرف الرسالة غير صالح.', 400);

    const annRes = await pool.query(`SELECT * FROM it_announcements WHERE id = $1`, [id]);
    const ann = annRes.rows[0];
    if (!ann) return sendError(res, 'الرسالة غير موجودة.', 404);

    const isAdmin = req.user.role === 'admin';
    const targetsAdmin = ann.target_scope === 'all' || ann.target_scope === 'admin' || ann.include_admin === true;
    const targetsBranch = ann.target_scope === 'all' || ann.target_scope === 'branches' ||
      (ann.target_scope === 'branch' && Number(ann.target_branch_id) === Number(req.user.branch_id));

    if ((isAdmin && !targetsAdmin) || (!isAdmin && !targetsBranch)) {
      return sendError(res, 'هذه الرسالة غير موجهة لحسابك.', 403);
    }

    await pool.query(
      `INSERT INTO it_announcement_acks (announcement_id, user_id, branch_id)
       VALUES ($1, $2, $3)
       ON CONFLICT (announcement_id, user_id) DO NOTHING`,
      [id, req.user.id, req.user.branch_id || null]
    );

    return sendSuccess(res, { announcement_id: id, acknowledged: true }, 200, 'تم تأكيد استلام الرسالة بنجاح.');
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/support/announcements/manage
 * IT ONLY: list all announcements with detailed delivery/acknowledgment tracking per branch & admin
 */
const getITAnnouncementsManage = async (req, res, next) => {
  try {
    const [annRes, usersRes, acksRes, branchesRes] = await Promise.all([
      pool.query(
        `SELECT a.*, b.name AS target_branch_name, COALESCE(u.full_name, u.username) AS creator_name
         FROM it_announcements a
         LEFT JOIN branches b ON b.id = a.target_branch_id
         LEFT JOIN users u ON u.id = a.created_by
         ORDER BY a.created_at DESC LIMIT 100`
      ),
      pool.query(
        `SELECT u.id, u.username, u.full_name, u.role, u.branch_id, b.name AS branch_name
         FROM users u
         LEFT JOIN branches b ON b.id = u.branch_id
         WHERE u.is_active = true AND u.role IN ('branch_user', 'admin')
         ORDER BY CASE WHEN u.role = 'admin' THEN 1 ELSE 0 END, u.branch_id ASC, u.id ASC`
      ),
      pool.query(
        `SELECT announcement_id, user_id, acknowledged_at FROM it_announcement_acks`
      ),
      pool.query(
        `SELECT id, name, code, branch_type FROM branches WHERE is_active = true ORDER BY id ASC`
      ),
    ]);

    const ackMap = new Map();
    acksRes.rows.forEach((ack) => {
      ackMap.set(`${ack.announcement_id}:${ack.user_id}`, ack.acknowledged_at);
    });

    const announcements = annRes.rows.map((ann) => {
      const recipients = usersRes.rows
        .filter((u) => {
          if (u.role === 'admin') {
            return ann.target_scope === 'all' || ann.target_scope === 'admin' || ann.include_admin === true;
          }
          if (ann.target_scope === 'all' || ann.target_scope === 'branches') return true;
          if (ann.target_scope === 'branch') return Number(u.branch_id) === Number(ann.target_branch_id);
          return false;
        })
        .map((u) => {
          const ackTime = ackMap.get(`${ann.id}:${u.id}`) || null;
          return {
            user_id: u.id,
            username: u.username,
            full_name: u.full_name || u.username,
            role: u.role,
            branch_name: u.role === 'admin' ? 'المدير العام' : (u.branch_name || 'فرع'),
            acknowledged: Boolean(ackTime),
            acknowledged_at: ackTime,
          };
        });

      const ackedCount = recipients.filter((r) => r.acknowledged).length;
      return {
        ...ann,
        recipients,
        total_recipients: recipients.length,
        acknowledged_count: ackedCount,
      };
    });

    return sendSuccess(res, { announcements, branches: branchesRes.rows });
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/support/announcements
 * IT ONLY: broadcast a mandatory announcement to branches and/or General Manager
 */
const createITAnnouncement = async (req, res, next) => {
  try {
    const {
      title,
      message,
      priority = 'info',
      target_scope = 'all',
      target_branch_id = null,
      include_admin = false,
    } = req.body;

    if (!String(title || '').trim() || !String(message || '').trim()) {
      return sendError(res, 'يرجى كتابة عنوان الرسالة ونص التنبيه.', 422);
    }

    const cleanScope = VALID_SCOPES.includes(target_scope) ? target_scope : 'all';
    const cleanPriority = VALID_ANN_PRIORITIES.includes(priority) ? priority : 'info';
    const cleanBranchId = cleanScope === 'branch' && target_branch_id ? parseInt(target_branch_id, 10) : null;

    if (cleanScope === 'branch' && !cleanBranchId) {
      return sendError(res, 'يرجى اختيار الفرع المستهدف.', 422);
    }

    const cleanIncludeAdmin = cleanScope === 'all' || cleanScope === 'admin' ? true : Boolean(include_admin);

    const insRes = await pool.query(
      `INSERT INTO it_announcements (title, message, priority, target_scope, target_branch_id, include_admin, created_by, is_active)
       VALUES ($1, $2, $3, $4, $5, $6, $7, true)
       RETURNING *`,
      [
        String(title).trim(),
        String(message).trim(),
        cleanPriority,
        cleanScope,
        cleanBranchId,
        cleanIncludeAdmin,
        req.user.id,
      ]
    );

    return sendSuccess(res, insRes.rows[0], 201, 'تم إرسال الرسالة بنجاح وستظهر للمستهدفين عند الفتح.');
  } catch (err) {
    next(err);
  }
};

/**
 * PATCH /api/support/announcements/:id/toggle
 * IT ONLY: enable/disable announcement
 */
const toggleITAnnouncement = async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    const upd = await pool.query(
      `UPDATE it_announcements SET is_active = NOT is_active WHERE id = $1 RETURNING *`,
      [id]
    );
    if (!upd.rows[0]) return sendError(res, 'الرسالة غير موجودة.', 404);
    return sendSuccess(res, upd.rows[0], 200, upd.rows[0].is_active ? 'تم تفعيل الرسالة.' : 'تم إيقاف الرسالة.');
  } catch (err) {
    next(err);
  }
};

/**
 * DELETE /api/support/announcements/:id
 * IT ONLY: delete announcement
 */
const deleteITAnnouncement = async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    const del = await pool.query(`DELETE FROM it_announcements WHERE id = $1 RETURNING id`, [id]);
    if (!del.rows[0]) return sendError(res, 'الرسالة غير موجودة.', 404);
    return sendSuccess(res, { id }, 200, 'تم حذف الرسالة بنجاح.');
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/support/access-status
 * For Branch / Admin: returns resolved visibility mode & custom disabled message
 */
const getAccessStatus = async (req, res, next) => {
  try {
    const access = await resolveSupportAccess(req.user);
    return sendSuccess(res, access);
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/support/access-settings
 * IT ONLY: get global + per-branch + admin support module visibility settings
 */
const getAccessSettings = async (req, res, next) => {
  try {
    const [settingsRes, branchesRes] = await Promise.all([
      pool.query(`SELECT scope_key, mode, disabled_message, updated_at FROM support_service_settings`),
      pool.query(`SELECT id, name, code, branch_type FROM branches WHERE is_active = true ORDER BY id ASC`),
    ]);

    const map = new Map();
    settingsRes.rows.forEach((r) => map.set(r.scope_key, r));

    const global = map.get('global') || {
      scope_key: 'global',
      mode: 'active',
      disabled_message: DEFAULT_DISABLED_MSG,
    };

    const targets = [
      {
        scope_key: 'admin',
        label: 'المدير العام (الإدارة العامة)',
        mode: map.get('admin')?.mode || 'inherit',
        disabled_message: map.get('admin')?.disabled_message || '',
        updated_at: map.get('admin')?.updated_at || null,
      },
      ...branchesRes.rows.map((b) => {
        const key = `branch:${b.id}`;
        const row = map.get(key);
        return {
          scope_key: key,
          branch_id: b.id,
          label: `فرع ${b.name}`,
          branch_type: b.branch_type,
          mode: row?.mode || 'inherit',
          disabled_message: row?.disabled_message || '',
          updated_at: row?.updated_at || null,
        };
      }),
    ];

    return sendSuccess(res, { global, targets });
  } catch (err) {
    next(err);
  }
};

/**
 * PUT /api/support/access-settings
 * IT ONLY: update global or per-branch/admin visibility mode and disabled reason message
 */
const updateAccessSettings = async (req, res, next) => {
  const client = await pool.connect();
  try {
    const {
      scope_key = 'global',
      mode = 'active',
      disabled_message = '',
      apply_to_all = false,
    } = req.body;

    if (!VALID_ACCESS_MODES.includes(mode)) {
      return sendError(res, 'وضع التشغيل غير صالح.', 422);
    }
    if (scope_key === 'global' && mode === 'inherit') {
      return sendError(res, 'لا يمكن ضبط الإعداد العام على (اتّباع الإعداد العام).', 422);
    }

    const cleanMsg = String(disabled_message || '').trim() || DEFAULT_DISABLED_MSG;
    await client.query('BEGIN');

    await client.query(
      `INSERT INTO support_service_settings (scope_key, mode, disabled_message, updated_by, updated_at)
       VALUES ($1, $2, $3, $4, NOW())
       ON CONFLICT (scope_key) DO UPDATE
       SET mode = EXCLUDED.mode,
           disabled_message = EXCLUDED.disabled_message,
           updated_by = EXCLUDED.updated_by,
           updated_at = NOW()`,
      [scope_key, mode, cleanMsg, req.user.id]
    );

    if (scope_key === 'global' && apply_to_all) {
      await client.query(
        `UPDATE support_service_settings
         SET mode = 'inherit', disabled_message = '', updated_by = $1, updated_at = NOW()
         WHERE scope_key <> 'global'`,
        [req.user.id]
      );
    }

    await client.query('COMMIT');
    return sendSuccess(res, { scope_key, mode, disabled_message: cleanMsg }, 200, 'تم حفظ إعدادات موديول الدعم الفني بنجاح.');
  } catch (err) {
    await client.query('ROLLBACK');
    next(err);
  } finally {
    client.release();
  }
};

module.exports = {
  getSupportBadge,
  getAccessStatus,
  getAccessSettings,
  updateAccessSettings,
  getTickets,
  createTicket,
  getTicketDetails,
  addTicketReply,
  updateTicketStatus,
  getPendingAnnouncements,
  getMyAnnouncementsHistory,
  acknowledgeAnnouncement,
  getITAnnouncementsManage,
  createITAnnouncement,
  toggleITAnnouncement,
  deleteITAnnouncement,
};
