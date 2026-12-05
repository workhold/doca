import type { ResolvedNavigation } from "@smartdoca/web-plugin-registry";
import { type Href } from "expo-router";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "expo-router";
import { Platform } from "react-native";
import { api, ApiError, login as requestLogin, setUnauthorizedHandler } from "./api";
import { queryClient } from "./query-cache";
import { setAiSession } from "./ai-session";
import { clearAiDrafts } from "./ai-drafts";
import {
  loadVault,
  normalizeOrigin,
  removeAccount,
  saveSession,
  switchOrigin,
  type Session,
} from "./session";

type AuthValue = {
  ready: boolean;
  session: Session | null;
  accounts: Session[];
  refresh: () => Promise<{ session: Session | null; accounts: Session[] }>;
  signIn: (origin: string, loginName: string, password: string, destination?: "back") => Promise<void>;
  switchServer: (origin: string) => Promise<void>;
  signOut: () => Promise<void>;
};

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [ready, setReady] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [accounts, setAccounts] = useState<Session[]>([]);

  const activeSession = useRef<Session | null>(null);

  const applyVault = useCallback(async () => {
    const vault = await loadVault();
    const previous = activeSession.current;
    if (previous?.origin !== vault.session?.origin || previous?.token !== vault.session?.token) {
      queryClient.clear();
      setAiSession(null);
      clearAiDrafts();
    }
    activeSession.current = vault.session;
    setSession(vault.session);
    setAccounts(vault.accounts);
    return vault;
  }, []);

  useEffect(() => {
    let active = true;
    void applyVault().finally(() => {
      if (active) setReady(true);
    });
    return () => {
      active = false;
    };
  }, [applyVault]);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      void (async () => {
        const vault = await applyVault();
        router.replace(vault.session ? "/" : "/login");
      })();
    });
    return () => setUnauthorizedHandler(null);
  }, [applyVault, router]);

  const signIn = useCallback(async (
    origin: string,
    loginName: string,
    password: string,
    destination?: "back",
  ) => {
    const normalized = normalizeOrigin(origin);
    const result = await requestLogin(normalized, loginName, password, Platform.OS === "android");
    await saveSession({ origin: normalized, token: result.token, name: result.name });
    await applyVault();
    if (destination === "back" && router.canGoBack()) router.back();
    else {
      try { const nav=await api<ResolvedNavigation>("/navigation");const entry=nav.entries.find(e=>e.id===nav.layout.home?.mobile);router.replace((entry?.pluginId?`/plugin/${entry.id}`:entry?.mobilePath??"/") as Href); } catch {router.replace("/");}
    }
  }, [applyVault, router]);

  const switchServer = useCallback(async (origin: string) => {
    if (session?.origin === origin) return;
    await switchOrigin(origin);
    await applyVault();
    router.replace("/");
  }, [applyVault, router, session?.origin]);

  const signOut = useCallback(async () => {
    if (!session) return;
    try {
      await api("/auth/logout", { method: "POST", session });
    } catch (error) {
      if (Platform.OS === "android" && !(error instanceof ApiError && error.status === 401)) {
        throw error;
      }
    }
    await removeAccount(session.origin, session.token);
    const vault = await applyVault();
    if (!vault.session) router.replace("/login");
  }, [applyVault, router, session]);

  return (
    <AuthContext.Provider value={{ ready, session, accounts, refresh: applyVault, signIn, switchServer, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error("登录状态尚未就绪");
  return value;
}
