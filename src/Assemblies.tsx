import { Box, Smartphone, Layers, Eye, EyeOff, FileCheck2, FileX2 } from 'lucide-react';
import {useEffect,useMemo,useRef,useState} from 'react';
import {DEFAULT_PART_COLOR} from './colors';
import {mergePlacement} from './placement';
import {AssemblyCostPanel,costLabel,useAssemblyCosts} from './Costs';
import {AssemblyPreview,type PartPick} from './AssemblyPreview';
import {requestSnapshot,snapshotKey,type SnapshotPart} from './assemblySnapshot';
import type {Asset} from './AssetLibrary';
import {failure,type Notify} from './Toast';
type Part={assetId:string;quantity:number;color?:string;positions?:number[][];hidden?:boolean;perOrder?:boolean};
type Assembly={thumbKey?:string|null;partsConfirmed?:boolean;id:string;name:string;sku:string;type:string;components:Part[];removed?:Part[]};
const assemblyFromPath=()=>window.location.pathname.match(/^\/library\/assemblies\/([0-9a-f-]{36})$/)?.[1] || null;
const empty=():Assembly=>({id:'',name:'',sku:'',type:'Case',partsConfirmed:false,components:[] as Assembly['components']});
export function Assemblies({assets,onOpen,notify}:{assets:Asset[];onOpen:(id:string)=>void;notify:Notify}){
 const [selectedId,setSelectedId]=useState<string|null>(assemblyFromPath);
 const [liveColors,setLiveColors]=useState<Assembly|null>(null);
 // The part (and copy) being positioned; its options replace the parts list.
 const [pick,setPick]=useState<PartPick|null>(null);
 useEffect(()=>setPick(null),[selectedId]);
 const navigate=(id:string|null)=>{window.history.pushState(null,'',id?'/library/assemblies/'+id:'/library/assemblies');setSelectedId(id);setDraft(null);};
 useEffect(()=>{const pop=()=>{setSelectedId(assemblyFromPath());setDraft(null);};window.addEventListener('popstate',pop);return()=>window.removeEventListener('popstate',pop);},[]);
 const [items,setItems]=useState<Assembly[]>([]),[draft,setDraft]=useState<ReturnType<typeof empty>|null>(null),[search,setSearch]=useState(''),[loading,setLoading]=useState(true),[error,setError]=useState(''),[busy,setBusy]=useState(false),[assetSearch,setAssetSearch]=useState('');
 const [arranging,setArranging]=useState(false);
 const reorder=async(ids:string[])=>{
  setItems(prior=>ids.map(id=>prior.find(a=>a.id===id)!).concat(prior.filter(a=>!ids.includes(a.id))));
  const r=await fetch('/api/assembly-order',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({ids})});
  if(!r.ok)notify('Could not save the order',failure(()=>reorder(ids)));
 };
 const load=()=>fetch('/api/assemblies',{cache:'no-store'}).then(async r=>{if(!r.ok)throw Error('Could not load assemblies');setItems(await r.json());setError('');}).catch(e=>setError(e.message)).finally(()=>setLoading(false));
 useEffect(()=>{load();},[]);
 const save=async()=>{if(!draft)return;setBusy(true);setError('');try{
 const r=await fetch('/api/assemblies'+(draft.id?'/'+draft.id:''),{method:draft.id?'PUT':'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...draft,confirmParts:true})});const result=await r.json();if(!r.ok)throw Error(result.error || 'Could not save assembly');setItems(prior=>prior.some(a=>a.id===result.id)?prior.map(a=>a.id===result.id?{...a,...result}:a):[...prior,result]);setDraft(null);notify('Assembly saved');
 }catch(e){setError((e as Error).message);}finally{setBusy(false);}};
 const selected=items.find(a=>a.id===selectedId);
 const savedAssembly=(a:Assembly)=>setItems(prior=>prior.map(x=>x.id===a.id?a:x));
 // One mover per saved version, so a drag's pending save survives redraws.
 const move=useMemo(()=>selected?mover(selected,setLiveColors,savedAssembly,notify):()=>{},[selected]);
 return <section aria-label="Assemblies">
  {selected && (()=>{const shown=liveColors?.id===selected.id?liveColors:selected;return <section className="assembly-detail"><div className="assembly-heading"><div className="assembly-title"><button className="text-button assembly-back" onClick={()=>navigate(null)}>← Assemblies</button><h2>{selected.name}</h2><p>{selected.type}{selected.sku?` · SKU ${selected.sku}`:''} · {selected.components.reduce((n,c)=>n+c.quantity,0)} pieces</p></div></div><div className="assembly-detail-columns"><PositionTool assembly={shown} assets={assets} pick={pick} onPick={setPick} move={move}/><PartsEditor assembly={selected} shown={shown} assets={assets} pick={pick} onPick={setPick} move={move} onOpen={onOpen} onSaved={savedAssembly} onPreview={setLiveColors} notify={notify}/></div><AssemblyCostPanel assemblyId={selected.id} version={JSON.stringify(selected.components)}/></section>;})()}
 {selectedId && !selected && !loading && !error && <p role="alert">Assembly not found. <button className="text-button" onClick={()=>navigate(null)}>← Assemblies</button></p>}
  {error && <p role="alert">{error} <button className="text-button" onClick={load}>Retry</button></p>}
 {!selectedId && <>
  <div className="asset-toolbar"><label className="search-field"><input aria-label="Search assemblies" placeholder="Search assembly or SKU" value={search} onChange={e=>setSearch(e.target.value)}/></label><button className={arranging?'primary':'secondary'} disabled={!!search} title={search?'Clear search to arrange':undefined} onClick={()=>setArranging(!arranging)}>{arranging?'Done arranging':'Arrange'}</button><button className="secondary" onClick={()=>{setDraft(empty());setAssetSearch('');}}>Add assembly</button></div>

  {loading?<p>Loading assemblies…</p>:!items.length?<div className="empty"><p>No assemblies yet.</p></div>:<AssemblyGrid items={items} search={search} assets={assets} arranging={arranging} onReorder={reorder} onOpenAssembly={navigate} onOpenAsset={onOpen} onEdit={a=>{setDraft({...a,components:a.components.map(c=>({...c}))});setAssetSearch('');}} onThumb={(id,key)=>setItems(prior=>prior.map(x=>x.id===id?{...x,thumbKey:key}:x))}/>}
  </>}
  {draft && <form className="panel assembly-editor" onSubmit={e=>{e.preventDefault();save();}}>
   <h3>{draft.id?'Edit assembly':'New assembly'}</h3>
   <label>Name<input required maxLength={100} value={draft.name} onChange={e=>setDraft({...draft,name:e.target.value})}/></label>
   <label>SKU (optional)<input maxLength={100} value={draft.sku} onChange={e=>setDraft({...draft,sku:e.target.value})}/></label>
   <label>Assembly type<select value={draft.type} onChange={e=>setDraft({...draft,type:e.target.value})}>{['Case','Faceplate','Sleeve','Kit'].map(t=><option key={t}>{t}</option>)}</select></label>
   <label className="check-row"><input type="checkbox" checked={draft.partsConfirmed || false} onChange={e=>setDraft({...draft,partsConfirmed:e.target.checked})}/> Complete print parts list</label>
   <h4>Components</h4>
   {draft.components.map(c=><div className="assembly-component" key={c.assetId}><span>{assets.find(a=>a.id===c.assetId)?.name || 'Missing asset'}</span><label>Quantity<input type="number" required min={1} max={100} value={c.quantity} onChange={e=>setDraft({...draft,components:draft.components.map(x=>x.assetId===c.assetId?{...x,quantity:Number(e.target.value)}:x)})}/></label><button type="button" className="text-button" onClick={()=>setDraft({...draft,components:draft.components.filter(x=>x.assetId!==c.assetId)})}>Remove</button></div>)}
   <label>Find components<input value={assetSearch} onChange={e=>setAssetSearch(e.target.value)} placeholder="Search STL name"/></label>
   <div className="assembly-options">{assets.filter(a=>!draft.components.some(c=>c.assetId===a.id)&&`${a.name} ${a.type}`.toLowerCase().includes(assetSearch.toLowerCase())).map(a=><button type="button" className="asset-pill" key={a.id} onClick={()=>setDraft({...draft,components:[...draft.components,{assetId:a.id,quantity:1}]})}><span>{a.name}</span><small>{a.type}</small></button>)}</div>
   <button className="primary" type="submit" disabled={busy || !draft.components.length}>{busy?'Saving…':'Save assembly'}</button> <button className="text-button" type="button" disabled={busy} onClick={()=>setDraft(null)}>Cancel</button>
  </form>}
 </section>;
}

// Inline part editing on the assembly page. Removing only moves a part to "Removed"; nothing is deleted.
function PartsEditor({assembly,shown,assets,pick,onPick,move,onOpen,onSaved,onPreview,notify}:{assembly:Assembly;shown:Assembly;assets:Asset[];pick:PartPick|null;onPick:(p:PartPick|null)=>void;move:(p:PartPick,position:number[])=>void;onOpen:(id:string)=>void;onSaved:(a:Assembly)=>void;onPreview:(a:Assembly|null)=>void;notify:Notify}){
 const [query,setQuery]=useState(''),[busy,setBusy]=useState(false);
 const colorTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
 // Recolor the preview instantly while picking; save once the picker settles.
 const setColor=(c:Part,color:string)=>{const next={...assembly,components:assembly.components.map(x=>x.assetId===c.assetId?{...x,color}:x)};onPreview(next);clearTimeout(colorTimer.current);colorTimer.current=setTimeout(()=>save(next,`${name(c.assetId)} color saved.`).finally(()=>onPreview(null)),600);};
 const removed=assembly.removed||[];
 const save=async(next:Assembly,message:string)=>{
  setBusy(true);
  try{const r=await fetch('/api/assemblies/'+assembly.id,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(next)});const body=await r.json();if(!r.ok)throw Error(body.error||'Could not save');onSaved(body);notify(message);}
  catch(e){notify((e as Error).message,failure(()=>save(next,message)));}finally{setBusy(false);}
 };
 const name=(id:string)=>assets.find(a=>a.id===id)?.name||'Missing asset';
 const remove=(c:{assetId:string;quantity:number})=>save({...assembly,components:assembly.components.filter(x=>x.assetId!==c.assetId),removed:[c,...removed.filter(x=>x.assetId!==c.assetId)]},`Removed ${name(c.assetId)}. Restore it under Removed.`);
 const restore=(c:{assetId:string;quantity:number})=>save({...assembly,components:[...assembly.components,c],removed:removed.filter(x=>x.assetId!==c.assetId)},`Restored ${name(c.assetId)}.`);
 const add=(id:string)=>{setQuery('');save({...assembly,components:[...assembly.components,{assetId:id,quantity:1}],removed:removed.filter(x=>x.assetId!==id)},`Added ${name(id)}.`);};
 // Hiding only affects the preview and card picture; the part still counts as a piece.
 const toggleHidden=(c:Part)=>{const {hidden:_,...rest}=c;save({...assembly,components:assembly.components.map(x=>x.assetId===c.assetId?(c.hidden?rest:{...rest,hidden:true}):x)},`${name(c.assetId)} ${c.hidden?'shown':'hidden'} in the preview.`);};
 const setQty=(c:{assetId:string},q:number)=>q>=1&&q<=100&&save({...assembly,components:assembly.components.map(x=>x.assetId===c.assetId?{...x,quantity:q}:x)},'Quantity updated.');
 const used=new Set(assembly.components.map(c=>c.assetId));
 const matches=query.trim()?assets.filter(a=>!used.has(a.id)&&`${a.name} ${a.type}`.toLowerCase().includes(query.toLowerCase())).slice(0,8):[];
 const pill=(id:string)=>`asset-pill ${assets.find(a=>a.id===id)?.status.toLowerCase().replace(/\s+/g,'-')||''}`;
 const picked=pick&&assembly.components.find(c=>c.assetId===pick.assetId);
 if(pick&&picked)return <PartOptions part={picked} shown={shown.components.find(c=>c.assetId===pick.assetId)||picked} asset={assets.find(a=>a.id===pick.assetId)} pick={pick} busy={busy} onPick={onPick} move={move} onOpen={onOpen}
  onColor={color=>setColor(picked,color)} onQty={q=>setQty(picked,q)} onRemove={()=>{onPick(null);remove(picked);}}
  onCopies={(positions,message)=>save({...assembly,components:assembly.components.map(x=>x.assetId===picked.assetId?{...x,positions}:x)},message)}
  onPerOrder={on=>{const {perOrder:_,...rest}=picked;save({...assembly,components:assembly.components.map(x=>x.assetId===picked.assetId?(on?{...rest,perOrder:true}:rest):x)},on?`${name(picked.assetId)} prints with each order.`:`${name(picked.assetId)} comes from bulk prints.`);}}/>;
 return <section className="group-card assembly-parts" aria-busy={busy}>
  <h3>Parts</h3>
  <p className="plate-meta">Click a part, here or in the preview, to position it.</p>
  <div className="asset-pills">
   {assembly.components.map(c=>{const asset=assets.find(a=>a.id===c.assetId);return <div key={c.assetId} className={`part-row${c.hidden?' hidden-part':''}`}>
    <button className="part-name" title={asset?.name||'Missing asset'} disabled={!asset} onClick={()=>onPick({assetId:c.assetId,instance:0})}><span>{asset?.name||'Missing asset'}</span>{(c.positions?.length||0)>1&&<small className="copy-count">×{c.positions!.length}</small>}</button>
    <input type="color" className="part-color" aria-label={`Color of ${name(c.assetId)}`} key={c.color||assets.find(a=>a.id===c.assetId)?.categoryColor||'default'} defaultValue={c.color||assets.find(a=>a.id===c.assetId)?.categoryColor||DEFAULT_PART_COLOR} title={c.color?'Custom color for this assembly':'Category color'} disabled={busy} onChange={e=>setColor(c,e.target.value)}/>
    {c.color&&<button className="text-button reset-color" title="Use the category color" aria-label={`Use category color for ${name(c.assetId)}`} disabled={busy} onClick={()=>{const {color:_,...rest}=c;save({...assembly,components:assembly.components.map(x=>x.assetId===c.assetId?rest:x)},'Using category color.');}}>↺</button>||<span className="reset-color" aria-hidden="true"/>}
    <button className="icon-button part-visibility" aria-label={`${c.hidden?'Show':'Hide'} ${name(c.assetId)} in the preview`} aria-pressed={!!c.hidden} title={c.hidden?'Hidden in the preview: click to show':'Hide in the preview'} disabled={busy} onClick={()=>toggleHidden(c)}>{c.hidden?<EyeOff size={16}/>:<Eye size={16}/>}</button>
    <input aria-label={`Quantity of ${name(c.assetId)}`} type="number" min={1} max={100} value={c.quantity} disabled={busy} onChange={e=>setQty(c,Number(e.target.value))}/>
    <button className="icon-button" aria-label={`Remove ${name(c.assetId)} from assembly`} disabled={busy} onClick={()=>remove(c)}>×</button>
   </div>;})}
   {!assembly.components.length&&<p className="plate-meta">No parts. Add one below or restore a removed part.</p>}
  </div>
  <label className="add-part">Add part<input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search STL name" disabled={busy}/></label>
  {matches.length>0&&<div className="asset-pills">{matches.map(a=><button key={a.id} className="asset-pill" disabled={busy} onClick={()=>add(a.id)}><span>+ {a.name}</span><small>{a.type}</small></button>)}</div>}
  {removed.length>0&&<><h4 className="removed-heading">Removed</h4><div className="asset-pills">{removed.map(c=><div key={c.assetId} className="part-row removed"><button className="asset-pill retired" onClick={()=>onOpen(c.assetId)}><span>{name(c.assetId)} × {c.quantity}</span></button><button className="text-button" disabled={busy} onClick={()=>restore(c)}>Restore</button></div>)}</div></>}
 </section>;
}

// One part's options, in place of the parts list: its copies (display-only duplicates, as mm
// offsets from where its STL sits), moving the selected copy, color, pieces and removal.
function PartOptions({part,shown,asset,pick,busy,onPick,move,onOpen,onColor,onQty,onRemove,onCopies,onPerOrder}:{onPerOrder:(on:boolean)=>void;part:Part;shown:Part;asset?:Asset;pick:PartPick;busy:boolean;onPick:(p:PartPick|null)=>void;move:(p:PartPick,position:number[])=>void;onOpen:(id:string)=>void;onColor:(c:string)=>void;onQty:(q:number)=>void;onRemove:()=>void;onCopies:(p:number[][],message:string)=>void}){
 const [step,setStep]=useState(0.5);
 const copies=shown.positions?.length?shown.positions:[[0,0,0]];
 const index=Math.min(pick.instance,copies.length-1),current=copies[index];
 const name=asset?.name||'Missing asset';
 const addCopy=()=>{const next=[...copies.map(p=>[...p]),[current[0]+10,current[1],current[2],...current.slice(3)]];onCopies(next,`Added a copy of ${name}.`);onPick({assetId:part.assetId,instance:next.length-1});};
 const removeCopy=(i:number)=>{const next=copies.filter((_,k)=>k!==i);onCopies(next.length>1?next:next.length?next:[],`Removed a copy of ${name}.`);onPick({assetId:part.assetId,instance:Math.max(0,Math.min(index,next.length-1))});};
 return <section className="group-card assembly-parts part-options" aria-busy={busy}>
  <button className="text-button" onClick={()=>onPick(null)}>← Parts</button>
  <div className="part-options-head">
   <span className="part-chip" style={chipStyle(asset?.categoryColor)}><span>{name}</span></span>
   <input type="color" className="part-color" aria-label={`Color of ${name}`} key={part.color||asset?.categoryColor||'default'} defaultValue={part.color||asset?.categoryColor||DEFAULT_PART_COLOR} disabled={busy} onChange={e=>onColor(e.target.value)}/>
  </div>
  <h4>Copies</h4>
  <div className="copy-list" role="listbox" aria-label={`Copies of ${name}`}>
   {copies.map((p,i)=><div key={i} className={`copy-row${i===index?' selected':''}`}>
    <button className="text-button" role="option" aria-selected={i===index} onClick={()=>onPick({assetId:part.assetId,instance:i})}>Copy {i+1}<small>{p.slice(0,3).map(n=>n.toFixed(1)).join(', ')} mm{p[3]?` · ${p[3].toFixed(1)}°`:''}{p[4]||p[5]?` · tilt ${(p[4]||0).toFixed(1)}°/${(p[5]||0).toFixed(1)}°`:''}</small></button>
    {copies.length>1&&<button className="icon-button" aria-label={`Remove copy ${i+1}`} disabled={busy} onClick={()=>removeCopy(i)}>×</button>}
   </div>)}
   <button className="text-button" disabled={busy||copies.length>=20} onClick={addCopy}>+ Add copy</button>
  </div>
  <h4>Move copy {index+1}</h4>
  <p className="plate-meta">Drag its arrows in the preview, or nudge it here.</p>
  {['X','Y','Z'].map((axis,i)=><div className="nudge-row" key={axis}>
   <span>{axis}</span>
   <button className="secondary" aria-label={`Move ${axis} down ${step} mm`} onClick={()=>move({assetId:part.assetId,instance:index},current.map((n,k)=>k===i?n-step:n))}>−</button>
   <output>{current[i].toFixed(2)}</output>
   <button className="secondary" aria-label={`Move ${axis} up ${step} mm`} onClick={()=>move({assetId:part.assetId,instance:index},current.map((n,k)=>k===i?n+step:n))}>+</button>
  </div>)}
  <div className="nudge-row">
   <span title="Turn around the vertical axis">⟳</span>
   <button className="secondary" aria-label={`Rotate ${step*10}° clockwise`} onClick={()=>move({assetId:part.assetId,instance:index},[current[0],current[1],current[2],(current[3]||0)-step*10])}>−</button>
   <output>{(current[3]||0).toFixed(1)}°</output>
   <button className="secondary" aria-label={`Rotate ${step*10}° counterclockwise`} onClick={()=>move({assetId:part.assetId,instance:index},[current[0],current[1],current[2],(current[3]||0)+step*10])}>+</button>
  </div>
  {[['Tilt X','Tilt around the X axis',4],['Tilt Y','Tilt around the Y axis',5]].map(([label,title,k])=><div className="nudge-row" key={label as string}>
   <span title={title as string}>{label}</span>
   <button className="secondary" aria-label={`${label} −${step*10}°`} onClick={()=>move({assetId:part.assetId,instance:index},[0,1,2,3,4,5].map(i=>i===k?(current[i]||0)-step*10:(current[i]||0)))}>−</button>
   <output>{(current[k as number]||0).toFixed(1)}°</output>
   <button className="secondary" aria-label={`${label} +${step*10}°`} onClick={()=>move({assetId:part.assetId,instance:index},[0,1,2,3,4,5].map(i=>i===k?(current[i]||0)+step*10:(current[i]||0)))}>+</button>
  </div>)}
  <label className="nudge-step">Step<select value={step} onChange={e=>setStep(Number(e.target.value))}>{[0.1,0.25,0.5,1,5].map(n=><option key={n} value={n}>{n} mm · {n*10}°</option>)}</select></label>
  {asset?.type==='Part'&&<label className="check-row"><input type="checkbox" checked={!!part.perOrder} disabled={busy} onChange={e=>onPerOrder(e.target.checked)}/> Print with each order</label>}
  <label className="part-pieces">Pieces<input aria-label={`Quantity of ${name}`} type="number" min={1} max={100} value={part.quantity} disabled={busy} onChange={e=>onQty(Number(e.target.value))}/></label>
  <div className="part-options-foot">
   {asset&&<button className="text-button" onClick={()=>onOpen(part.assetId)}>Part details</button>}
   <button className="text-button danger" disabled={busy} onClick={onRemove}>Remove from assembly</button>
  </div>
 </section>;
}

// Saves a moved copy: shown at once, saved once you pause.
function mover(assembly:Assembly,onPreview:(a:Assembly|null)=>void,onSaved:(a:Assembly)=>void,notify:Notify){
 let timer:ReturnType<typeof setTimeout>|undefined;
 let latest=assembly;
 return (p:PartPick,position:number[])=>{
  latest={...latest,components:latest.components.map(c=>{if(c.assetId!==p.assetId)return c;const list=(c.positions?.length?c.positions:[[0,0,0]]).map(x=>[...x]);list[p.instance]=mergePlacement(list[p.instance]||[],position);return {...c,positions:list};})};
  const next=latest;onPreview(next);clearTimeout(timer);
  timer=setTimeout(async()=>{
   const r=await fetch('/api/assemblies/'+assembly.id,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(next)});
   const body=await r.json().catch(()=>({}));
   if(!r.ok){notify(body.error||'Could not save position',failure());return;}
   onSaved(body);onPreview(null);
  },700);
 };
}

// The preview: click a part to select it (its options open in the parts panel) and drag its arrows.
function PositionTool({assembly,assets,pick,onPick,move}:{assembly:Assembly;assets:Asset[];pick:PartPick|null;onPick:(p:PartPick|null)=>void;move:(p:PartPick,position:number[])=>void}){
 const parts=assembly.components.flatMap(c=>{const asset=assets.find(a=>a.id===c.assetId);return asset&&!c.hidden?[{asset,color:c.color,positions:c.positions}]:[];});
 return <div className="position-tool">
  <AssemblyPreview parts={parts} editing={{selected:pick,onSelect:onPick,onMove:move}}/>
 </div>;
}

// Chip filled with the part's category color; text flips to white on dark colors.
function chipStyle(color?:string){
 if(!color)return undefined;
 const [r,g,b]=[1,3,5].map(i=>parseInt(color.slice(i,i+2),16));
 return {background:color,color:(0.299*r+0.587*g+0.114*b)>150?'#102d44':'#fff'};
}

// Static image of the assembled parts for list cards; renders once when missing or outdated.
function AssemblySnapshot({assembly,parts,onSaved,onOpen}:{assembly:Assembly;parts:SnapshotPart[];onSaved:(key:string)=>void;onOpen:()=>void}){
 const renderable=parts.some(p=>p.asset.hasStl!==false);
 const key=snapshotKey(parts),ref=useRef<HTMLButtonElement>(null);
 const [phase,setPhase]=useState<"waiting"|"rendering"|"failed"|"ready">("waiting");
 const [attempt,retry]=useState(0);
 const fresh=assembly.thumbKey===key && attempt===0;
 const Shape=assembly.type==="case"?Smartphone:assembly.type==="faceplate"?Layers:Box;
 useEffect(()=>{
  if(fresh || !ref.current || !renderable)return;
  let live=true;
  const io=new IntersectionObserver(([e])=>{
    if(!live||!e.isIntersecting)return;
    io.disconnect();
    setPhase("rendering");
    requestSnapshot(assembly.id,key,parts).then(ok=>{
      if(!live)return;
      setPhase(ok?"ready":"failed");
      if(ok)onSaved(key);
    });
  },{rootMargin:"300px"});
  io.observe(ref.current);return()=>{live=false;io.disconnect()};
 },[key,fresh,attempt]);
 return <><button ref={ref} className="assembly-snapshot" onClick={onOpen} aria-label={`Open ${assembly.name}`}>
  {(fresh || phase==="ready") && phase!=="failed"?<img src={`/api/assemblies/${assembly.id}/thumb?k=${key}&retry=${attempt}`} alt="" loading="lazy" onError={()=>setPhase("failed")}/>:<span><Shape size={26} aria-hidden="true"/><br/>{!renderable?"No STL preview":phase==="failed"?"Preview unavailable":phase==="waiting"?"Waiting for preview":"Rendering preview…"}</span>}
 </button>
 {phase==="failed" && renderable && <button className="text-button" onClick={()=>{setPhase("waiting");retry(n=>n+1)}}>Regenerate preview</button>}</>;
}

// Assembly cards in your order: square snapshot, name, and parts tucked in a disclosure.
// Arrange mode: drag a card onto another, or use the arrow buttons (works on touch too).
function AssemblyGrid({items,search,assets,arranging,onReorder,onOpenAssembly,onOpenAsset,onEdit,onThumb}:{items:Assembly[];search:string;assets:Asset[];arranging:boolean;onReorder:(ids:string[])=>void;onOpenAssembly:(id:string)=>void;onOpenAsset:(id:string)=>void;onEdit:(a:Assembly)=>void;onThumb:(id:string,key:string)=>void}){
 const costs=useAssemblyCosts(JSON.stringify(items.map(a=>[a.id,a.components])));
 const [dragging,setDragging]=useState<string|null>(null),[over,setOver]=useState<string|null>(null);
 const shown=items.filter(a=>`${a.name} ${a.sku} ${a.type}`.toLowerCase().includes(search.toLowerCase()));
 const ids=items.map(a=>a.id);
 const move=(id:string,to:number)=>{const next=ids.filter(x=>x!==id);next.splice(Math.max(0,Math.min(to,next.length)),0,id);onReorder(next);};
 return <div className={`assembly-grid${arranging?' arranging':''}`}>{shown.map(a=>{
  const i=ids.indexOf(a.id);
  const parts=a.components.flatMap(c=>{const asset=assets.find(x=>x.id===c.assetId);return asset&&!c.hidden?[{asset,color:c.color,positions:c.positions}]:[];});
  return <section key={a.id} className={`assembly-tile${dragging===a.id?' dragging':''}${over===a.id&&dragging!==a.id?' drop-target':''}`}
   draggable={arranging} onDragStart={e=>{setDragging(a.id);e.dataTransfer.effectAllowed='move';}} onDragEnd={()=>{setDragging(null);setOver(null);}}
   onDragOver={e=>{if(!dragging)return;e.preventDefault();setOver(a.id);}} onDrop={e=>{e.preventDefault();if(dragging&&dragging!==a.id)move(dragging,ids.indexOf(a.id));setDragging(null);setOver(null);}}>
   <AssemblySnapshot key={snapshotKey(parts)} assembly={a} parts={parts} onSaved={key=>onThumb(a.id,key)} onOpen={()=>!arranging&&onOpenAssembly(a.id)}/>
   <h3><a href={`/library/assemblies/${a.id}`} onClick={e=>{e.preventDefault();if(!arranging)onOpenAssembly(a.id);}}>{a.name}</a></h3>
   <p>{a.type}{a.sku?` · ${a.sku}`:''}{costs[a.id]?<span className="tile-cost"> · {costLabel(costs[a.id].total,costs[a.id].complete)}</span>:null}</p>
   {arranging?<div className="arrange-buttons">
    <button className="secondary" aria-label={`Move ${a.name} earlier`} disabled={i===0} onClick={()=>move(a.id,i-1)}>←</button>
    <button className="secondary" aria-label={`Move ${a.name} later`} disabled={i===ids.length-1} onClick={()=>move(a.id,i+1)}>→</button>
   </div>:<details className="tile-parts">
    <summary>Parts <span>{a.components.reduce((n,c)=>n+c.quantity,0)}</span></summary>
    <ul className="assembly-part-list">{a.components.map(c=>{const asset=assets.find(x=>x.id===c.assetId);const available=!!asset?.hasStl;return <li key={c.assetId}><button disabled={!asset} onClick={()=>onOpenAsset(c.assetId)} title={available ? 'STL available to slice' : 'STL missing — upload a file to slice this part'}><span className="assembly-part-swatch" style={{background:c.color || asset?.categoryColor || DEFAULT_PART_COLOR}} /><span className="assembly-part-name">{asset?.name || 'Missing asset'}</span>{c.quantity>1&&<small>×{c.quantity}</small>}<span className={`assembly-part-file ${available?'available':'missing'}`} aria-label={available?'STL available to slice':'STL missing'}>{available?<FileCheck2 size={15}/>:<FileX2 size={15}/>}</span></button></li>;})}</ul>
    <button className="text-button" onClick={()=>onEdit(a)}>Edit assembly</button>
   </details>}
  </section>;})}</div>;
}
