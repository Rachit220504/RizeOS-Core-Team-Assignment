/**
 * useWalletAuth.js — Composite hook: wallet connection + auth
 *
 * Combines WalletContext (device-side wallet state) with AuthContext
 * (server-side user state) and the walletAuth service layer.
 */

import { useState, useCallback, useEffect } from 'react';
import { useAuth } from '../context/AuthContext.jsx';
import { useWallet } from '../context/WalletContext.jsx';
import {
  walletSignIn,
  linkWalletToAccount,
  detectAvailableWallets,
  WALLET_TYPE,
} from '../services/web3/walletAuth.js';

export function useWalletAuth() {
  const auth   = useAuth();
  const wallet = useWallet();

  const [availableWallets, setAvailableWallets] = useState({
    [WALLET_TYPE.METAMASK]: false,
    [WALLET_TYPE.PHANTOM]:  false,
  });
  const [step,    setStep]    = useState(null);  // 'connecting' | 'nonce' | 'signing' | 'verifying' | 'done'
  const [error,   setError]   = useState(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setAvailableWallets(detectAvailableWallets());
  }, []);

  /**
   * Full Web3 sign-in flow.
   * On success: updates AuthContext + WalletContext.
   *
   * @param {string} walletType - WALLET_TYPE.METAMASK | WALLET_TYPE.PHANTOM
   */
  const signInWithWallet = useCallback(async (walletType) => {
    setLoading(true);
    setError(null);
    setStep('connecting');

    try {
      const result = await walletSignIn(walletType, {
        onStep: (s) => setStep(s),
      });

      // Update auth context with server-returned tokens + user
      auth.setAuthFromWallet(result);

      // Update wallet context with device wallet info
      wallet.setConnected({
        address:    result.wallet_address,
        walletType,
        chain:      result.chain,
      });

      setStep('done');
      return result;
    } catch (err) {
      setError(err.message || 'Wallet sign-in failed');
      throw err;
    } finally {
      setLoading(false);
    }
  }, [auth, wallet]);

  /**
   * Link a wallet to an already-authenticated account.
   * Requires the user to already be logged in (email/password or another wallet).
   *
   * @param {string} walletType
   */
  const linkWallet = useCallback(async (walletType) => {
    if (!auth.isAuthenticated) {
      throw new Error('Must be logged in to link a wallet');
    }

    setLoading(true);
    setError(null);
    setStep('connecting');

    try {
      const result = await linkWalletToAccount(walletType, {
        onStep: (s) => setStep(s),
      });

      setStep('done');
      return result;
    } catch (err) {
      setError(err.message || 'Wallet linking failed');
      throw err;
    } finally {
      setLoading(false);
    }
  }, [auth.isAuthenticated]);

  const resetState = useCallback(() => {
    setStep(null);
    setError(null);
    setLoading(false);
  }, []);

  return {
    // Wallet device state (from WalletContext)
    walletAddress: wallet.address,
    walletType:    wallet.walletType,
    chain:         wallet.chain,
    isConnected:   wallet.isConnected,

    // Auth state (from AuthContext)
    user:            auth.user,
    isAuthenticated: auth.isAuthenticated,
    authLoading:     auth.loading,

    // This hook state
    availableWallets,
    step,
    error,
    loading,

    // Actions
    signInWithWallet,
    linkWallet,
    resetState,
  };
}
