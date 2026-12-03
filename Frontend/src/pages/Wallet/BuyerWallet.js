import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Wallet, ArrowDownLeft, ArrowUpRight, RefreshCw } from 'lucide-react';
import ContentBreadcrumb from '../../components/ui/ContentBreadcrumb';
import { buyerWalletApi } from '../../api/buyerWalletApi';
import { vnd } from '../../api/orderV2Api';
import WalletTopupDialog from './WalletTopupDialog';
import './BuyerWallet.css';
const labels = { TOPUP: 'Nạp tiền đã xác minh', PAYMENT: 'Thanh toán đơn hàng', REFUND: 'Hoàn tiền về ví', WITHDRAW_REQUEST: 'Giữ tiền chờ rút', WITHDRAW_CANCEL: 'Trả lại tiền đã giữ', WITHDRAW_PAID: 'Rút tiền thành công', WITHDRAW_FAILED: 'Trả lại tiền do rút thất bại' };
const statuses = { INITIATED: 'Đang khởi tạo', PENDING: 'Chờ xác minh thanh toán', REQUESTED: 'Chờ xử lý', PROCESSING: 'Ngân hàng đang xử lý', SUCCEEDED: 'Thành công', FAILED: 'Thất bại', CANCELLED: 'Đã hủy', REJECTED: 'Đã từ chối' };
const date = (value) => new Date(value).toLocaleString('vi-VN');
export default function BuyerWallet() {
    const [balance, setBalance] = useState(null), [ledger, setLedger] = useState([]), [topups, setTopups] = useState([]), [withdrawals, setWithdrawals] = useState([]);
    const [totals, setTotals] = useState({ ledger: 0, topups: 0, withdrawals: 0 }), [tab, setTab] = useState('ledger'), [page, setPage] = useState(1);
    const [loading, setLoading] = useState(true), [busy, setBusy] = useState(false), [retry, setRetry] = useState(0), [error, setError] = useState(''), [notice, setNotice] = useState('');
    const [action, setAction] = useState(null), [amount, setAmount] = useState(''), [bankCode, setBankCode] = useState(''), [accountNumber, setAccountNumber] = useState(''), [accountName, setAccountName] = useState('');
    const [instructions, setInstructions] = useState(null);
    const [topupOpen, setTopupOpen] = useState(false), [popupTopup, setPopupTopup] = useState(null);
    const pending = useRef(null), working = useRef(false);
    useEffect(() => {
        let active = true;
        setLoading(true);
        setError('');
        setBalance(null);
        setLedger([]);
        setTopups([]);
        setWithdrawals([]);
        Promise.all([buyerWalletApi.summary(), buyerWalletApi.ledger(page), buyerWalletApi.topups(page), buyerWalletApi.withdrawals(page)])
            .then(([summary, history, deposits, payouts]) => {
            if (!active)
                return;
            setBalance(summary);
            setLedger(history.items);
            setTopups(deposits.items);
            setWithdrawals(payouts.items);
            setTotals({ ledger: history.total, topups: deposits.total, withdrawals: payouts.total });
            setInstructions(old => old ? deposits.items.find(t => t.id === old.id) || old : null);
            setPopupTopup(old => old ? deposits.items.find(t => t.id === old.id) || old : null);
        })
            .catch(e => { if (active)
            setError(e instanceof Error ? e.message : 'Không thể tải ví.'); }).finally(() => { if (active)
            setLoading(false); });
        return () => { active = false; };
    }, [page, retry]);
    useEffect(() => {
        if (!balance?.demoMode && !balance?.vnpaySandboxMode)
            return;
        let active = true;
        const timer = window.setInterval(() => {
            Promise.all([buyerWalletApi.summary(), buyerWalletApi.ledger(page), buyerWalletApi.topups(page), buyerWalletApi.withdrawals(page)])
                .then(([summary, history, deposits, payouts]) => {
                if (!active)
                    return;
                setBalance(summary);
                setLedger(history.items);
                setTopups(deposits.items);
                setWithdrawals(payouts.items);
                setTotals({ ledger: history.total, topups: deposits.total, withdrawals: payouts.total });
                setInstructions(old => old ? deposits.items.find(t => t.id === old.id) || old : null);
                setPopupTopup(old => old ? deposits.items.find(t => t.id === old.id) || old : null);
            })
                .catch(() => { if (active)
                setError('Không thể tự cập nhật kết quả. Bấm Làm mới để thử lại.'); });
        }, 3000);
        return () => { active = false; window.clearInterval(timer); };
    }, [balance?.demoMode, balance?.vnpaySandboxMode, page]);
    function open(value) {
        if (pending.current || busy)
            return;
        if (value === 'topup') {
            setPopupTopup(null);
            setTopupOpen(true);
        }
        setAction(value);
        setAmount('');
        setError('');
        setNotice('');
        if (value === 'withdraw' && balance?.demoMode) {
            setBankCode('000000');
            setAccountNumber('0000000000');
            setAccountName('NGUOI NHAN DEMO');
        }
    }
    async function submit(event) {
        event.preventDefault();
        if (!action || !balance || working.current || loading)
            return;
        const amountMinor = Number(amount);
        if (!Number.isSafeInteger(amountMinor) || amountMinor < 1000 || amountMinor > 50000000 || action === 'withdraw' && !pending.current && amountMinor > balance.availableMinor) {
            setError('Nhập số tiền từ 1.000 đến 50.000.000 VND; rút tiền trong số dư khả dụng.');
            return;
        }
        const input = pending.current?.input || { requestId: crypto.randomUUID(), amountMinor, ...(action === 'withdraw' ? { bankCode, accountNumber, accountName: accountName.trim() } : {}) };
        pending.current = { action, input };
        working.current = true;
        setBusy(true);
        setError('');
        setNotice('');
        try {
            if (action === 'topup') {
                const result = await (balance.vnpaySandboxEnabled ? buyerWalletApi.vnpayTopup(input) : buyerWalletApi.topup(input));
                setInstructions(result.topup);
                setPopupTopup(result.topup);
                setTab('topups');
                setNotice(balance.instantTopupsEnabled ? `Đã cộng ${vnd(result.topup.amountMinor)} vào ví.` : balance.vnpaySandboxEnabled ? 'Đã tạo yêu cầu nạp. Mở VNPay Sandbox bên dưới để thanh toán; tạo yêu cầu chưa làm tăng số dư.' : balance.demoMode ? 'Đã tạo yêu cầu nạp. Số dư sẽ được cập nhật sau khi thanh toán thành công.' : 'Đã tạo yêu cầu nạp. Chuyển đúng số tiền và nội dung bên dưới; số dư chỉ tăng sau khi ngân hàng được xác minh.');
            }
            else {
                await buyerWalletApi.withdraw(input);
                setTab('withdrawals');
                setNotice(balance.demoMode ? 'Đã tiếp nhận yêu cầu rút. Kết quả sẽ được cập nhật tự động.' : 'Đã tiếp nhận yêu cầu rút và giữ tiền chờ ngân hàng xử lý.');
            }
            pending.current = null;
            setAction(null);
            setAmount('');
            setAccountNumber('');
            setAccountName('');
            setPage(1);
            setRetry(v => v + 1);
        }
        catch (e) {
            const { status, code } = e;
            if (status && status >= 400 && status < 500 || ['TOPUP_UNAVAILABLE', 'WITHDRAWAL_UNAVAILABLE', 'VNPAY_TOPUP_UNAVAILABLE'].includes(code || ''))
                pending.current = null;
            setError(e instanceof Error ? e.message : 'Chưa xác định kết quả. Thử lại cùng yêu cầu.');
        }
        finally {
            working.current = false;
            setBusy(false);
        }
    }
    async function cancel(id) {
        if (working.current)
            return;
        working.current = true;
        setBusy(true);
        setError('');
        try {
            await buyerWalletApi.cancel(id);
            setNotice('Đã hủy yêu cầu rút. Đang tải lại số dư từ hệ thống.');
            setRetry(v => v + 1);
        }
        catch (e) {
            setError(e instanceof Error ? e.message : 'Không thể hủy yêu cầu.');
        }
        finally {
            working.current = false;
            setBusy(false);
        }
    }
    async function checkVnpay(id, resume = false) {
        if (working.current)
            return;
        working.current = true;
        setBusy(true);
        setError('');
        try {
            const result = await (resume ? buyerWalletApi.vnpayResume(id) : buyerWalletApi.vnpayRecheck(id));
            setInstructions(result.topup);
            setRetry(v => v + 1);
        }
        catch (e) {
            setError(e instanceof Error ? e.message : 'Chưa thể kiểm tra VNPay.');
        }
        finally {
            working.current = false;
            setBusy(false);
        }
    }
    const locked = busy || !!pending.current;
    return _jsxs("div", { className: "buyer-wallet-page", children: [_jsx(ContentBreadcrumb, { items: [{ label: 'Ví của tôi' }] }), _jsxs("header", { children: [_jsxs("div", { children: [_jsx("h1", { children: "V\u00ED c\u1EE7a t\u00F4i" }), _jsx("p", { children: "N\u1EA1p ti\u1EC1n, mua s\u1EAFm v\u00E0 theo d\u00F5i giao d\u1ECBch v\u00ED." })] }), _jsxs("button", { type: "button", disabled: busy || loading, onClick: () => setRetry(v => v + 1), children: [_jsx(RefreshCw, { size: 16 }), " L\u00E0m m\u1EDBi"] })] }), error && !topupOpen && _jsxs("div", { role: "alert", className: "buyer-wallet-alert", children: [error, _jsx("button", { type: "button", disabled: busy || loading, onClick: () => setRetry(v => v + 1), children: "T\u1EA3i l\u1EA1i" }), _jsx(Link, { to: "/login", children: "\u0110\u0103ng nh\u1EADp" })] }), notice && !topupOpen && _jsx("p", { role: "status", className: "buyer-wallet-notice", children: notice }), balance?.vnpaySandboxMode && _jsxs("div", { className: "buyer-wallet-demo", role: "note", children: [_jsx("strong", { children: "VNPAY SANDBOX \u2014 TI\u1EC0N TH\u1EEC" }), _jsx("p", { children: "Thanh to\u00E1n b\u1EB1ng VNPay Test. S\u1ED1 d\u01B0 ch\u1EC9 t\u0103ng sau khi backend x\u00E1c minh k\u1EBFt qu\u1EA3 t\u1EEB VNPay; kh\u00F4ng t\u1EF1 c\u1ED9ng ti\u1EC1n demo, kh\u00F4ng r\u00FAt ti\u1EC1n." })] }), loading ? _jsx("p", { role: "status", children: "\u0110ang t\u1EA3i v\u00ED t\u1EEB h\u1EC7 th\u1ED1ng..." }) : balance && _jsxs(_Fragment, { children: [_jsxs("div", { className: "buyer-wallet-overview", children: [_jsxs("section", { className: "buyer-wallet-balance", children: [_jsx(Wallet, { size: 27 }), _jsx("h2", { children: "S\u1ED1 d\u01B0 kh\u1EA3 d\u1EE5ng" }), _jsx("strong", { children: vnd(balance.availableMinor) }), _jsxs("p", { children: ["\u0110ang gi\u1EEF \u0111\u1EC3 r\u00FAt: ", vnd(balance.withdrawalPendingMinor)] }), _jsxs("div", { className: "buyer-wallet-actions", children: [balance.topupsEnabled && _jsxs("button", { type: "button", disabled: locked, onClick: () => open('topup'), children: [_jsx(ArrowDownLeft, { size: 17 }), " N\u1EA1p ti\u1EC1n"] }), balance.withdrawalsEnabled && _jsxs("button", { type: "button", disabled: locked || balance.availableMinor < 1000, onClick: () => open('withdraw'), children: [_jsx(ArrowUpRight, { size: 17 }), " R\u00FAt ti\u1EC1n"] })] })] }), _jsxs("section", { className: "buyer-wallet-card", children: [_jsx("h2", { children: "Thanh to\u00E1n b\u1EB1ng v\u00ED" }), _jsx("p", { children: "Ch\u1ECDn \u201CV\u00ED MDUC247\u201D khi \u0111\u1EB7t h\u00E0ng. S\u1ED1 ti\u1EC1n \u0111\u01B0\u1EE3c tr\u1EEB v\u00E0 kho\u1EA3n ho\u00E0n \u0111\u01B0\u1EE3c ghi nh\u1EADn t\u1EEB h\u1EC7 th\u1ED1ng." }), _jsx(Link, { to: "/products", children: "Mua s\u1EAFm \u2192" }), _jsx(Link, { to: "/payments/history", children: "Thanh to\u00E1n & ho\u00E0n ti\u1EC1n theo \u0111\u01A1n \u2192" }), !balance.topupsEnabled && _jsx("p", { className: "buyer-wallet-muted", children: balance.vnpaySandboxMode ? 'Nạp VNPay Sandbox đang chờ cấu hình khóa test và kết nối xác minh.' : 'Nạp tiền sẽ mở khi hệ thống kết nối ngân hàng xác minh.' }), !balance.withdrawalsEnabled && _jsx("p", { className: "buyer-wallet-muted", children: "R\u00FAt ti\u1EC1n \u0111ang t\u1EA1m kh\u00F3a. B\u1EA1n c\u00F3 th\u1EC3 d\u00F9ng s\u1ED1 d\u01B0 \u0111\u1EC3 thanh to\u00E1n mua h\u00E0ng." })] })] }), action === 'withdraw' && _jsxs("section", { className: "buyer-wallet-card", children: [_jsx("h2", { children: "R\u00FAt v\u1EC1 t\u00E0i kho\u1EA3n ng\u00E2n h\u00E0ng" }), _jsxs("form", { onSubmit: submit, children: [_jsxs("label", { children: ["S\u1ED1 ti\u1EC1n (VND)", _jsx("input", { required: true, type: "number", min: 1000, max: 50000000, step: 1, placeholder: "Nh\u1EADp s\u1ED1 ti\u1EC1n", autoFocus: true, value: amount, disabled: locked, onChange: e => setAmount(e.target.value) })] }), action === 'withdraw' && _jsxs(_Fragment, { children: [_jsxs("label", { children: ["M\u00E3 BIN ng\u00E2n h\u00E0ng (6 s\u1ED1)", _jsx("input", { required: true, pattern: "[0-9]{6}", inputMode: "numeric", value: bankCode, disabled: locked, onChange: e => setBankCode(e.target.value) })] }), _jsxs("label", { children: ["S\u1ED1 t\u00E0i kho\u1EA3n", _jsx("input", { required: true, pattern: "[0-9]{6,34}", inputMode: "numeric", autoComplete: "off", value: accountNumber, disabled: locked, onChange: e => setAccountNumber(e.target.value) })] }), _jsxs("label", { children: ["T\u00EAn ch\u1EE7 t\u00E0i kho\u1EA3n", _jsx("input", { required: true, minLength: 2, maxLength: 120, autoComplete: "off", value: accountName, disabled: locked, onChange: e => setAccountName(e.target.value) })] })] }), pending.current && !busy && _jsx("p", { children: "Ch\u01B0a x\u00E1c \u0111\u1ECBnh k\u1EBFt qu\u1EA3 l\u1EA7n g\u1EEDi tr\u01B0\u1EDBc. Th\u1EED l\u1EA1i \u0111\u00FAng y\u00EAu c\u1EA7u \u0111\u1EC3 tr\u00E1nh t\u1EA1o tr\u00F9ng." }), _jsxs("div", { children: [_jsx("button", { type: "submit", disabled: busy, children: busy ? 'Đang gửi...' : pending.current ? 'Thử lại yêu cầu' : 'Gửi yêu cầu rút' }), _jsx("button", { type: "button", disabled: locked, onClick: () => setAction(null), children: "\u0110\u00F3ng" })] })] })] }), instructions && !balance.instantTopupsEnabled && !topupOpen && _jsxs("section", { className: "buyer-wallet-card buyer-wallet-instructions", children: [_jsxs("h2", { children: ["Y\u00EAu c\u1EA7u n\u1EA1p \u00B7 ", statuses[instructions.status]] }), !balance.demoMode && !balance.instantTopupsEnabled && instructions.provider !== 'VNPAY_SANDBOX' && _jsxs("dl", { children: [_jsxs("div", { children: [_jsx("dt", { children: "S\u1ED1 ti\u1EC1n" }), _jsx("dd", { children: vnd(instructions.amountMinor) })] }), _jsxs("div", { children: [_jsx("dt", { children: "Ng\u00E2n h\u00E0ng (BIN)" }), _jsx("dd", { children: instructions.bankCode })] }), _jsxs("div", { children: [_jsx("dt", { children: "T\u00E0i kho\u1EA3n nh\u1EADn" }), _jsx("dd", { children: instructions.accountNumber })] }), _jsxs("div", { children: [_jsx("dt", { children: "T\u00EAn ng\u01B0\u1EDDi nh\u1EADn" }), _jsx("dd", { children: instructions.accountName })] }), _jsxs("div", { children: [_jsx("dt", { children: "N\u1ED9i dung chuy\u1EC3n kho\u1EA3n" }), _jsx("dd", { children: instructions.reference })] })] }), instructions.provider === 'VNPAY_SANDBOX' && _jsxs("div", { children: [_jsxs("p", { children: [vnd(instructions.amountMinor), " \u00B7 ", instructions.reference] }), instructions.checkoutUrl && ['INITIATED', 'PENDING'].includes(instructions.status) && _jsx("p", { children: _jsx("a", { href: instructions.checkoutUrl, children: "Thanh to\u00E1n t\u1EA1i VNPay Sandbox \u2192" }) }), !instructions.checkoutUrl && instructions.status === 'INITIATED' && _jsx("button", { type: "button", disabled: busy, onClick: () => void checkVnpay(instructions.id, true), children: "M\u1EDF l\u1EA1i y\u00EAu c\u1EA7u VNPay" }), _jsx("button", { type: "button", disabled: busy, onClick: () => void checkVnpay(instructions.id), children: "Ki\u1EC3m tra VNPay" })] }), _jsx("p", { children: balance.instantTopupsEnabled ? 'Tiền đã được cộng vào ví và ghi nhận trong lịch sử giao dịch.' : instructions.provider === 'VNPAY_SANDBOX' ? 'Chỉ kết quả xác minh từ VNPay mới ghi nhận tiền thử vào ví.' : balance.demoMode ? 'Trạng thái thanh toán và số dư sẽ được cập nhật tự động.' : instructions.status === 'SUCCEEDED' ? 'Khoản nạp đã được xác minh và ghi vào ví.' : 'Sử dụng đúng thông tin trên cho một lần chuyển. Bấm làm mới để xem kết quả xác minh từ hệ thống.' }), _jsx("button", { type: "button", onClick: () => setInstructions(null), children: "\u1EA8n h\u01B0\u1EDBng d\u1EABn" })] }), _jsxs("section", { className: "buyer-wallet-card", children: [_jsx("h2", { children: "L\u1ECBch s\u1EED v\u00ED" }), _jsx("div", { className: "buyer-wallet-tabs", role: "group", "aria-label": "Lo\u1EA1i l\u1ECBch s\u1EED", children: ['ledger', 'topups', 'withdrawals'].map(t => _jsx("button", { type: "button", "aria-pressed": tab === t, disabled: busy, onClick: () => { setTab(t); setPage(1); }, children: t === 'ledger' ? 'Giao dịch' : t === 'topups' ? 'Yêu cầu nạp' : 'Yêu cầu rút' }, t)) }), tab === 'ledger' && (ledger.length ? ledger.map(entry => _jsxs("article", { className: "buyer-wallet-entry", children: [_jsxs("div", { children: [_jsx("strong", { children: entry.kind === 'TOPUP' && balance.instantTopupsEnabled ? 'Cộng tiền vào ví' : labels[entry.kind] || entry.kind }), _jsxs("small", { children: [date(entry.createdAt), " \u00B7 Ch\u1EE9ng t\u1EEB #", entry.id] })] }), _jsxs("b", { className: entry.to === 'AVAILABLE' ? 'is-credit' : '', children: [entry.to === 'AVAILABLE' ? '+' : entry.from === 'AVAILABLE' ? '−' : '', vnd(entry.amountMinor)] })] }, entry.id)) : _jsx("p", { children: "Ch\u01B0a c\u00F3 giao d\u1ECBch v\u00ED." })), tab === 'topups' && (topups.length ? topups.map(t => _jsxs("article", { className: "buyer-wallet-entry", children: [_jsxs("div", { children: [_jsxs("strong", { children: [vnd(t.amountMinor), " \u00B7 ", statuses[t.status]] }), _jsxs("small", { children: [date(t.createdAt), " \u00B7 ", t.reference] })] }), _jsx("button", { type: "button", onClick: () => { if (balance.instantTopupsEnabled) {
                                            setPopupTopup(t);
                                            setTopupOpen(true);
                                        }
                                        else
                                            setInstructions(t); }, children: "Chi ti\u1EBFt" })] }, t.id)) : _jsx("p", { children: "Ch\u01B0a c\u00F3 y\u00EAu c\u1EA7u n\u1EA1p." })), tab === 'withdrawals' && (withdrawals.length ? withdrawals.map(w => _jsxs("article", { className: "buyer-wallet-entry", children: [_jsxs("div", { children: [_jsxs("strong", { children: [vnd(w.amountMinor), " \u00B7 ", statuses[w.status] || w.status] }), _jsxs("small", { children: [date(w.createdAt), " \u00B7 ", w.bankCode, " \u00B7 ", w.accountMask] }), w.bankReference && _jsxs("p", { children: ["M\u00E3 ng\u00E2n h\u00E0ng: ", w.bankReference] }), w.reason && _jsx("p", { children: w.reason })] }), w.status === 'REQUESTED' && _jsx("button", { type: "button", disabled: busy, onClick: () => void cancel(w.id), children: "H\u1EE7y y\u00EAu c\u1EA7u" })] }, w.id)) : _jsx("p", { children: "Ch\u01B0a c\u00F3 y\u00EAu c\u1EA7u r\u00FAt." })), _jsxs("nav", { "aria-label": "Trang l\u1ECBch s\u1EED v\u00ED", children: [_jsx("button", { disabled: busy || page <= 1, onClick: () => setPage(p => p - 1), children: "Tr\u01B0\u1EDBc" }), _jsxs("span", { children: ["Trang ", page, "/", Math.max(1, Math.ceil(totals[tab] / 20))] }), _jsx("button", { disabled: busy || page * 20 >= totals[tab], onClick: () => setPage(p => p + 1), children: "Sau" })] })] })] }), topupOpen && _jsx(WalletTopupDialog, { amount: amount, setAmount: setAmount, topup: popupTopup, busy: busy, locked: locked, retrying: !!pending.current, error: error, onSubmit: submit, onClose: () => { if (locked)
                    return; setTopupOpen(false); setAction(null); setError(''); setNotice(''); } })] });
}
