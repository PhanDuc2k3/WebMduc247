import { authorizedRequest } from './identityApi';
const base = import.meta.env.VITE_PAYMENT_API_URL || 'http://localhost:5104';
const request = (path, options = {}) => authorizedRequest(`${base}/api/v2${path}`, options);
export const sellerBalanceApi = {
    summary: (storeId) => request(`/seller/stores/${storeId}/balance`),
    payouts: (storeId, page = 1) => request(`/seller/stores/${storeId}/payouts?page=${page}&limit=20`),
    ledger: (storeId, page = 1) => request(`/seller/stores/${storeId}/ledger?page=${page}&limit=20`),
    create: (storeId, input) => request(`/seller/stores/${storeId}/payouts`, { method: 'POST', body: input }),
    cancel: (payoutId) => request(`/seller/payouts/${payoutId}/cancel`, { method: 'POST' }),
};
