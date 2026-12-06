import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { scryptSync } from "node:crypto";
import { Library, inspect3mf, splitPlates, zipEntries, zipRead, zipWrite } from "./library.mjs";
import { crc32, deflateRawSync } from "node:zlib";
import { createApp } from "./app.mjs";
import { findLastFile } from "./printers.mjs";
const fixture = fs.readFileSync(new URL("./fixtures/plate.gcode.3mf", import.meta.url));

test("sliced 3mf plates, time, weight and filaments are read", () => {
  assert.deepEqual(inspect3mf(fixture).plates, [
    { index: 1, minutes: 64, grams: 22.24, filaments: [
      { id: 1, type: "TPU-AMS", color: "#ED0000", grams: 20 },
      { id: 3, type: "PLA", color: "#000000", grams: 2.24 },
    ] },
  ]);
  assert.throws(() => inspect3mf(Buffer.from("not a zip")), /valid/);
});

test("print API validates library file, plate clearance and AMS mapping", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spoolside-lib-"));
  const library = new Library(":memory:", dir);
  const calls = [];
  const printers = {
    snapshot: () => [],
    startPrint: async (id, opts) => calls.push(["start", id, opts]),
    lastPrint: async (id) => (id === "P1" ? { remoteName: "Touch Pin.gcode.3mf", subtask: "Touch Pin.gcode.3mf", name: "Touch Pin", plates: inspect3mf(fixture).plates } : null),
    reprint: async (id, opts) => calls.push(["reprint", id, opts]),
    control: async (id, action) => {
      if (!["pause", "resume", "stop"].includes(action)) throw Object.assign(Error("Unknown action"), { status: 400 });
      calls.push([action, id]);
    },
  };
  const salt = "b".repeat(32);
  // The camera answers from this list, one look per manual start.
  const beds = [{ empty: false, reason: "Four white parts are on the plate." }, { empty: true, reason: "Clear." }];
  const warned = [];
  const dispatcher = {
    bedCheck: () => {}, checkBedNow: async () => beds.shift() || { empty: true, reason: "Clear." }, tick: async () => {},
    frameBeforeStart: async (serial) => ({ jpeg: Buffer.from("frame-" + serial), brightness: 90 }),
    warnAfterStart: async (serial, frame, job) => warned.push([serial, String(frame.jpeg), job]),
  };
  const database = path.join(dir, "app.sqlite");
  const { app, close } = createApp({ database, pinHash: salt + ":" + scryptSync("12345678", salt, 64).toString("hex"), origin: "http://localhost", secure: false, printers, library, dispatcher });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const login = await fetch(base + "/login", { method: "POST", headers: { Origin: "http://localhost" }, body: new URLSearchParams({ pin: "12345678" }), redirect: "manual" });
    const headers = { Cookie: login.headers.get("set-cookie").split(";")[0], Origin: "http://localhost" };
    const up = await fetch(base + "/api/library", { method: "POST", headers: { ...headers, "Content-Type": "application/octet-stream", "X-File-Name": encodeURIComponent("Handheld – Green.gcode.3mf") }, body: fixture });
    const [file] = await up.json();
    assert.equal(up.status, 200);
    assert.equal(file.name, "Handheld – Green");
    const bad = await fetch(base + "/api/library", { method: "POST", headers: { ...headers, "Content-Type": "application/octet-stream" }, body: Buffer.from("PK nope") });
    assert.equal(bad.status, 400);
    const print = (body) => fetch(base + "/api/printers/P1/print", { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const base_ = { fileId: file.id, plate: 1, useAms: true, amsMapping: [2, -1, 3] };
    // A start from an API key (Claude, Codex) waits for the camera; "Start anyway" (bedClear) skips it.
    const { DatabaseSync } = await import("node:sqlite");
    const { createHash } = await import("node:crypto");
    const keyDb = new DatabaseSync(database);
    keyDb.prepare("INSERT INTO api_keys VALUES (?,?,?,NULL)").run(createHash("sha256").update("sps_test").digest("hex"), "test", Date.now());
    keyDb.close();
    const agent = (route, body) => fetch(base + route, { method: "POST", headers: { Authorization: "Bearer sps_test", "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const held = await agent("/api/printers/P1/print", base_);
    assert.equal(held.status, 409);
    assert.deepEqual(await held.json(), { error: "The camera sees something on the bed: Four white parts are on the plate.", bed: true });
    assert.match((await (await print({ ...base_, bedClear: true, amsMapping: [2] })).json()).error, /AMS slot/);
    assert.equal(calls.length, 0);
    assert.equal((await agent("/api/printers/P1/print", base_)).status, 200, "a clear bed starts without asking");
    assert.equal(warned.length, 0, "an agent's start was checked first, so there's nothing to warn about");
    // Your own start in the app goes straight through; the photo from just before is judged afterwards.
    beds.push({ empty: false, reason: "Never asked." });
    calls.length = 0;
    assert.equal((await print(base_)).status, 200);
    assert.equal(calls.length, 1);
    assert.deepEqual(warned, [["P1", "frame-P1", "Handheld – Green"]]);
    assert.equal(beds.length, 1, "the app start didn't wait for the camera");
    beds.length = 0;
    warned.length = 0;
    calls.length = 0;
    assert.equal((await print({ ...base_, bedClear: true })).status, 200);
    assert.equal(calls[0][1], "P1");
    assert.deepEqual(calls[0][2].amsMapping, [2, -1, 3]);
    assert.equal(calls[0][2].localFile, library.file(file.id));
    const last = await (await fetch(base + "/api/printers/P1/last-print", { headers })).json();
    assert.deepEqual(Object.keys(last), ["name", "plates"]);
    assert.equal(last.name, "Touch Pin");
    assert.equal(await (await fetch(base + "/api/printers/P2/last-print", { headers })).json(), null);
    const reprint = (id, body) => fetch(base + `/api/printers/${id}/reprint`, { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    beds.push({ empty: false, reason: "A strand is on the plate.", jpeg: Buffer.from("bed-photo-bytes") });
    const heldReprint = await (await agent("/api/printers/P1/reprint", { plate: 1, useAms: true, amsMapping: [2, -1, 3] })).json();
    assert.match(heldReprint.error, /A strand is on the plate/);
    assert.equal(heldReprint.bed, true);
    assert.equal(heldReprint.image, Buffer.from("bed-photo-bytes").toString("base64"));
    beds.push({ empty: false, reason: "Something on the corner.", jpeg: Buffer.from("check-bed-bytes") });
    const checked = await (await fetch(base + "/api/printers/P1/bed-check", { headers: { Authorization: "Bearer sps_test" } })).json();
    assert.deepEqual(checked, { empty: false, reason: "Something on the corner.", image: Buffer.from("check-bed-bytes").toString("base64") });
    assert.match((await (await reprint("P1", { plate: 2, bedClear: true, useAms: false })).json()).error, /sliced plate/);
    assert.equal((await reprint("P2", { plate: 1, bedClear: true })).status, 404);
    assert.equal((await reprint("P1", { plate: 1, bedClear: true, useAms: true, amsMapping: [2, -1, 3] })).status, 200);
    assert.deepEqual(calls.at(-1), ["reprint", "P1", { plate: 1, amsMapping: [2, -1, 3], useAms: true, bedLevelling: true }]);
    assert.equal((await fetch(base + "/api/printers/P1/stop", { method: "POST", headers })).status, 200);
    assert.equal((await fetch(base + "/api/printers/P1/explode", { method: "POST", headers })).status, 400);
    assert.equal((await fetch(base + "/api/library/" + file.id, { method: "DELETE", headers })).status, 200);
    assert.equal(fs.existsSync(library.file(file.id)), false);
  } finally {
    server.close();
    close();
    library.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the last job's file is found by Bambu Studio and Spoolside names", () => {
  const files = [{ name: "Touch Pin.gcode.3mf" }, { name: "spoolside_Handheld_Green.3mf" }, { name: "Bridge.3mf" }, { name: "Case.gcode.3mf", type: 2 }];
  assert.equal(findLastFile("Touch Pin.gcode.3mf", files).name, "Touch Pin.gcode.3mf");
  assert.equal(findLastFile("Touch Pin", files).name, "Touch Pin.gcode.3mf");
  assert.equal(findLastFile("Handheld – Green", files).name, "spoolside_Handheld_Green.3mf");
  assert.equal(findLastFile("Handheld Green", files).name, "spoolside_Handheld_Green.3mf");
  assert.equal(findLastFile("Bridge", files).name, "Bridge.3mf");
  assert.equal(findLastFile("Case", files), null);
  assert.equal(findLastFile("Missing", files), null);
});

// A two-plate sliced file made from the fixture: plate 2 is a copy of plate 1 with its own part.
function twoPlates() {
  const entries = zipEntries(fixture), files = [];
  const add = (name, raw) => files.push({ name, method: 8, crc: crc32(raw), usize: raw.length, data: deflateRawSync(raw) });
  for (const [name, e] of entries) {
    const raw = zipRead(fixture, e);
    if (name === "Metadata/slice_info.config") {
      const text = raw.toString().replace(/<plate>/, '<plate>\n<object identify_id="1" name="Handheld Green.stl" skipped="false" />');
      const block = text.match(/<plate>[\s\S]*?<\/plate>/)[0];
      add(name, Buffer.from(text.replace(block, block + block.replace('key="index" value="1"', 'key="index" value="2"').replace("Handheld Green.stl", "DS Black.stl"))));
    } else add(name, raw);
    if (name === "Metadata/plate_1.gcode") add("Metadata/plate_2.gcode", Buffer.concat([raw, Buffer.from("; plate 2")]));
  }
  return zipWrite(files);
}

test("a sliced file with several plates splits into one printable file per plate", () => {
  const buf = twoPlates();
  assert.deepEqual(inspect3mf(buf).plates.map((p) => p.index), [1, 2]);
  const parts = splitPlates(buf);
  assert.deepEqual(parts.map((p) => [p.index, p.label]), [[1, "Handheld Green"], [2, "DS Black"]]);
  for (const p of parts) {
    const e = zipEntries(p.buf);
    assert.deepEqual(inspect3mf(p.buf).plates.map((x) => x.index), [p.index]);
    assert.ok(e.has(`Metadata/plate_${p.index}.gcode`));
    assert.equal(e.has(`Metadata/plate_${3 - p.index}.gcode`), false);
    assert.ok(zipRead(p.buf, e.get(`Metadata/plate_${p.index}.gcode`)).equals(zipRead(buf, zipEntries(buf).get(`Metadata/plate_${p.index}.gcode`))));
  }
  assert.equal(splitPlates(fixture), null, "single-plate files stay whole");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spoolside-split-"));
  const library = new Library(":memory:", dir);
  try {
    const added = library.add("Cases v3.gcode.3mf", buf);
    assert.deepEqual(added.map((f) => [f.name, f.plates.map((p) => p.index)]), [["Handheld Green", [1]], ["DS Black", [2]]]);
    assert.ok(fs.statSync(library.file(added[0].id)).size < buf.length);
    // Uploading it again replaces the entries by name and keeps their linked assets.
    library.db.prepare("UPDATE library SET plates=? WHERE id=?").run(JSON.stringify(added[0].plates.map((p) => ({ ...p, coverage: [{ assetId: "case", hash: "v1" }] }))), added[0].id);
    const again = library.add("Cases v3 (updated).gcode.3mf", buf);
    assert.deepEqual(again.map((f) => [f.id, f.replaced]), [[added[0].id, true], [added[1].id, true]]);
    assert.equal(library.list().length, 2);
    assert.deepEqual(library.get(added[0].id).plates[0].coverage, [{ assetId: "case", hash: "v1" }]);
    assert.ok(library.get(added[0].id).updated);
  } finally {
    library.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("an order's Print button sends its next plate and remembers the order", async () => {
  const { OrderPrints } = await import("./orderprints.mjs");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spoolside-orderprint-"));
  const library = new Library(":memory:", dir);
  const orderPrints = new OrderPrints(":memory:");
  const [file] = library.add("iPhone 13 Case", fixture);
  const caseAsset = { id: "case13", name: "iPhone 13 Case", type: "Case", fit: { phone: "iPhone 13" }, hasStl: true, generation: 3, hash: "h" };
  library.setCoverage(file.id, 1, ["case13"], { get: () => caseAsset });
  const order = { id: "o1", number: "#10181", commercial: "processing", items: [{ id: "i1", name: "PlayCase (Case Only)", phone: "iPhone 13", quantity: 1, recipe: [], parts: [] }] };
  const calls = [];
  const printers = { snapshot: () => [], configs: [], startPrint: async (id, opts) => calls.push([id, opts]) };
  const assets = { list: () => [caseAsset], assemblies: () => [] };
  const workspace = { snapshot: () => ({ revision: 1, orders: [order], jobs: [], spools: [] }) };
  const salt = "c".repeat(32);
  const { app, close } = createApp({ pinHash: salt + ":" + scryptSync("12345678", salt, 64).toString("hex"), origin: "http://localhost", secure: false, printers, library, assets, workspace, orderPrints });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const login = await fetch(base + "/login", { method: "POST", headers: { Origin: "http://localhost" }, body: new URLSearchParams({ pin: "12345678" }), redirect: "manual" });
    const headers = { Cookie: login.headers.get("set-cookie").split(";")[0], Origin: "http://localhost", "Content-Type": "application/json" };
    const ws = await (await fetch(base + "/api/workspace", { headers })).json();
    const [group] = ws.orders[0].printPlan;
    assert.equal(group.label, "case");
    const body = { group: group.key, printer: "P1", plate: `${file.id}:1`, useAms: true, amsMapping: [2, -1, 3], bedClear: true };
    const send = (b) => fetch(base + "/api/orders/o1/print", { method: "POST", headers, body: JSON.stringify(b) });
    assert.equal((await send({ ...body, plate: "other:1" })).status, 409);
    assert.equal(calls.length, 0);
    assert.equal((await send(body)).status, 200);
    assert.equal(calls[0][0], "P1");
    assert.equal(calls[0][1].localFile, library.file(file.id));
    assert.equal((await send({ ...body, printer: "P2" })).status, 409);
    assert.equal(calls.length, 1, "a pending order piece cannot start on a second printer");
    const pendingWorkspace = await (await fetch(base + "/api/workspace", { headers })).json();
    assert.equal(pendingWorkspace.printQueue[0].blocked, "Printing now");
    assert.deepEqual(orderPrints.claim("P1").assetIds, ["case13"]);
    const ticked = await (await fetch(base + "/api/orders/o1/pieces", { method: "POST", headers, body: JSON.stringify({ assetId: "case13", done: 1 }) })).json();
    assert.equal(ticked.printPlan[0].done, true);
    assert.match((await (await send(body)).json()).error, /Nothing left/);
  } finally {
    server.close();
    close();
    library.close();
    orderPrints.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('print details rename and store quantities, preserving them on reimport', () => {
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'print-details-'));
 const lib=new Library(':memory:',dir);
 try {
  const [file]=lib.add('Original sliced name',fixture);
  lib.details(file.id,'Touch pins',[{plate:1,quantity:144}], 'conductive');
  assert.equal(lib.get(file.id).plates[0].quantity,144);
  assert.throws(()=>lib.details(file.id,'Touch pins',[{plate:1,quantity:0}]),/pieces/);
  const [updated]=lib.add('Original sliced name',fixture);
  assert.equal(updated.id,file.id); assert.equal(updated.name,'Touch pins');
  assert.equal(updated.plates[0].quantity,144); assert.equal(updated.printer,'conductive');
  assert.equal(lib.list().length,1);
 } finally {lib.close();fs.rmSync(dir,{recursive:true,force:true});}
});

test('review import retrieves the exact job and plate once, preserves its printer and survives renaming', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'review-import-'));
  const library = new Library(':memory:', dir);
  const watch = {id:'review', printer:'P1', job:'Orca membranes', plate:2, ended:null, outcome:null};
  const calls = [];
  const watcher = {row:id=>id==='review'?watch:null, list:()=>({watches:[{...watch}],recent:[]})};
  const printers = {snapshot:()=>[], downloadPrint:async (id,job)=>{calls.push([id,job]);return {name:'Orca membranes.gcode.3mf',buf:twoPlates()};}};
  const salt='b'.repeat(32);
  const {app,close}=createApp({pinHash:salt+':'+scryptSync('12345678',salt,64).toString('hex'),origin:'http://localhost',secure:false,library,watcher,printers});
  const server=app.listen(0,'127.0.0.1');
  await new Promise(r=>server.once('listening',r));
  const base=`http://127.0.0.1:${server.address().port}`;
  try {
    const login=await fetch(base+'/login',{method:'POST',headers:{Origin:'http://localhost'},body:new URLSearchParams({pin:'12345678'}),redirect:'manual'});
    const headers={Cookie:login.headers.get('set-cookie').split(';')[0],Origin:'http://localhost'};
    const read=async()=> (await (await fetch(base+'/api/watches',{headers})).json()).watches[0];
    assert.equal((await read()).inLibrary,false);
    const add=()=>fetch(base+'/api/watches/review/library',{method:'POST',headers});
    const response=await add(); assert.equal(response.status,200);
    const file=await response.json();
    assert.equal(file.printer,'P1'); assert.deepEqual(file.plates.map(p=>p.index),[2]);
    assert.deepEqual(calls,[['P1','Orca membranes']]);
    assert.equal(watch.outcome,null,'import does not rate the print');
    library.rename(file.id,'My membranes');
    assert.equal((await read()).inLibrary,true);
    assert.equal((await (await add()).json()).id,file.id);
    assert.equal(calls.length,1);
    library.remove(file.id);
    assert.equal((await read()).inLibrary,false);
    const saved=library.addOne('Existing',fixture);
    assert.equal(library.forJob('P2','spoolside_Existing.3mf',1).id,saved.id);
  } finally {server.close();close();library.close();fs.rmSync(dir,{recursive:true,force:true});}
});

test('a slow or failing import keeps going in the background and reports progress', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slow-import-'));
  const library = new Library(':memory:', dir);
  const watch = {id:'slow', printer:'P1', job:'Orca membranes', plate:2, ended:null, outcome:null};
  const watcher = {row:id=>id==='slow'?watch:null, list:()=>({watches:[{...watch}],recent:[]})};
  let release, fail = true, calls = 0;
  const printers = {snapshot:()=>[], downloadPrint:async ()=>{
    calls++;
    if (fail) { fail = false; throw Error('FTP timed out'); }
    await new Promise(r=>release=r);
    return {name:'Orca membranes.gcode.3mf',buf:twoPlates()};
  }};
  const salt='d'.repeat(32);
  const {app,close}=createApp({pinHash:salt+':'+scryptSync('12345678',salt,64).toString('hex'),origin:'http://localhost',secure:false,library,watcher,printers,importWait:50});
  const server=app.listen(0,'127.0.0.1');
  await new Promise(r=>server.once('listening',r));
  const base=`http://127.0.0.1:${server.address().port}`;
  try {
    const login=await fetch(base+'/login',{method:'POST',headers:{Origin:'http://localhost'},body:new URLSearchParams({pin:'12345678'}),redirect:'manual'});
    const headers={Cookie:login.headers.get('set-cookie').split(';')[0],Origin:'http://localhost'};
    const read=async()=> (await (await fetch(base+'/api/watches',{headers})).json()).watches[0];
    const add=()=>fetch(base+'/api/watches/slow/library',{method:'POST',headers});
    assert.equal((await add()).status,400);
    assert.equal((await read()).importError,'FTP timed out');
    const started=await add();
    assert.equal(started.status,202);
    assert.equal((await read()).importing,true);
    assert.equal((await read()).importProgress.stage,'connecting');
    assert.equal((await add()).status,202,'a second tap joins the running import');
    assert.equal(calls,2);
    release();
    await new Promise(r=>setTimeout(r,50));
    const after=await read();
    assert.equal(after.inLibrary,true);
    assert.equal(after.importing,false);
    assert.equal(library.list().length,1);
  } finally {server.close();close();library.close();fs.rmSync(dir,{recursive:true,force:true});}
});


test('a plate toolpath keeps extrusion runs and drops travel moves', async () => {
  const { gcodeToolpath } = await import('./library.mjs');
  const g = ['M83', 'G1 X10 Y10 Z0.2 F3000 ; travel', 'G1 X20 Y10 E0.5', 'G1 X20 Y20 E0.5', 'G0 X50 Y50', 'G1 X60 Y50 E0.4', 'G1 Z0.4'].join('\n');
  const p = Array.from(new Int16Array(new Uint8Array(gcodeToolpath(g)).buffer));
  assert.deepEqual(p, [1000,1000,20, 2000,1000,20, 2000,2000,20, -32768,-32768,-32768, 5000,5000,20, 6000,5000,20, -32768,-32768,-32768]);
  const abs = Array.from(new Int16Array(new Uint8Array(gcodeToolpath(['M82','G92 E0','G1 X0 Y0 Z1','G1 X1 Y0 E1','G1 X2 Y0 E1','G1 X3 Y0 E2'].join('\n'))).buffer));
  assert.deepEqual(abs, [0,0,100, 100,0,100, -32768,-32768,-32768, 200,0,100, 300,0,100], 'absolute E: no extrusion when E does not grow');
});
test("per-filament grams are backfilled once for older prints, and a print's filament supply can be overridden", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spoolside-filaments-"));
  const db = path.join(dir, "lib.sqlite");
  let lib = new Library(db, dir);
  try {
    const [f] = lib.add("Two filaments", fixture);
    // Simulate a print saved before grams per filament were read.
    lib.db.prepare("UPDATE library SET plates=? WHERE id=?").run(JSON.stringify(f.plates.map(p => ({ ...p, filaments: p.filaments.map(({ grams, ...x }) => x) }))), f.id);
    lib.close();
    lib = new Library(db, dir);
    assert.deepEqual(lib.get(f.id).plates[0].filaments.map(x => x.grams), [20, 2.24]);
    assert.deepEqual(lib.get(f.id).filamentSupplies, {});
    const isSupply = id => ["recreus-filaflex-70a", "proto-conductive"].includes(id);
    assert.throws(() => lib.setFilamentSupplies(f.id, { 9: "proto-conductive" }, isSupply), /filament supply/);
    assert.throws(() => lib.setFilamentSupplies(f.id, { 1: "nope" }, isSupply), /filament supply/);
    lib.setFilamentSupplies(f.id, { 1: "recreus-filaflex-70a" }, isSupply);
    assert.deepEqual(lib.get(f.id).filamentSupplies, { 1: "recreus-filaflex-70a" });
    lib.setFilamentSupplies(f.id, { 1: null }, isSupply);
    assert.deepEqual(lib.get(f.id).filamentSupplies, {});
  } finally { lib.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});
