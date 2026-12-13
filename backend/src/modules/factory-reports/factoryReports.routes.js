const express = require('express');
const router = express.Router();
const { authenticate } = require('../../middleware/auth');
const c = require('./factoryReports.controller');

router.use(authenticate);

router.get('/dashboard', c.getFactoryDashboard);
router.get('/comprehensive', c.getFactoryComprehensiveReport);
router.get('/module', c.getFactoryModuleReport);

module.exports = router;
