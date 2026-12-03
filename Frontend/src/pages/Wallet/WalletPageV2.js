import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowDownLeft, Download, ReceiptText, Search, ShieldCheck, Wallet } from "lucide-react";
import { orderV2Api, vnd } from "../../api/orderV2Api";
import { paymentV2Api } from "../../api/paymentV2Api";
import ContentBreadcrumb from "../../components/ui/ContentBreadcrumb";
import "./Wallet.css";
import "./WalletPageV2.css";
const PAGE_SIZE = 10;
const methodLabel = {
    COD: "Thanh toán khi nhận hàng", VNPAY: "Ví điện tử VNPay", VIETQR: "Chuyển khoản VietQR", WALLET: "Ví MDUC247",
};
const statusLabels = {
    PAID: "Đã thanh toán", SUCCEEDED: "Đã thanh toán", REFUNDED: "Đã hoàn tiền",
    PARTIALLY_REFUNDED: "Đã hoàn một phần", UNPAID: "Chưa thanh toán",
    INITIATED: "Đang khởi tạo", PENDING: "Đang xử lý", FAILED: "Thất bại", EXPIRED: "Hết hạn",
};
const formatDate = (value) => new Date(value).toLocaleString("vi-VN", { dateStyle: "short", timeStyle: "short" });
const csvCell = (value) => {
    const text = String(value);
    const safe = /^\s*[=+\-@]/.test(text) ? `'${text}` : text;
    return `"${safe.replaceAll('"', '""')}"`;
};
export default function WalletPageV2() {
    const [groups, setGroups] = useState([]);
    const [payments, setPayments] = useState({});
    const [methods, setMethods] = useState([]);
    const [methodsError, setMethodsError] = useState("");
    const [partialError, setPartialError] = useState("");
    const [page, setPage] = useState(1);
    const [total, setTotal] = useState(0);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [retry, setRetry] = useState(0);
    const [tab, setTab] = useState("all");
    const [period, setPeriod] = useState("all");
    const [status, setStatus] = useState("all");
    const [search, setSearch] = useState("");
    useEffect(() => {
        let active = true;
        setMethodsError("");
        setMethods([]);
        paymentV2Api.methods().then(result => {
            if (active)
                setMethods(result.methods.filter(item => item.available).map(item => item.code));
        }).catch(() => { if (active)
            setMethodsError("Không thể tải phương thức thanh toán."); });
        return () => { active = false; };
    }, [retry]);
    useEffect(() => {
        let active = true;
        setLoading(true);
        setError("");
        setPartialError("");
        setPayments({});
        setGroups([]);
        orderV2Api.buyerOrders({ page, limit: PAGE_SIZE }).then(async (result) => {
            if (!active)
                return;
            const visible = result.groups || [];
            const responses = await Promise.allSettled(visible.map(group => paymentV2Api.order(group.id)));
            if (!active)
                return;
            const next = {};
            responses.forEach((response, index) => {
                if (response.status === "fulfilled")
                    next[visible[index].id] = response.value;
            });
            const failed = responses.filter(response => response.status === "rejected").length;
            setPartialError(failed ? `Không thể tải thanh toán và hoàn tiền của ${failed} đơn hàng. Lịch sử hiện chưa đầy đủ.` : "");
            setGroups(visible);
            setTotal(result.total);
            setPayments(next);
            setLoading(false);
        }).catch(cause => {
            if (active) {
                setGroups([]);
                setTotal(0);
                setError(cause instanceof Error ? cause.message : "Không thể tải hoạt động thanh toán.");
                setLoading(false);
            }
        });
        return () => { active = false; };
    }, [page, retry]);
    const activities = useMemo(() => groups.flatMap(group => {
        const data = payments[group.id];
        if (!data)
            return [];
        return [
            ...data.intents.map(intent => ({ id: `payment-${intent.id}`, groupId: group.id, type: "payment",
                title: `Thanh toán đơn #${group.id.slice(0, 8).toUpperCase()}`, amount: intent.amountMinor,
                createdAt: intent.createdAt, status: statusLabels[intent.status] || `Trạng thái: ${intent.status}`,
                completed: ["SUCCEEDED", "REFUNDED", "PARTIALLY_REFUNDED"].includes(intent.status),
                reference: `${methodLabel[intent.method]} · ${intent.id}${intent.needsReview ? " · Cần đối soát" : ""}` })),
            ...(!data.intents.length ? [{ id: `order-${group.id}`, groupId: group.id, type: "payment",
                    title: `Đơn #${group.id.slice(0, 8).toUpperCase()} · Chưa có giao dịch`, amount: group.currentTotalMinor,
                    createdAt: group.createdAt, status: statusLabels[data.orderPaymentStatus] || `Trạng thái: ${data.orderPaymentStatus}`,
                    completed: false, reference: methodLabel[data.paymentMethod] }] : []),
            ...data.refunds.map(refund => ({ id: `refund-${refund.id}`, groupId: group.id, type: "refund",
                title: `Hoàn tiền đơn #${group.id.slice(0, 8).toUpperCase()}`, amount: refund.amountMinor,
                createdAt: refund.createdAt, status: refund.status === "SUCCEEDED" ? "Đã hoàn" : statusLabels[refund.status] || `Trạng thái: ${refund.status}`,
                completed: refund.status === "SUCCEEDED", reference: `${refund.reason} · ${refund.id}` })),
        ];
    }).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)), [groups, payments]);
    const filtered = activities.filter(item => {
        if (tab !== "all" && item.type !== tab)
            return false;
        if (period === "30d" && Date.parse(item.createdAt) < Date.now() - 30 * 86_400_000)
            return false;
        if (status !== "all" && item.status !== status)
            return false;
        const keyword = search.trim().toLocaleLowerCase("vi-VN");
        return !keyword || `${item.groupId} ${item.title} ${item.reference} ${item.status}`.toLocaleLowerCase("vi-VN").includes(keyword);
    });
    function downloadHistory() {
        if (loading || error || partialError)
            return;
        const lines = [["Thời gian", "Loại", "Mã đơn", "Nội dung", "Số tiền (VND)", "Trạng thái"],
            ...filtered.map(item => [formatDate(item.createdAt), item.type === "refund" ? "Hoàn tiền" : "Thanh toán",
                item.groupId, item.reference, item.amount, item.status])];
        const csv = `\uFEFF${lines.map(row => row.map(csvCell).join(",")).join("\r\n")}`;
        const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = `thanh-toan-hoan-tien-trang-${page}.csv`;
        anchor.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
    return _jsxs("div", { className: "wallet-page wallet-v2-page", children: [_jsx(ContentBreadcrumb, { items: [{ label: "Thanh toán & hoàn tiền" }] }), _jsx("h1", { className: "wallet-page-title", children: "Thanh to\u00E1n & ho\u00E0n ti\u1EC1n" }), _jsxs("div", { className: "wallet-layout", children: [_jsxs("div", { className: "wallet-left", children: [_jsxs("section", { "aria-labelledby": "payment-overview-title", children: [_jsx("h2", { id: "payment-overview-title", className: "wallet-section-title", children: "Thanh to\u00E1n theo \u0111\u01A1n h\u00E0ng" }), _jsxs("div", { className: "wallet-balance-card", children: [_jsxs("div", { className: "wallet-balance-card__top", children: [_jsx("span", { children: "Theo d\u00F5i thanh to\u00E1n" }), _jsx(ReceiptText, { size: 20 })] }), _jsx("p", { className: "wallet-v2-description", children: "Xem tr\u1EA1ng th\u00E1i thanh to\u00E1n v\u00E0 kho\u1EA3n ho\u00E0n ti\u1EC1n theo t\u1EEBng \u0111\u01A1n h\u00E0ng." }), _jsx(Link, { className: "wallet-orders-link", to: "/orders", children: "Xem \u0111\u01A1n h\u00E0ng c\u1EE7a t\u00F4i \u2192" })] })] }), _jsxs("section", { className: "wallet-methods", children: [_jsx("header", { children: _jsx("h2", { children: "Ph\u01B0\u01A1ng th\u1EE9c thanh to\u00E1n" }) }), methodsError ? _jsxs("div", { role: "alert", children: [_jsx("p", { children: methodsError }), _jsx("button", { type: "button", onClick: () => setRetry(value => value + 1), children: "Th\u1EED l\u1EA1i" })] })
                                        : methods.length ? _jsx("div", { className: "wallet-v2-method-list", children: methods.map(method => _jsxs("div", { children: [_jsx(Wallet, { size: 17 }), _jsx("span", { children: methodLabel[method] })] }, method)) })
                                            : _jsx("p", { className: "wallet-methods-empty", children: "Ch\u01B0a c\u00F3 ph\u01B0\u01A1ng th\u1EE9c kh\u1EA3 d\u1EE5ng \u0111\u01B0\u1EE3c tr\u1EA3 v\u1EC1 t\u1EEB h\u1EC7 th\u1ED1ng." })] })] }), _jsxs("section", { className: "wallet-history", "aria-busy": loading, children: [_jsxs("header", { children: [_jsxs("div", { children: [_jsx("h2", { children: "L\u1ECBch s\u1EED thanh to\u00E1n & ho\u00E0n ti\u1EC1n" }), _jsxs("p", { children: ["D\u1EEF li\u1EC7u theo ", PAGE_SIZE, " \u0111\u01A1n h\u00E0ng tr\u00EAn m\u1ED7i trang. B\u1ED9 l\u1ECDc v\u00E0 t\u1EC7p t\u1EA3i xu\u1ED1ng \u00E1p d\u1EE5ng cho trang n\u00E0y."] })] }), _jsxs("button", { type: "button", disabled: loading || !!error || !!partialError || !filtered.length, onClick: downloadHistory, children: [_jsx(Download, { size: 15 }), " T\u1EA3i trang n\u00E0y"] })] }), _jsx("div", { className: "wallet-tabs", role: "group", "aria-label": "L\u1ECDc ho\u1EA1t \u0111\u1ED9ng", children: ["all", "payment", "refund"].map(value => _jsx("button", { type: "button", className: tab === value ? "is-active" : "", onClick: () => setTab(value), children: value === "all" ? "Tất cả" : value === "payment" ? "Thanh toán" : "Hoàn tiền" }, value)) }), partialError && _jsxs("div", { className: "wallet-v2-state", role: "alert", children: [_jsx("p", { children: partialError }), _jsx("button", { type: "button", onClick: () => setRetry(value => value + 1), children: "Th\u1EED l\u1EA1i" })] }), _jsxs("div", { className: "wallet-filters", children: [_jsxs("label", { children: ["Th\u1EDDi gian", _jsxs("select", { value: period, onChange: event => setPeriod(event.target.value), children: [_jsx("option", { value: "all", children: "M\u1ECDi th\u1EDDi gian" }), _jsx("option", { value: "30d", children: "30 ng\u00E0y g\u1EA7n \u0111\u00E2y" })] })] }), _jsxs("label", { children: ["Tr\u1EA1ng th\u00E1i", _jsxs("select", { value: status, onChange: event => setStatus(event.target.value), children: [_jsx("option", { value: "all", children: "M\u1ECDi tr\u1EA1ng th\u00E1i" }), [...new Set([...Object.values(statusLabels), "Đã hoàn"])].map(label => _jsx("option", { value: label, children: label }, label))] })] }), _jsxs("label", { children: ["T\u00ECm trong trang n\u00E0y", _jsxs("span", { children: [_jsx(Search, { size: 15 }), _jsx("input", { value: search, onChange: event => setSearch(event.target.value), placeholder: "N\u1ED9i dung ho\u1EB7c m\u00E3 giao d\u1ECBch..." })] })] })] }), _jsx("div", { className: "wallet-transactions", children: error ? _jsxs("div", { className: "wallet-v2-state", role: "alert", children: [_jsx("p", { children: error }), _jsx("button", { type: "button", onClick: () => setRetry(value => value + 1), children: "Th\u1EED l\u1EA1i" }), _jsx(Link, { to: "/login", children: "\u0110\u0103ng nh\u1EADp" })] })
                                    : loading ? _jsx("p", { className: "wallet-empty", role: "status", children: "\u0110ang t\u1EA3i thanh to\u00E1n v\u00E0 ho\u00E0n ti\u1EC1n..." })
                                        : filtered.length ? filtered.map(item => _jsxs("article", { children: [_jsx("span", { className: `wallet-transaction-icon is-${item.type}`, children: item.type === "refund" ? _jsx(ArrowDownLeft, { size: 17 }) : _jsx(ReceiptText, { size: 17 }) }), _jsxs("div", { children: [_jsx(Link, { to: `/orders/${item.groupId}`, children: item.title }), _jsxs("small", { children: [formatDate(item.createdAt), " \u00B7 ", item.reference] }), _jsx("em", { className: item.completed ? "is-completed" : item.status === "Thất bại" || item.status === "Hết hạn" ? "is-failed" : "is-pending", children: item.status })] }), _jsxs("b", { className: item.type === "refund" && item.completed ? "is-positive" : "", children: [item.type === "refund" && item.completed ? "+" : "", vnd(item.amount)] })] }, item.id)) : _jsx("p", { className: "wallet-empty", children: partialError ? "Chưa thể hiển thị đầy đủ lịch sử. Vui lòng thử lại." : "Không có hoạt động phù hợp trên trang này." }) }), _jsxs("footer", { className: "wallet-pagination", children: [_jsxs("span", { children: ["Trang ", page, "/", pageCount, " \u00B7 ", filtered.length, " m\u1EE5c \u0111ang hi\u1EC3n th\u1ECB"] }), _jsxs("div", { children: [_jsx("button", { type: "button", disabled: page <= 1 || loading, onClick: () => setPage(value => value - 1), children: "Tr\u01B0\u1EDBc" }), _jsx("button", { type: "button", disabled: page >= pageCount || loading, onClick: () => setPage(value => value + 1), children: "Sau" }), _jsx("button", { type: "button", disabled: loading, onClick: () => setRetry(value => value + 1), children: "L\u00E0m m\u1EDBi" })] })] })] })] }), _jsxs("section", { className: "wallet-security", children: [_jsxs("header", { children: [_jsx("span", { children: _jsx(ShieldCheck, { size: 20 }) }), _jsx("h2", { children: "Ki\u1EC3m tra thanh to\u00E1n" })] }), _jsx("p", { children: "Tr\u1EA1ng th\u00E1i \u0111\u01B0\u1EE3c c\u1EADp nh\u1EADt t\u1EEB h\u1EC7 th\u1ED1ng. M\u1EDF chi ti\u1EBFt \u0111\u01A1n h\u00E0ng \u0111\u1EC3 ti\u1EBFp t\u1EE5c thanh to\u00E1n ho\u1EB7c theo d\u00F5i y\u00EAu c\u1EA7u ho\u00E0n ti\u1EC1n." }), _jsx(Link, { to: "/support", children: "Li\u00EAn h\u1EC7 h\u1ED7 tr\u1EE3 \u2192" })] })] });
}
