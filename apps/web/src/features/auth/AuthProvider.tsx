import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Hub } from 'aws-amplify/utils';
import { MeResponseSchema, type MeResponse } from '@delivery/shared';
import { ApiError, apiFetch, errorMessage, setTokenProvider, setUnauthorizedHandler } from '@/lib/api';
import { configureAuth, getAccessToken, logout as amplifyLogout, redirectErrorMessage } from '@/lib/auth';
import { loadRuntimeConfig, type RuntimeConfig } from '@/lib/config';
import { resetFileCookies } from '@/lib/files';
import { recordClientDiagnostic } from '@/lib/diagnostics';
import { AuthContext, type AuthContextValue, type AuthStatus } from './auth-context';

export const fetchMe = () => apiFetch('/me', { schema: MeResponseSchema });

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [me, setMeState] = useState<MeResponse | null>(null);
  const [config, setConfig] = useState<RuntimeConfig | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loginError, setLoginError] = useState<string | null>(null);

  const signOutLocally = useCallback(() => {
    setMeState(null);
    setStatus('signedOut');
    resetFileCookies();
  }, []);

  const refresh = useCallback(async (): Promise<MeResponse | null> => {
    let token: string | undefined;
    try {
      token = await getAccessToken();
    } catch (cause) {
      recordClientDiagnostic(cause, 'auth.token');
      setError(errorMessage(cause));
      setStatus('error');
      return null;
    }
    if (!token) { signOutLocally(); return null; }
    try {
      const profile = await fetchMe();
      setMeState(profile);
      setStatus('signedIn');
      return profile;
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) { signOutLocally(); return null; }
      setError(errorMessage(cause));
      setStatus('error');
      return null;
    }
  }, [signOutLocally]);

  useEffect(() => {
    let active = true;
    setTokenProvider(getAccessToken);
    setUnauthorizedHandler(signOutLocally);
    loadRuntimeConfig()
      .catch((cause: unknown) => {
        if (!active) return null;
        recordClientDiagnostic(cause, 'auth.config.retry');
        return loadRuntimeConfig();
      })
      .then((loaded) => {
        if (!active || !loaded) return;
        configureAuth(loaded);
        setConfig(loaded);
        void refresh();
      })
      .catch((cause: unknown) => {
        if (!active) return;
        recordClientDiagnostic(cause, 'auth.bootstrap');
        setError(errorMessage(cause));
        setStatus('error');
      });
    const stopListening = Hub.listen('auth', ({ payload }) => {
      if (payload.event === 'signInWithRedirect') { setLoginError(null); void refresh(); }
      if (payload.event === 'signInWithRedirect_failure') setLoginError(redirectErrorMessage(payload.data?.error));
      if (payload.event === 'tokenRefresh_failure' || payload.event === 'signedOut') signOutLocally();
    });
    return () => {
      active = false;
      stopListening();
      setTokenProvider(undefined);
      setUnauthorizedHandler(undefined);
    };
  }, [refresh, signOutLocally]);

  const logout = useCallback(async () => {
    try { await amplifyLogout(); } finally { signOutLocally(); }
  }, [signOutLocally]);

  const value = useMemo<AuthContextValue>(() => ({
    status, me, config, error, loginError, refresh, logout,
    setMe: (profile) => { setMeState(profile); setStatus('signedIn'); },
  }), [status, me, config, error, loginError, refresh, logout]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
