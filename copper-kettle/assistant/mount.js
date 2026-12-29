// Starts the agent runtime inside a page. Shared by the hub and the business sites.
// Based on templates/site.js of the agentify-website skill (Apache 2.0), rewritten to use
// this project's dialog.

import { ask } from "./dialog.js";

const NO_KEY = (engine) => !engine.mockLLM && !engine.publisherFundedLLM && (!engine.byokKey || engine.byokKey === "demo");

/**
 * @param greeting The first chat message once the visitor has a key.
 * @param reviews For each irreversible action, a function of its arguments that returns
 *   the dialog's content, or {refusal: reason} when the site would refuse the call.
 */
export async function mountAssistant({ base, greeting, reviews = {} }) {
  const status = document.querySelector("#assistant-status");
  try {
    const { boot } = await import("../runtime/index.js");
    const { engine } = await boot("#agent-app", {
      originUrl: base,
      sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", base).href,
    });
    const runtimeReview = engine.onActionConfirm;
    engine.onActionConfirm = async (items) => {
      const own = items.filter((i) => i.origin === location.origin && Object.hasOwn(reviews, i.action));
      if (own.length && items.length > 1) throw new Error("Nothing ran. This action needs its own confirmation, so ask for it on its own.");
      if (!own.length) return runtimeReview(items);
      const content = reviews[own[0].action](own[0].arguments);
      if (content.refusal) throw new Error(content.refusal);
      const yes = await ask(content);
      focusChat();
      return yes;
    };
    const runtimeConsent = engine.onConsent;
    engine.onConsent = async (info) => {
      const answer = runtimeConsent(info);
      const title = [...document.querySelectorAll("#ns-msgs .ns-consent-title")].at(-1);
      if (title && (document.activeElement === document.body || document.activeElement?.closest("#agent-app"))) {
        title.tabIndex = -1;
        title.focus();
      }
      const decision = await answer;
      focusChat();
      return decision;
    };
    if (NO_KEY(engine)) {
      status.textContent = "Add your AI provider key under AI model settings to start. Everything else on this page works without one.";
    } else {
      status.textContent = "Connected.";
      const first = document.querySelector("#ns-msgs .ns-msg.bot");
      if (first) first.textContent = greeting;
    }
    return engine;
  } catch (error) {
    status.textContent = "The assistant could not load. The rest of the page still works.";
    console.error("Assistant startup failed", error);
    return null;
  }
}

function focusChat() {
  if (document.activeElement === document.body || !document.activeElement) document.querySelector("#ns-input")?.focus();
}
