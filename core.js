// First Opening — deterministic core (zero-key path).
// Facts are decided here; the agent layer only orchestrates and explains.
// No function in this module accepts or emits a child's birthdate, name,
// address, or income. Age is handled as whole months / age band only.

export const AGE_BANDS = [
  { code: "infant", label: "Infant", minMonths: 0, maxMonths: 11 },
  { code: "toddler", label: "Toddler", minMonths: 12, maxMonths: 23 },
  { code: "twos", label: "Twos", minMonths: 24, maxMonths: 35 },
  { code: "preschool", label: "Preschool", minMonths: 36, maxMonths: 47 },
  { code: "pre_k", label: "Pre-K", minMonths: 48, maxMonths: 71 },
];

export const ZONES = ["north", "central", "south", "east", "west"];
// Adjacent-zone pairs (soft factor, never a hard kill).
const ADJACENT = new Set([
  "north|central", "central|south", "central|east", "central|west",
  "north|east", "north|west", "south|east", "south|west",
]);
export const zonesAdjacent = (a, b) =>
  a !== b && (ADJACENT.has(`${a}|${b}`) || ADJACENT.has(`${b}|${a}`));

const DAY = 86400000;
const HOUR = 3600000;

export function ageBandForMonths(months) {
  if (!Number.isFinite(months) || months < 0) return null;
  return AGE_BANDS.find((b) => months >= b.minMonths && months <= b.maxMonths) ?? null;
}

// Whole months between two dates, computed locally in the parent's browser.
// The birthdate itself never leaves this call.
export function monthsBetween(birthISO, onISO) {
  const b = new Date(birthISO), o = new Date(onISO);
  if (Number.isNaN(+b) || Number.isNaN(+o) || o < b) return null;
  let m = (o.getUTCFullYear() - b.getUTCFullYear()) * 12 + (o.getUTCMonth() - b.getUTCMonth());
  if (o.getUTCDate() < b.getUTCDate()) m -= 1;
  return m;
}

export function cutoffWarnings(months, startISO) {
  const warnings = [];
  const band = ageBandForMonths(months);
  if (!band) return warnings;
  const idx = AGE_BANDS.indexOf(band);
  const next = AGE_BANDS[idx + 1];
  if (next) {
    const monthsToNext = next.minMonths - months;
    if (monthsToNext <= 2) {
      warnings.push(
        `Turns into the ${next.label} band about ${monthsToNext} month(s) after the start date — ask about the room transition.`,
      );
    }
  }
  // Kindergarten cutoff: turns 5 on/before Sept 1 of the start year.
  const start = new Date(startISO);
  if (!Number.isNaN(+start) && months >= 57 && months <= 71) {
    const sept1 = Date.UTC(start.getUTCFullYear(), 8, 1);
    const fifthBirthdayApprox = +start + (60 - months) * 30.44 * DAY;
    if (fifthBirthdayApprox <= sept1) {
      warnings.push("May be kindergarten-eligible this fall; pre-K may be a short placement.");
    }
  }
  return warnings;
}

export function freshness(vacancy, now) {
  const expires = +new Date(vacancy.expires_at);
  const remainMs = expires - now;
  if (remainMs <= 0) return { state: "expired", remainMs };
  if (remainMs < 24 * HOUR) return { state: "expiring", remainMs };
  if (remainMs <= 72 * HOUR) return { state: "aging", remainMs };
  return { state: "fresh", remainMs };
}

export function validateVacancy(v) {
  const errors = [];
  if (!AGE_BANDS.some((b) => b.code === v.age_band)) errors.push("unknown age_band");
  if (!(v.spots >= 0)) errors.push("spots < 0");
  if (v.subsidy_spots > v.spots && v.spots > 0) errors.push("subsidy_spots > spots");
  if (!(+new Date(v.expires_at) > +new Date(v.published_at))) errors.push("expires_at <= published_at");
  return { ok: errors.length === 0, errors };
}

const FEE = { "$": 1, "$$": 2, "$$$": 3 };

function adjacentBand(a, b) {
  const ia = AGE_BANDS.findIndex((x) => x.code === a);
  const ib = AGE_BANDS.findIndex((x) => x.code === b);
  return ia >= 0 && ib >= 0 && Math.abs(ia - ib) === 1;
}

// criteria: { age_band, start_date, days[], flexible_days, needs_subsidy,
//             language, zone, budget_band }
// providers: [{ provider: {...}, vacancies: [...] }]
export function matchOpenings(criteria, providers, now = Date.now()) {
  const fit = [], waitlist = [], nearMiss = [];
  for (const { provider, vacancies } of providers) {
    for (const v of vacancies) {
      if (!validateVacancy(v).ok) continue;
      const fresh = freshness(v, now);
      if (fresh.state === "expired") continue; // never on the answer board

      const fails = [];
      if (v.age_band !== criteria.age_band) fails.push("age_band");
      const daysOk = criteria.flexible_days ||
        criteria.days.every((d) => v.schedule.includes(d));
      if (!daysOk) fails.push("schedule");
      if (criteria.needs_subsidy && !(v.subsidy_spots > 0)) fails.push("subsidy");
      if (criteria.language && !provider.languages.includes(criteria.language)) fails.push("language");
      if (provider.zone !== criteria.zone && !zonesAdjacent(provider.zone, criteria.zone)) fails.push("zone");
      const avail = +new Date(v.available_from);
      const start = +new Date(criteria.start_date);
      if (avail > start + 14 * DAY) fails.push("available_from");

      const base = { provider, vacancy: v, freshness: fresh, fails };
      if (v.spots === 0) {
        // Waitlist: waiting for a (subsidy) spot is the point, so a missing
        // subsidy spot and a future opening date do not disqualify; every
        // other hard rule still does.
        const wlFails = fails.filter((f) => f !== "subsidy" && f !== "available_from");
        if (v.waitlist_open && wlFails.length === 0) {
          waitlist.push({ ...base, score: score(criteria, provider, v, fresh, now),
            reasons: reasons(criteria, provider, v, fresh, now),
            cautions: cautions(criteria, provider, v, fresh) });
        }
        continue;
      }
      if (fails.length === 0) {
        fit.push({ ...base, score: score(criteria, provider, v, fresh, now),
          reasons: reasons(criteria, provider, v, fresh, now),
          cautions: cautions(criteria, provider, v, fresh) });
      } else if (fails.length === 1 && !(fails[0] === "age_band" && !adjacentBand(criteria.age_band, v.age_band))) {
        // A lone age-band miss only shows for a neighbouring band (cutoff
        // edge); a pre-K row is noise on a toddler search.
        nearMiss.push({ ...base, score: score(criteria, provider, v, fresh, now),
          reasons: reasons(criteria, provider, v, fresh, now),
          cautions: cautions(criteria, provider, v, fresh),
          whatWouldChange: whatWouldChange(fails[0], provider, v) });
      }
      // 2+ fails: not shown (noise).
    }
  }
  fit.sort((a, b) => b.score - a.score);
  waitlist.sort((a, b) => (a.vacancy.waitlist_length ?? 99) - (b.vacancy.waitlist_length ?? 99));
  nearMiss.sort((a, b) => b.score - a.score);
  return { fit, waitlist, nearMiss };
}

// Soft score 0–100, weights fixed by spec §3.4.
export function score(criteria, provider, v, fresh, now) {
  const freshPts = { fresh: 25, aging: 15, expiring: 6, expired: 0 }[fresh.state];
  const zonePts = provider.zone === criteria.zone ? 20
    : zonesAdjacent(provider.zone, criteria.zone) ? 10 : 0;
  const startDeltaDays = Math.abs((+new Date(v.available_from) - +new Date(criteria.start_date)) / DAY);
  const startPts = Math.max(0, 20 - Math.min(20, startDeltaDays));
  let feePts = 15;
  if (criteria.budget_band && FEE[provider.fee_band] && FEE[criteria.budget_band]) {
    feePts = Math.max(0, 15 - 7.5 * Math.abs(FEE[provider.fee_band] - FEE[criteria.budget_band]));
  }
  const openSlots = (v.tour_slots ?? []).filter((s) => s.booked < s.capacity && +new Date(s.starts_at) > now);
  const tourPts = openSlots.length > 0 ? 10 : 0;
  const wlPts = v.spots === 0 ? Math.max(0, 10 - (v.waitlist_length ?? 10)) : 10;
  return Math.round(freshPts + zonePts + startPts + feePts + tourPts + wlPts);
}

function reasons(criteria, provider, v, fresh, now) {
  const r = [];
  if (provider.accepts_subsidy && v.subsidy_spots > 0) r.push("Subsidy spot open");
  if (criteria.language && provider.languages.includes(criteria.language)) {
    r.push(criteria.language === "es" ? "Spanish-speaking staff" : "Language match");
  }
  if (provider.zone === criteria.zone) r.push("In your zone");
  const ageDays = Math.floor((now - +new Date(v.published_at)) / DAY);
  r.push(ageDays <= 0 ? "Posted today" : `Posted ${ageDays}d ago`);
  return r;
}

function cautions(criteria, provider, v, fresh) {
  const c = [];
  if (fresh.state === "expiring") {
    c.push(`Expires in ${Math.max(1, Math.round(fresh.remainMs / HOUR))} hours — confirm today`);
  } else if (fresh.state === "aging") {
    c.push("Listing is aging — confirm soon");
  }
  if (criteria.needs_subsidy && v.subsidy_spots === 1) c.push("Subsidy spots: 1 left");
  return c;
}

function whatWouldChange(fail, provider, v) {
  return {
    age_band: `Serves ${v.age_band.replace("_", "-")} here, not your child's band`,
    schedule: "Does not cover all the days you need",
    subsidy: v.waitlist_open ? "No subsidy spot right now — waitlist open" : "No subsidy spot right now",
    language: "No staff in your preferred language listed",
    zone: "Outside your zone and neighbouring zones",
    available_from: "Opens more than two weeks after your start date",
  }[fail];
}

// Week-granularity start window, e.g. "week of Dec 29". The exact date the
// parent picked never crosses to a provider.
export function startWindowLabel(startISO) {
  const d = new Date(startISO);
  if (Number.isNaN(+d)) return "flexible";
  const monday = new Date(d);
  monday.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  const label = monday.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  return `week of ${label}`;
}

// The ONLY payload that may cross to a provider agent. Six narrow fields;
// birthdate/name/address/income have no slot to leak through.
export function narrowPayload(criteria, requestId) {
  return {
    request_id: requestId,
    age_band: criteria.age_band,
    start_window: startWindowLabel(criteria.start_date),
    days: [...criteria.days],
    needs_subsidy: !!criteria.needs_subsidy,
    language: criteria.language ?? null,
    zone: criteria.zone,
  };
}

// Coarsening for bridge/agent responses (spec §4.5): never finer than the
// public board, no exact waitlist positions for outsiders.
export const coarsenSpots = (spots) => (spots >= 3 ? "3+" : String(Math.max(0, spots)));
export const subsidyState = (v) =>
  v.subsidy_spots > 0 ? "available" : v.waitlist_open ? "waitlist" : "none";
export const waitlistBand = (n) => (n < 3 ? "short" : n <= 6 ? "medium" : "long");

// Human countdown: "5d 3h", "19h", "42m", "expired".
export function formatCountdown(remainMs) {
  if (remainMs <= 0) return "expired";
  const mins = Math.round(remainMs / 60000);
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 48) return `${hours}h`;
  return `${Math.floor(hours / 24)}d ${hours % 24}h`;
}
export function postedAgo(publishedISO, now) {
  const days = Math.floor((now - +new Date(publishedISO)) / DAY);
  return days <= 0 ? "posted today" : days === 1 ? "posted 1d ago" : `posted ${days}d ago`;
}

// Subsidy document checklist from situation categories only (spec §3.6).
// Never asks income figures; framing is preparation, not adjudication.
export function documentChecklist(situation = {}) {
  const item = (id, title, where, alternative) => ({ id, title, where, alternative });
  const items = [
    item("birth-cert", "Child birth certificate or hospital record",
      "State vital records office", "Hospital birth record or passport"),
    item("address", "Proof of address",
      "Your mailbox", "Utility bill, lease, or benefits letter"),
    item("photo-id", "Photo ID for each parent or guardian",
      "DMV or consulate", "Passport or state ID"),
    item("immunization", "Child immunization record",
      "Pediatrician or state registry", "Clinic printout or school health form"),
  ];
  if (situation.employed) items.push(item("pay-stubs", "Recent pay stubs or employer letter with schedule",
    "Employer HR", "Offer letter showing start date and hours"));
  if (situation.job_seeking) items.push(item("job-search", "Job-search log or workforce-center registration",
    "Local workforce center", "Unemployment benefits letter"));
  if (situation.in_school) items.push(item("enrollment", "School enrollment and class schedule",
    "School registrar", "Acceptance letter with term dates"));
  if (situation.single_parent) items.push(item("household", "Household composition statement",
    "Self-written, signed", "Benefits case letter listing household"));
  items.push(situation.has_approval_letter
    ? item("approval", "Subsidy approval letter", "Your subsidy agency", "Caseworker email confirming approval")
    : item("application", "Subsidy application receipt",
        "Apply through your local Child Care Resource & Referral (CCR&R)",
        "Screenshot or confirmation number from the application portal"));
  return { framing: "Preparation checklist, not an eligibility determination.", items };
}

// Validate a whole provider payload before it reaches the board.
export function validateProviderData(data) {
  const errors = [];
  if (!data?.provider?.id) errors.push("missing provider.id");
  if (data?.provider && !ZONES.includes(data.provider.zone)) errors.push("unknown zone");
  for (const v of data?.vacancies ?? []) {
    const r = validateVacancy(v);
    if (!r.ok) errors.push(`${v.id ?? "?"}: ${r.errors.join(", ")}`);
  }
  return { ok: errors.length === 0, errors };
}

// Demo seed timestamps are anchored to generated_at; re-anchor them to the
// visit time so expiry branches hold whenever a judge opens the page
// (spec §3.7, disclosed in UI). Real (non-seed) data passes through.
export function reanchorSeed(data, now = Date.now()) {
  if (!data?.demo_seed || !data.generated_at) return data;
  const shift = now - +new Date(data.generated_at);
  if (!Number.isFinite(shift) || shift === 0) return data;
  const shiftISO = (iso) => new Date(+new Date(iso) + shift).toISOString();
  return {
    ...data,
    generated_at: new Date(now).toISOString(),
    vacancies: data.vacancies.map((v) => ({
      ...v,
      published_at: shiftISO(v.published_at),
      expires_at: shiftISO(v.expires_at),
      available_from: shiftISO(v.available_from).slice(0, 10),
      tour_slots: (v.tour_slots ?? []).map((s) => ({ ...s, starts_at: shiftISO(s.starts_at) })),
    })),
  };
}

// Reference code FO-<provider>-<6 chars> with a deterministic check char,
// so a mistyped code is detectable at the desk.
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export function makeReferenceCode(providerId, seed) {
  let h = 2166136261;
  const s = `${providerId}:${seed}`;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  let body = "";
  for (let i = 0; i < 5; i++) { h = Math.imul(h ^ (h >>> 13), 16777619); body += ALPHABET[(h >>> 0) % ALPHABET.length]; }
  const check = ALPHABET[[...body].reduce((a, ch) => a + ALPHABET.indexOf(ch), 0) % ALPHABET.length];
  return `FO-${providerId.toUpperCase().replace(/[^A-Z0-9]/g, "")}-${body}${check}`;
}
export function verifyReferenceCode(code) {
  const m = /^FO-[A-Z0-9]+-([A-Z2-9]{5})([A-Z2-9])$/.exec(code ?? "");
  if (!m) return false;
  const check = ALPHABET[[...m[1]].reduce((a, ch) => a + ALPHABET.indexOf(ch), 0) % ALPHABET.length];
  return check === m[2];
}

// Seed network, timestamps relative to `now` so the demo holds whenever a
// judge opens it. Fictional providers; disclosed as demo seed in the UI.
// NOTE: adjusted from spec §3.7 table — as written there, the prefilled
// judge search produced only one fit and zero near-miss/waitlist rows
// (Little Acorns' twos row failed age+language, Northside's preschool row
// failed age+subsidy, expired rows are hidden). Rows below make the judge
// path show all three groups in one query, as §3.7 intends.
export function seedProviders(now = Date.now()) {
  const iso = (ms) => new Date(ms).toISOString();
  const date = (ms) => iso(ms).slice(0, 10);
  const slot = (id, inDays, capacity = 2, booked = 0) => {
    const d = new Date(now + inDays * DAY);
    d.setUTCHours(17, 0, 0, 0); // 9am Pacific-ish, tidy tour times
    return { id, starts_at: d.toISOString(), capacity, booked };
  };
  return [
    {
      provider: { id: "sunrise-center", name: "Sunrise Child Care Center", type: "center",
        zone: "north", license_no: "LIC-DEMO-1042", languages: ["en", "es"],
        accepts_subsidy: true, fee_band: "$$" },
      vacancies: [
        { id: "sun-toddler-01", age_band: "toddler", spots: 2, subsidy_spots: 1,
          schedule: ["mon", "tue", "wed", "thu", "fri"], day_length: "full",
          available_from: date(now + 14 * DAY), published_at: iso(now - 2 * DAY),
          expires_at: iso(now + 12 * DAY), waitlist_open: true, waitlist_length: 1,
          tour_slots: [slot("sun-t1", 2), slot("sun-t2", 4, 2, 2), slot("sun-t3", 6)],
          notes: "Toddler room, two teachers, outdoor play daily." },
        { id: "sun-preschool-wl", age_band: "preschool", spots: 0, subsidy_spots: 0,
          schedule: ["mon", "tue", "wed", "thu", "fri"], day_length: "full",
          available_from: date(now + 30 * DAY), published_at: iso(now - 5 * DAY),
          expires_at: iso(now + 9 * DAY), waitlist_open: true, waitlist_length: 2,
          tour_slots: [slot("sun-t4", 5)], notes: "Preschool waitlist." },
        { id: "sun-infant-01", age_band: "infant", spots: 1, subsidy_spots: 0,
          schedule: ["mon", "tue", "wed", "thu", "fri"], day_length: "full",
          available_from: date(now + 7 * DAY), published_at: iso(now - 13 * DAY),
          expires_at: iso(now + 19 * HOUR), waitlist_open: true, waitlist_length: 0,
          tour_slots: [slot("sun-t5", 1)], notes: "One infant opening, confirm fast." },
      ],
    },
    {
      provider: { id: "little-acorns", name: "Little Acorns Family Child Care", type: "family",
        zone: "north", license_no: "LIC-DEMO-2210", languages: ["en"],
        accepts_subsidy: true, fee_band: "$" },
      vacancies: [
        // Near-miss for the judge search: everything fits except language.
        { id: "aco-toddler-01", age_band: "toddler", spots: 1, subsidy_spots: 1,
          schedule: ["mon", "tue", "wed", "thu", "fri"], day_length: "full",
          available_from: date(now + 10 * DAY), published_at: iso(now - 1 * DAY),
          expires_at: iso(now + 13 * DAY), waitlist_open: true, waitlist_length: 0,
          tour_slots: [slot("aco-t1", 3), slot("aco-t2", 5)],
          notes: "Small family setting, mixed-age play." },
        // Expired: visible (greyed) on the provider board, never on answers.
        { id: "aco-twos-old", age_band: "twos", spots: 1, subsidy_spots: 0,
          schedule: ["mon", "tue", "wed", "thu", "fri"], day_length: "full",
          available_from: date(now - 20 * DAY), published_at: iso(now - 16 * DAY),
          expires_at: iso(now - 2 * DAY), waitlist_open: false, waitlist_length: 0,
          tour_slots: [], notes: "Expired listing kept for the provider board demo." },
        // Aging branch.
        { id: "aco-preschool-01", age_band: "preschool", spots: 1, subsidy_spots: 1,
          schedule: ["mon", "wed", "fri"], day_length: "either",
          available_from: date(now + 21 * DAY), published_at: iso(now - 12 * DAY),
          expires_at: iso(now + 48 * HOUR), waitlist_open: true, waitlist_length: 0,
          tour_slots: [slot("aco-t3", 4)], notes: "Part-week preschool place." },
      ],
    },
    {
      provider: { id: "northside-headstart", name: "Northside Head Start & Preschool Co-op",
        type: "head_start", zone: "central", license_no: "LIC-DEMO-0875",
        languages: ["en", "es"], accepts_subsidy: true, fee_band: "$" },
      vacancies: [
        { id: "nor-prek-01", age_band: "pre_k", spots: 3, subsidy_spots: 3,
          schedule: ["mon", "tue", "wed", "thu", "fri"], day_length: "full",
          available_from: date(now + 14 * DAY), published_at: iso(now - 3 * DAY),
          expires_at: iso(now + 11 * DAY), waitlist_open: true, waitlist_length: 4,
          tour_slots: [slot("nor-t1", 2), slot("nor-t2", 7)], notes: "Pre-K classroom." },
        // Near-miss for the judge search: right band/language, no subsidy spot.
        { id: "nor-toddler-01", age_band: "toddler", spots: 1, subsidy_spots: 0,
          schedule: ["mon", "tue", "wed", "thu", "fri"], day_length: "full",
          available_from: date(now + 18 * DAY), published_at: iso(now - 2 * DAY),
          expires_at: iso(now + 12 * DAY), waitlist_open: true, waitlist_length: 3,
          tour_slots: [slot("nor-t3", 3)], notes: "Toddler place, subsidy places full." },
        // Waitlist row for the judge search.
        { id: "nor-toddler-wl", age_band: "toddler", spots: 0, subsidy_spots: 0,
          schedule: ["mon", "tue", "wed", "thu", "fri"], day_length: "full",
          available_from: date(now + 45 * DAY), published_at: iso(now - 4 * DAY),
          expires_at: iso(now + 10 * DAY), waitlist_open: true, waitlist_length: 2,
          tour_slots: [slot("nor-t4", 6)], notes: "Toddler subsidy waitlist." },
      ],
    },
  ];
}

// The prefilled judge search (spec §5.3 / §3.7).
export function judgeCriteria(now = Date.now()) {
  return {
    age_band: "toddler",
    start_date: new Date(now + 21 * DAY).toISOString().slice(0, 10),
    days: ["mon", "tue", "wed", "thu", "fri"],
    flexible_days: false,
    needs_subsidy: true,
    language: "es",
    zone: "north",
    budget_band: "$$",
  };
}
