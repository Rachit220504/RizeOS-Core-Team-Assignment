import { Routes, Route, Navigate, Outlet } from 'react-router-dom';
import { useAuth } from './context/AuthContext.jsx';
import { WalletConnectButton } from './components/wallet/WalletConnectButton.jsx';
import { WalletStatus } from './components/wallet/WalletStatus.jsx';

/* ── Lazy-loadable pages (add real pages here) ── */
function HomePage() {
  const { user, isAuthenticated, logout } = useAuth();
  return (
    <div style={pageStyle}>
      <header style={headerStyle}>
        <span style={{ fontWeight: 700, fontSize: 18, color: '#e2e8f0' }}>RizeOS</span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <WalletStatus />
          {isAuthenticated ? (
            <button style={btnStyle} onClick={logout}>Sign out</button>
          ) : (
            <WalletConnectButton mode="signin" />
          )}
        </div>
      </header>

      <main style={{ padding: '60px 24px', maxWidth: 640, margin: '0 auto', textAlign: 'center' }}>
        <h1 style={{ color: '#f0f2f5', marginBottom: 12 }}>
          AI + Web3 Career Platform
        </h1>
        {isAuthenticated ? (
          <p style={{ color: '#8a94a6' }}>
            Welcome back, <strong style={{ color: '#e2e8f0' }}>{user?.name || user?.email}</strong>
          </p>
        ) : (
          <p style={{ color: '#8a94a6' }}>
            Connect your wallet or sign in to get started.
          </p>
        )}
      </main>
    </div>
  );
}

/** Guard: redirects unauthenticated users to / */
function ProtectedRoute() {
  const { isAuthenticated, loading } = useAuth();
  if (loading) return <div style={loadingStyle}>Loading…</div>;
  return isAuthenticated ? <Outlet /> : <Navigate to="/" replace />;
}

/** Guard: redirects authenticated users away from auth pages */
function PublicOnlyRoute() {
  const { isAuthenticated, loading } = useAuth();
  if (loading) return <div style={loadingStyle}>Loading…</div>;
  return isAuthenticated ? <Navigate to="/dashboard" replace /> : <Outlet />;
}

export default function App() {
  return (
    <Routes>
      {/* Public */}
      <Route path="/"        element={<HomePage />} />

      {/* Auth-only routes — add children as pages are built */}
      <Route element={<ProtectedRoute />}>
        <Route path="/dashboard" element={<div style={pageStyle}><p style={{ color:'#8a94a6', padding:40 }}>Dashboard — coming soon</p></div>} />
        <Route path="/profile"   element={<div style={pageStyle}><p style={{ color:'#8a94a6', padding:40 }}>Profile — coming soon</p></div>} />
        <Route path="/jobs"      element={<div style={pageStyle}><p style={{ color:'#8a94a6', padding:40 }}>Jobs — coming soon</p></div>} />
        <Route path="/ai"        element={<div style={pageStyle}><p style={{ color:'#8a94a6', padding:40 }}>AI Tools — coming soon</p></div>} />
      </Route>

      {/* Catch-all */}
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

const pageStyle   = { minHeight: '100vh', background: '#080c14', fontFamily: 'system-ui,sans-serif' };
const headerStyle = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 24px', borderBottom: '1px solid #1e2436' };
const btnStyle    = { background: '#1a2236', border: '1px solid #2a3350', color: '#c9d4e8', padding: '8px 16px', borderRadius: 9, cursor: 'pointer', fontSize: 14 };
const loadingStyle = { display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100vh', color: '#5a6478', background: '#080c14' };
