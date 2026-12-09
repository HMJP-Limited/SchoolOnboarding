import {myProfile,saveMyProfile,profileInput,staffDetail,manageStaff,staffInput,offboardStaff,offboardInput} from './staff-profile';
import {assignTicket,assignmentInput} from './ticket-team';
import {webhookDesk,endpointFilter,createEndpoint,newEndpoint,changeEndpoint} from './webhooks';
import {operatorCase} from './registration';
import {registrationMetrics} from './registration-lifecycle';
import {admissionIdentity,admissionQueue,decideAdmission,decisionInput,issueAdmission,policyDesk,queueFilter,reviewerViewInput,reviewerViews,savePolicy,savePolicyInput} from './admission';
import {operatorPaymentCheck,recordAdmissionRefund} from './admission-payments';
import type {Actor} from './policy';
import {captchaInput, configureCaptcha, captchaSettings} from './captcha';
import {mcpAccessCatalog} from './mcp-access';
import {appearanceInput,saveAppearance,schoolIdentity, saveCommunity, changeSchoolLogo, communityInput, logoInput} from './school-identity';
import {districts, regions, schoolLocation} from './geography';
import {geographicFilter, geographicReport} from './geographic-report';
import {registrySettings, setFormat, setInvoiceFormat, invoiceFormatInput, formatInput, saveSchoolType, typeInput} from './school-registry';
import {rulesForm, rulesEdit, editRules} from './intake-rules';
import {applicationFiles, decideFile, decisionSchema, renewFile, schoolDocuments} from './intake-documents';
import {management} from './management';
import {BadRequestException, ForbiddenException, NotFoundException} from '@nestjs/common';
import {z} from 'zod';
import {id, json, one, Store} from './db';
import {redeemInvite, type Response} from './auth';
import {anyOperator, can, getTenant, requireRole} from './policy';
import {approvalSchema, countrySchema, decideApproval, inviteSchema, marketSchema, requestApproval, reviewApplication, reviewSchema, saveMarket, schoolInvite, snapshot, submitTicket, tenantEditSchema, ticketSchema} from './operations';
import {acceptAgreement, agreementDraft, agreementSchema} from './billing';
import {audit, changed} from './events';
import {checkout, interswitchForm, reconcile, routeSchema, saveRoute, testPaymentRoute} from './payments';
import {media, readClearedAttachment, readAttachment, writeAttachment} from './files';
import {createSchedule, schedules, scheduleInput, stopSchedule} from './report-schedules';
import {progressCases,progressFilters} from './registration-progress';
import {reports, reportFilters} from './reports';
import {brandingUpload, removeBrand, requireScope, scopeSchema, settings, settingsPatch, slotSchema, updateSettings, uploadBrand} from './settings';
import {calculateInvoice, invoiceProfileSchema, invoiceSettings, saveInvoiceProfile} from './tax';
import {listProviders, providerSchema, saveProvider, testProvider} from './communications';
import {saveDraft,draftInput,contentList, contentSchema, postReply, replySchema, saveContent, searchSchema, searchTickets, supportUpdate, ticketDetails, updateTicket} from './support';
import {exportSchema, exportStatus, fetchExport, requestExport} from './exports';
import {invoiceDocument} from './documents';
import {thread, upload} from './applicant';
import {importSettlements, reviewSettlement, settlementImport, settlementReview, settlements} from './settlements';
import {saveSupportRule, supportRule, supportRules} from './support-routing';
import {dashboardTotals, directory, directoryFilter, directoryKinds} from './directories';
import {readiness} from './health';
import {intakeDelivery, resendIntakeAsOperator} from './intake';
import {accessGroups,accessGroupInput,changeAccessGroup,inviteTeam, manageMember, memberActionSchema, teamInviteSchema, teamMembers} from './team';
import {merchantAccountSchema, paymentRuleSchema, paymentRouting, saveMerchantAccount, savePaymentRule} from './payment-routing';
import {classifyTenant, classificationSchema, hostingCatalog, hostingRegionSchema, placementSchema, previewPlacement, savePlacement, saveRegion} from './hosting';
import {deliveryFilters, deliveryHistory, integrationOverview, issueCredentialSchema, issueDeploymentCredential, queueTestWebhook, replayDelivery, revokeDeploymentCredential} from './integration-operations';

const short=z.string().trim().min(1).max(180);
const content=z.string().trim().min(1).max(6500);
const applicationFileSchema=z.object({filename:short,type:z.enum(media),data:z.string().max(2_800_000)});

export async function portalAction(store:Store,user:Actor,method:string,path:string[],params:URLSearchParams,body:unknown,res:Pick<Response,'send'|'setHeader'>){
  const [,area,key,action,next]=path;
  if(area==='profile'&&!key){
    if(method==='GET')return myProfile(store,user);
    if(method==='POST')return saveMyProfile(store,user,profileInput.parse(body));
  }
  if(area==='staff-records'&&key){
    if(method==='GET'&&!action)return staffDetail(store,user,key);
    if(method==='POST'&&!action)return manageStaff(store,user,key,staffInput.parse(body));
    if(method==='POST'&&action==='offboard')return offboardStaff(store,user,key,offboardInput.parse(body));
    if(method==='POST'&&action==='review')return manageStaff(store,user,key,{review:true});
  }
  if(area==='webhooks'){
    if(method==='GET'&&!key)return webhookDesk(store,user,endpointFilter.parse(Object.fromEntries(params)));
    if(method==='POST'&&key==='endpoints'){
      if(!action)return createEndpoint(store,user,newEndpoint.parse(body));
      if(['edit','rotate','test','retire'].includes(next))return changeEndpoint(store,user,action,next as 'edit'|'rotate'|'test'|'retire',body);
    }
  }
  if(area==='registrations'&&action==='files'&&next&&method==='GET'){
    const dossier=await one(store,'SELECT country FROM admission_cases WHERE id=$1',[key]);
    if(!dossier)throw new NotFoundException();
    requireRole(user,['ops'],dossier.country);
    const f=await one(store,'SELECT filename,mime,bytes FROM registration_files WHERE id=$1 AND case_id=$2 AND clean',[next,key]);
    if(!f)throw new NotFoundException();
    res.setHeader('Content-Type',f.mime);res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Content-Disposition',"attachment; filename*=UTF-8''"+encodeURIComponent(f.filename));
    res.send(Buffer.from(f.bytes));return;
  }
  if(area==='registrations'&&key==='metrics'&&method==='GET')return registrationMetrics(store,user);
  if(area==='registrations'&&key&&((!action&&method==='GET')||(action&&action!=='read'&&method==='POST')))return operatorCase(store,user,key,action||'read',body);
  if(area==='admissions'){
    if(key==='policy'&&method==='GET')return policyDesk(store,user);
    if(key==='policy'&&method==='POST')return savePolicy(store,user,savePolicyInput.parse(body));
    if(key==='views'&&method==='GET')return reviewerViews(store,user);
    if(key==='views'&&method==='POST')return reviewerViews(store,user,reviewerViewInput.parse(body));
    if(key==='queue'&&method==='GET')return admissionQueue(store,user,queueFilter.parse(Object.fromEntries(params)));
    if(key==='invite'&&method==='POST')return issueAdmission(store,user,admissionIdentity.parse(body));
    if(key==='cases'&&action&&method==='POST')return decideAdmission(store,user,action,decisionInput.parse(body));
    if(key==='payments'&&action&&method==='POST'&&next==='verify')return operatorPaymentCheck(store,user,action);
    if(key==='payments'&&action&&method==='POST'&&next==='refund')return recordAdmissionRefund(store,user,action,z.object({receipt:short}).parse(body).receipt);
  }
  if(area==='school-geography'&&method==='GET'){
    const country=countrySchema.parse(key);
    requireRole(user,['ops','finance','support'],country);
    return action?districts(country,action):regions(country);
  }
  if(area==='operations-records'&&method==='GET'){
    if(!anyOperator(user))throw new ForbiddenException();
    const collection=z.enum(['countries','agreements','campuses','counts','payments','approvals','activity','jobs','groups','controls']).parse(key);
    const filters=z.object({country:countrySchema.optional(),school:short.optional()}).parse(Object.fromEntries(params));
    if(['jobs','groups','controls'].includes(collection))requireRole(user,[]);
    return (await snapshot(store,user,filters.country,filters.school))[collection];
  }
  if(area==='captcha-settings'&&!key){
    if(method==='GET')return captchaSettings(store,user);
    if(method==='POST'){requireRole(user,[]);return configureCaptcha(store,user,captchaInput.parse(body));}
  }
  if(area==='mcp-access'&&!key&&method==='GET')return mcpAccessCatalog(user);
  if(area==='school-registry'){
    if(method==='GET'&&!key)return registrySettings(store,user);
    if(method==='POST'&&key==='invoice-format')return setInvoiceFormat(store,user,invoiceFormatInput.parse(body).format);
    if(method==='POST'&&key==='format')return setFormat(store,user,formatInput.parse(body).format);
    if(method==='POST'&&key==='types')return saveSchoolType(store,user,typeInput.parse(body),action);
  }
  if(area==='geographic-report'&&method==='GET')return geographicReport(store,user,geographicFilter.parse(Object.fromEntries(params)));
  if(area==='intake-rules'&&key&&action){
    const country=countrySchema.parse(key),sector=z.enum(['k12','higher']).parse(action);
    if(method==='GET'&&!next)return rulesForm(store,user,country,sector);
    if(method==='POST'&&(next==='draft'||next==='publish'))return editRules(store,user,country,sector,rulesEdit.parse(body),next==='publish');
  }
  if(area==='applications'&&key&&action==='document-decisions'&&next&&method==='POST')return decideFile(store,user,key,next,decisionSchema.parse(body));
  if(area==='tenants'&&key&&action==='documents'){
    if(method==='GET'&&!next)return schoolDocuments(store,user,key);
    if(method==='POST'&&next)return renewFile(store,user,key,next,upload.parse(body));
    if(method==='GET'&&next){
      const docs=await schoolDocuments(store,user,key);
      if(!docs.files.some(f=>f.id===next))throw new NotFoundException();
      const f=await one(store,'SELECT * FROM attachments WHERE id=$1',[next]);
      res.setHeader('Content-Type',f!.content_type);
      res.setHeader('Content-Disposition',"attachment; filename*=UTF-8''"+encodeURIComponent(f!.filename));
      res.setHeader('X-Content-Type-Options','nosniff');res.send(await readClearedAttachment(store,f!));return;
    }
  }
  if(area==='management'&&key)return management(store,user,method,key,action,next,params,body);
  if(area==='team'){
    const school=key==='schools'?action:undefined;
    const command=school?next:key;
    if(command==='access-groups'){
      if(method==='GET')return accessGroups(store,user,school);
      if(method==='POST')return changeAccessGroup(store,user,accessGroupInput.parse(body),school);
    }
    if(command==='invite'&&method==='POST')return inviteTeam(store,user,teamInviteSchema.parse(body),school);
    if(command==='members'&&method==='POST'){
      const member=school?path[5]:action;
      if(member)return manageMember(store,user,member,memberActionSchema.parse(body),school);
    }
    if(!command&&method==='GET')return teamMembers(store,user,school);
  }
  if(area==='settlements'){
    if(method==='GET'){
      const filter=z.object({country:countrySchema.optional(),currency:z.string().regex(/^[A-Z]{3}$/).optional()}).parse(Object.fromEntries(params));
      return settlements(store,user,filter.country,filter.currency);
    }
    if(method==='POST'&&key==='import')return importSettlements(store,user,settlementImport.parse(body));
    if(method==='POST'&&key&&action==='review')return reviewSettlement(store,user,key,settlementReview.parse(body).note);
  }
  if(area==='support-rules'){
    if(method==='GET')return supportRules(store,user);
    if(method==='POST')return saveSupportRule(store,user,supportRule.parse(body));
  }
  if(area==='system-health'&&method==='GET'){requireRole(user,[]);return readiness(store);}
  if(area==='payment-routing'){
    if(method==='GET'&&!key)return paymentRouting(store,user);
    if(method==='POST'&&key==='accounts')return saveMerchantAccount(store,user,merchantAccountSchema.parse(body),action);
    if(method==='POST'&&key==='rules'&&action&&next==='test')return testPaymentRoute(store,user,action,z.object({email:z.email()}).parse(body).email);
    if(method==='POST'&&key==='rules')return savePaymentRule(store,user,paymentRuleSchema.parse(body),action);
  }
  if(area==='tenants'&&key&&action==='classification'&&method==='POST')return classifyTenant(store,user,key,classificationSchema.parse(body));
  if(area==='hosting'){
    if(method==='GET'&&!key)return hostingCatalog(store,user);
    if(method==='POST'&&key==='regions')return saveRegion(store,user,hostingRegionSchema.parse(body),action);
    if(method==='POST'&&key==='placements'&&action&&next==='preview')return previewPlacement(store,user,countrySchema.parse(action),placementSchema.parse(body));
    if(method==='POST'&&key==='placements'&&action&&!next)return savePlacement(store,user,countrySchema.parse(action),placementSchema.parse(body));
  }
  if(area==='operations-overview'&&!key&&method==='GET'){
    if(!anyOperator(user))throw new ForbiddenException();
    return dashboardTotals(store,user,z.string().regex(/^[A-Z]{2}$/).optional().parse(params.get('country')||undefined));
  }
  if(area==='integration-ops'){
    if(method==='GET'&&!key)return integrationOverview(store,user,deliveryFilters.parse(Object.fromEntries(params)));
    if(method==='GET'&&key==='deliveries'&&action)return deliveryHistory(store,user,action);
    if(method==='POST'&&key==='deliveries'&&action&&next==='replay')return replayDelivery(store,user,action);
    if(method==='POST'&&key==='deployments'&&action&&next==='test')return queueTestWebhook(store,user,action);
    if(method==='POST'&&key==='deployments'&&action&&next==='credentials'){
      const credential=path[5];
      if(credential&&path[6]==='revoke')return revokeDeploymentCredential(store,user,action,credential);
      if(!credential)return issueDeploymentCredential(store,user,action,issueCredentialSchema.parse(body));
    }
  }
  if(area==='settings'&&key){
    requireRole(user,[]);
    const scope=scopeSchema.parse(key);
    await requireScope(store,scope);
    if(method==='GET'){
      const result=await settings(store,scope);
      const profiles=scope==='global'?[]:(await store.query('SELECT id,effective_on,revision,config FROM invoice_profiles WHERE country=$1 ORDER BY effective_on DESC,revision DESC LIMIT 30',[scope])).rows;
      return {...result,profiles};
    }
    if(method==='POST'&&!action)return updateSettings(store,user,scope,settingsPatch.parse(body));
    if(method==='POST'&&action==='brand')return uploadBrand(store,user,scope,brandingUpload.parse(body));
    if(method==='POST'&&action==='clear-asset')return removeBrand(store,user,scope,z.object({slot:slotSchema}).parse(body).slot);
    if(method==='POST'&&action==='invoices'&&scope!=='global')return saveInvoiceProfile(store,user,scope,invoiceProfileSchema.parse(body));
    if(method==='POST'&&action==='tax-preview'&&scope!=='global'){
      const preview=z.object({date:z.iso.date(),profile:invoiceProfileSchema.optional(),amount:z.number().int().min(0).max(1_000_000_000_000),taxCode:z.string().max(32).optional(),withholding:z.boolean().optional()}).parse(body);
      const config=preview.profile||(await invoiceSettings(store,scope,{},preview.date)).config;
      return calculateInvoice([{label:'Example invoice line',amount:preview.amount,taxCode:preview.taxCode}],config,preview.withholding);
    }
  }
  if(area==='providers'){
    if(method==='GET')return listProviders(store,user);
    if(method==='POST'&&!key)return saveProvider(store,user,providerSchema.parse(body));
    if(method==='POST'&&action==='test')return testProvider(store,user,key,z.object({to:short}).parse(body).to);
  }
  if(area==='routes'&&key&&action==='test'&&method==='POST')return testPaymentRoute(store,user,key,z.object({email:z.email()}).parse(body).email);
  if(area==='reports'){
    if(key==='schedules'&&!action&&method==='GET')return schedules(store,user);
    if(key==='schedules'&&!action&&method==='POST')return createSchedule(store,user,scheduleInput.parse(body));
    if(key==='schedules'&&action&&next==='stop'&&method==='POST')return stopSchedule(store,user,action);
    if(key==='registration-cases'&&method==='GET')return progressCases(store,user,progressFilters.parse(Object.fromEntries(params)));
    if(!key&&method==='GET')return reports(store,user,reportFilters.parse(Object.fromEntries(params)));
    if(key==='exports'&&method==='POST')return requestExport(store,user,exportSchema.parse(body));
    if(key==='exports'&&!action&&method==='GET')return exportStatus(store,user);
    if(key==='exports'&&action&&method==='GET'){
      const file=await fetchExport(store,user,action);
      res.setHeader('Content-Type',file.type);res.setHeader('Content-Disposition','attachment; filename="'+file.filename+'"');
      res.send(await readAttachment(file.object));return;
    }
  }
  if(area==='invoices'&&key&&method==='GET'&&action==='documents'){
    const invoice=await one(store,'SELECT * FROM invoices WHERE id=$1',[key]);
    if(!invoice)throw new NotFoundException();
    requireRole(user,['finance','ops','school_owner','school_admin','school_billing'],invoice.country,invoice.tenant_id);
    return {
      receipts:(await store.query("SELECT id,amount,document,created_at FROM payments WHERE invoice_id=$1 AND provider<>'credit' AND state IN ('allocated','reversed')",[key])).rows,
      credits:(await store.query("SELECT id,amount,document,created_at FROM adjustments WHERE invoice_id=$1 AND kind='credit'",[key])).rows,
    };
  }
  if(area==='invoices'&&key&&method==='GET'&&action==='pdf'){
    const kind=z.enum(['invoice','receipt','credit']).parse(params.get('kind')||'invoice');
    const file=await invoiceDocument(store,user,key,kind,params.get('reference')||undefined);
    res.setHeader('Content-Type','application/pdf');res.setHeader('Content-Disposition','attachment; filename="'+file.filename+'"');
    res.send(file.bytes);return;
  }
  if(area==='support-content'&&method==='GET')return contentList(store,user,params.get('country')?countrySchema.parse(params.get('country')):undefined);
  if(area==='support-content'&&method==='POST')return saveContent(store,user,contentSchema.parse(body));
  if(area==='tickets'&&!key&&method==='GET')return searchTickets(store,user,searchSchema.parse(Object.fromEntries(params)));
  if(area==='directory'&&key&&method==='GET')return directory(store,user,z.enum(directoryKinds).parse(key),directoryFilter.parse(Object.fromEntries(params)));
  if(area==='dashboard' && method==='GET') return snapshot(store,user,params.get('country')?countrySchema.parse(params.get('country')):undefined,params.get('school')||undefined);
  if(area==='invite' && method==='POST') return redeemInvite(store,user,z.object({token:short}).parse(body).token);
  if(area==='countries'&&key&&method==='GET'){
    const country=countrySchema.parse(key);
    requireRole(user,['ops','finance','support'],country);
    const market=await one(store,'SELECT * FROM countries WHERE code=$1',[country]);
    if(!market)throw new NotFoundException('Country not found.');
    const placements=(await store.query('SELECT id,label,region,hosting_region_id,education_sector FROM deployments WHERE country=$1 ORDER BY education_sector',[country])).rows;
    const counts=await one(store,`SELECT (SELECT COUNT(*)::int FROM tenants WHERE country=$1) AS schools,
      (SELECT COUNT(*)::int FROM applications WHERE country=$1 AND status IN ('submitted','needs_info')) AS applications,
      (SELECT COUNT(*)::int FROM routes WHERE country=$1 AND enabled) AS rules`,[country]);
    return {market:{...market,config:{...market.config,pilotEmails:can(user,[])?market.config.pilotEmails:undefined}},placement:placements.find(p=>p.education_sector==='k12'),placements,counts};
  }
  if(area==='countries'&&method==='POST'){
    const market=marketSchema.parse(body);
    if(!key)return saveMarket(store,user,market);
    if(key==='create')return saveMarket(store,user,{...market,deployment:undefined},'create');
    if(countrySchema.parse(key)!==market.code)throw new BadRequestException('Country code is permanent.');
    return saveMarket(store,user,{...market,deployment:undefined},'update');
  }
  if(area==='routes' && method==='POST') return saveRoute(store,user,routeSchema.parse(body));
  if(area==='applications'&&key&&!action&&method==='GET'){
    const record=await one(store,'SELECT id,country,name,email,profile,status,owner,note,verified_at,mobile_verified_at,created_at FROM applications WHERE id=$1',[key]);
    if(!record)throw new NotFoundException();
    requireRole(user,['ops'],record.country);return record;
  }
  if(area==='applications' && key && (action==='files'||action==='messages') && method==='GET') {
    const app=await one(store,'SELECT country FROM applications WHERE id=$1',[key]);
    if(!app) throw new NotFoundException();
    requireRole(user,['ops'],app.country);
    if(action==='messages')return thread(store,key);
    return applicationFiles(store,key);
  }
  if(area==='applications' && key && action==='delivery' && method==='GET') return intakeDelivery(store,user,key);
  if(area==='applications' && key && action==='resend' && method==='POST') return resendIntakeAsOperator(store,user,key,z.object({kind:z.enum(['verification','status','invitation'])}).parse(body).kind);
  if(area==='applications' && key && action==='review' && method==='POST') return reviewApplication(store,user,key,reviewSchema.parse(body));
  if(area==='tickets' && !key && method==='POST') return submitTicket(store,user,ticketSchema.parse(body));
  if(area==='controls' && method==='POST') {
    requireRole(user,[]);
    const data=z.discriminatedUnion('key',[
      z.object({key:z.literal('approvals'),value:z.enum(['two_person','direct','owner'])}),
      z.object({key:z.literal('outage'),value:z.enum(['live','short','long'])}),
    ]).parse(body);
    return store.transaction(async db=>{
      await db.query('UPDATE controls SET value=$2 WHERE key=$1',[data.key,json(data.value)]);
      await audit(db,user.email,'control.updated',data.key+' · '+data.value);
      return {ok:true};
    });
  }
  if(area==='jobs' && key && method==='POST') {
    const row=await one(store,'SELECT * FROM jobs WHERE id=$1',[key]);
    if(!row) throw new NotFoundException();
    requireRole(user,['ops'],row.country);
    if(!['webhook','email','text','whatsapp'].includes(row.kind)) throw new BadRequestException('This task requires finance review.');
    await store.query(`UPDATE jobs SET state='pending',attempts=0,available_at=now() WHERE id=$1 AND state='failed'`,[key]);
    await audit(store,user.email,'delivery.replayed',row.kind,row.country);
    return {ok:true};
  }
  if(area==='groups' && method==='POST') {
    requireRole(user,[]);
    const input=z.object({name:short,tenants:z.array(short).min(1).max(50)}).parse(body);
    return store.transaction(async db=>{
      const group=id();
      await db.query('INSERT INTO school_groups VALUES($1,$2)',[group,input.name]);
      for(const tenant of [...new Set(input.tenants)]) {
        const row=await getTenant(db,tenant);
        await db.query('UPDATE tenants SET group_id=$2 WHERE id=$1',[row.id,group]);
        await audit(db,user.email,'school.grouped',row.name+' · '+input.name,row.country,row.id);
      }
      return {id:group};
    });
  }
  if(area==='staff'&&method==='POST'){
    const input=z.object({email:z.email(),role:z.enum(['ops','finance','support']),country:countrySchema.nullable()}).parse(body);
    return inviteTeam(store,user,teamInviteSchema.parse({emails:[input.email],role:input.role,country:input.country}));
  }
  if(area==='approvals' && key && method==='POST') return decideApproval(store,user,key,z.object({action:z.enum(['approve','reject']),overrideReason:short.optional()}).parse(body));
  if(area==='payments' && key==='interswitch-form' && method==='POST') {
    const input=z.object({route:short,reference:short}).parse(body);
    return interswitchForm(store,user,input.route,input.reference);
  }
  if(area==='payments' && key==='reconcile' && method==='POST') {
    const input=z.object({route:short,reference:short,transaction:short.optional()}).parse(body);
    return reconcile(store,input.route,input.reference,user,input.transaction);
  }
  if(area==='invoices' && key && action==='checkout' && method==='POST') return checkout(store,user,key,z.object({method:z.enum(['card','bank_transfer','mobile_money'])}).parse(body).method);
  if(area==='invoices' && key && action==='transfer' && method==='POST') {
    const invoice=await one(store,'SELECT * FROM invoices WHERE id=$1',[key]);
    if(!invoice) throw new NotFoundException();
    requireRole(user,['finance','school_owner','school_admin','school_billing'],invoice.country,invoice.tenant_id);
    const input=z.object({reference:short,amount:z.number().int().positive().max(1_000_000_000_000)}).parse(body);
    return store.transaction(async db=>{
      const result=await db.query(`INSERT INTO payments(id,invoice_id,country,provider,reference,currency,amount,state)
        VALUES($1,$2,$3,'offline',$4,$5,$6,'reported') ON CONFLICT DO NOTHING RETURNING id`,
        [id(),invoice.id,invoice.country,invoice.country+':'+input.reference,invoice.currency,input.amount]);
      if(!result.rows.length) throw new BadRequestException('This transfer reference is already recorded.');
      await audit(db,user.email,'payment.reported',invoice.number,invoice.country,invoice.tenant_id);
      return {ok:true,id:result.rows[0].id};
    });
  }
  if(area==='tenants' && key) {
    const tenant=await getTenant(store,key);
    if(action==='identity'&&method==='GET'){
      requireRole(user,['ops','school_owner','school_admin'],tenant.country,tenant.id);
      return schoolIdentity(store,tenant);
    }
    if(action==='appearance'&&method==='POST')return saveAppearance(store,user,key,appearanceInput.parse(body));
    if(action==='identity'&&method==='POST')return saveCommunity(store,user,key,communityInput.parse(body));
    if(action==='logos'&&method==='POST')return changeSchoolLogo(store,user,key,logoInput.parse(body));
    if(action==='export' && method==='POST') {
      requireRole(user,['ops','school_owner'],tenant.country,tenant.id);
      return store.transaction(async db=>{
        const tables=['campuses','grants','agreements','student_counts','invoices','tickets'];
        const records=Object.fromEntries(await Promise.all(tables.map(async table=>[table,(await db.query('SELECT * FROM '+table+' WHERE tenant_id=$1',[tenant.id])).rows])));
        await db.query('UPDATE tenants SET exported_at=now() WHERE id=$1',[tenant.id]);
        await audit(db,user.email,'school.exported',tenant.name,tenant.country,tenant.id);
        return {tenant,records};
      });
    }
    if(tenant.status==='archived') throw new BadRequestException('This school account is archived.');
    if(action==='location'&&method==='POST'){
      requireRole(user,['ops','school_owner','school_admin'],tenant.country,tenant.id);
      const input=z.object({regionCode:short,districtCode:short}).parse(body);
      const location=schoolLocation(tenant.country,input.regionCode,input.districtCode);
      return store.transaction(async db=>{
        const updated=await db.query("UPDATE tenants SET profile=profile||$2::jsonb WHERE id=$1 AND status<>'archived' RETURNING id",[key,json(location)]);
        if(!updated.rows.length)throw new BadRequestException('This school is archived.');
        await changed(db,key,'tenant.location.changed');
        await audit(db,user.email,'school.location_updated',location.regionName+' · '+location.districtName,tenant.country,key);
        return {ok:true};
      });
    }
    if(action==='profile' && method==='POST') {
      requireRole(user,['ops','school_owner','school_admin'],tenant.country,tenant.id);
      const input=tenantEditSchema.parse(body);
      return store.transaction(async db=>{
        await db.query('UPDATE tenants SET name=$2,profile=profile||$3::jsonb WHERE id=$1',[key,input.name,json(input)]);
        await changed(db,key,'tenant.updated');
        await audit(db,user.email,'school.updated',input.name,tenant.country,key);
        return {ok:true};
      });
    }
    if(action==='campuses' && method==='POST') {
      requireRole(user,['ops','school_owner','school_admin'],tenant.country,tenant.id);
      const input=z.object({name:short,address:content}).parse(body);
      return store.transaction(async db=>{
        await db.query('INSERT INTO campuses VALUES($1,$2,$3,$4,$5)',[id(),key,tenant.country,input.name,input.address]);
        await changed(db,key,'tenant.campus.changed');
        return {ok:true};
      });
    }
    if(action==='invite' && method==='POST') {
      requireRole(user,['ops','school_owner'],tenant.country,tenant.id);
      const input=inviteSchema.parse(body);
      return store.transaction(db=>schoolInvite(db,tenant,input.email,input.role));
    }
    if(action==='agreements' && method==='POST') {
      if(next) {
        requireRole(user,['school_owner'],tenant.country,tenant.id);
        return store.transaction(db=>acceptAgreement(db,tenant,next,user.subject));
      }
      requireRole(user,['finance'],tenant.country);
      return store.transaction(db=>agreementDraft(db,tenant,agreementSchema.parse(body)));
    }
    if(action==='approvals' && method==='POST') return requestApproval(store,user,tenant,approvalSchema.parse(body));
    if(action==='counts' && method==='POST') {
      requireRole(user,['finance','school_owner','school_admin','school_billing'],tenant.country,tenant.id);
      const input=z.object({period:z.iso.date(),count:z.number().int().min(0).max(1_000_000),approve:z.boolean().default(false)}).parse(body);
      const approved=input.approve && can(user,['finance'],tenant.country);
      return store.transaction(async db=>{
        await db.query('SELECT id FROM tenants WHERE id=$1 FOR UPDATE',[key]);
        const previous=await one(db,'SELECT MAX(revision)::int AS revision FROM student_counts WHERE tenant_id=$1 AND period=$2',[key,input.period]);
        await db.query('INSERT INTO student_counts VALUES($1,$2,$3,$4,$5,$6,now(),$7)',
          [key,tenant.country,input.period,(previous?.revision||0)+1,input.count,approved?'finance':'school',approved]);
        await audit(db,user.email,approved?'count.approved':'count.reported',tenant.name+' · '+input.period,tenant.country,key);
        return {ok:true,approved};
      });
    }
  }
  if(area==='tickets' && key) {
    if(method==='POST'&&action==='assignment')return assignTicket(store,user,key,assignmentInput.parse(body));
    if(method==='POST'&&action==='drafts'){const v=draftInput.parse(body);return saveDraft(store,user,key,v.body,v);}
    const ticket=await one(store,'SELECT * FROM tickets WHERE id=$1',[key]);
    if(!ticket) throw new NotFoundException();
    requireRole(user,['ops','support','school_owner','school_admin','school_support'],ticket.country,ticket.tenant_id);
    const staff=can(user,['ops','support'],ticket.country);
    if(method==='GET'&&action==='drafts'&&next){
      const draft=await one(store,'SELECT id,body,internal,format,files FROM support_drafts WHERE id=$1 AND ticket_id=$2 AND subject=$3 AND (NOT internal OR $4)',[next,key,user.subject,staff]);
      if(!draft)throw new NotFoundException('Draft not found.');
      return draft;
    }
    if(method==='GET' && !action)return ticketDetails(store,user,key);
    if(method==='POST' && action==='reply')return postReply(store,user,key,replySchema.parse(body));
    if(method==='POST' && action==='update')return updateTicket(store,user,key,supportUpdate.parse(body));
    if(method==='POST' && action==='attachment') {
      const input=applicationFileSchema.extend({internal:z.boolean().default(false)}).parse(body);
      if(input.internal && !staff) throw new BadRequestException('Internal files are for staff.');
      const object=await writeAttachment(ticket.country,input.type,input.data);
      const file=id();
      await store.query('INSERT INTO attachments(id,ticket_id,tenant_id,country,object_key,filename,content_type,internal,scanned_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,now())',[file,key,ticket.tenant_id,ticket.country,object,input.filename,input.type,input.internal]);
      return {id:file};
    }
  }
  if(area==='attachments' && key && method==='GET') {
    const file=await one(store,'SELECT * FROM attachments WHERE id=$1',[key]);
    if(!file) throw new NotFoundException();
    const roles=file.ticket_id?file.internal?['ops','support']:['ops','support','school_owner','school_admin','school_support']:['ops'];
    requireRole(user,roles,file.country,file.tenant_id||undefined);
    res.setHeader('Content-Type',file.content_type);
    res.setHeader('Content-Disposition',"attachment; filename*=UTF-8''"+encodeURIComponent(file.filename));
    res.setHeader('X-Content-Type-Options','nosniff');
    res.send(await readClearedAttachment(store,file));
    return;
  }
  throw new NotFoundException();
}
