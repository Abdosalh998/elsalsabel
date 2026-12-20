const express = require('express');
const router = express.Router();
const { authenticate } = require('../../middleware/auth');
const c = require('./factorySuppliers.controller');

router.use(authenticate);

// Raw material suppliers transactions
router.get('/transactions', c.getTransactions);
router.post('/transactions', c.createTransaction);
router.post('/transactions/:txId/sync-expense', c.syncTransactionToExpense);
router.put('/transactions/:txId', c.updateTransaction);
router.delete('/transactions/:txId', c.deleteTransaction);

// Scales (موازين الموردين وموازين القوالب)
router.get('/scales', c.getScales);
router.post('/scales', c.createScale);
router.put('/scales/:id', c.updateScale);
router.delete('/scales/:id', c.deleteScale);

router.get('/mold-scales', c.getMoldScales);
router.post('/mold-scales', c.createMoldScale);
router.delete('/mold-scales/:id', c.deleteMoldScale);

// Pending sorting (تحت الفرز والمرتجعات)
router.get('/pending-sorting', c.getPendingSorting);
router.post('/pending-sorting', c.createPendingSorting);
router.put('/pending-sorting/:id', c.updatePendingSorting);
router.delete('/pending-sorting/:id', c.deletePendingSorting);

// Car freights (نولون السيارات)
router.get('/freights', c.getFreights);
router.post('/freights', c.createFreight);
router.put('/freights/:id', c.updateFreight);
router.post('/freights/:id/sync-expense', c.syncFreightToExpense);
router.delete('/freights/:id', c.deleteFreight);

// Extrusion suppliers (موردين تشغيل القطاعات)
router.get('/extrusion/transactions', c.getExtrusionTransactions);
router.post('/extrusion/transactions', c.createExtrusionTransaction);
router.put('/extrusion/transactions/:txId', c.updateExtrusionTransaction);
router.post('/extrusion/transactions/:txId/sync-expense', c.syncExtrusionTransactionToExpense);
router.delete('/extrusion/transactions/:txId', c.deleteExtrusionTransaction);
router.get('/extrusion', c.getExtrusionSuppliers);
router.post('/extrusion', c.createExtrusionSupplier);
router.put('/extrusion/:id', c.updateExtrusionSupplier);
router.delete('/extrusion/:id', c.deleteExtrusionSupplier);

// Excel import
router.post('/import', c.importFromExcel);

// Raw material suppliers directory
router.get('/', c.getSuppliers);
router.post('/', c.createSupplier);
router.put('/:id', c.updateSupplier);
router.delete('/:id', c.deleteSupplier);

module.exports = router;
