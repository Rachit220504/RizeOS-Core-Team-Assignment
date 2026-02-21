/**
 * tokenStore.js — In-memory token storage
 *
 * Security model:
 *  - access_token: kept ONLY in memory (never localStorage / sessionStorage)
 *    → Not accessible to XSS
 *  - refresh_token: kept in sessionStorage
 *    → Survives page refresh but cleared on browser close
 *    → In production consider httpOnly cookie via backend Set-Cookie
 *
 * Trade-off: access_token is lost on page reload → auto-refresh from
 * sessionStorage refresh_token on app mount.
 */

const REFRESH_KEY = 'rize_rt';

let _accessToken = null;

export const tokenStore = {
  getAccessToken() {
    return _accessToken;
  },

  getRefreshToken() {
    return sessionStorage.getItem(REFRESH_KEY);
  },

  setTokens(accessToken, refreshToken) {
    _accessToken = accessToken;
    if (refreshToken) {
      sessionStorage.setItem(REFRESH_KEY, refreshToken);
    }
  },

  setAccessToken(accessToken) {
    _accessToken = accessToken;
  },

  clear() {
    _accessToken = null;
    sessionStorage.removeItem(REFRESH_KEY);
  },

  hasRefreshToken() {
    return !!sessionStorage.getItem(REFRESH_KEY);
  },
};
