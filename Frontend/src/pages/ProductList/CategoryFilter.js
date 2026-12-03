import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Search, X } from "lucide-react";
import "./CategoryFilter.css";
const flatten = (items) => items.flatMap(item => [item, ...flatten(item.children)]);
const normalize = (value) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[đĐ]/g, "d").toLowerCase();
export default function CategoryFilter({ categories, selected, onChange }) {
    const [open, setOpen] = useState(false);
    const [draft, setDraft] = useState(selected);
    const [query, setQuery] = useState("");
    const dialog = useRef(null);
    const opener = useRef(null);
    const search = useRef(null);
    const all = flatten(categories);
    const preview = categories.slice(0, 6);
    const chosen = all.find(category => category.slug === selected);
    const hiddenChoice = chosen && !preview.some(category => category.id === chosen.id) ? chosen : null;
    const term = normalize(query.trim());
    const groups = categories.map(root => ({ root, children: flatten(root.children) }))
        .map(group => ({ ...group, children: !term || normalize(group.root.name).includes(term)
            ? group.children : group.children.filter(category => normalize(category.name).includes(term)) }))
        .filter(group => !term || normalize(group.root.name).includes(term) || group.children.length);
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
    function showAll() { setDraft(selected); setQuery(""); setOpen(true); }
    function option(category, root = false) {
        return _jsxs("label", { className: `category-picker__option${draft === category.slug ? " is-selected" : ""}${root ? " is-root" : ""}`, children: [_jsx("input", { type: "radio", name: "category-dialog-choice", value: category.slug, checked: draft === category.slug, onChange: () => setDraft(category.slug) }), _jsx("span", { children: root ? `Tất cả ${category.name.toLowerCase()}` : category.name })] }, category.id);
    }
    return _jsxs("section", { className: "catalog-category-filter", children: [_jsxs("h3", { children: ["Danh m\u1EE5c ", _jsx("span", { "aria-hidden": "true", children: "\u2304" })] }), preview.map(category => _jsxs("label", { children: [_jsx("input", { type: "checkbox", checked: selected === category.slug, onChange: event => onChange(event.target.checked ? category.slug : "") }), category.name] }, category.id)), hiddenChoice && _jsxs("label", { className: "catalog-category-selected", children: [_jsx("input", { type: "checkbox", checked: true, onChange: () => onChange("") }), hiddenChoice.name] }), all.length > preview.length && _jsxs("button", { ref: opener, type: "button", className: "catalog-category-more", "aria-haspopup": "dialog", "aria-expanded": open, onClick: showAll, children: ["Xem th\u00EAm ", _jsxs("span", { children: ["(", all.length, ")"] })] }), open && createPortal(_jsx("dialog", { ref: dialog, className: "category-picker", "aria-labelledby": "category-picker-title", onCancel: () => setOpen(false), onClose: () => setOpen(false), onClick: event => { if (event.target === event.currentTarget)
                    setOpen(false); }, children: _jsxs("div", { className: "category-picker__panel", children: [_jsxs("header", { className: "category-picker__header", children: [_jsxs("div", { children: [_jsx("h2", { id: "category-picker-title", children: "Ch\u1ECDn danh m\u1EE5c" }), _jsx("p", { children: "T\u00ECm v\u00E0 ch\u1ECDn danh m\u1EE5c b\u1EA1n mu\u1ED1n kh\u00E1m ph\u00E1." })] }), _jsx("button", { type: "button", className: "category-picker__close", "aria-label": "\u0110\u00F3ng danh m\u1EE5c", onClick: () => setOpen(false), children: _jsx(X, { size: 20 }) })] }), _jsxs("div", { className: "category-picker__search", children: [_jsx(Search, { size: 18, "aria-hidden": "true" }), _jsx("input", { ref: search, value: query, onChange: event => setQuery(event.target.value), placeholder: "T\u00ECm danh m\u1EE5c...", "aria-label": "T\u00ECm danh m\u1EE5c" }), query && _jsx("button", { type: "button", "aria-label": "X\u00F3a t\u00ECm ki\u1EBFm danh m\u1EE5c", onClick: () => { setQuery(""); search.current?.focus(); }, children: _jsx(X, { size: 16 }) })] }), _jsxs("div", { className: "category-picker__body", children: [_jsxs("label", { className: `category-picker__option category-picker__all${draft === "" ? " is-selected" : ""}`, children: [_jsx("input", { type: "radio", name: "category-dialog-choice", value: "", checked: draft === "", onChange: () => setDraft("") }), _jsx("span", { children: "T\u1EA5t c\u1EA3 danh m\u1EE5c" })] }), groups.map(group => _jsxs("section", { className: "category-picker__group", children: [_jsx("h3", { children: group.root.name }), _jsxs("div", { className: "category-picker__choices", children: [option(group.root, true), group.children.map(category => option(category))] })] }, group.root.id)), !groups.length && _jsx("p", { className: "category-picker__empty", role: "status", children: "Kh\u00F4ng t\u00ECm th\u1EA5y danh m\u1EE5c. H\u00E3y th\u1EED t\u1EEB kh\u00F3a kh\u00E1c." })] }), _jsxs("footer", { className: "category-picker__footer", children: [_jsx("span", { children: all.find(category => category.slug === draft)?.name || "Tất cả danh mục" }), _jsxs("div", { children: [_jsx("button", { type: "button", className: "category-picker__cancel", onClick: () => setOpen(false), children: "H\u1EE7y" }), _jsx("button", { type: "button", className: "category-picker__apply", onClick: () => { onChange(draft); setOpen(false); }, children: "\u00C1p d\u1EE5ng" })] })] })] }) }), document.body)] });
}
