import assert from 'node:assert/strict';
import {withPortal} from './harness.mjs';

// Use a fresh browser context for every sample so the HTTP cache starts empty.
await withPortal(async (browser, origin) => {
  const registration=await fetch(origin+'/api/v1/admission/request',{method:'POST',headers:{origin,'content-type':'application/json'},
    body:JSON.stringify({country:'NG',institution:'Performance test school',email:'performance@example.test'})});
  assert.ok(registration.ok);
  const samples = [];
  for (let i = 0; i < 5; i++) {
    const page = await browser.newPage({viewport: {width: 1280, height: 800}});
    await page.goto(origin + '/applications/admissions?market=NG');
    const queue = page.getByRole('heading', {name: 'Admissions', exact: true}).locator('xpath=ancestor::section[1]');
    await queue.getByRole('table').waitFor();
    const ready = await page.evaluate(() => performance.now());
    await page.waitForLoadState('networkidle');
    samples.push(await page.evaluate(readyMs => {
      const assets = performance.getEntriesByType('resource').filter(r => /\/_next\/static\/.*\.js(?:\?|$)/.test(r.name));
      return {readyMs: Math.round(readyMs), javascriptBytes: assets.reduce((n, r) => n + r.encodedBodySize, 0)};
    }, ready));
    await page.close();
  }
  const median = key => [...samples].sort((a,b) => a[key] - b[key])[Math.floor(samples.length / 2)][key];
  const phone=await browser.newPage({viewport:{width:320,height:740},isMobile:true,hasTouch:true});
  const cdp=await phone.context().newCDPSession(phone);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions',{offline:false,latency:80,downloadThroughput:200000,uploadThroughput:90000});
  await cdp.send('Emulation.setCPUThrottlingRate',{rate:3});
  await phone.goto(origin+'/applications/admissions?market=NG');
  await phone.getByRole('link',{name:'Performance test school',exact:true}).waitFor();
  const phoneReadyMs=Math.round(await phone.evaluate(()=>performance.now()));
  await phone.close();
  const limitBytes=400*1024,phoneLimitMs=12000;
  console.log(JSON.stringify({samples,phoneReadyMs,limitBytes,phoneLimitMs, medianReadyMs: median('readyMs'), medianJavascriptBytes: median('javascriptBytes')}));
  if(process.argv.includes('--budget')){
    assert.ok(median('javascriptBytes')<=limitBytes,'Admissions cold JS exceeds 400 KiB');
    assert.ok(phoneReadyMs<=phoneLimitMs,'Admissions exceeds the 12 second throttled phone budget');
  }
});
