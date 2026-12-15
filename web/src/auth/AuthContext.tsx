import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import {
  clearStoredSession,
  getStoredSession,
  login as apiLogin,
  register as apiRegister,
  setUnauthorizedHandler,
  storeSession,
  verifySession,
} from '../api/client';

interface AuthSession {
  token: string;
  email: string;
}

interface AuthContextValue {
  session: AuthSession | null;
  isCheckingSession: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, password: string) => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<AuthSession | null>(() => getStoredSession());
  const [isCheckingSession, setIsCheckingSession] = useState<boolean>(() => getStoredSession() !== null);

  const logout = useCallback(() => {
    clearStoredSession();
    setSession(null);
    setIsCheckingSession(false);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(logout);
    return () => {
      setUnauthorizedHandler(null);
    };
  }, [logout]);

  const token = session?.token ?? null;

  useEffect(() => {
    if (!token) {
      setIsCheckingSession(false);
      return;
    }

    let cancelled = false;
    verifySession()
      .then(() => {
        if (!cancelled) {
          setIsCheckingSession(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          clearStoredSession();
          setSession(null);
          setIsCheckingSession(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [token]);

  const login = useCallback(async (email: string, password: string) => {
    const result = await apiLogin(email, password);
    storeSession(result.token, result.user.email);
    setSession({ token: result.token, email: result.user.email });
  }, []);

  const register = useCallback(async (email: string, password: string) => {
    const result = await apiRegister(email, password);
    storeSession(result.token, result.user.email);
    setSession({ token: result.token, email: result.user.email });
  }, []);

  return (
    <AuthContext.Provider value={{ session, isCheckingSession, login, register, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return value;
}
