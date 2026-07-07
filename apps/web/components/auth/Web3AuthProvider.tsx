"use client";

// Web3Auth v11 — auth is split across three hooks:
//   useWeb3Auth()           → context & web3Auth instance (has .provider)
//   useWeb3AuthConnect()    → connect() / isConnected
//   useWeb3AuthDisconnect() → disconnect()
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { Web3AuthProvider as W3AProvider } from "@web3auth/modal/react";
import {
  useWeb3Auth as useW3A,
  useWeb3AuthConnect,
  useWeb3AuthDisconnect,
} from "@web3auth/modal/react";
import { WagmiProvider, useAccount, useConnect, useDisconnect, useWalletClient } from "wagmi";
import { celo } from "wagmi/chains";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { web3AuthConfig } from "@/lib/web3auth";
import { wagmiConfig } from "@/lib/wagmi";
import { makeWalletClient } from "@/lib/viem-client";
import type { WalletClient } from "viem";

export type WalletOption = { id: string; name: string; icon?: string };

interface Web3AuthContextValue {
  address: string | null;
  walletClient: WalletClient | null;
  isConnected: boolean;
  isReady: boolean;
  initError: unknown;
  addressError: string | null; // diagnostic only — surfaced in the UI while this keeps breaking
  walletOptions: WalletOption[]; // installed wallets to choose from (injected mode)
  login: (connectorId?: string) => Promise<boolean>; // returns true if user completed auth
  logout: () => Promise<void>;
}

const Web3AuthContext = createContext<Web3AuthContextValue>({
  address: null,
  walletClient: null,
  isConnected: false,
  isReady: false,
  initError: null,
  addressError: null,
  walletOptions: [],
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
        walletOptions: [],
        login,
        logout: () => disconnect(),
      }}
    >
      {children}
    </Web3AuthContext.Provider>
  );
}

// ── Injected-wallet backend (wagmi) ─────────────────────────────────────────
// Temporary path used while the Web3Auth production origin whitelist is being
// sorted out. Backed by wagmi, which handles multi-wallet EIP-6963 discovery
// and the window.ethereum conflict robustly, and exposes the exact same
// Web3AuthContext contract — so nothing downstream (play, hints, streaks,
// GoodDollar claim, register) changes. Flip NEXT_PUBLIC_WALLET_MODE to
// "web3auth" to switch back to social/email.
const queryClient = new QueryClient();

function readableError(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (err && typeof err === "object" && "shortMessage" in err) return String((err as { shortMessage: unknown }).shortMessage);
  if (err && typeof err === "object" && "message" in err) return String((err as { message: unknown }).message);
  return "Couldn't connect your wallet — please try again.";
}

function WagmiInnerProvider({ children }: { children: React.ReactNode }) {
  const { address, isConnected } = useAccount();
  const { data: viemWalletClient } = useWalletClient({ chainId: celo.id });
  const { connectAsync, connectors } = useConnect();
  const { disconnectAsync } = useDisconnect();
  const [addressError, setAddressError] = useState<string | null>(null);

  const walletClient = (viemWalletClient ?? null) as WalletClient | null;

  // Each installed wallet, discovered via EIP-6963, offered for the user to pick
  // (auto-picking a locked/empty wallet is what caused "wallet must have at
  // least one account"). Dedupe by name in case a wallet announces twice.
  const walletOptions: WalletOption[] = useMemo(() => {
    const seen = new Set<string>();
    const opts: WalletOption[] = [];
    for (const c of connectors) {
      if (c.id === "injected" || seen.has(c.name)) continue;
      seen.add(c.name);
      opts.push({ id: c.id, name: c.name, icon: (c as { icon?: string }).icon });
    }
    return opts;
  }, [connectors]);

  async function login(connectorId?: string): Promise<boolean> {
    setAddressError(null);
    // Use the wallet the user picked; otherwise the first discovered one, then
    // the generic injected connector as a last resort.
    const connector =
      (connectorId ? connectors.find((c) => c.id === connectorId) : undefined) ??
      connectors.find((c) => c.id !== "injected") ??
      connectors.find((c) => c.id === "injected");
    if (!connector) {
      setAddressError("No wallet detected — install MetaMask, Rabby or OKX and reload.");
      return false;
    }
    try {
      const result = await connectAsync({ connector, chainId: celo.id });
      return (result.accounts?.length ?? 0) > 0;
    } catch (err) {
      console.error("Wallet connect failed", err);
      setAddressError(readableError(err));
      return false;
    }
  }

  async function logout(): Promise<void> {
    try {
      await disconnectAsync();
    } catch {
      /* ignore */
    }
  }

  return (
    <Web3AuthContext.Provider
      value={{
        address: address ?? null,
        walletClient,
        isConnected,
        isReady: true,
        initError: null,
        addressError,
        walletOptions,
        login,
        logout,
      }}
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

  return (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <WagmiInnerProvider>{children}</WagmiInnerProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}

export function useWeb3Auth() {
  return useContext(Web3AuthContext);
}
