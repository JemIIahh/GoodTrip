"use client";

// Web3Auth v11 — auth is split across three hooks:
//   useWeb3Auth()           → context & web3Auth instance (has .provider)
//   useWeb3AuthConnect()    → connect() / isConnected
//   useWeb3AuthDisconnect() → disconnect()
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { Web3AuthProvider as W3AProvider } from "@web3auth/modal/react";
import {
  useWeb3Auth as useW3A,
  useWeb3AuthConnect,
  useWeb3AuthDisconnect,
} from "@web3auth/modal/react";
import { web3AuthConfig } from "@/lib/web3auth";
import { makeWalletClient, ensureChain } from "@/lib/viem-client";
import type { WalletClient } from "viem";

interface Web3AuthContextValue {
  address: string | null;
  walletClient: WalletClient | null;
  isConnected: boolean;
  isReady: boolean;
  initError: unknown;
  addressError: string | null; // diagnostic only — surfaced in the UI while this keeps breaking
  login: () => Promise<boolean>; // returns true if user completed auth
  logout: () => Promise<void>;
}

const Web3AuthContext = createContext<Web3AuthContextValue>({
  address: null,
  walletClient: null,
  isConnected: false,
  isReady: false,
  initError: null,
  addressError: null,
  login: async () => false,
  logout: async () => {},
});

type Eip1193Provider = { request: (args: { method: string }) => Promise<unknown> };

// Tries eth_requestAccounts first — some providers only populate eth_accounts
// for a caller that has itself requested access at least once in this JS
// context, even if the underlying wallet session is already authorized.
async function resolveAddressOnce(rawProvider: unknown): Promise<{ address: string | null; error: string | null }> {
  const eip1193 = rawProvider as Eip1193Provider;
  let lastError: string | null = null;
  for (const method of ["eth_requestAccounts", "eth_accounts"]) {
    try {
      const accounts = (await eip1193.request({ method })) as string[];
      if (accounts?.[0]) return { address: accounts[0], error: null };
    } catch (err) {
      lastError = `${method}: ${err instanceof Error ? err.message : String(err)}`;
      console.error(`Web3Auth ${method} failed`, err);
    }
  }
  return { address: null, error: lastError };
}

// Web3Auth's MPC key reconstruction can still be finishing for a moment
// after `connect()` resolves / `isConnected` flips true, so a single
// immediate request can legitimately come back with zero accounts and no
// error. Retry with backoff before giving up.
async function resolveAddressWithRetry(rawProvider: unknown, attempts = 6, delayMs = 500): Promise<{ address: string | null; error: string | null }> {
  let lastError: string | null = null;
  for (let i = 0; i < attempts; i++) {
    const { address, error } = await resolveAddressOnce(rawProvider);
    if (address) return { address, error: null };
    lastError = error;
    if (i < attempts - 1) await new Promise((r) => setTimeout(r, delayMs));
  }
  return { address: null, error: lastError };
}

function InnerProvider({ children }: { children: React.ReactNode }) {
  const { isInitialized, isConnected, connection, initError } = useW3A();
  const { connect } = useWeb3AuthConnect();
  const { disconnect } = useWeb3AuthDisconnect();
  const [address, setAddress] = useState<string | null>(null);
  const [addressError, setAddressError] = useState<string | null>(null);

  // Per Web3Auth v11's migration notes, the connected EVM provider lives on
  // `connection.ethereumProvider` from the hook — not `web3Auth.provider`,
  // which doesn't reliably reflect the active connection for custom chains.
  const provider = connection?.ethereumProvider ?? null;
  // Wait for `address` too (not just `provider`) so the client is created
  // with its account attached — required by SDKs that read
  // `walletClient.account` directly rather than taking an account argument.
  const walletClient: WalletClient | null = useMemo(
    () => (provider && address ? makeWalletClient(provider, address as `0x${string}`) : null),
    [provider, address]
  );

  // Rehydration path: covers loading the app with an already-persisted
  // Web3Auth session (isConnected flips true without our own login() call
  // running). Keyed on `isConnected` too, not just `provider` — Web3Auth can
  // mutate the connection object in place rather than handing back a new
  // reference on connect.
  useEffect(() => {
    if (!isConnected || !provider) {
      setAddress(null);
      setAddressError(null);
      return;
    }

    let cancelled = false;
    resolveAddressWithRetry(provider).then(({ address: addr, error }) => {
      if (cancelled) return;
      setAddress(addr);
      setAddressError(error);
    });
    return () => { cancelled = true; };
  }, [isConnected, provider]); // eslint-disable-line react-hooks/exhaustive-deps

  async function login(): Promise<boolean> {
    // Already have a live session (persisted from a previous visit, or the
    // connector is already connected). Calling connect() again throws
    // "WalletLoginError: Already connected", so resolve from the existing
    // provider and treat it as a successful login instead of re-connecting.
    if (isConnected && provider) {
      const { address: addr, error } = await resolveAddressWithRetry(provider);
      setAddress(addr);
      setAddressError(error);
      return addr !== null;
    }

    try {
      const conn = await connect();
      if (!conn?.ethereumProvider) return false;
      // Resolve directly from the just-returned provider instead of waiting on
      // the reactive effect above — removes a whole class of "connected but
      // address never resolved" timing races.
      const { address: addr, error } = await resolveAddressWithRetry(conn.ethereumProvider);
      setAddress(addr);
      setAddressError(error);
      return addr !== null;
    } catch (err) {
      // Guard above can miss a session that raced into existence (or one the
      // SDK holds while our React `isConnected` is briefly stale). In that
      // case connect() throws "Already connected" — recover by reading the
      // current provider rather than surfacing a scary error to the user.
      const message = err instanceof Error ? err.message : String(err);
      const activeProvider = provider ?? connection?.ethereumProvider ?? null;
      if (/already connected/i.test(message) && activeProvider) {
        const { address: addr, error } = await resolveAddressWithRetry(activeProvider);
        setAddress(addr);
        setAddressError(error);
        return addr !== null;
      }
      throw err;
    }
  }

  return (
    <Web3AuthContext.Provider
      value={{
        address,
        walletClient,
        isConnected,
        isReady: isInitialized,
        initError,
        addressError,
        login,
        logout: () => disconnect(),
      }}
    >
      {children}
    </Web3AuthContext.Provider>
  );
}

// ── Injected-wallet backend (MetaMask / Rabby / OKX / Coinbase, etc.) ────────
// Temporary path used while the Web3Auth production origin whitelist is being
// sorted out. Implements the exact same Web3AuthContext contract, so nothing
// downstream (play, hints, streaks, GoodDollar claim, register) changes.
// Flip NEXT_PUBLIC_WALLET_MODE to "web3auth" to switch back to social/email.
type InjectedProvider = {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
  on?: (event: string, handler: (...args: unknown[]) => void) => void;
  removeListener?: (event: string, handler: (...args: unknown[]) => void) => void;
  isMetaMask?: boolean;
  providers?: InjectedProvider[];
};

// EIP-6963 wallet detail: each installed wallet announces one of these.
type Eip6963Detail = { info: { rdns: string; name: string }; provider: InjectedProvider };

// Legacy fallback for wallets that don't yet support EIP-6963.
function getLegacyInjectedProvider(): InjectedProvider | null {
  if (typeof window === "undefined") return null;
  const eth = (window as unknown as { ethereum?: InjectedProvider }).ethereum;
  if (!eth) return null;
  if (Array.isArray(eth.providers) && eth.providers.length > 0) {
    return eth.providers.find((p) => p.isMetaMask) ?? eth.providers[0];
  }
  return eth;
}

function InjectedInnerProvider({ children }: { children: React.ReactNode }) {
  const [address, setAddress] = useState<string | null>(null);
  const [isConnected, setIsConnected] = useState(false);
  const [isReady, setIsReady] = useState(false);
  const [addressError, setAddressError] = useState<string | null>(null);
  const [initError, setInitError] = useState<unknown>(null);
  const [wallets, setWallets] = useState<Eip6963Detail[]>([]);
  const [activeProvider, setActiveProvider] = useState<InjectedProvider | null>(null);

  const walletClient: WalletClient | null = useMemo(
    () => (activeProvider && address ? makeWalletClient(activeProvider, address as `0x${string}`) : null),
    [activeProvider, address]
  );

  // EIP-6963 discovery. When several wallet extensions are installed they fight
  // over window.ethereum ("Cannot set property ethereum of #<Window>"), which
  // makes the raw provider unreliable. The announce/request event handshake
  // sidesteps that entirely — every installed wallet hands us its own provider.
  useEffect(() => {
    const onAnnounce = (event: Event) => {
      const detail = (event as CustomEvent<Eip6963Detail>).detail;
      if (!detail?.provider) return;
      setWallets((prev) =>
        prev.some((w) => w.info.rdns === detail.info.rdns) ? prev : [...prev, detail]
      );
    };
    window.addEventListener("eip6963:announceProvider", onAnnounce as EventListener);
    window.dispatchEvent(new Event("eip6963:requestProvider"));
    setIsReady(true);
    return () => window.removeEventListener("eip6963:announceProvider", onAnnounce as EventListener);
  }, []);

  // Best provider: a discovered EIP-6963 wallet (MetaMask first), else the
  // legacy window.ethereum. A specific one can be forced via `preferred`.
  const pickProvider = useCallback(
    (preferredRdns?: string): InjectedProvider | null => {
      if (preferredRdns) {
        const match = wallets.find((w) => w.info.rdns === preferredRdns);
        if (match) return match.provider;
      }
      if (wallets.length > 0) {
        const mm = wallets.find((w) => /metamask/i.test(`${w.info.rdns} ${w.info.name}`));
        return (mm ?? wallets[0]).provider;
      }
      return getLegacyInjectedProvider();
    },
    [wallets]
  );

  // Silent rehydrate of an already-authorized wallet, and no-wallet detection.
  useEffect(() => {
    const provider = pickProvider();
    if (!provider) {
      if (wallets.length === 0 && !getLegacyInjectedProvider()) setInitError(new Error("No wallet detected"));
      return;
    }
    setInitError(null);

    let cancelled = false;
    provider
      .request({ method: "eth_accounts" })
      .then((accounts) => {
        if (cancelled) return;
        const addr = (accounts as string[])?.[0];
        if (addr) {
          setActiveProvider(provider);
          setAddress(addr);
          setIsConnected(true);
        }
      })
      .catch(() => {});

    const onAccountsChanged = (...args: unknown[]) => {
      const accounts = args[0] as string[];
      if (accounts?.[0]) {
        setAddress(accounts[0]);
        setIsConnected(true);
      } else {
        setAddress(null);
        setIsConnected(false);
      }
    };
    provider.on?.("accountsChanged", onAccountsChanged);
    return () => {
      cancelled = true;
      provider.removeListener?.("accountsChanged", onAccountsChanged);
    };
  }, [pickProvider, wallets.length]);

  async function login(preferredRdns?: string): Promise<boolean> {
    const provider = pickProvider(preferredRdns);
    if (!provider) {
      setInitError(new Error("No wallet detected"));
      setAddressError("No wallet detected — install MetaMask, Rabby or OKX and reload.");
      return false;
    }
    setAddressError(null);
    try {
      const accounts = (await provider.request({ method: "eth_requestAccounts" })) as string[];
      const addr = accounts?.[0];
      if (!addr) {
        setAddressError("Your wallet returned no account.");
        return false;
      }
      setActiveProvider(provider);
      setAddress(addr);
      setIsConnected(true);
      // Nudge the wallet onto Celo so later transactions don't ChainMismatch.
      try {
        await ensureChain(makeWalletClient(provider, addr as `0x${string}`));
      } catch {
        /* non-fatal here — ensureChain runs again before each transaction */
      }
      return true;
    } catch (err) {
      console.error("Injected wallet connect failed", err);
      setAddressError(err instanceof Error ? err.message : String(err));
      return false;
    }
  }

  async function logout(): Promise<void> {
    // Injected wallets can't be force-disconnected from the dapp side; just
    // drop our local session so the UI returns to the connect screen.
    setActiveProvider(null);
    setAddress(null);
    setIsConnected(false);
  }

  return (
    <Web3AuthContext.Provider
      value={{ address, walletClient, isConnected, isReady, initError, addressError, login, logout }}
    >
      {children}
    </Web3AuthContext.Provider>
  );
}

export function Web3AuthProvider({ children }: { children: React.ReactNode }) {
  // Temporary: connect directly with an injected wallet while the Web3Auth
  // production origin whitelist is being fixed. Set NEXT_PUBLIC_WALLET_MODE
  // to "web3auth" to restore the social/email + embedded-wallet flow.
  const mode = process.env.NEXT_PUBLIC_WALLET_MODE ?? "injected";

  if (mode === "web3auth") {
    // Skip Web3Auth entirely when no clientId is configured (avoids SDK throw in dev).
    if (!process.env.NEXT_PUBLIC_WEB3AUTH_CLIENT_ID) {
      return <>{children}</>;
    }
    return (
      <W3AProvider config={web3AuthConfig}>
        <InnerProvider>{children}</InnerProvider>
      </W3AProvider>
    );
  }

  return <InjectedInnerProvider>{children}</InjectedInnerProvider>;
}

export function useWeb3Auth() {
  return useContext(Web3AuthContext);
}
