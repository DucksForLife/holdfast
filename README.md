<img src="src/hub/favicon.svg" width="64" alt="">

# Holdfast

**Book every part of the day, or none of it.**

[Try it](https://ducksforlife.github.io/holdfast/) · [Check a desk](https://ducksforlife.github.io/holdfast/lab.html) · [Protocol](PROTOCOL.md) · [Two-page summary (PDF)](docs/holdfast-summary.pdf) · [Slides (PDF)](docs/holdfast-slides.pdf)

A school trip needs a hall, a coach and lunch at the same time, from three businesses that have never met. An agent that books them one after another can pay for the hall and then find that the last coach has gone.

Holdfast is an open agentic website, and a small open protocol, for that problem. It holds every part for free, asks the visitor once, then confirms them together. If one falls through, the rest are undone.

![Three calendars line up on the planner, and one slot is held at all three businesses](docs/images/planner-held.png)

## Try it in one minute, with no key

1. Open [the planner](https://ducksforlife.github.io/holdfast/) and press **Watch one fall through**.
2. It asks three separate business sites for free dates and holds a slot at each. Then it asks you whether to book.
3. Press **Book all 3**. The coach company refuses at the last moment, and the hall and the kitchen are undone. The log shows every message.

Then choose another failure under **Rehearse a failure**. A business can book and lose its reply, or go silent for 25 seconds. You can even close the tab in the middle and come back.

To use the assistant, add a key under **AI model settings**, or press **Connect with Otari** or **Connect with OpenRouter**. Try: *"38 pupils, step-free, with vegan and nut-free lunches. When could we go in the next three weeks?"*

## How it works

```mermaid
sequenceDiagram
    actor V as Visitor
    participant H as Holdfast (hub)
    participant F as Foundry Hall
    participant K as Copper Kettle
    participant C as Longreach Coaches
    H->>F: hold
    H->>K: hold
    H->>C: hold
    H->>V: All three, €990. Book?
    V->>H: Yes
    H->>F: confirm (undo: 48 h)
    H->>K: confirm (undo: 24 h)
    H->>C: confirm (no undo, so it goes last)
    C-->>H: refused
    H->>K: undo
    H->>F: undo
    H->>V: Nothing is booked, nothing to pay
```

Three ideas carry it:

- **The part with no way back is confirmed last.** Each business publishes how long a booking can be undone. The hub sorts by that.
- **A lost reply is unknown, not failed.** The hub asks the business's read-only `status` verb what happened, and never sends a booking twice while it does not know. This is the rule in section 3.1 of the agentic web specification.
- **Every step is written down before it is sent.** A closed tab can be settled later.

## Does it help?

We ran 10,000 simulated trips against the same faults. These rates are assumptions, not measurements of real businesses. For each business: a 5% chance that the slot is taken first, 1% that a booking is refused at the last moment, and 2% that a reply is lost.

| Way of booking | Fully booked | Nothing booked | **Half booked** |
| --- | --- | --- | --- |
| One after another | 79.8% | 5.8% | **14.4%** |
| One after another, then cancel what it can | 78.3% | 11.5% | **10.2%** |
| Holdfast | 83.2% | 16.8% | **0%** |

Run it with your own rates: `node scripts/simulate.mjs --sniped 0.1 --lost 0.05`. The Holdfast row uses the same code as the website.

## Five open agentic websites

| Site | Agents | What it does |
| --- | --- | --- |
| [Holdfast](https://ducksforlife.github.io/holdfast/) | `holdfast_planner`, `holdfast_closer` | Finds, holds and books. Only the closer can book, undo or settle. |
| [Foundry Hall](https://ducksforlife.github.io/holdfast/foundry-hall/) | `foundry_desk` | Venue. Free undo for 48 hours. |
| [Copper Kettle Kitchen](https://ducksforlife.github.io/holdfast/copper-kettle/) | `kettle_desk` | Lunches. Free undo for 24 hours. |
| [Longreach Coaches](https://ducksforlife.github.io/holdfast/longreach-coaches/) | `longreach_desk` | Coaches, one with a wheelchair lift. No undo. |
| [Signpost Interpreters](https://ducksforlife.github.io/holdfast/signpost-interpreters/) | `signpost_desk` | Sign language. Not connected at first: add it by its address. |

The businesses are made up. Each one is a complete agentic site with its own manifest, network, runtime, page and hold desk. Any other agentic site can call its network and read its prices and free dates.

How they use the [specification](https://github.com/cognizant-ai-labs/agentic-web/blob/main/docs/worldwide_agentic_web_mvp_spec.md):

- **Portable networks.** Each site publishes `agent-manifest.json` and a data-only `.network.json`.
- **Runs in the browser**, with the visitor's own model and key. There is no server.
- **Site actions.** The assistant's tools call the same methods as the page's buttons.
- **Agent to agent.** The planner can call each business's own agent. The hold desk handles the bookings, so a model never decides whether something was booked.
- **Consent.** No business is contacted until the visitor presses a button that asks for it, or agrees in a dialog. Booking, undoing and settling always open a dialog with the destination and the details. When the assistant acts, contacting and holding open one too.

## Add a desk to your own site

Copy [`src/protocol/`](src/protocol/), describe what you sell, and serve one page:

```js
import { HoldDesk, BrowserStore } from "./holdfast/desk.js";
import { serveDesk } from "./holdfast/desk-port.js";
import { business } from "./business.js"; // see src/providers/ for examples

serveDesk(new HoldDesk(business, { store: new BrowserStore(business.id) }), {
  callers: ["https://ducksforlife.github.io"], // the hubs that may book
});
```

Add `"x-holdfast": { "version": "0.1", "desk": "./desk.html", "role": "Venue" }` to your `agent-manifest.json`, then test it on the [check page](https://ducksforlife.github.io/holdfast/lab.html). For a real calendar, write a store with `get`, `set` and `all` that talks to your own server.

## Run it yourself

You need Node.js 22 or newer, and Chrome for the browser tests.

```shell
git clone https://github.com/DucksForLife/holdfast && cd holdfast
npm install
npm run dev     # five sites on five origins; open http://localhost:4100
npm test        # the protocol: 26 tests, under a second
npm run test:browser   # real pages in Chrome: 14 tests, about 25 seconds
```

| Folder | Contents |
| --- | --- |
| [`src/protocol/`](src/protocol/) | The reusable library: desk, transport, coordinator and desk checks. No dependencies. |
| [`src/hub/`](src/hub/) | The planner site and its agent network |
| [`src/provider/`](src/provider/), [`src/providers/`](src/providers/) | The business site template, and the four businesses |
| [`scripts/`](scripts/) | Build, local servers, simulation, screenshots, deploy |
| [`docs/source/`](docs/source/) | The slides and the summary as HTML. `npm run print` makes the PDFs. |
| [`vendor/agentic-web/`](vendor/agentic-web/) | The challenge's browser runtime and build tool, unchanged |

## Checks

On 29 December 2026 all five public sites passed the challenge's [conformance check](https://github.com/cognizant-ai-labs/agentic-web/tree/main/conformance). It ran without a key, so it skipped its one real model request.

## Limits

- **The public demo runs on one origin.** GitHub Pages serves all five sites from `ducksforlife.github.io`, in separate folders. The code treats them as separate sites, and the browser tests run them on five origins. To host them apart, add a profile to [`sites.config.json`](sites.config.json): each built folder stands alone.
- **Demo calendars live in the visitor's browser.** Nothing is really booked or paid.
- **All-or-nothing has edges.** With two parts that cannot be undone, or a business that breaks its promises, a plan can still end half booked. Holdfast warns first and says exactly what is left. See [the protocol](PROTOCOL.md#6-what-it-cannot-do).
- **The agents were tested with a scripted model**, which proves the tools, dialogs and key handling, but not how well a given model plans.

## Credits

Built for the [Open Agentic Web Challenge](https://cognizant-agenticweb.devpost.com/). The browser runtime and build script come from [cognizant-ai-labs/agentic-web](https://github.com/cognizant-ai-labs/agentic-web) (Apache 2.0). Fonts are under the SIL Open Font License, and their licences are in [`src/fonts/`](src/fonts/). Holdfast is under [Apache 2.0](LICENSE).
