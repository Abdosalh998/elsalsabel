const express = require('express');
const router = express.Router();
const { authenticate } = require('../../middleware/auth');
const {
  getCustomers,
  createCustomer,
  updateCustomer,
  deleteCustomer,
  getItems,
  createItem,
  deleteItem,
  getTransactions,
  createTransaction,
  syncTransactionToTreasury,
  updateTransaction,
  deleteTransaction,
  getWeightMatches,
  createWeightMatch,
  deleteWeightMatch,
  importFromExcel,
} = require('./factoryCustomers.controller');

router.use(authenticate);

// Items catalog
router.get('/items', getItems);
router.post('/items', createItem);
router.delete('/items/:itemId', deleteItem);

// Ledger transactions
router.get('/transactions', getTransactions);
router.post('/transactions', createTransaction);
router.post('/transactions/:txId/sync-treasury', syncTransactionToTreasury);
router.put('/transactions/:txId', updateTransaction);
router.delete('/transactions/:txId', deleteTransaction);

// Weight matching (كميات الشركات vs وزن العميل)
router.get('/weight-matches', getWeightMatches);
router.post('/weight-matches', createWeightMatch);
router.delete('/weight-matches/:id', deleteWeightMatch);

// Excel import
router.post('/import', importFromExcel);

// Customers directory
router.get('/', getCustomers);
router.post('/', createCustomer);
router.put('/:id', updateCustomer);
router.delete('/:id', deleteCustomer);

module.exports = router;
