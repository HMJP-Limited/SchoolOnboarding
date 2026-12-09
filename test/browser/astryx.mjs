import assert from 'node:assert/strict';

export async function verifyDesignSystem(browser,origin){
  const page=await browser.newPage({viewport:{width:320,height:740}});
  try{
    const institution='Coastal Register Pilot';
    const created=await page.request.post(origin+'/api/v1/admission/request',{
      headers:{origin},data:{institution,email:'coastal-ui@example.test',country:'NG',locale:'en'}
    });
    assert.ok(created.ok(),await created.text());
    await page.goto(origin+'/applications/admissions?market=NG');
    const search=page.getByRole('searchbox',{name:'Search registrations'});
    await search.focus();
    await page.keyboard.type(institution);
    await page.keyboard.press('Enter');
    await page.getByRole('combobox',{name:'Registration status',exact:true}).selectOption('requested');
    const row=page.getByRole('row').filter({hasText:institution});
    await row.getByRole('cell',{name:/Unassigned/}).waitFor();
    const link=row.getByRole('link',{name:institution});
    await link.focus();await page.keyboard.press('Enter');
    await page.getByRole('heading',{name:institution,exact:true}).waitFor();
    const back=page.getByRole('link',{name:'Registration requests',exact:true});
    await back.focus();await page.keyboard.press('Enter');
    await row.waitFor();
    assert.equal(await page.getByLabel('Search registrations').inputValue(),institution);
    assert.equal(await page.getByLabel('Registration status').inputValue(),'requested');
    assert.equal(new URL(page.url()).searchParams.get('market'),'NG');
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.reload();await row.waitFor();
    await page.goto(origin+'/reports?market=NG');
    const panel=page.getByRole('heading',{name:'Registration progress',exact:true}).locator('xpath=ancestor::section[1]');
    await panel.getByLabel('Institution sector').selectOption('unknown');
    await panel.getByRole('progressbar',{name:'Registrations started'}).waitFor();
    await page.goto(origin+'/apply');
    await page.getByText('Ghana',{exact:true}).click();
    await page.getByRole('button',{name:'Request registration access'}).waitFor();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    const role=await page.request.post(origin+'/api/auth/demo',{headers:{origin},data:{role:'school'}});
    assert.ok(role.ok());
    await page.goto(origin+'/schools/demo-school-1/identity');
    await page.getByLabel('School accent').fill('#30528e');
    await page.getByLabel('School colour mode').selectOption('dark');
    await page.getByLabel('School typeface').selectOption('serif');
    await page.getByRole('button',{name:'Save school appearance'}).click();
    await page.getByText('School appearance saved.').waitFor();
    await page.waitForFunction(()=>document.documentElement.dataset.theme==='dark'&&document.querySelector('.school-theme')?.dataset.schoolFont==='serif');
    await page.goto(origin+'/');
    await page.waitForFunction(()=>document.documentElement.style.getPropertyValue('--teal')==='#30528e');
    await page.goto(origin+'/sign-in');
    await page.getByText('Welcome back',{exact:true}).waitFor();
    await page.waitForFunction(()=>document.documentElement.dataset.theme==='light'&&document.querySelector('.school-theme')?.dataset.schoolFont==='sans');
  }finally{await page.close();}
}
