import assert from 'node:assert/strict';

export async function verifyReflow(page,route,headings){
  const original=page.viewportSize();
  await page.goto(route);
  const language=page.getByLabel('Language / Langue');
  for(const [width,zoom] of [[320,1],[640,2]]){
    await page.setViewportSize({width,height:840});
    await page.evaluate(z=>document.documentElement.style.zoom=String(z),zoom);
    for(const [lang,heading] of Object.entries(headings)){
      await language.selectOption(lang);
      await page.getByRole('heading',{name:heading,exact:true}).first().waitFor();
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),route+' '+lang+' at '+width+' / '+zoom);
      await language.focus();await page.keyboard.press('Tab');
      assert.ok(await page.evaluate(()=>!!document.activeElement&&document.activeElement!==document.body));
    }
  }
  await language.selectOption('en');
  await page.evaluate(()=>document.documentElement.style.removeProperty('zoom'));
  const path=new URL(route).pathname;
  if(path==='/sign-in'){
    const help=page.locator('.signin-help summary');await help.tap();
    assert.ok(await help.evaluate(n=>n.parentElement.open));await help.tap();
  }else if(path==='/apply'){
    const find=page.getByRole('searchbox',{name:'Find your country'});await find.tap();await find.fill('GH');
    const gh=page.getByText('Ghana',{exact:true});await gh.tap();await page.getByRole('button',{name:'Request registration access'}).waitFor();
  }else if(path==='/applications/admissions'){
    await page.getByRole('button',{name:'Assigned to me'}).tap();
    await page.waitForURL(url=>url.searchParams.get('view')==='mine');
    await page.getByRole('button',{name:'All requests'}).tap();
  }else if(path==='/hosting'){
    const missing=page.getByRole('checkbox',{name:'Missing placements'});await missing.tap();
    assert.ok(await missing.isChecked());await missing.tap();
  }else if(path==='/'){
    const button=page.locator('.service-summary summary');const before=await button.evaluate(n=>n.parentElement.open);
    await button.tap();assert.notEqual(await button.evaluate(n=>n.parentElement.open),before);
  }else{
    const menu=page.getByRole('button',{name:'Account menu'});await menu.tap();await page.getByRole('link',{name:'Manage profile'}).waitFor();await menu.tap();
  }
  await page.setViewportSize(original);
}

export async function verifyUsability(browser,origin){
  const page=await browser.newPage({viewport:{width:1280,height:800},hasTouch:true});
  page.setDefaultTimeout(9000);
  const go=route=>page.goto(origin+route);
  try{
    await go('/');const picker=page.getByLabel('Filter by country');
    await picker.selectOption('NG');
    const activeTile=page.getByRole('link',{name:/Active schools/}).first();
    await page.waitForFunction(()=>document.querySelector('a[href*="status=active"][href*="market=NG"]'));
    await activeTile.click();
    await page.waitForURL(url=>url.pathname==='/schools'&&url.searchParams.get('status')==='active');
    const schoolStatus=page.getByRole('combobox',{name:'School status',exact:true});
    assert.equal(await picker.inputValue(),'NG');assert.equal(await schoolStatus.inputValue(),'active');
    await page.reload();await page.locator('tbody tr').first().waitFor();assert.equal(await picker.inputValue(),'NG');
    await page.goBack();await page.getByRole('heading',{name:'Operations overview'}).waitFor();assert.equal(await picker.inputValue(),'NG');
    await page.locator('nav').getByRole('link',{name:/Applications/}).click();
    await page.getByRole('link',{name:'Registration requests'}).click();
    await page.getByLabel('Invitation country').waitFor();assert.equal(await page.getByLabel('Invitation country').inputValue(),'NG');
    assert.equal(await page.getByLabel(/^Filter country/).inputValue(),'NG');
    await picker.selectOption('');await page.getByRole('button',{name:'Issue invitation',exact:true}).waitFor();
    assert.equal(await page.getByLabel('Invitation country').inputValue(),'');assert.ok(await page.getByRole('button',{name:'Issue invitation',exact:true}).isDisabled());

    for(const [name,query,value] of [['Overdue invoices','Invoice status','overdue'],['Failed webhooks','Delivery state','failed'],['Applications to review','Application status','review'],['Open support tickets','Ticket status','unresolved']]){
      await go('/');
      if(name==='Failed webhooks'){
        const health=page.locator('details.service-summary');
        await health.waitFor();if(!await health.evaluate(e=>e.open))await health.locator('summary').click();
      }
      await page.getByRole('link',{name:new RegExp(name)}).first().click();
      await page.getByLabel(query,{exact:true}).waitFor();assert.equal(await page.getByLabel(query,{exact:true}).inputValue(),value);
    }
    await go('/reports');const exportButton=page.getByRole('button',{name:'Export report',exact:true});
    await exportButton.click();await page.getByRole('dialog',{name:'Export report'}).waitFor();await page.keyboard.press('Escape');
    await page.waitForFunction(()=>document.activeElement?.textContent?.trim()==='Export report');
    await page.getByRole('button',{name:'Schedule report',exact:true}).click();
    const schedule=page.getByRole('dialog',{name:'Schedule report'});await schedule.waitFor();
    assert.equal(await schedule.getByLabel('Receiving phone number').count(),0);assert.equal(await schedule.getByLabel('Days per custom period').count(),0);
    await schedule.getByLabel('Repeat').selectOption('custom');await schedule.getByLabel('Days per custom period').fill('9');
    await schedule.getByLabel('Send WhatsApp').check();await schedule.getByLabel('Receiving phone number').fill('+233201234566');
    await schedule.getByText(/…4566/).waitFor();await schedule.getByLabel('Send WhatsApp').uncheck();assert.equal(await schedule.getByLabel('Receiving phone number').count(),0);
    await page.keyboard.press('Escape');
    await go('/reports?market=GH');
    await page.getByLabel('Date range').selectOption('last');
    await page.getByRole('button',{name:'Schedule report',exact:true}).click();
    await schedule.getByText('Ghana · All currencies').waitFor();
    await schedule.getByText(/First delivery on the next scheduler run/).waitFor();
    const created=page.waitForResponse(r=>r.url().endsWith('/reports/schedules')&&r.request().method()==='POST');
    await schedule.getByRole('button',{name:'Create schedule'}).click();
    const response=await created;assert.ok(response.ok());
    await page.getByRole('row').filter({hasText:'GH'}).filter({hasText:'Monthly'}).first().waitFor();
    await go('/management/implementation?market=GH');
    const school=page.getByRole('combobox',{name:'School',exact:true});
    const [selectedSchool]=await school.selectOption({label:'Ridgeview Preparatory · GH'});
    await page.waitForURL(url=>url.searchParams.get('school')===selectedSchool&&url.searchParams.get('market')==='GH');
    assert.equal(await picker.inputValue(),'GH');
    await go('/settings/admission?market=GH');await page.getByLabel('Registration charge',{exact:true}).selectOption('fee');
    await page.getByLabel('Currency',{exact:true}).fill('GHS');await page.getByLabel(/Registration charge amount/).fill('25.00');await page.getByRole('status').filter({hasText:/25\.00/}).waitFor();
    await page.getByLabel('Currency',{exact:true}).fill('XAF');await page.getByLabel(/Registration charge amount/).fill('25.50');
    assert.equal(await page.getByRole('status').filter({hasText:/25/}).count(),0);

    await page.setViewportSize({width:320,height:760});await go('/schools');
    await page.locator('tbody tr').first().waitFor();
    for(const route of ['/schools','/billing','/support']){
      await go(route);await page.locator('tbody tr').first().waitFor();
      assert.ok(await page.locator('table').first().evaluate(n=>n.getBoundingClientRect().width<=innerWidth));
    }
    const menu=page.getByLabel('Open navigation');await menu.click();
    for(let i=0;i<23;i++){await page.keyboard.press(i<20?'Tab':'Shift+Tab');assert.ok(await page.evaluate(()=>!!document.activeElement.closest('aside')));}
    await page.keyboard.press('Escape');await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Open navigation');
    for(const width of [320,375]){
      await page.setViewportSize({width,height:812});await go('/apply');await page.getByText('Ghana',{exact:true}).click();
      for(const lang of ['en','fr']){
        await page.getByLabel('Language / Langue').selectOption(lang);
        const form=page.getByRole('button',{name:lang==='en'?'Request registration access':'Demander un accès',exact:true});await form.waitFor();
        assert.equal(await page.locator('.country-choice:visible').count(),1);
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      }
    }
    for(const [route,en,fr] of [
      ['/sign-in','Welcome back','Bienvenue'],['/apply','Where is your school based?','Dans quel pays votre établissement est-il situé ?'],
      ['/','Needs attention','À traiter'],['/applications/admissions','Registration requests','Demandes d’inscription'],
      ['/hosting','Country placements','Affectations par pays']]){
      await verifyReflow(page,origin+route,{en,fr});
    }
  }finally{await page.close();}
}
