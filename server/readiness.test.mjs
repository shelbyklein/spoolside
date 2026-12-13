import {test} from 'node:test';
import assert from 'node:assert/strict';
import {orderReadiness, orderPrintPlan, orderRequirements} from './readiness.mjs';
import {printQueue} from './printqueue.mjs';
import {Library} from './library.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const asset=(id,type,fit={})=>({id,name:id,type,fit,generation:3,status:'Up to date',hasStl:true,hash:'v1'});
const assets=[asset('case','Case',{phone:'iPhone 13'}),asset('top','Faceplate',{style:'Classic',size:'Standard'}),asset('buttons','Part')];
const assembly={id:'classic',type:'Faceplate',name:'Classic',partsConfirmed:true,components:[{assetId:'top',quantity:1},{assetId:'buttons',quantity:4}]};
const order={items:[{name:'PlayCase kit',phone:'iPhone 13',parts:[{name:'Classic Faceplate'}]}]};
const files=[{plates:[{coverage:assets.map(a=>({assetId:a.id,hash:a.hash}))}]}];
test('readiness requires a sliced plate for the case and faceplate pieces; STL version and status do not matter',()=>{
 assert.equal(orderReadiness(order,assets,[assembly],files).status,'ready');
 assert.equal(orderReadiness(order,assets,[assembly],[]).status,'missing');
 assert.equal(orderReadiness(order,assets.map(a=>a.id==='top'?{...a,hash:'v2'}:a),[assembly],files).status,'ready');
 assert.equal(orderReadiness(order,assets.map(a=>a.id==='case'?{...a,status:'Stale',hasStl:false}:a),[assembly],files).status,'ready');
});
test('parts are printed ahead, so they never hold an order back',()=>{
 const noParts=[{plates:[{coverage:assets.filter(a=>a.type!=='Part').map(a=>({assetId:a.id,hash:a.hash}))}]}];
 assert.equal(orderReadiness(order,assets,[assembly],noParts).status,'ready');
 assert.equal(orderReadiness(order,assets.map(a=>a.id==='buttons'?{...a,hash:'v2',status:'Stale'}:a),[assembly],noParts).status,'ready');
 assert.equal(orderReadiness(order,assets,[{...assembly,partsConfirmed:false}],noParts).status,'ready');
 assert.equal(orderReadiness(order,assets,[assembly],noParts).required,2);
});
test('unknown, ambiguous, and additional order lines cannot report ready',()=>{
 // A PlayCase kit with no phone is a data problem; other products are put together by hand (see below).
 assert.equal(orderReadiness({...order,items:[...order.items,{name:'PlayCase 3'}]},assets,[assembly],files).status,'review');
 assert.equal(orderReadiness(order,[...assets,{...assets[0],id:'duplicate'}],[assembly],files).status,'review');
 assert.equal(orderReadiness({items:[{name:'Kit',phone:'iPhone 13'}]},assets,[assembly],files).status,'review');
 assert.equal(orderReadiness({...order,items:[{...order.items[0],phone:'iPhone 13 Pro Max'}]},assets,[assembly],files).status,'review');
 assert.equal(orderReadiness(order,assets,[{...assembly,removed:[{assetId:'missing',quantity:1}]}],files).status,'ready');
});
test('plate coverage validates IDs and persists current hashes without modifying sliced file',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'coverage-'));
 const db=path.join(dir,'test.sqlite'); let library=new Library(db,dir);
 try {
 const fixture=fs.readFileSync(new URL('./fixtures/plate.gcode.3mf',import.meta.url));
 const [file]=library.add('Print',fixture);const store={get:id=>assets.find(a=>a.id===id)};
 assert.throws(()=>library.setCoverage(file.id,99,['case'],store),/plate/);
 assert.throws(()=>library.setCoverage(file.id,1,['unknown'],store),/STL/);
 assert.throws(()=>library.setCoverage(file.id,1,['case','case'],store),/unique/);
 library.setCoverage(file.id,1,['case'],store);library.close();library=new Library(db,dir);
 assert.deepEqual(library.get(file.id).plates[0].coverage,[{assetId:'case',hash:'v1'}]);
 assert.deepEqual(fs.readFileSync(library.file(file.id)),fixture);
 }finally{library.close();fs.rmSync(dir,{recursive:true,force:true});}
});

test('the print plan groups an order into its case and each faceplate, and moves on as pieces are printed', async () => {
 const {orderPrintPlan}=await import('./readiness.mjs');
 const bottom=asset('bottom','Faceplate',{style:'Classic',size:'Standard'});
 const all=[...assets,bottom];
 const two={...assembly,components:[...assembly.components,{assetId:'bottom',quantity:1}]};
 const lib=[{id:'f1',name:'Cases',plates:[{index:1,coverage:[{assetId:'case'}]}]},{id:'f2',name:'Classic top',plates:[{index:3,coverage:[{assetId:'top'}]}]},{id:'f3',name:'Classic bottom',plates:[{index:1,coverage:[{assetId:'bottom'}]}]}];
 let plan=orderPrintPlan(order,all,[two],lib);
 assert.deepEqual(plan.map(g=>g.label),['case','Classic faceplate']);
 assert.deepEqual(plan[1].pieces.map(p=>p.name),['top','bottom'],'parts are left out');
 assert.deepEqual(plan[0].next,{assetId:'case',name:'case',fileId:'f1',fileName:'Cases',plate:1});
 plan=orderPrintPlan(order,all,[two],lib,{case:1,top:1});
 assert.equal(plan[0].done,true);
 assert.equal(plan[0].next,null);
 assert.equal(plan[1].next.assetId,'bottom');
 plan=orderPrintPlan(order,all,[two],lib,{case:1,top:1,bottom:1});
 assert.equal(plan[1].done,true);
 assert.equal(orderPrintPlan(order,all,[two],[])[0].next,null,'no linked plate, nothing to print');
});
test('bought parts (magnets) in an assembly are never order pieces to print',()=>{
 const magnet={...asset('magnet','Purchased'),hasStl:false,supplyId:'supply-magnets'};
 const withMagnets={...assembly,components:[...assembly.components,{assetId:'magnet',quantity:12}]};
 const before=orderReadiness(order,assets,[assembly],files),after=orderReadiness(order,[...assets,magnet],[withMagnets],files);
 assert.deepEqual(after,before);assert.equal(after.required,2);
});

test('a product that is not a phone kit, like a baggie of replacement parts, is ticked off by hand and never printed',()=>{
 const withBag={...order,items:[...order.items,{id:'bag',name:'Replacement Parts - Classic',quantity:1}]};
 assert.equal(orderReadiness(withBag,assets,[assembly],files).status,'ready','it needs no sliced file and no review');
 const plan=orderPrintPlan(withBag,assets,[assembly],files);
 const bag=plan.find(g=>g.kind==='item');
 assert.deepEqual({label:bag.label,assetId:bag.pieces[0].assetId,done:bag.done,next:bag.next},{label:'Replacement Parts - Classic',assetId:'item:bag',done:false,next:null});
 assert.equal(orderPrintPlan(withBag,assets,[assembly],files,{'item:bag':1}).find(g=>g.kind==='item').done,true,'ticking it off marks it done');
 const queued=printQueue([{id:'o',number:'#1',commercial:'processing',items:withBag.items,printPlan:plan,printReadiness:{status:'ready'}}]);
 assert.ok(queued.every(r=>r.group?.kind!=='item'),'it never enters the print queue');
 assert.ok(queued.length>0,'the case and faceplate still do');
});
test('Basic Case lines and PlayPad add-ons print the Basic case, and PlayCase lines keep their own case',()=>{
 const basic=asset('basic','Case',{phone:'iPhone 13',style:'Basic'});
 const all=[...assets,basic];
 const cover=[{plates:[{coverage:all.map(a=>({assetId:a.id,hash:a.hash}))}]}];
 // a PlayCase kit for the same phone still finds exactly one (PlayCase) case
 assert.equal(orderReadiness(order,all,[assembly],cover).status,'ready');
 assert.deepEqual(orderPrintPlan(order,all,[assembly],cover).map(g=>g.pieces[0].assetId),['case','top']);
 // standalone Basic Case: just the basic case, no faceplate requirement
 const bc={items:[{id:'1',name:'Basic Case',phone:'iPhone 13',quantity:2}]};
 assert.equal(orderReadiness(bc,all,[assembly],cover).status,'ready');
 const plan=orderPrintPlan(bc,all,[assembly],cover);
 assert.deepEqual(plan.map(g=>[g.label,g.pieces[0].assetId,g.pieces[0].needed]),[['basic case','basic',2]]);
 // PlayPad + basic case: the pad is a hand item, the case is printed
 const pp={items:[{id:'2',name:'PlayPad',phone:'',basicCase:'iPhone 13',quantity:1}]};
 assert.equal(orderReadiness(pp,all,[assembly],cover).status,'ready');
 assert.deepEqual(orderPrintPlan(pp,all,[assembly],cover).map(g=>g.label),['basic case','PlayPad']);
 // no basic case built for that phone: needs review, never a PlayCase case instead
 assert.equal(orderReadiness({items:[{name:'Basic Case',phone:'iPhone 12'}]},all,[assembly],cover).status,'review');
 assert.equal(orderReadiness({items:[{name:'PlayPad',basicCase:'iPhone 12'}]},all,[assembly],cover).status,'review');
 // without the Basic asset, a Basic Case line must not fall back to the PlayCase case
 assert.equal(orderReadiness(bc,assets,[assembly],files).status,'review');
});
test('"+" models are their own phone: Galaxy S26 and S26+ never match each other',()=>{
 const s26=asset('s26','Case',{phone:'Samsung Galaxy S26',style:'Basic'}), plus=asset('s26p','Case',{phone:'Samsung Galaxy S26+',style:'Basic'});
 const all=[s26,plus], cover=[{plates:[{coverage:all.map(a=>({assetId:a.id,hash:a.hash}))}]}];
 assert.deepEqual(orderPrintPlan({items:[{name:'Basic Case',phone:'Samsung Galaxy S26+'}]},all,[],cover).map(g=>g.pieces[0].assetId),['s26p']);
 assert.deepEqual(orderPrintPlan({items:[{name:'Basic Case',phone:'Samsung Galaxy S26'}]},all,[],cover).map(g=>g.pieces[0].assetId),['s26']);
 assert.equal(orderReadiness({items:[{name:'PlayPad',basicCase:'Samsung Galaxy S26+'}]},all,[],cover).status,'ready');
});

test('a PlayPad prints on demand: its body pieces and any part marked to print per order, never its bulk buttons', () => {
  const pad = [asset('housing', 'Part'), asset('membrane', 'Part'), asset('abxy', 'Part'), asset('pin', 'Purchased')];
  const playpad = { id: 'pp', type: 'Faceplate', name: 'PlayPad 70.6mm - complete controller', components: [
    { assetId: 'housing', quantity: 1, perOrder: true }, { assetId: 'membrane', quantity: 1, perOrder: true }, { assetId: 'abxy', quantity: 4 }, { assetId: 'pin', quantity: 2 }] };
  const cap = { id: 'cap', type: 'Sleeve', name: 'PlayPad cap - With logo', components: [{ assetId: 'housing', quantity: 1 }] };
  const order = { items: [{ id: '9', name: 'PlayPad', quantity: 2, colorway: 'Red', parts: [] }] };
  const r = orderRequirements(order, pad, [playpad, cap]);
  assert.deepEqual(r.review, []);
  assert.equal(r.groups.length, 1);
  assert.equal(r.groups[0].label, 'PlayPad'); assert.equal(r.groups[0].kind, undefined);
  assert.deepEqual(r.groups[0].pieces.map(p => [p.asset.id, p.needed]), [['housing', 2], ['membrane', 2]]);
  const none = orderRequirements(order, pad, [{ ...playpad, components: playpad.components.map(({ perOrder, ...c }) => c) }]);
  assert.match(none.review.join(), /no parts marked to print per order/);
  // A product with no matching assembly is still a line to tick off.
  assert.equal(orderRequirements({ items: [{ id: '1', name: 'Sticker', quantity: 1 }] }, pad, [playpad]).groups[0].kind, 'item');
});

test('combined plates count both halves only on the chosen line, even with an older active print', async () => {
  const {plateCredits, groupColor} = await import('./readiness.mjs');
  const both = [...assets, asset('bottom','Faceplate',{style:'Classic',size:'Standard'})];
  const pair = {...assembly,components:[...assembly.components,{assetId:'bottom',quantity:1}]};
  const mixed = {items:['Blue','Green'].map((colorway,id)=>({...order.items[0],id,colorway}))};
  const plate = {index:1,coverage:[{assetId:'top'},{assetId:'bottom'}]};
  const lib = [{id:'pair',plates:[plate]}];
  const plan = orderPrintPlan(mixed,both,[pair],lib);
  const ids = plateCredits(plan,'1:classic',plate,'top');
  assert.equal(ids.length,2);
  assert.deepEqual(plateCredits(plan,'0:classic',plate,'top'),['top','bottom']);
  const rows = printQueue([{...mixed,number:'#1',id:'o',commercial:'processing',printPlan:plan}],new Set(['o:top','o:bottom']));
  assert.equal(rows[1].blocked,'Printing now');
  assert.equal(rows[3].blocked,null);
  const updated = orderPrintPlan(mixed,both,[pair],lib,Object.fromEntries(ids.map(id=>[id,1])));
  assert.equal(updated[1].done,false);
  assert.equal(updated[3].done,true);
  delete mixed.items[1].colorway;
  assert.equal(groupColor(mixed,plan[3]),undefined);
});

test('PlayPad frame, membrane and cover can print independently without losing per-line credits', async () => {
  const {plateCredits} = await import('./readiness.mjs');
  const pad = ['Top faceplate (housing)', 'Bottom faceplate', 'Combined membrane', 'cap - Without logo']
    .map((name, i) => ({...asset('p'+i, 'Part'), name: 'PlayPad - '+name}));
  const product = {name:'PlayPad controller', type:'Faceplate', components:pad.map(a=>({assetId:a.id,perOrder:true}))};
  const order = {id:'o', number:'#1', commercial:'processing', items:['Blue','Green'].map(colorway=>({id:colorway, name:'PlayPad', colorway}))};
  const files = [['p0','p1'],['p2'],['p3']].map((ids,i)=>({id:'f'+i,plates:[{index:1,coverage:ids.map(assetId=>({assetId}))}]}));
  const greenMembrane = JSON.stringify(['p2','Green',['product']]);
  const plan = orderPrintPlan(order,pad,[product],files,{[greenMembrane]:1});
  assert.deepEqual(plan.map(g=>g.label),Array(2).fill(['PlayPad frame','PlayPad membrane','PlayPad cover']).flat());
  assert.deepEqual(plan.map(g=>g.next?.fileId),['f0','f1','f2','f0',undefined,'f2']);
  assert.equal(plan[4].done,true);
  assert.deepEqual(plateCredits(plan,plan[0].key,files[0].plates[0],'p0'),['p0','p1']);
  const rows = printQueue([{...order,printPlan:plan}],new Set(['o:p0','o:p1']));
  assert.deepEqual(rows.map(r=>r.blocked),['Printing now',null,null,null,null]);
  assert.equal(rows[4].group.label,'PlayPad cover');
  assert.equal(new Set(plan.map(g=>g.key)).size,6);
});
