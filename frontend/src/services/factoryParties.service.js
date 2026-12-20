import api from './api';

export const factoryPartiesService = {
  getMasterParties: async (params = {}) => (await api.get('/factory/parties', { params })).data,
  getMasterParty360: async (id) => (await api.get(`/factory/parties/${id}`)).data,
  mergeMasterParties: async (payload) => (await api.post('/factory/parties/merge', payload)).data,
  createCrossSettlement: async (id, payload) => (await api.post(`/factory/parties/${id}/cross-settlement`, payload)).data,
  deleteCrossSettlement: async (settlementId) => (await api.delete(`/factory/parties/cross-settlement/${settlementId}`)).data,
  bulkImportWorkbooks: async (payload) => (await api.post('/factory/parties/bulk-import', payload)).data,
  getImportBatches: async () => (await api.get('/factory/parties/import-batches')).data,
  undoImportBatch: async (batchId) => (await api.post(`/factory/parties/import-batches/${batchId}/undo`)).data,
  reclassifyRecords: async (payload) => (await api.post('/factory/parties/reclassify', payload)).data,
};
