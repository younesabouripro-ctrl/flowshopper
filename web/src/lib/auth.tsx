import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from 'react';
import { ApiError, postJson } from './api';
import { clearPersonalOfflineData } from './offline';
import { setTrackingUser } from './tracking';

export interface Account {
  id: string;
  role: 'villager' | 'staff';
  /** Équipe de Nook : le gérant voit tout le back-office, l'employé seulement « Ventes et stock ». */
  staffRole?: 'manager' | 'employee';
}

interface AuthState {
  /** undefined : on ne sait pas encore ; null : personne n'est connecté. */
  account: Account | null | undefined;
  login(id: string, pin: string): Promise<Account>;
  choosePin(id: string, pin: string, pinConfirm: string): Promise<Account>;
  signup(pin: string, pinConfirm: string): Promise<Account>;
  logout(): Promise<void>;
  /** Après l'effacement du compte : le serveur a déjà fermé la session. */
  forget(): void;
}

const AuthContext = createContext<AuthState | null>(null);

/** Garde en mémoire qui est connecté. Le jeton reste dans un cookie httpOnly : la page ne le voit jamais. */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [account, setAccount] = useState<Account | null | undefined>(undefined);

  const update = useCallback((next: Account | null) => {
    setAccount(next);
    setTrackingUser(next?.id ?? null);
  }, []);

  useEffect(() => {
    let alive = true;
    fetch('/api/auth/me', { headers: { Accept: 'application/json' } })
      .then(async (res) => (res.ok ? ((await res.json()).account as Account) : null))
      .catch(() => null) // serveur injoignable : on considère simplement que personne n'est connecté
      .then((me) => alive && update(me));
    return () => {
      alive = false;
    };
  }, [update]);

  const signedIn = (res: { account: Account }) => {
    update(res.account);
    return res.account;
  };

  const value: AuthState = {
    account,
    login: (id, pin) => postJson<{ account: Account }>('/api/auth/login', { id, pin }).then(signedIn),
    choosePin: (id, pin, pinConfirm) =>
      postJson<{ account: Account }>('/api/auth/choose-pin', { id, pin, pinConfirm }).then(signedIn),
    signup: (pin, pinConfirm) => postJson<{ account: Account }>('/api/auth/signup', { pin, pinConfirm }).then(signedIn),
    logout: async () => {
      // D'abord les données gardées sur l'appareil (même hors ligne, où la déconnexion du serveur échoue).
      clearPersonalOfflineData();
      try {
        await postJson('/api/auth/logout');
      } catch (err) {
        if (!(err instanceof ApiError)) throw err;
      }
      update(null);
    },
    forget: () => {
      clearPersonalOfflineData();
      update(null);
    },
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth doit être utilisé dans <AuthProvider>');
  return ctx;
}
