import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

export const CACHE_DIR = join(process.cwd(), "data", "cache", "providers");
export const DAY = 24 * 60 * 60 * 1000;

export function cacheHash(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}

interface NetworkState {
  running: number;
  waiting: Array<() => void>;
  lastStart: number;
  startQueue: Promise<void>;
}

const shared = globalThis as typeof globalThis & {
  rentLensNetwork?: Map<string, NetworkState>;
  rentLensPending?: Map<string, Promise<unknown>>;
};
const networks = shared.rentLensNetwork ??= new Map();
const pending = shared.rentLensPending ??= new Map();

interface NetworkOptions {
  concurrency: number;
  spacingMs?: number;
  timeoutMs?: number;
  headers?: Record<string, string>;
  beforeRequest?: () => Promise<boolean>;
}

async function waitForSlot(state: NetworkState, concurrency: number, expiresAt: number): Promise<boolean> {
  if (state.running < concurrency) {
    state.running += 1;
    return true;
  }
  if (state.waiting.length >= 24) return false;

  return new Promise((resolve) => {
    const start = () => {
      clearTimeout(timer);
      resolve(true);
    };
    const timer = setTimeout(() => {
      const index = state.waiting.indexOf(start);
      if (index >= 0) state.waiting.splice(index, 1);
      resolve(false);
    }, Math.max(0, expiresAt - Date.now()));
    state.waiting.push(start);
  });
}

async function waitForSpacing(state: NetworkState, spacing: number, expiresAt: number): Promise<boolean> {
  if (!spacing) return true;
  let release!: () => void;
  const previous = state.startQueue;
  state.startQueue = new Promise((resolve) => { release = resolve; });
  await previous;

  try {
    const wait = Math.max(0, state.lastStart + spacing - Date.now());
    if (Date.now() + wait >= expiresAt) return false;
    if (wait) await new Promise<void>((resolve) => setTimeout(resolve, wait));
    state.lastStart = Date.now();
    return true;
  } finally {
    release();
  }
}

export async function providerJson<T>(network: string, url: URL, options: NetworkOptions): Promise<T | null> {
  const state = networks.get(network) ?? { running: 0, waiting: [], lastStart: 0, startQueue: Promise.resolve() };
  networks.set(network, state);
  const expiresAt = Date.now() + (options.timeoutMs ?? 4500);
  if (!await waitForSlot(state, options.concurrency, expiresAt)) return null;

  try {
    if (!await waitForSpacing(state, options.spacingMs ?? 0, expiresAt)) return null;
    if (options.beforeRequest && !await options.beforeRequest()) return null;
    const remaining = expiresAt - Date.now();
    if (remaining <= 0) return null;
    const response = await fetch(url, {
      cache: "no-store",
      redirect: "error",
      headers: { Accept: "application/json", ...options.headers },
      signal: AbortSignal.timeout(remaining),
    });
    return response.ok ? await response.json() as T : null;
  } catch {
    return null;
  } finally {
    const next = state.waiting.shift();
    if (next) next();
    else state.running -= 1;
  }
}

export async function cached<T>(
  namespace: string,
  key: string,
  ttl: number,
  load: () => Promise<T | null>,
  failureTtl = 2 * 60 * 1000,
): Promise<T | null> {
  const identifier = `${namespace}-${cacheHash(key)}.json`;
  const existing = pending.get(identifier);
  if (existing) return existing as Promise<T | null>;

  const file = join(CACHE_DIR, identifier);
  const resolve = async () => {
    try {
      const entry = JSON.parse(await readFile(file, "utf8")) as { expiresAt: number; value: T | null };
      if (entry.expiresAt > Date.now()) return entry.value;
    } catch {
      // A missing or unreadable cache can be rebuilt.
    }

    const value = await load();
    const expiresAt = Date.now() + (value === null ? failureTtl : ttl);
    try {
      await mkdir(CACHE_DIR, { recursive: true });
      const tmp = join(CACHE_DIR, `${randomUUID()}.tmp`);
      await writeFile(tmp, JSON.stringify({ expiresAt, value }), { mode: 0o600 });
      await rename(tmp, file);
    } catch {
      // A read-only directory should not disable providers.
    }
    return value;
  };

  const result = resolve();
  pending.set(identifier, result);
  try {
    return await result;
  } finally {
    pending.delete(identifier);
  }
}
