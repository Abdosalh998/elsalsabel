import api from './api';

export const factoryReportsService = {
  getDashboard: async () => (await api.get('/factory/reports/dashboard')).data,
  getComprehensive: async (params = {}) => (await api.get('/factory/reports/comprehensive', { params })).data,
  getModuleReport: async (params = {}) => (await api.get('/factory/reports/module', { params })).data,
  resetBranchData: async (payload) => (await api.post('/factory/reports/reset-branch', payload)).data,
};
