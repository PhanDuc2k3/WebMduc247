import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { CreditCard, CheckCircle2, XCircle, ArrowLeft } from 'lucide-react';
import { paymentV2Api } from '../../api/paymentV2Api';
import { vnd } from '../../api/orderV2Api';
export default function VnpayDemo() {
    const [params] = useSearchParams(), navigate = useNavigate(), id = params.get('id') || '';
    const [intent, setIntent] = useState(null), [error, setError] = useState(''), [loading, setLoading] = useState(true), [busy, setBusy] = useState(false);
    const working = useRef(false);
    useEffect(() => {
        let active = true;
        setLoading(true);
        setError('');
        setIntent(null);
        paymentV2Api.intent(id).then(data => { if (!active)
            return; if (data.intent.provider !== 'VNPAY_DEMO')
            throw Error('Giao dịch này không thuộc chế độ demo.'); setIntent(data.intent); })
            .catch(e => { if (active)
            setError(e instanceof Error ? e.message : 'Không tải được giao dịch.'); }).finally(() => { if (active)
            setLoading(false); });
        return () => { active = false; };
    }, [id]);
    async function complete(outcome) {
        if (working.current)
            return;
        working.current = true;
        setBusy(true);
        setError('');
        try {
            const data = await paymentV2Api.completeDemo(id, outcome);
            sessionStorage.setItem('pendingPaymentIntentId', data.intent.id);
            navigate('/payments/return?vnp_TxnRef=' + encodeURIComponent(data.intent.id), { replace: true });
        }
        catch (e) {
            setError(e instanceof Error ? e.message : 'Chưa xác định kết quả. Bạn có thể thử lại an toàn.');
        }
        finally {
            working.current = false;
            setBusy(false);
        }
    }
    const pending = intent && ['INITIATED', 'PENDING'].includes(intent.status), expired = !!intent?.expiresAt && new Date(intent.expiresAt).getTime() <= Date.now();
    return _jsxs("main", { className: "mx-auto max-w-xl px-4 py-12", children: [_jsxs(Link, { to: "/orders", className: "mb-6 inline-flex items-center gap-2 text-sm text-slate-600", children: [_jsx(ArrowLeft, { size: 16 }), " Quay l\u1EA1i \u0111\u01A1n h\u00E0ng"] }), _jsxs("section", { className: "overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-lg", children: [_jsxs("header", { className: "bg-[#172a49] p-7 text-white", children: [_jsx("span", { className: "rounded-full bg-amber-300 px-3 py-1 text-xs font-bold text-slate-900", children: "DEMO \u00B7 TI\u1EC0N M\u00D4 PH\u1ECENG" }), _jsxs("h1", { className: "mt-5 flex items-center gap-3 text-2xl font-bold", children: [_jsx(CreditCard, {}), " Thanh to\u00E1n VNPay"] }), _jsx("p", { className: "mt-2 text-sm text-slate-200", children: "M\u00F4 ph\u1ECFng lu\u1ED3ng thanh to\u00E1n tr\u00EAn MDUC247." })] }), _jsxs("div", { className: "space-y-6 p-7", children: [_jsx("p", { className: "rounded-xl bg-amber-50 p-4 text-sm text-amber-900", children: "Kh\u00F4ng chuy\u1EC3n ti\u1EC1n th\u1EADt. Trang n\u00E0y d\u00F9ng \u0111\u1EC3 tr\u00ECnh di\u1EC5n, kh\u00F4ng k\u1EBFt n\u1ED1i h\u1EC7 th\u1ED1ng VNPay." }), loading && _jsx("p", { role: "status", children: "\u0110ang t\u1EA3i y\u00EAu c\u1EA7u thanh to\u00E1n..." }), error && _jsx("p", { role: "alert", className: "rounded-xl bg-red-50 p-3 text-sm text-red-700", children: error }), intent && _jsxs(_Fragment, { children: [_jsxs("dl", { className: "space-y-4", children: [_jsxs("div", { children: [_jsx("dt", { className: "text-sm text-slate-500", children: "S\u1ED1 ti\u1EC1n demo" }), _jsx("dd", { className: "mt-1 text-3xl font-bold text-[#172a49]", children: vnd(intent.amountMinor) })] }), _jsxs("div", { children: [_jsx("dt", { className: "text-sm text-slate-500", children: "M\u00E3 \u0111\u01A1n h\u00E0ng" }), _jsx("dd", { className: "break-all text-sm", children: intent.orderGroupId })] }), _jsxs("div", { children: [_jsx("dt", { className: "text-sm text-slate-500", children: "Tr\u1EA1ng th\u00E1i" }), _jsx("dd", { children: intent.status })] })] }), pending && !expired ? _jsxs("div", { className: "grid gap-3", children: [_jsxs("button", { disabled: busy, onClick: () => void complete('success'), className: "flex items-center justify-center gap-2 rounded-xl bg-[#476de4] px-5 py-3 font-bold text-white disabled:opacity-50", children: [_jsx(CheckCircle2, { size: 19 }), busy ? 'Đang xử lý...' : 'Demo thanh toán thành công'] }), _jsxs("button", { disabled: busy, onClick: () => void complete('cancel'), className: "flex items-center justify-center gap-2 rounded-xl border border-slate-300 px-5 py-3 text-slate-700 disabled:opacity-50", children: [_jsx(XCircle, { size: 19 }), " H\u1EE7y thanh to\u00E1n demo"] })] }) : _jsxs("div", { children: [_jsx("p", { children: expired && pending ? 'Yêu cầu đã hết hạn.' : 'Giao dịch demo đã kết thúc.' }), _jsx(Link, { className: "mt-3 inline-block font-bold text-[#476de4]", to: '/payments/return?vnp_TxnRef=' + encodeURIComponent(intent.id), children: "Xem k\u1EBFt qu\u1EA3 thanh to\u00E1n \u2192" })] })] })] })] })] });
}
