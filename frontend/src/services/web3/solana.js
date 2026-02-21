/**
 * solana.js — Phantom wallet integration
 *
 * Wraps window.solana (Phantom) with:
 *  - Connection + disconnection
 *  - Message signing (signMessage)
 *  - Base58 encoding of Uint8Array signatures
 *  - Account change listeners
 */

import bs58 from 'bs58';

/**
 * Get the Phantom provider, or null if not installed.
 */
export function getPhantomProvider() {
  if (typeof window === 'undefined') return null;

  // Phantom injects into window.solana
  if (window.solana?.isPhantom) return window.solana;

  // Multi-wallet: look in window.phantom
  if (window.phantom?.solana?.isPhantom) return window.phantom.solana;

  return null;
}

export function isPhantomInstalled() {
  return getPhantomProvider() !== null;
}

/**
 * Connect to Phantom. Prompts the user to approve on first connection;
 * silent on subsequent calls (onlyIfTrusted).
 *
 * @param {{ silent?: boolean }} options
 * @returns {string} public key (base58)
 */
export async function connectPhantom({ silent = false } = {}) {
  const provider = getPhantomProvider();
  if (!provider) {
    throw {
      code: 'NOT_INSTALLED',
      message: 'Phantom wallet is not installed. Visit https://phantom.app',
    };
  }

  try {
    const resp = await provider.connect({ onlyIfTrusted: silent });
    return resp.publicKey.toString();
  } catch (err) {
    if (err.code === 4001) {
      throw { code: 'REQUEST_REJECTED', message: 'Connection request rejected by user.' };
    }
    throw { code: 'CONNECT_ERROR', message: err.message || 'Failed to connect Phantom.', raw: err };
  }
}

/**
 * Disconnect from Phantom.
 */
export async function disconnectPhantom() {
  const provider = getPhantomProvider();
  if (!provider) return;
  try {
    await provider.disconnect();
  } catch {
    // Ignore disconnect errors
  }
}

/**
 * Get the currently connected public key, or null if not connected.
 */
export function getPhantomPublicKey() {
  const provider = getPhantomProvider();
  if (!provider?.publicKey) return null;
  return provider.publicKey.toString();
}

/**
 * Sign a message with Phantom using signMessage.
 * Phantom displays the UTF-8 string to the user.
 *
 * @param {string} message - plaintext message from the backend nonce endpoint
 * @returns {string} signature as base58 string (backend expects this)
 */
export async function signMessageSolana(message) {
  const provider = getPhantomProvider();
  if (!provider) {
    throw { code: 'NOT_INSTALLED', message: 'Phantom is not installed.' };
  }

  if (!provider.publicKey) {
    throw { code: 'NOT_CONNECTED', message: 'Phantom is not connected.' };
  }

  try {
    const encodedMessage = new TextEncoder().encode(message);

    // Phantom returns { signature: Uint8Array, publicKey: PublicKey }
    const { signature } = await provider.signMessage(encodedMessage, 'utf8');

    // Encode to base58 for API transmission
    return bs58.encode(signature);
  } catch (err) {
    if (err.code === 4001) {
      throw { code: 'REQUEST_REJECTED', message: 'Signing request rejected by user.' };
    }
    throw { code: 'SIGN_ERROR', message: err.message || 'Failed to sign message.', raw: err };
  }
}

/**
 * Subscribe to Phantom connection events.
 * Returns a cleanup function.
 */
export function subscribeToPhantom({ onConnect, onDisconnect, onAccountChanged } = {}) {
  const provider = getPhantomProvider();
  if (!provider) return () => {};

  const handleConnect = (publicKey) => {
    if (onConnect) onConnect(publicKey.toString());
  };

  const handleDisconnect = () => {
    if (onDisconnect) onDisconnect();
  };

  const handleAccountChanged = (publicKey) => {
    if (onAccountChanged) {
      onAccountChanged(publicKey ? publicKey.toString() : null);
    }
  };

  provider.on('connect',        handleConnect);
  provider.on('disconnect',     handleDisconnect);
  provider.on('accountChanged', handleAccountChanged);

  return () => {
    provider.off('connect',        handleConnect);
    provider.off('disconnect',     handleDisconnect);
    provider.off('accountChanged', handleAccountChanged);
  };
}
