"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import {
  EMAIL_KEY,
  NAME_KEY,
  TOKEN_KEY,
  USER_ID_KEY,
  clearAllUserScopedStorage,
  clearStoredAuth,
  getProfile,
  getStoredEmail,
  getStoredName,
  getStoredToken,
  getStoredUserId,
  isAbortError,
  setStoredAuth,
  setUnauthorizedHandler,
} from "@/lib/api";
import type { Profile } from "@/lib/types";

interface AuthContextValue {
  token: string | null;
  userId: string | null;
  email: string | null;
  fullName: string | null;
  memberKey: string | null;
  profile: Profile | null;
  hydrated: boolean;
  sessionEpoch: number;
  theme: "light" | "dark";
  toggleTheme: () => void;
  setSession: (
    token: string,
    userId: string,
    email: string,
    fullName?: string | null,
    profile?: Profile | null
  ) => void;
  setProfile: (profile: Profile | null) => void;
  refreshProfile: (signal?: AbortSignal) => Promise<Profile | null>;
  createRequestController: () => { controller: AbortController; cleanup: () => void };
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const THEME_KEY = "twiggy_genie_theme";

export function AuthProvider({ children }: { children: ReactNode }) {
  const router = useRouter();

  const [token, setToken] = useState<string | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [email, setEmail] = useState<string | null>(null);
  const [fullName, setFullName] = useState<string | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const [sessionEpoch, setSessionEpoch] = useState(0);
  const [theme, setTheme] = useState<"light" | "dark">("light");

  const activeTokenRef = useRef<string | null>(null);
  const activeUserIdRef = useRef<string | null>(null);
  const activeEpochRef = useRef(0);
  const inflightControllersRef = useRef<Set<AbortController>>(new Set());

  const abortAllRequests = useCallback(() => {
    for (const controller of inflightControllersRef.current) {
      controller.abort();
    }
    inflightControllersRef.current.clear();
  }, []);

  const createRequestController = useCallback(() => {
    const controller = new AbortController();
    inflightControllersRef.current.add(controller);
    const cleanup = () => {
      inflightControllersRef.current.delete(controller);
    };
    return { controller, cleanup };
  }, []);

  const clearSessionState = useCallback(
    (shouldClearStorage: boolean) => {
      abortAllRequests();
      if (shouldClearStorage) {
        clearStoredAuth();
      }
      activeTokenRef.current = null;
      activeUserIdRef.current = null;
      activeEpochRef.current += 1;
      setSessionEpoch(activeEpochRef.current);
      setToken(null);
      setUserId(null);
      setEmail(null);
      setFullName(null);
      setProfile(null);
    },
    [abortAllRequests]
  );

  const logout = useCallback(() => {
    clearSessionState(true);
  }, [clearSessionState]);

  // Register global 401 handler so expired/revoked sessions immediately wipe member state.
  useEffect(() => {
    setUnauthorizedHandler((expiredToken) => {
      if (!activeTokenRef.current || expiredToken !== activeTokenRef.current) {
        return;
      }
      clearSessionState(true);
      router.replace("/login?expired=1");
    });
    return () => {
      setUnauthorizedHandler(null);
    };
  }, [clearSessionState, router]);

  // Hydrate theme & session from localStorage and verify active member identity.
  useEffect(() => {
    const savedTheme = window.localStorage.getItem(THEME_KEY);
    const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    const initialTheme = savedTheme === "dark" || (!savedTheme && prefersDark) ? "dark" : "light";
    setTheme(initialTheme);
    document.documentElement.classList.toggle("dark", initialTheme === "dark");

    const storedToken = getStoredToken();
    const storedUserId = getStoredUserId();
    const storedEmail = getStoredEmail();
    const storedName = getStoredName();

    if (!storedToken) {
      // Ensure no orphaned user-scoped cache survives without an active token.
      clearAllUserScopedStorage();
      setHydrated(true);
      return;
    }

    activeTokenRef.current = storedToken;
    activeUserIdRef.current = storedUserId;
    setToken(storedToken);
    setUserId(storedUserId);
    setEmail(storedEmail);
    setFullName(storedName);
    setHydrated(true);

    const requestEpoch = activeEpochRef.current;
    const { controller, cleanup } = createRequestController();
    getProfile(storedToken, controller.signal)
      .then((p) => {
        if (
          controller.signal.aborted ||
          activeEpochRef.current !== requestEpoch ||
          activeTokenRef.current !== storedToken
        ) {
          return;
        }
        // Verify profile belongs to the stored member ID if present.
        if (p.user_id && storedUserId && p.user_id !== storedUserId) {
          clearSessionState(true);
          router.replace("/login");
          return;
        }
        if (p.user_id && !storedUserId && storedEmail) {
          activeUserIdRef.current = p.user_id;
          setUserId(p.user_id);
          setStoredAuth(storedToken, p.user_id, storedEmail, storedName);
        }
        setProfile(p);
      })
      .catch((err) => {
        if (isAbortError(err)) return;
        // 401 is handled globally via setUnauthorizedHandler.
      })
      .finally(cleanup);

    return () => {
      controller.abort();
      cleanup();
    };
  }, [clearSessionState, createRequestController, router]);

  // Sync logout / account switches across browser tabs immediately.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (
        event.key !== null &&
        event.key !== TOKEN_KEY &&
        event.key !== USER_ID_KEY &&
        event.key !== EMAIL_KEY &&
        event.key !== NAME_KEY
      ) {
        return;
      }

      const nextToken = getStoredToken();
      const nextUserId = getStoredUserId();
      const nextEmail = getStoredEmail();
      const nextName = getStoredName();

      if (!nextToken) {
        if (activeTokenRef.current !== null) {
          clearSessionState(false);
          router.replace("/login");
        }
        return;
      }

      const identityChanged =
        nextToken !== activeTokenRef.current || nextUserId !== activeUserIdRef.current;
      if (identityChanged) {
        abortAllRequests();
        activeTokenRef.current = nextToken;
        activeUserIdRef.current = nextUserId;
        activeEpochRef.current += 1;
        setSessionEpoch(activeEpochRef.current);
        setToken(nextToken);
        setUserId(nextUserId);
        setEmail(nextEmail);
        setFullName(nextName);
        setProfile(null);

        const requestEpoch = activeEpochRef.current;
        const { controller, cleanup } = createRequestController();
        getProfile(nextToken, controller.signal)
          .then((p) => {
            if (
              controller.signal.aborted ||
              activeEpochRef.current !== requestEpoch ||
              activeTokenRef.current !== nextToken
            ) {
              return;
            }
            if (p.user_id) {
              activeUserIdRef.current = p.user_id;
              setUserId(p.user_id);
            }
            setProfile(p);
          })
          .catch(() => {
            // 401 handled globally
          })
          .finally(cleanup);
      }
    };

    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [abortAllRequests, clearSessionState, createRequestController, router]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next = prev === "light" ? "dark" : "light";
      document.documentElement.classList.toggle("dark", next === "dark");
      window.localStorage.setItem(THEME_KEY, next);
      return next;
    });
  }, []);

  const setSession = useCallback(
    (
      newToken: string,
      newUserId: string,
      newEmail: string,
      newName?: string | null,
      newProfile?: Profile | null
    ) => {
      // Always abort previous member's in-flight requests and clear cached state on switch.
      abortAllRequests();
      clearAllUserScopedStorage();

      const cleanedName = newName?.trim() || null;
      const normalizedEmail = newEmail.trim().toLowerCase();
      setStoredAuth(newToken, newUserId, normalizedEmail, cleanedName);

      activeTokenRef.current = newToken;
      activeUserIdRef.current = newUserId;
      activeEpochRef.current += 1;
      setSessionEpoch(activeEpochRef.current);

      setToken(newToken);
      setUserId(newUserId);
      setEmail(normalizedEmail);
      setFullName(cleanedName);
      setProfile(newProfile ?? null);
    },
    [abortAllRequests]
  );

  const refreshProfile = useCallback(
    async (externalSignal?: AbortSignal) => {
      const activeToken = activeTokenRef.current ?? getStoredToken();
      if (!activeToken) return null;
      const requestEpoch = activeEpochRef.current;
      const { controller, cleanup } = createRequestController();
      const onExternalAbort = () => controller.abort();
      externalSignal?.addEventListener("abort", onExternalAbort, { once: true });

      try {
        const fetched = await getProfile(activeToken, controller.signal);
        if (
          controller.signal.aborted ||
          activeEpochRef.current !== requestEpoch ||
          activeTokenRef.current !== activeToken
        ) {
          return null;
        }
        if (fetched.user_id && !activeUserIdRef.current) {
          activeUserIdRef.current = fetched.user_id;
          setUserId(fetched.user_id);
        }
        setProfile(fetched);
        return fetched;
      } finally {
        externalSignal?.removeEventListener("abort", onExternalAbort);
        cleanup();
      }
    },
    [createRequestController]
  );

  const memberKey = userId || email || null;

  return (
    <AuthContext.Provider
      value={{
        token,
        userId,
        email,
        fullName,
        memberKey,
        profile,
        hydrated,
        sessionEpoch,
        theme,
        toggleTheme,
        setSession,
        setProfile,
        refreshProfile,
        createRequestController,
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
