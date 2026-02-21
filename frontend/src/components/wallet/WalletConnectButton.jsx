/**
 * WalletConnectButton.jsx — Opens the WalletModal
 *
 * Props:
 *  mode      {'signin' | 'link'}
 *  className {string}
 *  label     {string}    — override button text when disconnected
 */

import { useState } from 'react';
import { Wallet } from 'lucide-react';
import { WalletModal } from './WalletModal.jsx';
import { useWallet } from '../../context/WalletContext.jsx';

function shortenAddress(addr) {
  if (!addr) return '';
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

export function WalletConnectButton({
  mode = 'signin',
  className = '',
  label = 'Connect Wallet',
}) {
  const [open, setOpen] = useState(false);
  const { address, isConnected, walletType } = useWallet();

  return (
    <>
      <button
        className={`wcb-btn ${isConnected ? 'wcb-btn--connected' : ''} ${className}`}
        onClick={() => setOpen(true)}
        title={isConnected ? `${walletType} · ${address}` : 'Connect a Web3 wallet'}
      >
        <Wallet size={15} />
        <span>
          {isConnected ? shortenAddress(address) : label}
        </span>
        {isConnected && <span className="wcb-dot" />}
      </button>

      <WalletModal isOpen={open} onClose={() => setOpen(false)} mode={mode} />

      <style>{btnStyles}</style>
    </>
  );
}

const btnStyles = `
.wcb-btn {
  display: inline-flex; align-items: center; gap: 7px;
  padding: 9px 16px; border-radius: 10px; font-size: 14px; font-weight: 500;
  background: #1a2236; border: 1px solid #2a3350;
  color: #c9d4e8; cursor: pointer; transition: all 0.2s;
}
.wcb-btn:hover { border-color: #3b82f6; color: #e2e8f0; }
.wcb-btn--connected { border-color: rgba(34,197,94,0.4); color: #4ade80; }
.wcb-btn--connected:hover { border-color: rgba(239,68,68,0.5); color: #f87171; }
.wcb-dot {
  width: 7px; height: 7px; border-radius: 50%;
  background: #22c55e; display: inline-block;
  box-shadow: 0 0 6px #22c55e;
}
`;
