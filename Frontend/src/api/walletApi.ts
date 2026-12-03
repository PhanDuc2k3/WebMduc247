// Keep legacy callers closed until a server wallet ledger is implemented.
const unavailable = <T,>(): Promise<{ data: T }> => Promise.reject(Object.assign(
  new Error("Ví nội bộ chưa khả dụng. Vui lòng xem Thanh toán & hoàn tiền theo đơn hàng."),
  { code: "WALLET_UNAVAILABLE" }
));

export interface WalletData {
  _id: string;
  userId: string;
  balance: number;
  transactionCount: number;
}

export interface Transaction {
  _id?: string;
  type: 'deposit' | 'withdraw' | 'payment' | 'refund';
  amount: number;
  method: 'vnpay' | 'vietqr' | 'wallet' | 'cod' | 'system';
  orderCode?: string;
  description?: string;
  status: 'pending' | 'completed' | 'failed' | 'cancelled';
  paymentId?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface DepositData {
  amount: number;
  method: 'vnpay' | 'vietqr';
  orderCode?: string;
  paymentId?: string;
  description?: string;
}

export interface WithdrawData {
  amount: number;
  bankName: string;
  accountNumber: string;
  emailCode?: string;
}

export interface SendWithdrawalCodeData {
  amount: number;
  bankName: string;
  accountNumber: string;
}

export interface SendPaymentCodeData {
  orderCode: string;
  amount: number;
}

export interface PayWithWalletData {
  orderCode: string;
  amount: number;
  emailCode: string;
}

const walletApi = {
  getWallet: () => unavailable<{ wallet: WalletData }>(),
  getTransactions: (_page = 1, _limit = 20) => unavailable(),
  deposit: (_data: DepositData) => unavailable(),
  sendWithdrawalCode: (_data: SendWithdrawalCodeData) => unavailable(),
  withdraw: (_data: WithdrawData) => unavailable(),
  sendPaymentCode: (_data: SendPaymentCodeData) => unavailable(),
  payWithWallet: (_data: PayWithWalletData) => unavailable<{ message: string; wallet: { balance: number }; order: { orderCode: string; paymentStatus: string } }>(),
};
export default walletApi;
