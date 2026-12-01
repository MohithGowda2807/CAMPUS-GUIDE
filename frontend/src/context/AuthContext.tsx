import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  campusApi,
  getStoredSsoToken,
  getStoredToken,
  setStoredSsoToken,
  setStoredToken,
  type GoogleSsoProfile,
} from '../services/api';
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
  ssoUser: GoogleSsoProfile | null;
  /** True ONLY when signed in with a verified @rvce.edu.in account (Google SSO or Staff Portal) */
  hasRvceInternalAccess: boolean;
  loading: boolean;
  mfaChallenge: MfaPendingChallenge | null;
  login: (username: string, password: string) => Promise<UserProfile | null>;
  verifyMfa: (code: string) => Promise<UserProfile>;
  cancelMfa: () => void;
  signInWithGoogleIdToken: (idToken: string) => Promise<GoogleSsoProfile>;
  signInWithStagingEmail: (email: string, name?: string) => Promise<GoogleSsoProfile>;
  logoutGoogleSso: () => void;
  logout: () => void;
  hasAnyRole: (...roles: string[]) => boolean;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [ssoUser, setSsoUser] = useState<GoogleSsoProfile | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [mfaChallenge, setMfaChallenge] = useState<MfaPendingChallenge | null>(null);

  useEffect(() => {
    const staffToken = getStoredToken();
    const ssoToken = getStoredSsoToken();

    const tasks: Promise<unknown>[] = [];

    if (staffToken) {
      tasks.push(
        campusApi
          .getMe()
          .then((profile) => setUser(profile))
          .catch(() => {
            setStoredToken(null);
            setUser(null);
          })
      );
    }

    if (ssoToken) {
      tasks.push(
        campusApi
          .getGoogleSsoMe()
          .then((profile) => setSsoUser(profile))
          .catch(() => {
            setStoredSsoToken(null);
            setSsoUser(null);
          })
      );
    }

    if (tasks.length === 0) {
      setLoading(false);
    } else {
      Promise.allSettled(tasks).finally(() => setLoading(false));
    }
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

  const signInWithGoogleIdToken = useCallback(async (idToken: string) => {
    const res = await campusApi.verifyGoogleSso({ id_token: idToken });
    setSsoUser(res.sso_user);
    return res.sso_user;
  }, []);

  const signInWithStagingEmail = useCallback(async (email: string, name?: string) => {
    const res = await campusApi.verifyGoogleSso({ email, name });
    setSsoUser(res.sso_user);
    return res.sso_user;
  }, []);

  const logoutGoogleSso = useCallback(() => {
    campusApi.logoutGoogleSso();
    setSsoUser(null);
  }, []);

  const logout = useCallback(() => {
    void campusApi.logout();
    campusApi.logoutGoogleSso();
    setMfaChallenge(null);
    setStoredToken(null);
    setUser(null);
    setSsoUser(null);
  }, []);

  const hasAnyRole = useCallback(
    (...roles: string[]) => {
      if (!user) return false;
      if (user.roles.includes('SYSTEM_ADMIN') || user.roles.includes('ADMIN')) return true;
      return roles.some((r) => user.roles.includes(r));
    },
    [user]
  );

  const hasRvceInternalAccess = Boolean(user || ssoUser?.is_rvce_member);

  const value = useMemo(
    () => ({
      user,
      ssoUser,
      hasRvceInternalAccess,
      loading,
      mfaChallenge,
      login,
      verifyMfa,
      cancelMfa,
      signInWithGoogleIdToken,
      signInWithStagingEmail,
      logoutGoogleSso,
      logout,
      hasAnyRole,
    }),
    [
      user,
      ssoUser,
      hasRvceInternalAccess,
      loading,
      mfaChallenge,
      login,
      verifyMfa,
      cancelMfa,
      signInWithGoogleIdToken,
      signInWithStagingEmail,
      logoutGoogleSso,
      logout,
      hasAnyRole,
    ]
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
