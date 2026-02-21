/**
 * WalletStatus.jsx — Connected wallet info bar
 *
 * Shows: chain badge · truncated address · copy button · disconnect
 *
 * Props:
 *  compact {boolean} — horizontal pill vs expanded row
 */

import { useState } from 'react';
import { Copy, Check, LogOut, Zap } from 'lucide-react';
import { useWallet } from '../../context/WalletContext.jsx';
import { disconnectPhantom } from '../../services/web3/solana.js';
import { WALLET_TYPE } from '../../services/web3/walletAuth.js';

function shorten(addr) {
  if (!addr) return '';
  if (addr.length <= 13) return addr;
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

const CHAIN_COLORS = {
  ethereum: { bg: 'rgba(99,102,241,0.15)', color: '#818cf8', label: 'Ethereum' },
  solana:   { bg: 'rgba(20,241,149,0.10)', color: '#14f195', label:   'Solana' },
};

export function WalletStatus({ compact = true }) {
  const { address, chain, walletType, isConnected, setDisconnected } = useWallet();
  const [copied, setCopied] = useState(false);

  if (!isConnected || !address) return null;

  const chainStyle = CHAIN_COLORS[chain] ?? CHAIN_COLORS.ethereum;
  const walletIcon = walletType === WALLET_TYPE.PHANTOM ? '👻' : '🦊';

  async function handleCopy() {
    await navigator.clipboard.writeText(address);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  async function handleDisconnect() {
    if (walletType === WALLET_TYPE.PHANTOM) {
      await disconnectPhantom().catch(() => {});
    }
    setDisconnected();
    window.dispatchEvent(new Event('auth:logout'));
  }

  return (
    <div className={`ws-root ${compact ? 'ws-compact' : 'ws-expanded'}`}>
      <span className="ws-wallet-icon">{walletIcon}</span>

      <span
        className="ws-chain-badge"
        style={{ background: chainStyle.bg, color: chainStyle.color }}
      >
        <Zap size={10} />
        {chainStyle.label}
      </span>

      <span className="ws-address">{shorten(address)}</span>

      <button
        className="ws-icon-btn"
        onClick={handleCopy}
        title={copied ? 'Copied!' : 'Copy address'}
      >
        {copied ? <Check size={12} /> : <Copy size={12} />}
      </button>

      <button
        className="ws-icon-btn ws-icon-btn--danger"
        onClick={handleDisconnect}
        title="Disconnect wallet"
      >
        <LogOut size={12} />
      </button>

      <style>{statusStyles}</style>
    </div>
  );
}

const statusStyles = `
.ws-root {
  display: inline-flex; align-items: center; gap: 7px;
  padding: 6px 12px; border-radius: 999px;
  background: #161b27; border: 1px solid #1e2436;
  font-size: 13px;
}
.ws-compact { flex-wrap: nowrap; }
.ws-expanded { border-radius: 12px; padding: 10px 14px; }
.ws-wallet-icon { font-size: 15px; line-height: 1; }
.ws-chain-badge {
  display: inline-flex; align-items: center; gap: 3px;
  padding: 2px 8px; border-radius: 20px; font-size: 11px; font-weight: 600;
}
.ws-address { color: #c9d4e8; font-variant-numeric: tabular-nums; font-family: monospace; }
.ws-icon-btn {
  background: none; border: none; cursor: pointer;
  color: #5a6478; padding: 3px; line-height: 1; border-radius: 4px;
  display: inline-flex; transition: color 0.15s;
}
.ws-icon-btn:hover { color: #94a3b8; }
.ws-icon-btn--danger:hover { color: #f87171; }
`;
