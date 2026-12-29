import { discover } from "./discover.js";
import { CHECKS, checkDesk } from "./holdfast/checks.js";
import { DeskClient } from "./holdfast/desk-client.js";

const $ = (id) => document.getElementById(id);
const { providers, sample } = await (await fetch("providers.json")).json();

function row(check) {
  const item = document.createElement("li");
  item.className = check.status ?? "";
  const state = document.createElement("span");
  state.className = "state";
  state.textContent = { pass: "Pass", fail: "Fail", skipped: "Skipped" }[check.status] ?? "Waiting";
  const name = document.createElement("div");
  const title = document.createElement("b");
  title.textContent = check.title;
  const why = document.createElement("small");
  why.textContent = check.why;
  name.append(title, why);
  const detail = document.createElement("span");
  detail.textContent = check.detail ?? "";
  item.append(state, name, detail);
  return item;
}

async function run(address) {
  $("lab-message").textContent = "";
  $("verdict").textContent = "Finding the desk…";
  $("lab-run").disabled = true;
  $("checks").replaceChildren(...CHECKS.map(row));
  let client;
  try {
    const found = await discover(address);
    if (!found.ok) {
      $("lab-message").textContent = found.reason;
      $("verdict").textContent = "";
      return;
    }
    client = new DeskClient(found.provider);
    $("verdict").textContent = `Checking ${found.provider.label}…`;
    const report = await checkDesk(client, {
      onResult: (result) => $("checks").children[CHECKS.findIndex((c) => c.id === result.id)].replaceWith(row(result)),
    });
    const passed = report.results.filter((r) => r.status === "pass").length;
    $("verdict").textContent = report.ok
      ? `${found.provider.label} keeps all ${passed} promises.`
      : `${found.provider.label} keeps ${passed} of ${CHECKS.length}. A hub should not book there yet.`;
  } finally {
    client?.close();
    $("lab-run").disabled = false;
  }
}

$("lab-form").addEventListener("submit", (event) => {
  event.preventDefault();
  void run($("lab-url").value);
});
for (const provider of [...providers.map((p) => ({ label: p.label, site: p.id })), sample]) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "link";
  button.textContent = provider.label;
  button.addEventListener("click", () => {
    $("lab-url").value = provider.site;
    void run(provider.site);
  });
  $("samples").append(button);
}
$("checks").replaceChildren(...CHECKS.map(row));
