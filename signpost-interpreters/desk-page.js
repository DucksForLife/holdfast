import { business } from "./business.js";
import { serveDesk } from "./holdfast/desk-port.js";
import { BrowserStore, HoldDesk } from "./holdfast/desk.js";
import { CALLERS } from "./callers.js";

serveDesk(new HoldDesk(business, { store: new BrowserStore(business.id) }), { callers: CALLERS, rehearsals: true });
