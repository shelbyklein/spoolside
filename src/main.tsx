import { PersonalLibrary } from "./PersonalLibrary";
import { HomeNotes } from "./HomeNotes";
import { BedTraining } from "./BedTraining";
import { Dialog } from "./Dialog";
import { useAppUpdates, RefreshAppButton } from "./AppUpdates";
import { FloatingSpool } from "./FloatingSpool";
import { OrderQueue, remainingUnits } from "./OrderQueue";
import { materialName } from "./FilamentManager";
import { Supplies } from "./Supplies";
import { PrintControls, PrintLibrary, PrintUploadButton, useRepeats, RepeatCard } from "./PrintControls";
import { Skeleton } from "./Skeleton";
import { UploadMenu } from "./UploadMenu";
import { AssetLibrary, AssetUploadButton, LIBRARY_SECTIONS, goTo, sectionFromPath } from "./AssetLibrary";
import { WaterBackground } from "./WaterBackground";
import { WaterHome } from "./WaterHome";
import { PrinterCards, PrinterRows, PrinterStrip, CameraFeed, jobName, shortPause, stateLabel } from "./PrinterCards";
import { OrderPrintDialog, OfferCards, AutoPrintSetting, AutoPrintSwitch, useDispatch, type Offer } from "./OrderPrint";
import type { PrintGroup } from "./order-model";
import { SpoolTiles } from "./LoadedSpools";
import { useWatches, WatchAttention, WatchStatus, RecentPrints, ImportDialogHost } from "./PrintWatch";
import { AppErrorBoundary } from "./recovery";
import { NotificationSettings } from "./NotificationSettings";
import { ClaudeButton } from "./ClaudeChat";
import { BedCheckSettings, BedWarnings } from "./BedCheck";
import { NeedsYou, PausedRow, pausedByPrinter } from "./NeedsYou";
import { ClaudeSettings, PrinterSettings } from "./SettingsSections";
import { notify, failure, Toasts } from "./Toast";
import { confirmAction, ConfirmHost } from "./Confirm";
import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { LayoutDashboard, Printer, Layers3, Ellipsis, Disc3, Settings, ArrowLeft, ArrowUpRight, Plus, Pause, Play, WifiOff, RefreshCw, Boxes, Clock3, Download, CircleHelp, RotateCcw, ArrowUp, Trash2, ShoppingBag, Upload } from "lucide-react";
import "@fontsource/dm-sans/latin-400.css";
import "@fontsource/dm-sans/latin-500.css";
import "@fontsource/dm-sans/latin-600.css";
import "@fontsource/manrope/latin-600.css";
import "@fontsource/manrope/latin-700.css";
import "./style.css";
import { Orders, initialOrders, OrderLine } from "./OrderWorkspace";
import { type Job, type Order, productionAllowed, isOpenOrder } from "./order-model";
import { useLiveWorkspace, type Machine, type Spool } from "./live-workspace";
import { useSort, byName } from "./sort";

const initialMachines: Machine[] = [
  {
    id: "1",
    name: "Mini One",
    state: "Printing",
    job: "Desk organizer",
    progress: 68,
    remaining: "42 min",
    material: "PLA · Tangerine",
  },
  {
    id: "2",
    name: "Mini Two",
    state: "Printing",
    job: "Planter trio",
    progress: 32,
    remaining: "1h 24m",
    material: "PLA · Seafoam",
  },
  {
    id: "3",
    name: "Mini Three",
    state: "Ready",
    job: "Ready for the next idea",
    progress: 0,
    remaining: "—",
    material: "PLA · Cloud white",
  },
  {
    id: "4",
    name: "Mini Four",
    state: "Offline",
    job: "Waiting for a connection",
    progress: 0,
    remaining: "—",
    material: "No filament assigned",
  },
];
const initialJobs: Job[] = [
  {
    id: "a",
    name: "Cable clips · set of 6",
    material: "Cloud white PLA",
    time: "28 min",
    printer: "Mini Three",
  },
  {
    id: "b",
    name: "Headphone stand",
    material: "Tangerine PLA",
    time: "2h 10m",
    printer: "Mini One",
  },
  {
    id: "c",
    name: "Gridfinity bin",
    material: "Seafoam PLA",
    time: "56 min",
    printer: "Mini Two",
  },
];
const initialSpools: Spool[] = [
  { id: "a", name: "Tangerine", color: "#ed8225", remaining: 640 },
  { id: "b", name: "Seafoam", color: "#62b5ae", remaining: 380 },
  { id: "c", name: "Cloud white", color: "#d9dedc", remaining: 820 },
  { id: "d", name: "Midnight", color: "#233e56", remaining: 120 },
];
function useSaved<T>(key: string, initial: T, enabled = true) {
  const [value, setValue] = useState<T>(() => {
    try {
      if (!enabled) return initial;
      const saved = localStorage.getItem(key);
      return saved ? JSON.parse(saved) : initial;
    } catch {
      return initial;
    }
  });
  useEffect(() => {
    if (enabled) localStorage.setItem(key, JSON.stringify(value));
  }, [key, value, enabled]);
  return [value, setValue] as const;
}
const tabs = [
  { name: "Overview", icon: LayoutDashboard },
  { name: "Printers", icon: Printer },
  { name: "PlayCase", icon: ShoppingBag },
  { name: "Personal", icon: Boxes },
  { name: "Queue", icon: Layers3 },
  { name: "Supplies", icon: Disc3 },
  { name: "Settings", icon: Settings },
];
// Phones show five tabs (Home, Printers, PlayCase, Queue, More); these three open from the More sheet instead.
const MORE_TABS: Record<string, string> = { Personal: "Your own projects", Supplies: "Filament, parts, packaging", Settings: "Printers, notifications" };
function tabFromPath() {
  const segment = window.location.pathname.split("/")[1] || "";
  if(segment.toLowerCase() === "orders") return "Orders";
  if(segment.toLowerCase() === "library") return "Library";
  // Inventory was removed; old /inventory links land on Orders.
  if(segment.toLowerCase() === "inventory") { history.replaceState(history.state, "", "/orders" + window.location.search); return "Orders"; }
  // Filament became Supplies; old /filament links still land there.
  if(segment.toLowerCase() === "filament") { history.replaceState(history.state, "", "/supplies" + window.location.search); return "Supplies"; }
  const match = tabs.find((t) => t.name.toLowerCase() === segment.toLowerCase());
  if (match) return match.name === "PlayCase" ? "Orders" : match.name;
  return new URLSearchParams(window.location.search).get("view") === "orders" ? "Orders" : "Overview";
}
function App() {
  const appUpdates = useAppUpdates();
  const remote = window.location.hostname === "spoolside.shelbyklein.com";
  const live = useLiveWorkspace(remote);
  const watch = useWatches(remote);
  const repeats = useRepeats(remote);
  const dispatch = useDispatch(remote);
  useEffect(() => document.documentElement.classList.add("ready"), []);
  useEffect(() => {
    // Safari can ignore viewport zoom limits; prevent its page-level pinch gesture.
    const stopZoom = (event: Event) => { if (matchMedia("(max-width: 760px)").matches) event.preventDefault(); };
    document.addEventListener("gesturestart", stopZoom, { passive: false });
    document.addEventListener("gesturechange", stopZoom, { passive: false });
    return () => {
      document.removeEventListener("gesturestart", stopZoom);
      document.removeEventListener("gesturechange", stopZoom);
    };
  }, []);
  // The water only runs where the full sidebar shows; phones get the plain tab bar.
  const [wideScreen, setWideScreen] = useState(() => matchMedia("(min-width: 761px)").matches);
  useEffect(() => {
    const mq = matchMedia("(min-width: 761px)");
    const on = () => setWideScreen(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  // Tablets (761 to 1150 px) get the Overview's printers as a strip under Needs you instead of a list under the orders.
  const [tablet, setTablet] = useState(() => matchMedia("(min-width: 761px) and (max-width: 1150px)").matches);
  useEffect(() => {
    const mq = matchMedia("(min-width: 761px) and (max-width: 1150px)");
    const on = () => setTablet(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  // The phone's More sheet (Personal, Supplies, Settings). It closes if the screen widens into the full sidebar.
  const [moreOpen, setMoreOpen] = useState(false);
  useEffect(() => { if (wideScreen) setMoreOpen(false); }, [wideScreen]);
  // Each tab has its own address (/orders, /library, …) so pages can be bookmarked and the back button works.
  const setTab = (name: string) => {
    setTabState(name);
    goTo("/" + name.toLowerCase());
  };
  // The address, so the sidebar can show which Library section is open.
  const [path, setPath] = useState(window.location.pathname);
  useEffect(() => {
    const onPop = () => { setTabState(tabFromPath()); setPath(window.location.pathname); };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  const [tab, setTabState] = useState(tabFromPath),
    [demoMachines, setMachines] = useSaved(
      "spoolside-machines-v1",
      initialMachines,
      !remote,
    ),
    [demoJobs, setDemoJobs] = useSaved(
      "spoolside-jobs-v1",
      initialJobs,
      !remote,
    ),
    [demoOrders, setDemoOrders] = useSaved<Order[]>(
      "spoolside-orders-v1",
      initialOrders,
      !remote,
    ),
    [demoSpools, setDemoSpools] = useSaved(
      "spoolside-spools-v1",
      initialSpools,
      !remote,
    );
  const machines:Machine[] = remote ? live.data.machines.map(m=>{
    const sending=live.data.printQueue?.some(row=>row.group?.pieces.some(p=>p.status?.printer===m.id && p.status.label==="Sending"));
    const displayState=m.stale || m.connected===false ? "Offline" : m.calibration || (m.state==="Ready" ? sending ? "Sending" :
      dispatch.held?.some(h=>h.printer===m.id) ? "Bed held" : undefined : undefined);
    return {...m,displayState};
  }) : demoMachines,
    jobs = remote ? live.data.jobs : demoJobs,
    orders = remote ? live.data.orders : demoOrders,
    spools = remote ? live.data.spools : demoSpools;
  const availableOrders = (dispatch.available || dispatch.offers).filter(a => {
    const m = machines.find(m => m.id === a.printer);
    return m?.connected && !m.stale && ["IDLE", "FINISH", "FAILED"].includes(m.rawState || "");
  }).map(a => a.orderId);
  const setJobs = (value: Job[]) =>
    remote ? live.update("jobs", value) : setDemoJobs(value);
  const setOrders = (value: Order[]) =>
    remote ? live.update("orders", value) : setDemoOrders(value);
  const updateOrder = (next: Order) => setOrders(orders.map((o) => (o.id === next.id ? next : o)));
  // Order print buttons (live only): a dialog to send the next piece, and ticking pieces by hand.
  const [printing, setPrinting] = useState<{ orderId: string; group: PrintGroup; printer?: string } | null>(null);
  const printOffer = (o: Offer) => {
    const group = orders.find((x) => x.id === o.orderId)?.printPlan?.find((g) => g.key === o.group);
    if (group?.next && o.fileId && (group.next.fileId!==o.fileId || group.next.plate!==o.plate)) {
      notify("This offer is for a different plate. Open the queue to check the next piece.",{kind:"error"});
      return;
    }
    if (group?.next) setPrinting({ orderId: o.orderId, group, printer: o.printer });
    else notify("That order changed. Refresh and try again.", { kind: "error" });
  };
  const dismissOffer = (o: Offer): Promise<unknown> => dispatch.dismiss(o.printer).catch((e) => notify(e.message, failure(() => dismissOffer(o))));
  const [training, setTraining] = useState<{id:string;name:string}|null>(null);
  const teachBed = (id:string,name:string) => {setSelected(null);setTraining({id,name});};
  const setAutoPrint = (on: boolean): Promise<void> => dispatch.setAuto(on).then(() => notify(on ? "Auto-print is on: free printers start the next queued piece when the bed looks clear." : "Auto-print is off.", { kind: on ? "success" : "info" })).catch((e) => notify(e.message, failure(() => setAutoPrint(on))));
  // "Bed cleared": the camera looks again now, and says whether it's happy.
  const recheckBed = async (printer: string, name: string) => {
    try {
      const d = await dispatch.recheck(printer);
      const still = d.held?.find((h) => h.printer === printer);
      notify(still ? `The camera still sees something on ${name}'s bed. If it's wrong, teach it the empty bed.` : `${name}'s bed looks clear.`, { kind: still ? "info" : "success" });
      live.retry();
    } catch (e) {
      notify((e as Error).message, failure(() => recheckBed(printer, name)));
    }
  };
  const printOrder = remote ? (order: Order, group: PrintGroup) => setPrinting({ orderId: order.id, group }) : undefined;
  const tick = async (order: Order, assetId: string, done: number) => {
    const r = await fetch(`/api/orders/${order.id}/pieces`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ assetId, done }) });
    if (!r.ok) notify((await r.json().catch(() => ({}))).error || "Couldn't save", failure(() => tick(order, assetId, done)));
    live.retry();
  };
  const tickPiece = remote ? tick : undefined;
  const printingOrder = printing && orders.find((o) => o.id === printing.orderId);
  const setSpools = (value: Spool[]) =>
    remote ? live.update("spools", value) : setDemoSpools(value);
  const [focusedOrder, setFocusedOrder] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [selected, setSelected] = useState<string | null>(null),
    [adding, setAdding] = useState(false),
    [filter, setFilter] = useState("All printers"),
    [online, setOnline] = useState(navigator.onLine),
    [hosted, setHosted] = useState(false),
    [install, setInstall] = useState<any>(null);
  const busyRank = (m: Machine) => ({ Printing: 0, Paused: 1, Offline: 3 } as Record<string, number>)[m.state] ?? 2;
  // "1h 5m" or "8 min" left; idle printers sort last.
  const minutesLeft = (m: Machine) => m.state !== "Printing" && m.state !== "Paused" ? Infinity : (Number(/(\d+)\s*h/.exec(m.remaining)?.[1] || 0) * 60 + Number(/(\d+)\s*m/.exec(m.remaining)?.[1] || 0));
  const printerSort = useSort<Machine>("printers", "printers", [
    { id: "name", label: "Name (A–Z)", compare: (a, b) => byName(a.name, b.name) },
    { id: "status", label: "Printing first", compare: (a, b) => busyRank(a) - busyRank(b) || byName(a.name, b.name) },
    { id: "soonest", label: "Finishing soonest", compare: (a, b) => minutesLeft(a) - minutesLeft(b) || busyRank(a) - busyRank(b) || byName(a.name, b.name) },
  ]);
  useEffect(() => {
    fetch("/api/status", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => setHosted(data?.host === "beelink"))
      .catch(() => {});
  }, []);
  useEffect(() => {
    const on = () => setOnline(navigator.onLine);
    const prompt = (e: Event) => {
      e.preventDefault();
      setInstall(e);
    };
    window.addEventListener("online", on);
    window.addEventListener("offline", on);
    window.addEventListener("beforeinstallprompt", prompt);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", on);
      window.removeEventListener("beforeinstallprompt", prompt);
    };
  }, []);
  const openDetail = (id: string) => setSelected(id);
  const resumePrinter = async (m: Machine) => {
    const r = await fetch(`/api/printers/${m.id}/resume`, { method: "POST" }).catch(() => null);
    if (r?.ok) notify(`Resumed ${m.name}.`);
    else notify(`Couldn't resume ${m.name}.`, failure(() => resumePrinter(m)));
    live.retry();
  };
  const current = machines.find((m) => m.id === selected);
  const toggle = (id: string) => {
    if (remote) {
      notify("Live printer controls are not enabled yet.", { kind: "info" });
      return;
    }
    setMachines(
      machines.map((m) =>
        m.id === id
          ? { ...m, state: m.state === "Printing" ? "Paused" : "Printing" }
          : m,
      ),
    );
    notify("Demo printer state updated. No command sent to a printer.");
  };
  const removeJob = (id: string) => {
    if (jobs.find((j) => j.id === id)?.orderId) {
      notify(
        "Linked order jobs stay in the production record. Mark a failed print in Orders instead.",
        { kind: "info" },
      );
      return;
    }
    setJobs(jobs.filter((j) => j.id !== id));
    notify(
      remote
        ? "Job removed from the production queue."
        : "Job removed from your demo queue.",
    );
  };
  const overviewOrders = orders.filter(isOpenOrder);
  // The overview lists the oldest open orders first: the next ones to fulfill.
  const orderNumber = (o: Order) => Number(o.number.replace(/\D/g, "")) || 0;
  const nextOrders = [...overviewOrders].sort((a, b) => orderNumber(a) - orderNumber(b)).slice(0, 10);
  const queueJobs = jobs.filter(
    (j) =>
      !j.orderId ||
      (orders.some((o) => o.id === j.orderId && productionAllowed(o)) &&
        (j.state === "Queued" || j.state === "Printing")),
  );
  const queue = (
    <section className="panel queue">
      <div className="section-top">
        <div>
          <h2>Up next</h2>
        </div>
        <button
          className="text-button"
          onClick={() => {
            setTab("Queue");
            setAdding(!remote);
          }}
        >
          <Plus size={16} /> Add job
        </button>
      </div>
      {adding && (
        <form
          className="job-form"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            if (!String(f.get("name")).trim()) {
              notify("Enter a job name before adding it to the queue.", { kind: "error" });
              return;
            }
            setJobs([
              ...jobs,
              {
                id: crypto.randomUUID(),
                name: String(f.get("name")).trim(),
                material: String(f.get("material")),
                time: String(f.get("time")),
                printer: String(f.get("printer")),
              },
            ]);
            setAdding(false);
            notify(
              remote
                ? "Added to the production queue."
                : "Added to your demo queue.",
            );
          }}
        >
          <label>
            Job name
            <input
              name="name"
              required
              maxLength={80}
              placeholder="What are we making?"
            />
          </label>
          <label>
            Filament
            {spools.length ? <select name="material">{spools.map(s => <option key={s.id}>{s.name}</option>)}</select> : <input name="material" required placeholder="Material and color, e.g. Black PLA" maxLength={100} />}
          </label>
          <label>
            Printer
            <select name="printer">
              {machines.map((m) => (
                <option key={m.id}>{m.name}</option>
              ))}
            </select>
          </label>
          <label>
            Estimated time
            <input name="time" required defaultValue="30 min" />
          </label>
          <div>
            <button className="primary" type="submit">
              Add to queue
            </button>
            <button
              className="text-button"
              type="button"
              onClick={() => setAdding(false)}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
      {queueJobs.length === 0 ? (
        <div className="empty">
          <Layers3 />
          <h3>Queue empty</h3>
        </div>
      ) : (
        <div className="job-list">
          {queueJobs.map((j, i) => (
            <div className="job-row" key={j.id}>
              <span className="job-number">{i + 1}</span>
              <div className="job-copy">
                <strong>{j.name}</strong>
                <span>
                  {j.material} <b>·</b> {j.printer}
                  {j.orderId && (
                    <>
                      {" "}
                      <b>·</b> {j.units} units · {j.state}
                    </>
                  )}
                </span>
              </div>
              <span className="job-time">
                <Clock3 size={14} />
                {j.time}
              </span>
              {j.orderId && tab === "Queue" && (
                <button
                  className="text-button"
                  onClick={() => {
                    setFocusedOrder(j.orderId || null);
                    setTab("Orders");
                  }}
                >
                  View order
                </button>
              )}
              {tab === "Queue" && (
                <>
                  <button
                    className="icon-button"
                    aria-label={`Move ${j.name} up`}
                    disabled={i === 0}
                    onClick={() => {
                      const next = [...jobs];
                      const currentIndex = next.findIndex(
                        (job) => job.id === j.id,
                      );
                      const previousIndex = next.findIndex(
                        (job) => job.id === queueJobs[i - 1].id,
                      );
                      [next[previousIndex], next[currentIndex]] = [
                        next[currentIndex],
                        next[previousIndex],
                      ];
                      setJobs(next);
                    }}
                  >
                    <ArrowUp size={17} />
                  </button>
                  <button
                    className="icon-button"
                    disabled={!!j.orderId}
                    title={
                      j.orderId
                        ? "Manage linked print jobs in Orders"
                        : undefined
                    }
                    aria-label={`Remove ${j.name}`}
                    onClick={() => removeJob(j.id)}
                  >
                    <Trash2 size={17} />
                  </button>
                </>
              )}
            </div>
          ))}
        </div>
      )}
      {tab === "Overview" && (
        <button className="queue-link" onClick={() => setTab("Queue")}>
          View your queue <ArrowUpRight size={16} />
        </button>
      )}
    </section>
  );
  const filament = (
    <section className="panel filament">
      <div className="section-top">
        <div>
          <h2>Filament</h2>
        </div>
        <button
          className="icon-button"
          aria-label="Manage filament"
          onClick={() => setTab("Supplies")}
        >
          <ArrowUpRight size={19} />
        </button>
      </div>
      {spools.length === 0 && <div className="empty"><p>No filament recorded.</p></div>}
      {spools.map((s) => (
        <div className="spool-row" key={s.id}>
          <div
            className="spool-disc"
            style={{ "--spool": s.color } as React.CSSProperties}
          >
            <span />
          </div>
          <div className="spool-copy">
            <strong>{s.name}</strong>
            <span>{s.materialId ? materialName(s.materialId) : "Unassigned material"}</span>
          </div>
          {tab === "Supplies" ? (
            <label className="grams">
              <input
                aria-label={`${s.name} remaining grams`}
                type="number"
                min="0"
                max="1000"
                value={s.remaining}
                onChange={(e) =>
                  setSpools(
                    spools.map((p) =>
                      p.id === s.id
                        ? {
                            ...p,
                            remaining: Math.min(
                              1000,
                              Math.max(0, Number(e.target.value)),
                            ),
                          }
                        : p,
                    ),
                  )
                }
              />{" "}
              g
            </label>
          ) : (
            <span className={s.remaining < 150 ? "low" : ""}>
              {s.remaining} g {s.remaining < 150 && <small>Running low</small>}
            </span>
          )}
        </div>
      ))}
      <div className="filament-note">
        <Disc3 size={16} />{" "}
        {spools.reduce((n, s) => n + s.remaining, 0).toLocaleString()} g remaining
      </div>
    </section>
  );
  // What the workspace shows before data arrives or after a refresh fails: placeholders first, then (if the first load
  // failed) still placeholders under the banner; once something loaded, a failed refresh keeps it, dimmed.
  const placeholder: "loading" | "unavailable" | undefined = !remote || live.loadedAt ? undefined : live.loading ? "loading" : "unavailable";
  const stale = remote && !!live.loadFailure && !!live.loadedAt;
  const noPrinters = remote && !placeholder && machines.length === 0;
  const loadTime = live.loadedAt ? new Date(live.loadedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "";
  const loadBanner = remote && live.loadFailure ? (
    <div className="live-error" role="alert" key="load-failed">
      <span>{live.loadFailure === "auth" ? "Your session expired. Sign in again." : `Can't reach Spoolside.${loadTime ? ` Showing what loaded at ${loadTime}.` : ""}`}</span>
      <button onClick={live.retry}>Retry</button>
    </div>
  ) : null;
  const blockWhenStale = (e: React.MouseEvent) => {
    if (!stale || (e.target as HTMLElement).closest(".page-heading, .live-error, .offline-note, .sidebar")) return;
    if ((e.target as HTMLElement).closest("button, a, summary, label, input, select")) { e.preventDefault(); e.stopPropagation(); }
  };
  // One Upload menu: a sliced print or an asset.
  const overviewUploads = remote ? <UploadMenu wide={wideScreen}>{(close) => <>
    <PrintUploadButton label="Sliced print (.3mf)" notify={notify} onUploaded={() => {close();live.retry();dispatch.refresh();}} />
    <AssetUploadButton notify={notify} onUploaded={() => {close();live.retry();dispatch.refresh();}} />
  </>}</UploadMenu> : null;
  // Everything that needs you, as one list: bed warnings, watcher alerts, held beds, paused printers, offers, reviews.
  const refreshFarm = () => { watch.refresh(); live.retry(); dispatch.refresh(); };
  const heldBySpoolside = new Set(watch.watches.filter((w) => !w.ended && w.alert?.paused).map((w) => w.printer));
  const pausedPrinters = remote ? pausedByPrinter(machines, heldBySpoolside) : [];
  const needsCount = (dispatch.warnings?.length || 0) + watch.watches.filter((w) => !w.ended && w.alert).length + (dispatch.held?.length || 0) + (pausedPrinters.length ? 1 : 0) + dispatch.offers.length + (watch.watches.some((w) => w.ended && !w.outcome) ? 1 : 0);
  const inspectPiece=(action:string,id?:string)=>{
    if(action==="library") return goTo(id && /^[0-9a-f-]{36}$/.test(id) ? "/library/"+id : "/library/sliced");
    if(action==="spools") return setTab("Supplies");
    if(action==="review") return goTo("/printers"+(id?"?rate="+encodeURIComponent(id):""));
    if(id) openDetail(id);
  };
  const needs = (water = false) => remote ? <NeedsYou water={water} count={needsCount}>
    <BedWarnings warnings={dispatch.warnings || []} refresh={refreshFarm} notify={notify} />
    <WatchAttention watches={watch.watches.filter(w=>!w.ended)} refresh={refreshFarm} notify={notify} />
    <PausedRow machines={pausedPrinters} notify={notify} refresh={refreshFarm} />
    <OfferCards offers={[]} held={dispatch.held} onTeach={teachBed} onRecheck={recheckBed} onPrint={printOffer} onDismiss={dismissOffer} />
    <WatchAttention watches={watch.watches.filter(w=>!!w.ended)} refresh={refreshFarm} notify={notify}/>
    {!!dispatch.offers.length && <details className="optional-work"><summary>Available printers ({dispatch.offers.length})</summary>
    <OfferCards offers={dispatch.offers} onPrint={printOffer} onDismiss={dismissOffer} />
    </details>}
  </NeedsYou> : null;
  return (
    <div className="app">
      {appUpdates.available && <div className="app-update" role="status"><span>A new Spoolside version is ready.</span><RefreshAppButton checking={appUpdates.checking} refresh={appUpdates.refresh} /></div>}
      <aside className="sidebar">
        {wideScreen && <WaterBackground />}
        <a className="brand" href="/" aria-label="Spoolside home">
          <img src="/icon-192.png" alt="" />
          <span>
            spoolside<span className="brand-dot">.</span>
          </span>
        </a>
        <nav aria-label="Main navigation">
          {tabs.filter((t) => wideScreen || !(t.name in MORE_TABS)).map((t) => {
            const current = tab === t.name || (t.name === "PlayCase" && ["Orders","Library"].includes(tab));
            const queued = remote ? remainingUnits(live.data.printQueue || []) : queueJobs.length;
            return (
            <React.Fragment key={t.name}>
            <button
              key={t.name}
              className={current ? "nav-item selected" : "nav-item"}
              aria-current={current ? "page" : undefined}
              onClick={() => {
                setTab(t.name === "PlayCase" ? "Orders" : t.name);
                setSelected(null);
              }}
            >
              <t.icon size={20} />
              <span>{t.name === "Overview" && !wideScreen ? "Home" : t.name}</span>
              {t.name === "Queue" && !placeholder && (wideScreen || queued > 0) && <small>{queued}</small>}
            </button>
            {t.name === "PlayCase" && wideScreen && <div className="playcase-subnav"><button className={tab === "Orders" ? "selected" : ""} onClick={() => setTab("Orders")}>Orders</button><button className={tab === "Library" ? "selected" : ""} onClick={() => setTab("Library")}>Library</button>{tab === "Library" && <div className="library-subnav">{LIBRARY_SECTIONS.map(s => <button key={s.name} className={sectionFromPath(path) === s.name ? "selected" : ""} onClick={() => goTo(s.path)}>{s.name}</button>)}</div>}</div>}
            </React.Fragment>
            );
          })}
          {!wideScreen && (
            <button className={tab in MORE_TABS ? "nav-item selected" : "nav-item"} aria-current={tab in MORE_TABS ? "true" : undefined} aria-haspopup="dialog" aria-expanded={moreOpen} onClick={() => setMoreOpen(true)}>
              <Ellipsis size={20} />
              <span>More</span>
            </button>
          )}
        </nav>
        <div className="sidebar-bottom">
          <FloatingSpool />
          <button
            onClick={() => {
              setTab("Settings");
              notify("Connection setup is explained in Settings.", { kind: "info" });
            }}
          >
            <CircleHelp size={16} /> Getting connected{" "}
            <ArrowUpRight size={14} />
          </button>
          <span className="version">Spoolside · early access</span>
        </div>
      </aside>
      {moreOpen && !wideScreen && (
        <Dialog title="More" onClose={() => setMoreOpen(false)} className="more-sheet">
          <div className="more-list">
            {tabs.filter((t) => t.name in MORE_TABS).map((t) => (
              <button
                key={t.name}
                className={tab === t.name ? "more-item selected" : "more-item"}
                aria-current={tab === t.name ? "page" : undefined}
                aria-describedby={`more-hint-${t.name}`}
                onClick={() => {
                  setMoreOpen(false);
                  setTab(t.name);
                  setSelected(null);
                }}
              >
                <t.icon size={20} />
                <span>{t.name}</span>
                <small id={`more-hint-${t.name}`} aria-hidden="true">{MORE_TABS[t.name]}</small>
              </button>
            ))}
          </div>
        </Dialog>
      )}
      <main>
        {!wideScreen && tab === "Overview" ? (
          <WaterHome tools={remote ? <><ClaudeButton compact />{overviewUploads}</> : overviewUploads} bedsToClear={(dispatch.held || []).map(h => h.printer)} attention={<>{needs(true)}{remote && <NotificationSettings compact />}{remote && <HomeNotes water orders={orders} openOrder={(id) => { setFocusedOrder(id); setTab("Orders"); }} notify={notify} />}</>} machines={machines} orders={overviewOrders} loading={!!placeholder} banner={loadBanner} stale={stale} openPrinter={setSelected} openOrder={(id) => { setFocusedOrder(id); setTab("Orders"); }} go={(t) => { setSelected(null); setFocusedOrder(null); setTab(t); }} />
        ) : (
        <div className={["Overview", "Queue", "Printers", "Orders"].includes(tab) && stale ? "main-content stale" : "main-content"} onClickCapture={blockWhenStale}>
          <div className="page-heading">
            <div>
              <h1>{["Orders","Library"].includes(tab) ? "PlayCase" : tab}</h1>
            </div>
            <div className="page-actions">
              {/* Pages put their own header controls here (Library's section tabs). */}
              <div id="page-heading-slot" className="page-heading-slot" />
              {remote && <ClaudeButton compact={!wideScreen} />}
              {tab === "Overview" && overviewUploads}
              {remote && tab !== "Library" && (
                <button
                  className={`secondary icon-only${refreshing ? " spinning" : ""}`}
                  aria-label="Refresh orders"
                  title={live.data.lastSync ? "Store checked " + new Date(live.data.lastSync).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "Refresh orders"}
                  disabled={refreshing}
                  onClick={async () => {
                    setRefreshing(true);
                    try { await live.sync(); } finally { setRefreshing(false); }
                  }}
                >
                  <RefreshCw size={17} />
                </button>
              )}
              {!remote && !["Settings", "Orders", "Library", "Personal"].includes(tab) && (
                <button
                  className="secondary"
                  onClick={() => {
                    setTab("Queue");
                    setAdding(!remote);
                  }}
                >
                  <Plus size={17} /> {remote ? "Print queue" : "Add to queue"}
                </button>
              )}
            </div>
          </div>
          {loadBanner}
          {remote && live.error && (
            <div className="live-error" role="alert">
              <span>{live.error}</span>
              <button onClick={live.retry}>Retry</button>
              <button onClick={live.reload}>Reload server state</button>
            </div>
          )}
          {remote && live.data.syncError && (
            <div className="live-error" role="status">
              {live.data.syncError}. Last successful orders are retained.
            </div>
          )}
          {placeholder === "loading" && <div className="sr-only" role="status">Loading…</div>}
          {!online && (
            <div className="offline-note">
              {remote
                ? "You’re offline. Live data cannot refresh and production changes cannot be saved until connection returns."
                : "You’re offline. Your saved demo workspace is still available."}
            </div>
          )}
          <div className={tab === "Overview" ? "overview-split" : undefined}>
          {tab === "Overview" && (
            <div className="overview-main">
            {needs()}
            {remote && <NotificationSettings compact />}
            {remote && tablet && <PrinterStrip placeholder={placeholder} machines={printerSort.sort(machines)} live={remote} onOpen={openDetail} heldBySpoolside={heldBySpoolside} onAll={() => setTab("Printers")} />}
            {remote && <HomeNotes orders={orders} openOrder={(id) => { setFocusedOrder(id); setTab("Orders"); }} notify={notify} />}
            {remote && <OrderQueue inspect={inspectPiece} entries={live.data.printQueue || []} orders={orders} machines={machines} abbreviated={tab === "Overview"} onPrint={printOrder!} onOpen={() => setTab("Queue")} onOpenOrder={(id) => { setFocusedOrder(id); setTab("Orders"); }} placeholder={placeholder} control={placeholder ? undefined : <AutoPrintSwitch auto={dispatch.auto} vision={dispatch.vision} onChange={setAutoPrint} />} />}
            <section className="overview-orders" aria-label="PlayCase orders overview">
              <div className="section-top">
                <div><h2>PlayCase orders <span className="order-count">{placeholder ? "—" : overviewOrders.length}</span></h2></div>
                <button className="text-button" onClick={() => {setFocusedOrder(null);setTab("Orders");}}>View orders <ArrowUpRight size={16} /></button>
              </div>
              <div className="orders-list">
                {placeholder ? <Skeleton rows={3} still={placeholder === "unavailable"} tall /> : overviewOrders.length === 0 ? <div className="empty"><p>{remote && !live.data.lastSync ? "Waiting for store sync." : "No open orders."}</p></div> : nextOrders.map(order => {
                  return <OrderLine key={order.id} order={order} onOpen={(id) => { setFocusedOrder(id); setTab("Orders"); }} />;
                })}
              </div>
              {overviewOrders.length > 10 && <p className="overview-order-more">Showing the 10 oldest of {overviewOrders.length} open orders.</p>}
            </section>
            </div>
          )}
          {tab === "Overview" && remote && !tablet && (
            <div className="fleet-column overview-fleet">
              <PrinterRows placeholder={placeholder} machines={printerSort.sort(machines)} live={remote} onOpen={openDetail} heldBySpoolside={heldBySpoolside} onAll={() => setTab("Printers")} />
            </div>
          )}
          {(tab === "Printers" || (tab === "Overview" && !remote)) && (
            <div className="fleet-column">
              {tab==="Printers" && remote && !wideScreen && machines.length>0 && <div className="farm-strip">
                {machines.map(m=><button key={m.id} onClick={()=>openDetail(m.id)} aria-label={"Inspect "+m.name}><strong>{m.name}</strong><span>{stateLabel(m,heldBySpoolside)}{m.state==="Printing"?" "+m.progress+"%":""}</span></button>)}
                <button onClick={()=>document.querySelector(".printer-card")?.scrollIntoView({block:"center"})}>Cameras ↓</button>
              </div>}
              {tab === "Printers" && needs()}
              <div className="fleet-heading">
                <h2>
                  Your printers {!placeholder && <span>{machines.length}</span>}
                </h2>
                <select
                  aria-label="Filter printers"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                >
                  <option>All printers</option>
                  <option>Printing</option>
                  <option>Ready</option>
                  <option>Offline</option>
                  <option>Paused</option>
                </select>
                {printerSort.menu}
              </div>
              <PrinterCards
                placeholder={placeholder}
                total={machines.length}
                machines={printerSort.sort(machines.filter((m) => filter === "All printers" || m.state === filter))}
                live={remote}
                onOpen={openDetail}
                repeats={repeats || []}
                heldBySpoolside={heldBySpoolside}
              />
              {tab === "Printers" && remote && <button className="text-button library-link" onClick={() => goTo("/library/sliced")}>Sliced prints are in the Library →</button>}
            </div>
          )}
          </div>
          {(tab === "Queue" || tab === "Supplies" || (tab === "Overview" && !remote)) && (
            <div
              className={tab === "Overview" && !remote ? "bottom-grid" : "single-section"}
            >
              {tab !== "Supplies" && (remote ? <OrderQueue inspect={inspectPiece} entries={live.data.printQueue || []} orders={orders} machines={machines} abbreviated={tab === "Overview"} onPrint={printOrder!} onOpen={() => setTab("Queue")} onOpenOrder={(id) => { setFocusedOrder(id); setTab("Orders"); }} placeholder={placeholder} control={placeholder ? undefined : <AutoPrintSwitch auto={dispatch.auto} vision={dispatch.vision} onChange={setAutoPrint} />} /> : queue)}
              {tab === "Supplies" && remote ? <Supplies notify={notify} machines={machines}/> : tab !== "Queue" && !remote && filament}
            </div>
          )}
          {["Orders","Library"].includes(tab) && <div className="segmented playcase-sections" aria-label="PlayCase sections"><button onClick={() => setTab("Orders")} className={tab === "Orders" ? "active" : ""}>Orders</button><button onClick={() => setTab("Library")} className={tab === "Library" ? "active expanded" : ""}>Library</button>{tab === "Library" && <span id="library-sections-slot" className="library-sections-slot" />}</div>}
          {tab === "Personal" && <PersonalLibrary notify={notify} />}
          {tab === "Library" && <AssetLibrary notify={notify} />}
          {tab === "Orders" && (
            <Orders
              placeholder={placeholder}
              openOrderId={focusedOrder}
              live={remote}
              orders={orders}
              availableOrders={availableOrders}
              onOrderChange={updateOrder}
              onPrint={printOrder}
              onTick={tickPiece}
            />
          )}
          {tab === "Settings" && (
            <section className="settings panel">
              <h2>
                {remote ? "Live connections" : "Bring your printers online"}
              </h2>
              {!remote && (
                <>
                  <ol>
                    <li>
                      Run the bridge on an always-on Mac, PC, or Raspberry Pi on
                      the printer network.
                    </li>
                    <li>
                      Pair each printer with its LAN IP, serial number, and
                      access code.
                    </li>
                    <li>Link the bridge to your private online workspace.</li>
                  </ol>
                  <div className="connection-note">
                    <WifiOff size={20} />
                    <div>
                      <strong>Live connection is coming next</strong>
                      <p>
                        No printers are paired. Don’t enter printer credentials
                        in this demo.
                      </p>
                    </div>
                  </div>
                </>
              )}
              <h2>PlayCase orders</h2>
              <p>{remote ? "playcase.gg · read-only" : "Sample orders"}</p>
              <button className="secondary" onClick={() => setTab("Orders")}>
                <ShoppingBag size={16} /> View orders
              </button>
              {remote && <ClaudeSettings />}
              {remote && <PrinterSettings machines={machines} onOpen={(id) => { setTab("Printers"); openDetail(id); }} />}
              {remote && <AutoPrintSetting auto={dispatch.auto} vision={dispatch.vision} onChange={setAutoPrint} />}
              {remote && <NotificationSettings />}
              <h2>App updates</h2>
              <p>Checks for updates when you reopen the app. Refresh here to get the latest version now.</p>
              <RefreshAppButton checking={appUpdates.checking} refresh={appUpdates.refresh} />
              <h2>Install Spoolside</h2>
              <p>Safari → Share → Add to Home Screen.</p>
              {install && (
                <button
                  className="primary"
                  onClick={async () => {
                    await install.prompt();
                    setInstall(null);
                  }}
                >
                  <Download size={16} /> Install app
                </button>
              )}
              {hosted && (
                <>
                  <h2>Account</h2>
                  <form
                    method="post"
                    action="/logout"
                    onSubmit={async (e) => {
                      e.preventDefault();
                      const response = await fetch("/logout", {
                        method: "POST",
                        credentials: "same-origin",
                      }).catch(() => null);
                      if (!response?.ok) {
                        notify("Sign-out failed. Please try again.", { kind: "error" });
                        return;
                      }
                      await Promise.all(
                        (await navigator.serviceWorker.getRegistrations()).map(
                          (r) => r.unregister(),
                        ),
                      );
                      await Promise.all(
                        (await caches.keys()).map((k) => caches.delete(k)),
                      );
                      window.location.replace("/login");
                    }}
                  >
                    <button className="secondary" type="submit">
                      Sign out
                    </button>
                  </form>
                </>
              )}
              {!remote && (
                <>
                  <h2>Demo workspace</h2>
                  <p>
                    Queue, filament, and simulated printer changes are saved
                    only in this browser.
                  </p>
                  <button
                    className="secondary"
                    onClick={async () => {
                      if (
                        await confirmAction({
                          title: "Reset the demo workspace?",
                          body: "Demo printers, orders, queue, and filament go back to their starting values.",
                          confirmLabel: "Reset",
                          danger: true,
                        })
                      ) {
                        setMachines(initialMachines);
                        setJobs(initialJobs);
                        setSpools(initialSpools);
                        setOrders(initialOrders);
                        notify("Demo workspace reset.");
                      }
                    }}
                  >
                    <RotateCcw size={16} /> Reset demo data
                  </button>
                </>
              )}
            </section>
          )}
          <footer>
            <span>
              <span className="tiny-dot" />{" "}
              {online ? "Online" : "Offline"}
            </span>
          </footer>
        </div>
        )}
      </main>
      {current && (
        <Dialog
          size="wide"
          className="detail-panel"
          title={current.name}
          label={`${current.name} details`}
          closeLabel="Close printer details"
          headExtra={<>
            <button type="button" className="text-button detail-back" onClick={() => setSelected(null)}>
              <ArrowLeft size={18} aria-hidden="true" /> Back to workspace
            </button>
            <span className={`pill ${heldBySpoolside.has(current.id) ? "red" : current.state === "Paused" ? "blue" : current.state === "Printing" ? "teal" : ["Error", "Offline"].includes(current.state) ? "red" : ""}`}>{stateLabel(current, heldBySpoolside)}</span>
          </>}
          onClose={() => setSelected(null)}
        >
            <p className="detail-sub">
              Bambu Lab A1 mini ·{" "}
              <span className={remote && (current.stale || !current.connected) ? "detail-bad" : ""}>{remote ? (current.stale || !current.connected ? "Disconnected" : "Live LAN") : "Demo"}</span>
              {remote && current.seen ? ` · ${new Date(current.seen).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : ""}
            </p>
            {remote && current.state === "Paused" && current.pauseReason && !heldBySpoolside.has(current.id) && (
              <div className="detail-banner" role="status">
                <Pause size={16} />
                <span><b>{shortPause(current).split(" · ")[0]}</b>{current.pauseReason.replace(/^Paused( at layer \d+ of \d+)?:?/, "").replace(/^ by the printer/, " by the printer")}</span>
                <button className="primary" onClick={() => resumePrinter(current)}><Play size={14} /> Resume</button>
              </div>
            )}
            {/* Camera first; beside it, the job, its progress, the readings and the spools. */}
            <div className="detail-top">
              <div className="detail-camera"><CameraFeed machine={current} live={remote} /></div>
              <div className="detail-info">
                {repeats?.filter((r) => r.printer === current.id).map((r) => <RepeatCard key={r.printer} repeat={r} printerName={current.name} notify={notify} />)}
                <h3>{current.job ? jobName(current.job) : "No print information"}</h3>
                {current.state === "Printing" || current.state === "Paused" ? (
                  <div className="detail-progress">
                    <div><strong>{current.progress}%</strong><span>{current.remaining} left</span></div>
                    <span className={`mini-progress${current.state === "Paused" ? " paused" : ""}`}><i style={{ width: `${current.progress}%` }} /></span>
                  </div>
                ) : <p className="plate-meta">Not printing</p>}
                <dl className="detail-facts">
                  <div><dt>Layer</dt><dd>{current.layer != null && current.totalLayers ? `${current.layer} / ${current.totalLayers}` : "—"}</dd></div>
                  <div><dt>Nozzle</dt><dd>{remote ? (current.nozzle == null ? "—" : `${Math.round(current.nozzle)}°`) : "220°"}</dd></div>
                  <div><dt>Bed</dt><dd>{remote ? (current.bed == null ? "—" : `${Math.round(current.bed)}°`) : "60°"}</dd></div>
                </dl>
                {remote ? <SpoolTiles machine={current} /> : <p className="plate-meta">{current.material}</p>}
              </div>
            </div>
            {!remote &&
              (current.state === "Printing" || current.state === "Paused") && (
                <button className="primary" onClick={() => toggle(current.id)}>
                  {current.state === "Printing" ? (
                    <Pause size={17} />
                  ) : (
                    <Play size={17} />
                  )}{" "}
                  {current.state === "Printing"
                    ? "Pause demo print"
                    : "Resume demo print"}
                </button>
              )}
            {remote && <WatchStatus watch={watch.watches.find((w) => w.printer === current.id && !w.ended)} vision={watch.vision} />}
            {remote && <PrintControls machine={current} notify={notify} />}
            {remote && <BedCheckSettings printer={current.id} name={current.name} notify={notify} onTeach={() => teachBed(current.id, current.name)} canTeach={!!current.connected && !current.stale && ["IDLE","FINISH","FAILED"].includes(current.rawState || "")} />}
            {remote && <RecentPrints printer={current.id} recent={watch.recent || []} refresh={() => { watch.refresh(); live.retry(); dispatch.refresh(); }} notify={notify} />}
            {(!remote || current.error) && <p className="detail-note">{remote ? current.error : "These readings are examples. Live printer controls will be available after a bridge is connected."}</p>}
        </Dialog>
      )}
      {printing && printingOrder && printing.group.next && (
        <OrderPrintDialog order={printingOrder} group={printing.group} printer={printing.printer} machines={machines} notify={notify} onClose={() => setPrinting(null)} onSent={() => { live.retry(); dispatch.refresh(); }} />
      )}
      {training && <BedTraining printer={training} onClose={() => setTraining(null)} onSaved={() => {setTraining(null);dispatch.refresh();notify("Empty-bed reference saved. The camera will check again using your example.");}} />}
      {remote && <ImportDialogHost watches={[...watch.watches, ...(watch.recent || [])]} refresh={watch.refresh} notify={notify} />}
      <ConfirmHost />
      <Toasts />
    </div>
  );
}
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  </React.StrictMode>,
);
