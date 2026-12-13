import api from './api';

export const factoryCustomerService = {
  getCustomers: async (params = {}) => {
    const { data } = await api.get('/factory/customers', { params });
    return data;
  },

  createCustomer: async (payload) => {
    const { data } = await api.post('/factory/customers', payload);
    return data;
  },

  updateCustomer: async (id, payload) => {
    const { data } = await api.put(`/factory/customers/${id}`, payload);
    return data;
  },

  deleteCustomer: async (id) => {
    const { data } = await api.delete(`/factory/customers/${id}`);
    return data;
  },

  getItems: async (params = {}) => {
    const { data } = await api.get('/factory/customers/items', { params });
    return data;
  },

  createItem: async (payload) => {
    const { data } = await api.post('/factory/customers/items', payload);
    return data;
  },

  deleteItem: async (itemId) => {
    const { data } = await api.delete(`/factory/customers/items/${itemId}`);
    return data;
  },

  getTransactions: async (params = {}) => {
    const { data } = await api.get('/factory/customers/transactions', { params });
    return data;
  },

  createTransaction: async (payload) => {
    const { data } = await api.post('/factory/customers/transactions', payload);
    return data;
  },

  syncTransactionToTreasury: async (txId, payload = {}) => {
    const { data } = await api.post(`/factory/customers/transactions/${txId}/sync-treasury`, payload);
    return data;
  },

  updateTransaction: async (txId, payload) => {
    const { data } = await api.put(`/factory/customers/transactions/${txId}`, payload);
    return data;
  },

  deleteTransaction: async (txId) => {
    const { data } = await api.delete(`/factory/customers/transactions/${txId}`);
    return data;
  },

  getWeightMatches: async (params = {}) => {
    const { data } = await api.get('/factory/customers/weight-matches', { params });
    return data;
  },

  createWeightMatch: async (payload) => {
    const { data } = await api.post('/factory/customers/weight-matches', payload);
    return data;
  },

  deleteWeightMatch: async (id) => {
    const { data } = await api.delete(`/factory/customers/weight-matches/${id}`);
    return data;
  },

  importFromExcel: async (payload) => {
    const { data } = await api.post('/factory/customers/import', payload);
    return data;
  },
};
