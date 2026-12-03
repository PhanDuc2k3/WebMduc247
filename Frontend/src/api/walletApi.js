// Keep legacy callers closed until a server wallet ledger is implemented.
const unavailable = () => Promise.reject(Object.assign(new Error("Ví nội bộ chưa khả dụng. Vui lòng xem Thanh toán & hoàn tiền theo đơn hàng."), { code: "WALLET_UNAVAILABLE" }));
const walletApi = {
    getWallet: () => unavailable(),
    getTransactions: (_page = 1, _limit = 20) => unavailable(),
    deposit: (_data) => unavailable(),
    sendWithdrawalCode: (_data) => unavailable(),
    withdraw: (_data) => unavailable(),
    sendPaymentCode: (_data) => unavailable(),
    payWithWallet: (_data) => unavailable(),
};
export default walletApi;
