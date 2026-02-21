/**
 * WalletModal.jsx — Wallet picker + connection progress modal
 *
 * Props:
 *  isOpen        {boolean}
 *  onClose       {() => void}
 *  mode          {'signin' | 'link'}  — whether to sign in or link to existing account
 */

import { useEffect } from 'react';
import {
  X, Wallet, CheckCircle, AlertTriangle, Loader2, ExternalLink,
} from 'lucide-react';
import { useWalletAuth } from '../../hooks/useWalletAuth.js';
import { WALLET_TYPE } from '../../services/web3/walletAuth.js';

const WALLETS = [
  {
    id:    WALLET_TYPE.METAMASK,
    name:  'MetaMask',
    chain: 'Ethereum',
    icon:  '🦊',
    installUrl: 'https://metamask.io/download/',
  },
  {
    id:    WALLET_TYPE.PHANTOM,
    name:  'Phantom',
    chain: 'Solana',
    icon:  '👻',
    installUrl: 'https://phantom.app/',
  },
];

const STEP_LABELS = {
  connecting: 'Connecting to wallet…',
  nonce:      'Fetching challenge from server…',
  signing:    'Waiting for your signature…',
  verifying:  'Verifying signature on server…',
  done:       'Success!',
};

export function WalletModal({ isOpen, onClose, mode = 'signin' }) {
  const {
    availableWallets, step, error, loading,
    signInWithWallet, linkWallet, resetState,
  } = useWalletAuth();

  // Close on Escape key
  useEffect(() => {
    if (!isOpen) return;
    const handler = (e) => { if (e.key === 'Escape') handleClose(); };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [isOpen]);

  function handleClose() {
    resetState();
    onClose();
  }

  async function handleWalletSelect(walletId) {
    if (loading) return;
    try {
      if (mode === 'link') {
        await linkWallet(walletId);
      } else {
        await signInWithWallet(walletId);
      }
      // Small delay so user sees "done" state before modal closes
      setTimeout(handleClose, 800);
    } catch {
      // Error state is managed by useWalletAuth
    }
  }

  if (!isOpen) return null;

  return (
    <div
      className="modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Connect Wallet"
      onClick={(e) => e.target === e.currentTarget && handleClose()}
    >
      <div className="modal-panel">
        {/* Header */}
        <div className="modal-header">
          <div className="modal-title">
            <Wallet size={20} />
            <span>{mode === 'link' ? 'Link Wallet' : 'Connect Wallet'}</span>
          </div>
          <button className="modal-close" onClick={handleClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <div className="modal-body">
          {step && step !== 'done' && (
            <div className="step-indicator">
              <Loader2 size={18} className="spin" />
              <span>{STEP_LABELS[step] || step}</span>
            </div>
          )}

          {step === 'done' && (
            <div className="step-indicator step-success">
              <CheckCircle size={18} />
              <span>Wallet connected!</span>
            </div>
          )}

          {error && (
            <div className="step-indicator step-error">
              <AlertTriangle size={16} />
              <span>{error}</span>
            </div>
          )}

          {!loading && !step && (
            <>
              <p className="modal-subtitle">
                {mode === 'link'
                  ? 'Link a wallet to your account for Web3 features.'
                  : 'Choose your wallet to sign in securely.'}
              </p>

              <div className="wallet-list">
                {WALLETS.map((w) => {
                  const available = availableWallets[w.id];
                  return (
                    <button
                      key={w.id}
                      className={`wallet-card ${!available ? 'wallet-card--disabled' : ''}`}
                      onClick={() => available ? handleWalletSelect(w.id) : null}
                      disabled={!available}
                      title={!available ? `Install ${w.name} to continue` : `Connect ${w.name}`}
                    >
                      <span className="wallet-icon">{w.icon}</span>
                      <div className="wallet-info">
                        <span className="wallet-name">{w.name}</span>
                        <span className="wallet-chain">{w.chain}</span>
                      </div>
                      {available ? (
                        <span className="wallet-status wallet-status--ready">Ready</span>
                      ) : (
                        <a
                          href={w.installUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="wallet-status wallet-status--install"
                          onClick={(e) => e.stopPropagation()}
                        >
                          Install <ExternalLink size={11} />
                        </a>
                      )}
                    </button>
                  );
                })}
              </div>

              <p className="modal-footer-note">
                By connecting, you agree to sign a one-time challenge message.
                No gas fees.
              </p>
            </>
          )}
        </div>
      </div>

      <style>{modalStyles}</style>
    </div>
  );
}

const modalStyles = `
.modal-overlay {
  position: fixed; inset: 0; z-index: 1000;
  background: rgba(0,0,0,0.55); backdrop-filter: blur(4px);
  display: flex; align-items: center; justify-content: center;
}
.modal-panel {
  background: #0f1117; border: 1px solid #1e2436;
  border-radius: 16px; width: 100%; max-width: 420px;
  padding: 0; overflow: hidden; box-shadow: 0 24px 64px rgba(0,0,0,0.5);
}
.modal-header {
  display: flex; align-items: center; justify-content: space-between;
  padding: 18px 20px; border-bottom: 1px solid #1e2436;
}
.modal-title {
  display: flex; align-items: center; gap: 8px;
  font-weight: 600; font-size: 15px; color: #f0f2f5;
}
.modal-close {
  background: none; border: none; cursor: pointer;
  color: #8a94a6; padding: 4px; line-height: 1;
  border-radius: 6px; transition: color 0.2s;
}
.modal-close:hover { color: #f0f2f5; }
.modal-body { padding: 20px; }
.modal-subtitle { color: #8a94a6; font-size: 14px; margin: 0 0 16px; }
.wallet-list { display: flex; flex-direction: column; gap: 10px; }
.wallet-card {
  display: flex; align-items: center; gap: 12px;
  padding: 14px 16px; border-radius: 12px;
  background: #161b27; border: 1px solid #1e2436;
  cursor: pointer; width: 100%; text-align: left;
  transition: border-color 0.2s, background 0.2s;
}
.wallet-card:not(.wallet-card--disabled):hover {
  border-color: #3b82f6; background: #1a2236;
}
.wallet-card--disabled { opacity: 0.55; cursor: default; }
.wallet-icon { font-size: 28px; line-height: 1; }
.wallet-info { flex: 1; display: flex; flex-direction: column; gap: 2px; }
.wallet-name { font-weight: 600; font-size: 14px; color: #e2e8f0; }
.wallet-chain { font-size: 12px; color: #8a94a6; }
.wallet-status {
  font-size: 12px; padding: 3px 10px; border-radius: 20px;
  font-weight: 500;
}
.wallet-status--ready {
  background: rgba(34,197,94,0.12); color: #22c55e;
}
.wallet-status--install {
  background: rgba(59,130,246,0.12); color: #3b82f6;
  display: flex; align-items: center; gap: 3px; text-decoration: none;
}
.wallet-status--install:hover { text-decoration: underline; }
.step-indicator {
  display: flex; align-items: center; gap: 8px;
  padding: 12px 14px; border-radius: 10px;
  background: rgba(59,130,246,0.08); border: 1px solid rgba(59,130,246,0.2);
  color: #7dd3fc; font-size: 14px; margin-bottom: 12px;
}
.step-success {
  background: rgba(34,197,94,0.08); border-color: rgba(34,197,94,0.2);
  color: #4ade80;
}
.step-error {
  background: rgba(239,68,68,0.08); border-color: rgba(239,68,68,0.2);
  color: #f87171;
}
.spin { animation: spin 1s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
.modal-footer-note {
  margin-top: 16px; font-size: 12px; color: #5a6478; text-align: center;
}
`;
