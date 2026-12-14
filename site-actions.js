
// Provider desk actions. Consequential writes are irreversible so the
// runtime asks the visitor to confirm first.
import { App } from "./app.js";

const S = (props, required) => ({ type: "object", additionalProperties: false,
  properties: props, ...(required ? { required } : {}) });
const str = (description, extra = {}) => ({ type: "string", description, ...extra });

// Every action: never throws to the model, never returns undefined,
// result JSON capped well under the 64KB spec limit.
const guard = (fn) => async (a) => {
  try {
    const result = await fn(a ?? {});
    if (result === undefined) return { ok: false, reason: "Action returned nothing.", field: "result" };
    if (JSON.stringify(result).length > 60000) {
      return { ok: false, reason: "Result too large; ask for a narrower slice.", field: "result" };
    }
    return result;
  } catch (error) {
    return { ok: false, reason: "Action failed: " + (error?.message || "unknown"), field: "action" };
  }
};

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
          start_window: str("Start window, week granularity, e.g. week of Dec 29."),
          days: { type: "array", items: { type: "string", enum: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] } },
          needs_subsidy: { type: "boolean" }, language: str("Language code."),
          zone: str("Coarse zone.", { enum: ["north", "central", "south", "east", "west"] }) }, ["age_band"]),
        description: "Check this provider against narrow fields only (age band, start window, days, subsidy need, language, zone). Returns coarsened fit, waitlist and tour facts.",
        execute: (a) => checkOpenings(a) },
      { name: "publish_vacancy", effect: "irreversible",
        inputSchema: S({ age_band: str("Age band code.", { enum: ["infant", "toddler", "twos", "preschool", "pre_k"] }),
          spots: { type: "integer", minimum: 0, maximum: 30 }, subsidy_spots: { type: "integer", minimum: 0, maximum: 30 },
          days: { type: "array", items: { type: "string", enum: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] } },
          available_from: str("Available from YYYY-MM-DD."),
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
        inputSchema: S({ vacancy_id: str("Vacancy id.") }, ["vacancy_id"]),
        description: "Join this opening's waitlist and return a reference code and position. Never collect name or phone in chat; the parent adds contact details in this site's form. The browser asks the visitor to confirm.",
        execute: (a) => App.page.joinWaitlist(a) },
      { name: "request_tour", effect: "irreversible",
        inputSchema: S({ vacancy_id: str("Vacancy id."), slot_id: str("Tour slot id, optional."),
          expectedVersion: { type: "integer", minimum: 0 } }, ["vacancy_id"]),
        description: "Reserve a tour on this provider's site and return a reference code. Never collect name or phone in chat; the parent adds contact details in this site's form. The browser asks the visitor to confirm.",
        execute: (a) => App.page.requestTour(a) },
      { name: "cancel_tour", effect: "irreversible",
        inputSchema: S({ reference_code: str("Reference code from the reservation.") }, ["reference_code"]),
        description: "Cancel a tour by reference code. The browser asks the visitor to confirm.",
        execute: (a) => App.page.cancelTour(a) },
      { name: "export_records", effect: "read", inputSchema: S({}),
        description: "Export this provider's vacancies.json and request codes for redeploying the static site. Contact details are never included.",
        execute: () => App.page.exportRecords() },
    ];
    for (const d of defs) actions.register({ ...d, execute: guard(d.execute) });
  }
}

import { seedProviders, checkOpeningsCoarse, reanchorSeed } from "./core.js";
import { PEERS } from "./peers.js";
const CUSTOM_SEED = null;
function checkOpenings(a) {
  const seed = CUSTOM_SEED
    ? reanchorSeed(structuredClone(CUSTOM_SEED))
    : seedProviders().find((x) => x.provider.id === PEERS.self.id);
  return checkOpeningsCoarse(a, seed);
}
export const registerActions = SiteActions.registerActions;
