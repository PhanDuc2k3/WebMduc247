import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, CheckCircle2, LoaderCircle, QrCode, Wallet, X } from 'lucide-react';
import QRCode from 'qrcode';
import { vnd } from '../../api/orderV2Api';
export default function WalletTopupDialog({ amount, setAmount, topup, busy, locked, retrying, error, onSubmit, onClose }) {
    const dialog = useRef(null);
    const amountInput = useRef(null), cursorDigits = useRef(null);
    const formattedAmount = amount.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    useLayoutEffect(() => {
        const input = amountInput.current, count = cursorDigits.current;
        if (!input || count === null || document.activeElement !== input)
            return;
        let position = 0, digits = 0;
        while (position < formattedAmount.length && digits < count) {
            if (/\d/.test(formattedAmount[position]))
                digits++;
            position++;
        }
        input.setSelectionRange(position, position);
        cursorDigits.current = null;
    }, [formattedAmount]);
    const [qr, setQr] = useState(''), [qrError, setQrError] = useState(false), [qrRetry, setQrRetry] = useState(0);
    useEffect(() => {
        const element = dialog.current, previousOverflow = document.body.style.overflow;
        element?.showModal();
        element?.querySelector('input')?.focus();
        document.body.style.overflow = 'hidden';
        return () => { element?.close(); document.body.style.overflow = previousOverflow; };
    }, []);
    useEffect(() => {
        let active = true;
        setQr('');
        setQrError(false);
        if (topup) {
            // Local receipt QR: no real bank destination is used by instant topups.
            QRCode.toDataURL(JSON.stringify({ recipient: 'MDUC247', reference: topup.reference, amount: topup.amountMinor, currency: 'VND' }), { width: 280, margin: 3, errorCorrectionLevel: 'M', color: { dark: '#172b49', light: '#ffffff' } })
                .then((value) => { if (active)
                setQr(value); }).catch(() => { if (active)
                setQrError(true); });
        }
        return () => { active = false; };
    }, [topup, qrRetry]);
    const success = topup?.status === 'SUCCEEDED';
    const qrSource = topup && topup.provider === 'BANK' && topup.bankCode && topup.bankCode !== '000000'
        ? `https://img.vietqr.io/image/${encodeURIComponent(topup.bankCode)}-${encodeURIComponent(topup.accountNumber || '')}-compact2.png?amount=${topup.amountMinor}&addInfo=${encodeURIComponent(topup.reference)}` : qr;
    return createPortal(_jsxs("dialog", { ref: dialog, className: "wallet-topup-dialog", "aria-labelledby": "wallet-topup-title", onCancel: event => { event.preventDefault(); if (!locked)
            onClose(); }, onClick: event => { if (event.target === event.currentTarget && !locked) {
            const bounds = event.currentTarget.getBoundingClientRect();
            if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom)
                onClose();
        } }, children: [_jsxs("header", { className: "wallet-topup-heading", children: [_jsx("span", { className: "wallet-topup-symbol", children: _jsx(Wallet, { size: 23 }) }), _jsxs("div", { children: [_jsx("h2", { id: "wallet-topup-title", children: "N\u1EA1p ti\u1EC1n v\u00E0o v\u00ED" }), _jsx("p", { children: topup ? 'Thông tin giao dịch' : 'Chọn số tiền bạn muốn nạp' })] }), _jsx("button", { type: "button", className: "wallet-topup-close", "aria-label": "\u0110\u00F3ng c\u1EEDa s\u1ED5 n\u1EA1p ti\u1EC1n", disabled: locked, onClick: onClose, children: _jsx(X, { size: 20 }) })] }), !topup ? _jsxs("form", { onSubmit: onSubmit, className: "wallet-topup-form", children: [_jsx("label", { htmlFor: "wallet-topup-amount", children: "S\u1ED1 ti\u1EC1n n\u1EA1p" }), _jsxs("div", { className: "wallet-topup-amount", children: [_jsx("input", { ref: amountInput, id: "wallet-topup-amount", autoFocus: true, required: true, type: "text", inputMode: "numeric", pattern: "[0-9]{1,3}([.][0-9]{3})*", placeholder: "Nh\u1EADp s\u1ED1 ti\u1EC1n", value: formattedAmount, disabled: locked, onChange: event => { const input = event.target; if (!/^[\d.,\s]*$/.test(input.value))
                                    return; cursorDigits.current = input.value.slice(0, input.selectionStart ?? input.value.length).replace(/\D/g, '').length; setAmount(input.value.replace(/\D/g, '').replace(/^0+(?=\d)/, '')); }, onKeyDown: event => { const input = event.currentTarget, start = input.selectionStart, end = input.selectionEnd; if (start === null || start !== end)
                                    return; if (event.key === 'Backspace' && input.value[start - 1] === '.')
                                    input.setSelectionRange(start - 1, start - 1); if (event.key === 'Delete' && input.value[start] === '.')
                                    input.setSelectionRange(start + 1, start + 1); } }), _jsx("span", { children: "VND" })] }), _jsx("p", { className: "wallet-topup-hint", children: "T\u1EEB 1.000\u0111 \u0111\u1EBFn 50.000.000\u0111 m\u1ED7i l\u1EA7n n\u1EA1p" }), _jsx("div", { className: "wallet-topup-presets", children: [50000, 100000, 200000, 500000].map(value => _jsx("button", { type: "button", disabled: locked, "aria-pressed": amount === String(value), onClick: () => setAmount(String(value)), children: vnd(value) }, value)) }), error && _jsx("p", { role: "alert", className: "wallet-topup-error", children: error }), retrying && !busy && _jsx("p", { className: "wallet-topup-hint", children: "G\u1EEDi l\u1EA1i c\u00F9ng y\u00EAu c\u1EA7u \u0111\u1EC3 ki\u1EC3m tra k\u1EBFt qu\u1EA3, tr\u00E1nh n\u1EA1p tr\u00F9ng." }), _jsx("button", { className: "wallet-topup-primary", type: "submit", disabled: busy, children: busy ? _jsxs(_Fragment, { children: [_jsx(LoaderCircle, { className: "wallet-topup-spin", size: 18 }), " \u0110ang x\u1EED l\u00FD..."] }) : retrying ? 'Thử lại yêu cầu' : _jsxs(_Fragment, { children: ["Ti\u1EBFp t\u1EE5c ", _jsx(ArrowRight, { size: 18 })] }) })] }) : _jsxs("div", { className: "wallet-topup-result", children: [_jsxs("div", { className: "wallet-topup-qr-title", children: [_jsx(QrCode, { size: 17 }), _jsx("span", { children: "M\u00E3 QR chuy\u1EC3n kho\u1EA3n" })] }), _jsx("strong", { className: "wallet-topup-total", children: vnd(topup.amountMinor) }), _jsx("div", { className: "wallet-topup-qr", children: qrError ? _jsxs("div", { children: [_jsx("p", { children: "Kh\u00F4ng th\u1EC3 hi\u1EC3n th\u1ECB m\u00E3 QR." }), _jsx("button", { type: "button", onClick: () => setQrRetry(value => value + 1), children: "T\u1EA3i l\u1EA1i m\u00E3 QR" })] }) : qrSource ? _jsx("img", { src: qrSource, width: 248, height: 248, alt: `Mã QR nạp ${vnd(topup.amountMinor)}, nội dung ${topup.reference}`, onError: () => setQrError(true) }) : _jsx(LoaderCircle, { className: "wallet-topup-spin", size: 28, "aria-label": "\u0110ang t\u1EA1o m\u00E3 QR" }) }), _jsxs("div", { className: `wallet-topup-status ${success ? 'is-success' : ''}`, role: "status", children: [success ? _jsx(CheckCircle2, { size: 23 }) : _jsx(LoaderCircle, { size: 22 }), _jsxs("div", { children: [_jsx("strong", { children: success ? 'Thanh toán thành công' : 'Chờ thanh toán' }), _jsx("p", { children: success ? 'Tiền đã được cộng vào ví của bạn.' : 'Chuyển khoản theo mã QR để hoàn tất nạp tiền.' })] })] }), _jsxs("dl", { className: "wallet-topup-receipt", children: [_jsxs("div", { children: [_jsx("dt", { children: "S\u1ED1 ti\u1EC1n" }), _jsx("dd", { children: vnd(topup.amountMinor) })] }), _jsxs("div", { children: [_jsx("dt", { children: "N\u1ED9i dung chuy\u1EC3n kho\u1EA3n" }), _jsx("dd", { children: topup.reference })] })] }), topup.checkoutUrl && topup.status !== 'SUCCEEDED' && _jsx("a", { className: "wallet-topup-primary", href: topup.checkoutUrl, children: "Ti\u1EBFp t\u1EE5c thanh to\u00E1n" }), _jsx("button", { type: "button", className: "wallet-topup-primary", onClick: onClose, children: "Ho\u00E0n t\u1EA5t" })] })] }), document.body);
}
