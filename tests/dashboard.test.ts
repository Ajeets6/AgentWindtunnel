import test from 'node:test';
import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { openBrowserWorkspace } from './support/browser.ts';

test('first-time visitor can find a test, understand a result and revisit a run', async t=>{
  const workspace=await openBrowserWorkspace();
  t.after(()=>workspace.close());
  const {page}=workspace;
  await mkdir('data/qa',{recursive:true});
  await workspace.signIn();
  await page.getByRole('button',{name:'Quick guide'}).click();
  await expect(page.getByRole('dialog')).toContainText('Choose an agent');
  await page.keyboard.press('Escape');
  await page.getByLabel('Find a test').fill('RF-031');
  await page.getByLabel('Find a test').press('Enter');
  await expect(page.locator('.scenario-card')).toHaveCount(1);
  await page.getByRole('button',{name:'Run case →'}).click();
  await expect(page.locator('.results-section .outcome.completed')).toBeVisible();
  await page.evaluate(()=>window.scrollTo(0,0));
  await page.screenshot({path:'data/qa/dashboard.png'});
  await page.getByRole('button',{name:/Needs review.*View results/}).click();
  await expect(page.locator('.results-table tbody tr')).toHaveCount(1);
  await expect(page.locator('.check-summary')).toContainText('Check the reply');
  for(const width of [1440,1024,768,390]) {
    await page.setViewportSize({width,height:900});
    const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth);
    assert.equal(overflow,false,'page overflow at '+width);
    for(const css of ['.results-table th','.scenario-link strong','.inspector-heading .muted','.check-summary','.outcome']) {
      const size=await page.locator(css).first().evaluate(el=>parseFloat(getComputedStyle(el).fontSize));
      assert.ok(size>=14,css+' too small at '+width);
      const contrast=await page.locator(css).first().evaluate(el=>{
        function luminance(rgb:string) {
          const channels=rgb.match(/[\d.]+/g)!.slice(0,3).map(Number).map(v=>v/255)
            .map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
          return .2126*channels[0]+.7152*channels[1]+.0722*channels[2];
        }
        let bg=el;
        while(bg.parentElement && getComputedStyle(bg).backgroundColor==='rgba(0, 0, 0, 0)') bg=bg.parentElement;
        const a=luminance(getComputedStyle(el).color),b=luminance(getComputedStyle(bg).backgroundColor);
        return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);
      });
      assert.ok(contrast>=4.5,css+' contrast too low at '+width);
    }
    if(width===1440) {
      await page.locator('.results-section').evaluate(el=>el.scrollIntoView({block:'start'}));
      await page.screenshot({path:'data/qa/result-detail.png'});
    }
  }
  await page.getByRole('button',{name:'Run suite',exact:true}).click();
  await expect(page.locator('.history-bars button')).toHaveCount(2);
  await page.locator('.history-bars button').first().click();
  await expect(page.locator('.history-bars button').first()).toHaveAttribute('aria-pressed','true');
});
