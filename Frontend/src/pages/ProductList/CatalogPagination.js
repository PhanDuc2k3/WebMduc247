import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import "./CategoryFilter.css";
import "./CatalogPagination.css";
export function pageTokens(page, count) {
    if (count <= 7)
        return Array.from({ length: count }, (_, index) => index + 1);
    const current = Math.max(1, Math.min(page, count));
    const wanted = new Set([1, count, current - 1, current, current + 1]);
    if (current <= 3) {
        wanted.add(2);
        wanted.add(3);
    }
    if (current >= count - 2) {
        wanted.add(count - 2);
        wanted.add(count - 1);
    }
    const numbers = [...wanted].filter(number => number >= 1 && number <= count).sort((a, b) => a - b);
    const tokens = [];
    numbers.forEach((number, index) => {
        const previous = numbers[index - 1];
        if (index && number - previous === 2)
            tokens.push(previous + 1);
        else if (index && number - previous > 2)
            tokens.push(`gap-${previous}-${number}`);
        tokens.push(number);
    });
    return tokens;
}
export default function CatalogPagination({ page, count, onChange }) {
    const [open, setOpen] = useState(false);
    const [value, setValue] = useState(String(page));
    const [error, setError] = useState("");
    const dialog = useRef(null);
    const input = useRef(null);
    const opener = useRef(null);
    useEffect(() => {
        if (!open || !dialog.current)
            return;
        const element = dialog.current;
        element.showModal();
        input.current?.focus();
        input.current?.select();
        const overflow = document.body.style.overflow;
        document.body.style.overflow = "hidden";
        return () => { if (element.open)
            element.close(); document.body.style.overflow = overflow; opener.current?.focus({ preventScroll: true }); };
    }, [open]);
    function submit(event) {
        event.preventDefault();
        const target = Number(value);
        if (!/^\d+$/.test(value) || !Number.isSafeInteger(target) || target < 1 || target > count) {
            setError(`Nhập số trang từ 1 đến ${count}.`);
            input.current?.focus();
            return;
        }
        onChange(target);
        setOpen(false);
    }
    return _jsxs("nav", { className: "catalog-page-numbers", "aria-label": "Ph\u00E2n trang s\u1EA3n ph\u1EA9m", children: [page > 1 && _jsx("button", { type: "button", onClick: () => onChange(page - 1), "aria-label": "Trang tr\u01B0\u1EDBc", children: "\u2190 Tr\u01B0\u1EDBc" }), pageTokens(page, count).map(token => typeof token === "number"
                ? _jsx("button", { type: "button", className: token === page ? "is-active" : "", "aria-current": token === page ? "page" : undefined, "aria-label": token === count ? `Trang cuối, ${token}` : `Trang ${token}`, onClick: () => onChange(token), children: token }, token)
                : _jsx("button", { type: "button", className: "catalog-page-gap", "aria-label": "Ch\u1ECDn s\u1ED1 trang", "aria-haspopup": "dialog", onClick: event => {
                        opener.current = event.currentTarget;
                        setValue(String(page));
                        setError("");
                        setOpen(true);
                    }, children: "\u2026" }, token)), _jsx("button", { type: "button", disabled: page >= count, onClick: () => onChange(page + 1), "aria-label": "Trang ti\u1EBFp theo", children: "Ti\u1EBFp theo \u2192" }), open && createPortal(_jsx("dialog", { ref: dialog, className: "category-picker catalog-page-picker", "aria-labelledby": "catalog-page-picker-title", onCancel: () => setOpen(false), onClose: () => setOpen(false), onClick: event => { if (event.target === event.currentTarget)
                    setOpen(false); }, children: _jsxs("form", { onSubmit: submit, noValidate: true, children: [_jsxs("header", { className: "category-picker__header", children: [_jsxs("div", { children: [_jsx("h2", { id: "catalog-page-picker-title", children: "Chuy\u1EC3n \u0111\u1EBFn trang" }), _jsxs("p", { children: ["Ch\u1ECDn s\u1ED1 trang t\u1EEB 1 \u0111\u1EBFn ", count, "."] })] }), _jsx("button", { className: "category-picker__close", type: "button", "aria-label": "\u0110\u00F3ng ch\u1ECDn trang", onClick: () => setOpen(false), children: _jsx(X, { size: 20 }) })] }), _jsxs("div", { className: "catalog-page-picker__body", children: [_jsx("label", { htmlFor: "catalog-target-page", children: "S\u1ED1 trang" }), _jsx("input", { ref: input, id: "catalog-target-page", type: "number", inputMode: "numeric", min: 1, max: count, step: 1, value: value, onChange: event => { setValue(event.target.value); setError(""); }, "aria-invalid": Boolean(error), "aria-describedby": error ? "catalog-page-error" : undefined }), error && _jsx("p", { id: "catalog-page-error", role: "alert", children: error })] }), _jsxs("footer", { className: "category-picker__footer", children: [_jsxs("span", { children: ["\u0110ang \u1EDF trang ", page, "/", count] }), _jsxs("div", { children: [_jsx("button", { type: "button", className: "category-picker__cancel", onClick: () => setOpen(false), children: "H\u1EE7y" }), _jsx("button", { type: "submit", className: "category-picker__apply", children: "Chuy\u1EC3n trang" })] })] })] }) }), document.body)] });
}
