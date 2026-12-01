import { clearPluginCache } from "./plugins/native-storage";
import * as SecureStore from "expo-secure-store";

const indexKey = "doca.mobile.accounts";

export type Session = {
  origin: string;
  token: string;
  name: string;
};

type Index = { current: string; origins: string[] };

function accountKey(origin: string) {
  return `doca.account.${[...origin].map((char) => char.charCodeAt(0).toString(16).padStart(2, "0")).join("")}`;
}

async function readAccount(origin: string) {
  const raw = await SecureStore.getItemAsync(accountKey(origin));
  if (!raw) return null;
  const value = JSON.parse(raw) as Session;
  if (value.origin !== origin || !value.token) return null;
  return value;
}

async function readIndex(): Promise<Index> {
  const raw = await SecureStore.getItemAsync(indexKey);
  return raw ? (JSON.parse(raw) as Index) : { current: "", origins: [] };
}

async function writeIndex(index: Index) {
  await SecureStore.setItemAsync(indexKey, JSON.stringify(index));
}

let vaultOperation = Promise.resolve();

function withVault<T>(operation: () => Promise<T>) {
  const next = vaultOperation.then(operation);
  vaultOperation = next.then(() => undefined, () => undefined);
  return next;
}

async function readVault() {
  const index = await readIndex();
  const accounts: Session[] = [];
  for (const origin of index.origins) {
    const account = await readAccount(origin);
    if (account) accounts.push(account);
  }
  const origins = accounts.map((account) => account.origin);
  let current = origins.includes(index.current)
    ? index.current
    : (origins[0] ?? "");
  if (current !== index.current || origins.length !== index.origins.length)
    await writeIndex({ current, origins });
  return {
    session: accounts.find((account) => account.origin === current) ?? null,
    accounts,
  };
}

export function loadVault() {
  return withVault(readVault);
}

export async function loadSession() {
  return (await loadVault()).session;
}

export function saveSession(session: Session) {
  return withVault(async () => {
    const vault = await readVault();
    await SecureStore.setItemAsync(
      accountKey(session.origin),
      JSON.stringify(session),
    );
    const origins = vault.accounts.some(
      (account) => account.origin === session.origin,
    )
      ? vault.accounts.map((account) => account.origin)
      : [...vault.accounts.map((account) => account.origin), session.origin];
    await writeIndex({ current: session.origin, origins });
  });
}

export function switchOrigin(origin: string) {
  return withVault(async () => {
    const vault = await readVault();
    const next = vault.accounts.find((account) => account.origin === origin);
    if (!next) throw new Error("这个服务器还没有保存的登录");
    await writeIndex({
      current: origin,
      origins: vault.accounts.map((account) => account.origin),
    });
    return next;
  });
}

export function removeAccount(origin: string, token: string) {
  return withVault(async () => {
    const vault = await readVault();
    if (!vault.accounts.some((account) => account.origin === origin && account.token === token)) return false;
    await SecureStore.deleteItemAsync(accountKey(origin));
    await clearPluginCache(origin);
    const accounts = vault.accounts.filter(
      (account) => account.origin !== origin,
    );
    const current =
      vault.session?.origin === origin
        ? (accounts[0]?.origin ?? "")
        : (vault.session?.origin ?? "");
    await writeIndex({
      current,
      origins: accounts.map((account) => account.origin),
    });
    return true;
  });
}

export function normalizeOrigin(value: string) {
  const trimmed = value.trim().replace(/\/+$/, "");
  if (!/^https?:\/\//.test(trimmed))
    throw new Error("服务器地址需要以 http:// 或 https:// 开头");
  return trimmed;
}
