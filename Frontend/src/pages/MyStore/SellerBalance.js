import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import ContentBreadcrumb from '../../components/ui/ContentBreadcrumb';
import { sellerBalanceApi } from '../../api/sellerBalanceApi';
import { vnd } from '../../api/orderV2Api';
import './SellerBalance.css';
const states = { REQUESTED: 'Chờ xử lý', PROCESSING: 'Ngân hàng đang xử lý', PAID: 'Đã thanh toán', FAILED: 'Ngân hàng xác nhận thất bại', REJECTED: 'Đã từ chối', CANCELLED: 'Đã hủy' };
const kinds = { CAPTURE: 'Ghi nhận tiền hàng', REFUND: 'Khấu trừ hoàn tiền', RELEASE: 'Đối soát sang khả dụng', PAYOUT_REQUEST: 'Giữ tiền theo yêu cầu', PAYOUT_CANCEL: 'Trả lại tiền đã giữ', PAYOUT_REJECT: 'Trả lại tiền đã giữ', PAYOUT_PAID: 'Ngân hàng đã thanh toán', PAYOUT_FAIL: 'Trả lại tiền do ngân hàng xác nhận thất bại' };
const accounts = { CLEARING: 'Đối ứng thanh toán', PENDING: 'Chờ đối soát', AVAILABLE: 'Khả dụng', PAYOUT: 'Chờ thanh toán ngân hàng', PAID: 'Đã thanh toán ngân hàng' };
const date = (value) => new Date(value).toLocaleString('vi-VN');
export default function SellerBalance() {
    const { storeId = '' } = useParams();
    const [balance, setBalance] = useState(null);
    const [payouts, setPayouts] = useState([]), [ledger, setLedger] = useState([]);
    const [payoutPage, setPayoutPage] = useState(1), [ledgerPage, setLedgerPage] = useState(1);
    const [payoutTotal, setPayoutTotal] = useState(0), [ledgerTotal, setLedgerTotal] = useState(0);
    const [loading, setLoading] = useState(true), [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState(''), [retry, setRetry] = useState(0);
    const [amount, setAmount] = useState(''), [bankCode, setBankCode] = useState(''), [accountNumber, setAccountNumber] = useState(''), [accountName, setAccountName] = useState('');
    const submission = useRef(null);
    const submitting = useRef(false);
    useEffect(() => { submission.current = null; setAmount(''); setBankCode(''); setAccountNumber(''); setAccountName(''); setNotice(''); setPayoutPage(1); setLedgerPage(1); }, [storeId]);
    useEffect(() => {
        let active = true;
        setLoading(true);
        setError('');
        setBalance(null);
        setPayouts([]);
        setLedger([]);
        Promise.all([sellerBalanceApi.summary(storeId), sellerBalanceApi.payouts(storeId, payoutPage), sellerBalanceApi.ledger(storeId, ledgerPage)])
            .then(([summary, payouts, history]) => { if (active) {
            setBalance(summary);
            setPayouts(payouts.items);
            setPayoutTotal(payouts.total);
            setLedger(history.items);
            setLedgerTotal(history.total);
        } })
            .catch(e => { if (active)
            setError(e instanceof Error ? e.message : 'Không thể tải số dư người bán.'); })
            .finally(() => { if (active)
            setLoading(false); });
        return () => { active = false; };
    }, [storeId, payoutPage, ledgerPage, retry]);
    async function send(event) {
        event.preventDefault();
        if (submitting.current || !balance || balance.storeId !== storeId || loading)
            return;
        const value = Number(amount);
        const prior = submission.current;
        if (!Number.isSafeInteger(value) || value <= 0 || (!prior && value > balance.availableMinor)) {
            setError('Nhập số tiền nguyên VND trong số dư khả dụng.');
            return;
        }
        const input = { amountMinor: value, bankCode, accountNumber, accountName: accountName.trim(), requestId: '' };
        if (prior && prior.storeId === storeId && JSON.stringify({ ...prior.input, requestId: '' }) === JSON.stringify(input))
            input.requestId = prior.input.requestId;
        else
            input.requestId = crypto.randomUUID();
        submission.current = { storeId, input };
        submitting.current = true;
        setBusy(true);
        setError('');
        setNotice('');
        try {
            await sellerBalanceApi.create(storeId, input);
            submission.current = null;
            setAmount('');
            setAccountNumber('');
            setAccountName('');
            setNotice('Đã gửi yêu cầu. Tiền được giữ riêng để chờ thanh toán ngân hàng.');
            setRetry(v => v + 1);
        }
        catch (e) {
            const status = e?.status;
            if (status && status >= 400 && status < 500)
                submission.current = null;
            setError(e instanceof Error ? e.message : 'Không thể gửi yêu cầu. Thử lại sẽ dùng lại mã yêu cầu.');
        }
        finally {
            submitting.current = false;
            setBusy(false);
        }
    }
    async function cancel(id) {
        if (submitting.current)
            return;
        submitting.current = true;
        setBusy(true);
        setError('');
        setNotice('');
        try {
            await sellerBalanceApi.cancel(id);
            setNotice('Đã hủy yêu cầu. Số dư sẽ được tải lại từ hệ thống.');
            setRetry(v => v + 1);
        }
        catch (e) {
            setError(e instanceof Error ? e.message : 'Không thể hủy yêu cầu.');
        }
        finally {
            submitting.current = false;
            setBusy(false);
        }
    }
    const retrying = submission.current?.storeId === storeId;
    const canRequest = !!balance && balance.storeId === storeId && balance.payoutsEnabled && (retrying || !balance.blocked && balance.availableMinor > 0) && !busy && !loading;
    const fieldsLocked = busy || !!submission.current;
    return _jsxs("main", { className: "seller-balance-page", children: [_jsx(ContentBreadcrumb, { items: [{ label: 'Cửa hàng của tôi', to: '/mystore' }, { label: 'Số dư người bán' }] }), _jsxs("header", { children: [_jsxs("div", { children: [_jsx("h1", { children: "S\u1ED1 d\u01B0 ng\u01B0\u1EDDi b\u00E1n" }), _jsx("p", { children: "Theo d\u00F5i ti\u1EC1n h\u00E0ng v\u00E0 y\u00EAu c\u1EA7u thanh to\u00E1n v\u1EC1 ng\u00E2n h\u00E0ng." })] }), _jsx("button", { type: "button", disabled: loading || busy, onClick: () => setRetry(v => v + 1), children: "L\u00E0m m\u1EDBi" })] }), _jsx(Link, { to: "/mystore", children: "\u2190 Quay l\u1EA1i c\u1EEDa h\u00E0ng" }), error && _jsxs("div", { role: "alert", className: "seller-balance-error", children: [error, _jsx("button", { type: "button", disabled: loading || busy, onClick: () => setRetry(v => v + 1), children: "T\u1EA3i l\u1EA1i" })] }), notice && _jsx("p", { role: "status", className: "seller-balance-notice", children: notice }), loading ? _jsx("p", { role: "status", children: "\u0110ang t\u1EA3i s\u1ED1 d\u01B0 v\u00E0 l\u1ECBch s\u1EED..." }) : balance && _jsxs(_Fragment, { children: [_jsx("section", { className: "seller-balance-cards", "aria-label": "S\u1ED1 d\u01B0 t\u1EEB h\u1EC7 th\u1ED1ng", children: [['Chờ đối soát', balance.pendingMinor], ['Khả dụng', balance.availableMinor], ['Chờ thanh toán ngân hàng', balance.payoutPendingMinor], ['Đã thanh toán ngân hàng', balance.paidOutMinor]].map(([label, value]) => _jsxs("article", { children: [_jsx("h2", { children: label }), _jsx("strong", { children: vnd(value) })] }, label)) }), _jsxs("p", { className: "seller-balance-policy", children: [balance.policyDescription, " ", balance.lastReconciledAt ? `Đối soát gần nhất: ${date(balance.lastReconciledAt)}.` : 'Chưa có khoản tiền hàng được ghi nhận.'] }), balance.debtMinor > 0 && _jsxs("p", { role: "alert", className: "seller-balance-error", children: ["C\u00F4ng n\u1EE3 c\u1EA7n b\u00F9 tr\u1EEB: ", vnd(balance.debtMinor), ". Y\u00EAu c\u1EA7u thanh to\u00E1n m\u1EDBi \u0111ang t\u1EA1m kh\u00F3a."] }), balance.blocked && _jsx("p", { role: "alert", children: "Thanh to\u00E1n t\u1EA1m kh\u00F3a do c\u00F3 ho\u00E0n ti\u1EC1n, h\u1ED3 s\u01A1 \u0111ang x\u1EED l\u00FD, tr\u1EA1ng th\u00E1i c\u1EEDa h\u00E0ng ho\u1EB7c c\u00F4ng n\u1EE3 c\u1EA7n \u0111\u1ED1i so\u00E1t." }), _jsxs("section", { className: "seller-balance-section", children: [_jsx("h2", { children: "Y\u00EAu c\u1EA7u thanh to\u00E1n v\u1EC1 ng\u00E2n h\u00E0ng" }), !balance.payoutsEnabled ? _jsx("p", { children: "Thanh to\u00E1n ng\u00E2n h\u00E0ng ch\u01B0a \u0111\u01B0\u1EE3c c\u1EA5u h\u00ECnh. B\u1EA1n v\u1EABn c\u00F3 th\u1EC3 theo d\u00F5i s\u1ED1 d\u01B0 v\u00E0 l\u1ECBch s\u1EED." }) : _jsxs("form", { onSubmit: send, children: [_jsxs("label", { children: ["S\u1ED1 ti\u1EC1n (VND)", _jsx("input", { required: true, type: "number", min: "1", step: "1", max: balance.availableMinor, value: amount, onChange: e => setAmount(e.target.value), disabled: fieldsLocked })] }), _jsxs("label", { children: ["M\u00E3 BIN ng\u00E2n h\u00E0ng (6 s\u1ED1)", _jsx("input", { required: true, inputMode: "numeric", pattern: "[0-9]{6}", maxLength: 6, value: bankCode, onChange: e => setBankCode(e.target.value), disabled: fieldsLocked, placeholder: "V\u00ED d\u1EE5: 970436" })] }), _jsxs("label", { children: ["S\u1ED1 t\u00E0i kho\u1EA3n", _jsx("input", { required: true, inputMode: "numeric", pattern: "[0-9]{6,34}", maxLength: 34, value: accountNumber, onChange: e => setAccountNumber(e.target.value), disabled: fieldsLocked, autoComplete: "off" })] }), _jsxs("label", { children: ["T\u00EAn ch\u1EE7 t\u00E0i kho\u1EA3n", _jsx("input", { required: true, minLength: 2, maxLength: 120, value: accountName, onChange: e => setAccountName(e.target.value), disabled: fieldsLocked, autoComplete: "off" })] }), _jsx("p", { children: "Ki\u1EC3m tra \u0111\u00FAng t\u00E0i kho\u1EA3n tr\u01B0\u1EDBc khi g\u1EEDi. Ti\u1EC1n \u0111\u01B0\u1EE3c gi\u1EEF ngay khi y\u00EAu c\u1EA7u \u0111\u01B0\u1EE3c ti\u1EBFp nh\u1EADn. B\u1EA1n c\u00F3 th\u1EC3 h\u1EE7y khi y\u00EAu c\u1EA7u c\u00F2n ch\u1EDD x\u1EED l\u00FD." }), submission.current && !busy && _jsx("p", { role: "status", children: "Ch\u01B0a x\u00E1c \u0111\u1ECBnh \u0111\u01B0\u1EE3c k\u1EBFt qu\u1EA3 l\u1EA7n g\u1EEDi tr\u01B0\u1EDBc. Th\u1EED l\u1EA1i \u0111\u1EC3 ki\u1EC3m tra c\u00F9ng y\u00EAu c\u1EA7u, kh\u00F4ng t\u1EA1o th\u00EAm y\u00EAu c\u1EA7u m\u1EDBi." }), _jsx("button", { type: "submit", disabled: !canRequest, children: busy ? 'Đang xử lý...' : submission.current ? 'Thử lại yêu cầu' : 'Gửi yêu cầu thanh toán' })] })] }), _jsxs("section", { className: "seller-balance-section", children: [_jsx("h2", { children: "L\u1ECBch s\u1EED y\u00EAu c\u1EA7u thanh to\u00E1n" }), payouts.length ? payouts.map(p => _jsxs("article", { className: "seller-balance-row", children: [_jsxs("div", { children: [_jsxs("strong", { children: [vnd(p.amountMinor), " \u00B7 ", states[p.status]] }), _jsxs("p", { children: ["Ng\u00E2n h\u00E0ng ", p.bankCode, " \u00B7 ", p.accountMask] }), _jsxs("small", { children: [date(p.createdAt), " \u00B7 ", p.id] }), p.bankReference && _jsxs("p", { children: ["M\u00E3 ng\u00E2n h\u00E0ng: ", p.bankReference] }), p.reason && _jsx("p", { children: p.reason })] }), p.status === 'REQUESTED' && _jsx("button", { type: "button", disabled: busy, onClick: () => void cancel(p.id), children: "H\u1EE7y y\u00EAu c\u1EA7u" })] }, p.id)) : _jsx("p", { children: "Ch\u01B0a c\u00F3 y\u00EAu c\u1EA7u thanh to\u00E1n." }), _jsxs("nav", { "aria-label": "Trang y\u00EAu c\u1EA7u thanh to\u00E1n", children: [_jsx("button", { disabled: busy || payoutPage <= 1, onClick: () => setPayoutPage(v => v - 1), children: "Tr\u01B0\u1EDBc" }), _jsxs("span", { children: ["Trang ", payoutPage, "/", Math.max(1, Math.ceil(payoutTotal / 20))] }), _jsx("button", { disabled: busy || payoutPage * 20 >= payoutTotal, onClick: () => setPayoutPage(v => v + 1), children: "Sau" })] })] }), _jsxs("section", { className: "seller-balance-section", children: [_jsx("h2", { children: "S\u1ED5 giao d\u1ECBch" }), ledger.length ? ledger.map(entry => _jsxs("article", { className: "seller-balance-row", children: [_jsxs("div", { children: [_jsx("strong", { children: kinds[entry.kind] || entry.kind }), _jsxs("p", { children: [accounts[entry.from], " \u2192 ", accounts[entry.to]] }), _jsxs("small", { children: [date(entry.createdAt), " \u00B7 Ch\u1EE9ng t\u1EEB #", entry.id] }), entry.shopOrderId && _jsx("p", { children: _jsx(Link, { to: `/mystore/orders/${entry.shopOrderId}`, children: "Xem \u0111\u01A1n h\u00E0ng" }) })] }), _jsx("strong", { children: vnd(entry.amountMinor) })] }, entry.id)) : _jsx("p", { children: "Ch\u01B0a c\u00F3 b\u00FAt to\u00E1n." }), _jsxs("nav", { "aria-label": "Trang s\u1ED5 giao d\u1ECBch", children: [_jsx("button", { disabled: busy || ledgerPage <= 1, onClick: () => setLedgerPage(v => v - 1), children: "Tr\u01B0\u1EDBc" }), _jsxs("span", { children: ["Trang ", ledgerPage, "/", Math.max(1, Math.ceil(ledgerTotal / 20))] }), _jsx("button", { disabled: busy || ledgerPage * 20 >= ledgerTotal, onClick: () => setLedgerPage(v => v + 1), children: "Sau" })] })] })] })] });
}
