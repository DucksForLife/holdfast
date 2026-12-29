import { mountAssistant } from "./assistant/mount.js";
import { business } from "./business.js";

await mountAssistant({
  base: new URL("./", import.meta.url).href,
  greeting: `Hello from ${business.name}. Ask me about prices, access or free times.`,
});
