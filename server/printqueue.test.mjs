import { test } from 'node:test';
import assert from 'node:assert/strict';
import { printQueue, reservedPieces } from './printqueue.mjs';
const group = (id, linked = true) => ({ key: '0:case', label: 'case', done: false, pieces: [{ assetId: id, name: id, needed: 2, done: 1, plates: linked ? [{}] : [] }], next: linked ? { assetId: id } : null });
const order = (id, n, g) => ({ id, number: '#' + n, commercial: 'processing', printPlan: [g] });
test('queue derives oldest unfinished orders and keeps missing plates visible', () => {
 const g = group('case');
 const rows = printQueue([order('new', 20, g), order('old', 10, group('missing', false)), {...order('done', 2, g), assembled: true}, {...order('hold', 1, g), commercial: 'on-hold'}, order('printed', 3, {...g, done:true})]);
 assert.deepEqual(rows.map(r=>r.orderId), ['old','new']);
 assert.equal(rows[0].blocked, 'No sliced plate linked');
 assert.deepEqual(rows[0].missing, ['missing']);
 assert.equal(rows[1].group.pieces[0].needed - rows[1].group.pieces[0].done, 1);
});
test('active watches and pending sends block duplicate work; unresolved orders remain visible', () => {
 const taken = reservedPieces({inFlight:()=>new Set(['o:case'])}, {pending:new Map([['p',{orderId:'x',assetIds:['top']}]])});
 assert.equal(printQueue([order('o',1,group('case')), order('x',2,group('top'))], taken).every(r=>r.blocked==='Printing now'),true);
 assert.equal(printQueue([{id:'review',number:'#3',commercial:'processing',sourceReview:true,printPlan:[]}])[0].blocked, 'Review order requirements');
});

test('order handoffs survive restart and are removed when claimed or cancelled', async () => {
 const {OrderPrints} = await import('./orderprints.mjs');
 const fs = await import('node:fs');
 const os = await import('node:os');
 const path = await import('node:path');
 const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'order-handoff-'));
 const file = path.join(dir, 'test.sqlite');
 let prints = new OrderPrints(file);
 try {
  prints.sent('p1', {orderId:'o1',assetIds:['case']});
  prints.close(); prints = new OrderPrints(file);
  assert.equal(reservedPieces(null, prints).has('o1:case'), true);
  assert.deepEqual(prints.claim('p1').assetIds, ['case']);
  prints.sent('p2', {orderId:'o2',assetIds:['top']}); prints.cancel('p2');
  prints.close(); prints = new OrderPrints(file);
  assert.equal(prints.pending.size, 0);
 } finally { prints.close(); fs.rmSync(dir,{recursive:true,force:true}); }
});

import {explainQueue} from "./printqueue.mjs";
test("pending, active, paused and held evidence stays per piece without dispatching",()=>{
 const m={id:"m",name:"Membrane",connected:true,rawState:"RUNNING",state:"Printing"};
 const cap={id:"a",name:"AMS",connected:true,rawState:"IDLE",trays:[{type:"PETG",color:"",transparent:true,slot:0}]};
 const file={id:"f",plates:[{index:1,filaments:[{id:1,type:"PETG",color:"#8C8C90"}]}]};
 const tag={orderId:"o",assetIds:["pad"]};
 const run=(pending=false,ended=false)=>{
   const pieces=["pad","cap"].map(assetId=>({assetId,done:0,needed:1,plates:[{fileId:"f",plate:1}]}));
   const rows=[{orderId:"o",group:{pieces,key:"0:product"},blocked:"Printing now"}];
   explainQueue(rows,[{id:"o",items:[]}],[file],[m,cap],{orderActivity:()=>pending?[]:[{...tag,printer:"m",ended}]},{pending:new Map(pending?[["m",tag]]:[])},{auto:true,held:new Map([["a",{}]])});
   assert.equal(pieces[1].status.label,"Bed held");
   assert.equal(pieces[1].status.slot,0);
   return pieces[0].status.label;
 };
 assert.equal(run(true),"Sending");
 assert.equal(run(),"Printing");
 m.rawState="PAUSE";
 assert.equal(run(),"Paused");
 assert.equal(run(false,true),"Awaiting review");
});

test("queue explanations prefer usable machines and never call the scheduler",()=>{
 const files=Array.from({length:55},(_,i)=>({id:String(i),plates:[{index:1,filaments:[{type:"PETG",color:"#8C8C90",id:1}]}]}));
 const fleet=Array.from({length:5},(_,i)=>({id:String(i),name:"AMS "+i,connected:true,rawState:"IDLE",trays:[{slot:0,type:"PETG",color:"",transparent:true}]}));
 const dispatcher={auto:true,held:new Map([["0",{}]]),candidate:assert.fail,plans:assert.fail,checkBedNow:assert.fail};
 const check=()=>{
   const rows=files.map(f=>({orderId:"o",group:{key:f.id+":product",pieces:[{assetId:f.id,done:0,needed:1,plates:[{fileId:f.id,plate:1}]}]}}));
   explainQueue(rows,[{id:"o",items:[]}],files,fleet,null,null,dispatcher);
   return rows.map(r=>r.group.pieces[0].status);
 };
 assert.ok(check().every(s=>s.printer==="1"&&s.label==="Queued"));
 fleet[1].calibration="Calibration due";fleet[2].connected=false;fleet[3].rawState="RUNNING";
 assert.ok(check().every(s=>s.printer==="4"));
 for(const printer of fleet)printer.trays[0]={slot:0,type:"PETG",color:"#E05028"};
 assert.ok(check().every(s=>s.action==="spools"));
});

test("duplicate PlayPads do not get attributed to an invented line",()=>{
 const rows=[0,1].map(i=>({orderId:"o",group:{...group("cap"),key:i+":product"}}));
 explainQueue(rows,[{id:"o",items:[]}],[],[],null,{pending:new Map([["p",{orderId:"o",assetIds:["cap"]}]])});
 assert.ok(rows.every(r=>r.group.activity==="Checking status"));
});
