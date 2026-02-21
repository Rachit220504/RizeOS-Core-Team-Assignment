/**
 * ethereum.js — MetaMask / EIP-1193 wallet integration
 *
 * Wraps window.ethereum with:
 *  - Account + chain change listeners
 *  - EIP-4361 compatible message signing (personal_sign)
 *  - Network validation
 *  - Graceful error mapping
 */

const ETH_ERRORS = {
  4001: 'REQUEST_REJECTED',    // User rejected
  4100: 'UNAUTHORIZED',        // Not permitted
  4200: 'UNSUPPORTED_METHOD',
  4900: 'DISCONNECTED',
  4901: 'CHAIN_DISCONNECTED',
  '-32602': 'INVALID_PARAMS',
  '-32603': 'INTERNAL',
};

function mapEthError(err) {
  const code = ETH_ERRORS[String(err.code)] || 'UNKNOWN';
  return { code, message: err.message || 'Unknown wallet error', raw: err };
}

/**
 * Check if MetaMask (or any EIP-1193 provider) is installed.
 */
export function isMetaMaskInstalled() {
  return typeof window !== 'undefined' &&
    typeof window.ethereum !== 'undefined' &&
    (window.ethereum.isMetaMask === true || !!window.ethereum);
}

/**
 * Request account access. Returns the connected address (lowercase).
 * Throws a structured error if the user rejects.
 */
export async function connectMetaMask() {
  if (!isMetaMaskInstalled()) {
    throw { code: 'NOT_INSTALLED', message: 'MetaMask is not installed.' };
  }

  try {
    const accounts = await window.ethereum.request({
      method: 'eth_requestAccounts',
    });

    if (!accounts || accounts.length === 0) {
      throw { code: 'NO_ACCOUNTS', message: 'No accounts returned.' };
    }

    return accounts[0].toLowerCase();
  } catch (err) {
    throw mapEthError(err);
  }
}

/**
 * Get accounts that are already connected (no prompt).
 */
export async function getConnectedAccounts() {
  if (!isMetaMaskInstalled()) return [];
  try {
    const accounts = await window.ethereum.request({ method: 'eth_accounts' });
    return (accounts || []).map((a) => a.toLowerCase());
  } catch {
    return [];
  }
}

/**
 * Get the current chain ID (decimal number, e.g. 1 for mainnet).
 */
export async function getChainId() {
  if (!isMetaMaskInstalled()) return null;
  try {
    const hex = await window.ethereum.request({ method: 'eth_chainId' });
    return parseInt(hex, 16);
  } catch {
    return null;
  }
}

/**
 * Sign a message using personal_sign (EIP-191 prefix applied by wallet).
 * MetaMask will show the plaintext message to the user.
 *
 * @param {string} address - signer address
 * @param {string} message - the sign message returned by the backend nonce endpoint
 * @returns {string} hex signature
 */
export async function signMessageEthereum(address, message) {
  if (!isMetaMaskInstalled()) {
    throw { code: 'NOT_INSTALLED', message: 'MetaMask is not installed.' };
  }

  try {
    const signature = await window.ethereum.request({
      method: 'personal_sign',
      params: [message, address],
    });
    return signature;
  } catch (err) {
    throw mapEthError(err);
  }
}

/**
 * Subscribe to MetaMask account and chain changes.
 * Returns a cleanup function.
 *
 * @param {{ onAccountsChanged, onChainChanged, onDisconnect }} handlers
 */
export function subscribeToMetaMask({ onAccountsChanged, onChainChanged, onDisconnect } = {}) {
  if (!isMetaMaskInstalled()) return () => {};

  const handleAccounts = (accounts) => {
    if (onAccountsChanged) {
      onAccountsChanged(accounts.map((a) => a.toLowerCase()));
    }
  };

  const handleChain = (chainIdHex) => {
    if (onChainChanged) onChainChanged(parseInt(chainIdHex, 16));
  };

  const handleDisconnect = (err) => {
    if (onDisconnect) onDisconnect(err);
  };

  window.ethereum.on('accountsChanged', handleAccounts);
  window.ethereum.on('chainChanged', handleChain);
  window.ethereum.on('disconnect', handleDisconnect);

  // Cleanup
  return () => {
    window.ethereum.removeListener('accountsChanged', handleAccounts);
    window.ethereum.removeListener('chainChanged', handleChain);
    window.ethereum.removeListener('disconnect', handleDisconnect);
  };
}

/**
 * Request a network switch. chainId is a decimal integer (e.g. 1 or 137).
 */
export async function switchChain(chainId) {
  if (!isMetaMaskInstalled()) return;
  try {
    await window.ethereum.request({
      method: 'wallet_switchEthereumChain',
      params: [{ chainId: `0x${chainId.toString(16)}` }],
    });
  } catch (err) {
    throw mapEthError(err);
  }
}
