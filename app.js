
// Sunrise Child Care Center desk page object. Buttons and agent actions share methods.
import { seedProviders, freshness, makeReferenceCode, verifyReferenceCode } from "./core.js";

const SEED_INDEX = 0;
const store = {
  get(key, fallback) { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } },
  set(key, value) { localStorage.setItem(key, JSON.stringify(value)); },
};

function loadData() {
  const seed = seedProviders()[SEED_INDEX];
  const overlay = store.get("fo_provider_overlay", null);
  return overlay || { provider: seed.provider, vacancies: seed.vacancies, demo_seed: true };
}
function saveData(data) { store.set("fo_provider_overlay", data); }

export class App {
  static page = {
    data: loadData(),
    version: 0,

    getState() {
      const d = App.page.data;
      return { provider: d.provider, version: App.page.version,
        counts: { vacancies: d.vacancies.length,
          open: d.vacancies.filter((v) => v.spots > 0 && freshness(v, Date.now()).state !== "expired").length,
          expired: d.vacancies.filter((v) => freshness(v, Date.now()).state === "expired").length } };
    },

    listVacancies() {
      const now = Date.now();
      return { ok: true, provider: App.page.data.provider,
        vacancies: App.page.data.vacancies.map((v) => ({ ...v, freshness: freshness(v, now).state })) };
    },

    publishVacancy(args) {
      const now = Date.now();
      const v = { id: "vac-" + Math.random().toString(36).slice(2, 8),
        age_band: args.age_band, spots: args.spots, subsidy_spots: args.subsidy_spots || 0,
        schedule: args.days || ["mon", "tue", "wed", "thu", "fri"], day_length: "full",
        available_from: args.available_from || new Date(now).toISOString().slice(0, 10),
        published_at: new Date(now).toISOString(),
        expires_at: new Date(now + (args.valid_days || 14) * 86400000).toISOString(),
        waitlist_open: true, waitlist_length: 0, tour_slots: [], notes: args.notes || "" };
      App.page.data.vacancies.push(v);
      App.page.version += 1; saveData(App.page.data); render();
      return { ok: true, vacancy: v, version: App.page.version };
    },

    renewVacancy(args) {
      const v = App.page.data.vacancies.find((x) => x.id === args.vacancy_id);
      if (!v) return { ok: false, reason: "No such vacancy.", field: "vacancy_id" };
      const now = Date.now();
      v.published_at = new Date(now).toISOString();
      v.expires_at = new Date(now + 14 * 86400000).toISOString();
      App.page.version += 1; saveData(App.page.data); render();
      return { ok: true, vacancy: v, version: App.page.version };
    },

    markFilled(args) {
      const v = App.page.data.vacancies.find((x) => x.id === args.vacancy_id);
      if (!v) return { ok: false, reason: "No such vacancy.", field: "vacancy_id" };
      v.spots = 0; v.subsidy_spots = 0;
      App.page.version += 1; saveData(App.page.data); render();
      return { ok: true, vacancy: v, version: App.page.version };
    },

    requestTour(args) {
      if (args.expectedVersion !== undefined && args.expectedVersion !== App.page.version) {
        return { ok: false, reason: "The board changed since you read it; read again and retry.", field: "expectedVersion" };
      }
      const v = App.page.data.vacancies.find((x) => x.id === args.vacancy_id);
      if (!v) return { ok: false, reason: "No such vacancy.", field: "vacancy_id" };
      const tours = store.get("fo_tours", []);
      const code = makeReferenceCode(App.page.data.provider.id, args.vacancy_id + ":" + tours.length + ":" + Date.now());
      tours.push({ code, vacancy_id: args.vacancy_id, name: args.name || null,
        phone: args.phone || null, at: new Date().toISOString(), status: "reserved" });
      store.set("fo_tours", tours);
      App.page.version += 1;
      return { ok: true, reference_code: code, provider: App.page.data.provider.name,
        note: "Show this code at the tour. Contact details stay on this site." };
    },

    cancelTour(args) {
      if (!verifyReferenceCode(args.reference_code)) {
        return { ok: false, reason: "That reference code does not check out; re-read it and retry.", field: "reference_code" };
      }
      const tours = store.get("fo_tours", []);
      const tour = tours.find((t) => t.code === args.reference_code && t.status === "reserved");
      if (!tour) return { ok: false, reason: "No active tour with that code.", field: "reference_code" };
      tour.status = "cancelled";
      store.set("fo_tours", tours);
      App.page.version += 1;
      return { ok: true, reference_code: args.reference_code, status: "cancelled" };
    },

    exportRecords() {
      return { ok: true, vacancies_json: { provider: App.page.data.provider,
        vacancies: App.page.data.vacancies, generated_at: new Date().toISOString(), demo_seed: true } };
    },
  };
}

function esc(s) { return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); }

function render() {
  const d = App.page.data;
  const p = d.provider;
  document.querySelector("#provider-meta").textContent =
    p.type + " · " + p.zone + " zone · languages " + p.languages.join(", ")
    + " · fee band " + p.fee_band + " · license " + p.license_no + " (provider-reported)";
  const now = Date.now();
  document.querySelector("#board").innerHTML = d.vacancies.map((v) => {
    const f = freshness(v, now);
    const hours = Math.max(0, Math.round(f.remainMs / 3600000));
    return '<article class="card' + (f.state === "expired" ? " expired" : "") + '"><h3>'
      + esc(v.age_band.replace("_", "-")) + " — " + v.spots + " spot(s), " + v.subsidy_spots + " subsidy</h3>"
      + '<p class="' + f.state + '">' + f.state + (f.state === "expired" ? "" : " · expires in " + hours + "h") + "</p>"
      + "<p>" + esc(v.notes || "") + "</p>"
      + '<p><button class="secondary" data-renew="' + esc(v.id) + '">Still open — renew</button> '
      + '<button class="secondary" data-filled="' + esc(v.id) + '">Mark filled</button></p></article>';
  }).join("");
  document.querySelector("#tour-vacancy").innerHTML = d.vacancies
    .filter((v) => freshness(v, now).state !== "expired")
    .map((v) => '<option value="' + esc(v.id) + '">' + esc(v.age_band) + " (" + esc(v.id) + ")</option>").join("");
  document.querySelectorAll("[data-renew]").forEach((b) => b.addEventListener("click", () => App.page.renewVacancy({ vacancy_id: b.dataset.renew })));
  document.querySelectorAll("[data-filled]").forEach((b) => b.addEventListener("click", () => App.page.markFilled({ vacancy_id: b.dataset.filled })));
}

if (typeof window !== "undefined") {
  render();
  document.querySelector("#tour-book").addEventListener("click", () => {
    const result = App.page.requestTour({
      vacancy_id: document.querySelector("#tour-vacancy").value,
      name: document.querySelector("#tour-name").value,
      phone: document.querySelector("#tour-phone").value,
    });
    document.querySelector("#tour-result").textContent = result.ok
      ? "Tour reserved. Reference code: " + result.reference_code
      : result.reason;
  });
  document.querySelector("#export").addEventListener("click", () => {
    document.querySelector("#export-out").textContent =
      JSON.stringify(App.page.exportRecords().vacancies_json, null, 2);
  });
}
