/**
 * auth.api.js — Axios API client for all auth endpoints
 *
 * Handles:
 *  - Base URL from env
 *  - Bearer token injection
 *  - Automatic access-token refresh on 401
 *  - Refresh token rotation (stored in memory)
 */

import axios from 'axios';
import { tokenStore } from './tokenStore.js';

const BASE_URL = import.meta.env.VITE_API_BASE_URL || '/api/v1';

const client = axios.create({
  baseURL: BASE_URL,
  timeout: 15_000,
  headers: { 'Content-Type': 'application/json' },
  withCredentials: true,  // Forward cookies
});

// ── Request interceptor: inject access token ──────────────────────────────
client.interceptors.request.use((config) => {
  const token = tokenStore.getAccessToken();
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

// ── Response interceptor: auto-refresh on 401 ─────────────────────────────
let isRefreshing = false;
let refreshQueue = [];

function processRefreshQueue(error, token = null) {
  refreshQueue.forEach(({ resolve, reject }) => {
    if (error) reject(error);
    else resolve(token);
  });
  refreshQueue = [];
}

client.interceptors.response.use(
  (res) => res,
  async (error) => {
    const originalRequest = error.config;

    if (
      error.response?.status === 401 &&
      !originalRequest._retried &&
      !originalRequest.url?.includes('/auth/refresh')
    ) {
      originalRequest._retried = true;

      if (isRefreshing) {
        return new Promise((resolve, reject) => {
          refreshQueue.push({ resolve, reject });
        }).then((newToken) => {
          originalRequest.headers.Authorization = `Bearer ${newToken}`;
          return client(originalRequest);
        });
      }

      isRefreshing = true;

      try {
        const refreshToken = tokenStore.getRefreshToken();
        if (!refreshToken) throw new Error('No refresh token');

        const { data } = await client.post('/auth/refresh', { refresh_token: refreshToken });
        const { access_token, refresh_token: newRefresh } = data.data;

        tokenStore.setTokens(access_token, newRefresh);
        processRefreshQueue(null, access_token);

        originalRequest.headers.Authorization = `Bearer ${access_token}`;
        return client(originalRequest);
      } catch (refreshError) {
        processRefreshQueue(refreshError);
        tokenStore.clear();
        window.dispatchEvent(new Event('auth:logout'));
        return Promise.reject(refreshError);
      } finally {
        isRefreshing = false;
      }
    }

    return Promise.reject(error);
  }
);

// ── Auth API Methods ──────────────────────────────────────────────────────────

const authApi = {
  register: async (data) => {
    const res = await client.post('/auth/register', data);
    return res.data.data;
  },

  login: async (data) => {
    const res = await client.post('/auth/login', data);
    return res.data.data;
  },

  /**
   * Fetch a structured sign message (EIP-4361) for the address.
   * Returns { message, nonce, issuedAt, expiresAt }
   */
  getNonce: async (address, chain = 'ethereum') => {
    const res = await client.get(`/auth/nonce/${address}`, { params: { chain } });
    return res.data.data;
  },

  /**
   * Submit wallet signature → receive JWT pair + user object.
   */
  walletLogin: async ({ wallet_address, signature, chain }) => {
    const res = await client.post('/auth/wallet', { wallet_address, signature, chain });
    return res.data.data;
  },

  /**
   * Authenticated: get a link-nonce to add a wallet to an existing account.
   */
  getLinkNonce: async (address, chain = 'ethereum') => {
    const res = await client.post('/auth/wallet/link/nonce', { address, chain });
    return res.data.data;
  },

  /**
   * Authenticated: submit the signature to permanently link the wallet.
   */
  linkWallet: async ({ wallet_address, signature, chain }) => {
    const res = await client.post('/auth/wallet/link', { wallet_address, signature, chain });
    return res.data.data;
  },

  refresh: async (refreshToken) => {
    const res = await client.post('/auth/refresh', { refresh_token: refreshToken });
    return res.data.data;
  },

  logout: async () => {
    await client.post('/auth/logout');
    tokenStore.clear();
  },
};

export default authApi;
export { client };
