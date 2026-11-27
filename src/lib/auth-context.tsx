import { createContext, useContext, useState, useEffect, useCallback, type ReactNode } from "react";

export const TOKEN_KEY = "jastip_anggun_auth_token";
const USER_KEY = "jastip_anggun_auth_user";

export type UserRole = "OWNER" | "ADMIN";

export interface AdminUser {
  email: string;
  name: string;
  role: UserRole;
}

interface AuthContextType {
  user: AdminUser | null;
  isAuthenticated: boolean;
  isOwner: boolean;
  isLoading: boolean;
  login: (email: string, password: string) => Promise<{ success: boolean; error?: string }>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextType | null>(null);

function normalizeRole(role: unknown): UserRole {
  return String(role ?? "").toUpperCase() === "OWNER" ? "OWNER" : "ADMIN";
}

function normalizeUser(raw: unknown): AdminUser | null {
  if (!raw || typeof raw !== "object") return null;
  const candidate = raw as Record<string, unknown>;
  if (typeof candidate.email !== "string" || !candidate.email.trim()) return null;
  return {
    email: candidate.email,
    name: typeof candidate.name === "string" && candidate.name.trim() ? candidate.name : "Admin",
    role: normalizeRole(candidate.role),
  };
}

export function getAuthToken(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AdminUser | null>(() => {
    if (typeof window !== "undefined") {
      try {
        const cached = localStorage.getItem(USER_KEY);
        if (cached) return normalizeUser(JSON.parse(cached));
      } catch (e) {
        console.warn("Storage error", e);
      }
    }
    return null;
  });

  const [isLoading, setIsLoading] = useState<boolean>(true);

  // Validate session on mount
  useEffect(() => {
    if (typeof window === "undefined") return;

    const token = localStorage.getItem(TOKEN_KEY);
    if (!token) {
      setUser(null);
      setIsLoading(false);
      return;
    }

    fetch("/api/auth/me", {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        const verifiedUser = data?.authenticated ? normalizeUser(data?.user) : null;
        if (verifiedUser) {
          setUser(verifiedUser);
          localStorage.setItem(USER_KEY, JSON.stringify(verifiedUser));
        } else {
          setUser(null);
          localStorage.removeItem(TOKEN_KEY);
          localStorage.removeItem(USER_KEY);
        }
      })
      .catch(() => {
        // If network issue, keep cached user
      })
      .finally(() => {
        setIsLoading(false);
      });
  }, []);

  const login = useCallback(
    async (email: string, password: string): Promise<{ success: boolean; error?: string }> => {
      try {
        const res = await fetch("/api/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, password }),
        });

        const data = await res.json();
        const verifiedUser = normalizeUser(data?.user);
        if (res.ok && data?.success && data?.token && verifiedUser) {
          localStorage.setItem(TOKEN_KEY, data.token);
          localStorage.setItem(USER_KEY, JSON.stringify(verifiedUser));
          setUser(verifiedUser);
          return { success: true };
        }

        return {
          success: false,
          error: data?.error || "Email atau kata sandi tidak sesuai.",
        };
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : "Terjadi kesalahan koneksi";
        return { success: false, error: msg };
      }
    },
    [],
  );

  const logout = useCallback(() => {
    if (typeof window !== "undefined") {
      const token = localStorage.getItem(TOKEN_KEY);
      if (token) {
        fetch("/api/auth/logout", {
          method: "POST",
          headers: { Authorization: `Bearer ${token}` },
        }).catch(() => {});
      }
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(USER_KEY);
    }
    setUser(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        isAuthenticated: !!user,
        isOwner: user?.role === "OWNER",
        isLoading,
        login,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return ctx;
}
