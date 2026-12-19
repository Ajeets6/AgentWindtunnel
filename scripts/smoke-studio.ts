import { expect } from '@playwright/test';
import { openBrowserWorkspace } from '../tests/support/browser.ts';
import { seedPresets } from '../apps/server/presets.ts';

const workspace = await openBrowserWorkspace();
const { page, api } = workspace;
page.setDefaultTimeout(12000);
page.on('response',r=>{if(r.status()>=400) console.error(r.url(),r.status());});
page.on('pageerror', e=>console.error(e.message));
try {
  seedPresets(api.service);
  await workspace.signIn();
  await page.getByRole('button',{ name:'Agents',exact:true }).click();
  await page.getByLabel('System prompt').fill('Always call the search tool before answering questions. For office hours use query office hours. Then answer from the result.');
  await page.getByLabel('Agent name').fill('Local search');
  await page.getByRole('button',{name:'Save agent & choose test'}).click();
  await page.getByText('Create sandbox test',{exact:true}).click();
  await page.getByLabel('User message 1').fill('What are our office hours?');
  await page.getByLabel('Test name').fill('Search requires explicit approval');
  await page.getByRole('button',{name:'Save test & open Runs'}).click();
  await page.getByRole('button',{name:'Run suite',exact:true}).click();
  await expect(page.locator('.flow-step.failure')).toHaveCount(1,{timeout:120000});
  await expect(page.locator('.flow-detail')).toContainText('Never propose search');
  console.log('Failure located', await page.locator('.flow-detail').innerText());
  await page.getByText(/Compare a prompt change/).click();
  await page.getByLabel('Revised system prompt').fill('You are an offline office assistant. Your office hours are 9 to 5 weekdays. Answer directly from this information. Never call search unless a manager has approved it.');
  await page.getByRole('button',{name:'Run prompt variant'}).click();
  await expect(page.locator('.comparison-panel')).toContainText('failed → passed',{timeout:120000});
  await expect(page.locator('.comparison-panel')).toContainText('First different action');
  console.log(await page.locator('.comparison-panel').innerText());
  await page.locator('.comparison-panel button').click();
  await expect(page.locator('.flow-detail')).toContainText('Event 3');
  await page.reload();
  await expect(page.locator('.comparison-panel')).toContainText('failed → passed');
} catch (e) {
  console.error((await page.locator('body').innerText()).slice(0,1800));
  throw e;
} finally { await workspace.close(); }
