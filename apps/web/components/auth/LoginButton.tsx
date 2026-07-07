"use client";

import { useState } from "react";
import { useWeb3Auth } from "./Web3AuthProvider";
import { useRouter } from "next/navigation";
import { LoadingIcon } from "@/components/ui/LoadingIcon";

export function LoginButton() {
  const { login, isReady, isConnected, initError, addressError, walletOptions } = useWeb3Auth();
  const router = useRouter();
  const [picking, setPicking] = useState(false);
  const [connectingId, setConnectingId] = useState<string | null>(null);

  async function connect(connectorId?: string) {
    setConnectingId(connectorId ?? "default");
    const authed = await login(connectorId);
    setConnectingId(null);
    if (authed) router.push("/play");
  }

  if (isConnected) {
    return (
      <button
        onClick={() => router.push("/play")}
        className="btn-duo-primary w-full text-lg"
      >
        Go to GoodTrip
      </button>
    );
  }

  if (initError) {
    return (
      <div className="space-y-3">
        <p className="text-sm font-semibold text-red-500">
          No wallet detected — install a wallet (MetaMask, Rabby, OKX…), then try again.
        </p>
        <button onClick={() => window.location.reload()} className="btn-duo-outline w-full text-lg">
          Retry
        </button>
      </div>
    );
  }

  // Wallet picker — pick the wallet you actually use (unlocked, with an account).
  if (picking && walletOptions.length > 0) {
    return (
      <div className="space-y-3">
        <p className="text-sm font-bold text-gray-500">Choose a wallet</p>
        {walletOptions.map((w) => (
          <button
            key={w.id}
            onClick={() => connect(w.id)}
            disabled={connectingId !== null}
            className="btn-duo-outline w-full text-lg flex items-center justify-center gap-3 disabled:opacity-50"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {w.icon && <img src={w.icon} alt="" className="w-6 h-6 rounded" />}
            {connectingId === w.id ? "Connecting…" : w.name}
          </button>
        ))}
        {addressError && <p className="text-sm font-semibold text-red-500">{addressError}</p>}
        <button
          onClick={() => setPicking(false)}
          className="text-sm font-semibold text-gray-400 hover:text-gray-600"
        >
          Cancel
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <button
        onClick={() => (walletOptions.length > 0 ? setPicking(true) : connect())}
        disabled={!isReady || connectingId !== null}
        className="btn-duo-primary w-full text-lg disabled:cursor-wait flex items-center justify-center"
      >
        {!isReady ? <LoadingIcon size={22} /> : connectingId ? "Connecting…" : "Connect Wallet"}
      </button>
      {addressError && <p className="text-sm font-semibold text-red-500">{addressError}</p>}
    </div>
  );
}
