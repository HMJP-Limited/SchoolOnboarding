import assert from 'node:assert/strict';

function deferred(){
  let resolve;
  const promise=new Promise(done=>{resolve=done;});
  return {promise,resolve};
}

// Pause actual read requests so the loading, success, empty and error states are observable.
export async function verifySkeletons(browser,origin){
  const page=await browser.newPage({viewport:{width:375,height:812},reducedMotion:'reduce'});
  const pending=page.locator('.sk-pending:visible');
  const dashboard=deferred(),directory=deferred(),filter=deferred();
  try{
    await page.route('**/api/v1/dashboard*',async route=>{await dashboard.promise;await route.continue();});
    await page.route('**/api/v1/directory/schools?**',async route=>{
      const search=new URL(route.request().url()).searchParams.get('search');
      if(search==='no matches'){
        await filter.promise;await route.fulfill({json:{rows:[],hasMore:false}});
      }else if(search==='failed'){
        await route.fulfill({status:503,json:{message:'Directory temporarily unavailable.'}});
      }else{await directory.promise;await route.continue();}
    });
    const requested=page.waitForRequest(r=>r.url().includes('/api/v1/dashboard'));
    await page.goto(origin+'/schools',{waitUntil:'domcontentloaded'});
    await requested;
    await pending.locator('.sk-nav').waitFor({state:'attached'});
    assert.equal(await page.getByText('Loading SchoolOps…',{exact:true}).count(),0);
    assert.equal(await page.locator('.sk-pending :is(a,button,input,select)').count(),0);
    assert.equal(await pending.locator('.sk-bar').first().evaluate(n=>getComputedStyle(n).animationName),'none');
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    dashboard.resolve();
    await page.getByRole('heading',{name:'Schools',exact:true}).waitFor();
    await page.getByRole('status').filter({hasText:'Loading schools…'}).waitFor({state:'attached'});
    assert.equal(await page.getByText('No schools match these filters.').count(),0);
    directory.resolve();
    await page.locator('tbody tr').first().waitFor();
    const search=page.locator('.table-tools input').first();
    await search.fill('no matches');
    await pending.waitFor();
    assert.equal(await page.locator('tbody tr').count(),0);
    filter.resolve();
    await page.getByText('No schools match these filters.').waitFor();
    await search.fill('failed');
    await page.getByText('Directory temporarily unavailable.').waitFor();
    assert.equal(await pending.count(),0);
    await page.setViewportSize({width:1280,height:800});
    const markets=deferred();
    try{
      await page.route('**/api/v1/markets',async route=>{await markets.promise;await route.continue();});
      await page.goto(origin+'/apply',{waitUntil:'domcontentloaded'});
      await page.getByRole('status').filter({hasText:'Loading available countries…'}).waitFor({state:'attached'});
      await page.locator('.entry-header').waitFor();
      assert.equal(await page.locator('.sk-nav').count(),0);
      markets.resolve();
      await page.locator('.country-choice').first().waitFor();
    }finally{markets.resolve();}
    for(const [path,pattern,label] of [
      ['/support/demo-ticket-1','**/api/v1/tickets/demo-ticket-1','Loading ticket…'],
      ['/webhooks','**/api/v1/webhooks','Loading webhooks…'],
      ['/profile','**/api/v1/profile','Loading profile…'],
      ['/sign-in','**/api/auth/session','Loading sign-in options…'],
      ['/invoice-verification/unknown','**/api/v1/invoice-verification/unknown','Checking the invoice…']
    ]){
      const gate=deferred();
      try{
        await page.route(pattern,async route=>{await gate.promise;await route.continue();});
        await page.goto(origin+path,{waitUntil:'domcontentloaded'});
        const message=page.getByRole('status').filter({hasText:label});
        await message.waitFor({state:'attached'});
        gate.resolve();await message.waitFor({state:'detached'});
      }finally{gate.resolve();}
    }
  }finally{dashboard.resolve();directory.resolve();filter.resolve();await page.close();}
}
