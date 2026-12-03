import { Link } from "react-router-dom";
import { Wallet } from "lucide-react";
export default function WalletIcon() {
  return <Link to="/wallet" className="canva-header__icon-button canva-header__wallet-button"
    title="Ví của tôi" aria-label="Ví của tôi">
    <Wallet /><span className="canva-header__wallet-balance">Ví của tôi</span>
  </Link>;
}
