import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { findPrinter, defaultMapping, savePhoto, bedHoldResult } from "./server.mjs";

test("printers can be named loosely", () => {
  const list = [{ id: "0309CA460601661", name: "Membrane" }, { id: "X3", name: "AMS 3" }];
  assert.equal(findPrinter(list, "membrane").id, "0309CA460601661");
  assert.equal(findPrinter(list, "ams3").name, "AMS 3");
  assert.equal(findPrinter(list, "0309ca460601661").name, "Membrane");
  assert.throws(() => findPrinter(list, "Desk"), /Printers: Membrane, AMS 3/);
});

test("AMS slots go to the same material with the nearest color", () => {
  const trays = [{ slot: 0, type: "TPU-AMS", color: "#5898DD" }, { slot: 1, type: "TPU-AMS", color: "#E00000" }, { slot: 2, type: "PLA", color: "#ED0000" }];
  assert.deepEqual(defaultMapping({ filaments: [{ id: 1, type: "TPU-AMS", color: "#FF0000" }] }, trays), [1]);
  assert.deepEqual(defaultMapping({ filaments: [{ id: 2, type: "PLA", color: "#FF0000" }] }, trays), [-1, 2]);
});

test("bedHoldResult returns the bed photo inline and saved to disk for Chatterbox, and omits the path when embedded", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spoolside-mcp-photo-"));
  const jpeg = Buffer.from("fake-jpeg-data");
  try {
    const res = bedHoldResult("AMS 2", "The camera sees something on the bed: a grey part.", jpeg, { dir, embedded: false });
    assert.equal(res.isError, undefined, "non-error result so MCP clients preserve the image block");
    assert.equal(res.content[0].type, "image");
    assert.equal(res.content[0].mimeType, "image/jpeg");
    assert.equal(res.content[0].data, jpeg.toString("base64"));
    const match = /!\[AMS 2 bed\]\(([^)]+)\)/.exec(res.content[1].text);
    assert.ok(match, "includes markdown image hint with saved path");
    assert.ok(match[1].startsWith(dir));
    assert.deepEqual(fs.readFileSync(match[1]), jpeg);

    const emb = bedHoldResult("AMS 2", "The camera sees something on the bed: glare.", jpeg, { dir, embedded: true });
    assert.equal(emb.isError, undefined);
    assert.equal(emb.content[0].type, "image");
    assert.doesNotMatch(emb.content[1].text, /saved to|!\[/);

    const noPhoto = bedHoldResult("AMS 2", "The camera couldn't get a photo.", null, { dir, embedded: false });
    assert.equal(noPhoto.isError, true);
    assert.equal(noPhoto.content.length, 1);
    assert.match(noPhoto.content[0].text, /^Not started\./);

    // savePhoto prunes older files beyond max.
    for (let i = 0; i < 4; i++) savePhoto("Desk", jpeg, { dir, embedded: false, max: 2 });
    assert.equal(fs.readdirSync(dir).filter((f) => f.endsWith(".jpg")).length, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("start_print returns the bed photo when Spoolside holds a print on a bed check", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spoolside-mcp-e2e-"));
  const jpeg = Buffer.from("live-bed-photo-bytes");
  let cameraCalls = 0;
  const httpServer = http.createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (url.pathname === "/api/workspace") {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ machines: [{ id: "P1", name: "Desk", state: "Ready", trays: [{ slot: 0, type: "TPU-AMS", color: "#000000" }] }] }));
    }
    if (url.pathname === "/api/library") {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify([{ id: "f1", name: "PlayPad Cap", plates: [{ index: 1, filaments: [{ id: 1, type: "TPU-AMS", color: "#000000" }] }] }]));
    }
    if (url.pathname === "/api/printers/P1/print") {
      res.writeHead(409, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ error: "The camera sees something on the bed: not sure if the plate is clear.", bed: true, image: jpeg.toString("base64") }));
    }
    if (url.pathname === "/api/printers/P1/camera.jpg") {
      cameraCalls++;
      res.writeHead(200, { "Content-Type": "image/jpeg" });
      return res.end(jpeg);
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((r) => httpServer.listen(0, "127.0.0.1", r));
  const port = httpServer.address().port;
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL("./server.mjs", import.meta.url))],
    env: { ...process.env, SPOOLSIDE_URL: `http://127.0.0.1:${port}`, SPOOLSIDE_API_KEY: "sps_test", SPOOLSIDE_IMAGE_DIR: dir, SPOOLSIDE_EMBEDDED: "" },
  });
  const client = new Client({ name: "test", version: "0.1.0" });
  try {
    await client.connect(transport);
    const out = await client.callTool({ name: "start_print", arguments: { printer: "Desk", file: "f1" } });
    assert.equal(out.isError, undefined);
    const img = out.content.find((c) => c.type === "image");
    const txt = out.content.find((c) => c.type === "text");
    assert.ok(img, "includes inline image");
    assert.equal(img.data, jpeg.toString("base64"));
    assert.equal(cameraCalls, 0, "uses the exact photo returned by the bed check without a second capture");
    const m = /!\[Desk bed\]\(([^)]+)\)/.exec(txt.text);
    assert.ok(m, "includes markdown image path for Chatterbox");
    assert.deepEqual(fs.readFileSync(m[1]), jpeg);
  } finally {
    await client.close();
    httpServer.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
