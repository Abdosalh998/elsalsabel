import api from './api';

export const factorySupplierService = {
  // Raw Material Suppliers
  getSuppliers: async (params = {}) => (await api.get('/factory/suppliers', { params })).data,
  createSupplier: async (payload) => (await api.post('/factory/suppliers', payload)).data,
  updateSupplier: async (id, payload) => (await api.put(`/factory/suppliers/${id}`, payload)).data,
  deleteSupplier: async (id) => (await api.delete(`/factory/suppliers/${id}`)).data,

  // Supplier Transactions
  getTransactions: async (params = {}) => (await api.get('/factory/suppliers/transactions', { params })).data,
  createTransaction: async (payload) => (await api.post('/factory/suppliers/transactions', payload)).data,
  syncTransactionToExpense: async (txId, payload = {}) => (await api.post(`/factory/suppliers/transactions/${txId}/sync-expense`, payload)).data,
  updateTransaction: async (txId, payload) => (await api.put(`/factory/suppliers/transactions/${txId}`, payload)).data,
  deleteTransaction: async (txId) => (await api.delete(`/factory/suppliers/transactions/${txId}`)).data,

  // Scales & Mold Scales
  getScales: async (params = {}) => (await api.get('/factory/suppliers/scales', { params })).data,
  createScale: async (payload) => (await api.post('/factory/suppliers/scales', payload)).data,
  updateScale: async (id, payload) => (await api.put(`/factory/suppliers/scales/${id}`, payload)).data,
  deleteScale: async (id) => (await api.delete(`/factory/suppliers/scales/${id}`)).data,

  getMoldScales: async () => (await api.get('/factory/suppliers/mold-scales')).data,
  createMoldScale: async (payload) => (await api.post('/factory/suppliers/mold-scales', payload)).data,
  deleteMoldScale: async (id) => (await api.delete(`/factory/suppliers/mold-scales/${id}`)).data,

  // Pending Sorting
  getPendingSorting: async (params = {}) => (await api.get('/factory/suppliers/pending-sorting', { params })).data,
  createPendingSorting: async (payload) => (await api.post('/factory/suppliers/pending-sorting', payload)).data,
  updatePendingSorting: async (id, payload) => (await api.put(`/factory/suppliers/pending-sorting/${id}`, payload)).data,
  deletePendingSorting: async (id) => (await api.delete(`/factory/suppliers/pending-sorting/${id}`)).data,

  // Car Freights
  getFreights: async () => (await api.get('/factory/suppliers/freights')).data,
  createFreight: async (payload) => (await api.post('/factory/suppliers/freights', payload)).data,
  updateFreight: async (id, payload) => (await api.put(`/factory/suppliers/freights/${id}`, payload)).data,
  syncFreightToExpense: async (id, payload = {}) => (await api.post(`/factory/suppliers/freights/${id}/sync-expense`, payload)).data,
  deleteFreight: async (id) => (await api.delete(`/factory/suppliers/freights/${id}`)).data,

  // Extrusion Suppliers
  getExtrusionSuppliers: async () => (await api.get('/factory/suppliers/extrusion')).data,
  createExtrusionSupplier: async (payload) => (await api.post('/factory/suppliers/extrusion', payload)).data,
  updateExtrusionSupplier: async (id, payload) => (await api.put(`/factory/suppliers/extrusion/${id}`, payload)).data,
  deleteExtrusionSupplier: async (id) => (await api.delete(`/factory/suppliers/extrusion/${id}`)).data,

  getExtrusionTransactions: async (params = {}) => (await api.get('/factory/suppliers/extrusion/transactions', { params })).data,
  createExtrusionTransaction: async (payload) => (await api.post('/factory/suppliers/extrusion/transactions', payload)).data,
  updateExtrusionTransaction: async (txId, payload) => (await api.put(`/factory/suppliers/extrusion/transactions/${txId}`, payload)).data,
  syncExtrusionTransactionToExpense: async (txId, payload = {}) => (await api.post(`/factory/suppliers/extrusion/transactions/${txId}/sync-expense`, payload)).data,
  deleteExtrusionTransaction: async (txId) => (await api.delete(`/factory/suppliers/extrusion/transactions/${txId}`)).data,

  // Import
  importFromExcel: async (payload) => (await api.post('/factory/suppliers/import', payload)).data,
};
