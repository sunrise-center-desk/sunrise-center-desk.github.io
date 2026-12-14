
// Provider desk actions. Consequential writes are irreversible so the
// runtime asks the visitor to confirm first.
import { App } from "./app.js";

const S = (props, required) => ({ type: "object", additionalProperties: false,
  properties: props, ...(required ? { required } : {}) });
const str = (description, extra = {}) => ({ type: "string", description, ...extra });

class SiteActions {
  static registerActions(actions) {
    const defs = [
      { name: "get_provider_state", effect: "read", inputSchema: S({}),
        description: "Read this provider's details, opening counts and board version. Call before answering or changing anything.",
        execute: () => App.page.getState() },
      { name: "list_vacancies", effect: "read", inputSchema: S({}),
        description: "List this provider's published openings with freshness state and expiry times.",
        execute: () => App.page.listVacancies() },
      { name: "check_openings", effect: "read",
        inputSchema: S({ age_band: str("Age band code.", { enum: ["infant", "toddler", "twos", "preschool", "pre_k"] }),
          start_window: str("Start window, week granularity."), days: { type: "array", items: { type: "string" } },
          needs_subsidy: { type: "boolean" }, language: str("Language code."), zone: str("Coarse zone.") }),
        description: "Check this provider against narrow fields only (age band, start window, days, subsidy need, language, zone). Returns coarsened fit, waitlist and tour facts.",
        execute: (a) => checkOpenings(a) },
      { name: "publish_vacancy", effect: "irreversible",
        inputSchema: S({ age_band: str("Age band code.", { enum: ["infant", "toddler", "twos", "preschool", "pre_k"] }),
          spots: { type: "integer", minimum: 0, maximum: 30 }, subsidy_spots: { type: "integer", minimum: 0, maximum: 30 },
          valid_days: { type: "integer", minimum: 1, maximum: 30 }, notes: str("Short public note.") }, ["age_band", "spots"]),
        description: "Publish a new opening on this provider's board. The browser asks the visitor to confirm.",
        execute: (a) => App.page.publishVacancy(a) },
      { name: "renew_vacancy", effect: "write",
        inputSchema: S({ vacancy_id: str("Vacancy id.") }, ["vacancy_id"]),
        description: "Renew an opening for 14 more days (still open).",
        execute: (a) => App.page.renewVacancy(a) },
      { name: "mark_filled", effect: "irreversible",
        inputSchema: S({ vacancy_id: str("Vacancy id.") }, ["vacancy_id"]),
        description: "Mark an opening filled or closed. The browser asks the visitor to confirm.",
        execute: (a) => App.page.markFilled(a) },
      { name: "close_vacancy", effect: "irreversible",
        inputSchema: S({ vacancy_id: str("Vacancy id.") }, ["vacancy_id"]),
        description: "Close an opening entirely (expired immediately, waitlist closed). The browser asks the visitor to confirm.",
        execute: (a) => App.page.closeVacancy(a) },
      { name: "join_waitlist", effect: "irreversible",
        inputSchema: S({ vacancy_id: str("Vacancy id."), name: str("Parent name, given on this site only."),
          phone: str("Parent phone, given on this site only.") }, ["vacancy_id"]),
        description: "Join this opening's waitlist on this provider's site and return a reference code and position. Contact details stay on this site. The browser asks the visitor to confirm.",
        execute: (a) => App.page.joinWaitlist(a) },
      { name: "request_tour", effect: "irreversible",
        inputSchema: S({ vacancy_id: str("Vacancy id."), name: str("Parent name, given on this site only."),
          phone: str("Parent phone, given on this site only."), slot_id: str("Tour slot id, optional."),
          expectedVersion: { type: "integer", minimum: 0 } }, ["vacancy_id"]),
        description: "Reserve a tour on this provider's site and return a reference code. Contact details stay on this site. The browser asks the visitor to confirm.",
        execute: (a) => App.page.requestTour(a) },
      { name: "cancel_tour", effect: "irreversible",
        inputSchema: S({ reference_code: str("Reference code from the reservation.") }, ["reference_code"]),
        description: "Cancel a tour by reference code. The browser asks the visitor to confirm.",
        execute: (a) => App.page.cancelTour(a) },
      { name: "export_records", effect: "read", inputSchema: S({}),
        description: "Export this provider's vacancies.json for redeploying the static site.",
        execute: () => App.page.exportRecords() },
    ];
    for (const d of defs) actions.register(d);
  }
}

import { matchOpenings, seedProviders, coarsenSpots, subsidyState, waitlistBand } from "./core.js";
import { PEERS } from "./peers.js";
function checkOpenings(a) {
  const criteria = { age_band: a.age_band, start_date: a.start_window || new Date().toISOString().slice(0, 10),
    days: a.days || ["mon", "tue", "wed", "thu", "fri"], flexible_days: false,
    needs_subsidy: !!a.needs_subsidy, language: a.language || null, zone: a.zone || "north" };
  const seed = seedProviders().find((s) => s.provider.id === PEERS.self.id);
  const board = matchOpenings(criteria, [seed]);
  const coarse = (r) => ({ age_band: r.vacancy.age_band,
    spots: coarsenSpots(r.vacancy.spots), subsidy: subsidyState(r.vacancy),
    fee_band: r.provider.fee_band, expires_at: r.vacancy.expires_at,
    reasons: r.reasons, cautions: r.cautions });
  return { ok: true, provider: seed.provider.name, fit: board.fit.map(coarse),
    waitlist: board.waitlist.map((r) => ({ ...coarse(r),
      waitlist_band: waitlistBand(r.vacancy.waitlist_length) })),
    near_miss: board.nearMiss.map((r) => ({ ...coarse(r), whatWouldChange: r.whatWouldChange })) };
}
export const registerActions = SiteActions.registerActions;
