const express = require('express');
const router = express.Router();
const { authenticate, requireITSupport } = require('../../middleware/auth');
const c = require('./support.controller');

router.use(authenticate);

// Sidebar badge & service access controls
router.get('/badge', c.getSupportBadge);
router.get('/access-status', c.getAccessStatus);
router.get('/access-settings', requireITSupport, c.getAccessSettings);
router.put('/access-settings', requireITSupport, c.updateAccessSettings);

// Tickets (branches, admin, & IT)
router.get('/tickets', c.getTickets);
router.post('/tickets', c.createTicket);
router.get('/tickets/:id', c.getTicketDetails);
router.post('/tickets/:id/replies', c.addTicketReply);
router.patch('/tickets/:id/status', requireITSupport, c.updateTicketStatus);

// Announcements (Branches & Admin read/ack; IT manages)
router.get('/announcements/pending', c.getPendingAnnouncements);
router.get('/announcements/history', c.getMyAnnouncementsHistory);
router.post('/announcements/:id/ack', c.acknowledgeAnnouncement);

router.get('/announcements/manage', requireITSupport, c.getITAnnouncementsManage);
router.post('/announcements', requireITSupport, c.createITAnnouncement);
router.patch('/announcements/:id/toggle', requireITSupport, c.toggleITAnnouncement);
router.delete('/announcements/:id', requireITSupport, c.deleteITAnnouncement);

module.exports = router;
