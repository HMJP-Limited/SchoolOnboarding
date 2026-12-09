import {withPortal} from './harness.mjs';

// Use a fresh browser context for every sample so the HTTP cache starts empty.
await withPortal(async (browser, origin) => {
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
  console.log(JSON.stringify({samples, medianReadyMs: median('readyMs'), medianJavascriptBytes: median('javascriptBytes')}));
});
