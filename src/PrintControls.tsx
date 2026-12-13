import { FilamentChoice, useSelection } from "./FilamentChoice";
import { lazy, Suspense, useEffect, useState, useRef, type ReactNode } from "react";
import { Pause, Play, Square, Upload, Trash2, FileBox, RefreshCw, Pencil, Info, Repeat, ChevronDown } from "lucide-react";
import type { Asset, Category } from "./AssetLibrary";
import { Toggle } from "./Toggle";
import type { Machine } from "./live-workspace";
import { Dialog } from "./Dialog";
import { useSort, byName } from "./sort";
import { failure, type Notify } from "./Toast";
import { confirmAction } from "./Confirm";
import { Fold } from "./Fold";

export type Plate = { quantity?: number | null; coverage?: {assetId: string; hash: string}[]; index: number; minutes: number; grams: number; filaments: { id: number; type: string; color: string; grams?: number | null }[] };
export type LibraryFile = { filamentSupplies?: Record<string, string>; scope?: "playcase" | "personal"; printer?: string | null; preferredPrinter?: string | null; printerSource?: string | null; preferredPrinterName?: string | null; id: string; name: string; size: number; plates: Plate[]; created: string; updated?: string | null; replaced?: boolean };

const SECTIONS_KEY = "spoolside-sliced-sections";
const SLICED_SECTIONS = [{ id: "Case", label: "Cases" }, { id: "Faceplate", label: "Faceplates" }, { id: "Sleeve", label: "Sleeves" }, { id: "Part", label: "Parts" }, { id: "none", label: "Not linked" }];
// A print linked to several types is listed once, under the first of these it matches; other asset types count as Parts.
const sectionOf = (parts: Asset[]) => parts.length ? SLICED_SECTIONS.slice(0, 4).find(sec => parts.some(a => (SLICED_SECTIONS.some(x => x.id === a.type) ? a.type : "Part") === sec.id))!.id : "none";
const readClosedSections = (): string[] => { try { const v = JSON.parse(localStorage.getItem(SECTIONS_KEY) || "[]"); return Array.isArray(v) ? v.filter(x => typeof x === "string") : []; } catch { return []; } };
const duration = (m: number) => (m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m} min`);
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) || 0);
const distance = (a: string, b: string) => rgb(a).reduce((sum, v, i) => sum + (v - rgb(b)[i]) ** 2, 0);
const family = (t: string) => t.replace(/-AMS$/i, "").split(/[\s-]/)[0].toUpperCase();

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, init);
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw Error(body.error || "Request failed");
  return body as T;
}

export function useLibrary(scope?: "playcase" | "personal") {
  const [files, setFiles] = useState<LibraryFile[] | null>(null);
  const refresh = () => api<LibraryFile[]>(scope ? `/api/library?scope=${scope}` : "/api/library").then(value => setFiles(Array.isArray(value) ? value : [])).catch(() => setFiles([]));
  useEffect(() => {
    refresh();
  }, [scope]);
  return { files, refresh };
}

// Picks the loaded AMS slot closest in color, preferring the same material.
export function defaultMapping(plate: Plate, trays: Machine["trays"] = []) {
  const loaded = trays.filter((t) => t.type);
  const slots = Math.max(0, ...plate.filaments.map((f) => f.id));
  const mapping = Array<number>(slots).fill(-1);
  for (const f of plate.filaments) {
    const pool = loaded.filter((t) => family(t.type) === family(f.type));
    const best = (pool.length ? pool : loaded).sort((a, b) => distance(a.color, f.color) - distance(b.color, f.color))[0];
    mapping[f.id - 1] = best ? best.slot : -1;
  }
  return mapping;
}

// The camera saw something on the bed: say what, and let you start anyway once you've looked.
export function BedHeld({ reason, busy, onAnyway }: { reason: string; busy: boolean; onAnyway: () => void }) {
  return (
    <div className="bed-held" role="alert">
      <p>{reason}</p>
      <button className="secondary" disabled={busy} onClick={onAnyway}>The bed is clear, start anyway</button>
    </div>
  );
}

export function PrintControls({ machine, notify }: { machine: Machine; notify: Notify }) {
  const [busy, setBusy] = useState(false);
  const act = async (action: "pause" | "resume" | "stop"): Promise<void> => {
    if (action === "stop" && !(await confirmAction({ title: `Stop the print on ${machine.name}?`, body: "This can't be undone.", confirmLabel: "Stop print", danger: true }))) return;
    setBusy(true);
    try {
      await api(`/api/printers/${machine.id}/${action}`, { method: "POST" });
      notify(`${machine.name}: ${action === "stop" ? "print stopped" : action === "pause" ? "paused" : "resumed"}.`);
    } catch (e) {
      notify((e as Error).message, failure(() => act(action)));
    } finally {
      setBusy(false);
    }
  };
  if (!machine.connected || machine.stale) return null;
  if (["RUNNING", "PREPARE", "PAUSE"].includes(machine.rawState || ""))
    return (
      <>
      <div className="print-controls">
        {machine.rawState === "PAUSE" ? (
          <button className="primary" disabled={busy} onClick={() => act("resume")}><Play size={16} /> Resume</button>
        ) : (
          <button className="secondary" disabled={busy} onClick={() => act("pause")}><Pause size={16} /> Pause</button>
        )}
        <button className="secondary danger" disabled={busy} onClick={() => act("stop")}><Square size={15} /> Stop</button>
      </div>
      <RepeatPrint machine={machine} notify={notify} />
      </>
    );
  if (["IDLE", "FINISH", "FAILED"].includes(machine.rawState || "")) return <><RepeatPrint machine={machine} notify={notify} /><StartPrint machine={machine} notify={notify} /></>;
  return null;
}

type RepeatView = { printer: string; name: string; plate: number; done: number; times: number | null; status: string };
// The compact card for a printer that's repeating: what it's doing, the count, and Stop.
export function RepeatCard({ repeat, printerName, notify }: { repeat: RepeatView; printerName: string; notify: Notify }) {
  const [busy, setBusy] = useState(false);
  const stop = async (): Promise<void> => {
    setBusy(true);
    try {
      await api(`/api/printers/${repeat.printer}/repeat`, { method: "DELETE" });
      window.dispatchEvent(new Event("spoolside-repeats"));
      notify(`${printerName} stopped repeating.`);
    } catch (e) {
      notify((e as Error).message, failure(stop));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="repeat-card" aria-label="Repeat print">
      <Repeat size={16} />
      <div>
        <strong>Repeating{repeat.times ? ` · ${repeat.done} of ${repeat.times}` : repeat.done ? ` · ${repeat.done} so far` : ""}</strong>
        <small>{repeat.status}</small>
      </div>
      <button className="text-button" disabled={busy} onClick={stop}>Stop</button>
    </section>
  );
}

// Which printers are repeating a print, refreshed every 15 s.
export function useRepeats(enabled: boolean) {
  const [repeats, setRepeats] = useState<RepeatView[] | null>(enabled ? null : []);
  useEffect(() => {
    if (!enabled) return;
    const load = () => fetch("/api/repeats", { cache: "no-store" }).then((r) => (r.ok ? r.json() : [])).then((r) => setRepeats(Array.isArray(r) ? r : [])).catch(() => {});
    load();
    const timer = window.setInterval(load, 15000);
    // Turning repeat on or off in a printer's details updates the cards straight away.
    window.addEventListener("spoolside-repeats", load);
    return () => { clearInterval(timer); window.removeEventListener("spoolside-repeats", load); };
  }, [enabled]);
  return repeats;
}
// Repeat this printer's current or last print: it starts again each time the camera sees the bed cleared.
function RepeatPrint({ machine, notify }: { machine: Machine; notify: Notify }) {
  const [repeats, setRepeats] = useState<RepeatView[] | null>(null), [last, setLast] = useState<LastPrint | null>(null), [open, setOpen] = useState(false), [busy, setBusy] = useState(false);
  const [plateIndex, setPlateIndex] = useState(0), [mapping, setMapping] = useState<number[]>([]), [useAms, setUseAms] = useState(() => (machine.trays || []).some((t) => t.type)), [level, setLevel] = useState(false), [times, setTimes] = useState("");
  const load = () => api<RepeatView[]>("/api/repeats").then((r) => setRepeats(Array.isArray(r) ? r : [])).catch(() => setRepeats([]));
  useEffect(() => {
    load();
    const timer = window.setInterval(load, 15000);
    window.addEventListener("spoolside-repeats", load);
    return () => { clearInterval(timer); window.removeEventListener("spoolside-repeats", load); };
  }, [machine.id]);
  useEffect(() => { api<LastPrint | null>(`/api/printers/${machine.id}/last-print`).then((v) => setLast(v?.plates?.length ? v : null)).catch(() => setLast(null)); }, [machine.id, machine.job]);
  const plate = last?.plates.find((p) => p.index === plateIndex) || last?.plates[0];
  useEffect(() => { if (plate) setMapping(defaultMapping(plate, machine.trays)); }, [plate?.index, last]);
  const mine = repeats?.find((r) => r.printer === machine.id);
  const trays = (machine.trays || []).filter((t) => t.type);
  const send = async (method: "POST" | "DELETE") => {
    setBusy(true);
    try {
      const count = times.trim() ? Number(times) : null;
      setRepeats(await api<RepeatView[]>(`/api/printers/${machine.id}/repeat`, method === "POST"
        ? { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ plate: plate!.index, amsMapping: mapping, useAms, bedLevelling: level, times: count }) }
        : { method }));
      window.dispatchEvent(new Event("spoolside-repeats"));
      notify(method === "POST" ? `${machine.name} will repeat ${last!.name} each time the bed is cleared.` : `${machine.name} stopped repeating.`);
      setOpen(false);
    } catch (e) {
      notify((e as Error).message, failure());
    } finally {
      setBusy(false);
    }
  };
  // An active repeat shows as a compact card at the top of the details (RepeatCard).
  if (!repeats || mine) return null;
  if (!last || !plate) return null;
  if (!open) return <button className="secondary repeat-open" onClick={() => setOpen(true)}><Repeat size={15} /> Repeat this print…</button>;
  return (
    <section className="repeat-print" aria-label="Repeat print">
      <div className="repeat-head"><Repeat size={17} /><strong>Repeat {last.name}</strong></div>
      <p className="plate-meta">After each print, clear the bed. When the camera sees it clear for a minute, the same file starts again from the printer's SD card. It stops if a print fails or is cancelled.</p>
      {last.plates.length > 1 && (
        <label>Plate<select aria-label="Repeat plate" value={plate.index} onChange={(e) => setPlateIndex(Number(e.target.value))}>{last.plates.map((p) => <option key={p.index} value={p.index}>Plate {p.index} · {duration(p.minutes)}</option>)}</select></label>
      )}
      {trays.length > 0 && <label className="check-row"><input type="checkbox" checked={useAms} onChange={(e) => setUseAms(e.target.checked)} /> Use AMS</label>}
      {useAms && plate.filaments.map((f) => (
        <label key={f.id} className="slot-row">
          <span><span className="color-dot" style={{ background: f.color }} /> {f.type}</span>
          <select aria-label={`Repeat AMS slot for filament ${f.id}`} value={mapping[f.id - 1] ?? -1} onChange={(e) => setMapping((m) => { const next = [...m]; next[f.id - 1] = Number(e.target.value); return next; })}>
            <option value={-1} disabled>Choose slot</option>
            {trays.map((t) => <option key={t.slot} value={t.slot}>Slot {t.slot + 1} · {t.type}</option>)}
          </select>
        </label>
      ))}
      {!useAms && <p className="plate-meta">Prints from the external spool{machine.external ? ` (${machine.external.type})` : ""}.</p>}
      <Toggle label="Bed leveling before each print" checked={level} onChange={setLevel} />
      <label>How many more times<input aria-label="Repeat times" inputMode="numeric" placeholder="Until I stop it" value={times} onChange={(e) => setTimes(e.target.value.replace(/[^0-9]/g, ""))} /></label>
      <div className="watch-actions">
        <button className="primary" disabled={busy || (useAms && plate.filaments.some((f) => (mapping[f.id - 1] ?? -1) < 0))} onClick={() => send("POST")}><Repeat size={15} /> Start repeating</button>
        <button className="text-button" onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </section>
  );
}

type LastPrint = { name: string; plates: Plate[] };
const LAST = "last";
function StartPrint({ machine, notify, initialFile = "", onSent }: { machine: Machine; notify: Notify; initialFile?: string; onSent?: () => void }) {
  const { files } = useLibrary();
  // The job the printer just ran, if its file is still on the SD card: it can start again with no upload.
  const [last, setLast] = useState<LastPrint | null | undefined>(undefined);
  const justPrinted = ["FINISH", "FAILED"].includes(machine.rawState || "");
  useEffect(() => {
    let live = true;
    api<LastPrint | null>(`/api/printers/${machine.id}/last-print`).then((v) => live && setLast(v?.plates?.length ? v : null)).catch(() => live && setLast(null));
    return () => { live = false; };
  }, [machine.id, machine.rawState]);
  const [fileId, setFileId] = useState(initialFile),
    [plateIndex, setPlateIndex] = useState(1),
    [mapping, setMapping] = useState<number[]>([]),
    // Printers with no AMS loaded print from the external spool.
    [useAms, setUseAms] = useState(() => (machine.trays || []).some((t) => t.type)),
    [level, setLevel] = useState(true), [checkBed, setCheckBed] = useState(true),
    [held, setHeld] = useState<string | null>(null),
    [sending, setSending] = useState(false);
  useEffect(() => {
    if (last && justPrinted && !fileId) setFileId(LAST);
  }, [last]);
  const file = fileId === LAST ? last || undefined : files?.find((f) => f.id === fileId);
  const plate = file?.plates.find((p) => p.index === plateIndex) || file?.plates[0];
  const trays = (machine.trays || []).filter((t) => t.type);
  useEffect(() => {
    if (plate) setMapping(defaultMapping(plate, machine.trays));
  }, [fileId, plateIndex, plate]);
  const [photo,setPhoto]=useState(""), [skipping,setSkipping]=useState(false);
  const selection=useSelection(machine,plate?.filaments,mapping,useAms);
  useEffect(()=>{setHeld(null);setPhoto("")},[selection.key]);
  // In printer details this folds, with a line on what's ready; in the order print dialog (initialFile) it's the whole form.
  const fold = (summary: string, body: ReactNode) => initialFile ? <div className="start-print">{body}</div> : <Fold title={fileId === LAST ? "Print again" : "Start a print"} summary={summary}><div className="start-print">{body}</div></Fold>;
  if (!files) return fold("Loading…", null);
  if (!files.length && !last) return fold("No sliced files yet", <p className="detail-note">Upload sliced files in Printers → Print library to start prints here.</p>);
  // The server looks at the bed with the camera first; `anyway` skips that once you've checked yourself.
  const start = async (anyway = false) => {
    if (!file || !plate) return;
    if (sending || !(await selection.approve())) return;
    setSkipping(anyway || !checkBed);
    setSending(true);
    setHeld(null);
    try {
      const again = fileId === LAST;
      const r = await fetch(`/api/printers/${machine.id}/${again ? "reprint" : "print"}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...(again ? {} : { fileId }), plate: plate.index, amsMapping: mapping, useAms, bedLevelling: level, bedClear: anyway || !checkBed }),
      });
      const body = await r.json().catch(() => ({}));
      if (body.bed) {setPhoto(body.image || ""); return setHeld(body.error);}
      if (!r.ok) throw Error(body.error || "Request failed");
      notify(`Sent ${file.name}${again ? " again" : ""} on ${machine.name}.`);
      onSent?.();
    } catch (e) {
      notify((e as Error).message, failure());
    } finally {
      setSending(false);
    }
  };
  return fold(file && fileId !== LAST ? `${file.name} chosen` : `Ready${last ? ` · last: ${last.name}` : ""}`, <>
      <label>
        File
        <select value={fileId} onChange={(e) => { setFileId(e.target.value); setPlateIndex(1); }}>
          <option value="">Choose a file…</option>
          {last && (
            <optgroup label="On the printer">
              <option value={LAST}>{last.name} (last print)</option>
            </optgroup>
          )}
          {files.length > 0 && (
            <optgroup label="Print library">
              {files.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
            </optgroup>
          )}
        </select>
      </label>
      {file && file.plates.length > 1 && (
        <label>
          Plate
          <select value={plate?.index} onChange={(e) => setPlateIndex(Number(e.target.value))}>
            {file.plates.map((p) => <option key={p.index} value={p.index}>Plate {p.index} · {duration(p.minutes)}</option>)}
          </select>
        </label>
      )}
      {plate && (
        <>
          <p className="plate-meta">{duration(plate.minutes)} · {plate.grams} g{plate.quantity ? ` · ${plate.quantity} ${plate.quantity === 1 ? "piece" : "pieces"}` : ""}</p>
          {trays.length > 0 && <label className="check-row"><input type="checkbox" checked={useAms} onChange={(e) => setUseAms(e.target.checked)} /> Use AMS</label>}
          {useAms && plate.filaments.map(f=><FilamentChoice key={f.id} f={f} machine={machine} mapping={mapping} choose={setMapping}/>)}
          {!useAms && <p className="plate-meta">Prints from the external spool{machine.external ? ` (${machine.external.type})` : ""}.</p>}
          {selection.warnings.map((w,i)=><p key={i} className="order-print-warn">{w}</p>)}
          <Toggle label="Bed leveling" checked={level} onChange={setLevel} />
          <Toggle label="Check the bed with the camera first" checked={checkBed} onChange={setCheckBed} hint="Off: start without looking, when you know the bed is clear" />
          <button className="primary" disabled={sending || selection.invalid || (useAms && plate.filaments.some((f) => (mapping[f.id - 1] ?? -1) < 0))} onClick={() => start()}>
            <Play size={16} /> {sending ? (!skipping ? "Checking the bed…" : "Starting…") : "Start print"}
          </button>
          {held && photo && <img className="held-photo" alt="Bed at the time of the check" src={"data:image/jpeg;base64,"+photo}/>}{held && <BedHeld reason={held} busy={sending} onAnyway={() => start(true)} />}
        </>
      )}
    </>);
}

export function PrintUploadButton({ notify, onUploaded, label = "Upload .3mf", scope = "playcase" }: { notify: Notify; onUploaded?: () => void; label?: string; scope?: "playcase" | "personal" }) {
  const input = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const upload = async (list: FileList | null) => {
    const picked = Array.from(list || []);
    if (!picked.length) return;
    setUploading(true);
    try {
      // A file with several sliced plates comes back as one entry per plate.
      // Entries with a name already in the library replace it, keeping their linked assets.
      let added = 0, replaced = 0;
      for (const f of picked) {
        const entries = await api<LibraryFile[]>("/api/library", { method: "POST", headers: { "Content-Type": "application/octet-stream", "X-File-Name": encodeURIComponent(f.name), "X-Library-Scope": scope }, body: f });
        for (const e of Array.isArray(entries) ? entries : []) e.replaced ? replaced++ : added++;
      }
      const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
      notify([replaced && `Updated ${count(replaced, "print", "prints")} (linked assets kept)`, added && `added ${count(added, "new print", "new prints")}`].filter(Boolean).join(", ").replace(/^a/, "A") + ".");
    } catch (e) {
      notify((e as Error).message, failure());
    } finally {
      setUploading(false);
      onUploaded?.();
    }
  };
  return <>
    <button className="secondary upload-button" disabled={uploading} onClick={() => input.current?.click()}><Upload size={16} /> {uploading ? "Uploading…" : label}</button>
    <input ref={input} aria-label={label} type="file" accept=".3mf" multiple hidden disabled={uploading} onChange={(e) => { upload(e.target.files); e.target.value = ""; }} />
  </>;
}

function readDisplay(key:string,narrow:boolean){
  try {
    const saved=localStorage.getItem(key);
    if(saved && ["Grid","List","Compact"].includes(saved)) return saved;
  } catch {}
  return narrow?"List":"Grid";
}

export function PrintLibrary({ notify, title = "Print library", scope = "playcase", fileIds }: { notify: Notify; title?: string; scope?: "playcase" | "personal"; fileIds?: string[] }) {
  const [printing, setPrinting] = useState<LibraryFile | null>(null);
  const [assets, setAssets] = useState<Asset[]>([]);
  const [viewing, setViewing] = useState<LibraryFile | null>(null);
  const [linking, setLinking] = useState<{ file: LibraryFile; plate: Plate } | null>(null);
  const [assetsLoaded, setAssetsLoaded] = useState(false);
  const loadAssets = (): Promise<void> => api<Asset[]>("/api/assets").then(a => { setAssets(Array.isArray(a) ? a : []); setAssetsLoaded(true); }).catch(() => { setAssetsLoaded(true); notify("Could not load assets", failure(loadAssets)); });
  useEffect(() => { loadAssets(); }, []);
  const { files: allFiles, refresh } = useLibrary(scope);
  const files=allFiles?.filter(f=>!fileIds || fileIds.includes(f.id));
  const [query,setQuery]=useState(""), [printerFilter,setPrinterFilter]=useState(""), [typeFilter,setTypeFilter]=useState(""), [categoryFilter,setCategoryFilter]=useState(""), [materialFilter,setMaterialFilter]=useState("");
  const [categories,setCategories]=useState<Category[]>([]);
  useEffect(()=>{api<Category[]>("/api/categories").then(c=>setCategories(Array.isArray(c)?c:[])).catch(()=>{});},[]);
  const linked=(f:LibraryFile)=>assets.filter(a=>f.plates.some(p=>p.coverage?.some(c=>c.assetId===a.id)));
  const printerOptions=Array.from(new Map((files||[]).filter(f=>f.preferredPrinter).map(f=>[f.preferredPrinter!,f.preferredPrinterName||f.preferredPrinter!])).entries()).sort((a,b)=>a[1].localeCompare(b[1]));
  const types=Array.from(new Set((files||[]).flatMap(f=>linked(f).map(a=>a.type)))).sort();
  const materials=Array.from(new Set((files||[]).flatMap(f=>f.plates.flatMap(p=>p.filaments.map(x=>x.type).filter(Boolean))))).sort();
  const visible=files?.filter(f=>{
    const parts=linked(f), text=[f.name,...parts.map(a=>a.name)].join(" ").toLowerCase();
    return text.includes(query.trim().toLowerCase()) && (!printerFilter || (printerFilter==='override'?!!f.printer:printerFilter==='unassigned'?!f.preferredPrinter:f.preferredPrinter===printerFilter)) && (!typeFilter || (typeFilter==='unlinked'?!parts.length:parts.some(a=>a.type===typeFilter))) && (!categoryFilter || parts.some(a=>a.category===categoryFilter)) && (!materialFilter || f.plates.some(p=>p.filaments.some(x=>x.type===materialFilter)));
  });
  const minutes=(f:LibraryFile)=>f.plates.reduce((n,p)=>n+p.minutes,0), grams=(f:LibraryFile)=>f.plates.reduce((n,p)=>n+p.grams,0), added=(f:LibraryFile)=>Date.parse(f.updated||f.created)||0;
  const sorting=useSort<LibraryFile>(`sliced-${scope}`,"prints",[
    {id:"name",label:"Name (A–Z)",compare:(a,b)=>byName(a.name,b.name)},
    {id:"name-desc",label:"Name (Z–A)",compare:(a,b)=>byName(b.name,a.name)},
    {id:"newest",label:"Newest first",compare:(a,b)=>added(b)-added(a)},
    {id:"oldest",label:"Oldest first",compare:(a,b)=>added(a)-added(b)},
    {id:"shortest",label:"Shortest print",compare:(a,b)=>minutes(a)-minutes(b)},
    {id:"longest",label:"Longest print",compare:(a,b)=>minutes(b)-minutes(a)},
    {id:"lightest",label:"Least filament",compare:(a,b)=>grams(a)-grams(b)},
    {id:"heaviest",label:"Most filament",compare:(a,b)=>grams(b)-grams(a)},
  ]);
  const sorted=visible&&sorting.sort(visible);
  const filtered=!!(query||printerFilter||typeFilter||categoryFilter||materialFilter);
  const reset=()=>{setQuery("");setPrinterFilter("");setTypeFilter("");setCategoryFilter("");setMaterialFilter("");};
  const [narrow,setNarrow]=useState(()=>matchMedia("(max-width:1150px)").matches);
  useEffect(()=>{
    const media=matchMedia("(max-width:1150px)");
    const change=()=>setNarrow(media.matches);
    media.addEventListener("change",change);
    return ()=>media.removeEventListener("change",change);
  },[]);
  const viewKey="spoolside-view-v1-"+(narrow?"small":"wide");
  const [views,setViews]=useState<Record<string,string>>({});
  const display=fileIds?"Grid":views[viewKey] || readDisplay(viewKey,narrow);
  const [showFilters,setShowFilters]=useState(false);
  // Sections (Library › Sliced prints): prints grouped by the part type they are linked to; which are folded is remembered.
  const [closed,setClosed]=useState<string[]>(readClosedSections);
  const [overrides,setOverrides]=useState<Record<string,boolean>>({});
  useEffect(()=>{setOverrides({});},[filtered]);
  const toggleSection=(id:string,open:boolean)=>{
    if(filtered){setOverrides(o=>({...o,[id]:!open}));return;}
    const next=open?[...closed,id]:closed.filter(x=>x!==id);
    setClosed(next);
    try{localStorage.setItem(SECTIONS_KEY,JSON.stringify(next));}catch{/* storage unavailable: folds last until reload */}
  };
  const sections=!fileIds&&sorted?SLICED_SECTIONS.map(sec=>({...sec,files:sorted.filter(f=>sectionOf(linked(f))===sec.id)})).filter(sec=>sec.files.length):[];
  // A project's plates usually share its name ("iPhone Duo TPU Case - case (TPU)"); show what tells them apart.
  const shared=(()=>{
    if(!fileIds||!files||files.length<2)return "";
    const names=files.map(f=>f.name);let prefix=names[0];
    for(const n of names)while(prefix&&!n.startsWith(prefix))prefix=prefix.slice(0,-1);
    const cut=Math.max(prefix.lastIndexOf(" - "),prefix.lastIndexOf(" – "));
    return cut>0?prefix.slice(0,cut+3):"";
  })();
  const shown=(name:string)=>shared&&name.startsWith(shared)?name.slice(shared.length):name;
  const remove = async (f: LibraryFile) => {
    if (!(await confirmAction({ title: `Remove ${f.name} from the library?`, body: "The sliced print is removed from Spoolside.", confirmLabel: "Remove", danger: true }))) return;
    await api(`/api/library/${f.id}`, { method: "DELETE" }).catch((e) => notify(e.message, failure()));
    refresh();
  };
  const card=(f:LibraryFile)=>(
    <li key={f.id} className="sliced-card">
      <div className="sliced-thumb">
        <button className="sliced-thumb-open" aria-label={`View ${f.name} in 3D`} onClick={() => setViewing(f)}><SlicedPreview file={f} /></button>
      </div>
      <div className="sliced-body">
        <strong title={f.name}>{shown(f.name)}</strong>
        <small>
          {f.plates.map((p) => `${f.plates.length > 1 ? `Plate ${p.index} · ` : ""}${duration(p.minutes)} · ${p.grams} g${p.quantity ? ` · ${p.quantity} ${p.quantity === 1 ? "piece" : "pieces"}` : ""}`).join("  ·  ")}
          {f.plates[0]?.filaments.map((x) => <span key={x.id} className="color-dot" title={x.type} style={{ background: x.color }} />)}
        </small>
        <div className="sliced-actions">
          <button className="primary sliced-print" onClick={() => setPrinting(f)}><Play size={14} /> Print</button>
          {scope !== "personal" && f.plates[0] && <button className="secondary sliced-link" title="Link asset" onClick={() => setLinking({ file: f, plate: f.plates[0] })}>Link asset</button>}
        </div>
        <details className="file-options" onKeyDown={e=>{
          if(e.key==="Escape" && !document.querySelector('[role="dialog"]')){
            e.currentTarget.open=false;
            e.currentTarget.querySelector("summary")?.focus();
          }
        }}>
          <summary aria-label={"Options for "+f.name}>•••</summary>
          <div>
        <PrintDetails file={f} onSaved={refresh} notify={notify} />
        {!fileIds && <button className="icon-button sliced-delete" aria-label={`Remove ${f.name}`} onClick={() => remove(f)}><Trash2 size={15} /> Delete</button>}
          </div>
        </details>
        {f.preferredPrinterName && <small>{f.printerSource}: {f.preferredPrinterName}</small>}
        <PrintMetadata file={f} />
        {scope !== "personal" && <div className="plate-assets">
          {f.plates.map(p => <PlateChips key={p.index} plate={p} assets={assets} />)}
          {f.plates.slice(1).map(p => <button key={p.index} className="text-button sliced-link-extra" onClick={() => setLinking({ file: f, plate: p })}>Link asset · plate {p.index}</button>)}
        </div>}
      </div>
    </li>
  );
  return (
    <section className="panel print-library" data-display={display} aria-label="Print library">
      <div className="section-top">
        <h2>{title}</h2>
        {!fileIds && <select aria-label="Print layout" value={display} onChange={e=>{
          setViews({...views,[viewKey]:e.target.value});
          try {localStorage.setItem(viewKey,e.target.value)} catch {}
        }}>{["Grid","List","Compact"].map(v=><option key={v}>{v}</option>)}</select>}
        {!fileIds && <PrintUploadButton scope={scope} notify={notify} onUploaded={refresh} />}
      </div>
      {files && files.length === 0 && <div className="empty"><FileBox /><p>Upload sliced files from Orca or Bambu Studio (File → Export → Export all sliced file). Each plate becomes its own print.</p></div>}
      {!!files?.length && (!fileIds || files.length > 6) && <div className={`sliced-filters${showFilters ? " open" : ""}`} aria-label="Filter sliced prints">
        <input type="search" aria-label="Search sliced prints" placeholder="Search prints or linked assets…" value={query} onChange={e=>setQuery(e.target.value)}/>
        <select aria-label="Filter by printer" value={printerFilter} onChange={e=>setPrinterFilter(e.target.value)}><option value="">All printers</option><option value="override">Print overrides only</option><option value="unassigned">No assigned printer</option>{printerOptions.map(([id,name])=><option key={id} value={id}>{name}</option>)}</select>
        <select aria-label="Filter by part type" value={typeFilter} onChange={e=>setTypeFilter(e.target.value)}><option value="">All part types</option>{types.map(t=><option key={t} value={t}>{t}</option>)}<option value="unlinked">No linked assets</option></select>
        <select aria-label="Filter by category" value={categoryFilter} onChange={e=>setCategoryFilter(e.target.value)}><option value="">All categories</option>{categories.filter(c=>(files||[]).some(f=>linked(f).some(a=>a.category===c.id))).map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select>
        <select aria-label="Filter by material" value={materialFilter} onChange={e=>setMaterialFilter(e.target.value)}><option value="">All materials</option>{materials.map(m=><option key={m} value={m}>{m}</option>)}</select>
        <button type="button" className="secondary sliced-filter-toggle" aria-expanded={showFilters} onClick={() => setShowFilters(!showFilters)}>Filters{[printerFilter, typeFilter, categoryFilter, materialFilter].filter(Boolean).length ? ` · ${[printerFilter, typeFilter, categoryFilter, materialFilter].filter(Boolean).length}` : ""}</button>
        <div className="sliced-filter-summary"><small>{visible?.length} of {files.length} prints</small>{filtered&&<button className="text-button" onClick={reset}>Clear filters</button>}{sorting.menu}</div>
      </div>}
      {!!files?.length && !visible?.length && <p className="sliced-no-matches" role="status">No prints match these filters. Try another filter or clear them.</p>}
      {fileIds ? <ul className="sliced-grid">{sorted?.map(card)}</ul> : assetsLoaded && sections.map(sec => {
        const open = sec.id in overrides ? overrides[sec.id] : filtered || !closed.includes(sec.id);
        return <div key={sec.id} className="sliced-section">
          <h3><button type="button" className="sliced-section-head" aria-expanded={open} onClick={() => toggleSection(sec.id, open)}><ChevronDown size={16} aria-hidden="true" /><span>{sec.label}</span><small>{sec.files.length}</small></button></h3>
          {open && <ul className="sliced-grid">{sec.files.map(card)}</ul>}
        </div>;
      })}
      {printing && <LibraryPrintDialog file={printing} notify={notify} onClose={() => setPrinting(null)} />}
      {linking && <PlateAssetsEditor file={linking.file} plate={linking.plate} assets={assets} onClose={() => setLinking(null)} onSaved={refresh} notify={notify} />}
      {viewing && <PlateViewer file={viewing} assets={assets} onClose={() => setViewing(null)} />}
    </section>
  );
}

function LibraryPrintDialog({file, notify, onClose}: {file: LibraryFile; notify: Notify; onClose: () => void}) {
  const [machines, setMachines] = useState<Machine[]>([]), [selected, setSelected] = useState(""), [error, setError] = useState(""), [loaded, setLoaded] = useState(false);
  useEffect(() => {
    let active=true, first=true, timer=0;
    const load=async()=>{
      try {
        const data=await api<{machines:Machine[]}>("/api/workspace");
        if(!active)return;
        const idle=(data.machines||[]).filter(m=>m.connected&&!m.stale&&["IDLE","FINISH","FAILED"].includes(m.rawState||""));
        setMachines(idle);
        const initial=first;
        setSelected(old=>initial ? (file.preferredPrinter ? idle.find(m=>m.id===file.preferredPrinter)?.id || "" : idle[0]?.id || "") : idle.some(m=>m.id===old)?old:"");
        first=false;
        setError("");
      } catch {if(active)setError("Could not load printers")}
      if(active){setLoaded(true);timer=window.setTimeout(load,15000)}
    };
    void load();
    return ()=>{active=false;clearTimeout(timer)};
  }, [file.id]);
  const machine=machines.find(m=>m.id===selected);
  return <Dialog className="order-print-dialog library-print-dialog" title={`Print ${file.name}`} label={`Print ${file.name}`} onClose={onClose}>
    {error ? <p role="alert">{error}</p> : !loaded ? <p>Loading printers…</p> : !machines.length ? <p>No connected idle printer is available.</p> : <>{file.preferredPrinter && !machines.some(m=>m.id===file.preferredPrinter) && <p className="plate-meta">{file.preferredPrinterName || "The default printer"} is busy or offline. Choose another printer to continue.</p>}<label>Printer<select aria-label="Printer" value={selected} onChange={e=>setSelected(e.target.value)}><option value="" disabled>Choose a printer…</option>{machines.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select></label>{machine && <StartPrint key={machine.id} machine={machine} notify={notify} initialFile={file.id} onSent={onClose} />}</>}
  </Dialog>;
}

function PrintDetails({file, onSaved, notify}: {file: LibraryFile; onSaved: () => void; notify: Notify}) {
  const [editing, setEditing] = useState(false), [name, setName] = useState(file.name), [counts, setCounts] = useState<Record<number,string>>({}), [busy, setBusy] = useState(false);
  const [printers, setPrinters] = useState<Machine[]>([]), [printer, setPrinter] = useState(file.printer || "");
  // Which filament supply each of this print's filaments is costed as (blank: the filament-type default).
  const filaments = [...new Map(file.plates.flatMap(p => p.filaments).map(f => [f.id, f])).values()];
  const [supplies, setSupplies] = useState<{ id: string; name: string; kind: string }[]>([]), [fmap, setFmap] = useState<Record<string, string>>({}), [defaults, setDefaults] = useState<Record<string, string>>({});
  const open = () => { api<{machines:Machine[]}>("/api/workspace").then(d=>setPrinters(d.machines || [])).catch(()=>{});
    api<{ supplies?: { id: string; name: string; kind: string }[]; settings?: { filamentMap?: Record<string, string> } }>("/api/supplies").then(d => { setSupplies((d.supplies || []).filter(x => x.kind === "filament")); setDefaults(d.settings?.filamentMap || {}); }).catch(() => {});
    setFmap(Object.fromEntries(filaments.map(f => [String(f.id), file.filamentSupplies?.[f.id] || ""]))); setPrinter(file.printer || ""); setName(file.name); setCounts(Object.fromEntries(file.plates.map(p => [p.index, p.quantity == null ? "" : String(p.quantity)]))); setEditing(true); };
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true);
    try {
      const changed = Object.fromEntries(Object.entries(fmap).filter(([k, v]) => (file.filamentSupplies?.[k] || "") !== v).map(([k, v]) => [k, v || null]));
      if (Object.keys(changed).length) await api(`/api/library/${file.id}/filaments`, {method: "PUT", headers: {"Content-Type":"application/json"}, body: JSON.stringify(changed)});
      await api(`/api/library/${file.id}`, {method: "PATCH", headers: {"Content-Type":"application/json"}, body: JSON.stringify({name, printer: printer || null, quantities: file.plates.map(p => ({plate:p.index,quantity: counts[p.index] ? Number(counts[p.index]) : null}))})}); onSaved(); setEditing(false); notify("Print details saved"); }
    catch(e) { notify((e as Error).message, failure()); } finally { setBusy(false); }
  };
  return <><button className="icon-button sliced-edit" title="Edit details" aria-label={`Edit print details for ${file.name}`} onClick={open}><Pencil size={15} /> Edit</button>
    {editing && <Dialog className="plate-assets-editor print-details-editor" title="Print details" label={`Print details for ${file.name}`} busy={busy} onClose={() => setEditing(false)} onSubmit={save}
      footer={<><button type="button" className="text-button" disabled={busy} onClick={()=>setEditing(false)}>Cancel</button><button className="primary" disabled={busy}>{busy ? "Saving…" : "Save print details"}</button></>}>
      <label>Print name<input autoFocus required maxLength={80} value={name} onChange={e=>setName(e.target.value)} /></label>
      {file.plates.map(p=><label key={p.index}>{file.plates.length>1 ? `Plate ${p.index} · ` : ""}Pieces per print<input type="number" min={1} max={10000} step={1} placeholder="e.g. 144" value={counts[p.index] || ""} onChange={e=>setCounts({...counts,[p.index]:e.target.value})} /></label>)}
      <label>Default printer<select aria-label="Default printer" value={printer} onChange={e=>setPrinter(e.target.value)}><option value="">Use category default</option>{printers.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      <p className="plate-meta">Total pieces made by this plate. Leave blank if unknown.</p>
      {supplies.length > 0 && filaments.map(f => <label key={f.id}>Filament {f.id} ({f.type}) is costed as<select aria-label={`Costed filament for filament ${f.id}`} value={fmap[String(f.id)] || ""} onChange={e=>setFmap({...fmap,[String(f.id)]:e.target.value})}><option value="">Default for {f.type}{defaults[f.type] ? ` (${supplies.find(x=>x.id===defaults[f.type])?.name || "set"})` : " (not set)"}</option>{supplies.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>)}
    </Dialog>}
  </>;
}

const GcodeViewer = lazy(() => import("./GcodeViewer"));
const StlViewer = lazy(() => import("./StlViewer"));

// A sliced plate in 3D: its toolpath from the G-code, and the linked assets' models when there are any.
function PlateViewer({ file, assets, onClose }: { file: LibraryFile; assets: Asset[]; onClose: () => void }) {
  const [plateIndex, setPlateIndex] = useState(file.plates[0]?.index);
  const plate = file.plates.find((p) => p.index === plateIndex) || file.plates[0];
  const linked = (plate?.coverage || []).map((c) => assets.find((a) => a.id === c.assetId)).filter((a): a is Asset => !!a && a.hasStl !== false);
  const [view, setView] = useState<"toolpath" | "model">("toolpath");
  const color = plate?.filaments[0]?.color || "#e0201b";
  if (!plate) return null;
  return (
    <Dialog className="plate-viewer" title={file.name} label={`${file.name} in 3D`} onClose={onClose}>
        <p className="plate-meta">{file.plates.length > 1 ? `Plate ${plate.index} · ` : ""}{duration(plate.minutes)} · {plate.grams} g</p>
        <div className="plate-viewer-tabs">
          {file.plates.length > 1 && (
            <select aria-label="Plate" value={plate.index} onChange={(e) => setPlateIndex(Number(e.target.value))}>
              {file.plates.map((p) => <option key={p.index} value={p.index}>Plate {p.index}</option>)}
            </select>
          )}
          <div className="segmented" role="tablist">
            <button role="tab" aria-selected={view === "toolpath"} className={view === "toolpath" ? "active" : ""} onClick={() => setView("toolpath")}>Toolpath</button>
            <button role="tab" aria-selected={view === "model"} className={view === "model" ? "active" : ""} disabled={!linked.length} title={linked.length ? undefined : "Link assets to this plate to see their models"} onClick={() => setView("model")}>Model</button>
          </div>
        </div>
        <Suspense fallback={<div className="stl-viewer" />}>
          {view === "toolpath" || !linked.length
            ? <GcodeViewer key={`${file.id}:${plate.index}`} url={`/api/library/${file.id}/plates/${plate.index}/toolpath`} color={color} />
            : <StlViewer urls={linked.map((a) => `/api/assets/${a.id}/stl`)} colors={linked.map(() => color)} />}
        </Suspense>
        {view === "model" && linked.length > 0 && <p className="plate-meta">{linked.map((a) => a.name).join(" · ")}</p>}
    </Dialog>
  );
}

// The slicer's picture of the plate, from inside the sliced file.
function SlicedPreview({ file }: { file: LibraryFile }) {
  const [failed, setFailed] = useState(false);
  return failed ? <FileBox size={34} /> : <img src={`/api/library/${file.id}/preview.png?v=${encodeURIComponent(file.updated || file.created)}`} alt={`Slicer preview of ${file.name}`} loading="lazy" onError={() => setFailed(true)} />;
}

const PLATE_TYPES = ["Case", "Faceplate", "Sleeve", "Part"];
function PlateChips({plate, assets}: {plate: Plate; assets: Asset[]}) {
  const coverage = plate.coverage || [];
  return <div className="part-chips-list">{coverage.length ? coverage.map(c => <span className="part-chip" key={c.assetId} title={assets.find(a => a.id === c.assetId)?.name || "Deleted asset"}>{assets.find(a => a.id === c.assetId)?.name || "Deleted asset"}</span>) : <small>No assets linked</small>}</div>;
}

function PlateAssetsEditor({file, plate, assets, onClose, onSaved, notify}: {file: LibraryFile; plate: Plate; assets: Asset[]; onClose: () => void; onSaved: () => void; notify: Notify}) {
  const [ids, setIds] = useState<string[]>(() => (plate.coverage || []).map(c => c.assetId)), [query, setQuery] = useState(""), [busy, setBusy] = useState(false);
  const [type, setType] = useState("All");
  const choosable = assets.filter(a => a.hasStl && !ids.includes(a.id)).sort((x, y) => PLATE_TYPES.indexOf(x.type) - PLATE_TYPES.indexOf(y.type) || x.name.localeCompare(y.name));
  const save = async () => {
    setBusy(true);
    try { await api(`/api/library/${file.id}`, {method: "PATCH", headers: {"Content-Type": "application/json"}, body: JSON.stringify({plate: plate.index, assetIds: ids})}); onSaved(); onClose(); notify("Plate assets saved"); }
    catch(e) { notify((e as Error).message, failure()); } finally { setBusy(false); }
  };
  return <Dialog className="plate-assets-editor" title={`${file.name}${file.plates.length > 1 ? ` · Plate ${plate.index}` : ""}`} label={`Assets for ${file.name}`} busy={busy} onClose={onClose}
      footer={<><button className="text-button" disabled={busy} onClick={() => onClose()}>Cancel</button><button className="primary" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save plate assets"}</button></>}>
      <div className="part-chips-list">{ids.map(id => <button className="part-chip" key={id} disabled={busy} onClick={() => setIds(ids.filter(x => x !== id))}>{assets.find(a => a.id === id)?.name || "Deleted asset"} ×</button>)}</div>
      <input aria-label={`Search assets for plate ${plate.index}`} placeholder="Search assets" value={query} onChange={e => setQuery(e.target.value)} />
      <div className="plate-types" role="group" aria-label="Asset type">{["All", ...PLATE_TYPES].map(t => <button key={t} className={`filter-chip${type === t ? " selected" : ""}`} aria-pressed={type === t} onClick={() => setType(t)}>{t === "All" ? "All" : `${t}s`} <small>{choosable.filter(a => t === "All" || a.type === t).length}</small></button>)}</div>
      <div className="plate-options">{choosable.filter(a => (type === "All" || a.type === type) && a.name.toLowerCase().includes(query.toLowerCase())).map(a => <button disabled={busy} key={a.id} className="text-button" onClick={() => setIds([...ids,a.id])}>{a.name}</button>)}</div>
      <p className="plate-meta">Choose every part this plate prints.</p>
  </Dialog>;
}

function PrintMetadata({file}:{file:LibraryFile}) {
 const [open,setOpen]=useState(false),[data,setData]=useState<Record<string,unknown>|null>(null),[error,setError]=useState("");
 const show=()=>{setOpen(true);setError("");setData(null);api<{settings:Record<string,unknown>}>(`/api/library/${file.id}/metadata`).then(d=>setData(d.settings)).catch(e=>setError(e.message));};
 return <><button className="text-button sliced-metadata" onClick={show}><Info size={14}/> Print settings</button>{open&&<Dialog className="print-settings" title={file.name} label={`Print settings for ${file.name}`} onClose={()=>setOpen(false)}><p className="plate-meta">Settings recorded by the slicer. Check the printer profile, nozzle and bed before using another printer.</p>{file.preferredPrinterName&&<p>Assigned printer: {file.preferredPrinterName}</p>}{error?<p role="alert">{error}</p>:data===null?<p>Loading settings…</p>:Object.keys(data).length?<dl className="print-metadata">{Object.entries(data).map(([key,value])=><div key={key}><dt>{({curr_bed_type:'Bed type',printer_model:'Printer model',printer_variant:'Printer variant',printer_settings_id:'Printer profile',nozzle_diameter:'Nozzle diameter (mm)',layer_height:'Layer height (mm)',filament_settings_id:'Filament profile'} as Record<string,string>)[key] || key.replaceAll('_',' ')}</dt><dd>{Array.isArray(value)?value.join(', '):String(value)}</dd></div>)}</dl>:<p>No printer or bed settings were recorded in this file.</p>}<p className="plate-meta">Material: {Array.from(new Set(file.plates.flatMap(p=>p.filaments.map(f=>f.type)))).join(', ')||'Not recorded'}</p></Dialog>}</>;
}

// An asset's sliced prints: the plates linked to it, uploading a new sliced file for it (linked automatically),
// or linking a print already in the library.
export function AssetSlices({ asset, notify }: { asset: Asset; notify: Notify }) {
  const { files, refresh } = useLibrary("playcase");
  const [uploading, setUploading] = useState(false), [choosing, setChoosing] = useState<{ file: LibraryFile; plate: number }[] | null>(null), [picked, setPicked] = useState<string[]>([]);
  const linked = (files || []).flatMap((f) => f.plates.filter((p) => (p.coverage || []).some((c) => c.assetId === asset.id)).map((p) => ({ file: f, plate: p })));
  const link = async (targets: { file: LibraryFile; plate: number }[]) => {
    for (const { file, plate } of targets) {
      const current = file.plates.find((p) => p.index === plate)?.coverage?.map((c) => c.assetId) || [];
      if (current.includes(asset.id)) continue;
      await api(`/api/library/${file.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ plate, assetIds: [...current, asset.id] }) });
    }
  };
  const upload = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    try {
      const entries = await api<LibraryFile[]>("/api/library", { method: "POST", headers: { "Content-Type": "application/octet-stream", "X-File-Name": encodeURIComponent(file.name) }, body: file });
      const plates = entries.flatMap((f) => f.plates.map((p) => ({ file: f, plate: p.index })));
      if (plates.length === 1) {
        await link(plates);
        notify(`${entries[0].replaced ? "Updated" : "Uploaded"} ${entries[0].name} and linked it to ${asset.name}.`);
      } else {
        // Several plates: ask which ones print this asset.
        setPicked([]);
        setChoosing(plates);
        notify(`Split into ${plates.length} plates. Choose the ones that print ${asset.name}.`, { kind: "info" });
      }
    } catch (e) {
      notify((e as Error).message, failure());
    } finally {
      setUploading(false);
      refresh();
    }
  };
  const key = (t: { file: LibraryFile; plate: number }) => `${t.file.id}:${t.plate}`;
  const others = (files || []).filter((f) => !linked.some((l) => l.file.id === f.id));
  return (
    <section className="asset-slices" aria-label="Sliced prints">
      <h3>Sliced prints</h3>
      {linked.length === 0 && <p className="plate-meta">No sliced print linked yet.</p>}
      <ul>
        {linked.map(({ file, plate }) => (
          <li key={`${file.id}:${plate.index}`}>
            <img src={`/api/library/${file.id}/preview.png`} alt="" onError={(e) => (e.currentTarget.style.visibility = "hidden")} />
            <span><strong>{file.name}</strong><small>{file.plates.length > 1 ? `Plate ${plate.index} · ` : ""}{duration(plate.minutes)} · {plate.grams} g</small></span>
          </li>
        ))}
      </ul>
      {choosing && (
        <div className="asset-slices-choose">
          <p className="plate-meta">Which plates print {asset.name}?</p>
          {choosing.map((t) => (
            <label key={key(t)} className="check-row">
              <input type="checkbox" checked={picked.includes(key(t))} onChange={(e) => setPicked(e.target.checked ? [...picked, key(t)] : picked.filter((k) => k !== key(t)))} />
              <img src={`/api/library/${t.file.id}/preview.png`} alt="" onError={(e) => (e.currentTarget.style.visibility = "hidden")} /> {t.file.name}
            </label>
          ))}
          <div className="watch-actions">
            <button className="primary" disabled={!picked.length} onClick={async () => {
              try { await link(choosing.filter((t) => picked.includes(key(t)))); notify(`Linked to ${asset.name}.`); setChoosing(null); }
              catch (e) { notify((e as Error).message, failure()); }
              finally { refresh(); }
            }}>Link selected</button>
            <button className="text-button" onClick={() => setChoosing(null)}>Skip</button>
          </div>
        </div>
      )}
      <div className="asset-slices-actions">
        <label className="secondary upload-button">
          <Upload size={16} /> {uploading ? "Uploading…" : "Upload sliced print"}
          <input type="file" accept=".3mf" hidden disabled={uploading} onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ""; }} />
        </label>
        {others.length > 0 && (
          <select aria-label="Link an existing sliced print" value="" onChange={async (e) => {
            const file = others.find((f) => f.id === e.target.value);
            if (!file) return;
            try { await link(file.plates.map((p) => ({ file, plate: p.index }))); notify(`Linked ${file.name} to ${asset.name}.`); }
            catch (err) { notify((err as Error).message, failure()); }
            finally { refresh(); }
          }}>
            <option value="">Link an existing print…</option>
            {others.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
        )}
      </div>
    </section>
  );
}
