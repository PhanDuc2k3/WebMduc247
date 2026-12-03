import { authorizedRequest } from './identityApi';
const base = import.meta.env.VITE_PAYMENT_API_URL || 'http://localhost:5104';
const request = (path, options = {}) => authorizedRequest(`${base}/api/v2/wallet${path}`, options);
export const buyerWalletApi = {
    summary: () => request(''),
    ledger: (page = 1) => request(`/ledger?page=${page}&limit=20`),
    topups: (page = 1) => request(`/topups?page=${page}&limit=20`),
    withdrawals: (page = 1) => request(`/withdrawals?page=${page}&limit=20`),
    topup: (body) => request('/topups', { method: 'POST', body }),
    vnpayTopup: (body) => request('/topups/vnpay', { method: 'POST', body }),
    vnpayRecheck: (id) => request(`/topups/vnpay/${id}/recheck`, { method: 'POST', body: {} }),
    vnpayResume: (id) => request(`/topups/vnpay/${id}/resume`, { method: 'POST', body: {} }),
    withdraw: (body) => request('/withdrawals', { method: 'POST', body }),
    cancel: (id) => request(`/withdrawals/${id}/cancel`, { method: 'POST' }),
    pay: (orderGroupId) => request('/payments', { method: 'POST', body: { orderGroupId } }),
};
