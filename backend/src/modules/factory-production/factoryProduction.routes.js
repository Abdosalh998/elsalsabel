const express = require('express');
const router = express.Router();
const { authenticate } = require('../../middleware/auth');
const c = require('./factoryProduction.controller');

router.use(authenticate);

// Materials & floor balance
router.get('/materials', c.getMaterials);
router.post('/materials', c.upsertMaterial);
router.put('/materials/:id', c.updateMaterial);
router.delete('/materials/:id', c.deleteMaterial);

// Production batches (حساب تشغيل القوالب)
router.get('/batches', c.getBatches);
router.post('/batches', c.createBatch);
router.post('/batches/:id/sync-inventory', c.syncBatchToInventory);
router.put('/batches/:id', c.updateBatch);
router.delete('/batches/:id', c.deleteBatch);

// Furnace floor logs & returns (تفاصيل صالة الأفران والمرتجعات)
router.get('/floor-logs', c.getFloorLogs);
router.post('/floor-logs', c.createFloorLog);
router.delete('/floor-logs/:id', c.deleteFloorLog);

// Furnace wages (أجور عمال الأفران والسلف)
router.get('/wages', c.getWages);
router.post('/wages', c.createWage);
router.post('/wages/:id/sync-expense', c.syncWageToExpense);
router.delete('/wages/:id', c.deleteWage);

// Diesel consumption (السولار)
router.get('/diesel', c.getDiesel);
router.post('/diesel', c.createDiesel);
router.post('/diesel/:id/sync-expense', c.syncDieselToExpense);
router.delete('/diesel/:id', c.deleteDiesel);

// Bulk Excel import
router.post('/import', c.importFromExcel);

module.exports = router;
