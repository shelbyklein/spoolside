import {test,expect} from '@playwright/test';
test('assemblies save quantities across reload; sleeve and missing-design filters stay separate from status',async({page})=>{
 const assets=[{id:'11111111-1111-4111-8111-111111111111',name:'DS Sleeve',type:'Sleeve',status:'Stale',fit:{style:'DS',size:'Standard',phone:'',piece:'Sleeve'},designFile:null,source:'sleeves/ds.stl',generation:3,note:'',dims:[1,2,3],triangles:1,bytes:134,updated:''},{id:'22222222-2222-4222-8222-222222222222',name:'DS Top',type:'Faceplate',status:'Up to date',fit:{style:'DS',phone:'',size:'Standard',piece:'Top'},designFile:{id:'design',name:'DS.c4d',source:'DS.c4d'},source:'faceplate/ds.stl',generation:3,note:'',dims:[1,2,3],triangles:1,bytes:134,updated:''}];
 let assemblies:any[]=[];
 await page.route('**/api/**',async route=>{
 const pathname=new URL(route.request().url()).pathname;
 if(pathname==='/api/assets')return route.fulfill({json:assets});
 if(pathname==='/api/designfiles')return route.fulfill({json:[]});
 if(pathname.startsWith('/api/assemblies/')&&route.request().method()==='PUT'){const body={...route.request().postDataJSON(),id:pathname.split('/').pop()};assemblies=assemblies.map(x=>x.id===body.id?body:x);return route.fulfill({json:body});}
 if(pathname==='/api/assemblies'){if(route.request().method()==='POST'){assemblies.push({...route.request().postDataJSON(),id:'33333333-3333-4333-8333-333333333333'});return route.fulfill({json:assemblies[0]});}return route.fulfill({json:assemblies});}
 return route.fulfill({json:{}});
 });
 await page.goto('/library');await page.getByRole('tab',{name:'Sleeves',exact:true}).click();await expect(page.getByRole('button',{name:/^DS Sleeve, Stale/})).toBeVisible();
 await page.getByLabel('Filter status').selectOption('Missing design');await expect(page.getByRole('img',{name:'Missing design file'}).first()).toBeVisible();
 await page.getByRole('tab',{name:'Assemblies',exact:true}).click();await expect(page).toHaveURL(/\/library\/assemblies$/);
 await page.getByRole('button',{name:'Add assembly'}).click();const form=page.locator('.assembly-editor');await form.getByLabel('Name',{exact:true}).fill('DS package');await form.getByLabel('SKU (optional)',{exact:true}).fill('DS');
 await form.getByRole('button',{name:'DS Top Faceplate'}).click();await form.getByLabel('Quantity',{exact:true}).fill('2');await form.getByRole('button',{name:'Save assembly'}).click();
 await expect(page.getByRole('heading',{name:'DS package',exact:true})).toBeVisible();expect(assemblies[0].components[0].quantity).toBe(2);
 await page.reload();await expect(page.getByRole('heading',{name:'DS package',exact:true})).toBeVisible();await expect(page.getByRole('button',{name:/DS Top.*×2/})).toBeHidden();await page.locator('.assembly-tile').filter({hasText:'DS package'}).locator('summary',{hasText:'Parts'}).click();await expect(page.getByRole('button',{name:/DS Top.*×2/})).toBeVisible();await expect(page.locator('.assembly-part-list')).toBeVisible();await expect(page.locator('.assembly-part-file')).toHaveAttribute('aria-label',/STL (available to slice|missing)/);await page.screenshot({path:'handoff/spoolside-assembly-part-files.png'});
 await page.getByRole('link',{name:'DS package',exact:true}).click();await expect(page).toHaveURL(/\/library\/assemblies\/33333333-3333-4333-8333-333333333333$/);
 await expect(page.getByRole('heading',{name:'DS package',exact:true})).toBeVisible();await expect(page.locator('.assembly-parts').getByLabel('Quantity of DS Top')).toHaveValue('2');
 const parts=page.locator('.assembly-parts');
 await parts.getByRole('button',{name:'Remove DS Top from assembly'}).click();
 await expect(parts.locator('.part-row.removed')).toContainText('DS Top × 2');
 await page.reload();
 await expect(page.locator('.assembly-parts .part-row.removed')).toContainText('DS Top × 2');
 await page.locator('.assembly-parts').getByRole('button',{name:'Restore'}).click();
 await expect(page.locator('.assembly-parts').getByLabel('Quantity of DS Top')).toHaveValue('2');
 await expect(page.locator('.assembly-parts .part-row.removed')).toHaveCount(0);await expect(page.locator('.assembly-detail-columns')).toBeVisible();
 await page.reload();await expect(page.getByRole('heading',{name:'DS package',exact:true})).toBeVisible();await page.getByRole('button',{name:'← Assemblies',exact:true}).click();await expect(page).toHaveURL(/\/library\/assemblies$/);await page.goBack();await expect(page.getByRole('heading',{name:'DS package',exact:true})).toBeVisible();
});

test('sliced prints are a library section with editable per-plate asset coverage',async({page})=>{
 const asset={id:'case-13',name:'iPhone 13 Case',type:'Case',generation:3,status:'Up to date',hasStl:true,fit:{phone:'iPhone 13',style:'',size:'',piece:''}};
 const extra=[...Array.from({length:14},(_,i)=>({...asset,id:'c'+i,name:'Test Case '+i})),{...asset,id:'ds-top',name:'DS – Top',type:'Faceplate',fit:{phone:'',style:'DS',size:'Standard',piece:'Top'}}];
 let file={id:'slice',name:'13 plate',plates:[{index:1,minutes:60,grams:20,filaments:[],coverage:[] as any[]}],size:100,created:'',preferredPrinter:'idle'};
 await page.route('**/api/**',async route=>{
 const url=new URL(route.request().url()).pathname;
 if(url==='/api/workspace')return route.fulfill({json:{machines:[{id:'idle',name:'Membrane',connected:true,stale:false,rawState:'IDLE',state:'Ready',trays:[],external:{type:'TPU',color:'#000000'}}]}});
 if(url==='/api/printers/idle/print') { const body=route.request().postDataJSON();expect(body.fileId).toBe('slice');expect(body.bedClear).toBe(false);return route.fulfill({json:{ok:true}}); }
 if(url==='/api/assets')return route.fulfill({json:[asset,...extra]});
 if(url==='/api/library')return route.fulfill({json:[file]});
 if(url==='/api/library/slice'){
 const body=route.request().postDataJSON();
 if(body.quantities){ expect(body.printer).toBe("idle"); file={...file,name:body.name,plates:[{...file.plates[0],quantity:body.quantities[0].quantity}] as any};return route.fulfill({json:file}); }
 expect(body.plate).toBe(1);expect(body.assetIds).toEqual(['case-13']);
 file={...file,plates:[{...file.plates[0],coverage:[{assetId:'case-13',hash:'current'}]}]};return route.fulfill({json:file});
 }
 return route.fulfill({json:[]});
 });
 await page.goto('/library/sliced');await expect(page.getByRole('tab',{name:'Sliced prints'})).toHaveAttribute('aria-selected','true');
 await page.getByRole('button',{name:'Link asset'}).click();
 const dialog=page.getByRole('dialog');await expect(dialog.getByRole('button',{name:'DS – Top',exact:true})).toBeVisible();
 await dialog.getByRole('button',{name:/^Faceplates/}).click();await expect(dialog.locator('.plate-options button')).toHaveText(['DS – Top']);
 await dialog.getByRole('button',{name:/^Cases/}).click();await page.getByRole('button',{name:'iPhone 13 Case',exact:true}).click();await page.getByRole('button',{name:'Save plate assets'}).click();
 await expect(page.locator('.plate-assets .part-chip')).toHaveText('iPhone 13 Case');await page.reload();await expect(page.locator('.plate-assets .part-chip')).toHaveText('iPhone 13 Case');
 await page.locator('.sliced-card').hover();
 await page.locator('.sliced-card').screenshot({path:'handoff/spoolside-sliced-card-icons.png'});
 await page.locator('.file-options summary').first().click();await page.getByRole('button',{name:'Edit print details for 13 plate'}).click();
 const details=page.getByRole('dialog',{name:'Print details for 13 plate'});
 await details.getByLabel('Print name').fill('Touch pins');
 await details.getByLabel('Pieces per print').fill('144');
 await details.getByLabel('Default printer',{exact:true}).selectOption('idle');
 await page.screenshot({path:'handoff/spoolside-print-details-editor.png',fullPage:true});
 await details.getByRole('button',{name:'Save print details'}).click();
 await expect(page.locator('.sliced-body > strong')).toHaveText('Touch pins');
 await expect(page.locator('.sliced-body > small')).toContainText('144 pieces');
 await page.reload();await expect(page.locator('.sliced-body > small')).toContainText('144 pieces');
 await page.getByRole('button',{name:'Print',exact:true}).click();
 const print=page.getByRole('dialog',{name:'Print Touch pins'});
 await expect(print.getByLabel('Printer')).toHaveValue('idle');
 await expect(print.getByLabel('Build plate is clear')).toHaveCount(0);
 await page.screenshot({path:'handoff/spoolside-card-print-dialog.png',fullPage:true});
 await print.getByRole('button',{name:'Start print',exact:true}).click();
 await expect(print).toHaveCount(0);
 file={...file,preferredPrinter:'busy'};
 await page.reload(); await page.getByRole('button',{name:'Print',exact:true}).click();
 await expect(page.getByRole('dialog')).toContainText('is busy or offline');
 await expect(page.getByRole('dialog').getByLabel('Printer',{exact:true})).toHaveValue('');
 await expect(page.getByRole('dialog').getByRole('button',{name:'Start print',exact:true})).toHaveCount(0);
 await page.getByRole('dialog').getByRole('button',{name:'Close',exact:true}).click();

});

test('library print slot mapping initializes after async plates load and accepts slot changes',async({page})=>{
 await page.route('**/api/**',async r=>{const path=new URL(r.request().url()).pathname;
 if(path==='/api/library'){await new Promise(resolve=>setTimeout(resolve,100));return r.fulfill({json:[{id:'slice',name:'Handheld Plus',created:'',plates:[{index:1,minutes:73,grams:28,filaments:[{id:1,type:'TPU-AMS',color:'#ff0000'}]}]}]});}
 if(path==='/api/workspace')return r.fulfill({json:{machines:[{id:'p1',name:'AMS 3',connected:true,rawState:'IDLE',trays:[{slot:0,type:'TPU-AMS',color:'#ff0000'},{slot:1,type:'TPU-AMS',color:'#000000'}]}]}});
 return r.fulfill({json:[]});});
 await page.goto('/library/sliced');await page.getByRole('button',{name:'Print',exact:true}).click();const d=page.getByRole('dialog',{name:'Print Handheld Plus'}),slot=d.getByRole('radio',{name:/Slot 2/});
 await expect(d.getByRole('radio',{name:/Slot 1/})).toBeChecked();await slot.check();await expect(slot).toBeChecked();await expect(d.getByRole('button',{name:'Start print',exact:true})).toBeEnabled();
});

test('an asset can upload its sliced print, which is linked to it automatically',async({page})=>{
 const asset={id:'case-16pm',name:'iPhone 16 Pro Max Case',type:'Case',category:'',status:'Stale',hasStl:true,generation:3,fit:{phone:'iPhone 16 Pro Max',style:'',size:'',piece:''},designFile:null,source:'Cases/16/iPhone 16 Pro Max Case.stl',note:'',dims:[86.5,168.8,13.6],triangles:30348,bytes:1,updated:new Date().toISOString()};
 let files:any[]=[];const patches:any[]=[];
 await page.route('**/api/**',async route=>{
  const url=new URL(route.request().url()),m=route.request().method();
  if(url.pathname==='/api/assets')return route.fulfill({json:[asset]});
  if(url.pathname==='/api/library'&&m==='POST'){const f={id:'f16',name:'iPhone 16 Pro Max Case',size:1,created:'',scope:'playcase',plates:[{index:1,minutes:85,grams:38,filaments:[],coverage:[]}]};files=[f];return route.fulfill({json:[f]});}
  if(url.pathname==='/api/library')return route.fulfill({json:files});
  if(url.pathname==='/api/library/f16'&&m==='PATCH'){const b=route.request().postDataJSON();patches.push(b);files=[{...files[0],plates:[{...files[0].plates[0],coverage:b.assetIds.map((assetId:string)=>({assetId,hash:'h'}))}]}];return route.fulfill({json:files[0]});}
  return route.fulfill({json:[]});
 });
 await page.goto('/library');await page.getByRole('tab',{name:'Cases',exact:true}).click();
 await page.getByRole('button',{name:/^iPhone 16 Pro Max Case/}).first().click();
 const panel=page.getByRole('dialog',{name:'iPhone 16 Pro Max Case'}),slices=panel.getByRole('region',{name:'Sliced prints'});
 await expect(slices).toContainText('No sliced print linked yet.');
 await slices.locator('input[type=file]').setInputFiles({name:'iPhone 16 Pro Max Case.gcode.3mf',mimeType:'application/octet-stream',buffer:Buffer.from('PK')});
 await expect(slices).toContainText('1h 25m · 38 g');
 expect(patches).toEqual([{plate:1,assetIds:['case-16pm']}]);
});

test('tapping a sliced print thumbnail opens its plate in 3D',async({page})=>{
 const file={id:'f1',name:'iPhone 16 Pro Phone Case',size:1,created:'',scope:'playcase',plates:[{index:11,minutes:64,grams:30.59,filaments:[{id:1,type:'TPU-AMS',color:'#ED0000'}],coverage:[]}]};
 const path=new Int16Array([0,0,20, 1000,0,20, 1000,1000,20, -32768,-32768,-32768, 0,0,40, 1000,1000,40]);
 let asked='';
 await page.route('**/api/**',async route=>{
  const url=new URL(route.request().url());
  if(url.pathname==='/api/library')return route.fulfill({json:[file]});
  if(url.pathname.endsWith('/toolpath')){asked=url.pathname;return route.fulfill({contentType:'application/octet-stream',body:Buffer.from(path.buffer)});}
  return route.fulfill({json:[]});
 });
 await page.goto('/library/sliced');
 await page.getByRole('button',{name:'View iPhone 16 Pro Phone Case in 3D'}).click();
 const viewer=page.getByRole('dialog',{name:'iPhone 16 Pro Phone Case in 3D'});
 await expect(viewer.getByLabel('Print progress')).toBeVisible();
 expect(asked).toBe('/api/library/f1/plates/11/toolpath');
 await expect(viewer.locator('canvas')).toHaveCount(1);
 await expect(viewer.getByRole('tab',{name:'Model'})).toBeDisabled();
 await page.keyboard.press('Escape');
 await expect(viewer).toHaveCount(0);
});

test('the All view separates cases and phone models into labeled sections',async({page})=>{
 const base={status:'Up to date',hasStl:true,generation:3,designFile:null,source:'x',note:'',dims:[1,1,1],triangles:1,bytes:1,updated:''};
 const assets=[{...base,id:'c12',name:'iPhone 12 Case',type:'Case',fit:{phone:'iPhone 12',style:'',size:'',piece:''}},{...base,id:'p12',name:'iPhone 12',type:'Phone',hasStl:false,fit:{phone:'iPhone 12',style:'',size:'',piece:''}},{...base,id:'ds',name:'DS – Top',type:'Faceplate',fit:{phone:'',style:'DS',size:'Standard',piece:'Top'}}];
 await page.route('**/api/**',route=>route.fulfill({json:new URL(route.request().url()).pathname==='/api/assets'?assets:[]}));
 await page.goto('/library');
 const cases=page.getByRole('region',{name:'Cases'}),phones=page.getByRole('region',{name:'Phones'});
 await expect(cases.getByRole('heading',{name:'Cases'})).toBeVisible();
 await expect(phones.getByRole('heading',{name:/Phones/})).toContainText('not printed');
 await expect(cases).toContainText('iPhone 12');
 await expect(phones).toContainText('iPhone 12');
 const order=await page.locator('.asset-section-title').allTextContents();
 expect(order.map(t=>t.split(/(?=3D)/)[0])).toEqual(['Cases','Faceplates','Phones']);
 await page.screenshot({path:'handoff/spoolside-library-sections.png',fullPage:true});
});

test('Library sections sit inside the PlayCase menu and under Library in the sidebar', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route('**/api/**', (route) => route.fulfill({ json: /\/api\/(assets|categories|designfiles|assemblies|library)$/.test(route.request().url()) ? [] : {} }));
  await page.goto('/library/sliced');
  const menu = page.getByLabel('PlayCase sections');
  await expect(menu.getByRole('tab', { name: 'Sliced prints' })).toHaveAttribute('aria-selected', 'true');
  await menu.getByRole('tab', { name: 'Assemblies' }).click();
  await expect(page).toHaveURL(/\/library\/assemblies$/);
  const sidebar = page.locator('.library-subnav');
  await expect(sidebar.getByRole('button', { name: 'Assemblies' })).toHaveClass(/selected/);
  await sidebar.getByRole('button', { name: 'Sliced prints' }).click();
  await expect(page).toHaveURL(/\/library\/sliced$/);
  await expect(menu.getByRole('tab', { name: 'Sliced prints' })).toHaveAttribute('aria-selected', 'true');
  await page.goBack();
  await expect(menu.getByRole('tab', { name: 'Assemblies' })).toHaveAttribute('aria-selected', 'true');
  await menu.getByRole('button', { name: 'Orders' }).click();
  await expect(page.locator('.library-subnav')).toHaveCount(0);
  await expect(menu.getByRole('tab', { name: 'Assets' })).toHaveCount(0);
  // Inventory was removed: PlayCase is Orders and Library, and old links land on Orders.
  await expect(menu.getByRole('button', { name: 'Inventory' })).toHaveCount(0);
  // An old /inventory link opens Orders (the app rewrites the address).
  await page.evaluate(() => { history.pushState(null, '', '/inventory'); dispatchEvent(new PopStateEvent('popstate')); });
  await expect(page).toHaveURL(/\/orders$/);
});
