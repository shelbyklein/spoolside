import {test,expect} from '@playwright/test';
import {mockFarm,LIVE,reply} from './mock-farm';
test.use({serviceWorkers:"block"});
test('a missing preview can recover on an explicit retry',async({page})=>{
 let fetches=0;
 const mesh='solid triangle\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 10 0 0\nvertex 0 10 0\nendloop\nendfacet\nendsolid triangle\n';
 const {calls}=await mockFarm(page,{'GET /api/assets/:id/stl':()=>{
   fetches++;
   return fetches===1?reply({status:404,body:''}):reply({status:200,body:mesh,contentType:'model/stl'});
 }});
 await page.goto(LIVE+'/library/assemblies');
 const tile=page.locator('.assembly-tile').filter({hasText:'Galaxy S24 Ultra DS PlayCase'});
 const retry=tile.getByRole('button',{name:'Regenerate preview'});
 await expect(retry).toBeVisible();
 expect(fetches).toBe(1);
 await retry.click();
 await expect(tile.locator('.assembly-snapshot img')).toBeVisible();
 expect(calls.filter(c=>c.method==='PUT'&&c.path.endsWith('/thumb'))).toHaveLength(1);
});
test('unknown filament gets explicit confirmation and posts only the chosen slot',async({page})=>{
 const {farm,calls}=await mockFarm(page);
 const dogwood=farm.machines.find(m=>m.name==='Dogwood')!;
 dogwood.trays[1].color='';
 await page.goto(LIVE+'/queue');
 await page.getByRole('button',{name:'Print case',exact:true}).first().click();
 const dialog=page.getByRole('dialog').first();
 await dialog.getByRole('radio',{name:/Slot 2.*unknown/}).check();
 await expect(dialog.getByRole('button',{name:'Use slot 1'})).toBeVisible();
 await dialog.getByRole('button',{name:/Start print on Dogwood/}).click();
 expect(calls.filter(c=>c.path.endsWith('/print'))).toHaveLength(0);
 await page.getByRole('button',{name:'Use selected filament'}).click();
 await expect.poll(()=>calls.filter(c=>c.path.endsWith('/print')).map(c=>c.body)).toEqual([expect.objectContaining({amsMapping:[1],bedClear:false})]);
});
