const express = require('express');
const router = express.Router();
const { authenticate } = require('../../middleware/auth');
const c = require('./factoryParties.controller');
const smart = require('./factorySmartImport.controller');
const reclassify = require('./factoryReclassify.controller');

router.use(authenticate);

router.get('/', c.getMasterParties);
router.post('/merge', c.mergeMasterParties);
router.post('/reclassify', reclassify.reclassifyRecords);
router.delete('/cross-settlement/:settlementId', c.deleteCrossRoleSettlement);
router.post('/bulk-import', smart.bulkImportWorkbooks);
router.get('/import-batches', smart.getImportBatches);
router.post('/import-batches/:batchId/undo', smart.undoImportBatch);
router.get('/:id', c.getMasterParty360);
router.post('/:id/cross-settlement', c.createCrossRoleSettlement);

module.exports = router;
