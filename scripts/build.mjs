// Builds the five websites into dist/<profile>/.
//
//   node scripts/build.mjs                   for GitHub Pages, one host with five folders
//   node scripts/build.mjs --profile local   five origins on this computer
//
// Addresses come from sites.config.json. To give each business its own domain, add a
// profile there: every site is self-contained, so each folder can be hosted anywhere.

import { execFile } from "node:child_process";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { CHECKS } from "../src/protocol/checks.js";

const run = promisify(execFile);
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const at = (...parts) => path.join(root, ...parts);
const skill = at("vendor", "agentic-web", "skills", "agentify-website");
const profileName = process.argv.includes("--profile") ? process.argv[process.argv.indexOf("--profile") + 1] : "pages";
const config = JSON.parse(await readFile(at("sites.config.json"), "utf8"));
const profile = config.profiles[profileName];
if (!profile) throw new Error(`No profile "${profileName}" in sites.config.json.`);
const out = at("dist", profileName);
const REPO_URL = config.repository;
const HUB_URL = profile.hub;
const origin = (url) => new URL(url).origin;
const local = Object.values(profile).some((url) => url.startsWith("http:"));
const LOCAL_SOURCES = local ? "http://localhost:* http://127.0.0.1:*" : "";
const ids = ["foundry-hall", "longreach-coaches", "copper-kettle", "signpost-interpreters"];
const SAMPLE = "signpost-interpreters";

const fill = (text, values) => text.replace(/\{\{([A-Z_]+)\}\}/g, (_, name) => {
  if (!Object.hasOwn(values, name)) throw new Error(`Nothing to put in {{${name}}}.`);
  return values[name];
});
/** The runtime names a partner tool after the path of its network URL. */
const toolName = (url) => new URL(url).pathname.slice(1).replace(/[^A-Za-z0-9_]/g, "_");
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
const fillFile = async (from, to, values) => writeFile(to, fill(await readFile(from, "utf8"), values));

const sites = await Promise.all(ids.map(async (id) => ({
  id, url: profile[id],
  business: (await import(`../src/providers/${id}/business.js`)).business,
  site: (await import(`../src/providers/${id}/site.js`)).default,
})));

function manifest({ brand, network, agent, description, queries, tools, peers = [], primary, extra = {} }) {
  return {
    brand,
    networks: [{ name: network, front_man: agent, hocon: `./${network}.network.json`, description, tags: ["agentified-website"], sample_queries: queries }],
    llm_router: { base_url: "https://api.otari.ai/api/v1", mock: false, byok_router: "https://api.otari.ai/api/v1" },
    allowed_peers: [...new Set(peers)],
    peer_policy: {
      mode: "closed", deny_origins: [],
      note: peers.length ? "Calls only the businesses in allowed_peers, after the visitor agrees, plus page-local actions." : "Local agents and page-local actions only.",
    },
    agent_mcp: { protocol: "nsdeploy-agent-mcp/v1", network, front_man: agent, available: false, reason: "This is a static bundle; a public MCP facade requires an application host." },
    theme: { primary },
    linking: { protocol: "nsdeploy-link/v1", exports: [{ network, front_man: agent, aliases: [network, agent], url: network }], imports: [], link_updates: { mode: "browser-local" } },
    deployment: { mode: "static", self_contained_runtime: true, browser_mock: false, direct_byok: true, direct_mcp_requires_cors: true, public_mcp_facade: false },
    actions: { version: 1, module: "./site-actions.js", bridge: "./bridge/action-bridge.html", agentTools: tools },
    ...extra,
  };
}

/** What every site needs to stand alone on any host. */
async function shared(folder, network) {
  await mkdir(folder, { recursive: true });
  await Promise.all([
    cp(path.join(skill, "runtime"), path.join(folder, "runtime"), { recursive: true }),
    cp(at("src", "protocol"), path.join(folder, "holdfast"), { recursive: true }),
    cp(at("src", "assistant"), path.join(folder, "assistant"), { recursive: true }),
    mkdir(path.join(folder, "fonts"), { recursive: true }),
    writeFile(path.join(folder, "links.json"), json({ version: 1, networks: { [network]: {} } })),
    writeFile(path.join(folder, "_headers"), [
      ...["agent-manifest.json", `${network}.network.json`, "links.json", "agent-mcp.json", ".well-known/nsdeploy.json", ".well-known/nsdeploy-agent.json"]
        .map((file) => `/${file}\n  Access-Control-Allow-Origin: *`),
      "/runtime/sandbox-worker.js\n  Content-Security-Policy: default-src 'none'; script-src blob:; connect-src 'none'; worker-src 'none'",
    ].join("\n") + "\n"),
  ]);
}

const fonts = (folder, names) => Promise.all(Object.entries(names).flatMap(([name, target]) => [
  cp(at("src", "fonts", `${name}.woff2`), path.join(folder, "fonts", `${target}.woff2`)),
  cp(at("src", "fonts", `${name}-OFL.txt`), path.join(folder, "fonts", `${target}-OFL.txt`)),
]));

async function network(folder, name) {
  const { stdout, stderr } = await run(process.execPath, [
    path.join(skill, "scripts", "build_network.mjs"), path.join(folder, `${name}.hocon`), "--manifest", path.join(folder, "agent-manifest.json"),
  ]).catch((error) => { throw new Error(`${name}:\n${error.stdout}\n${error.stderr}`); });
  for (const line of `${stdout}${stderr}`.split("\n")) if (/WARNING|ERROR/.test(line)) console.log(`${name}: ${line}`);
}

async function buildHub() {
  const folder = out;
  await shared(folder, "holdfast");
  const sim = JSON.parse(await readFile(at("docs", "simulation.json"), "utf8"));
  const percent = (n) => `${+(n * 100).toFixed(1)}%`;
  const LABELS = { "in-turn": "Book in turn", cancel: "Book in turn, then cancel what it can", holdfast: "Holdfast" };
  const rates = Object.entries(sim.results).map(([way, t]) => [LABELS[way], t.half / sim.trips]);
  const most = Math.max(...rates.map(([, r]) => r));
  const values = {
    HUB_URL, HUB_ORIGIN: origin(HUB_URL), REPO_URL, LOCAL_SOURCES, CHECK_COUNT: String(CHECKS.length),
    SIM_SNIPED: percent(sim.rates.sniped), SIM_BROKEN: percent(sim.rates.broken), SIM_LOST: percent(sim.rates.lost),
    SIM_ROWS: rates.map(([label, r]) => `<tr><th scope="row">${label}</th><td><span class="bar"><i style="width:${((r / most) * 70).toFixed(1)}%"></i>${percent(r)}</span></td></tr>`).join(""),
    LINK_LABELS: JSON.stringify(Object.fromEntries(sites.map((s) => [`${s.url}${s.site.network}`, s.business.name]))),
    PARTNER_LINES: sites.map((s) => `  - ${toolName(`${s.url}${s.site.network}`)} for ${s.business.role.toLowerCase()} questions to ${s.business.name}.`).join("\n"),
    PEERS: sites.map((s) => JSON.stringify(`${s.url}${s.site.network}`)).join(", "),
  };
  const provider = (s) => ({ id: s.url, label: s.business.name, origin: origin(s.url), desk: `${s.url}desk.html` });
  await Promise.all([
    ...["app.js", "view.js", "discover.js", "site.js", "site-actions.js", "lab.js", "styles.css", "favicon.svg"].map((f) => cp(at("src", "hub", f), path.join(folder, f))),
    ...["index.html", "lab.html"].map((f) => fillFile(at("src", "hub", f), path.join(folder, f), values)),
    fillFile(at("src", "hub", "network.hocon"), path.join(folder, "holdfast.hocon"), values),
    fonts(folder, { bricolage: "bricolage", atkinson: "atkinson" }),
    cp(at("src", "hub", "social.png"), path.join(folder, "social.png")).catch(() => console.log("holdfast: no social.png yet")),
    writeFile(path.join(folder, ".nojekyll"), ""),
    writeFile(path.join(folder, "providers.json"), json({
      providers: sites.filter((s) => s.id !== SAMPLE).map(provider),
      sample: { label: "Signpost Interpreters", site: profile[SAMPLE] },
    })),
    writeFile(path.join(folder, "agent-manifest.json"), json(manifest({
      brand: "Holdfast Assistant", network: "holdfast", agent: "holdfast_planner", primary: "#1b3d37",
      description: "Plan a group day across independent businesses, then book all of it or none of it.",
      queries: ["38 pupils, step-free, with vegan and nut-free lunches. When could we go in the next three weeks?", "Hold the cheapest one.", "Book it.", "Does the hall have a hearing loop?", "What happens if the coach company says no?"],
      tools: ["get_workbench", "search_dates", "hold_plan", "release_plan", "confirm_plan", "undo_plan", "settle_plan"],
      peers: sites.map((s) => origin(s.url)),
    }))),
  ]);
  await network(folder, "holdfast");
}

async function buildProvider({ id, url, business, site }) {
  const folder = local ? path.join(at("dist", profileName + "-sites"), id) : path.join(out, id);
  await shared(folder, site.network);
  const values = {
    HUB_URL, REPO_URL, LOCAL_SOURCES, NAME: business.name, SUMMARY: business.summary, HEADLINE: site.headline, INTRO: site.intro, ART: site.art,
    OFFERS_TITLE: site.offersTitle, HOLD_MINUTES: String(business.terms.holdMinutes), NETWORK: site.network, AGENT: site.agent,
    UNDO_TEXT: business.terms.undoHours ? `A booking can be undone for free for ${business.terms.undoHours} hours.` : "A booked trip cannot be undone.",
  };
  const from = (f) => at("src", "provider", f);
  await Promise.all([
    ...["app.js", "facts.js", "site.js", "site-actions.js", "desk-page.js", "styles.css"].map((f) => cp(from(f), path.join(folder, f))),
    ...["index.html", "desk.html"].map((f) => fillFile(from(f), path.join(folder, f), values)),
    mkdir(path.join(folder, "bridge"), { recursive: true }).then(() => cp(from("bridge/bridge-actions.js"), path.join(folder, "bridge", "bridge-actions.js"))),
    fillFile(from("network.hocon"), path.join(folder, `${site.network}.hocon`), values),
    readFile(at("src", "providers", id, "business.js"), "utf8").then((text) => writeFile(path.join(folder, "business.js"), text.replace("../make-business.js", "./make-business.js"))),
    readFile(at("src", "providers", "make-business.js"), "utf8").then((text) => writeFile(path.join(folder, "make-business.js"), text.replace("../protocol/", "./holdfast/"))),
    writeFile(path.join(folder, "facts-data.js"), `export const FACTS = ${JSON.stringify(site.facts, null, 2)};\n`),
    writeFile(path.join(folder, "callers.js"), `// The sites that may hold and book here. Anyone may ask for free dates.\nexport const CALLERS = ${JSON.stringify([origin(HUB_URL)])};\n`),
    writeFile(path.join(folder, "theme.css"), `${site.theme}\n:root { --assistant: ${site.primary}; }\n`),
    writeFile(path.join(folder, "favicon.svg"), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">${site.icon}</svg>\n`),
    fonts(folder, { atkinson: "atkinson", [site.font]: "sign" }),
    writeFile(path.join(folder, "agent-manifest.json"), json(manifest({
      brand: `${business.name} Assistant`, network: site.network, agent: site.agent, primary: site.primary,
      description: `Ask ${business.name} about prices, access, free times and booking terms.`,
      queries: ["What do you offer, and what does it cost?", "Are you free for 30 people next week?", "Can I cancel after booking?"],
      tools: ["get_offers", "check_dates"],
      extra: { "x-holdfast": { version: "0.1", desk: "./desk.html", role: business.role } },
    }))),
  ]);
  await network(folder, site.network);
}

await rm(out, { recursive: true, force: true });
if (local) await rm(at("dist", `${profileName}-sites`), { recursive: true, force: true });
await mkdir(out, { recursive: true });
await Promise.all([buildHub(), ...sites.map(buildProvider)]);
console.log(`Built ${1 + sites.length} sites for "${profileName}".`);
