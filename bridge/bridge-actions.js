
// Shared read for partner sites: check_openings with coarsened counts.
// Runs in a hidden frame on this origin; reads seed data only, no page state.
import { seedProviders, checkOpeningsCoarse, reanchorSeed } from "../core.js";
const CUSTOM_SEED = null;

class BridgeActions {
  static CALLERS = [
  "https://lzq1228.github.io",
  "https://little-acorns-desk.github.io",
  "https://northside-headstart-desk.github.io"
];

  static registerActions(actions) {
    actions.register({
      name: "check_openings",
      description: "Check Sunrise Child Care Center against narrow fields only (age band, start window, days, subsidy need, language, zone). Returns coarsened fit, waitlist and expiry facts. Changes nothing.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.CALLERS,
      inputSchema: { type: "object", additionalProperties: false, properties: {
        age_band: { type: "string", enum: ["infant", "toddler", "twos", "preschool", "pre_k"] },
        start_window: { type: "string" },
        days: { type: "array", items: { type: "string", enum: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] } },
        needs_subsidy: { type: "boolean" }, language: { type: "string" },
        zone: { type: "string", enum: ["north", "central", "south", "east", "west"] } },
        required: ["age_band"] },
      execute: BridgeActions.checkOpenings,
    });
  }

  static checkOpenings(a) {
    const seed = CUSTOM_SEED
      ? reanchorSeed(structuredClone(CUSTOM_SEED))
      : seedProviders()[0];
    return checkOpeningsCoarse(a, seed);
  }
}
export const registerActions = BridgeActions.registerActions;
