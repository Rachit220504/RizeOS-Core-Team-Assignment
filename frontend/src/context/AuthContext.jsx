/**
 * AuthContext.jsx — Global authentication state
 *
 * Provides:
 *  - user, isAuthenticated, isLoading
 *  - login, register, logout
 *  - setAuthFromWallet (called after wallet sign-in)
 *  - Auto-refresh session on mount from sessionStorage refresh token
 */

import { createContext, useContext, useEffect, useReducer, useCallback } from 'react';
import authApi from '../api/auth.api.js';
import { tokenStore } from '../api/tokenStore.js';

// ── State shape ───────────────────────────────────────────────────────────────
const initialState = {
  user:            null,
  isAuthenticated: false,
  isLoading:       true,   // true while checking existing session on mount
};

function reducer(state, action) {
  switch (action.type) {
    case 'SET_USER':
      return { ...state, user: action.payload, isAuthenticated: true, isLoading: false };
    case 'CLEAR_USER':
      return { ...state, user: null, isAuthenticated: false, isLoading: false };
    case 'SET_LOADING':
      return { ...state, isLoading: action.payload };
    default:
      return state;
  }
}

// ── Context ────────────────────────────────────────────────────────────────────
const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [state, dispatch] = useReducer(reducer, initialState);

  // ── Restore session on mount ─────────────────────────────────────────────
  useEffect(() => {
    async function restoreSession() {
      if (!tokenStore.hasRefreshToken()) {
        dispatch({ type: 'CLEAR_USER' });
        return;
      }

      try {
        // Exchange saved refresh token for a fresh access token
        const refreshToken = tokenStore.getRefreshToken();
        const tokens = await authApi.refresh(refreshToken);
        tokenStore.setTokens(tokens.access_token, tokens.refresh_token);

        // Fetch user profile with the new access token
        const { data } = await import('../api/auth.api.js').then(m =>
          m.client.get('/users/me')
        );
        dispatch({ type: 'SET_USER', payload: data.data });
      } catch {
        tokenStore.clear();
        dispatch({ type: 'CLEAR_USER' });
      }
    }

    restoreSession();

    // Listen for forced logout (e.g. token rotation violation)
    window.addEventListener('auth:logout', handleForceLogout);
    return () => window.removeEventListener('auth:logout', handleForceLogout);
  }, []);

  function handleForceLogout() {
    tokenStore.clear();
    dispatch({ type: 'CLEAR_USER' });
  }

  // ── Auth actions ─────────────────────────────────────────────────────────
  const login = useCallback(async ({ email, password }) => {
    const result = await authApi.login({ email, password });
    tokenStore.setTokens(result.access_token, result.refresh_token);
    dispatch({ type: 'SET_USER', payload: result.user });
    return result;
  }, []);

  const register = useCallback(async (data) => {
    const result = await authApi.register(data);
    tokenStore.setTokens(result.access_token, result.refresh_token);
    dispatch({ type: 'SET_USER', payload: result.user });
    return result;
  }, []);

  /**
   * Called after a successful wallet sign-in to hydrate auth state.
   */
  const setAuthFromWallet = useCallback((result) => {
    tokenStore.setTokens(result.access_token, result.refresh_token);
    dispatch({ type: 'SET_USER', payload: result.user });
  }, []);

  const logout = useCallback(async () => {
    try {
      await authApi.logout();
    } catch {
      // Best-effort
    } finally {
      tokenStore.clear();
      dispatch({ type: 'CLEAR_USER' });
    }
  }, []);

  const value = {
    ...state,
    login,
    register,
    logout,
    setAuthFromWallet,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
