import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useState } from 'react';
import { supportApi } from '../../api/supportApi';
import { date } from './AdminUi';
import { Region } from './PlatformOverview';
import { useDashboardRegion } from './dashboardState';
export default function PlatformSupport() {
    const [status, setStatus] = useState('open');
    const [page, setPage] = useState(1);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const list = useDashboardRegion(`${status}:${page}`, true, () => supportApi.list(status, page));
    async function markHandled(id) {
        setError('');
        setBusy(true);
        try {
            await supportApi.markHandled(id);
            list.retry();
        }
        catch (cause) {
            setError(cause instanceof Error ? cause.message : 'Không thể cập nhật yêu cầu.');
        }
        finally {
            setBusy(false);
        }
    }
    return _jsxs("div", { className: "pa-page", children: [_jsx("div", { className: "pa-page-heading", children: _jsx("h1", { children: "Y\u00EAu c\u1EA7u h\u1ED7 tr\u1EE3" }) }), _jsxs("div", { className: "pa-filters", children: [_jsx("label", { htmlFor: "support-status", children: "Tr\u1EA1ng th\u00E1i" }), _jsxs("select", { id: "support-status", value: status, disabled: busy, onChange: event => {
                            setStatus(event.target.value === 'handled' ? 'handled' : 'open');
                            setPage(1);
                            setError('');
                        }, children: [_jsx("option", { value: "open", children: "Ch\u1EDD x\u1EED l\u00FD" }), _jsx("option", { value: "handled", children: "\u0110\u00E3 x\u1EED l\u00FD" })] })] }), error && _jsx("p", { role: "alert", className: "pa-error", children: error }), _jsxs(Region, { title: "H\u1ED9p th\u01B0 h\u1ED7 tr\u1EE3", loading: list.loading, error: list.error, retry: list.retry, children: [!list.loading && !list.error && !list.data?.requests.length && _jsx("p", { children: "Kh\u00F4ng c\u00F3 y\u00EAu c\u1EA7u \u1EDF tr\u1EA1ng th\u00E1i n\u00E0y." }), list.data?.requests.map(item => _jsxs("article", { className: "pa-panel pa-detail mb-4 p-4", children: [_jsx("h3", { className: "break-words", children: item.subject }), _jsxs("p", { className: "break-words", children: [item.fullName, " \u00B7 ", item.email] }), _jsxs("p", { className: "break-words text-sm", children: [date(item.createdAt, true), " \u00B7 M\u00E3 ", item.id] }), _jsx("p", { className: "my-3 whitespace-pre-wrap break-words", children: item.message }), _jsxs("div", { className: "flex flex-wrap items-center gap-4", children: [_jsx("a", { className: "pa-text-link", href: `mailto:${encodeURIComponent(item.email).replace('%40', '@')}?subject=${encodeURIComponent(`MDUC247 · ${item.id} · ${item.subject}`)}`, children: "Tr\u1EA3 l\u1EDDi qua email" }), item.handledAt ? _jsxs("span", { children: ["\u0110\u00E3 x\u1EED l\u00FD ", date(item.handledAt, true)] }) :
                                        _jsx("button", { className: "pa-button pa-button-light", disabled: busy, onClick: () => void markHandled(item.id), children: "\u0110\u00E1nh d\u1EA5u \u0111\u00E3 x\u1EED l\u00FD" })] })] }, item.id)), _jsxs("div", { className: "pa-pagination", children: [_jsxs("span", { children: ["Trang ", page] }), _jsxs("div", { children: [_jsx("button", { disabled: busy || list.loading || page <= 1, onClick: () => setPage(value => value - 1), children: "Tr\u01B0\u1EDBc" }), _jsx("button", { disabled: busy || list.loading || !list.data?.hasNext, onClick: () => setPage(value => value + 1), children: "Sau" })] })] })] })] });
}
