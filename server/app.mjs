import { Projects } from "./projects.mjs";
import { splitPlates, inspect3mf } from "./library.mjs";
import { orderReadiness, orderPrintPlan } from "./readiness.mjs";
import { costing, stlVolume } from "./costs.mjs";
import express from "express";
import { defaultPrinter } from "./printer-default.mjs";
import { printQueue, reservedPieces } from "./printqueue.mjs";
import {
  randomBytes,
  scryptSync,
  timingSafeEqual,
  createHash,
  randomUUID,
} from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import { isIP } from "node:net";
export function createApp({
  dist = path.resolve("dist"),
  database = ":memory:",
  pinHash,
  origin = "https://spoolside.shelbyklein.com",
  secure = true,
  proxyAddress,
  workspace,
  notifications,
  printers,
  library,
  assets,
  materials,
  watcher,
  orderPrints,
  dispatcher,
  importWait = 20000,
  inventory,
  repeater,
  notes,
  chat,
} = {}) {
  if (
    !pinHash ||
    !/^([a-f0-9]{32}):([a-f0-9]{128})$/.test(pinHash)
  )
    throw new Error("Valid server-side PIN credentials are required.");
  const db = new DatabaseSync(database);
  db.exec(
    "CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, expires INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS login_attempts (ip TEXT PRIMARY KEY, count INTEGER NOT NULL, until INTEGER NOT NULL)",
  );
  const app = express();
  app.disable("x-powered-by");
  app.use(express.urlencoded({ extended: false, limit: "4kb" }));
  app.use(express.json({ limit: "2mb" }));

  const sessionAge = 30 * 24 * 60 * 60 * 1000;
  const renewAfter = 24 * 60 * 60 * 1000;
  const cookieName = secure ? "__Host-spoolside" : "spoolside";
  app.use((req, res, next) => {
    res.set({
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "same-origin",
      "X-Frame-Options": "DENY",
      "Cache-Control": "no-store",
      "Content-Security-Policy":
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://playcase.gg https://store.bblcdn.com https://proto-pasta.com https://recreus.com https://3d.nice-cdn.com; font-src 'self'; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
    });
    next();
  });
  app.get("/healthz", (_req, res) => res.json({ ok: true }));
  app.get("/auth-display.woff2", (_req, res) => {
    const file = fs
      .readdirSync(path.join(dist, "assets"))
      .find(
        (f) =>
          f.startsWith("manrope-latin-700-normal-") && f.endsWith(".woff2"),
      );
    if (!file) return res.sendStatus(404);
    res.sendFile(path.join(dist, "assets", file));
  });
  app.get("/auth.css", (_req, res) =>
    res
      .type("css")
      .send(fs.readFileSync(new URL("./auth.css", import.meta.url), "utf8")),
  );
  app.get("/auth-icon.png", (_req, res) =>
    res.sendFile(path.join(dist, "icon-192.png")),
  );
  for (const file of ["icon-192.png", "icon-512.png", "apple-touch-icon.png", "manifest.webmanifest"]) {
    app.get("/" + file, (_req,res) => res.sendFile(path.join(dist,file)));
  }
  // Only app pages are allowed as post-login destinations (no open redirects).
  const APP_PAGE = /^\/(?:library\/sliced\/?$)|^\/(?:library\/assemblies(?:\/[0-9a-f-]{36})?\/?$)|^\/(overview|printers|orders|library|inventory|playcase|personal|queue|filament|supplies|settings)(\/[0-9a-f-]{36})?\/?$/;
  const safeNext = (value) => (typeof value === "string" && APP_PAGE.test(value) ? value : "");
  const loginPage = (error = false, next = "") =>
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no"><meta name="theme-color" content="#102d44"><title>Sign in · Spoolside</title><link rel="stylesheet" href="/auth.css"><link rel="icon" type="image/png" href="/icon-192.png"><link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png"><link rel="manifest" href="/manifest.webmanifest"></head><body><main><img src="/auth-icon.png" alt="Spoolside artwork"><h1>Spoolside</h1>${error ? '<p role="alert" class="error">Incorrect PIN, or too many attempts.</p>' : ""}<form action="/login" method="post">${next ? `<input type="hidden" name="next" value="${next}">` : ""}<label>PIN<input name="pin" type="password" inputmode="numeric" pattern="[0-9]{8}" minlength="8" maxlength="8" autocomplete="current-password" required></label><button type="submit">Sign in</button></form></main></body></html>`;
  app.get("/login", (req, res) => res.type("html").send(loginPage(false, safeNext(req.query.next))));
  // API keys (for the Spoolside MCP): "Authorization: Bearer <key>" on /api/ requests. Browsers never send
  // this header on their own, so these requests skip the cookie sign-in and the same-origin check.
  db.exec("CREATE TABLE IF NOT EXISTS api_keys (hash TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, created INTEGER NOT NULL, used INTEGER)");
  app.use((req, res, next) => {
    const bearer = /^Bearer (\S+)$/.exec(req.get("authorization") || "")?.[1];
    if (!bearer) return next();
    const hash = createHash("sha256").update(bearer).digest("hex");
    if (!req.path.startsWith("/api/") || !db.prepare("SELECT 1 FROM api_keys WHERE hash=?").get(hash)) return res.status(401).json({ error: "Invalid API key" });
    db.prepare("UPDATE api_keys SET used=? WHERE hash=?").run(Date.now(), hash);
    req.apiKey = true;
    next();
  });
  app.use((req, res, next) => {
    if (
      !req.apiKey &&
      ["POST", "PUT", "PATCH", "DELETE"].includes(req.method) &&
      req.headers.origin !== origin
    )
      return res.status(403).json({ error: "Request origin rejected" });
    next();
  });
  app.post("/login", (req, res) => {
    const now = Date.now(),
      peer = (req.socket.remoteAddress || "").replace(/^::ffff:/, ""),
      forwarded = req.get("CF-Connecting-IP"),
      ip =
        proxyAddress && peer === proxyAddress && isIP(forwarded || "")
          ? forwarded
          : peer || "local";
    db.prepare("DELETE FROM login_attempts WHERE until<=?").run(now);
    const prior = db.prepare("SELECT count,until FROM login_attempts WHERE ip=?").get(ip);
    const failures = db.prepare("SELECT COALESCE(SUM(count),0) count FROM login_attempts").get().count;
    if (failures >= 100 || (prior && prior.until > now && prior.count >= 8))
      return res.status(429).type("html").send(loginPage(true, safeNext(req.body?.next)));
    const [salt, expected] = pinHash.split(":");
    const candidate = scryptSync(
      String(req.body.pin || "").slice(0, 256),
      salt,
      64,
    );
    const valid =
      timingSafeEqual(candidate, Buffer.from(expected, "hex")) &&
      /^[0-9]{8}$/.test(String(req.body.pin || ""));
    if (!valid) {
      db.prepare("INSERT INTO login_attempts VALUES(?,?,?) ON CONFLICT(ip) DO UPDATE SET count=excluded.count,until=excluded.until").run(ip, prior && prior.until > now ? prior.count + 1 : 1, now + 15 * 60 * 1000);
      return res.status(401).type("html").send(loginPage(true, safeNext(req.body?.next)));
    }
    db.prepare("DELETE FROM login_attempts WHERE ip=?").run(ip);
    db.prepare("DELETE FROM sessions WHERE expires < ?").run(now);
    const token = randomBytes(32).toString("hex");
    db.prepare("INSERT INTO sessions VALUES (?,?)").run(
      createHash("sha256").update(token).digest("hex"),
      now + sessionAge,
    );
    res.cookie(cookieName, token, {
      httpOnly: true,
      secure,
      sameSite: "strict",
      path: "/",
      maxAge: sessionAge,
    });
    res.redirect(303, safeNext(req.body?.next) || "/");
  });
  app.use((req, res, next) => {
    if (req.apiKey) return next();
    const raw = (req.headers.cookie || "")
      .split(";")
      .map((s) => s.trim())
      .find((s) => s.startsWith(cookieName + "="))
      ?.slice(cookieName.length + 1);
    const session =
      raw &&
      db
        .prepare("SELECT expires FROM sessions WHERE token=?")
        .get(createHash("sha256").update(raw).digest("hex"));
    if (!session || session.expires < Date.now()) {
      if (req.path.startsWith("/api/") || req.method !== "GET")
        return res.status(401).json({ error: "Sign in required" });
      return res.redirect(303, APP_PAGE.test(req.path) ? `/login?next=${encodeURIComponent(req.path)}` : "/login");
    }
    // Renew active sign-ins once daily; existing seven-day sessions extend on their next visit.
    // An expired or logged-out token never reaches this branch.
    const now = Date.now();
    if (session.expires - now < sessionAge - renewAfter && req.path !== "/logout") {
      db.prepare("UPDATE sessions SET expires=? WHERE token=?").run(now + sessionAge, createHash("sha256").update(raw).digest("hex"));
      res.cookie(cookieName, raw, { httpOnly: true, secure, sameSite: "strict", path: "/", maxAge: sessionAge });
    }
    req.sessionToken = raw;
    next();
  });
  app.post("/logout", (req, res) => {
    db.prepare("DELETE FROM sessions WHERE token=?").run(
      createHash("sha256").update(req.sessionToken).digest("hex"),
    );
    res.clearCookie(cookieName, {
      httpOnly: true,
      secure,
      sameSite: "strict",
      path: "/",
    });
    res.redirect(303, "/login");
  });
  app.get("/api/status", (_req, res) =>
    res.json({
      mode: workspace ? "live" : "demo",
      host: "beelink",
      orders: {
        source: "https://playcase.gg",
        connected: !!workspace?.state.lastSync,
        lastSync: workspace?.state.lastSync || null,
        error: workspace?.state.syncError || null,
      },
      printers: {
        connected: printers?.snapshot().filter((p) => p.connected).length || 0,
        total: printers?.configs.length || 0,
      },
    }),
  );
  const withReadiness = snapshot => {
    const models=assets?.list() || [], assemblies=assets?.assemblies() || [], sliced=(library?.list() || []).filter(f=>f.scope!=="personal");
    const printed = orderPrints?.all() || {};
    const orders = snapshot.orders.map(o=>({...o,printReadiness:orderReadiness(o,models,assemblies,sliced),printPlan:orderPrintPlan(o,models,assemblies,sliced,printed[o.id])}));
    const queue = printQueue(orders, reservedPieces(watcher, orderPrints));
    for (const order of orders) for (const group of order.printPlan) {
      const row = queue.find(r => r.orderId === order.id && r.group?.key === group.key);
      if (row?.blocked === "Printing now") group.activity = row.blocked;
    }
    return {...snapshot, orders, printQueue: queue};
  };
  app.get("/api/workspace", (_req, res) =>
    workspace
      ? res.json({
          ...withReadiness(workspace.snapshot()),
          machines: printers?.snapshot() || [],
        })
      : res.status(503).json({ error: "Live connections unavailable" }),
  );
  app.put("/api/workspace", (req, res) => {
    if (!workspace)
      return res.status(503).json({ error: "Live connections unavailable" });
    try {
      res.json({
        ...withReadiness(workspace.update(req.body)),
        machines: printers?.snapshot() || [],
      });
    } catch (e) {
      res.status(e.status || 400).json({ error: e.message });
    }
  });
  app.post("/api/sync", async (_req, res) => {
    if (!workspace) return res.sendStatus(503);
    await workspace.sync();
    res.json({ ...withReadiness(workspace.snapshot()), machines: printers?.snapshot() || [] });
  });
  app.get("/api/notifications", (req,res) => res.json({enabled:!!notifications?.enabled, publicKey:notifications?.vapid?.publicKey || null, device: notifications?.device(String(req.query.device || "")) || null}));
  app.post("/api/notifications", (req,res) => {
    try {if(!notifications?.enabled) return res.status(503).json({error:"Notifications unavailable"}); res.json(notifications.register(req.body.subscription, req.body.preferences));}
    catch {res.status(400).json({error:"Invalid notification subscription or preferences"});}
  });
  app.delete("/api/notifications/:id", (req,res) => {notifications?.remove(req.params.id);res.json({ok:true});});
  const testTimes = new Map();
  app.post("/api/notifications/:id/test", async (req,res) => {
    if(!notifications?.enabled) return res.status(503).json({error:"Notifications unavailable"});
    if(Date.now()-(testTimes.get(req.params.id)||0)<30000) return res.status(429).json({error:"Wait 30 seconds before another test"});
    testTimes.set(req.params.id,Date.now());
    try {await notifications.test(req.params.id);res.json({ok:true});}
    catch(e){res.status(400).json({error:e.message});}
  });
  const fail = (res, e) => res.status(e.status || 400).json({ error: e.message, ...(e.bed ? { bed: true } : {}), ...(e.image ? { image: e.image } : {}) });
  app.get("/api/designfiles",(_req,res)=>res.json(assets?.designs() || []));
  app.post("/api/designfiles",express.raw({type:"application/octet-stream",limit:"150mb"}),(req,res)=>{try{if(!assets)return res.sendStatus(503);res.json(assets.addDesign(JSON.parse(decodeURIComponent(String(req.get("x-design")||"{}"))),req.body));}catch(e){fail(res,e);}});
  app.get("/api/designfiles/:id/download",(req,res)=>{try{const file=assets.designFile(req.params.id);res.download(file.path,file.meta.name);}catch(e){fail(res,e);}});
  app.put("/api/assets/:id/design",(req,res)=>{try{res.json(assets.linkDesign(req.params.id,req.body.designId));}catch(e){fail(res,e);}});
  const validatePrinter = value => {
    if (value !== undefined && value !== null && value !== "" && !printers?.snapshot().some(p => p.id === value)) throw Error("Choose a configured printer");
  };
  app.get("/api/categories", (_req, res) => res.json(assets?.categories() || []));
  app.post("/api/categories", (req, res) => { try { validatePrinter(req.body?.printer); res.json(assets.saveCategory(req.body || {})); } catch (e) { fail(res, e); } });
  app.put("/api/categories/:id", (req, res) => { try { validatePrinter(req.body?.printer); res.json(assets.saveCategory(req.body || {}, req.params.id)); } catch (e) { fail(res, e); } });
  app.delete("/api/categories/:id", (req, res) => { try { assets.deleteCategory(req.params.id); res.json({ ok: true }); } catch (e) { fail(res, e); } });
  app.get("/api/assemblies", (_req,res)=>assets ? res.json(assets.assemblies()) : res.status(503).json({error:"Library unavailable"}));
  app.post("/api/assemblies", (req,res)=>{try{if(!assets)return res.sendStatus(503);res.json(assets.saveAssembly(req.body));}catch(e){fail(res,e);}});
  app.put("/api/assemblies/:id",(req,res)=>{try{if(!assets?.assemblies().some(a=>a.id===req.params.id))return res.status(404).json({error:"Assembly not found"});res.json(assets.saveAssembly(req.body,req.params.id));}catch(e){fail(res,e);}});
  app.put("/api/assembly-order",(req,res)=>{try{res.json(assets.orderAssemblies(req.body?.ids));}catch(e){fail(res,e);}});
  app.get("/api/assemblies/:id/thumb",(req,res)=>{try{const f=assets.assemblyThumbFile(req.params.id);if(!fs.existsSync(f))return res.status(404).json({error:"No preview yet"});res.set("Cache-Control","private, max-age=31536000, immutable").type("png").sendFile(f);}catch(e){fail(res,e);}});
  app.put("/api/assemblies/:id/thumb",express.raw({type:"image/png",limit:"1500kb"}),(req,res)=>{try{res.json(assets.setAssemblyThumb(req.params.id,req.get("x-thumb-key"),req.body));}catch(e){fail(res,e);}});
  app.delete("/api/assemblies/:id",(req,res)=>{assets?.deleteAssembly(req.params.id);res.json({ok:true});});
  app.post("/api/assets/phones", express.raw({ type: "application/octet-stream", limit: "60mb" }), (req, res) => {
    try { if (!assets) return res.sendStatus(503); res.json(assets.addPhone(JSON.parse(decodeURIComponent(String(req.get("x-asset") || "{}"))), req.body)); } catch (e) { fail(res, e); }
  });
  app.get("/api/assets/:id/usdz", (req, res) => {
    try {
      const a = assets?.get(req.params.id);
      if (a?.type !== "Phone") return res.status(404).json({ error: "No phone model" });
      res.set("Cache-Control", "private, max-age=86400").type("model/vnd.usdz+zip");
      if (req.query.download) res.attachment(`${a.name}.usdz`);
      res.sendFile(assets.phoneFile(a.id));
    } catch (e) { fail(res, e); }
  });
  app.get("/api/assets", (_req, res) => res.json(assets?.list() || []));
  app.post('/api/assets/vectors', express.raw({ type: 'application/octet-stream', limit: '10mb' }), (req, res) => {
    try {
      if (!assets) return res.status(503).json({ error: 'Asset library unavailable' });
      res.json(assets.addVector(JSON.parse(decodeURIComponent(String(req.get('x-asset') || '{}'))), req.body));
    } catch (e) { fail(res, e); }
  });
  app.get('/api/assets/:id/svg', (req, res) => {
    try {
      if (!assets) return res.status(503).json({ error: 'Asset library unavailable' });
      const file = assets.vectorFile(req.params.id);
      res.set('Content-Security-Policy', "default-src 'none'; sandbox");
      if (req.query.download) return res.download(file.path, file.meta.name);
      res.type('image/svg+xml').sendFile(file.path);
    } catch (e) { fail(res, e); }
  });
  app.get("/api/assets/:id/stl", (req, res) => {
    try {
      const asset = assets?.get(req.params.id);
      if (!asset || !asset.hasStl) return res.status(404).json({ error: "Unknown asset" });
      res.type("model/stl").sendFile(assets.file(asset.id));
    } catch (e) {
      fail(res, e);
    }
  });
  app.get("/api/assets/:id/thumb", (req, res) => {
    try {
      const asset = assets?.get(req.params.id);
      if (!asset?.thumb) return res.status(404).json({ error: "No thumbnail yet" });
      res.set("Cache-Control", "private, max-age=31536000, immutable").type("png").sendFile(assets.assetThumbFile(asset.id, asset.hash));
    } catch (e) { fail(res, e); }
  });
  app.put("/api/assets/:id/thumb", express.raw({ type: "image/png", limit: "1mb" }), (req, res) => {
    try { res.json(assets.setAssetThumb(req.params.id, req.body)); } catch (e) { fail(res, e); }
  });
  app.post("/api/assets", express.raw({ type: "application/octet-stream", limit: "50mb" }), (req, res) => {
    if (!assets) return res.status(503).json({ error: "Asset library unavailable" });
    try {
      if (!Buffer.isBuffer(req.body) || !req.body.length) throw Error("Choose an STL file");
      res.json(assets.add(JSON.parse(decodeURIComponent(String(req.get("x-asset") || "{}"))), req.body));
    } catch (e) {
      fail(res, e);
    }
  });
  // A bought part linked to a supply; it has no STL until one is uploaded for previews.
  const knownSupply=id=>{if(id!==undefined&&!(materials?.list().supplies||[]).some(m=>m.id===id&&m.kind!=='filament'))throw Error("Choose a part or packaging supply");};
  app.post("/api/assets/purchased", (req, res) => {
    try { if (!assets) throw Error("Asset library unavailable"); knownSupply(req.body?.supplyId ?? ""); res.json(assets.addPurchased(req.body || {})); } catch (e) { fail(res, e); }
  });
  app.patch("/api/assets/:id", (req, res) => {
    try { knownSupply(req.body?.supplyId); res.json(assets.update(req.params.id, req.body || {})); } catch (e) { fail(res, e); }
  });
  app.delete("/api/assets/:id", (req, res) => {
    try { assets.remove(req.params.id); res.json({ ok: true }); } catch (e) { fail(res, e); }
  });
  // Supplies: filament, parts and packaging, with offers priced per gram or per piece.
  const noSupplies=()=>{throw Error("Supplies unavailable");};
  const usedBy=id=>(assets?.list()||[]).filter(a=>a.supplyId===id).map(a=>a.name);
  app.get("/api/supplies", (_req,res)=>res.json(materials?.list() || {supplies:[],materials:[],settings:{zip:"30360",sort:"fastest"}}));
  app.post("/api/supplies", (req,res)=>{try{if(!materials)noSupplies();res.json(materials.addSupply(req.body||{}));}catch(e){fail(res,e);}});
  app.post("/api/supplies/refresh", async (_req,res)=>{try{if(!materials)noSupplies();res.json(await materials.refresh());}catch(e){fail(res,e);}});
  app.patch("/api/supplies/settings", (req,res)=>{try{if(!materials)noSupplies();res.json(materials.saveSettings(req.body||{}));}catch(e){fail(res,e);}});
  app.patch("/api/supplies/:id", (req,res)=>{try{if(!materials)noSupplies();res.json(materials.updateSupply(req.params.id,req.body||{}));}catch(e){fail(res,e);}});
  app.delete("/api/supplies/:id", (req,res)=>{try{if(!materials)noSupplies();res.json(materials.removeSupply(req.params.id,usedBy(req.params.id)));}catch(e){fail(res,e);}});
  app.post("/api/supply-offers", (req,res)=>{try{if(!materials)noSupplies();res.json(materials.addOffer(req.body||{}));}catch(e){fail(res,e);}});
  app.patch("/api/supply-offers", (req,res)=>{try{if(!materials)noSupplies();res.json(req.body?.reconfirm===true?materials.confirmOffer(req.body.id):materials.quote(req.body?.id,req.body||{}));}catch(e){fail(res,e);}});
  app.delete("/api/supply-offers/:id", (req,res)=>{try{if(!materials)noSupplies();res.json(materials.removeOffer(req.params.id));}catch(e){fail(res,e);}});
  // The original Filament endpoints, kept for older clients and the MCP server: filament only, original shape.
  const filaments=()=>materials.filaments();
  app.get("/api/materials", (_req,res)=>res.json(materials ? filaments() : {materials:[],settings:{zip:"30360",sort:"fastest"}}));
  app.post("/api/materials/refresh", async (_req,res)=>{try{if(!materials)throw Error("Materials unavailable");await materials.refresh();res.json(filaments());}catch(e){fail(res,e);}});
  app.patch("/api/materials/settings", (req,res)=>{try{const b=req.body||{};materials.saveSettings({...(b.zip!==undefined?{zip:b.zip}:{}),...(b.sort!==undefined?{sort:b.sort}:{})});res.json(filaments());}catch(e){fail(res,e);}});
  app.patch("/api/materials/:id", (req,res)=>{try{materials.saveUsage(req.params.id,req.body?.usage);res.json(filaments());}catch(e){fail(res,e);}});
  app.post("/api/material-offers", (req,res)=>{try{materials.addOffer(req.body||{});res.json(filaments());}catch(e){fail(res,e);}});
  app.patch("/api/material-offers", (req,res)=>{try{req.body?.reconfirm===true?materials.confirmOffer(req.body.id):materials.quote(req.body?.id,req.body||{});res.json(filaments());}catch(e){fail(res,e);}});
  app.delete("/api/material-offers/:id", (req,res)=>{try{materials.removeOffer(req.params.id);res.json(filaments());}catch(e){fail(res,e);}});
  const projects=library ? new Projects(library) : null;
  app.get("/api/projects", (_req,res)=>res.json(projects?.list()||[]));
  app.post("/api/projects", (req,res)=>{try{res.json(projects.save(null,req.body?.name,req.body?.note));}catch(e){fail(res,e);}});
  app.patch("/api/projects/:id", (req,res)=>{try{res.json(projects.save(req.params.id,req.body?.name,req.body?.note));}catch(e){fail(res,e);}});
  app.delete("/api/projects/:id", (req,res)=>{try{projects.remove(req.params.id);res.json({ok:true});}catch(e){fail(res,e);}});
  app.post("/api/projects/:id/files",express.raw({type:"application/octet-stream",limit:"95mb"}),(req,res)=>{try{res.json(projects.upload(req.params.id,decodeURIComponent(req.get("x-file-name")||""),req.body));}catch(e){fail(res,e);}});
  app.get("/api/projects/:id/files/:file",(req,res)=>{try{const f=projects.file(req.params.id,req.params.file);res.download(f.path,f.name);}catch(e){fail(res,e);}});
  app.delete("/api/projects/:id/files/:file",(req,res)=>{try{projects.removeFile(req.params.id,req.params.file);res.json({ok:true});}catch(e){fail(res,e);}});
  app.get("/api/library", (req, res) => res.json((library?.list() || []).filter(f=>!req.query.scope || f.scope===req.query.scope).map(file => {
    const preference = defaultPrinter(file, assets?.list() || [], assets?.categories() || []);
    return {...file, ...preference, preferredPrinterName: printers?.snapshot().find(p=>p.id===preference.preferredPrinter)?.name || null};
  })));

  app.post(
    "/api/library",
    express.raw({ type: "application/octet-stream", limit: "95mb" }),
    (req, res) => {
      if (!library) return res.status(503).json({ error: "Print library unavailable" });
      try {
        if (!Buffer.isBuffer(req.body) || !req.body.length) throw Error("Choose a sliced .3mf file");
        res.json(library.add(decodeURIComponent(String(req.get("x-file-name") || "")), req.body, req.get("x-library-scope") || "playcase"));
      } catch (e) {
        fail(res, e);
      }
    },
  );
  // On-hand cases and faceplates by color, entered by hand.
  const inventoryView = () => inventory.view({
    assets: assets?.list() || [],
    assemblies: assets?.assemblies() || [],
    orderColors: (workspace?.snapshot().orders || []).flatMap((o) => o.items.map((i) => i.colorway).filter(Boolean)),
  });
  // Home-page reminder cards (customer service to-dos).
  const noteRoute = (fn) => (req, res) => {
    try {
      if (!notes) return res.sendStatus(503);
      res.set("Cache-Control", "no-store").json(fn(req));
    } catch (e) {
      fail(res, e);
    }
  };
  app.get("/api/notes", noteRoute(() => notes.list()));
  app.post("/api/notes", noteRoute((req) => notes.add(req.body || {})));
  app.patch("/api/notes/:id", noteRoute((req) => notes.update(req.params.id, req.body || {})));
  app.delete("/api/notes/:id", noteRoute((req) => notes.remove(req.params.id)));
  // Claude, through Shelby's Claude subscription, with the Spoolside MCP's tools.
  const chatRoute = (fn) => (req, res) => {
    try {
      if (!chat) return res.sendStatus(503);
      res.set("Cache-Control", "no-store").json(fn(req));
    } catch (e) {
      fail(res, e);
    }
  };
  app.get("/api/chat", chatRoute(() => chat.view()));
  app.post("/api/chat", chatRoute((req) => chat.send(req.body?.text)));
  app.post("/api/chat/stop", chatRoute(() => chat.stop()));
  app.delete("/api/chat", chatRoute(() => chat.reset()));
  app.get("/api/chat/images/:file", (req, res) => {
    try {
      if (!chat) return res.sendStatus(404);
      res.set("Cache-Control", "private, max-age=86400").sendFile(chat.image(req.params.file), (e) => e && !res.headersSent && res.sendStatus(404));
    } catch (e) {
      fail(res, e);
    }
  });
  app.get("/api/inventory", (_req, res) => (inventory ? res.set("Cache-Control", "no-store").json(inventoryView()) : res.sendStatus(503)));
  app.put("/api/inventory", (req, res) => {
    try {
      if (!inventory) return res.sendStatus(503);
      const { kind, id, color, count } = req.body || {};
      inventory.set(kind, id, color, count);
      res.json(inventoryView());
    } catch (e) { fail(res, e); }
  });
  app.put("/api/inventory/hidden", (req, res) => {
    try {
      if (!inventory) return res.sendStatus(503);
      const { kind, id, hidden } = req.body || {};
      inventory.hide(kind, id, hidden);
      res.json(inventoryView());
    } catch (e) { fail(res, e); }
  });
  app.post("/api/inventory/colors", (req, res) => {
    try {
      if (!inventory) return res.sendStatus(503);
      inventory.addColor(req.body?.color);
      res.json(inventoryView());
    } catch (e) { fail(res, e); }
  });
  app.get("/api/library/:id/plates/:plate/toolpath", (req, res) => {
    try {
      const path = library?.toolpath(req.params.id, Number(req.params.plate));
      if (!path) return res.status(404).json({ error: "No G-code for that plate" });
      res.set("Cache-Control", "private, max-age=3600").type("application/octet-stream").send(path);
    } catch (e) { fail(res, e); }
  });
  app.get("/api/library/:id/metadata", (req,res)=>{try{res.json(library.metadata(req.params.id));}catch(e){fail(res,e);}});
  app.get("/api/library/:id/preview.png", (req, res) => {
    try {
      const png = library?.preview(req.params.id);
      if (!png) return res.sendStatus(404);
      res.set("Cache-Control", "private, max-age=31536000, immutable").type("png").send(png);
    } catch {
      res.sendStatus(404);
    }
  });
  // Override which supply a print's filament is (e.g. a TPU plate that's really Filaflex 70A).
  app.put("/api/library/:id/filaments", (req, res) => {
    try { res.json(library.setFilamentSupplies(req.params.id, req.body || {}, id => (materials?.list().supplies || []).some(m => m.id === id && m.kind === "filament"))); } catch (e) { fail(res, e); }
  });
  app.patch("/api/library/:id", (req, res) => {
    try { validatePrinter(req.body?.printer); res.json(req.body?.assetIds !== undefined ? library.setCoverage(req.params.id, req.body.plate, req.body.assetIds, assets) : req.body?.quantities !== undefined ? library.details(req.params.id, req.body.name, req.body.quantities, req.body.printer) : library.rename(req.params.id, req.body?.name)); } catch (e) { fail(res, e); }
  });
  app.delete("/api/library/:id", (req, res) => {
    try { library.remove(req.params.id); res.json({ ok: true }); } catch (e) { fail(res, e); }
  });
  app.get("/api/watches", (req, res) => {
    const data = watcher ? watcher.list() : { vision: false, watches: [] };
    for (const w of [...data.watches, ...(data.recent || [])]) {
      const row = watcher.row(w.id);
      w.inLibrary = !!library?.forJob(w.printer, w.job, row.plate);
      const job = imports.get(importKey({ ...w, plate: row.plate }));
      w.importing = !!job && !job.error;
      w.importError = job?.error || null;
      w.importProgress = job && !job.error ? job.progress : null;
    }
    res.set("Cache-Control", "no-store").json(data);
  });
  app.get("/api/watches/:id/:file", (req, res) => {
    try {
      if (!watcher) return res.sendStatus(404);
      const file = watcher.frameFile(req.params.id, req.params.file);
      if (!fs.existsSync(file)) return res.sendStatus(404);
      res.set("Cache-Control", "private, max-age=86400").sendFile(file);
    } catch {
      res.sendStatus(404);
    }
  });
  // Imports from a printer's SD card can be slow (FTP to a busy printer), longer than the tunnel allows a
  // request to wait. Each import runs once in the background; the request waits a little, then reports
  // progress, and the card follows along through /api/watches (importing / importError).
  const imports = new Map(); // printer:job:plate -> { promise, error }
  const importKey = (w) => `${w.printer}:${w.job}:${w.plate}`;
  const runImport = async (w, job) => {
    const source = await printers.downloadPrint(w.printer, w.job, (p) => (job.progress = p));
    job.progress = { stage: "saving", bytes: source.buf.length, total: source.buf.length };
    const split = splitPlates(source.buf);
    const selected = split?.find(p => p.index === w.plate);
    if (split && !selected || !inspect3mf(source.buf).plates.some(p => p.index === w.plate)) throw Error("The reviewed plate is missing from this file");
    const existing = library.forJob(w.printer, w.job, w.plate);
    if (existing) return existing;
    const name = source.name.replace(/^spoolside_/, "").replace(/(\.gcode)?\.3mf$/i, "") + (split ? ` — Plate ${w.plate}` : "");
    // An import never replaces an unrelated existing library entry with the same display name.
    let unique = name.slice(0,80), n = 2;
    while (library.list().some(f => [f.name, f.source_name].some(v => v?.toLowerCase() === unique.toLowerCase()))) unique = `${name.slice(0,70)} (${n++})`;
    const file = library.addOne(unique, selected?.buf || source.buf);
    library.details(file.id, file.name, file.plates.map(p => ({plate:p.index, quantity:null})), w.printer);
    library.linkJob(w.printer, w.job, w.plate, file.id);
    return library.get(file.id);
  };
  app.post("/api/watches/:id/library", async (req, res) => {
    try {
      const w = watcher?.row(req.params.id);
      if (!w) return res.status(404).json({error: "Choose a detected print"});
      if (!library || !printers) return res.sendStatus(503);
      const existing = library.forJob(w.printer, w.job, w.plate);
      if (existing) return res.json(existing);
      const key = importKey(w);
      let job = imports.get(key);
      if (!job || job.error) {
        job = { error: null, progress: { stage: "connecting", bytes: 0, total: 0 } };
        job.promise = runImport(w, job).then((file) => { imports.delete(key); return file; }, (e) => { job.error = e.message; throw e; });
        job.promise.catch(() => {});
        imports.set(key, job);
      }
      const waited = await Promise.race([job.promise, new Promise((r) => setTimeout(r, Math.min(importWait, req.query.wait === "0" ? 0 : importWait), null))]);
      if (waited) return res.json(waited);
      res.status(202).json({ importing: true });
    } catch (e) { fail(res, e); }
  });
  app.post("/api/watches/:id/dismiss-import", (req, res) => {
    try {
      if (!watcher) return res.sendStatus(404);
      res.json(watcher.dismissImport(req.params.id));
    } catch (e) { fail(res, e); }
  });
  app.post("/api/watches/:id/note", (req, res) => {
    try {
      if (!watcher) return res.sendStatus(404);
      res.json(watcher.note(req.params.id, req.body?.note));
    } catch (e) { fail(res, e); }
  });
  app.post("/api/watches/:id/outcome", (req, res) => {
    try {
      if (!watcher) return res.sendStatus(404);
      res.json(watcher.outcome(req.params.id, req.body?.success, req.body?.note));
      // An answer means the bed was looked at: check right away whether that printer can take the next piece.
      dispatcher?.tick();
    } catch (e) {
      fail(res, e);
    }
  });
  app.post("/api/watches/:id/skip", (req, res) => {
    try {
      if (!watcher) return res.sendStatus(404);
      res.json(watcher.skip(req.params.id));
      dispatcher?.tick();
    } catch (e) {
      fail(res, e);
    }
  });
  app.post("/api/watches/:id/false-alarm", async (req, res) => {
    try {
      if (!watcher) return res.sendStatus(404);
      res.json(await watcher.falseAlarm(req.params.id));
    } catch (e) {
      fail(res, e);
    }
  });
  // The live feed: the newest camera frame, shrunk for the web. Cards poll it while they're on screen.
  const feedFrames = new Map();
  app.get("/api/printers/:id/feed.jpg", async (req, res) => {
    try {
      if (!printers) return res.sendStatus(503);
      const frame = await printers.liveFrame(req.params.id);
      let small = feedFrames.get(req.params.id);
      if (small?.at !== frame.at) {
        const { default: sharp } = await import("sharp");
        small = { at: frame.at, jpeg: await sharp(frame.jpeg).resize({ width: 800, withoutEnlargement: true }).jpeg({ quality: 70 }).toBuffer() };
        feedFrames.set(req.params.id, small);
      }
      res.set({ "Cache-Control": "no-store", "X-Frame-At": String(frame.at) }).type("jpeg").send(small.jpeg);
    } catch (e) {
      fail(res, e);
    }
  });
  app.get("/api/printers/:id/camera.jpg", async (req, res) => {
    try {
      if (!printers) return res.sendStatus(503);
      const jpg = await printers.cameraFrame(req.params.id);
      res.set("Cache-Control", "no-store").type("jpeg").send(jpg);
    } catch (e) {
      fail(res, e);
    }
  });
  // Checks a start request against the file's sliced plates.
  // Before a print you start by hand, the camera checks the bed. `bedClear: true` is "Start anyway".
  const ensureBedClear = async (serial, bedClear) => {
    if (bedClear === true) return;
    const bedError = (message, jpeg) => Object.assign(Error(message), {
      status: 409,
      bed: true,
      ...(Buffer.isBuffer(jpeg) ? { image: jpeg.toString("base64") } : {}),
    });
    if (!dispatcher?.bedCheck) {
      const frame = await printers?.cameraFrame?.(String(serial)).catch(() => null);
      throw bedError("The camera can't check the bed, so confirm it's clear yourself.", frame);
    }
    const bed = await dispatcher.checkBedNow(String(serial));
    if (!bed.empty) throw bedError(`The camera sees something on the bed: ${bed.reason}`, bed.jpeg);
  };
  // Prints you start in the app go straight through; the photo from just before is judged afterwards and you're
  // warned if the camera doubted it. Starts from API keys (Claude, Codex, plugins) are still held until the bed
  // is confirmed clear. Returns what to run once the print has started.
  const bedGate = async (req, serial, bedClear, job) => {
    if (bedClear === true) return () => {};
    if (req.apiKey) {
      await ensureBedClear(serial, bedClear);
      return () => {};
    }
    const frame = await dispatcher?.frameBeforeStart(String(serial));
    return () => void dispatcher?.warnAfterStart(String(serial), frame, job).catch(() => {});
  };
  const checkStart = (plates, { plate, amsMapping, useAms }) => {
    const plateInfo = plates.find((p) => p.index === plate);
    if (!plateInfo) throw Error("Choose a sliced plate");
    const slots = plateInfo.filaments.length ? Math.max(...plateInfo.filaments.map((f) => f.id)) : 0;
    if (useAms && (!Array.isArray(amsMapping) || amsMapping.length !== slots || !amsMapping.every((m) => Number.isInteger(m) && m >= -1 && m <= 3)))
      throw Error("Choose an AMS slot for each filament");
  };
  app.get("/api/printers/:id/last-print", async (req, res) => {
    try {
      if (!printers) return res.json(null);
      const last = await printers.lastPrint(req.params.id);
      res.set("Cache-Control", "no-store").json(last && { name: last.name, plates: last.plates });
    } catch (e) {
      fail(res, e);
    }
  });
  // Repeat the printer's last print whenever its bed is cleared.
  // One careful camera look at the bed right now (the same check used before every start).
  app.get("/api/printers/:id/bed-check", async (req, res) => {
    try {
      if (!dispatcher?.bedCheck) return res.status(503).json({ error: "Camera checks need the vision key" });
      const { empty, reason, jpeg } = await dispatcher.checkBedNow(req.params.id);
      res.json({ empty, reason, ...(Buffer.isBuffer(jpeg) ? { image: jpeg.toString("base64") } : {}) });
    } catch (e) {
      fail(res, e);
    }
  });
  app.get("/api/repeats", (_req, res) => res.set("Cache-Control", "no-store").json(repeater ? repeater.view() : []));
  app.post("/api/printers/:id/repeat", async (req, res) => {
    try {
      if (!repeater) return res.sendStatus(503);
      const { plate, amsMapping, useAms, bedLevelling, times } = req.body || {};
      const last = await printers.lastPrint(req.params.id);
      if (!last) throw Object.assign(Error("This print isn't on the printer's SD card, so it can't be repeated"), { status: 404 });
      checkStart(last.plates, { plate, amsMapping, useAms, bedClear: true });
      res.json(await repeater.enable(req.params.id, { plate, amsMapping: useAms ? amsMapping : [], useAms: !!useAms, bedLevelling: bedLevelling !== false, times: times ?? null }));
      repeater.tick().catch(() => {});
    } catch (e) {
      fail(res, e);
    }
  });
  app.delete("/api/printers/:id/repeat", (req, res) => {
    try {
      if (!repeater) return res.sendStatus(503);
      res.json(repeater.disable(req.params.id));
    } catch (e) {
      fail(res, e);
    }
  });
  app.post("/api/printers/:id/reprint", async (req, res) => {
    try {
      const { plate, amsMapping, useAms, bedLevelling } = req.body || {};
      const last = await printers.lastPrint(req.params.id);
      if (!last) throw Object.assign(Error("The last print isn't on the printer anymore"), { status: 404 });
      checkStart(last.plates, req.body || {});
      const started = await bedGate(req, req.params.id, req.body?.bedClear, last.name);
      await printers.reprint(req.params.id, { plate, amsMapping, useAms: !!useAms, bedLevelling: bedLevelling !== false });
      started();
      res.json({ ok: true, machines: printers.snapshot() });
    } catch (e) {
      fail(res, e);
    }
  });
  app.post("/api/printers/:id/print", async (req, res) => {
    try {
      const { fileId, plate, amsMapping, useAms, bedLevelling } = req.body || {};
      const file = library?.get(String(fileId));
      if (!file) throw Error("Choose a file from the library");
      checkStart(file.plates, req.body || {});
      const started = await bedGate(req, req.params.id, req.body?.bedClear, file.name);
      await printers.startPrint(req.params.id, {
        localFile: library.file(file.id),
        name: file.name,
        plate,
        amsMapping,
        useAms: !!useAms,
        bedLevelling: bedLevelling !== false,
      });
      started();
      res.json({ ok: true, machines: printers.snapshot() });
    } catch (e) {
      fail(res, e);
    }
  });
  // A printer's raw status as the printer reports it over MQTT (Bambu's push_status "print" object, merged from
  // incremental reports), for OrcaSlicer's printer-agent plugin, whose device screens read that format.
  app.get("/api/printers/:id/report", (req, res) => {
    const status = printers?.statuses().find((p) => p.serial === req.params.id);
    if (!status) return res.status(404).json({ error: "Unknown printer" });
    res.json({ id: status.serial, name: status.view.name, connected: status.view.connected, print: status.data, info: status.info });
  });
  // A one-off print of a sliced .3mf that isn't kept in the library (OrcaSlicer's Spoolside printer agent prints this way). Same checks and
  // camera bed check as a library print; the file only exists in a temp file while it is sent, then is deleted.
  // Options come in the x-print header (URI-encoded JSON): {plate, amsMapping, useAms, bedLevelling, bedClear};
  // plate may be left out for a single-plate file.
  app.post("/api/printers/:id/print-file", express.raw({ type: "application/octet-stream", limit: "95mb" }), async (req, res) => {
    let tmp = null;
    try {
      if (!Buffer.isBuffer(req.body) || !req.body.length) throw Error("Choose a sliced .3mf file");
      const opts = JSON.parse(decodeURIComponent(String(req.get("x-print") || "{}")));
      const name = decodeURIComponent(String(req.get("x-file-name") || "")).replace(/\.gcode\.3mf$|\.3mf$/i, "").replace(/[\u0000-\u001f]/g, "").trim().slice(0, 80) || "Test print";
      const { plates } = inspect3mf(req.body);
      // A single-plate file prints its only plate unless told otherwise.
      const plate = opts.plate ?? (plates.length === 1 ? plates[0].index : undefined);
      checkStart(plates, { ...opts, plate });
      const started = await bedGate(req, req.params.id, opts.bedClear, name);
      tmp = path.join(os.tmpdir(), `spoolside-once-${randomUUID()}.3mf`);
      fs.writeFileSync(tmp, req.body, { mode: 0o600 });
      await printers.startPrint(req.params.id, {
        localFile: tmp,
        name,
        plate,
        amsMapping: opts.amsMapping,
        useAms: !!opts.useAms,
        bedLevelling: opts.bedLevelling !== false,
      });
      started();
      res.json({ ok: true, machines: printers.snapshot() });
    } catch (e) {
      fail(res, e);
    } finally {
      if (tmp) fs.rmSync(tmp, { force: true });
    }
  });
  // An order's Print button: sends the next plate still needed for one of its groups (a case or a faceplate).
  // Costs: assemblies and orders, from sliced prints, filament and supply prices.
  const volumes = new Map();
  const volumeOf = (id) => {
    const a = assets?.get(id);
    if (!a?.hasStl) return null;
    if (!volumes.has(a.hash)) { try { volumes.set(a.hash, stlVolume(fs.readFileSync(assets.file(id))) || null); } catch { volumes.set(a.hash, null); } }
    return volumes.get(a.hash);
  };
  const costs = () => {
    if (!assets || !materials) throw Object.assign(Error("Costs unavailable"), { status: 503 });
    const list = materials.list();
    return costing({ assets: assets.list(), assemblies: assets.assemblies(), files: library?.list() || [], volumeOf,
      supplies: { settings: list.settings, best: (id) => materials.bestUnitPrice(id, list), name: (id) => list.supplies.find((m) => m.id === id)?.name } });
  };
  app.get("/api/assemblies/:id/cost", (req, res) => {
    try { const a = assets?.assemblies().find((x) => x.id === req.params.id); if (!a) return res.status(404).json({ error: "Assembly not found" }); res.json(costs().assemblyCost(a)); } catch (e) { fail(res, e); }
  });
  app.get("/api/costs/assemblies", (_req, res) => {
    try { const c = costs(); res.json(Object.fromEntries(assets.assemblies().map((a) => { const r = c.assemblyCost(a); return [a.id, { total: r.total, complete: r.complete, estimated: r.estimated }]; }))); } catch (e) { fail(res, e); }
  });
  app.get("/api/costs/orders", (_req, res) => {
    try { const c = costs(); res.json(Object.fromEntries((workspace?.snapshot().orders || []).map((o) => { const r = c.orderCost(o); return [o.id, { total: r.total, complete: r.complete }]; }))); } catch (e) { fail(res, e); }
  });
  app.get("/api/orders/:id/cost", (req, res) => {
    try { const order = workspace?.snapshot().orders.find((o) => String(o.id) === req.params.id); if (!order) return res.status(404).json({ error: "Order not found" }); res.json(costs().orderCost(order)); } catch (e) { fail(res, e); }
  });
  const planFor = (orderId) => {
    const order = workspace?.snapshot().orders.find((o) => o.id === orderId);
    if (!order) throw Object.assign(Error("Unknown order"), { status: 404 });
    return { order, plan: orderPrintPlan(order, assets?.list() || [], assets?.assemblies() || [], (library?.list() || []).filter(f=>f.scope!=="personal"), orderPrints?.all()[order.id]) };
  };
  app.post("/api/orders/:id/print", async (req, res) => {
    try {
      if (!orderPrints || !printers) return res.sendStatus(503);
      const { group, printer, plate, amsMapping, useAms, bedLevelling } = req.body || {};
      const { order, plan } = planFor(req.params.id);
      if (!["processing"].includes(String(order.commercial).toLowerCase())) throw Error("Only processing orders can be printed");
      if (order.assembled || order.refundReview || order.sourceReview) throw Error("Review this order before printing");
      const next = plan.find((g) => g.key === group)?.next;
      if (!next) throw Error("Nothing left to print for that");
      // The request names the plate it showed you, so a plan that moved on can't start the wrong one.
      if (plate !== `${next.fileId}:${next.plate}`) throw Object.assign(Error("This order changed. Refresh and try again."), { status: 409 });
      const file = library.get(next.fileId);
      if (!file) throw Error("That sliced print is no longer in the library");
      checkStart(file.plates, { ...req.body, plate: next.plate });
      const started = await bedGate(req, printer, req.body?.bedClear, `${next.name} for ${order.number}`);
      // Everything this plate makes that the order still needs gets credited when it comes out fine.
      const covered = new Set((file.plates.find((p) => p.index === next.plate)?.coverage || []).map((c) => c.assetId));
      const assetIds = [...new Set(plan.flatMap((g) => g.pieces).filter((p) => covered.has(p.assetId) && p.done < p.needed).map((p) => p.assetId))];
      const ids = assetIds.length ? assetIds : [next.assetId];
      const taken = reservedPieces(watcher, orderPrints);
      if (ids.some(id => taken.has(`${order.id}:${id}`)) || orderPrints.pending.has(String(printer)))
        throw Object.assign(Error("This piece is already printing."), { status: 409 });
      orderPrints.sent(String(printer), { orderId: order.id, orderNumber: order.number, assetIds: ids });
      const reservation = orderPrints.pending.get(String(printer));
      try {
      await printers.startPrint(String(printer), { localFile: library.file(file.id), name: file.name, plate: next.plate, amsMapping, useAms: !!useAms, bedLevelling: bedLevelling !== false });
      } catch (error) {
        if (orderPrints.pending.get(String(printer)) === reservation) orderPrints.cancel(String(printer));
        throw error;
      }
      started();
      res.json({ ok: true, machines: printers.snapshot() });
    } catch (e) {
      fail(res, e);
    }
  });
  // Free printers offered the next order piece, and the automatic printing toggle.
  app.get("/api/dispatch", (_req, res) => res.set("Cache-Control", "no-store").json(dispatcher ? dispatcher.view() : { auto: false, vision: false, offers: [] }));
  app.post("/api/dispatch/:printer/reference/capture", async (req,res) => {
    try {if(!dispatcher)return res.sendStatus(503);res.json(await dispatcher.captureReference(req.params.printer));}catch(e){fail(res,e);}
  });
  app.get("/api/dispatch/:printer/reference/:capture/photo.jpg", (req,res) => {
    try {if(!dispatcher)return res.sendStatus(503);res.set("Cache-Control","no-store").type("jpeg").send(dispatcher.referencePhoto(req.params.printer,req.params.capture).jpeg);}catch(e){fail(res,e);}
  });
  app.post("/api/dispatch/:printer/reference", (req,res) => {
    try {if(!dispatcher)return res.sendStatus(503);const result=dispatcher.teachReference(req.params.printer,req.body?.capture,req.body?.clear,req.body?.note,req.body?.area);res.json(result);void dispatcher.tick().catch(()=>{});}catch(e){fail(res,e);}
  });
  // Tuning each printer's bed check: judge the visible plate or the whole plate, and notes on what's fine.
  const bedRoute = (fn) => async (req, res) => {
    try {
      if (!dispatcher) return res.sendStatus(503);
      if (!printers?.statuses().some((p) => p.serial === req.params.printer)) throw Object.assign(Error("Unknown printer"), { status: 404 });
      res.set("Cache-Control", "no-store").json(await fn(req));
    } catch (e) {
      fail(res, e);
    }
  };
  app.get("/api/dispatch/:printer/bed-settings", bedRoute((req) => dispatcher.bedSettings(req.params.printer)));
  app.put("/api/dispatch/:printer/bed-settings", bedRoute((req) => dispatcher.setVisibleOnly(req.params.printer, req.body?.visibleOnly)));
  app.post("/api/dispatch/:printer/bed-allow", bedRoute((req) => {
    const result = dispatcher.allowOnBed(req.params.printer, req.body?.text);
    // Remembered from a warning about a print you started: that warning is answered.
    if (req.body?.warning) dispatcher.dismissWarning(req.params.printer);
    void dispatcher.tick().catch(() => {});
    return result;
  }));
  app.delete("/api/dispatch/:printer/bed-allow/:id", bedRoute((req) => dispatcher.removeAllowance(req.params.printer, req.params.id)));
  app.get("/api/dispatch/:printer/bed-warning.jpg", (req, res) => {
    try { if (!dispatcher) return res.sendStatus(503); res.set("Cache-Control", "no-store").type("jpeg").send(dispatcher.warning(req.params.printer).jpeg); } catch (e) { fail(res, e); }
  });
  app.delete("/api/dispatch/:printer/bed-warning", bedRoute((req) => dispatcher.dismissWarning(req.params.printer)));
  app.post("/api/dispatch/:printer/recheck", async (req, res) => {
    try { if (!dispatcher) return res.sendStatus(503); res.json(await dispatcher.recheck(req.params.printer)); } catch (e) { fail(res, e); }
  });
  app.post("/api/dispatch/auto", (req, res) => {
    try {
      if (!dispatcher) return res.sendStatus(503);
      res.json(dispatcher.setAuto(req.body?.on));
    } catch (e) {
      fail(res, e);
    }
  });
  app.post("/api/dispatch/:printer/dismiss", (req, res) => {
    try {
      if (!dispatcher) return res.sendStatus(503);
      res.json(dispatcher.dismiss(req.params.printer));
    } catch (e) {
      fail(res, e);
    }
  });
  // Tick a piece as printed (or not) by hand.
  app.post("/api/orders/:id/pieces", (req, res) => {
    try {
      if (!orderPrints) return res.sendStatus(503);
      const { plan } = planFor(req.params.id);
      const piece = plan.flatMap((g) => g.pieces).find((p) => p.assetId === req.body?.assetId);
      if (!piece) throw Error("That piece isn't part of this order");
      const total = plan.flatMap((g) => g.pieces).filter((p) => p.assetId === piece.assetId).reduce((n, p) => n + p.needed, 0);
      orderPrints.set(req.params.id, piece.assetId, Math.min(total, Math.max(0, Number(req.body?.done) | 0)));
      res.json({ printPlan: planFor(req.params.id).plan });
    } catch (e) {
      fail(res, e);
    }
  });
  app.post("/api/printers/:id/:action", async (req, res) => {
    try {
      await printers.control(req.params.id, req.params.action);
      res.json({ ok: true, machines: printers.snapshot() });
    } catch (e) {
      fail(res, e);
    }
  });
  app.use("/api", (_req, res) =>
    res.status(404).json({ error: "Endpoint not found" }),
  );
  app.use(
    express.static(dist, {
      index: "index.html",
      dotfiles: "deny",
      setHeaders: (res) => res.setHeader("Cache-Control", "no-store"),
    }),
  );
  // App pages (/orders, /library/<id>, …) all load the single-page app.
  app.get(APP_PAGE, (_req, res) =>
    res.set("Cache-Control", "no-store").sendFile(path.join(dist, "index.html")),
  );
  app.use((_req, res) => res.status(404).send("Not found"));
  return { app, close: () => db.close() };
}
