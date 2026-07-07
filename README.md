# GoodTrip

**A community-powered geo-guessing game built on the GoodDollar (G$) ecosystem.**

Players are shown a real street-level photo and drop a pin on a map where they think it was taken — the closer the guess, the more points they earn. Imagery is sourced from [Mapillary](https://www.mapillary.com), with a deliberate emphasis on regions like East and West Africa that are under-represented in mainstream mapping products.

GoodTrip is intentionally small and community-scoped. Its purpose is twofold: to be a fun, replayable game, and to create real circulation and utility for **G$** through hint purchases, staked matches, and milestone rewards — while onboarding new verified members into the ecosystem.

---

## ✨ Features

- **Play instantly** — email / social login via Web3Auth provisions a non-custodial embedded wallet on Celo (no seed phrase, no extension).
- **Skill-based scoring** — server-side haversine distance on a smooth falloff curve (`0–500` points per round, `5` rounds per game). The answer pin never reaches the client until a guess is locked.
- **Weekly & all-time leaderboards** — materialized and paginated; a seasonal weekly race plus a permanent prestige board.
- **G$ token utility** — buy hints and streak freezes, and stake head-to-head matches with invite codes settled on-chain.
- **On-chain rewards** — scores are recorded via server-attested EIP-712 vouchers; milestone tiers unlock claimable G$/USDT rewards.
- **Anti-farming** — points for a location are awarded on first attempt only; seen locations are tracked per player.

---

## 🧱 Tech stack

| Layer | Technology |
|---|---|
| **Frontend** | Next.js 14 (App Router), React 18, Tailwind CSS |
| **Maps** | Leaflet + OpenStreetMap / MapTiler tiles |
| **Auth & wallet** | Web3Auth (MPC embedded wallet) |
| **Backend** | Convex (reactive database + server functions) |
| **Chain** | Celo (Sepolia testnet / mainnet), viem |
| **Contracts** | Solidity + Foundry, OpenZeppelin (upgradeable) |
| **Indexing** | Goldsky subgraph |
| **Image source** | Mapillary API |

---

## 📁 Repository structure

```
.
├── apps/
│   └── web/            # Next.js frontend (game UI, maps, wallet)
├── packages/
│   └── shared/         # Shared TypeScript types
├── convex/             # Convex backend: schema + server functions
│   ├── games.ts        # gameplay & scoring
│   ├── leaderboard.ts  # weekly / all-time boards
│   ├── locations.ts    # location catalog
│   ├── admin.ts        # region seeding + Mapillary import
│   ├── hints.ts        # hint purchases
│   ├── streaks.ts      # daily streaks & freezes
│   ├── vouchers.ts     # EIP-712 score/settlement vouchers
│   └── inviteMatches.ts# staked invite-code matches
├── contracts/          # Foundry smart contracts
│   └── src/
│       ├── PlayerRegistry.sol
│       ├── ScoreRegistry.sol      # on-chain scores via signed vouchers
│       ├── StakeEscrow.sol        # staked match escrow + settlement
│       └── MilestoneRewards.sol   # claimable milestone rewards
└── subgraph/           # Goldsky subgraph (indexes contract events)
```

---

## 🚀 Getting started

### Prerequisites

- [Node.js](https://nodejs.org) ≥ 18
- [pnpm](https://pnpm.io) ≥ 9
- [Foundry](https://book.getfoundry.sh/getting-started/installation) (for contracts)
- Accounts / keys for [Convex](https://convex.dev), [Web3Auth](https://web3auth.io), [MapTiler](https://www.maptiler.com), and [Mapillary](https://www.mapillary.com/developer)

### 1. Install dependencies

```bash
pnpm install
```

This pulls the Git submodules used by the contracts (OpenZeppelin). If they are missing, run:

```bash
git submodule update --init --recursive
```

### 2. Configure environment

Copy the example file and fill in your keys:

```bash
cp .env.example apps/web/.env.local
```

See [`.env.example`](.env.example) for the full list of variables (frontend, Convex, contract addresses, stake tokens, and Goldsky).

### 3. Initialise Convex

```bash
npx convex dev
```

Follow the prompts to create a project. This generates `convex/_generated/` and prints your `NEXT_PUBLIC_CONVEX_URL`. Then set the backend signing key used for on-chain score vouchers:

```bash
npx convex env set CONVEX_BACKEND_SIGNING_KEY <a-random-32-byte-hex>
```

### 4. Seed locations

GoodTrip pulls street-level photos from the Mapillary API. See [`IMPORTING.md`](IMPORTING.md) for the full guide. Quick start:

```bash
npx convex env set MAPILLARY_ACCESS_TOKEN <your-token>
npx convex run admin:importAllRegions '{"limit":30}'
```

### 5. Run the app

```bash
pnpm dev
```

This runs the Next.js frontend and `convex dev` together. Open [http://localhost:3000](http://localhost:3000).

---

## 📜 Scripts

| Command | Description |
|---|---|
| `pnpm dev` | Run the web app + Convex dev server concurrently |
| `pnpm build` | Build the web app for production |
| `pnpm test` | Run the Foundry contract test suite |

---

## ⛓️ Smart contracts

The contracts live in [`contracts/`](contracts/) and are built with Foundry.

```bash
cd contracts
forge build
forge test
forge script script/Deploy.s.sol --broadcast --rpc-url <celo-rpc>
```

After deploying, copy the deployed addresses into your environment (`NEXT_PUBLIC_*_ADDRESS` and their Convex counterparts).

- **PlayerRegistry** — on-chain player identity linked to the wallet address.
- **ScoreRegistry** — records all-time scores via server-signed EIP-712 vouchers.
- **StakeEscrow** — holds stakes for invite-code matches and settles winners.
- **MilestoneRewards** — distributes claimable G$/USDT rewards at milestone tiers.

---

## 🔎 Subgraph

The Goldsky subgraph in [`subgraph/`](subgraph/) indexes contract events for leaderboards and analytics. See [`subgraph/README.md`](subgraph/README.md) for deployment instructions.

---

## 📄 License

This project is private and unlicensed for external use unless otherwise stated.
