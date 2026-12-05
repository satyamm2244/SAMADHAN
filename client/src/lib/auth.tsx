import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { IntegrationStatus, UserProfile, UserRole } from '@samadhan/shared';
import { api } from './api';

interface AuthContextValue {
  user: UserProfile | null;
  token: string | null;
  loading: boolean;
  integrationStatus: IntegrationStatus | null;
  login: (email: string, password: string) => Promise<void>;
  register: (payload: {
    email: string;
    password: string;
    fullName: string;
    organizationName: string;
    role?: UserRole;
    phone?: string;
  }) => Promise<void>;
  logout: () => void;
  refreshIntegrationStatus: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [token, setToken] = useState<string | null>(() =>
    localStorage.getItem('samadhan_token'),
  );
  const [user, setUser] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [integrationStatus, setIntegrationStatus] = useState<IntegrationStatus | null>(null);

  const refreshIntegrationStatus = useCallback(async () => {
    try {
      const status = await api.getIntegrationStatus();
      setIntegrationStatus(status);
    } catch {
      // Ignore if unauthenticated or offline
    }
  }, []);

  useEffect(() => {
    let active = true;
    async function hydrate() {
      if (!token) {
        if (active) setLoading(false);
        return;
      }
      try {
        const res = await api.me(token);
        if (active) {
          setUser(res.user);
        }
        await refreshIntegrationStatus();
      } catch {
        localStorage.removeItem('samadhan_token');
        if (active) {
          setToken(null);
          setUser(null);
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    void hydrate();
    return () => {
      active = false;
    };
  }, [token, refreshIntegrationStatus]);

  const login = useCallback(
    async (email: string, password: string) => {
      const res = await api.login(email, password);
      localStorage.setItem('samadhan_token', res.token);
      setToken(res.token);
      setUser(res.user);
      await refreshIntegrationStatus();
    },
    [refreshIntegrationStatus],
  );

  const register = useCallback(
    async (payload: {
      email: string;
      password: string;
      fullName: string;
      organizationName: string;
      role?: UserRole;
      phone?: string;
    }) => {
      const res = await api.register(payload);
      localStorage.setItem('samadhan_token', res.token);
      setToken(res.token);
      setUser(res.user);
      await refreshIntegrationStatus();
    },
    [refreshIntegrationStatus],
  );

  const logout = useCallback(() => {
    localStorage.removeItem('samadhan_token');
    setToken(null);
    setUser(null);
    setIntegrationStatus(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        loading,
        integrationStatus,
        login,
        register,
        logout,
        refreshIntegrationStatus,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
