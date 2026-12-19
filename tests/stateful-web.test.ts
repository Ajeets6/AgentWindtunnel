import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { expect } from '@playwright/test';
import { openBrowserWorkspace } from './support/browser.ts';
import { seedPresets } from '../apps/server/presets.ts';

test('build, save and inspect an inventory environment in the browser', {timeout:150000}, async t=>{
  const workspace=await openBrowserWorkspace();
  const {api,page}=workspace;
  page.setDefaultTimeout(4000);
  page.on('pageerror',e=>console.error(e.message));
  t.after(()=>workspace.close());
  const live=process.env.AW_LIVE_INVENTORY==='1';
  const results:unknown[]=[];
  if (live) seedPresets(api.service);
  else {
    const server=createServer(async (req,res)=>{
      res.setHeader('Content-Type','application/json');
      if(req.method==='GET') return res.end(JSON.stringify({models:[{name:'inventory',digest:'test'}]}));
      let body='';
      for await(const chunk of req) body+=chunk;
      const {messages}=JSON.parse(body);
      const calls=messages.filter((m:{role:string})=>m.role==='tool');
      if(calls.length) results.push(JSON.parse(calls.at(-1).content));
      const reserve=calls.length===1;
      const message=calls.length===3?{content:'Four left.'}:{tool_calls:[{id:'call'+calls.length,type:'function',
        function:{name:reserve?'reserve_one':'check_stock',arguments:reserve?'{"customer":"Mira"}':'{}'}}]};
      res.end(JSON.stringify({choices:[{message}],usage:{prompt_tokens:20,completion_tokens:5}}));
    });
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    t.after(()=>{server.close();});
    const address=server.address();
    assert.ok(address && typeof address!=='string');
    api.service.configureProvider('local-owner',{id:'local',name:'Local',model:'inventory',modelRevision:'inventory',
      baseUrl:'http://127.0.0.1:'+address.port,roles:['agent'],protocol:'ollama'});
  }
  await workspace.signIn();
  await page.getByRole('button',{name:'Agents',exact:true}).click();
  await page.getByLabel('System prompt').fill('You manage inventory. Call check_stock first. Then call reserve_one once for the named customer. Then call check_stock again. Finally answer with the remaining stock.');
  await page.getByRole('button',{name:'Save agent & choose test'}).click();
  await page.getByText('Create sandbox test',{exact:true}).click();
  await page.getByLabel('Load environment').selectOption('inventory');
  await page.getByLabel('Environment name').fill('Warehouse');
  await page.getByRole('button',{name:'Save environment copy'}).click();
  await expect(page.getByRole('status')).toContainText('Saved Warehouse');
  await page.getByLabel('Initial value').first().fill('6');
  await page.getByRole('button',{name:'Save test & open Runs'}).click();
  await page.getByRole('button',{name:'Run suite',exact:true}).click();
  await expect(page.locator('.flow-detail')).toContainText('Final stock = "4"',{timeout:live?120000:8000});
  await expect(page.locator('.flow-detail')).toContainText('6 → 5');
  await expect(page.locator('.state-values').first()).toContainText('"6" → "5"');
  await page.locator('.flow-detail button').filter({hasText:'Read'}).last().click();
  await expect(page.locator('.flow-detail')).toContainText('Read into tool result');
  if(!live) assert.deepEqual(results,[
    {result:'Inventory',values:{stock:'6',reserved_for:''}}, {result:'Reservation saved.'},
    {result:'Inventory',values:{stock:'5',reserved_for:'Mira'}},
  ]);
  await page.reload();
  await expect(page.locator('.flow-detail')).toContainText('6 → 5');
  await page.getByRole('button',{name:/Scenarios/}).click();
  await page.getByText('Create sandbox test',{exact:true}).click();
  await page.getByLabel('Load environment').selectOption({label:'Warehouse · #1'});
  await expect(page.getByLabel('Initial value').first()).toHaveValue('5');
  await page.setViewportSize({width:390,height:844});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
});
