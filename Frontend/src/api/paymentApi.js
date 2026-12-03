import axiosClient from "./axiosClient";
const paymentApi = {
    // Tạo thanh toán VNPay
    createVNPayPayment: (data) => axiosClient.post("/api/payment/vnpay", data),
    // Tạo thanh toán VietQR
    createVietQRPayment: (data) => axiosClient.post("/api/payment/vietqr", data),
    // Đánh dấu đơn hàng đã thanh toán (từ redirect)
    markOrderPaid: (orderCode) => axiosClient.post(`/api/payment/mark-paid/${orderCode}`),
};
export default paymentApi;
