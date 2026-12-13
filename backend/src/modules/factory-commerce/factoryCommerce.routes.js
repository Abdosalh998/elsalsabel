const express = require('express');
const router = express.Router();
const { authenticate } = require('../../middleware/auth');
const c = require('./factoryCommerce.controller');

router.use(authenticate);

// Unified parties (عميل / مورد خامات / مصنع تشغيل)
router.get('/parties', c.getUnifiedParties);

// Warehouse catalog, item-to-item weight transfer & item movements
router.get('/catalog', c.getCatalog);
router.post('/inventory/sync-catalog', c.syncCatalogToInventory);
router.post('/inventory/transfer-weight', c.transferWeightBetweenItems);
router.get('/inventory/:inventoryId/movements', c.getInventoryMovements);

// Factory sales
router.get('/sales', c.getSales);
router.post('/sales', c.createSale);
router.delete('/sales/:id', c.deleteSale);

// Factory purchases
router.get('/purchases', c.getPurchases);
router.post('/purchases', c.createPurchase);
router.delete('/purchases/:id', c.deletePurchase);

module.exports = router;
