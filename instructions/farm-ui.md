<!-- farm-ui-2026-12-12 -->
# Spoolside · Know what will print and what needs attention

An operator can select the wrong spool without a warning, see a pending job labeled as printing, and scroll past optional work to find a paused printer. Make the selected filament and actual printer state clear before every start. Give each outstanding piece a reason and an action, then shorten the path to orders, files and supplies.

## Work preparation

- Local tracker [local: instructions/farm-ui.md](farm-ui.md) · December 12, 2026 · baseline e97c8e0. Scope covers all findings in the December review. Related [queue #12](https://github.com/shelbyklein/spoolside/issues/12) and [previous UI pass #33](https://github.com/shelbyklein/spoolside/issues/33). No public issue or publication authorized.
- Linear execution by Codex, current session, exact model/effort unavailable. The queue, printer cards, dialogs and filters share state, CSS and fixtures. Integrate them in order. No delegation or separate handoff.
- Planning requested. Local implementation authorized and verified. Publication and deployment pending. No unresolved scope questions. Defaults below are recommendations to verify with the mock farm.
- Readiness passed December 12, 2026. R1–R13 reviewed against this local tracker. R7 uses the single checklist below. No public issue or agent handoff. See the local implementation record below.

## Evidence and targets

The local browser review used synthetic orders, five simulated printers and placeholder photos. These are layout measurements, not live farm counts. Reproduce in tests/mock-farm.ts.

![Red order, original slot, manually selected yellow slot and queue](assets/farm-ui/compare.png)

In src/OrderPrint.tsx lines 122–197 warnings use the printer's best match even after the operator changes the submitted mapping. The held response retains only the reason. The busy label always says the bed is being checked. Lines 274–282 describe TPU alone. server/dispatch.mjs lines 79–111 also match fixed-material jobs.

![Phone attention list, sliced prints and notification settings](assets/farm-ui/mobile.png)

At 390 × 844 with six alerts, the first printer starts at y=1160. Optional reviews precede a file pause. At 820 × 1100, 12 files occupy 4,282px in Sliced prints. src/OrderQueue.tsx checks the first order color against TPU and counts rows as pieces. server/printqueue.mjs combines pending and watched work, then marks an entire group busy. A bed hold in server/dispatch.mjs can discard the candidate before publishing an offer.

### Proposed sketches · illustrative data

~~~text
PRINT CASE · #5101                ×     PRINTERS                       5
iPhone 15 · Needs red TPU               AMS 2   AMS 3   Desk   Cond.  Mem.
Printer     [ Dogwood           ▾ ]     Held    Paused  48%    Ready  Idle
[1 Red TPU ✓]  [2 Yellow TPU    ]       Needs attention                2
[3 Teal TPU ]  [4 Pink TPU      ]       AMS 3 · File pause      [Review]
Bed leveling                  [on]      AMS 2 · Bed held        [Inspect]
Check bed first               [on]      Reviews (2) · Offers (2)       ▾
[ Start on Dogwood · 1 Red TPU ]        Camera cards

If slot 2 selected instead
Yellow TPU selected · Red requested
[Use slot 1]  [Review mismatch]

QUEUE · #5102                           SLICED PRINTS     [List ▾] [+]
PlayPad · Grey                          [Search…          ] [Filters 2]
Housing + bottom    Printed             Cases · 12                    ▾
Membrane            Sending   [View]    iPhone 15     TPU · 31g [Print] ⋯
Storage plate       Bed held  [Inspect] iPhone 16 Pro TPU · 33g [Print] ⋯
AMS 2 · Slot 1 · Clear PETG
~~~

~~~mermaid
flowchart TD
  A[Existing order plan and plate coverage] --> E[Read-only piece status]
  B[Pending requests and watcher jobs] --> E
  C[Printer telemetry and dispatch matches] --> E
  D[Bed holds, calibration and failed starts] --> E
  E --> F[Queue, orders and printer summaries]
  F --> G[Review printer and actual selected slots]
  G --> H{Selection matches?}
  H -->|Unacknowledged mismatch or unknown| I[Correct selection or acknowledge warning]
  I --> G
  H -->|Yes or explicitly acknowledged| J[Existing manual start and bed policy]
  J --> K{Response}
  K -->|Held| L[Show evaluated image if available and reason]
  K -->|Accepted| M[Sending until confirmed by telemetry]
  M --> B
~~~

## Success criteria

1. Browser tests demonstrate consistent printer, actual slots, colors and submitted mapping through selection changes. No silent mismatch, unknown color or duplicate submission.
2. Server fixtures and browser transitions distinguish sent, active, paused, blocked and done. Every incomplete printable component has a truthful disposition and reachable next step. Existing auto-print decisions match the baseline.
3. At 360 and 390px all five printer states and the first urgent action are visible without scrolling on Printers. Optional feedback never displaces an urgent row. Verify with six alerts and a fresh account.
4. At 820px with 55 synthetic files across five expanded sections, default List content is at most 6,000px. At 390px the first Print action is above the tab bar. Verify actual scroll container and button geometry.
5. Full local checks pass. Save before/after captures for the states below and review keyboard, touch, text contrast and offline behavior against DESIGN.md.

## Execution checklist

Each checkbox is one tracked task. Work top to bottom within each batch. Record the commit, test and screenshot evidence next to each completed ID. Paths below are relative to src/ unless prefixed otherwise.

### Batch A · Confidence before printing

- [x] **A1 · Reproduce.** Create an isolated worktree from verified current main. Compare against the baseline, carry this plan and its assets explicitly and preserve unrelated changes. Run baseline commands below. Extend tests/mock-farm.ts with red/yellow TPU, wrong material, unknown, clear and orange PETG, external Filaflex, two identical PlayPads and a mixed-color order. **Check** reproduce the stale slot label on Queue → Print case, capture it, and show initial failing assertions locally before fixing.
- [x] **A2 · Validate the selected mapping.** In OrderPrint.tsx and PrintControls.tsx separate suggested slots from actual selection. Share a pure helper using server/colorway.mjs and existing material rules. Resolve every used filament ID against the selected printer, including sparse IDs and external spool. Show requested vs loaded, distinguish missing data from positively identified clear material. Revalidate on telemetry or printer changes. **Check** changing red to yellow, PLA or unknown shows the correct reason even if red is available elsewhere. A removed slot disables submission. A refresh never silently swaps a manual choice.
- [x] **A3 · Make the choice visible.** Use a named radio group of four AMS tiles per filament with number, text color, swatch, material and selected mark. Use two columns on small phones. External printers show one named spool. Remove suggested slot from printer name. Keep deliberate manual overrides through Confirm.tsx with Cancel focused and a corrective slot shortcut. Invalidate acknowledgment if the selection or requirements change. **Check** keyboard and touch choose the same mapping. Cancel makes zero requests. Confirm makes exactly one mocked request with the displayed mapping. No new automatic override.
- [x] **A4 · Finish the dialog.** Align Toggle.tsx rows with left labels and right switches. Use “Checking bed…” only while checking, “Starting…” for a skipped check or approved retry, “Sent” after acceptance. Preserve check-on-open and repeat behavior. Reuse BedCheck.tsx and display the evaluated photo when returned, with a reason-only fallback. **Check** exercise order and library starts, failed capture, hold, retry, cancel, offline and double tap. Check reopens enabled. No automatic retry or extra camera request.
- [x] **A5 · Correct settings.** Group SettingsSections.tsx, NotificationSettings.tsx, OrderPrint.tsx and main.tsx under Printers, Automation, Notifications and Connections. Use switches for independent immediate settings and label notification permissions separately. Explain order-color TPU, clear PETG caps, dedicated membrane material, bed checks and failed starts. **Check** queue and Settings show the same auto-print value, failed save restores it, opening either writes nothing, and all existing actions remain reachable.

### Batch B · One explanation across the farm

- [x] **B1 · Separate evidence from eligibility.** In server/printqueue.mjs, orderprints.mjs, watcher.mjs and dispatch.mjs derive additive read-only status metadata from existing plan, pending tags, active watch, telemetry and dispatch snapshot. Keep reservation and eligibility logic intact. Use order, line/group, piece, plate coverage and quantity where available. If attribution is ambiguous show “Checking status” and link to order details. **Check** pending → running → paused → resumed → awaiting review → credited, timeout and failed start all follow recorded events. A prior filename or elapsed time never proves completion.
- [x] **B2 · Explain availability.** Reuse pure matching logic for the current plan snapshot. Associate holds with the candidate only when IDs and coverage match. Expire stale associations on refresh. Return optional typed reason, matching printer and slot, evidence time and action key through server/app.mjs and live-workspace.ts. Do not expose credentials or embed photos in polling. **Check** server cases cover review, missing link, no spool, busy, offline, repeat, calibration, held bed, auto off, failed start and two eligible printers. One held printer cannot mask another usable one. No new camera calls, sends or repeated full plan calculation per printer/order.
- [x] **B3 · Render the queue.** Replace order-wide color inference and blocked-string parsing in OrderQueue.tsx. Show every outstanding component under its line, quantity, current reason and one action. Keep completed siblings as context inside active groups. Count remaining units consistently in header and badge, excluding review-only rows and hand assembly. Keep one Print action per shared plate. **Check** two PlayPads retain distinct quantities. A running membrane leaves a cap explainable. A cap needs clear PETG even on a grey order. A missing link opens the relevant library selection, review opens the order, hold opens bed details, active opens printer. Old responses degrade safely.
- [x] **B4 · Agree on printer state.** Build one presentation helper used by PrinterCards.tsx, WaterHome.tsx, main.tsx, NeedsYou.tsx and printer details. Show stale/offline explicitly, active faults and pauses before ordinary progress, calibration, sending, held bed and ready as distinct labels. Never call an idle printer ready to auto-start when blocked. **Check** replay B1 across Home, Overview, Queue, Printers and details. A pending request never says Printing. Stale data disables control actions.
- [x] **B5 · Prioritize the operator.** Place a compact accessible farm strip before the attention list on phone Home and Printers. Reuse tablet tiles, keep desktop side panel. Order alerts by active print risk, paused work, blocked starts, then optional reviews and offers. Collapse optional groups with counts. Move permission prompts below urgent work. Keep full camera cards reachable with a jump link. **Check** meet criterion 3, including long names and zero printers. Tap each indicator to reach its details. Bed cleared and Teach empty bed remain available. No duplicate alert or action.
- [x] **B6 · Filter orders.** In OrderWorkspace.tsx and order-model.ts add All, Needs printing, In progress, Ready to ship and Needs review with counts after search and commercial filters. Use existing review and shipping eligibility, then active work, then outstanding prints. Keep manual-only and held rows discoverable in All with their reason. **Check** tests reconcile counts with rows. Deep links reveal the right order, expanded and collapsed rows retain every item, quantities and manual checkboxes. No status or shipping mutations.

### Batch C · Find files and maintain supplies

- [x] **C1 · Simplify navigation.** In main.tsx, AssetLibrary.tsx and style.css keep Orders/Library as parent context with one sticky section selector. Consolidate search, active filter count, sort, reset and upload. Preserve existing paths and back navigation. **Check** at 360px navigate Assets → Assemblies → Sliced prints and back with a filter. No clipped control, obscured focus, double sticky header or page overflow.
- [x] **C2 · Three densities.** In PrintControls.tsx share filtering, folded groups, selection and actions across Grid, List and Compact. Default Grid on desktop and List through 1150px. Save explicit preference by breakpoint in a new versioned local key. Keep Print visible, retain Link asset and settings, move Edit/Delete into an accessible overflow menu with existing confirmation. **Check** criterion 4, long near-identical names, empty search, sort, menu Escape and focus return. Fold choices survive mode changes. Search reveals matches and restores prior folds on clear.
- [x] **C3 · Supplies.** In LoadedSpools.tsx, FilamentManager.tsx, Supplies.tsx and Costs.tsx show printer/slot, readable color, material, remaining quantity with unit, and comparable replacement price with pack size and source. Only show weight or landed cost when known. Preserve folding, two best offers and seller controls. **Check** RFID, manual, clear, empty, unknown remaining, missing quote and unknown price show distinct values. Unknown never becomes zero. Existing costs and ranking stay identical.
- [x] **C4 · Recover previews.** In Assemblies.tsx and assemblySnapshot.ts differentiate waiting, rendering, no geometry, failed render and broken cached image. Use a labeled category silhouette. Offer Regenerate only for renderable assemblies through existing snapshot path. Keep it separate from the open button. **Check** simulate image 404, unavailable WebGL, retry success and repeated failure. One request per retry, no retry loop, hidden references stay hidden and edits remain unchanged.

### Batch D · Verify and release

- [x] **D1 · Regression and evidence.** Run the complete matrix below after integration. Update DESIGN.md and relevant PRODUCT.md descriptions. Attach anonymized before/after captures and measured results to the local tracker. **Check** all five success criteria pass with no relaxed audit thresholds. Document any remaining device-only checks.
- [ ] **D2 · Delivery gate.** Prepare three ordered reviewable changesets A, B and C with D1 evidence included. Build locally. Present results to Shelby before publishing or merging. If approved, open and verify each PR against its intended base via REST, merge in order and record revisions. **Check** reviewed revisions match tested changes, no unrelated files included.
- [ ] **D3 · Separate live gate.** Only after explicit deploy approval, record running revision and backup described below, deploy the approved build per instructions/beelink-hosting.md and verify health, asset version and authenticated read-only views. **Check** Shelby verifies phone slot switching without submitting, opening a held printer, queue explanations, order filters and Library mode persistence. Record acceptance before closure. Physical printer commands require separate explicit authorization.

## Test protocol

Run in the isolated worktree using the lockfile and local preview. Stop if the preview port serves another checkout. Use the intercepted mock farm with blocked service workers for browser tests. Never direct test writes at production.

~~~sh
npm ci
node --test server/*.test.mjs
node --test mcp/*.test.mjs
npm run build
npm test -- --workers=1
~~~

Rebuild before targeted Playwright runs. Extend orderprint, bed-tuning, states, watch, repeat, layout-nav, orders, sliced-sections, print-filters, supplies-fold, assembly-parts and ui-audit specs. Add server tests beside the queue and dispatcher tests. Assert mocked POST payloads and call counts. Compare dispatch decisions and planning invocation counts on a fixed five-printer, 55-file dataset before and after.

Capture 360×800, 390×844, 428×926, 820×1100 and 1440×900. Test Home → alert → details, Queue → Print → switch spool, PlayCase → Orders → filter, Library → Sliced prints → change density, Assemblies → retry, More → Supplies and Settings, plus desktop sidebar equivalents. Include loading, no data, offline, failed save, stale refresh, mixed orders, and long labels. Check 44px touch targets, 12px minimum text, keyboard focus, dialog Escape/return, plain-language status without color, and no overlap with fixed navigation.

## Boundaries and rollback

Keep order imports, counts, print credit, calibration intervals, material matching policy, bed safeguards, retry semantics, printer routing, auto-print defaults, notifications, shipping, customer records, costs and existing local preferences intact. No schema migration, firmware, live job, store edit, brand replacement or dark mode. Missing evidence stays unknown. Surface any underlying dispatch defect separately.

Deliverables at planning are this local plan, two synthetic captures and inline sketches/flow. Implementation deliverables are tested code, tests, design notes and built preview. Publication, merge and live rollout await the gates above. Before an approved rollout retain the prior container image digest, deployment configuration and a verified private database/data-volume backup. If status disagrees, action payloads differ or polling regresses, restore the prior image and configuration and recheck health and read-only views. Preserve intervening jobs and orders. Restore data only for verified corruption under separate approval. A UI rollback ignores the new view preference key. Clear only that key if necessary.

## Local implementation record

Branch `codex/farm-ui` in the isolated `handoff/farm-ui` worktree. Main remains on e97c8e0. The final integrated branch is the verification target. The first two commits are intermediate steps, with UI test and layout adjustments in the third.

| Tasks | Evidence |
| --- | --- |
| A1–A3 | 738b309 and 8b72283. The baseline had 156 passing browser tests. Order, library and recovery tests exercise selecting an incorrect slot, canceling, explicit unknown-color confirmation and verifying the submitted slot. |
| A4–A5 | 738b309 and 8b72283. Order-print tests check the held image, explicit retry and default switches. Notification and automation tests cover the settings flows. |
| B1–B3 | 17d8fe3 and 8b72283. Queue tests cover pending, active, paused, review, held, duplicate-line ambiguity, and five machines with 55 files. A scheduling or camera callback in the explanation test fails it. The UI opens a specific held printer and routes missing spools to Supplies. |
| B4–B6 | 17d8fe3 and 8b72283. Browser checks at 360, 390, 428, 820 and 1440px cover printer access, urgent action visibility, stage filtering, order links and dialog focus. Calibration reads have a separate no-write assertion. |
| C1–C2 | 8b72283. Sliced-section test measured 4,618px with 55 mock files and five expanded sections at 820px wide. Grid alignment, layout persistence, links, filters, folding and keyboard Escape have browser coverage. |
| C3–C4 | 8b72283. Supplies, spool, cost and folding tests cover existing workflows. A mocked failed STL request recovered after an explicit retry with one thumbnail upload. |
| D1 | The local gallery contains 26 synthetic captures. The screenshots below use placeholder imagery. No physical device or production acceptance is implied. |

![Selected filament, printer attention and file list at 390px](assets/farm-ui/after.png)

### Remaining boundaries

- Review the combined local branch before publishing. No GitHub write, merge, deployment or physical test took place.
- Queue matching is a point-in-time explanation. Auto-print retains its original rules, including its first order color for AMS-TPU and neutral placeholder handling. On mixed-color orders, verify each line manually before relying on automation. When multiple lines require the same asset, the existing reservation cannot identify the exact line.
- Live RFID readings, real buttons on physical phones, camera images and the authenticated Beelink deployment remain outside this mock run.

Production build succeeded with the existing large-chunk advisory. Local verification passed 142 server/MCP tests and 164 browser tests (162 together and two additional recovery checks).
