import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowDownLeft, Download, ReceiptText, Search, ShieldCheck, Wallet } from "lucide-react";
import { orderV2Api, vnd, type OrderGroupV2 } from "../../api/orderV2Api";
import { paymentV2Api, type OrderPaymentsV2, type PaymentMethod } from "../../api/paymentV2Api";
import ContentBreadcrumb from "../../components/ui/ContentBreadcrumb";
import "./Wallet.css";
import "./WalletPageV2.css";

type Tab = "all" | "payment" | "refund";
type Activity = { id: string; groupId: string; type: "payment" | "refund"; title: string;
  amount: number; createdAt: string; status: string; reference: string; completed: boolean };
const PAGE_SIZE = 10;
const methodLabel: Record<PaymentMethod, string> = {
  COD: "Thanh toán khi nhận hàng", VNPAY: "Ví điện tử VNPay", VIETQR: "Chuyển khoản VietQR", WALLET: "Ví MDUC247",
};
const statusLabels: Record<string, string> = {
  PAID: "Đã thanh toán", SUCCEEDED: "Đã thanh toán", REFUNDED: "Đã hoàn tiền",
  PARTIALLY_REFUNDED: "Đã hoàn một phần", UNPAID: "Chưa thanh toán",
  INITIATED: "Đang khởi tạo", PENDING: "Đang xử lý", FAILED: "Thất bại", EXPIRED: "Hết hạn",
};
const formatDate = (value: string) => new Date(value).toLocaleString("vi-VN", { dateStyle: "short", timeStyle: "short" });
const csvCell = (value: string | number) => {
  const text = String(value);
  const safe = /^\s*[=+\-@]/.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
};

export default function WalletPageV2() {
  const [groups, setGroups] = useState<OrderGroupV2[]>([]);
  const [payments, setPayments] = useState<Record<string, OrderPaymentsV2>>({});
  const [methods, setMethods] = useState<PaymentMethod[]>([]);
  const [methodsError, setMethodsError] = useState("");
  const [partialError, setPartialError] = useState("");
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [tab, setTab] = useState<Tab>("all");
  const [period, setPeriod] = useState("all");
  const [status, setStatus] = useState("all");
  const [search, setSearch] = useState("");

  useEffect(() => {
    let active = true;
    setMethodsError(""); setMethods([]);
    paymentV2Api.methods().then(result => {
      if (active) setMethods(result.methods.filter(item => item.available).map(item => item.code));
    }).catch(() => { if (active) setMethodsError("Không thể tải phương thức thanh toán."); });
    return () => { active = false; };
  }, [retry]);

  useEffect(() => {
    let active = true;
    setLoading(true); setError(""); setPartialError(""); setPayments({}); setGroups([]);
    orderV2Api.buyerOrders({ page, limit: PAGE_SIZE }).then(async result => {
      if (!active) return;
      const visible = result.groups || [];
      const responses = await Promise.allSettled(visible.map(group => paymentV2Api.order(group.id)));
      if (!active) return;
      const next: Record<string, OrderPaymentsV2> = {};
      responses.forEach((response, index) => {
        if (response.status === "fulfilled") next[visible[index].id] = response.value;
      });
      const failed = responses.filter(response => response.status === "rejected").length;
      setPartialError(failed ? `Không thể tải thanh toán và hoàn tiền của ${failed} đơn hàng. Lịch sử hiện chưa đầy đủ.` : "");
      setGroups(visible); setTotal(result.total); setPayments(next); setLoading(false);
    }).catch(cause => {
      if (active) {
        setGroups([]); setTotal(0);
        setError(cause instanceof Error ? cause.message : "Không thể tải hoạt động thanh toán."); setLoading(false);
      }
    });
    return () => { active = false; };
  }, [page, retry]);

  const activities = useMemo<Activity[]>(() => groups.flatMap(group => {
    const data = payments[group.id];
    if (!data) return [];
    return [
      ...data.intents.map(intent => ({ id: `payment-${intent.id}`, groupId: group.id, type: "payment" as const,
        title: `Thanh toán đơn #${group.id.slice(0, 8).toUpperCase()}`, amount: intent.amountMinor,
        createdAt: intent.createdAt, status: statusLabels[intent.status] || `Trạng thái: ${intent.status}`,
        completed: ["SUCCEEDED", "REFUNDED", "PARTIALLY_REFUNDED"].includes(intent.status),
        reference: `${methodLabel[intent.method]} · ${intent.id}${intent.needsReview ? " · Cần đối soát" : ""}` })),
      ...(!data.intents.length ? [{ id: `order-${group.id}`, groupId: group.id, type: "payment" as const,
        title: `Đơn #${group.id.slice(0, 8).toUpperCase()} · Chưa có giao dịch`, amount: group.currentTotalMinor,
        createdAt: group.createdAt, status: statusLabels[data.orderPaymentStatus] || `Trạng thái: ${data.orderPaymentStatus}`,
        completed: false, reference: methodLabel[data.paymentMethod] }] : []),
      ...data.refunds.map(refund => ({ id: `refund-${refund.id}`, groupId: group.id, type: "refund" as const,
        title: `Hoàn tiền đơn #${group.id.slice(0, 8).toUpperCase()}`, amount: refund.amountMinor,
        createdAt: refund.createdAt, status: refund.status === "SUCCEEDED" ? "Đã hoàn" : statusLabels[refund.status] || `Trạng thái: ${refund.status}`,
        completed: refund.status === "SUCCEEDED", reference: `${refund.reason} · ${refund.id}` })),
    ];
  }).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)), [groups, payments]);
  const filtered = activities.filter(item => {
    if (tab !== "all" && item.type !== tab) return false;
    if (period === "30d" && Date.parse(item.createdAt) < Date.now() - 30 * 86_400_000) return false;
    if (status !== "all" && item.status !== status) return false;
    const keyword = search.trim().toLocaleLowerCase("vi-VN");
    return !keyword || `${item.groupId} ${item.title} ${item.reference} ${item.status}`.toLocaleLowerCase("vi-VN").includes(keyword);
  });

  function downloadHistory() {
    if (loading || error || partialError) return;
    const lines = [["Thời gian", "Loại", "Mã đơn", "Nội dung", "Số tiền (VND)", "Trạng thái"],
      ...filtered.map(item => [formatDate(item.createdAt), item.type === "refund" ? "Hoàn tiền" : "Thanh toán",
        item.groupId, item.reference, item.amount, item.status])];
    const csv = `\uFEFF${lines.map(row => row.map(csvCell).join(",")).join("\r\n")}`;
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url; anchor.download = `thanh-toan-hoan-tien-trang-${page}.csv`; anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  return <div className="wallet-page wallet-v2-page">
    <ContentBreadcrumb items={[{ label: "Thanh toán & hoàn tiền" }]} />
    <h1 className="wallet-page-title">Thanh toán & hoàn tiền</h1>
    <div className="wallet-layout">
      <div className="wallet-left">
        <section aria-labelledby="payment-overview-title">
          <h2 id="payment-overview-title" className="wallet-section-title">Thanh toán theo đơn hàng</h2>
          <div className="wallet-balance-card"><div className="wallet-balance-card__top"><span>Theo dõi thanh toán</span><ReceiptText size={20} /></div>
            <p className="wallet-v2-description">Xem trạng thái thanh toán và khoản hoàn tiền theo từng đơn hàng.</p>
            <Link className="wallet-orders-link" to="/orders">Xem đơn hàng của tôi →</Link></div>
        </section>
        <section className="wallet-methods"><header><h2>Phương thức thanh toán</h2></header>
          {methodsError ? <div role="alert"><p>{methodsError}</p><button type="button" onClick={() => setRetry(value => value + 1)}>Thử lại</button></div>
            : methods.length ? <div className="wallet-v2-method-list">{methods.map(method => <div key={method}><Wallet size={17} /><span>{methodLabel[method]}</span></div>)}</div>
            : <p className="wallet-methods-empty">Chưa có phương thức khả dụng được trả về từ hệ thống.</p>}
        </section>
      </div>
      <section className="wallet-history" aria-busy={loading}>
        <header><div><h2>Lịch sử thanh toán & hoàn tiền</h2><p>Dữ liệu theo {PAGE_SIZE} đơn hàng trên mỗi trang. Bộ lọc và tệp tải xuống áp dụng cho trang này.</p></div>
          <button type="button" disabled={loading || !!error || !!partialError || !filtered.length} onClick={downloadHistory}><Download size={15} /> Tải trang này</button></header>
        <div className="wallet-tabs" role="group" aria-label="Lọc hoạt động">
          {(["all", "payment", "refund"] as Tab[]).map(value => <button type="button" key={value} className={tab === value ? "is-active" : ""} onClick={() => setTab(value)}>{value === "all" ? "Tất cả" : value === "payment" ? "Thanh toán" : "Hoàn tiền"}</button>)}
        </div>
        {partialError && <div className="wallet-v2-state" role="alert"><p>{partialError}</p><button type="button" onClick={() => setRetry(value => value + 1)}>Thử lại</button></div>}
        <div className="wallet-filters">
          <label>Thời gian<select value={period} onChange={event => setPeriod(event.target.value)}><option value="all">Mọi thời gian</option><option value="30d">30 ngày gần đây</option></select></label>
          <label>Trạng thái<select value={status} onChange={event => setStatus(event.target.value)}><option value="all">Mọi trạng thái</option>{[...new Set([...Object.values(statusLabels), "Đã hoàn"])].map(label => <option key={label} value={label}>{label}</option>)}</select></label>
          <label>Tìm trong trang này<span><Search size={15} /><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Nội dung hoặc mã giao dịch..." /></span></label>
        </div>
        <div className="wallet-transactions">
          {error ? <div className="wallet-v2-state" role="alert"><p>{error}</p><button type="button" onClick={() => setRetry(value => value + 1)}>Thử lại</button><Link to="/login">Đăng nhập</Link></div>
            : loading ? <p className="wallet-empty" role="status">Đang tải thanh toán và hoàn tiền...</p>
            : filtered.length ? filtered.map(item => <article key={item.id}>
              <span className={`wallet-transaction-icon is-${item.type}`}>{item.type === "refund" ? <ArrowDownLeft size={17} /> : <ReceiptText size={17} />}</span>
              <div><Link to={`/orders/${item.groupId}`}>{item.title}</Link><small>{formatDate(item.createdAt)} · {item.reference}</small>
                <em className={item.completed ? "is-completed" : item.status === "Thất bại" || item.status === "Hết hạn" ? "is-failed" : "is-pending"}>{item.status}</em></div>
              <b className={item.type === "refund" && item.completed ? "is-positive" : ""}>{item.type === "refund" && item.completed ? "+" : ""}{vnd(item.amount)}</b>
            </article>) : <p className="wallet-empty">{partialError ? "Chưa thể hiển thị đầy đủ lịch sử. Vui lòng thử lại." : "Không có hoạt động phù hợp trên trang này."}</p>}
        </div>
        <footer className="wallet-pagination"><span>Trang {page}/{pageCount} · {filtered.length} mục đang hiển thị</span><div>
          <button type="button" disabled={page <= 1 || loading} onClick={() => setPage(value => value - 1)}>Trước</button>
          <button type="button" disabled={page >= pageCount || loading} onClick={() => setPage(value => value + 1)}>Sau</button>
          <button type="button" disabled={loading} onClick={() => setRetry(value => value + 1)}>Làm mới</button>
        </div></footer>
      </section>
    </div>
    <section className="wallet-security"><header><span><ShieldCheck size={20} /></span><h2>Kiểm tra thanh toán</h2></header>
      <p>Trạng thái được cập nhật từ hệ thống. Mở chi tiết đơn hàng để tiếp tục thanh toán hoặc theo dõi yêu cầu hoàn tiền.</p>
      <Link to="/support">Liên hệ hỗ trợ →</Link></section>
  </div>;
}
