import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Search, X } from "lucide-react";
import { catalogApi } from "../../api/catalogApi";
import "./CategoryFilter.css";
import "./StoreFilter.css";
const ALL = { slug: "", name: "Tất cả cửa hàng" };
const PAGE_SIZE = 36;
export default function StoreFilter({ selected, onChange }) {
    const [preview, setPreview] = useState([]);
    const [previewTotal, setPreviewTotal] = useState(0);
    const [previewError, setPreviewError] = useState(false);
    const [chosen, setChosen] = useState(ALL);
    const [open, setOpen] = useState(false);
    const [draft, setDraft] = useState(ALL);
    const [query, setQuery] = useState("");
    const [term, setTerm] = useState("");
    const [page, setPage] = useState(1);
    const [items, setItems] = useState([]);
    const [total, setTotal] = useState(0);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState("");
    const [retry, setRetry] = useState(0);
    const dialog = useRef(null);
    const opener = useRef(null);
    const search = useRef(null);
    useEffect(() => {
        const controller = new AbortController();
        catalogApi.list("?limit=6", controller.signal).then(result => { setPreview(result.stores); setPreviewTotal(result.total); })
            .catch(() => { if (!controller.signal.aborted)
            setPreviewError(true); });
        return () => controller.abort();
    }, []);
    useEffect(() => {
        let active = true;
        if (!selected) {
            setChosen(ALL);
            return;
        }
        const visible = preview.find(store => store.slug === selected);
        if (visible) {
            setChosen(visible);
            return;
        }
        catalogApi.store(selected).then(result => { if (active)
            setChosen(result.store); })
            .catch(() => { if (active)
            setChosen({ slug: selected, name: selected }); });
        return () => { active = false; };
    }, [selected, preview]);
    useEffect(() => {
        if (!open)
            return;
        const element = dialog.current;
        if (!element)
            return;
        element.showModal();
        search.current?.focus();
        const overflow = document.body.style.overflow;
        document.body.style.overflow = "hidden";
        return () => { if (element.open)
            element.close(); document.body.style.overflow = overflow; opener.current?.focus({ preventScroll: true }); };
    }, [open]);
    useEffect(() => {
        if (!open)
            return;
        const timer = window.setTimeout(() => { setTerm(query.trim()); setPage(1); }, 250);
        return () => window.clearTimeout(timer);
    }, [open, query]);
    useEffect(() => {
        if (!open)
            return;
        let active = true;
        const controller = new AbortController();
        setLoading(true);
        setError("");
        if (page === 1) {
            setItems([]);
            setTotal(0);
        }
        const params = new URLSearchParams({ limit: String(PAGE_SIZE), page: String(page) });
        if (term)
            params.set("search", term);
        catalogApi.list("?" + params, controller.signal).then(result => {
            if (!active)
                return;
            setItems(previous => page === 1 ? result.stores : [...new Map([...previous, ...result.stores].map(store => [store.id, store])).values()]);
            setTotal(result.total);
        }).catch(() => { if (active)
            setError("Không thể tải cửa hàng. Vui lòng thử lại."); })
            .finally(() => { if (active)
            setLoading(false); });
        return () => { active = false; controller.abort(); };
    }, [open, term, page, retry]);
    function showAll() {
        setDraft(selected ? chosen.slug === selected ? chosen : { slug: selected, name: selected } : ALL);
        setQuery("");
        setTerm("");
        setPage(1);
        setItems([]);
        setTotal(0);
        setError("");
        setOpen(true);
    }
    const hiddenChoice = selected && chosen.slug === selected && !preview.some(store => store.slug === selected) ? chosen : null;
    const searching = loading || query.trim() !== term;
    return _jsxs("section", { className: "catalog-store-filter", children: [_jsxs("h3", { children: ["C\u1EEDa h\u00E0ng ", _jsx("span", { "aria-hidden": "true", children: "\u2304" })] }), preview.map(store => _jsxs("label", { children: [_jsx("input", { type: "checkbox", checked: selected === store.slug, onChange: event => onChange(event.target.checked ? store.slug : "") }), store.name, store.productCount != null && _jsx("small", { children: store.productCount })] }, store.id)), hiddenChoice && _jsxs("label", { className: "catalog-category-selected", children: [_jsx("input", { type: "checkbox", checked: true, onChange: () => onChange("") }), hiddenChoice.name] }), previewError && _jsx("p", { className: "store-picker__status", children: "Ch\u01B0a t\u1EA3i \u0111\u01B0\u1EE3c danh s\u00E1ch c\u1EEDa h\u00E0ng." }), (previewTotal > preview.length || previewError) && _jsxs("button", { ref: opener, type: "button", className: "catalog-category-more", "aria-haspopup": "dialog", "aria-expanded": open, onClick: showAll, children: ["Xem th\u00EAm ", previewTotal > 0 && _jsxs("span", { children: ["(", previewTotal, ")"] })] }), open && createPortal(_jsx("dialog", { ref: dialog, className: "category-picker store-picker", "aria-labelledby": "store-picker-title", onCancel: () => setOpen(false), onClose: () => setOpen(false), onClick: event => { if (event.target === event.currentTarget)
                    setOpen(false); }, children: _jsxs("div", { className: "category-picker__panel", children: [_jsxs("header", { className: "category-picker__header", children: [_jsxs("div", { children: [_jsx("h2", { id: "store-picker-title", children: "Ch\u1ECDn c\u1EEDa h\u00E0ng" }), _jsx("p", { children: "T\u00ECm c\u1EEDa h\u00E0ng v\u00E0 ch\u1ECDn n\u01A1i b\u1EA1n mu\u1ED1n mua s\u1EAFm." })] }), _jsx("button", { type: "button", className: "category-picker__close", "aria-label": "\u0110\u00F3ng c\u1EEDa h\u00E0ng", onClick: () => setOpen(false), children: _jsx(X, { size: 20 }) })] }), _jsxs("div", { className: "category-picker__search", children: [_jsx(Search, { size: 18, "aria-hidden": "true" }), _jsx("input", { ref: search, value: query, maxLength: 100, onChange: event => setQuery(event.target.value), placeholder: "T\u00ECm t\u00EAn c\u1EEDa h\u00E0ng...", "aria-label": "T\u00ECm c\u1EEDa h\u00E0ng" }), query && _jsx("button", { type: "button", "aria-label": "X\u00F3a t\u00ECm ki\u1EBFm c\u1EEDa h\u00E0ng", onClick: () => { setQuery(""); search.current?.focus(); }, children: _jsx(X, { size: 16 }) })] }), _jsxs("div", { className: "category-picker__body", "aria-busy": searching, children: [_jsxs("label", { className: `category-picker__option category-picker__all${draft.slug === "" ? " is-selected" : ""}`, children: [_jsx("input", { type: "radio", name: "store-dialog-choice", checked: draft.slug === "", onChange: () => setDraft(ALL) }), _jsx("span", { children: "T\u1EA5t c\u1EA3 c\u1EEDa h\u00E0ng" })] }), _jsx("div", { className: "category-picker__choices store-picker__choices", children: items.map(store => _jsxs("label", { className: `category-picker__option store-picker__option${draft.slug === store.slug ? " is-selected" : ""}`, children: [_jsx("input", { type: "radio", name: "store-dialog-choice", value: store.slug, checked: draft.slug === store.slug, onChange: () => setDraft(store) }), _jsxs("span", { children: [_jsx("strong", { children: store.name }), store.category && _jsx("small", { children: store.category }), store.productCount != null && _jsxs("small", { children: [store.productCount, " s\u1EA3n ph\u1EA9m"] })] })] }, store.id)) }), searching && _jsx("p", { className: "store-picker__status", role: "status", children: "\u0110ang t\u00ECm c\u1EEDa h\u00E0ng..." }), error && _jsxs("div", { className: "store-picker__error", role: "alert", children: [_jsx("p", { children: error }), _jsx("button", { type: "button", onClick: () => setRetry(value => value + 1), children: "Th\u1EED l\u1EA1i" })] }), !searching && !error && !items.length && _jsx("p", { className: "category-picker__empty", role: "status", children: "Kh\u00F4ng t\u00ECm th\u1EA5y c\u1EEDa h\u00E0ng. H\u00E3y th\u1EED t\u1EEB kh\u00F3a kh\u00E1c." }), !searching && !error && items.length < total && _jsxs("button", { type: "button", className: "store-picker__load", onClick: () => setPage(value => value + 1), children: ["T\u1EA3i th\u00EAm c\u1EEDa h\u00E0ng (", items.length, "/", total, ")"] })] }), _jsxs("footer", { className: "category-picker__footer", children: [_jsx("span", { children: draft.name }), _jsxs("div", { children: [_jsx("button", { type: "button", className: "category-picker__cancel", onClick: () => setOpen(false), children: "H\u1EE7y" }), _jsx("button", { type: "button", className: "category-picker__apply", onClick: () => { setChosen(draft); onChange(draft.slug); setOpen(false); }, children: "\u00C1p d\u1EE5ng" })] })] })] }) }), document.body)] });
}
