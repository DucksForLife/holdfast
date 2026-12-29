// Finds a site's hold desk from its public agent manifest. No registry is involved.

import { DeskClient } from "./holdfast/desk-client.js";

const refuse = (reason) => ({ ok: false, reason });

export async function discover(address) {
  let base;
  try {
    base = new URL(address);
  } catch {
    return refuse("That is not a web address.");
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(base.hostname);
  if (base.protocol !== "https:" && !(local && base.protocol === "http:")) return refuse("The address must start with https://.");
  base.hash = "";
  base.search = "";
  if (/\.[a-z]+$/i.test(base.pathname)) base = new URL("./", base);
  if (!base.pathname.endsWith("/")) base.pathname += "/";

  let manifest;
  try {
    const response = await fetch(new URL("agent-manifest.json", base), { credentials: "omit" });
    if (!response.ok) return refuse(`No agent-manifest.json there (the site answered ${response.status}).`);
    manifest = await response.json();
  } catch {
    return refuse("Could not read agent-manifest.json. The site may be down, or it may not let other sites read the file.");
  }
  const entry = manifest?.["x-holdfast"];
  if (typeof entry?.desk !== "string") return refuse("This site publishes agents, but no hold desk (x-holdfast) in its manifest.");
  const desk = new URL(entry.desk, base);
  if (desk.origin !== base.origin) return refuse("Its hold desk is on another site, which Holdfast does not accept.");

  const id = base.href;
  const provider = { id, label: String(manifest.brand ?? base.host).replace(/ Assistant$/, "").slice(0, 60), origin: base.origin, desk: desk.href };
  const client = new DeskClient(provider);
  try {
    const about = await client.call("describe");
    if (!about?.ok) return refuse("The hold desk did not describe itself.");
    provider.label = String(about.name ?? provider.label).slice(0, 60);
    return { ok: true, provider, about };
  } catch {
    return refuse("The hold desk did not answer.");
  } finally {
    client.close();
  }
}
