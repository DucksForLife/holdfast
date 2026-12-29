import { READS } from "./facts.js";

export function registerActions(actions) {
  for (const action of READS) actions.register(action);
}
