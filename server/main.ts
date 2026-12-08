import {mcpAccessCatalog} from './mcp-access';
import {schoolIdentity,saveCommunity,changeSchoolLogo,communityInput,logoInput} from './school-identity';
import {regions,districts,schoolLocation} from './geography';
import {geographicFilter,geographicReport} from './geographic-report';
import {registrySettings,setFormat,setInvoiceFormat,invoiceFormatInput,formatInput,saveSchoolType,typeInput} from './school-registry';
import {rulesForm,rulesEdit,editRules} from './intake-rules';
import {applicationFiles,decideFile,decisionSchema,renewFile,schoolDocuments} from './intake-documents';
import {management} from './management';
import 'reflect-metadata';
import { All, BadRequestException, ForbiddenException, UnauthorizedException, Controller, Module, NotFoundException, Req, Res } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { z, ZodError } from 'zod';
import { demo, id, json, one, Store } from './db';
import { readConnections } from './identity-connections';
import { actor, demoMailbox, rememberDemoMailbox, applicantSession, assertSafeOrigin, demoSession, finishLogin, logout, redeemInvite, session, startLogin, type Request, type Response } from './auth';
import { addDays, anyOperator, can, getTenant, requireRole, today } from './policy';
import { applicationSchema, approvalSchema, countrySchema, decideApproval, inviteSchema, marketSchema, publicMarkets, requestApproval, reviewApplication, reviewSchema, saveMarket,
  schoolInvite, snapshot, submitApplication, submitTicket, tenantEditSchema, ticketSchema, verifyApplication } from './operations';
import { acceptAgreement, agreementDraft, agreementSchema } from './billing';
import { audit, changed, notify } from './events';
import { checkout, interswitchForm, paymentWebhook, reconcile, routeSchema, saveRoute, testPaymentRoute } from './payments';
import { integration } from './integration';
import { media, readAttachment, writeAttachment } from './files';
import { seed } from './seed';
import {createSchedule,schedules,scheduleInput,stopSchedule} from './report-schedules';
import { reports,reportFilters } from './reports';
import { brandingUpload, publicBrand, removeBrand, requireScope, scopeSchema, settings, settingsPatch, slotSchema, updateSettings, uploadBrand } from './settings';
import { calculateInvoice, invoiceProfileSchema, invoiceSettings, saveInvoiceProfile } from './tax';
import { verifyMessagingSubscription,communicationWebhook, listProviders, providerSchema, saveProvider, testProvider } from './communications';
import { contentList,contentSchema,inboundReply,postReply,replySchema,saveContent,searchSchema,searchTickets,supportUpdate,ticketDetails,updateTicket } from './support';
import { exportSchema,exportStatus,fetchExport,requestExport } from './exports';
import { invoiceDocument,verifyInvoice } from './documents';
import { handleMcp,protectedResource } from './mcp';
import { applicantLogin, applicantAccounts, applicantProfile, saveApplicantProfile, endApplicantSessions, applicantList, workspaceDrafts, resumeDraft, applicantDetail, applicantFile, corrections, correctApplication, mobileNumber, requestAccess, requestMobile, respond, saveDocument, thread, upload, useAccess, verifyMobile } from './applicant';
import { startWorker } from './worker';
import { importSettlements,reviewSettlement,settlementImport,settlementReview,settlements } from './settlements';
import { saveSupportRule,supportRule,supportRules } from './support-routing';
import { dashboardTotals,directory,directoryFilter,directoryKinds } from './directories';
import { readiness } from './health';
import { draftSchema,intakeDelivery,intakeRecoverySchema,intakeStatus,linkSchema,readIntakeDraft,recoverIntake,resendIntakeAsOperator,saveIntakeDraft } from './intake';
import { inviteTeam,manageMember,memberActionSchema,teamInviteSchema,teamMembers } from './team';
import { merchantAccountSchema,paymentRuleSchema,paymentRouting,saveMerchantAccount,savePaymentRule } from './payment-routing';
import { classifyTenant,classificationSchema,hostingCatalog,hostingRegionSchema,placementSchema,savePlacement,saveRegion } from './hosting';
import { deliveryFilters,deliveryHistory,deploymentIdentity,integrationOverview,issueCredentialSchema,issueDeploymentCredential,queueTestWebhook,replayDelivery,revokeDeploymentCredential } from './integration-operations';

let store:Store;
const short=z.string().trim().min(1).max(180);
const content=z.string().trim().min(1).max(6500);
const applicationFileSchema=z.object({filename:short,type:z.enum(media),data:z.string().max(2_800_000)});

async function handle(req:Request,res:Response) {
  res.setHeader('Cache-Control','no-store');
  const url=new URL(req.originalUrl,'http://internal');
  const path=url.pathname.split('/').filter(Boolean).slice(1).map(decodeURIComponent);
  const method=req.method;
  if(method==='POST' && path[0]==='v1' && path[1]==='payments' && path[2]==='interswitch-return' && path[3]) {
    const data=z.object({txnref:short}).parse(req.body);
    res.redirect('/checkout-return?route='+encodeURIComponent(path[3])+'&reference='+encodeURIComponent(data.txnref));
    return;
  }
  assertSafeOrigin(req);
  if(method==='GET' && path.join('/')==='health') return {status:'ok'};
  if(method==='GET' && path.join('/')==='ready') {
    const result=await readiness(store);
    res.status(result.status==='ok'?200:503).json({status:result.status});
    return;
  }
  if(path[0]==='auth') {
    if(method==='GET' && path[1]==='login') return startLogin(req,res,store);
    if(method==='GET' && path[1]==='callback') return finishLogin(req,res,store);
    if(method==='POST' && path[1]==='logout') return logout(res,!!(await session(req,store))?.applicantId);
    if(method==='POST' && path[1]==='demo') {if((await session(req,store))?.applicantId)throw new ForbiddenException();return demoSession(z.object({role:short}).parse(req.body).role,res);}
    if(method==='GET' && path[1]==='account' && process.env.OIDC_ISSUER){
      res.redirect(process.env.OIDC_ISSUER.replace(/\/$/,'')+'/account/');
      return;
    }
    if(method==='GET' && path[1]==='session') {
      const user=await session(req,store);
      return {signedIn:Boolean(user),hasPortalAccess:Boolean(user?.memberships.length),onboardingOnly:!!user?.applicantId,providers:process.env.OIDC_ISSUER?readConnections().providers.map(({alias,label,provider})=>({alias,label,provider})):[],demo,identityConfigured:Boolean(process.env.OIDC_ISSUER)};
    }
  }
  if(path[0]==='mcp'&&path.length===1)return handleMcp(store,req,res);
  if(path[0]==='.well-known'&&path[1]==='oauth-protected-resource'&&method==='GET')return protectedResource();
  if(path[0]!=='v1') throw new NotFoundException();
  const [,area,key,action,next]=path;
  if(area==='invoice-verification'&&key&&!action&&method==='GET'){
    res.setHeader('Cache-Control','no-store');res.setHeader('X-Robots-Tag','noindex');
    return verifyInvoice(store,key);
  }
  if(area==='geography'&&key&&method==='GET'){
    const country=countrySchema.parse(key);
    return action?districts(country,action):regions(country);
  }
  if(area==='markets' && method==='GET') return publicMarkets(store);
  if(area==='apply' && method==='POST' && !key){
    const {mailbox,...result}=await submitApplication(store,applicationSchema.parse(req.body),demoMailbox(req));
    if(mailbox)rememberDemoMailbox(res,mailbox);
    return result;
  }
  if(area==='apply' && method==='POST' && key==='draft'){
    if(action==='read')return readIntakeDraft(store,linkSchema.parse(req.body).token);
    const {mailbox,...result}=await saveIntakeDraft(store,draftSchema.parse(req.body));
    if(mailbox)rememberDemoMailbox(res,mailbox);
    return result;
  }
  if(area==='apply' && method==='POST' && key==='status') return intakeStatus(store,linkSchema.parse(req.body).token);
  if(area==='apply' && method==='POST' && key==='recover') return recoverIntake(store,intakeRecoverySchema.parse(req.body));
  if(area==='apply' && method==='POST' && key==='verify'){
    const result=await verifyApplication(store,linkSchema.parse(req.body).token);
    applicantSession(res,result.account);
    return {id:result.id,updateUrl:result.updateUrl};
  }
  if(area==='applicant'&&key==='access'&&method==='POST'){
    if(action==='redeem'){
      applicantSession(res,await useAccess(store,linkSchema.parse(req.body).token));
      return {ok:true};
    }
    if(!action)return requestAccess(store,applicantLogin.parse(req.body),demoMailbox(req));
  }
  if(area==='payments' && key==='webhook' && action && method==='POST') return paymentWebhook(store,action,req);
  if(area==='sms-deployments'&&key&&action==='connection'&&method==='GET')return deploymentIdentity(store,req,key);
  if(area==='sms' && key && action) return integration(req,store,key,action);
  if(area==='school-logos'&&key&&method==='GET'){
    const file=await one(store,'SELECT object_key,content_type FROM school_logos WHERE id=$1',[key]);
    if(!file)throw new NotFoundException('School logo not found.');
    res.setHeader('Content-Type',file.content_type);
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Cache-Control','public, max-age=300');
    res.send(await readAttachment(file.object_key));
    return;
  }
  if(area==='brand'&&key==='assets'&&action&&method==='GET'){
    const file=await one(store,`SELECT a.* FROM brand_assets a WHERE a.id=$1 AND EXISTS (
      SELECT 1 FROM portal_settings s WHERE s.scope=a.scope AND s.brand->>a.slot=a.id)`,[action]);
    if(!file)throw new NotFoundException('Brand asset not found.');
    res.setHeader('Content-Type',file.content_type);
    res.setHeader('Cache-Control','public, max-age=300');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.send(await readAttachment(file.object_key));
    return;
  }
  if(area==='brand'&&method==='GET')return publicBrand(store,scopeSchema.parse(url.searchParams.get('country')||'global'));
  if(area==='communications'&&key==='webhook'&&action&&method==='GET'){
    res.setHeader('Content-Type','text/plain');res.send(await verifyMessagingSubscription(store,action,url.searchParams));return;
  }
  if(area==='communications'&&key==='webhook'&&action&&method==='POST')return communicationWebhook(store,action,req);
  if(area==='communications'&&key==='inbound'&&action&&method==='POST')return inboundReply(store,action,req);
  const user=await actor(req,store);
  if(area==='applicant'){
    if(!key&&method==='GET')return {accounts:await applicantAccounts(store,user),applications:await applicantList(store,user),drafts:await workspaceDrafts(store,user)};
    if(key==='accounts'&&action&&method==='POST'){
      if(next==='profile')return saveApplicantProfile(store,user,action,applicantProfile.parse(req.body));
      if(next==='end-sessions'){
        const result=await endApplicantSessions(store,user,action);
        if(result.endedCurrent)logout(res,true);
        return result;
      }
    }
    if(key==='drafts'&&action&&method==='POST')return resumeDraft(store,user,action);
    if(key&&!action&&method==='GET')return applicantDetail(store,user,key);
    if(key&&method==='POST'){
      if(action==='mobile')return requestMobile(store,user,key,z.object({phone:mobileNumber}).parse(req.body).phone);
      if(action==='verify-mobile')return verifyMobile(store,user,key,z.object({code:z.string().regex(/^\d{6}$/)}).parse(req.body).code);
      if(action==='details')return correctApplication(store,user,key,corrections.parse(req.body));
      if(action==='documents')return saveDocument(store,user,key,upload.parse(req.body));
      if(action==='reply'){
        const reply=z.object({body:z.string().trim().min(1).max(4000),queryId:short}).parse(req.body);
        return respond(store,user,key,reply.body,reply.queryId);
      }
    }
    if(action==='documents'&&next&&method==='GET'){
      const file=await applicantFile(store,user,key,next);
      res.setHeader('Content-Type',file.content_type);
      res.setHeader('X-Content-Type-Options','nosniff');
      res.setHeader('Content-Disposition',"attachment; filename*=UTF-8''"+encodeURIComponent(file.filename));
      res.send(await readAttachment(file.object_key));
      return;
    }
    throw new NotFoundException();
  }
  if(user.applicantId&&area==='invite')throw new UnauthorizedException('Sign in to the school portal to accept this invitation.');
  if(user.applicantId)throw new ForbiddenException('Applicant workspace only.');
  if(!user.memberships.length&&area!=='invite')throw new UnauthorizedException('Use your invitation or an approved organizational sign-in method.');
  if(area==='mcp-access'&&!key&&method==='GET')return mcpAccessCatalog(user);
  if(area==='school-registry'){
    if(method==='GET'&&!key)return registrySettings(store,user);
    if(method==='POST'&&key==='invoice-format')return setInvoiceFormat(store,user,invoiceFormatInput.parse(req.body).format);
    if(method==='POST'&&key==='format')return setFormat(store,user,formatInput.parse(req.body).format);
    if(method==='POST'&&key==='types')return saveSchoolType(store,user,typeInput.parse(req.body),action);
  }
  if(area==='geographic-report'&&method==='GET')return geographicReport(store,user,geographicFilter.parse(Object.fromEntries(url.searchParams)));
  if(area==='intake-rules'&&key&&action){
    const country=countrySchema.parse(key),sector=z.enum(['k12','higher']).parse(action);
    if(method==='GET'&&!next)return rulesForm(store,user,country,sector);
    if(method==='POST'&&(next==='draft'||next==='publish'))return editRules(store,user,country,sector,rulesEdit.parse(req.body),next==='publish');
  }
  if(area==='applications'&&key&&action==='document-decisions'&&next&&method==='POST')return decideFile(store,user,key,next,decisionSchema.parse(req.body));
  if(area==='tenants'&&key&&action==='documents'){
    if(method==='GET'&&!next)return schoolDocuments(store,user,key);
    if(method==='POST'&&next)return renewFile(store,user,key,next,upload.parse(req.body));
    if(method==='GET'&&next){
      const docs=await schoolDocuments(store,user,key);
      if(!docs.files.some(f=>f.id===next))throw new NotFoundException();
      const f=await one(store,'SELECT * FROM attachments WHERE id=$1',[next]);
      res.setHeader('Content-Type',f!.content_type);
      res.setHeader('Content-Disposition',"attachment; filename*=UTF-8''"+encodeURIComponent(f!.filename));
      res.setHeader('X-Content-Type-Options','nosniff');res.send(await readAttachment(f!.object_key));return;
    }
  }
  if(area==='management'&&key)return management(store,user,method,key,action,next,url.searchParams,req.body);
  if(area==='team'){
    const school=key==='schools'?action:undefined;
    const command=school?next:key;
    if(command==='invite'&&method==='POST')return inviteTeam(store,user,teamInviteSchema.parse(req.body),school);
    if(command==='members'&&method==='POST'){
      const member=school?path[5]:action;
      if(member)return manageMember(store,user,member,memberActionSchema.parse(req.body),school);
    }
    if(!command&&method==='GET')return teamMembers(store,user,school);
  }
  if(area==='settlements'){
    if(method==='GET'){
      const filter=z.object({country:countrySchema.optional(),currency:z.string().regex(/^[A-Z]{3}$/).optional()}).parse(Object.fromEntries(url.searchParams));
      return settlements(store,user,filter.country,filter.currency);
    }
    if(method==='POST'&&key==='import')return importSettlements(store,user,settlementImport.parse(req.body));
    if(method==='POST'&&key&&action==='review')return reviewSettlement(store,user,key,settlementReview.parse(req.body).note);
  }
  if(area==='support-rules'){
    if(method==='GET')return supportRules(store,user);
    if(method==='POST')return saveSupportRule(store,user,supportRule.parse(req.body));
  }
  if(area==='system-health'&&method==='GET'){requireRole(user,[]);return readiness(store);}
  if(area==='payment-routing'){
    if(method==='GET'&&!key)return paymentRouting(store,user);
    if(method==='POST'&&key==='accounts')return saveMerchantAccount(store,user,merchantAccountSchema.parse(req.body),action);
    if(method==='POST'&&key==='rules'&&action&&next==='test')return testPaymentRoute(store,user,action,z.object({email:z.email()}).parse(req.body).email);
    if(method==='POST'&&key==='rules')return savePaymentRule(store,user,paymentRuleSchema.parse(req.body),action);
  }
  if(area==='tenants'&&key&&action==='classification'&&method==='POST')return classifyTenant(store,user,key,classificationSchema.parse(req.body));
  if(area==='hosting'){
    if(method==='GET'&&!key)return hostingCatalog(store,user);
    if(method==='POST'&&key==='regions')return saveRegion(store,user,hostingRegionSchema.parse(req.body),action);
    if(method==='POST'&&key==='placements'&&action)return savePlacement(store,user,countrySchema.parse(action),placementSchema.parse(req.body));
  }
  if(area==='operations-overview'&&!key&&method==='GET'){
    if(!anyOperator(user))throw new ForbiddenException();
    return dashboardTotals(store,user,z.string().regex(/^[A-Z]{2}$/).optional().parse(url.searchParams.get('country')||undefined));
  }
  if(area==='integration-ops'){
    if(method==='GET'&&!key)return integrationOverview(store,user,deliveryFilters.parse(Object.fromEntries(url.searchParams)));
    if(method==='GET'&&key==='deliveries'&&action)return deliveryHistory(store,user,action);
    if(method==='POST'&&key==='deliveries'&&action&&next==='replay')return replayDelivery(store,user,action);
    if(method==='POST'&&key==='deployments'&&action&&next==='test')return queueTestWebhook(store,user,action);
    if(method==='POST'&&key==='deployments'&&action&&next==='credentials'){
      const credential=path[5];
      if(credential&&path[6]==='revoke')return revokeDeploymentCredential(store,user,action,credential);
      if(!credential)return issueDeploymentCredential(store,user,action,issueCredentialSchema.parse(req.body));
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
    if(method==='POST'&&!action)return updateSettings(store,user,scope,settingsPatch.parse(req.body));
    if(method==='POST'&&action==='brand')return uploadBrand(store,user,scope,brandingUpload.parse(req.body));
    if(method==='POST'&&action==='clear-asset')return removeBrand(store,user,scope,z.object({slot:slotSchema}).parse(req.body).slot);
    if(method==='POST'&&action==='invoices'&&scope!=='global')return saveInvoiceProfile(store,user,scope,invoiceProfileSchema.parse(req.body));
    if(method==='POST'&&action==='tax-preview'&&scope!=='global'){
      const preview=z.object({date:z.iso.date(),profile:invoiceProfileSchema.optional(),amount:z.number().int().min(0).max(1_000_000_000_000),taxCode:z.string().max(32).optional(),withholding:z.boolean().optional()}).parse(req.body);
      const config=preview.profile||(await invoiceSettings(store,scope,{},preview.date)).config;
      return calculateInvoice([{label:'Example invoice line',amount:preview.amount,taxCode:preview.taxCode}],config,preview.withholding);
    }
  }
  if(area==='providers'){
    if(method==='GET')return listProviders(store,user);
    if(method==='POST'&&!key)return saveProvider(store,user,providerSchema.parse(req.body));
    if(method==='POST'&&action==='test')return testProvider(store,user,key,z.object({to:short}).parse(req.body).to);
  }
  if(area==='routes'&&key&&action==='test'&&method==='POST')return testPaymentRoute(store,user,key,z.object({email:z.email()}).parse(req.body).email);
  if(area==='reports'){
    if(key==='schedules'&&!action&&method==='GET')return schedules(store,user);
    if(key==='schedules'&&!action&&method==='POST')return createSchedule(store,user,scheduleInput.parse(req.body));
    if(key==='schedules'&&action&&next==='stop'&&method==='POST')return stopSchedule(store,user,action);
    if(!key&&method==='GET')return reports(store,user,reportFilters.parse(Object.fromEntries(url.searchParams)));
    if(key==='exports'&&method==='POST')return requestExport(store,user,exportSchema.parse(req.body));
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
    const kind=z.enum(['invoice','receipt','credit']).parse(url.searchParams.get('kind')||'invoice');
    const file=await invoiceDocument(store,user,key,kind,url.searchParams.get('reference')||undefined);
    res.setHeader('Content-Type','application/pdf');res.setHeader('Content-Disposition','attachment; filename="'+file.filename+'"');
    res.send(file.bytes);return;
  }
  if(area==='support-content'&&method==='GET')return contentList(store,user,url.searchParams.get('country')?countrySchema.parse(url.searchParams.get('country')):undefined);
  if(area==='support-content'&&method==='POST')return saveContent(store,user,contentSchema.parse(req.body));
  if(area==='tickets'&&!key&&method==='GET')return searchTickets(store,user,searchSchema.parse(Object.fromEntries(url.searchParams)));
  if(area==='directory'&&key&&method==='GET')return directory(store,user,z.enum(directoryKinds).parse(key),directoryFilter.parse(Object.fromEntries(url.searchParams)));
  if(area==='dashboard' && method==='GET') return snapshot(store,user,url.searchParams.get('country')?countrySchema.parse(url.searchParams.get('country')):undefined,url.searchParams.get('school')||undefined);
  if(area==='invite' && method==='POST') return redeemInvite(store,user,z.object({token:short}).parse(req.body).token);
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
    const market=marketSchema.parse(req.body);
    if(!key)return saveMarket(store,user,market);
    if(key==='create')return saveMarket(store,user,{...market,deployment:undefined},'create');
    if(countrySchema.parse(key)!==market.code)throw new BadRequestException('Country code is permanent.');
    return saveMarket(store,user,{...market,deployment:undefined},'update');
  }
  if(area==='routes' && method==='POST') return saveRoute(store,user,routeSchema.parse(req.body));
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
  if(area==='applications' && key && action==='resend' && method==='POST') return resendIntakeAsOperator(store,user,key,z.object({kind:z.enum(['verification','status','invitation'])}).parse(req.body).kind);
  if(area==='applications' && key && action==='review' && method==='POST') return reviewApplication(store,user,key,reviewSchema.parse(req.body));
  if(area==='tickets' && !key && method==='POST') return submitTicket(store,user,ticketSchema.parse(req.body));
  if(area==='controls' && method==='POST') {
    requireRole(user,[]);
    const data=z.discriminatedUnion('key',[
      z.object({key:z.literal('approvals'),value:z.enum(['two_person','direct','owner'])}),
      z.object({key:z.literal('outage'),value:z.enum(['live','short','long'])}),
    ]).parse(req.body);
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
    const input=z.object({name:short,tenants:z.array(short).min(1).max(50)}).parse(req.body);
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
    const input=z.object({email:z.email(),role:z.enum(['ops','finance','support']),country:countrySchema.nullable()}).parse(req.body);
    return inviteTeam(store,user,teamInviteSchema.parse({emails:[input.email],role:input.role,country:input.country}));
  }
  if(area==='approvals' && key && method==='POST') return decideApproval(store,user,key,z.object({action:z.enum(['approve','reject']),overrideReason:short.optional()}).parse(req.body));
  if(area==='payments' && key==='interswitch-form' && method==='POST') {
    const input=z.object({route:short,reference:short}).parse(req.body);
    return interswitchForm(store,user,input.route,input.reference);
  }
  if(area==='payments' && key==='reconcile' && method==='POST') {
    const input=z.object({route:short,reference:short,transaction:short.optional()}).parse(req.body);
    return reconcile(store,input.route,input.reference,user,input.transaction);
  }
  if(area==='invoices' && key && action==='checkout' && method==='POST') return checkout(store,user,key,z.object({method:z.enum(['card','bank_transfer','mobile_money'])}).parse(req.body).method);
  if(area==='invoices' && key && action==='transfer' && method==='POST') {
    const invoice=await one(store,'SELECT * FROM invoices WHERE id=$1',[key]);
    if(!invoice) throw new NotFoundException();
    requireRole(user,['finance','school_owner','school_admin','school_billing'],invoice.country,invoice.tenant_id);
    const input=z.object({reference:short,amount:z.number().int().positive().max(1_000_000_000_000)}).parse(req.body);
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
    if(action==='identity'&&method==='POST')return saveCommunity(store,user,key,communityInput.parse(req.body));
    if(action==='logos'&&method==='POST')return changeSchoolLogo(store,user,key,logoInput.parse(req.body));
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
      const input=z.object({regionCode:short,districtCode:short}).parse(req.body);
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
      const input=tenantEditSchema.parse(req.body);
      return store.transaction(async db=>{
        await db.query('UPDATE tenants SET name=$2,profile=profile||$3::jsonb WHERE id=$1',[key,input.name,json(input)]);
        await changed(db,key,'tenant.updated');
        await audit(db,user.email,'school.updated',input.name,tenant.country,key);
        return {ok:true};
      });
    }
    if(action==='campuses' && method==='POST') {
      requireRole(user,['ops','school_owner','school_admin'],tenant.country,tenant.id);
      const input=z.object({name:short,address:content}).parse(req.body);
      return store.transaction(async db=>{
        await db.query('INSERT INTO campuses VALUES($1,$2,$3,$4,$5)',[id(),key,tenant.country,input.name,input.address]);
        await changed(db,key,'tenant.campus.changed');
        return {ok:true};
      });
    }
    if(action==='invite' && method==='POST') {
      requireRole(user,['ops','school_owner'],tenant.country,tenant.id);
      const input=inviteSchema.parse(req.body);
      return store.transaction(db=>schoolInvite(db,tenant,input.email,input.role));
    }
    if(action==='agreements' && method==='POST') {
      if(next) {
        requireRole(user,['school_owner'],tenant.country,tenant.id);
        return store.transaction(db=>acceptAgreement(db,tenant,next,user.subject));
      }
      requireRole(user,['finance'],tenant.country);
      return store.transaction(db=>agreementDraft(db,tenant,agreementSchema.parse(req.body)));
    }
    if(action==='approvals' && method==='POST') return requestApproval(store,user,tenant,approvalSchema.parse(req.body));
    if(action==='counts' && method==='POST') {
      requireRole(user,['finance','school_owner','school_admin','school_billing'],tenant.country,tenant.id);
      const input=z.object({period:z.iso.date(),count:z.number().int().min(0).max(1_000_000),approve:z.boolean().default(false)}).parse(req.body);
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
    const ticket=await one(store,'SELECT * FROM tickets WHERE id=$1',[key]);
    if(!ticket) throw new NotFoundException();
    requireRole(user,['ops','support','school_owner','school_admin','school_support'],ticket.country,ticket.tenant_id);
    const staff=can(user,['ops','support'],ticket.country);
    if(method==='GET' && !action)return ticketDetails(store,user,key);
    if(method==='POST' && action==='reply')return postReply(store,user,key,replySchema.parse(req.body));
    if(method==='POST' && action==='update')return updateTicket(store,user,key,supportUpdate.parse(req.body));
    if(method==='POST' && action==='attachment') {
      const input=applicationFileSchema.extend({internal:z.boolean().default(false)}).parse(req.body);
      if(input.internal && !staff) throw new BadRequestException('Internal files are for staff.');
      const object=await writeAttachment(ticket.country,input.type,input.data);
      const file=id();
      await store.query('INSERT INTO attachments(id,ticket_id,tenant_id,country,object_key,filename,content_type,internal) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[file,key,ticket.tenant_id,ticket.country,object,input.filename,input.type,input.internal]);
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
    res.send(await readAttachment(file.object_key));
    return;
  }
  throw new NotFoundException();
}

@Controller('api')
class ApiController {
  @All('{*any}')
  async route(@Req() req:Request,@Res() res:Response) {
    try {
      const value=await handle(req,res);
      if(value!==undefined) res.json(value);
    } catch(error) {
      if(error instanceof ZodError) throw new BadRequestException(error.issues.map(issue=>issue.path.join('.')+': '+issue.message).join(' · '));
      if(typeof error==='object' && error && 'code' in error && error.code==='23505') throw new BadRequestException('A matching record already exists.');
      throw error;
    }
  }
}

@Module({controllers:[ApiController]})
class PortalModule {}

async function bootstrap() {
  if(!demo && (!process.env.AUTH_SECRET || process.env.AUTH_SECRET.length<32 || !process.env.OIDC_ISSUER || !process.env.PUBLIC_URL || !process.env.BOOTSTRAP_OWNER_EMAIL)) {
    throw new Error('Configure AUTH_SECRET, OIDC_ISSUER, PUBLIC_URL, and BOOTSTRAP_OWNER_EMAIL before starting.');
  }
  readConnections();
  store=await Store.open();
  await seed(store,demo);
  const app=await NestFactory.create<NestExpressApplication>(PortalModule,{rawBody:true,bodyParser:false});
  app.useBodyParser('json',{limit:'3mb'});
  app.useBodyParser('urlencoded',{extended:false,limit:'16kb'});
  await app.listen(Number(process.env.API_PORT||4000),process.env.API_HOST||'127.0.0.1');
  const stopWorker=(demo || process.env.RUN_INLINE_WORKER==='true')?startWorker(store):undefined;
  let shuttingDown=false;
  const shutdown=async()=>{
    if(shuttingDown)return;
    shuttingDown=true;
    try{await Promise.all([app.close(),stopWorker?.()]);}
    finally{await store.close();}
  };
  process.once('SIGTERM',()=>void shutdown());
  process.once('SIGINT',()=>void shutdown());
}

void bootstrap();
