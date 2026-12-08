import {pathToFileURL} from 'node:url';
import {applicantCases,applicantDestination,openApplicantCase} from './applicant';
import {digest} from './policy';
import {schoolCase,stage} from './registration';
import {networkSchool,recoverCase} from './registration-lifecycle';
import 'reflect-metadata';
import {findStart,admissionRequest,beginInput,beginOpen,redeemAdmission,redeemInput,requestAdmission,resumeKey} from './admission';
import {admissionCheckout,admissionStatus,checkAdmissionPayment,checkoutInput,paymentCheck} from './admission-payments';
import {intakeAllowance} from './intake-access';
import {portalAction} from './portal-actions';
import {publicCaptcha, verifyCaptcha} from './captcha';
import {regions, districts} from './geography';
import {All, BadRequestException, ForbiddenException, UnauthorizedException, Controller, Module, NotFoundException, Req, Res} from '@nestjs/common';
import {NestFactory} from '@nestjs/core';
import type {NestExpressApplication} from '@nestjs/platform-express';
import {z, ZodError} from 'zod';
import {demo, id, json, one, Store} from './db';
import {readConnections} from './identity-connections';
import {actor, demoMailbox, rememberDemoMailbox, applicantSession, assertSafeOrigin, demoSession, finishLogin, logout, session, startLogin, type Request, type Response} from './auth';
import {applicationSchema, countrySchema, publicMarkets, submitApplication, verifyApplication} from './operations';
import {checkout, paymentWebhook} from './payments';
import {integration} from './integration';
import {readClearedAttachment,readAttachment} from './files';
import {seed} from './seed';
import {publicBrand, scopeSchema} from './settings';
import {verifyMessagingSubscription, communicationWebhook} from './communications';
import {inboundReply} from './support';
import {verifyInvoice} from './documents';
import {handleMcp, protectedResource} from './mcp';
import {applicantLogin, applicantAccounts, applicantProfile, saveApplicantProfile, endApplicantSessions, applicantList, workspaceDrafts, resumeDraft, applicantDetail, applicantFile, corrections, correctApplication, mobileNumber, requestAccess, requestMobile, respond, saveDocument, upload, useAccess, verifyMobile} from './applicant';
import {startWorker} from './worker';
import {readiness} from './health';
import {draftSchema, intakeRecoverySchema, intakeStatus, linkSchema, readIntakeDraft, recoverIntake, saveIntakeDraft} from './intake';
import {deploymentIdentity} from './integration-operations';

let store:Store;
const short=z.string().trim().min(1).max(180);

async function handle(req:Request,res:Response) {
  res.setHeader('Cache-Control','no-store');
  const url=new URL(req.originalUrl,'http://internal');
  const path=url.pathname.split('/').filter(Boolean).slice(1).map(decodeURIComponent);
  const method=req.method;
  if(method==='POST' && path[0]==='v1' && path[1]==='payments' && path[2]==='interswitch-return' && path[3]) {
    const data=z.object({txnref:short}).parse(req.body);
    if(data.txnref.startsWith('adm-')){res.redirect('/apply?admissionReturn='+encodeURIComponent(data.txnref));return;}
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
  if(area==='registration-security'&&!key&&method==='GET')return publicCaptcha(store);
  if(method==='POST'&&(
    area==='registration'&&key==='recover'||
    area==='admission'&&['request','begin','redeem'].includes(key)||
    area==='apply'&&(!key||key==='recover'||key==='draft'&&action!=='read')||
    area==='applicant'&&key==='access'&&!action
  ))await verifyCaptcha(store,z.object({captchaToken:z.unknown().optional()}).parse(req.body).captchaToken);
  if(area==='registration'&&method==='POST'){
    res.setHeader('Cache-Control','no-store');
    if(key==='recover')return recoverCase(store,req.body);
    if(key==='network')return networkSchool(store,req.body);
    return schoolCase(store,key,req.body);
  }
  if(area==='admission'&&method==='POST'){
    if(key==='request')return requestAdmission(store,admissionRequest.parse(req.body));
    if(key==='begin')return beginOpen(store,beginInput.parse(req.body));
    if(key==='redeem'){
      if(!await intakeAllowance(store,'admission-redemption',req.socket?.remoteAddress||'local',100,60))throw new BadRequestException('Wait a minute before trying another code.');
      return redeemAdmission(store,redeemInput.parse(req.body));
    }
    if(key==='resume'){
      const detail=await admissionStatus(store,z.object({resume:resumeKey}).parse(req.body).resume);
      const market=(await publicMarkets(store,detail.country)).find(m=>m.code===detail.country);
      return {...detail,market};
    }
    if(key==='upload')return store.transaction(async db=>{
      const v=z.object({resume:resumeKey.optional(),draft:z.string().max(180).optional()}).parse(req.body);
      const r=v.resume?await findStart(db,v.resume,true):v.draft?await one(db,`SELECT c.* FROM admission_cases c JOIN application_drafts d ON d.admission_id=c.id WHERE (d.secret_hash=$1 OR d.workspace_hash=$1) AND d.expires_at>now() FOR UPDATE OF c`,[digest(v.draft)]):null;
      if(!r||r.state!=='started'||!await one(db,'SELECT case_id FROM registration_dossiers WHERE case_id=$1 AND erased_at IS NULL',[r.id]))throw new ForbiddenException();
      return stage(db,r,req.body);
    });
    if(key==='checkout')return admissionCheckout(store,checkoutInput.parse(req.body));
    if(key==='check-payment')return checkAdmissionPayment(store,paymentCheck.parse(req.body));
  }
  if(area==='markets' && method==='GET') return publicMarkets(store);
  if(area==='invite'&&key==='preview'&&method==='POST'){
    const {token}=linkSchema.parse(req.body);
    const invitation=await one(store,`SELECT m.role,m.country,t.name AS school FROM memberships m LEFT JOIN tenants t ON t.id=m.tenant_id
      WHERE m.invite_hash=$1 AND m.invite_expires>now() AND m.subject IS NULL AND m.revoked_at IS NULL`,[digest(token)]);
    return {invitation};
  }
  if(area==='apply' && method==='POST' && !key){
    const {mailbox,...result}=await submitApplication(store,applicationSchema.parse(req.body),demoMailbox(req));
    if(mailbox)rememberDemoMailbox(res,mailbox);
    return result;
  }
  if(area==='apply' && method==='POST' && key==='draft'){
    if(action==='read'){
      const draft=await readIntakeDraft(store,linkSchema.parse(req.body).token);
      return {...draft,market:(await publicMarkets(store,draft.country)).find(m=>m.code===draft.country)};
    }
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
      const account=await useAccess(store,linkSchema.parse(req.body).token);
      applicantSession(res,account);return {ok:true,destination:await applicantDestination(store,account.id)};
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
    if(!key&&method==='GET')return {accounts:await applicantAccounts(store,user),applications:await applicantList(store,user),drafts:await workspaceDrafts(store,user),cases:await applicantCases(store,user)};
    if(key==='accounts'&&action&&method==='POST'){
      if(next==='profile')return saveApplicantProfile(store,user,action,applicantProfile.parse(req.body));
      if(next==='end-sessions'){
        const result=await endApplicantSessions(store,user,action);
        if(result.endedCurrent)logout(res,true);
        return result;
      }
    }
    if(key==='cases'&&action&&method==='POST')return openApplicantCase(store,user,action);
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
      res.send(await readClearedAttachment(store,file));
      return;
    }
    throw new NotFoundException();
  }
  if(user.applicantId&&area==='invite')throw new UnauthorizedException('Sign in to the school portal to accept this invitation.');
  if(user.applicantId)throw new ForbiddenException('Applicant workspace only.');
  if(!user.memberships.length&&area!=='invite')throw new UnauthorizedException('Use your invitation or an approved organizational sign-in method.');
  return portalAction(store,user,method,path,url.searchParams,req.body,res);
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

export async function bootstrap(open=()=>Store.open()) {
  if(!demo && (!process.env.AUTH_SECRET || process.env.AUTH_SECRET.length<32 || !process.env.OIDC_ISSUER || !process.env.PUBLIC_URL || !process.env.BOOTSTRAP_OWNER_EMAIL)) {
    throw new Error('Configure AUTH_SECRET, OIDC_ISSUER, PUBLIC_URL, and BOOTSTRAP_OWNER_EMAIL before starting.');
  }
  readConnections();
  store=await open();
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

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)void bootstrap();
