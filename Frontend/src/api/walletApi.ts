type WalletResponse<T = unknown> = Promise<{ data: T }>;

// Old wallet routes use this compatibility stub. Wallet V2 has a separate API client.
const unavailable = <T,>(): WalletResponse<T> => Promise.reject(Object.assign(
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

const walletApi: {
  getWallet(): WalletResponse<{ wallet: WalletData }>;
  getTransactions(page?: number, limit?: number): WalletResponse;
  deposit(data: DepositData): WalletResponse;
  sendWithdrawalCode(data: SendWithdrawalCodeData): WalletResponse;
  withdraw(data: WithdrawData): WalletResponse;
  sendPaymentCode(data: SendPaymentCodeData): WalletResponse;
  payWithWallet(data: PayWithWalletData): WalletResponse<{
    message: string;
    wallet: { balance: number };
    order: { orderCode: string; paymentStatus: string };
  }>;
} = {
  getWallet: unavailable,
  getTransactions: unavailable,
  deposit: unavailable,
  sendWithdrawalCode: unavailable,
  withdraw: unavailable,
  sendPaymentCode: unavailable,
  payWithWallet: unavailable,
};
export default walletApi;
