import { FilamentChoice, useSelection } from "./FilamentChoice";
import { useEffect, useMemo, useState } from "react";
import { Check, Play, Printer } from "lucide-react";
import { Dialog } from "./Dialog";
import { Toggle } from "./Toggle";
import type { Machine } from "./live-workspace";
import type { Order, PrintGroup } from "./order-model";
import { BedHeld, useLibrary } from "./PrintControls";
import type { BedWarning } from "./BedCheck";
import { NeedIcon, NeedPhoto, NeedRow } from "./NeedsYou";

// Shared with the server's print offers, so both agree on which spool is the order's color.
import { COLORWAYS, colorFamily, colorwayName, deltaE, matchesColorway } from "../server/colorway.mjs";
import { failure, type Notify } from "./Toast";
const idle = (m: Machine) => !["Sending","Calibrating"].includes(m.displayState || "") && !!m.connected && !m.stale && ["IDLE", "FINISH", "FAILED"].includes(m.rawState || "");
const groupTitle = (g: PrintGroup) => `Print ${g.label}`;

const family = (t: string) => t.replace(/-AMS$/i, "").split(/[\s-]/)[0].toUpperCase();
const WRONG_MATERIAL = 1e6;
const WRONG_COLOR = 1e3; // more than any real colour difference
const clearPlaceholder = (hex?: string) => !hex || colorFamily(hex) === "grey" || colorFamily(hex) === "white";
const isClearSpool = (t: { color?: string; transparent?: boolean }) => !!t.transparent && clearPlaceholder(t.color);
function closestTrayForFilament(m: Machine, f: { type: string; color?: string }, pinned = false) {
  const loaded = (m.trays || []).filter((t) => t.type);
  const off = (t: { type: string; color: string; transparent?: boolean }) => {
    const wrongMat = family(t.type) !== family(f.type) ? WRONG_MATERIAL : 0;
    if (pinned || !f.color) return wrongMat;
    if (isClearSpool(t) && clearPlaceholder(f.color)) return wrongMat;
    if (t.color && colorFamily(t.color) === colorFamily(f.color)) return wrongMat + deltaE(t.color, f.color);
    return wrongMat + WRONG_COLOR + (t.color ? deltaE(t.color, f.color) : 100);
  };
  return loaded.map((t) => ({ tray: t, off: off(t) })).sort((a, b) => a.off - b.off)[0] || null;
}

// The best loaded AMS slot for an order's colorway, with how far off it is. A spool that doesn't read as the
// colorway (grey for a green order) ranks behind every one that does; a spool of another material (PLA when
// the plate is TPU) ranks behind everything.
function closestTray(m: Machine, colorway: string, material = "") {
  const target = COLORWAYS[colorwayName(colorway)];
  const loaded = (m.trays || []).filter((t) => t.type && t.color);
  const off = (t: { type: string; color: string }) => (matchesColorway(t.color, colorway) ? 0 : WRONG_COLOR) + deltaE(t.color, target) + (material && family(t.type) !== family(material) ? WRONG_MATERIAL : 0);
  return loaded.map((t) => ({ tray: t, off: off(t) })).sort((a, b) => a.off - b.off)[0] || null;
}

// The Print buttons on an order row: one per case and faceplate, with what's already printed.
export function OrderPrintButtons({ order, onPrint, onTick }: { order: Order; onPrint: (group: PrintGroup) => void; onTick: (assetId: string, done: number) => void }) {
  const plan = order.printPlan || [];
  if (!plan.length || order.commercial.toLowerCase() !== "processing") return null;
  return (
    <ul className="order-print-checklist" aria-label="Required items">
      {plan.map(g => {
        const color = order.items[Number(g.key.split(":")[0])]?.colorway;
        const mixed = new Set(order.items.map(i => i.colorway).filter(Boolean)).size > 1;
        const label = g.label[0].toUpperCase()+g.label.slice(1)+(mixed && color ? " · "+color : "");
        const tick = (checked: boolean) => {
          for (const id of new Set(g.pieces.map(p=>(p.creditId ?? p.assetId)))) {
            const current = plan.flatMap(x=>x.pieces).filter(p=>(p.creditId ?? p.assetId)===id).reduce((n,p)=>n+p.done,0);
            const change = g.pieces.filter(p=>(p.creditId ?? p.assetId)===id).reduce((n,p)=>n+(checked ? p.needed-p.done : -p.done),0);
            onTick(id,Math.max(0,current+change));
          }
        };
        // A hand-assembled item (a baggie of loose parts): tick it off once it's put together; nothing to print.
        if (g.kind === "item") return <li key={g.key} className={g.done ? "print-check-row printed" : "print-check-row"}>
          <label><input type="checkbox" aria-label={`${label} put together`} checked={g.done} onChange={e=>tick(e.target.checked)} /><span>{label}</span></label>
          <small>{g.done ? "Done" : "Put together"}</small>
        </li>;
        return <li key={g.key} className={g.done ? "print-check-row printed" : "print-check-row"}>
          <label><input type="checkbox" aria-label={`${label} printed`} checked={g.done} disabled={!!g.activity} onChange={e=>tick(e.target.checked)} /><span>{label}</span></label>
          {g.done ? <small>Printed</small> : g.activity ? <small>{g.activity}</small> : <button className="order-print" disabled={!g.next} title={g.next ? `${g.next.name} · ${g.next.fileName}` : "No sliced plate linked yet"} aria-label={groupTitle(g)} onClick={()=>onPrint(g)}><Printer size={14} /> Print</button>}
        </li>;
      })}
    </ul>
  );
}

// Choose the printer and spool for one order piece, check the bed, and send it.
export function OrderPrintDialog({ order, group, machines, onClose, onSent, notify, printer: suggested }: { order: Order; group: PrintGroup; machines: Machine[]; onClose: () => void; onSent: () => void; notify: Notify; printer?: string }) {
  const next = group.next!;
  const { files } = useLibrary();
  const file = files?.find((f) => f.id === next.fileId);
  const plate = file?.plates.find((p) => p.index === next.plate);
  // Only AMS-TPU plates print in the order's colour; a membrane or PETG/PLA cap keeps the colours it's sliced with.
  const ordered = !plate?.filaments.length || plate.filaments.every((f) => /^TPU-AMS$/i.test(f.type));
  const colorway = ordered ? order.items[Number(group.key.split(":")[0])]?.colorway || "" : "", target = COLORWAYS[colorwayName(colorway)] || "";
  const material = plate?.filaments[0]?.type || "";
  // Idle printers, best color/material match first.
  const ranked = useMemo(
    () => machines.filter(idle).map((m) => {
      const best = ordered
        ? (target ? closestTray(m, colorway, material) : null)
        : (plate?.filaments[0] ? closestTrayForFilament(m, plate.filaments[0], file?.printer === m.id) : null);
      const pinBonus = file?.printer && file.printer === m.id ? -1e9 : 0;
      return { m, best, score: pinBonus + (best?.off ?? Infinity) };
    }).sort((a, b) => a.score - b.score),
    [machines, ordered, target, colorway, material, plate, file?.printer],
  );
  const [printerId, setPrinterId] = useState(suggested || "");
  // Pick the best printer once the plate's material is known, unless you've chosen one (or an offer did).
  const [picked, setPicked] = useState(!!suggested);
  useEffect(() => {
    if (!picked && ranked[0] && plate) {setPrinterId(ranked[0].m.id);setPicked(true);}
  }, [picked, ranked, plate]);
  const printer = machines.find((m) => m.id === printerId);
  const trays = (printer?.trays || []).filter((t) => t.type);
  const [mapping, setMapping] = useState<number[]>([]);
  const [level, setLevel] = useState(true), [checkBed, setCheckBed] = useState(true), [held, setHeld] = useState<string | null>(null), [sending, setSending] = useState(false);
  const useAms = trays.length > 0 || (!!printer?.hasAms && mapping.some(slot=>slot>=0));
  // Pre-select the matching AMS slot for each filament on the plate.
  useEffect(() => {
    if (!plate || !printer) return;
    const slots = Math.max(0, ...plate.filaments.map((f) => f.id));
    if (ordered) {
      const pick = target ? closestTray(printer, colorway, material)?.tray.slot ?? -1 : -1;
      setMapping(Array.from({ length: slots }, () => pick));
      return;
    }
    const nextMap = Array(slots).fill(-1);
    for (const f of plate.filaments) {
      const hit = closestTrayForFilament(printer, f, file?.printer === printer.id);
      if (hit) nextMap[f.id - 1] = hit.tray.slot;
    }
    setMapping(nextMap);
  }, [plate, printerId, ordered, file?.printer]);
  const [photo,setPhoto]=useState(""), [skipping,setSkipping]=useState(false);
  const selection=useSelection(printer,plate?.filaments,mapping,useAms,colorway, !ordered && file?.printer===printerId);
  useEffect(()=>{setHeld(null);setPhoto("")},[selection.key]);
  const single=plate?.filaments.length===1 ? plate.filaments[0] : null;
  const correction=printer && useAms && single && selection.warnings.length ? ranked.find(r=>r.m.id===printer.id)?.best : null;
  const send = async (anyway = false) => {
    if (!printer || !idle(printer) || sending || !(await selection.approve())) return;
    setSkipping(anyway || !checkBed);
    setSending(true);
    setHeld(null);
    try {
      const r = await fetch(`/api/orders/${order.id}/print`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ group: group.key, printer: printerId, plate: `${next.fileId}:${next.plate}`, useAms, amsMapping: mapping, bedLevelling: level, bedClear: anyway || !checkBed }),
      });
      const body = await r.json().catch(() => ({}));
      if (body.bed) {setPhoto(body.image || ""); return setHeld(body.error);}
      if (!r.ok) throw Error(body.error || "Couldn't start the print");
      notify(`Sent ${next.name} for ${order.number} on ${printer?.name}.`);
      onSent();
      onClose();
    } catch (e) {
      notify((e as Error).message, failure());
    } finally {
      setSending(false);
    }
  };
  return (
    <Dialog className="order-print-dialog" title={<>{groupTitle(group)} · {order.number}</>} label={`${groupTitle(group)} for ${order.number}`} busy={sending} onClose={onClose}>
        <div className="order-print-piece">
          <img src={`/api/library/${next.fileId}/preview.png`} alt="" onError={(e) => (e.currentTarget.style.visibility = "hidden")} />
          <span>
            <strong>{next.name}</strong>
            {next.fileName!==next.name && <small>{next.fileName}</small>}
            {colorway && <small><span className="color-dot" style={{ background: target || "#ccc" }} /> {colorway}</small>}
          </span>
        </div>
        {!ranked.length ? (
          <p className="plate-meta">No printer is free right now. Try again when one finishes.</p>
        ) : (
          <>
            <label>
              Printer
              <select value={printerId} disabled={sending} onChange={(e) => { setPicked(true); setPrinterId(e.target.value); }}>
                {!ranked.some(r=>r.m.id===printerId) && <option value={printerId} disabled>Choose an available printer</option>}
                {ranked.map(({ m, best }) => (
                  <option key={m.id} value={m.id}>{m.name}{best ? `${best.off >= WRONG_MATERIAL ? ` (no ${family(material)} loaded)` : best.off >= WRONG_COLOR ? (colorway ? ` (no ${colorway.toLowerCase()} loaded)` : " (different color)") : ""}` : " · external spool"}</option>
                ))}
              </select>
            </label>
            {useAms && printer && plate?.filaments.map(f=><FilamentChoice key={f.id} f={f} machine={printer} mapping={mapping} choose={m=>{setPicked(true);setMapping(m)}}/>)}
          {!useAms && (() => {
              // The external spool, checked like an AMS slot: the plate's material, and the order's colour.
              const ext = printer?.external;
              const wrongMaterial = !!ext?.type && !!material && family(ext.type) !== family(material);
              const wrongColor = !!ext?.color && !!colorway && !!COLORWAYS[colorwayName(colorway)] && !matchesColorway(ext.color, colorway);
              if (!ext?.type) return <p className="plate-meta">Prints from the external spool. Make sure it's {family(material) || "the right material"} in {colorway || "the right color"}.</p>;
              return <>
                <p className="plate-meta">Prints from the external spool: <span className="color-dot" style={{ background: ext.color || "transparent" }} /> {ext.name || ext.type}.</p>
                {wrongMaterial && <p className="order-print-warn">{printer?.name}'s external spool is {family(ext.type)}. This plate is sliced for {family(material)}.</p>}
                {!wrongMaterial && wrongColor && <p className="order-print-warn">{printer?.name}'s external spool doesn't look {colorway.toLowerCase()}. Check it before printing.</p>}
              </>;
            })()}
            {selection.warnings.map((w,i)=><p key={i} className="order-print-warn">{w}</p>)}
          {single && correction && correction.off<WRONG_COLOR && correction.tray.slot!==mapping[single.id-1] && <button className="secondary" onClick={()=>{
            const nextMap=[...mapping];nextMap[single.id-1]=correction.tray.slot;setMapping(nextMap);
          }}>Use slot {correction.tray.slot+1}</button>}
          <Toggle label="Bed leveling" checked={level} onChange={setLevel} />
            <Toggle label="Check the bed with the camera first" checked={checkBed} onChange={setCheckBed} hint="Off: start without looking, when you know the bed is clear" />
            <button className="primary" disabled={sending || !printer || !idle(printer) || selection.invalid || !plate} onClick={() => send()}>
              <Play size={16} /> {sending ? (skipping ? "Starting…" : "Checking the bed…") : `Start print on ${printer?.name || "printer"}`}
            </button>
            {held && photo && <img className="held-photo" alt="Bed at the time of the check" src={"data:image/jpeg;base64,"+photo}/>}{held && <BedHeld reason={held} busy={sending} onAnyway={() => send(true)} />}
          </>
        )}
    </Dialog>
  );
}

export type Offer = { fileId?:string; plate?:number; id: string; printer: string; printerName: string; orderId: string; orderNumber: string; group: string; groupLabel: string; pieceName: string; colorway: string; slot: number; autoBlocked: string | null };
export type Held = { printer: string; printerName: string; reason: string };
type Dispatch = { auto: boolean; vision: boolean; offers: Offer[]; held?: Held[]; warnings?: BedWarning[]; available?: {orderId: string; printer: string; printerName: string}[] };

// Free printers offered the next order piece, and the automatic printing setting.
export function useDispatch(enabled: boolean) {
  const [data, setData] = useState<Dispatch>({ auto: false, vision: false, offers: [] });
  const refresh = () =>
    fetch("/api/dispatch", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d && Array.isArray(d.offers) && setData(d))
      .catch(() => {});
  useEffect(() => {
    if (!enabled) return;
    refresh();
    const timer = window.setInterval(refresh, 20000);
    return () => clearInterval(timer);
  }, [enabled]);
  const post = async (url: string, body?: unknown): Promise<Dispatch> => {
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) });
    const d = await r.json().catch(() => null);
    if (!d) throw Error("Spoolside didn't answer. Try again.");
    if (!r.ok) throw Error(d.error || "Couldn't save");
    setData(d);
    return d;
  };
  return { ...data, refresh, dismiss: (printer: string) => post(`/api/dispatch/${printer}/dismiss`), recheck: (printer: string) => post(`/api/dispatch/${printer}/recheck`), setAuto: (on: boolean) => {
    // Show the change right away; the server's answer settles it.
    setData((d) => ({ ...d, auto: on }));
    return post("/api/dispatch/auto", { on }).catch((e) => { setData(d=>({...d,auto:!on}));refresh(); throw e; });
  } };
}

// "AMS 3 is free: print the iPhone 12 Case for #10177?"
// A free printer the camera won't hand the next order to: what it sees, with a photo, and the two answers.
// "Bed cleared" looks again now; "Teach empty bed" is for when the camera is wrong about this printer.
function HeldRow({ held, onRecheck, onTeach }: { held: Held; onRecheck?: (printer: string, name: string) => Promise<void>; onTeach?: (printer: string, name: string) => void }) {
  const [checking, setChecking] = useState(false);
  const [stamp, setStamp] = useState(Date.now());
  useEffect(() => setStamp(Date.now()), [held.reason]);
  return (
    <NeedRow tone="wait" label={`${held.printerName} is waiting on its bed`} title={`${held.printerName} is waiting on its bed`}
      media={<NeedPhoto src={`/api/printers/${held.printer}/feed.jpg?t=${stamp}`} alt={`${held.printerName}'s bed now`} />}
      actions={<>
        {onTeach && <button className="secondary" disabled={checking} onClick={() => onTeach(held.printer, held.printerName)}>Teach empty bed</button>}
        {onRecheck && <button className="primary" disabled={checking} onClick={async () => { setChecking(true); try { await onRecheck(held.printer, held.printerName); } finally { setChecking(false); setStamp(Date.now()); } }}><Check size={14} /> {checking ? "Checking…" : "Bed cleared"}</button>}
      </>}>
      The camera sees: {held.reason}
    </NeedRow>
  );
}

// Held beds and "AMS 3 is free: print the iPhone 12 Case for #10177?", as rows in the Needs you list.
export function OfferCards({ offers, held = [], onPrint, onDismiss, onTeach, onRecheck }: { offers: Offer[]; held?: Held[]; onPrint: (offer: Offer) => void; onDismiss: (offer: Offer) => void; onTeach?: (printer:string,name:string)=>void; onRecheck?: (printer: string, name: string) => Promise<void> }) {
  return (
    <>
      {held.map((h) => <HeldRow key={h.printer} held={h} onRecheck={onRecheck} onTeach={onTeach} />)}
      {offers.map((o) => (
        <NeedRow key={o.id} tone="ok" label={`${o.printerName} is free`} title={`${o.printerName} is free`} media={<NeedIcon tone="ok"><Printer size={18} /></NeedIcon>}
          actions={<><button className="secondary" onClick={() => onDismiss(o)}>Not now</button><button className="primary" onClick={() => onPrint(o)}><Play size={14} /> Print…</button></>}>
          Print the <b>{o.pieceName}</b> for {o.orderNumber}{o.colorway ? ` · ${o.colorway},` : " ·"} {o.slot === 254 ? "external spool" : `slot ${o.slot + 1}`}
          {o.autoBlocked && <span className="need-note">Didn't start automatically: {o.autoBlocked}</span>}
        </NeedRow>
      ))}
    </>
  );
}

// Settings: let Spoolside start prints by itself.
export function AutoPrintSetting({ auto, vision, onChange }: { auto: boolean; vision: boolean; onChange: (on: boolean) => void }) {
  return (
    <section className="auto-print" aria-label="Automatic printing">
      <h2>Automatic printing</h2>
      <Toggle label="Print the next thing in the queue on a free printer without asking" checked={auto} onChange={onChange}/>
      <p className="plate-meta">
        TPU for AMS follows the order color. Other plates use their own material, including clear PETG for caps and Filaflex on Membrane. Automatic starts wait for a clear bed. If a sent job never begins, check the printer screen and start it manually.
        {!vision && " Camera checks need the vision key, so nothing starts by itself until it's added."}
      </p>
    </section>
  );
}

// The same setting as a switch on the Print queue.
export function AutoPrintSwitch({ auto, vision, onChange }: { auto: boolean; vision: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="auto-switch" title="Starts the next queued piece when a printer is free, the right filament is loaded, and the camera sees an empty bed">
      <input type="checkbox" role="switch" aria-label="Auto-print next in queue" checked={auto} disabled={!vision} onChange={(e) => onChange(e.target.checked)} />
      <span className="auto-switch-track" aria-hidden="true"><span /></span>
      <span>Auto-print next{!vision && " (needs vision key)"}</span>
    </label>
  );
}
