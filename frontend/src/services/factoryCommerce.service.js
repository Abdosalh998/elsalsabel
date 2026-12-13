import api from './api';

export const factoryCommerceService = {
  getParties: async () => (await api.get('/factory/commerce/parties')).data,
  getCatalog: async () => (await api.get('/factory/commerce/catalog')).data,
  syncCatalog: async () => (await api.post('/factory/commerce/inventory/sync-catalog')).data,
  transferWeight: async (payload) => (await api.post('/factory/commerce/inventory/transfer-weight', payload)).data,
  getInventoryMovements: async (inventoryId) => (await api.get(`/factory/commerce/inventory/${inventoryId}/movements`)).data,

  getSales: async (params = {}) => (await api.get('/factory/commerce/sales', { params })).data,
  createSale: async (payload) => (await api.post('/factory/commerce/sales', payload)).data,
  deleteSale: async (id) => (await api.delete(`/factory/commerce/sales/${id}`)).data,

  getPurchases: async (params = {}) => (await api.get('/factory/commerce/purchases', { params })).data,
  createPurchase: async (payload) => (await api.post('/factory/commerce/purchases', payload)).data,
  deletePurchase: async (id) => (await api.delete(`/factory/commerce/purchases/${id}`)).data,
};
