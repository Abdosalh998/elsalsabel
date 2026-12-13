import api from './api';

export const factoryProductionService = {
  // Materials & floor balance
  getMaterials: async () => (await api.get('/factory/production/materials')).data,
  upsertMaterial: async (payload) => (await api.post('/factory/production/materials', payload)).data,
  updateMaterial: async (id, payload) => (await api.put(`/factory/production/materials/${id}`, payload)).data,
  deleteMaterial: async (id) => (await api.delete(`/factory/production/materials/${id}`)).data,

  // Production batches (حساب تشغيل القوالب)
  getBatches: async (params = {}) => (await api.get('/factory/production/batches', { params })).data,
  createBatch: async (payload) => (await api.post('/factory/production/batches', payload)).data,
  syncBatchToInventory: async (id, payload = {}) => (await api.post(`/factory/production/batches/${id}/sync-inventory`, payload)).data,
  updateBatch: async (id, payload) => (await api.put(`/factory/production/batches/${id}`, payload)).data,
  deleteBatch: async (id) => (await api.delete(`/factory/production/batches/${id}`)).data,

  // Furnace floor logs & returns (تفاصيل صالة الأفران والمرتجعات)
  getFloorLogs: async (params = {}) => (await api.get('/factory/production/floor-logs', { params })).data,
  createFloorLog: async (payload) => (await api.post('/factory/production/floor-logs', payload)).data,
  deleteFloorLog: async (id) => (await api.delete(`/factory/production/floor-logs/${id}`)).data,

  // Furnace wages & advances (أجور الأفران والسلف)
  getWages: async (params = {}) => (await api.get('/factory/production/wages', { params })).data,
  createWage: async (payload) => (await api.post('/factory/production/wages', payload)).data,
  syncWageToExpense: async (id, payload = {}) => (await api.post(`/factory/production/wages/${id}/sync-expense`, payload)).data,
  deleteWage: async (id) => (await api.delete(`/factory/production/wages/${id}`)).data,

  // Furnace diesel consumption (السولار)
  getDiesel: async (params = {}) => (await api.get('/factory/production/diesel', { params })).data,
  createDiesel: async (payload) => (await api.post('/factory/production/diesel', payload)).data,
  syncDieselToExpense: async (id, payload = {}) => (await api.post(`/factory/production/diesel/${id}/sync-expense`, payload)).data,
  deleteDiesel: async (id) => (await api.delete(`/factory/production/diesel/${id}`)).data,

  // Excel bulk import
  importFromExcel: async (payload) => (await api.post('/factory/production/import', payload)).data,
};
