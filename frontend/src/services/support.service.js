import api from './api';

export const supportService = {
  getBadge: async () => (await api.get('/support/badge')).data,
  getAccessStatus: async () => (await api.get('/support/access-status')).data,
  getAccessSettings: async () => (await api.get('/support/access-settings')).data,
  updateAccessSettings: async (payload) => (await api.put('/support/access-settings', payload)).data,

  // Tickets
  getTickets: async (params = {}) => (await api.get('/support/tickets', { params })).data,
  createTicket: async (payload) => (await api.post('/support/tickets', payload)).data,
  getTicketDetails: async (id) => (await api.get(`/support/tickets/${id}`)).data,
  addReply: async (id, payload) => (await api.post(`/support/tickets/${id}/replies`, payload)).data,
  updateTicketStatus: async (id, status) => (await api.patch(`/support/tickets/${id}/status`, { status })).data,

  // Announcements (Branch / Admin)
  getPendingAnnouncements: async () => (await api.get('/support/announcements/pending')).data,
  getAnnouncementsHistory: async () => (await api.get('/support/announcements/history')).data,
  acknowledgeAnnouncement: async (id) => (await api.post(`/support/announcements/${id}/ack`)).data,

  // Announcements (IT Manage)
  getITAnnouncementsManage: async () => (await api.get('/support/announcements/manage')).data,
  createITAnnouncement: async (payload) => (await api.post('/support/announcements', payload)).data,
  toggleITAnnouncement: async (id) => (await api.patch(`/support/announcements/${id}/toggle`)).data,
  deleteITAnnouncement: async (id) => (await api.delete(`/support/announcements/${id}`)).data,
};
