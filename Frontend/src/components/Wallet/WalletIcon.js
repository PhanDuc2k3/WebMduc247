import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { Link } from "react-router-dom";
import { Wallet } from "lucide-react";
export default function WalletIcon() {
    return _jsxs(Link, { to: "/wallet", className: "canva-header__icon-button canva-header__wallet-button", title: "V\u00ED c\u1EE7a t\u00F4i", "aria-label": "V\u00ED c\u1EE7a t\u00F4i", children: [_jsx(Wallet, {}), _jsx("span", { className: "canva-header__wallet-balance", children: "V\u00ED c\u1EE7a t\u00F4i" })] });
}
