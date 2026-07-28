import { createContext, useContext, useEffect, useState, ReactNode } from 'react';
import { authApi } from '../api/client';

interface Company {
  id: string;
  name: string;
  primaryColor?: string;
  accentColor?: string;
  logoUrl?: string | null;
}

interface User {
  id: string;
  name: string;
  email: string;
  role: string;
  company: Company;
}

interface AuthContextType {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextType | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
  const token = localStorage.getItem('tekhaccounts_token');
  if (!token) { setLoading(false); return; }
  authApi.me()
    .then((u) => setUser(u as User))
    .catch(() => localStorage.removeItem('tekhaccounts_token'))
    .finally(() => setLoading(false));
  }, []);

  async function login(email: string, password: string) {
    const { token, user: u } = await authApi.login(email, password);
    localStorage.setItem('tekhaccounts_token', token);
    setUser(u as User);
  }

  function logout() {
    localStorage.removeItem('tekhaccounts_token');
    setUser(null);
  }

  return (
    <AuthContext.Provider value={{ user, loading, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth outside provider');
  return ctx;
}
