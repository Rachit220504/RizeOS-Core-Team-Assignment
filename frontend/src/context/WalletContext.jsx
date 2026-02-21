/**
 * WalletContext.jsx — Wallet connection state (separate from auth)
 *
 * Tracks:
 *  - Connected wallet address
 *  - Wallet type (metamask | phantom)
 *  - Chain (ethereum | solana)
 *  - Connection status
 *  - Listens to MetaMask / Phantom change events
 */

import {
  createContext, useContext, useEffect, useReducer, useCallback, useRef,
} from 'react';
import {
  subscribeToMetaMask,
  getConnectedAccounts,
  isMetaMaskInstalled,
} from '../services/web3/ethereum.js';
import {
  subscribeToPhantom,
  getPhantomPublicKey,
  isPhantomInstalled,
  connectPhantom,
} from '../services/web3/solana.js';
import { WALLET_TYPE, CHAIN } from '../services/web3/walletAuth.js';

const initialState = {
  address:    null,
  walletType: null,  // WALLET_TYPE.METAMASK | WALLET_TYPE.PHANTOM
  chain:      null,
  chainId:    null,
  isConnected: false,
};

function reducer(state, action) {
  switch (action.type) {
    case 'CONNECTED':
      return { ...state, ...action.payload, isConnected: true };
    case 'DISCONNECTED':
      return { ...initialState };
    case 'CHAIN_CHANGED':
      return { ...state, chainId: action.payload };
    case 'ACCOUNT_CHANGED':
      return action.payload
        ? { ...state, address: action.payload }
        : initialState;
    default:
      return state;
  }
}

const WalletContext = createContext(null);

export function WalletProvider({ children }) {
  const [state, dispatch] = useReducer(reducer, initialState);
  const cleanupRef = useRef([]);

  // ── On mount: silently restore MetaMask + Phantom connections ────────────
  useEffect(() => {
    async function restore() {
      // MetaMask — check existing permissions (no prompt)
      if (isMetaMaskInstalled()) {
        const accounts = await getConnectedAccounts();
        if (accounts[0]) {
          dispatch({
            type: 'CONNECTED',
            payload: {
              address:    accounts[0],
              walletType: WALLET_TYPE.METAMASK,
              chain:      CHAIN.ETHEREUM,
            },
          });
        }
      }

      // Phantom — reconnect silently if trusted
      if (isPhantomInstalled()) {
        try {
          const pk = getPhantomPublicKey();
          if (pk) {
            dispatch({
              type: 'CONNECTED',
              payload: { address: pk, walletType: WALLET_TYPE.PHANTOM, chain: CHAIN.SOLANA },
            });
          }
        } catch {
          // Not trusted / not connected — ignore
        }
      }
    }

    restore();
  }, []);

  // ── Subscribe to MetaMask events ─────────────────────────────────────────
  useEffect(() => {
    const unsubEth = subscribeToMetaMask({
      onAccountsChanged: (accounts) => {
        if (state.walletType !== WALLET_TYPE.METAMASK) return;
        dispatch({ type: 'ACCOUNT_CHANGED', payload: accounts[0] || null });
        if (!accounts[0]) window.dispatchEvent(new Event('auth:logout'));
      },
      onChainChanged: (chainId) => {
        dispatch({ type: 'CHAIN_CHANGED', payload: chainId });
      },
      onDisconnect: () => {
        if (state.walletType === WALLET_TYPE.METAMASK) {
          dispatch({ type: 'DISCONNECTED' });
          window.dispatchEvent(new Event('auth:logout'));
        }
      },
    });
    cleanupRef.current.push(unsubEth);
    return unsubEth;
  }, [state.walletType]);

  // ── Subscribe to Phantom events ───────────────────────────────────────────
  useEffect(() => {
    const unsubSol = subscribeToPhantom({
      onDisconnect: () => {
        if (state.walletType === WALLET_TYPE.PHANTOM) {
          dispatch({ type: 'DISCONNECTED' });
          window.dispatchEvent(new Event('auth:logout'));
        }
      },
      onAccountChanged: (publicKey) => {
        if (state.walletType !== WALLET_TYPE.PHANTOM) return;
        dispatch({ type: 'ACCOUNT_CHANGED', payload: publicKey });
        if (!publicKey) window.dispatchEvent(new Event('auth:logout'));
      },
    });
    cleanupRef.current.push(unsubSol);
    return unsubSol;
  }, [state.walletType]);

  const setConnected = useCallback(({ address, walletType, chain }) => {
    dispatch({ type: 'CONNECTED', payload: { address, walletType, chain } });
  }, []);

  const setDisconnected = useCallback(() => {
    dispatch({ type: 'DISCONNECTED' });
  }, []);

  return (
    <WalletContext.Provider value={{ ...state, setConnected, setDisconnected }}>
      {children}
    </WalletContext.Provider>
  );
}

export function useWallet() {
  const ctx = useContext(WalletContext);
  if (!ctx) throw new Error('useWallet must be used inside <WalletProvider>');
  return ctx;
}
