import { groupColor } from "./readiness.mjs";
// The queue is a view of order requirements, never another editable job list.
export function reservedPieces(watcher, orderPrints) {
  const taken = new Set(watcher?.inFlight() || []);
  for (const tag of orderPrints?.pending?.values() || []) for (const id of tag.assetIds) taken.add(`${tag.orderId}:${id}`);
  return taken;
}
export function printQueue(orders, taken = new Set()) {
  const rows = [];
  const sorted = [...orders].sort(
    (a, b) => (Number(a.number.replace(/\D/g, "")) || 0) - (Number(b.number.replace(/\D/g, "")) || 0),
  );
  for (const order of sorted) {
    if (String(order.commercial).toLowerCase() !== "processing" || order.assembled) continue;
    const review = order.refundReview || order.sourceReview || order.printReadiness?.status === "review";
    for (const group of order.printPlan || []) {
      // Hand-assembled items are ticked off on the order, not printed.
      if (group.done || group.kind === "item") continue;
      const busy = group.pieces.some((p) => p.done < p.needed && taken.has(`${order.id}:${p.creditId ?? p.assetId}`));
      const missing = group.pieces.filter((p) => p.done < p.needed && !p.plates.length).map((p) => p.name);
      rows.push({
        orderId: order.id,
        group,
        blocked: review
          ? "Review order requirements"
          : busy
            ? "Printing now"
            : !group.next
              ? "No sliced plate linked"
              : null,
        missing,
      });
    }
    if (review && !(order.printPlan || []).some((g) => !g.done && g.kind !== "item"))
      rows.push({ orderId: order.id, group: null, blocked: "Review order requirements", missing: [] });
  }
  return rows;
}

import { plateMatch } from "./dispatch.mjs";

// Annotate only the response copy. Never reserve a plate, run a bed check or re-plan.
export function explainQueue(rows, orders, files, machines, watcher, prints, dispatcher) {
  const library = new Map(files.map((f) => [f.id, f]));
  const byOrder = new Map(orders.map((o) => [o.id, o]));
  const activity = new Map(),
    repeated = new Set(),
    seen = new Set();
  const auto = dispatcher?.auto;
  for (const row of rows)
    for (const p of row.group?.pieces || []) {
      if (p.done >= p.needed) continue;
      const key = JSON.stringify([row.orderId, p.creditId ?? p.assetId]);
      if (seen.has(key)) repeated.add(key);
      seen.add(key);
    }
  for (const job of watcher?.orderActivity?.() || []) {
    for (const id of job.assetIds) {
      const key = JSON.stringify([job.orderId, id]);
      if (!activity.has(key) || !job.ended) activity.set(key, job);
    }
  }
  for (const [printer, tag] of prints?.pending || []) {
    for (const id of tag.assetIds) activity.set(JSON.stringify([tag.orderId, id]), { printer, pending: true });
  }
  const flags = new Map(
    machines.map((m) => [
      m.id,
      !m.connected || m.stale
        ? "Offline"
        : m.calibration
          ? m.calibration
          : dispatcher?.repeating?.(m.id)
            ? "Repeating"
            : prints?.pending?.has(m.id)
              ? "Sending"
              : dispatcher?.printers?.busy?.has(m.id) || !["IDLE", "FINISH", "FAILED"].includes(m.rawState)
                ? "Busy"
                : dispatcher?.held?.has(m.id)
                  ? "Bed held"
                  : dispatcher?.unstarted?.has(m.id)
                    ? "Check printer screen"
                    : null,
    ]),
  );
  for (const row of rows) {
    const { group, orderId } = row;
    if (!group || row.blocked === "Review order requirements") continue;
    const order = byOrder.get(orderId);
    const color = groupColor(order, group);
    for (const p of group.pieces) {
      if (p.done >= p.needed) continue;
      const key = JSON.stringify([orderId, p.creditId ?? p.assetId]),
        job = activity.get(key);
      if (job) {
        const m = machines.find((m) => m.id === job.printer);
        const label = repeated.has(key)
          ? "Checking status"
          : job.pending
            ? "Sending"
            : job.ended
              ? "Awaiting review"
              : !m?.connected || m.stale
                ? "Checking status"
                : m.rawState === "PAUSE"
                  ? "Paused"
                  : m.state === "Preparing"
                    ? "Preparing"
                    : m.state === "Printing"
                      ? "Printing"
                      : "Checking status";
        p.status = {
          label,
          reviewId: job.ended ? job.id : undefined,
          printer: m?.id,
          name: m?.name,
          action: job.ended ? "review" : m ? "printer" : "order",
        };
        if (!job.ended || !group.activity) group.activity = label;
        continue;
      }
      const at = p.plates[0],
        file = library.get(at?.fileId),
        plate = file?.plates.find((v) => v.index === at.plate);
      if (!plate?.filaments?.length) {
        p.status = { label: plate ? "Check filament" : "Missing sliced plate", action: plate ? "order" : "library" };
        continue;
      }
      const picks = machines
        .flatMap((m) => {
          const match = plateMatch(m, file, plate, color);
          if (!match) return [];
          const offered = dispatcher?.offers?.get(m.id);
          const same =
            offered?.orderId === orderId &&
            offered?.group === group.key &&
            offered?.fileId === file.id &&
            offered?.plate === at.plate;
          const reason = flags.get(m.id) || (same ? auto && offered.autoBlocked : offered ? "Another job offered" : null);
          return [
            {
              label: reason || (auto ? "Queued" : "Manual start"),
              printer: m.id,
              name: m.name,
              slot: match.slot,
              seen: m.seen,
              action: "printer",
              rank: !reason ? (same ? 0 : 1) : reason === "Offline" ? 4 : reason === "Busy" ? 3 : 2,
            },
          ];
        })
        .sort((a, b) => a.rank - b.rank);
      const ordered = plate.filaments.every((f) => /^TPU-AMS$/i.test(f.type));
      p.status = picks[0] || {
        label: !machines.some((m) => m.connected && !m.stale)
          ? "No printer online"
          : "No matching " + (ordered && color ? color + " " : "") + plate.filaments.map((f) => f.type).join(" + "),
        action: "spools",
      };
    }
    if (row.blocked === "Printing now") row.blocked = group.activity || "Checking status";
    // A stopped job can still be reviewed, without holding up a retry.
    if (group.activity === "Awaiting review" && !row.blocked) delete group.activity;
  }
}
