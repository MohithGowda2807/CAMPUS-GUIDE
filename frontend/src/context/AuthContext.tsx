import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { campusApi, getStoredToken, setStoredToken } from '../services/api';
import type { UserProfile } from '../types/campus';

interface MfaPendingChallenge {
  challenge_name: 'SOFTWARE_TOKEN_MFA' | 'MFA_SETUP';
  session: string;
  email: string;
  secret_code?: string;
  otpauth_uri?: string;
}

interface AuthContextValue {
  user: UserProfile | null;
  loading: boolean;
  mfaChallenge: MfaPendingChallenge | null;
  login: (username: string, password: string) => Promise<UserProfile | null>;
  verifyMfa: (code: string) => Promise<UserProfile>;
  cancelMfa: () => void;
  logout: () => void;
  hasAnyRole: (...roles: string[]) => boolean;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [mfaChallenge, setMfaChallenge] = useState<MfaPendingChallenge | null>(null);

  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      setLoading(false);
      return;
    }
    campusApi
      .getMe()
      .then((profile) => setUser(profile))
      .catch(() => {
        setStoredToken(null);
        setUser(null);
      })
      .finally(() => setLoading(false));
  }, []);

  const login = useCallback(async (username: string, password: string) => {
    const res = await campusApi.login(username, password);
    if (res.status === 'MFA_REQUIRED') {
      setMfaChallenge({
        challenge_name: res.challenge_name,
        session: res.session,
        email: res.email,
        secret_code: res.secret_code,
        otpauth_uri: res.otpauth_uri,
      });
      return null;
    }
    setMfaChallenge(null);
    setStoredToken(res.access_token);
    setUser(res.user);
    return res.user;
  }, []);

  const verifyMfa = useCallback(
    async (code: string) => {
      if (!mfaChallenge) {
        throw new Error('No active Authenticator challenge session.');
      }
      const res = await campusApi.verifyMfaChallenge(mfaChallenge.session, code);
      setMfaChallenge(null);
      setStoredToken(res.access_token);
      setUser(res.user);
      return res.user;
    },
    [mfaChallenge]
  );

  const cancelMfa = useCallback(() => {
    setMfaChallenge(null);
  }, []);

  const logout = useCallback(() => {
    void campusApi.logout();
    setMfaChallenge(null);
    setStoredToken(null);
    setUser(null);
  }, []);

  const hasAnyRole = useCallback(
    (...roles: string[]) => {
      if (!user) return false;
      if (user.roles.includes('SYSTEM_ADMIN') || user.roles.includes('ADMIN')) return true;
      return roles.some((r) => user.roles.includes(r));
    },
    [user]
  );

  const value = useMemo(
    () => ({ user, loading, mfaChallenge, login, verifyMfa, cancelMfa, logout, hasAnyRole }),
    [user, loading, mfaChallenge, login, verifyMfa, cancelMfa, logout, hasAnyRole]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return ctx;
}
