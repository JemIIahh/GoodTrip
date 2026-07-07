import { createConfig, http } from "wagmi";
import { celo } from "wagmi/chains";

// wagmi handles wallet connection robustly, including the case that broke the
// hand-rolled path: with several extensions installed they fight over
// window.ethereum ("Cannot set property ethereum of #<Window>"). wagmi's
// EIP-6963 multi-injected discovery is ON BY DEFAULT — every installed wallet
// (MetaMask, Rabby, OKX…) is added as its own connector automatically, using
// that wallet's OWN provider, so it never touches the conflicted
// window.ethereum. No connector import is needed (which also avoids pulling the
// @wagmi/connectors barrel and its optional `porto` dependency).
export const wagmiConfig = createConfig({
  chains: [celo],
  transports: {
    [celo.id]: http(process.env.NEXT_PUBLIC_CELO_RPC ?? "https://forno.celo.org"),
  },
  ssr: false,
});
