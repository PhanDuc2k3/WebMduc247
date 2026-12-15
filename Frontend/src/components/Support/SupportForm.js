import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useRef, useState } from 'react';
import { supportApi } from '../../api/supportApi';
const fieldClass = 'w-full rounded-xl border border-[#dce2ec] px-4 py-3 font-medium focus:outline-none focus:ring-2 focus:ring-[#476de4]/30';
export default function SupportForm() {
    const [busy, setBusy] = useState(false);
    const [receipt, setReceipt] = useState('');
    const [error, setError] = useState('');
    const pending = useRef(false);
    const attempt = useRef(null);
    async function submit(event) {
        event.preventDefault();
        if (pending.current)
            return;
        const form = event.currentTarget;
        const values = new FormData(form);
        const input = {
            fullName: String(values.get('fullName')).trim(),
            email: String(values.get('email')).trim().toLowerCase(),
            subject: String(values.get('subject')).trim(),
            message: String(values.get('message')).trim(),
        };
        setError('');
        setReceipt('');
        pending.current = true;
        setBusy(true);
        try {
            const signature = JSON.stringify(input);
            if (attempt.current?.signature !== signature)
                attempt.current = { signature, key: crypto.randomUUID() };
            const { id } = await supportApi.submit({ ...input, requestKey: attempt.current.key });
            setReceipt(id);
            attempt.current = null;
            form.reset();
        }
        catch (cause) {
            setError(cause instanceof Error ? cause.message : 'Chưa gửi được yêu cầu. Vui lòng thử lại.');
        }
        finally {
            pending.current = false;
            setBusy(false);
        }
    }
    return _jsxs("section", { className: "mx-auto max-w-4xl space-y-6 rounded-2xl border border-[#e8edf5] bg-white p-5 text-gray-800 md:p-8", children: [_jsxs("div", { children: [_jsx("h3", { className: "mb-2 text-2xl font-black text-gray-900", children: "Bi\u1EC3u m\u1EABu li\u00EAn h\u1EC7" }), _jsx("p", { className: "text-gray-600", children: "\u0110\u1ED9i ng\u0169 h\u1ED7 tr\u1EE3 s\u1EBD ph\u1EA3n h\u1ED3i qua email b\u1EA1n cung c\u1EA5p." })] }), _jsx("form", { onSubmit: submit, "aria-busy": busy, children: _jsxs("fieldset", { disabled: busy, className: "space-y-6", children: [_jsxs("div", { className: "grid gap-5 md:grid-cols-2", children: [_jsxs("label", { className: "block text-sm font-bold", children: ["H\u1ECD v\u00E0 t\u00EAn", _jsx("input", { name: "fullName", autoComplete: "name", placeholder: "Nguy\u1EC5n V\u0103n A", className: fieldClass, required: true, minLength: 2, maxLength: 120 })] }), _jsxs("label", { className: "block text-sm font-bold", children: ["Email", _jsx("input", { name: "email", type: "email", autoComplete: "email", placeholder: "email@example.com", className: fieldClass, required: true, maxLength: 254 })] })] }), _jsxs("label", { className: "block text-sm font-bold", children: ["Ch\u1EE7 \u0111\u1EC1", _jsx("input", { name: "subject", placeholder: "Nh\u1EADp ch\u1EE7 \u0111\u1EC1", className: fieldClass, required: true, minLength: 3, maxLength: 160 })] }), _jsxs("label", { className: "block text-sm font-bold", children: ["N\u1ED9i dung", _jsx("textarea", { name: "message", rows: 5, placeholder: "Nh\u1EADp n\u1ED9i dung y\u00EAu c\u1EA7u", className: fieldClass, required: true, minLength: 10, maxLength: 4000 })] }), _jsx("button", { type: "submit", className: "w-full rounded-xl bg-[#476de4] px-8 py-4 text-lg font-bold text-white hover:bg-[#375ac9] disabled:opacity-60", children: busy ? 'Đang gửi…' : 'Gửi yêu cầu' })] }) }), error && _jsx("p", { role: "alert", className: "rounded-lg bg-red-50 p-3 text-red-800", children: error }), receipt && _jsxs("p", { role: "status", className: "break-words rounded-lg bg-green-50 p-3 text-green-800", children: ["\u0110\u00E3 g\u1EEDi y\u00EAu c\u1EA7u h\u1ED7 tr\u1EE3. M\u00E3 y\u00EAu c\u1EA7u ", _jsx("strong", { children: receipt }), ". H\u00E3y l\u01B0u m\u00E3 \u0111\u1EC3 trao \u0111\u1ED5i khi c\u1EA7n."] })] });
}
