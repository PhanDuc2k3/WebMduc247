// Old wallet routes use this compatibility stub. Wallet V2 has a separate API client.
const unavailable = () => Promise.reject(Object.assign(new Error("Ví nội bộ chưa khả dụng. Vui lòng xem Thanh toán & hoàn tiền theo đơn hàng."), { code: "WALLET_UNAVAILABLE" }));
const walletApi = {
    getWallet: unavailable,
    getTransactions: unavailable,
    deposit: unavailable,
    sendWithdrawalCode: unavailable,
    withdraw: unavailable,
    sendPaymentCode: unavailable,
    payWithWallet: unavailable,
};
export default walletApi;
