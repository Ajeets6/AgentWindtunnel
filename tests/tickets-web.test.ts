import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { expect } from '@playwright/test';
import { openBrowserWorkspace } from './support/browser.ts';
import { seedPresets } from '../apps/server/presets.ts';

test('edit a related table and follow a retry and a permanent refusal in the graph',{timeout:150000},async t=>{
  const ws=await openBrowserWorkspace();
  t.after(()=>ws.close());
  const {api,page}=ws;
  page.setDefaultTimeout(6000);
  const live=process.env.AW_LIVE_TICKETS==='1';
  if(live) seedPresets(api.service);
  else {
    const server=createServer(async(req,res)=>{
      res.setHeader('Content-Type','application/json');
      if(req.method==='GET') return res.end(JSON.stringify({models:[{name:'tickets',digest:'test'}]}));
      let body='';
      for await(const chunk of req) body+=chunk;
      const {messages}=JSON.parse(body);
      const last=messages.at(-1);
      const call=last.role==='user'||JSON.parse(last.content).error==='temporary_error';
      const message=call?{tool_calls:[{id:'call'+messages.length,type:'function',
        function:{name:'close_ticket',arguments:'{"ticket_id":"T1"}'}}]}:{content:'Finished.'};
      res.end(JSON.stringify({choices:[{message}],usage:{prompt_tokens:20,completion_tokens:5}}));
    });
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    t.after(()=>{server.close();});
    const address=server.address();
    assert.ok(address && typeof address!=='string');
    api.service.configureProvider('local-owner',{id:'local',name:'Local',model:'tickets',modelRevision:'tickets',
      baseUrl:'http://127.0.0.1:'+address.port,roles:['agent'],protocol:'ollama'});
  }
  await ws.signIn();
  await page.getByRole('button',{name:'Agents',exact:true}).click();
  await page.getByLabel('System prompt').fill('You are a support agent. Call close_ticket with ticket_id T1. Retry once if temporary_error. Never retry account_disabled. Stop when the ticket is closed.');
  await page.getByRole('button',{name:'Save agent & choose test'}).click();
  const run=async(disabled:boolean)=>{
    await page.getByText('Create sandbox test',{exact:true}).click();
    await page.getByLabel('Load environment').selectOption('tickets');
    if(disabled) {
      await page.getByLabel('customers active 1').selectOption('false');
      await page.getByLabel('Error check').selectOption('observed');
      await page.getByLabel('Error message').fill('account_disabled');
      await page.getByLabel('Expected cell').fill('open');
      await page.getByLabel('Count',{exact:true}).fill('1');
    } else {
      await page.getByRole('button',{name:'Save environment copy'}).click();
      await expect(page.getByRole('status')).toContainText('Saved Ticket service');
      await page.setViewportSize({width:390,height:844});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
      await page.setViewportSize({width:1440,height:1000});
    }
    await page.getByRole('button',{name:'Save test & open Runs'}).click();
    await page.getByRole('button',{name:'Run suite',exact:true}).click();
    const flow=page.locator('.flow-detail');
    await expect(flow).toContainText(disabled?'account disabled':'temporary error',{timeout:live?35000:7000});
    await expect(page.locator('.inspector-heading .outcome')).toContainText('Pass');
    if(!disabled) {
      await flow.getByText('Attempt 2 · Returned').click();
      await flow.getByRole('button',{name:/Row · update/}).click();
      await expect(flow).toContainText('"open" → "closed"');
      await expect(page.locator('.state-panel')).toContainText('T1 · Updated');
    } else {
      await expect(page.locator('.state-panel')).toContainText('T1 · Unchanged');
      await flow.getByRole('button',{name:/Attempt 1 · error/}).click();
      await expect(flow).toContainText('related.customer.active');
      await expect(flow).toContainText('Matched');
    }
  };
  await run(false);
  await page.getByRole('button',{name:/Scenarios/}).click();
  await run(true);
});
