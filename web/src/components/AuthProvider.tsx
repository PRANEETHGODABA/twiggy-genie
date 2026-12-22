"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import {
  clearStoredAuth,
  getProfile,
  getStoredEmail,
  getStoredName,
  getStoredToken,
  setStoredAuth,
} from "@/lib/api";
import type { Profile } from "@/lib/types";

interface AuthContextValue {
  token: string | null;
  email: string | null;
  fullName: string | null;
  profile: Profile | null;
  hydrated: boolean;
  theme: "light" | "dark";
  toggleTheme: () => void;
  setSession: (token: string, email: string, fullName?: string, profile?: Profile) => void;
  setProfile: (profile: Profile | null) => void;
  refreshProfile: () => Promise<Profile | null>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const THEME_KEY = "twiggy_genie_theme";

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(null);
  const [email, setEmail] = useState<string | null>(null);
  const [fullName, setFullName] = useState<string | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const [theme, setTheme] = useState<"light" | "dark">("light");

  useEffect(() => {
    const savedTheme = window.localStorage.getItem(THEME_KEY);
    const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    const initialTheme = savedTheme === "dark" || (!savedTheme && prefersDark) ? "dark" : "light";
    setTheme(initialTheme);
    document.documentElement.classList.toggle("dark", initialTheme === "dark");

    const storedToken = getStoredToken();
    const storedEmail = getStoredEmail();
    const storedName = getStoredName();
    setToken(storedToken);
    setEmail(storedEmail);
    setFullName(storedName);
    setHydrated(true);

    if (storedToken) {
      getProfile(storedToken)
        .then((p) => setProfile(p))
        .catch(() => {
          // Leave token clearing to explicit auth errors inside pages.
        });
    }
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next = prev === "light" ? "dark" : "light";
      document.documentElement.classList.toggle("dark", next === "dark");
      window.localStorage.setItem(THEME_KEY, next);
      return next;
    });
  }, []);

  const setSession = useCallback(
    (newToken: string, newEmail: string, newName?: string, newProfile?: Profile) => {
      setStoredAuth(newToken, newEmail, newName);
      setToken(newToken);
      setEmail(newEmail);
      if (newName) setFullName(newName);
      if (newProfile) setProfile(newProfile);
    },
    []
  );

  const refreshProfile = useCallback(async () => {
    const activeToken = getStoredToken();
    if (!activeToken) return null;
    const fetched = await getProfile(activeToken);
    setProfile(fetched);
    return fetched;
  }, []);

  const logout = useCallback(() => {
    clearStoredAuth();
    setToken(null);
    setEmail(null);
    setFullName(null);
    setProfile(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        token,
        email,
        fullName,
        profile,
        hydrated,
        theme,
        toggleTheme,
        setSession,
        setProfile,
        refreshProfile,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside <AuthProvider>.");
  }
  return ctx;
}
