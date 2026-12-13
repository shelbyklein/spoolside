import {Materials} from "./materials.mjs";
import fs from "node:fs";
import { Notifications } from "./notifications.mjs";
import { Workspace } from "./workspace.mjs";
import { Printers } from "./printers.mjs";
import { createApp } from "./app.mjs";
import { Library } from "./library.mjs";
import { Assets } from "./assets.mjs";
import { PrintWatcher, claudeVision, shrinkFrame } from "./watcher.mjs";
import { OrderPrints } from "./orderprints.mjs";
import { Inventory } from "./inventory.mjs";
import { Repeater } from "./repeat.mjs";
import { Calibrator } from "./calibrate.mjs";
import { Notes } from "./notes.mjs";
import { ClaudeChat } from "./chat.mjs";
import { Dispatcher, claudeBedCheck } from "./dispatch.mjs";
import { MODELS } from "./watcher.mjs";
import { orderPrintPlan } from "./readiness.mjs";
const configDir = process.env.SPOOLSIDE_CONFIG_DIR || "/run/spoolside";
const woo = fs.existsSync(configDir + "/woocommerce.json")
  ? JSON.parse(fs.readFileSync(configDir + "/woocommerce.json"))
  : null;
const workspace = woo
  ? new Workspace(process.env.SPOOLSIDE_DB || "/data/spoolside.sqlite", { woo })
  : null;
const printers = new Printers(
  fs.existsSync(configDir + "/printers.json")
    ? JSON.parse(fs.readFileSync(configDir + "/printers.json"))
    : [],
);
const notifications = workspace ? new Notifications(workspace.db, {vapid: fs.existsSync(configDir + "/vapid.json") ? JSON.parse(fs.readFileSync(configDir + "/vapid.json")) : null}) : null;
if (workspace) workspace.onSync = (previous, next, baseline) => notifications.enqueue(previous, next, baseline);
const pushTimer = setInterval(() => notifications?.drain(), 15000);
printers.start();
workspace?.sync();
const syncTimer = setInterval(() => workspace?.sync(), 60000);
const backupDir = process.env.SPOOLSIDE_BACKUP_DIR || "/backups";
const backup = () => {
  if (!workspace) return;
  try {
    fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
    const file = backupDir + "/workspace-" + Date.now() + ".sqlite";
    fs.cpSync(process.env.SPOOLSIDE_ASSET_DIR || "/data/assets", backupDir + "/library-files", {recursive:true,force:true});
    workspace.backup(file);
    fs.chmodSync(file, 0o600);
    const files = fs
      .readdirSync(backupDir)
      .filter((f) => f.startsWith("workspace-") && f.endsWith(".sqlite"))
      .sort();
    for (const old of files.slice(0, -48)) fs.unlinkSync(backupDir + "/" + old);
  } catch {
    console.error("Workspace backup failed");
  }
};
const backupTimer = setInterval(backup, 3600000);
const library = new Library(
  process.env.SPOOLSIDE_DB || "/data/spoolside.sqlite",
  process.env.SPOOLSIDE_LIBRARY_DIR || "/data/library",
);
const assets = new Assets(
  process.env.SPOOLSIDE_DB || "/data/spoolside.sqlite",
  process.env.SPOOLSIDE_ASSET_DIR || "/data/assets",
);
const inventory = new Inventory(process.env.SPOOLSIDE_DB || "/data/spoolside.sqlite");
const notes = new Notes(process.env.SPOOLSIDE_DB || "/data/spoolside.sqlite");
const orderPrints = new OrderPrints(process.env.SPOOLSIDE_DB || "/data/spoolside.sqlite");
// Watches every print; vision checks run once an Anthropic API key is set in the server's .env.
const watcher = new PrintWatcher(process.env.SPOOLSIDE_DB || "/data/spoolside.sqlite", process.env.SPOOLSIDE_WATCH_DIR || "/data/watch", {
  printers,
  notifications,
  vision: process.env.ANTHROPIC_API_KEY ? claudeVision(process.env.ANTHROPIC_API_KEY) : null,
  shrink: shrinkFrame,
  orderPrints,
  library,
});
const watchTimer = setInterval(() => watcher.tick(), 15000);
const pruneTimer = setInterval(() => watcher.prune(), 24 * 60 * 60 * 1000);
// Offers free printers the next order piece; with automatic printing on, starts it when it's safe.
const dispatcher = new Dispatcher(process.env.SPOOLSIDE_DB || "/data/spoolside.sqlite", {
  printers,
  library,
  orderPrints,
  watcher,
  notifications,
  shrink: shrinkFrame,
  bedCheck: process.env.ANTHROPIC_API_KEY ? claudeBedCheck(process.env.ANTHROPIC_API_KEY, MODELS) : null,
  plans: () => {
    if (!workspace) return [];
    const models = assets.list(), assemblies = assets.assemblies(), files = library.list().filter(f=>f.scope!=="personal"), printed = orderPrints.all();
    return workspace.snapshot().orders.map((order) => ({ order, plan: orderPrintPlan(order, models, assemblies, files, printed[order.id]) }));
  },
});
const dispatchTimer = setInterval(() => dispatcher.tick(), 30000);
// Repeats a printer's last print each time the camera sees its bed cleared.
const repeater = new Repeater(process.env.SPOOLSIDE_DB || "/data/spoolside.sqlite", {
  printers,
  watcher,
  notifications,
  shrink: shrinkFrame,
  bedCheck: process.env.ANTHROPIC_API_KEY ? claudeBedCheck(process.env.ANTHROPIC_API_KEY, MODELS) : null,
  reference: (serial) => dispatcher.context(serial),
});
dispatcher.repeating = (serial) => repeater.active(serial);
// After every 10 prints Spoolside started, a printer runs its full calibration before the next one.
const calibrator = new Calibrator(process.env.SPOOLSIDE_DB || "/data/spoolside.sqlite", {
  printers,
  watcher,
  notifications,
  shrink: shrinkFrame,
  bedCheck: process.env.ANTHROPIC_API_KEY ? claudeBedCheck(process.env.ANTHROPIC_API_KEY, MODELS) : null,
  reference: (serial) => dispatcher.context(serial),
});
dispatcher.calibrationState = serial => calibrator.displayState(serial);
dispatcher.calibrationHeld = (serial) => calibrator.held(serial);
repeater.held = (serial) => calibrator.held(serial);
const calibrateTimer = setInterval(() => calibrator.tick().catch(() => {}), 30000);
const repeatTimer = setInterval(() => repeater.tick().catch(() => {}), 20000);
const materials = workspace ? new Materials(workspace.db) : null;
materials?.refresh();
const materialTimer=setInterval(()=>materials?.refresh(),6*60*60*1000);
const chat = new ClaudeChat(process.env.SPOOLSIDE_DB || "/data/spoolside.sqlite", process.env.SPOOLSIDE_CHAT_DIR || "/data/chat", { port: Number(process.env.PORT || 3000) });
const { app, close } = createApp({
  library,
  materials,
  assets,
  workspace,
  notifications,
  printers,
  watcher,
  orderPrints,
  dispatcher,
  inventory,
  repeater,
  notes,
  chat,
  database: process.env.SPOOLSIDE_DB || "/data/spoolside.sqlite",
  pinHash: process.env.SPOOLSIDE_PIN_HASH,
  origin: process.env.SPOOLSIDE_ORIGIN || "https://spoolside.shelbyklein.com",
  secure: true,
  proxyAddress: process.env.SPOOLSIDE_PROXY_ADDRESS,
});
const server = app.listen(Number(process.env.PORT || 3000), "0.0.0.0", () =>
  console.log("Spoolside server listening"),
);
// The Cloudflare tunnel keeps idle connections open for 90 seconds. Node's default of 5 would close one just as the
// tunnel reuses it, and the request (a save, which isn't retried) fails with the tunnel's error page.
server.keepAliveTimeout = 120000;
server.headersTimeout = 125000;
for (const signal of ["SIGTERM", "SIGINT"])
  process.on(signal, () =>
    server.close(() => {
      clearInterval(syncTimer);
      clearInterval(materialTimer);
      clearInterval(pushTimer);
      clearInterval(backupTimer);
      clearInterval(watchTimer);
      clearInterval(pruneTimer);
      clearInterval(dispatchTimer);
      clearInterval(repeatTimer);
      repeater.close();
      clearInterval(calibrateTimer);
      calibrator.close();
      notes.close();
      chat.close();
      backup();
      printers.close();
      library.close();
      assets.close();
      watcher.close();
      orderPrints.close();
      inventory.close();
      dispatcher.close();
      workspace?.close();
      close();
      process.exit(0);
    }),
  );
