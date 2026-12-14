
// Sunrise Child Care Center desk page object. Buttons and agent actions share methods.
// Contact details live only in this origin's localStorage; the coordination
// desk receives a reference code via postMessage (origin-checked there).
import { seedProviders, freshness, makeReferenceCode, verifyReferenceCode,
  validateVacancy, formatCountdown, postedAgo, coarsenSpots, subsidyState,
  waitlistBand, reanchorSeed, DAY_CODES } from "./core.js";
import { PEERS } from "./peers.js";

const SEED_INDEX = 0;
const CUSTOM_SEED = null;
const store = {
  get(key, fallback) { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } },
  set(key, value) { localStorage.setItem(key, JSON.stringify(value)); },
};
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const BAND = { infant: "Infant", toddler: "Toddler", twos: "Twos", preschool: "Preschool", pre_k: "Pre-K" };
const TYPE = { center: "Child care center", family: "Family child care", head_start: "Head Start", co_op: "Co-op" };
const LANG = { en: "English", es: "Spanish" };

function loadData() {
  const overlay = store.get("fo_provider_overlay", null);
  if (overlay && overlay.edited) return overlay;
  if (CUSTOM_SEED) {
    const data = reanchorSeed(structuredClone(CUSTOM_SEED));
    return { provider: data.provider, vacancies: data.vacancies,
      demo_seed: !!data.demo_seed, edited: false };
  }
  const seed = seedProviders()[SEED_INDEX];
  return { provider: seed.provider, vacancies: seed.vacancies, demo_seed: true, edited: false };
}
function saveData(data) { data.edited = true; store.set("fo_provider_overlay", data); }
function logActivity(text) {
  const log = store.get("fo_activity", []);
  log.unshift({ at: new Date().toISOString(), text });
  store.set("fo_activity", log.slice(0, 30));
}

export class App {
  static page = {
    data: loadData(),
    version: 0,

    getState() {
      const d = App.page.data;
      const now = Date.now();
      return { provider: d.provider, version: App.page.version,
        counts: { vacancies: d.vacancies.length,
          open: d.vacancies.filter((v) => v.spots > 0 && freshness(v, now).state !== "expired").length,
          expired: d.vacancies.filter((v) => freshness(v, now).state === "expired").length,
          tours: store.get("fo_tours", []).filter((t) => t.status === "reserved").length,
          waitlist: store.get("fo_waitlist", []).length } };
    },

    // Agent-facing list: coarsened counts, same as the bridge. The page
    // board itself reads App.page.data directly (provider's own view).
    listVacancies() {
      const now = Date.now();
      return { ok: true, provider: App.page.data.provider,
        vacancies: App.page.data.vacancies.map((v) => ({
          id: v.id, age_band: v.age_band, spots: coarsenSpots(v.spots),
          subsidy: subsidyState(v), schedule: v.schedule, day_length: v.day_length,
          available_from: v.available_from, published_at: v.published_at,
          expires_at: v.expires_at, freshness: freshness(v, now).state,
          waitlist_open: v.waitlist_open, waitlist_band: waitlistBand(v.waitlist_length || 0),
          tour_times: (v.tour_slots || []).filter((t) => t.booked < t.capacity && +new Date(t.starts_at) > now)
            .map((t) => t.starts_at), notes: v.notes })) };
    },

    publishVacancy(args) {
      if (args.days !== undefined && (!Array.isArray(args.days) || args.days.some((d) => !DAY_CODES.includes(d)))) {
        return { ok: false, reason: "days must be day codes mon-sun.", field: "days" };
      }
      if (!Number.isInteger(args.spots) || args.spots < 0 || args.spots > 30) {
        return { ok: false, reason: "spots must be 0-30.", field: "spots" };
      }
      const now = Date.now();
      const v = { id: "vac-" + Math.random().toString(36).slice(2, 8),
        age_band: args.age_band, spots: args.spots, subsidy_spots: args.subsidy_spots || 0,
        schedule: args.days || ["mon", "tue", "wed", "thu", "fri"], day_length: "full",
        available_from: args.available_from || new Date(now).toISOString().slice(0, 10),
        published_at: new Date(now).toISOString(),
        expires_at: new Date(now + (args.valid_days || 14) * 86400000).toISOString(),
        waitlist_open: true, waitlist_length: 0,
        tour_slots: [2, 4, 6].map((d, i) => ({ id: "slot-" + i,
          starts_at: new Date(now + d * 86400000).toISOString(), capacity: 2, booked: 0 })),
        notes: String(args.notes || "").slice(0, 200) };
      const check = validateVacancy(v);
      if (!check.ok) return { ok: false, reason: "Invalid opening: " + check.errors.join(", "), field: "vacancy" };
      App.page.data.vacancies.push(v);
      App.page.version += 1; saveData(App.page.data);
      logActivity("Published " + v.age_band + " opening (" + v.spots + " spots), expires " + v.expires_at.slice(0, 10));
      render();
      return { ok: true, vacancy: v, version: App.page.version };
    },

    renewVacancy(args) {
      const v = App.page.data.vacancies.find((x) => x.id === args.vacancy_id);
      if (!v) return { ok: false, reason: "No such vacancy.", field: "vacancy_id" };
      const now = Date.now();
      v.published_at = new Date(now).toISOString();
      v.expires_at = new Date(now + (args.valid_days || 14) * 86400000).toISOString();
      if (v.spots === 0) v.spots = 1;
      App.page.version += 1; saveData(App.page.data);
      logActivity("Renewed " + v.id + " until " + v.expires_at.slice(0, 10));
      render();
      return { ok: true, vacancy: v, version: App.page.version };
    },

    markFilled(args) {
      const v = App.page.data.vacancies.find((x) => x.id === args.vacancy_id);
      if (!v) return { ok: false, reason: "No such vacancy.", field: "vacancy_id" };
      v.spots = 0; v.subsidy_spots = 0;
      App.page.version += 1; saveData(App.page.data);
      logActivity("Marked " + v.id + " filled/closed");
      render();
      return { ok: true, vacancy: v, version: App.page.version };
    },

    closeVacancy(args) {
      const v = App.page.data.vacancies.find((x) => x.id === args.vacancy_id);
      if (!v) return { ok: false, reason: "No such vacancy.", field: "vacancy_id" };
      v.expires_at = new Date(Date.now() - 1000).toISOString();
      v.spots = 0; v.subsidy_spots = 0; v.waitlist_open = false;
      App.page.version += 1; saveData(App.page.data);
      logActivity("Closed " + v.id);
      render();
      return { ok: true, vacancy: v, version: App.page.version };
    },

    requestTour(args) {
      if (args.expectedVersion !== undefined && args.expectedVersion !== App.page.version) {
        return { ok: false, reason: "The board changed since you read it; read again and retry.", field: "expectedVersion" };
      }
      const v = App.page.data.vacancies.find((x) => x.id === args.vacancy_id);
      if (!v) return { ok: false, reason: "No such vacancy.", field: "vacancy_id" };
      if (freshness(v, Date.now()).state === "expired") {
        return { ok: false, reason: "That opening has expired; pick a current one.", field: "vacancy_id" };
      }
      let slot = null;
      if (args.slot_id) {
        slot = (v.tour_slots || []).find((s) => s.id === args.slot_id);
        if (!slot) return { ok: false, reason: "No such tour time.", field: "slot_id" };
        if (slot.booked >= slot.capacity) {
          return { ok: false, reason: "That tour time is full; pick another.", field: "slot_id" };
        }
        slot.booked += 1;
        saveData(App.page.data);
      }
      const tours = store.get("fo_tours", []);
      const code = makeReferenceCode(App.page.data.provider.id,
        args.vacancy_id + ":" + tours.length + ":" + Date.now());
      tours.push({ code, vacancy_id: args.vacancy_id, slot_id: args.slot_id || null,
        tour_at: slot ? slot.starts_at : null, name: args.name || null,
        phone: args.phone || null, request_id: args.request_id || null,
        at: new Date().toISOString(), status: "reserved" });
      store.set("fo_tours", tours);
      App.page.version += 1;
      logActivity("Tour reserved " + code + " for " + v.id);
      render();
      return { ok: true, reference_code: code, provider: App.page.data.provider.name,
        tour_at: slot ? slot.starts_at : null,
        note: "Show this code at the tour. Contact details stay on this site." };
    },

    joinWaitlist(args) {
      const v = App.page.data.vacancies.find((x) => x.id === args.vacancy_id);
      if (!v) return { ok: false, reason: "No such vacancy.", field: "vacancy_id" };
      if (!v.waitlist_open) return { ok: false, reason: "Waitlist is closed for that opening.", field: "vacancy_id" };
      const list = store.get("fo_waitlist", []);
      const code = makeReferenceCode(App.page.data.provider.id, "wl:" + args.vacancy_id + ":" + list.length + ":" + Date.now());
      const position = (v.waitlist_length || 0) + list.filter((w) => w.vacancy_id === v.id).length + 1;
      list.push({ code, vacancy_id: v.id, name: args.name || null, phone: args.phone || null,
        position, at: new Date().toISOString(), status: "waiting" });
      store.set("fo_waitlist", list);
      App.page.version += 1;
      logActivity("Waitlist join " + code + " for " + v.id + " (position " + position + ")");
      render();
      return { ok: true, reference_code: code, provider: App.page.data.provider.name, position,
        note: "Position as of joining; the provider confirms changes. Contact details stay on this site." };
    },

    cancelTour(args) {
      if (!verifyReferenceCode(args.reference_code)) {
        return { ok: false, reason: "That reference code does not check out; re-read it and retry.", field: "reference_code" };
      }
      const tours = store.get("fo_tours", []);
      const tour = tours.find((t) => t.code === args.reference_code && t.status === "reserved");
      if (!tour) return { ok: false, reason: "No active tour with that code.", field: "reference_code" };
      tour.status = "cancelled";
      const v = App.page.data.vacancies.find((x) => x.id === tour.vacancy_id);
      const slot = v && (v.tour_slots || []).find((s) => s.id === tour.slot_id);
      if (slot && slot.booked > 0) { slot.booked -= 1; saveData(App.page.data); }
      store.set("fo_tours", tours);
      App.page.version += 1;
      logActivity("Tour cancelled " + args.reference_code);
      render();
      return { ok: true, reference_code: args.reference_code, status: "cancelled" };
    },

    setTourStatus(args) {
      const tours = store.get("fo_tours", []);
      const tour = tours.find((t) => t.code === args.reference_code);
      if (!tour) return { ok: false, reason: "No tour with that code.", field: "reference_code" };
      if (!["reserved", "confirmed", "declined", "cancelled"].includes(args.status)) {
        return { ok: false, reason: "Unknown status.", field: "status" };
      }
      tour.status = args.status;
      store.set("fo_tours", tours);
      App.page.version += 1;
      logActivity("Tour " + args.reference_code + " -> " + args.status);
      render();
      return { ok: true, reference_code: args.reference_code, status: args.status };
    },

    // Contact details never go to the agent: only the page's own export
    // buttons pass include_contacts. The agent action cannot.
    exportRecords(args = {}) {
      const tours = store.get("fo_tours", []);
      const waitlist = store.get("fo_waitlist", []);
      const contact = (x) => args.include_contacts ? x || "" : "";
      const csvRows = [["kind", "reference_code", "vacancy_id", "tour_at", "name", "phone", "status", "at"]];
      for (const t of tours) csvRows.push(["tour", t.code, t.vacancy_id, t.tour_at || "", contact(t.name), contact(t.phone), t.status, t.at]);
      for (const w of waitlist) csvRows.push(["waitlist", w.code, w.vacancy_id, "", contact(w.name), contact(w.phone), w.status, w.at]);
      const csv = csvRows.map((r) => r.map((c) => '"' + String(c).replace(/"/g, '""') + '"').join(",")).join("\n");
      return { ok: true,
        vacancies_json: { provider: App.page.data.provider, vacancies: App.page.data.vacancies,
          generated_at: new Date().toISOString(), demo_seed: true },
        requests_csv: csv };
    },
  };
}

function vacancyCard(v, now) {
  const f = freshness(v, now);
  const slots = (v.tour_slots || []).filter((s) => +new Date(s.starts_at) > now);
  return '<article class="card' + (f.state === "expired" ? " expired" : "") + '"><h3>'
    + esc(BAND[v.age_band] || v.age_band) + " — " + v.spots + " spot(s)"
    + (v.subsidy_spots ? ", " + v.subsidy_spots + " subsidy" : "") + "</h3>"
    + '<p class="' + f.state + '">' + (f.state === "expired"
      ? "Expired — no longer shown to parents"
      : esc(postedAgo(v.published_at, now)) + " · expires in " + formatCountdown(f.remainMs)) + "</p>"
    + '<p class="meta">Available from ' + esc(v.available_from) + " · " + esc(v.schedule.join(", "))
    + (v.waitlist_open ? " · waitlist open (" + v.waitlist_length + ")" : "") + "</p>"
    + (v.notes ? "<p>" + esc(v.notes) + "</p>" : "")
    + (slots.length ? '<p class="meta">Tour times: ' + slots.map((s) =>
        esc(new Date(s.starts_at).toLocaleString()) + " (" + (s.capacity - s.booked) + " left)").join(" · ") + "</p>" : "")
    + '<p><button class="secondary small" data-renew="' + esc(v.id) + '">Still open — renew</button> '
    + '<button class="secondary small" data-filled="' + esc(v.id) + '">Mark filled</button> '
    + '<button class="secondary small" data-close="' + esc(v.id) + '">Close</button></p></article>';
}

function render() {
  const d = App.page.data;
  const p = d.provider;
  document.querySelector("#provider-meta").innerHTML =
    esc(TYPE[p.type] || p.type) + " · " + esc(p.zone) + " zone · "
    + p.languages.map((l) => esc(LANG[l] || l)).join(", ")
    + " · fee band " + esc(p.fee_band)
    + (p.accepts_subsidy ? " · accepts subsidy" : "")
    + "<br>License " + esc(p.license_no) + " (provider-reported, not verified)";
  const now = Date.now();
  const sorted = [...d.vacancies].sort((a, b) =>
    (freshness(a, now).state === "expired") - (freshness(b, now).state === "expired"));
  document.querySelector("#board").innerHTML = '<div class="grid">'
    + sorted.map((v) => vacancyCard(v, now)).join("") + "</div>";
  const select = document.querySelector("#tour-vacancy");
  const previous = select.value;
  select.innerHTML = d.vacancies
    .filter((v) => freshness(v, now).state !== "expired")
    .map((v) => '<option value="' + esc(v.id) + '">' + esc(BAND[v.age_band] || v.age_band)
      + " — " + v.spots + " spot(s)" + (v.waitlist_open ? ", waitlist open" : "") + "</option>").join("");
  if (previous) select.value = previous;
  renderSlots();
  document.querySelectorAll("[data-renew]").forEach((b) => b.addEventListener("click", () => App.page.renewVacancy({ vacancy_id: b.dataset.renew })));
  document.querySelectorAll("[data-filled]").forEach((b) => b.addEventListener("click", () => App.page.markFilled({ vacancy_id: b.dataset.filled })));
  document.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => App.page.closeVacancy({ vacancy_id: b.dataset.close })));
  renderInbox(); renderWaitlist(); renderActivity();
}

function renderSlots() {
  const v = App.page.data.vacancies.find((x) => x.id === document.querySelector("#tour-vacancy").value);
  const now = Date.now();
  const slots = (v?.tour_slots || []).filter((s) => +new Date(s.starts_at) > now);
  document.querySelector("#tour-slot").innerHTML = slots.length
    ? slots.map((s) => '<option value="' + esc(s.id) + '"' + (s.booked >= s.capacity ? " disabled" : "")
        + ">" + esc(new Date(s.starts_at).toLocaleString())
        + (s.booked >= s.capacity ? " (full)" : " (" + (s.capacity - s.booked) + " left)") + "</option>").join("")
    : '<option value="">No tour times listed — provider will confirm</option>';
}

function renderInbox() {
  const tours = store.get("fo_tours", []);
  document.querySelector("#inbox").innerHTML = tours.length
    ? "<table><thead><tr><th>Code</th><th>Opening</th><th>Tour time</th><th>Contact (this site only)</th><th>Status</th><th></th></tr></thead><tbody>"
      + tours.map((t) => "<tr><td>" + esc(t.code) + "</td><td>" + esc(t.vacancy_id) + "</td><td>"
        + esc(t.tour_at ? new Date(t.tour_at).toLocaleString() : "—") + "</td><td>"
        + esc([t.name, t.phone].filter(Boolean).join(" · ") || "—") + "</td><td>" + esc(t.status) + "</td>"
        + '<td><button class="secondary small" data-confirm="' + esc(t.code) + '">Confirm</button> '
        + '<button class="secondary small" data-decline="' + esc(t.code) + '">Decline</button></td></tr>').join("")
      + "</tbody></table>"
    : '<p class="empty">No tour requests yet.</p>';
  document.querySelectorAll("[data-confirm]").forEach((b) => b.addEventListener("click", () =>
    App.page.setTourStatus({ reference_code: b.dataset.confirm, status: "confirmed" })));
  document.querySelectorAll("[data-decline]").forEach((b) => b.addEventListener("click", () =>
    App.page.setTourStatus({ reference_code: b.dataset.decline, status: "declined" })));
}

function renderWaitlist() {
  const list = store.get("fo_waitlist", []);
  document.querySelector("#waitlist-view").innerHTML = list.length
    ? "<table><thead><tr><th>Code</th><th>Opening</th><th>Position</th><th>Contact (this site only)</th><th>Status</th></tr></thead><tbody>"
      + list.map((w) => "<tr><td>" + esc(w.code) + "</td><td>" + esc(w.vacancy_id) + "</td><td>"
        + w.position + "</td><td>" + esc([w.name, w.phone].filter(Boolean).join(" · ") || "—")
        + "</td><td>" + esc(w.status) + "</td></tr>").join("") + "</tbody></table>"
    : '<p class="empty">No waitlist joins yet.</p>';
}

function renderActivity() {
  const log = store.get("fo_activity", []);
  document.querySelector("#activity").innerHTML = log.length
    ? log.slice(0, 8).map((e) => '<p class="meta">' + esc(e.at.slice(0, 16).replace("T", " ")) + " · " + esc(e.text) + "</p>").join("")
    : '<p class="empty">No activity yet.</p>';
}

function returnCode(result, kind) {
  const mainOrigin = new URL(PEERS.main.origin).origin;
  if (window.opener) {
    window.opener.postMessage({ type: "first-opening:reference", kind,
      reference_code: result.reference_code, tour_at: result.tour_at || null }, mainOrigin);
  }
}

if (typeof window !== "undefined") {
  render();
  const params = new URLSearchParams(location.search);
  if (params.get("tour")) {
    const select = document.querySelector("#tour-vacancy");
    if ([...select.options].some((o) => o.value === params.get("tour"))) {
      select.value = params.get("tour"); renderSlots();
    }
    document.querySelector("#prefill-note").innerHTML =
      '<p class="warn">From First Opening: age band <strong>' + esc(params.get("age_band") || "")
      + "</strong>, request " + esc(params.get("request_id") || "")
      + ". Only those fields came with you — add your contact details here, on this site only.</p>";
  }
  document.querySelector("#tour-vacancy").addEventListener("change", renderSlots);
  const pubPreview = () => {
    const days = Number(document.querySelector("#pub-valid").value);
    document.querySelector("#pub-preview").textContent =
      "This listing expires " + new Date(Date.now() + days * 86400000).toDateString()
      + " — renew with one tap before then, or it removes itself.";
  };
  document.querySelector("#pub-valid").addEventListener("change", pubPreview);
  pubPreview();
  document.querySelector("#publish").addEventListener("click", () => {
    const result = App.page.publishVacancy({
      age_band: document.querySelector("#pub-age").value,
      spots: Number(document.querySelector("#pub-spots").value),
      subsidy_spots: Number(document.querySelector("#pub-subsidy").value),
      available_from: document.querySelector("#pub-from").value || undefined,
      valid_days: Number(document.querySelector("#pub-valid").value),
      notes: document.querySelector("#pub-notes").value,
    });
    document.querySelector("#publish-note").textContent = result.ok
      ? "Published. It is on the board above and in the export."
      : result.reason;
  });
  document.querySelector("#tour-book").addEventListener("click", () => {
    const result = App.page.requestTour({
      vacancy_id: document.querySelector("#tour-vacancy").value,
      slot_id: document.querySelector("#tour-slot").value || undefined,
      name: document.querySelector("#tour-name").value,
      phone: document.querySelector("#tour-phone").value,
      request_id: params.get("request_id") || undefined,
    });
    document.querySelector("#tour-result").innerHTML = result.ok
      ? '<p>Tour reserved' + (result.tour_at ? " for " + esc(new Date(result.tour_at).toLocaleString()) : "")
        + '. Reference code:</p><p class="big-code">' + esc(result.reference_code) + "</p>"
        + "<p>Sent back to First Opening if you came from there; otherwise add it to your plan manually.</p>"
      : "<p>" + esc(result.reason) + "</p>";
    if (result.ok) returnCode(result, "tour");
  });
  document.querySelector("#waitlist-join").addEventListener("click", () => {
    const result = App.page.joinWaitlist({
      vacancy_id: document.querySelector("#tour-vacancy").value,
      name: document.querySelector("#tour-name").value,
      phone: document.querySelector("#tour-phone").value,
    });
    document.querySelector("#tour-result").innerHTML = result.ok
      ? "<p>On the waitlist, position " + result.position + " as of joining. Reference code:</p>"
        + '<p class="big-code">' + esc(result.reference_code) + "</p>"
      : "<p>" + esc(result.reason) + "</p>";
    if (result.ok) returnCode(result, "waitlist");
  });
  document.querySelector("#tour-cancel").addEventListener("click", () => {
    const result = App.page.cancelTour({
      reference_code: document.querySelector("#cancel-code").value.trim().toUpperCase() });
    document.querySelector("#cancel-note").textContent = result.ok
      ? "Tour cancelled; the slot is released." : result.reason;
  });
  const download = (name, text, type) => {
    const blob = new Blob([text], { type });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = name; a.click();
    URL.revokeObjectURL(a.href);
  };
  document.querySelector("#export-json").addEventListener("click", () => {
    const out = App.page.exportRecords({ include_contacts: true });
    document.querySelector("#export-out").textContent = JSON.stringify(out.vacancies_json, null, 2);
    download("vacancies.json", JSON.stringify(out.vacancies_json, null, 2), "application/json");
  });
  document.querySelector("#export-csv").addEventListener("click", () => {
    const out = App.page.exportRecords({ include_contacts: true });
    document.querySelector("#export-out").textContent = out.requests_csv;
    download("requests.csv", out.requests_csv, "text/csv");
  });
}
