
// Shared read for partner sites: check_openings with coarsened counts.
// Runs in a hidden frame on this origin; reads seed data only, no page state.
import { matchOpenings, seedProviders } from "../core.js";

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
        start_window: { type: "string" }, days: { type: "array", items: { type: "string" } },
        needs_subsidy: { type: "boolean" }, language: { type: "string" }, zone: { type: "string" } } },
      execute: BridgeActions.checkOpenings,
    });
  }

  static checkOpenings(a) {
    const criteria = { age_band: a.age_band,
      start_date: a.start_window || new Date().toISOString().slice(0, 10),
      days: a.days || ["mon", "tue", "wed", "thu", "fri"], flexible_days: false,
      needs_subsidy: !!a.needs_subsidy, language: a.language || null, zone: a.zone || "north" };
    const seed = seedProviders()[0];
    const board = matchOpenings(criteria, [seed]);
    const coarse = (r) => ({ age_band: r.vacancy.age_band,
      spots: r.vacancy.spots >= 3 ? "3+" : String(r.vacancy.spots),
      subsidy: r.vacancy.subsidy_spots > 0 ? "available" : (r.vacancy.waitlist_open ? "waitlist" : "none"),
      fee_band: r.provider.fee_band, expires_at: r.vacancy.expires_at,
      reasons: r.reasons, cautions: r.cautions });
    return { ok: true, provider: seed.provider.name, fit: board.fit.map(coarse),
      waitlist: board.waitlist.map((r) => ({ ...coarse(r),
        waitlist_band: r.vacancy.waitlist_length < 3 ? "short" : r.vacancy.waitlist_length <= 6 ? "medium" : "long" })),
      near_miss: board.nearMiss.map((r) => ({ ...coarse(r), whatWouldChange: r.whatWouldChange })) };
  }
}
export const registerActions = BridgeActions.registerActions;
