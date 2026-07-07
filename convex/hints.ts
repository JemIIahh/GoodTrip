import { action, internalMutation } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { verifyGDTransfer } from "./lib/verifyPayment";

const HINT_COSTS: Record<string, string> = {
  "region-reveal": "10",
  "area-narrow": "25",
  "place-clue": "50",
};

const hintTypeValidator = v.union(
  v.literal("region-reveal"),
  v.literal("area-narrow"),
  v.literal("place-clue")
);

type HintResult = { hintType: string; costGD: string; reveal: string };

// Public entry point. This is an action (not a mutation) because verifying the
// G$ payment makes an on-chain RPC call, and Convex queries/mutations can't do
// network I/O — only actions can. The transactional DB work (dedup + insert +
// building the reveal) runs in the internal mutation below.
export const purchaseHint = action({
  args: {
    playerAddress: v.string(),
    roundId: v.id("rounds"),
    hintType: hintTypeValidator,
    txHash: v.string(),
  },
  handler: async (ctx, { playerAddress, roundId, hintType, txHash }): Promise<HintResult> => {
    const costGD = HINT_COSTS[hintType];
    // Confirm the player actually paid before revealing anything.
    await verifyGDTransfer({ txHash, from: playerAddress, minAmountDecimal: costGD });
    return ctx.runMutation(internal.hints.recordHint, {
      playerAddress,
      roundId,
      hintType,
      txHash,
      costGD,
    });
  },
});

// Records the paid hint and returns its reveal. Kept internal so it can only be
// reached through purchaseHint (which proves payment first) — a client can
// never call this directly and skip paying.
export const recordHint = internalMutation({
  args: {
    playerAddress: v.string(),
    roundId: v.id("rounds"),
    hintType: hintTypeValidator,
    txHash: v.string(),
    costGD: v.string(),
  },
  handler: async (ctx, { playerAddress, roundId, hintType, txHash, costGD }): Promise<HintResult> => {
    const alreadyUsed = await ctx.db
      .query("hints_log")
      .withIndex("by_tx_hash", (q) => q.eq("txHash", txHash))
      .first();
    if (alreadyUsed) throw new Error("This payment has already been used.");

    const round = await ctx.db.get(roundId);
    if (!round) throw new Error("Round not found.");
    const location = await ctx.db.get(round.locationId);
    if (!location) throw new Error("Location not found.");

    // Escalating reveal ladder: region name → a coarse (~1°) area → the exact
    // place name. area-narrow deliberately snaps to a whole degree so it
    // narrows the search (~110 km cell) without handing over the precise point.
    let reveal: string;
    if (hintType === "region-reveal") {
      const region = await ctx.db.get(location.regionId);
      reveal = region ? region.name : "Unknown region";
    } else if (hintType === "area-narrow") {
      reveal = `${fmtCoord(location.lat, "lat")}, ${fmtCoord(location.lng, "lng")} (within ~1°)`;
    } else {
      reveal = location.placeName; // place-clue — strongest, priciest hint
    }

    await ctx.db.insert("hints_log", { playerAddress, roundId, hintType, costGD, txHash });
    return { hintType, costGD, reveal };
  },
});

function fmtCoord(value: number, kind: "lat" | "lng"): string {
  const rounded = Math.round(value);
  const dir = kind === "lat" ? (rounded >= 0 ? "N" : "S") : (rounded >= 0 ? "E" : "W");
  return `${Math.abs(rounded)}°${dir}`;
}
