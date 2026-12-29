# Holdfast protocol 0.1

A small agreement between websites. It lets a **hub** (a page that plans for a person) book several **desks** (independent businesses) together, or not at all.

It uses only what browsers already have: a public JSON file, a hidden frame and `postMessage`. It needs no server, registry or shared account, and works beside the [Open Agentic Web MVP profile 0.3](https://github.com/cognizant-ai-labs/agentic-web/blob/main/docs/worldwide_agentic_web_mvp_spec.md), which leaves cross-site actions as an extension.

MUST, SHOULD and MAY are used as in RFC 2119.

## 1. Finding a desk

A business adds one key to the `agent-manifest.json` that it already publishes:

```json
"x-holdfast": { "version": "0.1", "desk": "./desk.html", "role": "Venue" }
```

- `desk` MUST resolve to the manifest's own origin. A hub MUST refuse any other.
- The hub MUST name the site to the visitor and get their agreement before the first contact.

## 2. Connecting

1. The hub loads the desk page in a hidden frame.
2. It posts `{type: "holdfast:hello"}` to the desk's exact origin, with one `MessagePort`.
3. The desk reads the hub's origin from the browser's message event, which a page cannot forge.
4. The desk answers `{type: "holdfast:ready", holdfast: "0.1"}` on the port. Everything after that uses the port.

A request is `{id, verb, args}`. An answer is `{id, result}`. A result has `ok: true`, or `ok: false` with a `code` and a `reason` that a person can read.

## 3. Verbs

| Verb | Arguments | Changes anything? | Answer |
| --- | --- | --- | --- |
| `describe` | none | no | name, role, needs it can judge, terms |
| `query` | `from`, `to`, `party`, `needs` | no | every slot, free with offers and prices, or not free with a reason |
| `hold` | `key`, `slot`, `offer`, `party`, `needs` | yes | `held`, with `heldUntil`, price and terms |
| `confirm` | `key`, `priceCents` | yes | `confirmed`, with `reference` and `undoUntil` |
| `release` | `key` | yes | `released` |
| `undo` | `key` | yes | `undone`, or refused with `too_late` |
| `status` | `key` | no | the current state, or `none` |

A slot is a half day, such as `2027-01-14/am`. `needs` is an object of true values, such as `{"stepFree": true}`.

```mermaid
stateDiagram-v2
    [*] --> held: hold
    held --> confirmed: confirm
    held --> released: release
    held --> expired: time runs out
    confirmed --> undone: undo, before undoUntil
```

## 4. What a desk promises

1. **A hold is free and ends by itself.** `terms.holdMinutes` MUST be above 0.
2. **A held slot belongs to its key.** No one else can hold or book it, and its price and terms do not change. A desk that serves several groups in one slot says so with `shared: true`.
3. **Same key, same answer.** Repeating any verb with the same key MUST NOT create a second hold or booking.
4. **`status` is truthful and changes nothing.** It is how a hub learns what happened after a lost reply.
5. **Terms come first.** `terms.undoHours` says how long a booking can be undone for free. `0` means never. The desk MUST follow what it published.
6. **Only listed callers may write.** Anyone may `describe` and `query`. A desk MUST check the caller's origin before `hold`, `confirm`, `release` and `undo`, and MUST NOT show one caller another caller's records.
7. **It refuses needs it understands and cannot meet**, and lists the needs it understands in `describe`.

[`checks.js`](src/protocol/checks.js) tests these promises in twelve checks. Run them on [the check page](https://ducksforlife.github.io/holdfast/lab.html), or in Node.

## 5. What a hub promises

1. **Hold everything first.** If any hold fails, release the rest.
2. **Ask once, for the whole plan.** Before the first `confirm`, show every business, its origin, price and undo time, and get the visitor's agreement.
3. **Confirm the easiest to undo first.** Sort by `undoHours`, longest first. The part with no undo goes last, when nothing after it can fail.
4. **Warn when that is not enough.** With two or more parts that have no undo, all-or-nothing cannot be guaranteed. The hub MUST say so before the visitor agrees.
5. **Silence is unknown, not failure.** After a lost reply, call `status`. Never repeat a write while its outcome is unknown. If `status` says `held`, the confirm never arrived, and one more is a first booking.
6. **If `status` is silent too, stop.** Report the plan as unsettled, keep everything as it is, and let the visitor try again.
7. **On a refusal, go back.** Undo the confirmed parts and release the rest. Name anything that could not be undone, with its price.
8. **Write it down first.** Save each step before sending it, so that a closed tab can be settled later.
9. **Name needs that nobody checked.** If no desk understands a need, say so. Never call it met.

## 6. What it cannot do

- **It is not a database transaction.** A desk can break its promise, and a business can go offline for days. Holdfast then says exactly which parts are booked, and does not pretend to know the rest.
- **It does not judge honesty.** The browser proves *which* site answered, not that the site is a good business.
- **It carries no payments or personal data.** A real desk would collect these on its own page, after the confirm.
- **A frame may be hidden from the visitor.** So a desk MUST list the hubs it trusts to ask visitors properly, and MUST NOT use `*` for writes.

## 7. How this relates to other work

- **Two-phase commit** has the same first step. Database participants wait for the coordinator for as long as it takes. A business cannot, so holds here end by themselves.
- **Sagas** have the same way back, through compensating actions, and the same idea of a pivot step with no return. Holdfast makes the undo window a published term, so that a hub can work out a safe order by itself.
- **MCP, A2A and the Open Agentic Web profile** let agents find and call each other. Holdfast adds what several of those calls mean together.
