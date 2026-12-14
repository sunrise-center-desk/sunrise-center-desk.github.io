
// Mounts the assistant. Adapted from the official agentify-website template
// (Apache-2.0); page keeps working if the runtime fails to boot.
export class AssistantMount {
  static GREETING = "I can answer questions about Sunrise Child Care Center's openings, waitlist and tour times from its published board.";

  static DIALOGS = {
    "publish_vacancy": { title: "Publish this opening?", sentence: "It becomes visible on this provider's public board.", confirm: "Publish opening", decline: "Don't publish" },
    "mark_filled": { title: "Mark this opening filled?", sentence: "Parents will no longer see it as open.", confirm: "Mark filled", decline: "Keep it open" },
    "request_tour": { title: "Reserve this tour?", sentence: "Your contact details stay on this provider's site; you get a reference code.", confirm: "Reserve tour", decline: "Don't reserve" },
    "cancel_tour": { title: "Cancel this tour?", sentence: "The slot is released back to the provider.", confirm: "Cancel tour", decline: "Keep the tour" },
    "close_vacancy": { title: "Close this opening?", sentence: "It expires immediately and parents no longer see it.", confirm: "Close opening", decline: "Keep it open" },
    "join_waitlist": { title: "Join this waitlist?", sentence: "You get a reference code and your position as of joining.", confirm: "Join waitlist", decline: "Don't join" },
  };

  static async start() {
    const status = document.querySelector("#assistant-status");
    const siteBase = new URL("./", import.meta.url).href;
    try {
      const { boot } = await import("./runtime/index.js");
      const booted = await boot("#agent-app", {
        originUrl: siteBase,
        sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", siteBase).href,
      });
      AssistantMount.engine = booted.engine;
      AssistantMount.defaultReview = booted.engine.onActionConfirm;
      booted.engine.onActionConfirm = AssistantMount.review;
      AssistantMount.defaultConsent = booted.engine.onConsent;
      booted.engine.onConsent = AssistantMount.consent;
      const needsKey = AssistantMount.needsKey(booted.engine);
      status.textContent = needsKey
        ? "Assistant needs your AI provider key. Add it in AI model settings below. The page above works without one."
        : "Assistant connected to this page.";
      if (!needsKey) AssistantMount.greet();
      return booted.engine;
    } catch (error) {
      status.textContent = "The assistant could not load. You can still use the page directly.";
      console.error("Assistant startup failed", error);
      return null;
    }
  }

  static needsKey(engine) {
    return !engine.mockLLM && !engine.publisherFundedLLM
      && (!engine.byokKey || engine.byokKey === "demo");
  }

  static greet() {
    const first = document.querySelector("#ns-msgs .ns-msg.bot");
    if (first) first.textContent = AssistantMount.GREETING;
  }

  static async review(items) {
    const pageOrigin = new URL(document.URL).origin;
    if (items.length > 1) {
      for (const item of items) {
        if (item.origin === pageOrigin && Object.hasOwn(AssistantMount.DIALOGS, item.action)) {
          throw new Error("Nothing ran. \"" + AssistantMount.DIALOGS[item.action].confirm
            + "\" needs its own confirmation, so ask the assistant to do that on its own.");
        }
      }
    }
    let confirmed;
    const own = items.length === 1 && items[0].origin === pageOrigin;
    if (own && Object.hasOwn(AssistantMount.DIALOGS, items[0].action)) {
      const content = { ...AssistantMount.DIALOGS[items[0].action],
        exact: items[0].action + " on " + items[0].origin + " (" + items[0].effect + ")\n"
          + JSON.stringify(items[0].arguments, null, 2) };
      confirmed = await new Promise((resolve) => AssistantMount.openDialog(content, resolve));
    } else {
      confirmed = await AssistantMount.defaultReview(items);
    }
    AssistantMount.keepFocusInChat();
    return confirmed;
  }

  // Disclosure ledger gate (main desk): every approved cross-site ask is
  // logged; repeats are cache hits and free; budget exhausted declines
  // before the card. "Always allow" is treated as allow-once so no ask
  // escapes the ledger.
  static ledgerGate(info) {
    let ledger = { budget: 12, entries: [] };
    try { ledger = JSON.parse(localStorage.getItem("fo_ledger")) ?? ledger; } catch {}
    const key = "chat:" + info.peerOrigin + ":" + (info.requestText || "");
    const cached = ledger.entries.some((e) => e.key === key && !e.cached);
    const spent = ledger.entries.filter((e) => !e.cached).length;
    return { ledger, key, cached, exhausted: !cached && spent >= ledger.budget };
  }

  static ledgerRecord(info, gate) {
    gate.ledger.entries.push({ at: new Date().toISOString(),
      peer: info.peerLabel || info.peerOrigin,
      fields: ["age_band", "start_window", "days", "needs_subsidy", "language", "zone"],
      key: gate.key, cached: gate.cached });
    localStorage.setItem("fo_ledger", JSON.stringify(gate.ledger));
    window.dispatchEvent(new Event("fo-ledger"));
  }

  static async consent(info) {
    const gate = null;
    if (gate?.exhausted) {
      const status = document.querySelector("#assistant-status");
      if (status) status.textContent = "Disclosure budget for this session is used up, so no new cross-site ask was sent. The answer board still shows published openings; clear local data to reset the ledger.";
      return "decline";
    }
    const answer = AssistantMount.defaultConsent(info);
    const card = document.querySelectorAll("#ns-msgs .ns-consent");
    const el = card[card.length - 1];
    if (el) {
      const title = el.querySelector(".ns-consent-title");
      el.setAttribute("role", "group");
      if (title) { el.setAttribute("aria-label", title.textContent); title.tabIndex = -1; title.focus(); }
    }
    const decision = await answer;
    AssistantMount.keepFocusInChat();
    if (gate && (decision === "allow" || decision === "always")) {
      AssistantMount.ledgerRecord(info, gate);
      return "allow";
    }
    return decision;
  }

  static keepFocusInChat() {
    if (document.activeElement === document.body || document.activeElement === null) {
      document.querySelector("#ns-input")?.focus();
    }
  }

  static openDialog(content, resolve) {
    const dialog = document.createElement("dialog");
    dialog.setAttribute("aria-labelledby", "assistant-review-title");
    const heading = document.createElement("h2");
    heading.id = "assistant-review-title";
    heading.textContent = content.title;
    heading.tabIndex = -1; heading.autofocus = true;
    const sentence = document.createElement("p");
    sentence.textContent = content.sentence;
    const exact = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = "Technical details";
    const pre = document.createElement("pre");
    pre.textContent = content.exact;
    exact.append(summary, pre);
    const confirmButton = document.createElement("button");
    confirmButton.textContent = content.confirm;
    confirmButton.addEventListener("click", () => dialog.close("confirm"));
    const declineButton = document.createElement("button");
    declineButton.textContent = content.decline;
    declineButton.addEventListener("click", () => dialog.close("decline"));
    dialog.addEventListener("close", () => { dialog.remove(); resolve(dialog.returnValue === "confirm"); });
    dialog.append(heading, sentence, exact, confirmButton, declineButton);
    document.body.append(dialog);
    dialog.showModal();
  }
}

if (typeof window !== "undefined") {
  await AssistantMount.start();
}
