'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';

const AuthContext = createContext(null);
const STORAGE_KEY = 'cineverse_user';
export const API_URL = process.env.NEXT_PUBLIC_API_URL;

// Read the expiry straight from the JWT so stale sessions are dropped even if
// the server never gets a chance to reject them.
function tokenExpiry(token) {
  try {
    const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    return payload.exp ? payload.exp * 1000 : null;
  } catch {
    return null;
  }
}

function isValidSession(user) {
  if (!user?.access_token) return false;
  const exp = tokenExpiry(user.access_token);
  return !exp || exp > Date.now();
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
      if (isValidSession(saved)) setUser(saved);
      else localStorage.removeItem(STORAGE_KEY);
    } catch {
      localStorage.removeItem(STORAGE_KEY);
    }
    setReady(true);
  }, []);

  const login = useCallback((userData) => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(userData));
    setUser(userData);
  }, []);

  // Merge profile changes without dropping the token
  const updateUser = useCallback((changes) => {
    setUser((prev) => {
      if (!prev) return prev;
      const next = { ...prev, ...changes };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      return next;
    });
  }, []);

  const logout = useCallback(() => {
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem('activeSessionId');
    setUser(null);
  }, []);

  // Auto-logout when the token expires
  useEffect(() => {
    if (!user?.access_token) return;
    const exp = tokenExpiry(user.access_token);
    if (!exp) return;
    const t = setTimeout(logout, Math.max(0, exp - Date.now()));
    return () => clearTimeout(t);
  }, [user?.access_token, logout]);

  // fetch wrapper: adds the token, logs out on 401
  const authFetch = useCallback(
    async (path, options = {}) => {
      const headers = { ...(options.headers || {}) };
      if (user?.access_token) headers.Authorization = `Bearer ${user.access_token}`;
      const res = await fetch(`${API_URL}${path}`, { ...options, headers });
      if (res.status === 401) logout();
      return res;
    },
    [user?.access_token, logout]
  );

  return (
    <AuthContext.Provider value={{ user, ready, login, logout, updateUser, authFetch }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}

export function sessionExpiresAt(user) {
  return user?.access_token ? tokenExpiry(user.access_token) : null;
}
