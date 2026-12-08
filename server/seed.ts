import { Store, id, json } from './db';
import { addDays, today } from './policy';

export const countryDefaults = [
  { code:'KE', name:'Kenya', currency:'KES', locale:'en-KE', timezone:'Africa/Nairobi', label:'Kenya SMS' },
  { code:'ZA', name:'South Africa', currency:'ZAR', locale:'en-ZA', timezone:'Africa/Johannesburg', label:'South Africa SMS' },
  { code:'CM', name:'Cameroon', currency:'XAF', locale:'fr-CM', timezone:'Africa/Douala', label:'Cameroon SMS' },
  { code:'SL', name:'Sierra Leone', currency:'SLE', locale:'en-SL', timezone:'Africa/Freetown', label:'Sierra Leone SMS' },
  { code:'LR', name:'Liberia', currency:'LRD', locale:'en-LR', timezone:'Africa/Monrovia', label:'Liberia SMS' },
  { code:'GM', name:'The Gambia', currency:'GMD', locale:'en-GM', timezone:'Africa/Banjul', label:'The Gambia SMS' },
  { code:'MW', name:'Malawi', currency:'MWK', locale:'en-MW', timezone:'Africa/Blantyre', label:'Malawi SMS' },
  { code:'NG', name:'Nigeria', currency:'NGN', locale:'en-NG', timezone:'Africa/Lagos', label:'Nigeria SMS' },
  { code:'GH', name:'Ghana', currency:'GHS', locale:'en-GH', timezone:'Africa/Accra', label:'Ghana SMS' },
];

export async function seed(store: Store, withDemo: boolean) {
  await store.transaction(async db => {
    for (const country of countryDefaults) {
      await db.query(
        'INSERT INTO countries VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',
        [country.code,country.name,withDemo?'open':'draft',json({
          currencies:[country.currency,'USD'], defaultCurrency:country.currency,
          locale:country.locale, timezone:country.timezone, issuer:'', taxNumber:'', taxBps:0,
          onboardingEnabled:true, verificationRequirements:'', termsVersion:'1', termsText:'', graceDays:7, pilotEmails:[],
        })],
      );
      await db.query(
        'INSERT INTO deployments(id,country,label,region,portal_url,webhook_url,credential_ref,signing_ref) VALUES($1,$2,$3,$4,NULL,NULL,$5,$6) ON CONFLICT DO NOTHING',
        [country.code.toLowerCase()+'-sms',country.code,country.label,withDemo?'Demo region':'Unassigned',
          'SMS_'+country.code+'_TOKEN','SMS_'+country.code+'_SIGNING_SECRET'],
      );
      if(!['GH','NG'].includes(country.code)){
        await db.query(`INSERT INTO deployments(id,country,education_sector,label,region,credential_ref,signing_ref)
          VALUES($1,$2,'higher',$3,$4,$5,$6) ON CONFLICT DO NOTHING`,
          [country.code.toLowerCase()+'-higher',country.code,country.name+' higher education',withDemo?'Demo region':'Unassigned',
            'SMS_'+country.code+'_HIGHER_TOKEN','SMS_'+country.code+'_HIGHER_SIGNING_SECRET']);
      }
    }
    await db.query(`INSERT INTO controls VALUES ('approvals','"two_person"'),('outage','"short"') ON CONFLICT DO NOTHING`);
    const ownerEmail = process.env.BOOTSTRAP_OWNER_EMAIL?.toLowerCase();
    if (ownerEmail) {
      await db.query(`INSERT INTO memberships(id,email,role) VALUES($1,$2,'owner') ON CONFLICT DO NOTHING`,[id(),ownerEmail]);
    }
    if (!withDemo) return;
    await db.query(`INSERT INTO hosting_regions(id,code,name,provider,location,state,notes)
      VALUES('demo-region','demo-eu','Demo region','Demo infrastructure','Europe','active','Private preview example')
      ON CONFLICT(id) DO NOTHING`);
    await db.query("UPDATE deployments SET hosting_region_id='demo-region' WHERE hosting_region_id IS NULL AND region='Demo region'");
    await db.query(`INSERT INTO memberships(id,subject,email,role)
      VALUES('demo-company-owner','demo-owner','operator@example.test','owner') ON CONFLICT DO NOTHING`);
    await db.query(`INSERT INTO memberships(id,subject,email,country,role)
      VALUES('demo-nigeria-operator','demo-nigeria','nigeria@example.test','NG','ops') ON CONFLICT DO NOTHING`);
    const marker = await db.query(`INSERT INTO controls VALUES ('demo_seeded','true') ON CONFLICT DO NOTHING RETURNING key`);
    if (!marker.rows.length) {
      await db.query(`INSERT INTO memberships(id,subject,email,country,tenant_id,role)
        SELECT 'demo-school-owner','demo-school','school1@example.test',country,id,'school_owner'
        FROM tenants WHERE id='demo-school-1' ON CONFLICT DO NOTHING`);
      return;
    }

    const entries = [
      {name:'Greensprings School',country:'NG',city:'Lagos',person:'Amara Okafor',initials:'GS',type:'K–12 school',state:'active'},
      {name:'Accra International School',country:'GH',city:'Accra',person:'Kwame Mensah',initials:'AI',type:'International school',state:'active'},
      {name:'Cedar Crest Academy',country:'NG',city:'Abuja',person:'Aisha Bello',initials:'CC',type:'Secondary school',state:'trialing'},
      {name:'Ridgeview Preparatory',country:'GH',city:'Kumasi',person:'Ama Owusu',initials:'RP',type:'Primary school',state:'grace'},
      {name:'Horizon College',country:'NG',city:'Port Harcourt',person:'Tunde Adeyemi',initials:'HC',type:'Secondary school',state:'suspended'},
      {name:'Northgate Learning Centre',country:'GH',city:'Tema',person:'Esi Ofori',initials:'NL',type:'Primary school',state:'active'},
    ];
    for (const [index, entry] of entries.entries()) {
      const tenant = 'demo-school-'+(index+1);
      const application = 'demo-accepted-'+(index+1);
      const email = 'school'+(index+1)+'@example.test';
      const profile = { city:entry.city, address:entry.city, contactName:entry.person, type:entry.type, educationSector:'k12', enrolment:240+index*45, modules:['SIS','LMS'], campuses:[{name:'Main campus',address:entry.city}] };
      await db.query(`INSERT INTO applications(id,country,name,email,status,profile,verified_at,terms_version,created_at)
        VALUES($1,$2,$3,$4,'approved',$5,now(),'1',now()-($6::int * interval '1 day'))`,[application,entry.country,entry.name,email,json(profile),3+index*4]);
      await db.query(`INSERT INTO tenants(id,country,application_id,deployment_id,education_sector,name,email,status,profile,hold,access_until,grace_until,created_at)
        VALUES($1,$2,$3,$4,'k12',$5,$6,$7,$8,$9,$10,$11,now()-($12::int * interval '1 day'))`,
        [tenant,entry.country,application,entry.country.toLowerCase()+'-sms',entry.name,email,entry.state,json(profile),
          entry.state==='suspended'?'Account review':null,
          addDays(today(),entry.state==='grace'?-2:30),entry.state==='grace'?addDays(today(),5):null,3+index*4]);
      if(index===0)await db.query(`INSERT INTO memberships(id,subject,email,country,tenant_id,role)
        VALUES('demo-school-owner','demo-school','school1@example.test','NG',$1,'school_owner') ON CONFLICT DO NOTHING`,[tenant]);
      await db.query('INSERT INTO campuses VALUES($1,$2,$3,$4,$5)',[id(),tenant,entry.country,'Main campus',entry.city]);
      for(const module of ['SIS','LMS']) await db.query(`INSERT INTO grants(tenant_id,country,module,readiness) VALUES($1,$2,$3,'ready')`,[tenant,entry.country,module]);
      const agreement = id();
      const currency = entry.country==='NG'?'NGN':'GHS';
      const amount = entry.country==='NG'? 45000000 + index*3000000 : 450000 + index*15000;
      await db.query(`INSERT INTO agreements(id,tenant_id,country,version,terms,state,effective_on,accepted_at)
        VALUES($1,$2,$3,1,$4,'accepted',$5,now())`,[agreement,tenant,entry.country,json({
          model:'fixed', currency, interval:'annual', amount, addOns:[], modules:['SIS','LMS'], paymentTerms:'prepaid', dueDays:0, issuer:'Demo School Operations', taxBps:0,
        }),today()]);
      const invoice = 'demo-invoice-'+(index+1);
      const paid = index===0 || index===1 || index===5;
      await db.query(`INSERT INTO invoices(id,tenant_id,country,agreement_id,currency,amount,allocated,state,number,period,service_end,due_on,snapshot)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [invoice,tenant,entry.country,agreement,currency,amount,paid?amount:0,paid?'paid':'open',entry.country+'-D'+String(index+1).padStart(4,'0'),
          today(),addDays(today(),30),addDays(today(),index===3?-2:7),json({issuer:'Demo School Operations', lines:[{label:'Annual school licence',amount}], tax:0})]);
      if (paid) await db.query(`INSERT INTO payments(id,invoice_id,country,provider,reference,currency,amount,state)
        VALUES($1,$2,$3,'offline',$4,$5,$6,'allocated')`,[id(),invoice,entry.country,'demo-'+index,currency,amount]);
    }
    const inbox = [
      ['Brightfield Academy','NG','Lagos','Chidi Eze','submitted','Secondary school'],
      ['Oakridge School','GH','Accra','Abena Asare','submitted','K–12 school'],
      ['The Learning Garden','NG','Ibadan','Sade Davies','needs_info','Primary school'],
    ];
    for (const [name,country,city,contactName,status,type] of inbox) {
      await db.query(`INSERT INTO applications(id,country,name,email,status,profile,verified_at,terms_version)
        VALUES($1,$2,$3,$4,$5,$6,now(),'1')`,[id(),country,name,name.split(' ')[0].toLowerCase()+'@example.test',status,
          json({city,contactName,type,enrolment:145,address:city,modules:['SIS','CBT/Exams'],campuses:[{name:'Main campus',address:city}]} )]);
    }
    for (const [index,title,priority,country,tenant] of [
      [1,'Help with SIS staff invitations','high','NG','demo-school-1'],
      [2,'Update billing contact','normal','GH','demo-school-2'],
      [3,'CBT setup for next term','normal','NG','demo-school-3'],
    ] as const) {
      const ticket='demo-ticket-'+index;
      await db.query(`INSERT INTO tickets(id,tenant_id,country,title,priority,state,due_at) VALUES($1,$2,$3,$4,$5,'open',now()+interval '1 day')`,[ticket,tenant,country,title,priority]);
      await db.query('INSERT INTO messages(id,ticket_id,tenant_id,country,author,body,internal) VALUES($1,$2,$3,$4,$5,$6,false)',[id(),ticket,tenant,country,'school'+index+'@example.test',title+'. Could you advise us on the next steps?']);
    }
    for(const [kind,detail,country,ago] of [
      ['school.activated','Greensprings School activated','NG',1],
      ['application.submitted','Brightfield Academy applied','NG',3],
      ['invoice.paid','Accra International School paid an invoice','GH',6],
      ['support.opened','Ridgeview Preparatory contacted support','GH',23],
    ] as const) await db.query('INSERT INTO audit(id,country,actor,kind,detail,created_at) VALUES($1,$2,$3,$4,$5,now()-($6::int * interval \'1 hour\'))',[id(),country,'Operations',kind,detail,ago]);
  });
}
