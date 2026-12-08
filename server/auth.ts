import { BadRequestException, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { demo, type Store } from './db';
import { readConnections, permitsMembership } from './identity-connections';
import { digest, same, type Actor } from './policy';

export type Request = { method:string; url:string; originalUrl:string; headers:Record<string, string|string[]|undefined>; body:unknown; socket?:{remoteAddress?:string}; rawBody?: Buffer };
export type Response = { setHeader(name:string,value:string|string[]):void; redirect(url:string):void; status(code:number):Response; send(value:unknown):void; json(value:unknown):void };
const cookie = 'ops_session';
const lifetime = 60*60*8;
const issuer = process.env.OIDC_ISSUER?.replace(/\/$/,'');
const client = process.env.OIDC_CLIENT_ID || 'school-portal';
const publicUrl = () => process.env.PUBLIC_URL?.replace(/\/$/,'') || 'http://localhost:3000';
const authSecret = process.env.AUTH_SECRET || (demo ? randomBytes(32).toString('hex') : '');
const keyset = issuer ? createRemoteJWKSet(new URL(issuer+'/protocol/openid-connect/certs')) : undefined;
export const token = () => randomBytes(32).toString('base64url');
export function header(req: Request, name: string) {
  const value = req.headers[name];
  return typeof value === 'string' ? value : undefined;
}
function readCookie(req: Request, name: string) {
  return header(req,'cookie')?.split(';').map(s=>s.trim()).find(s=>s.startsWith(name+'='))?.slice(name.length+1) || '';
}
function sign(value: object) {
  if (!authSecret) throw new Error('AUTH_SECRET is required');
  const payload = Buffer.from(JSON.stringify(value)).toString('base64url');
  return payload+'.'+mac(payload);
}
const mac = (payload:string) => createHmac('sha256',authSecret).update(payload).digest('base64url');
function read<T extends { expiry:number }>(value: string): T | undefined {
  try {
    const [payload, signature] = value.split('.');
    if (!payload || !signature || !authSecret || !same(signature,mac(payload))) return;
    const data = JSON.parse(Buffer.from(payload,'base64url').toString());
    if (data.expiry > Date.now()) return data;
  } catch { return; }
}
function cookieValue(name: string, value: string, seconds: number) {
  return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seconds}${publicUrl().startsWith('https:')?'; Secure':''}`;
}
export function assertSafeOrigin(req: Request) {
  if (['GET','HEAD','OPTIONS'].includes(req.method) || !header(req,'origin')) return;
  const origin = header(req,'origin');
  if (demo) {
    const host = header(req,'x-forwarded-host')?.split(',')[0].trim() || header(req,'host');
    if (origin === publicUrl() || (host && (origin==='https://'+host || origin==='http://'+host)) || origin===process.env.DEMO_PREVIEW_ORIGIN) return;
  } else if (origin === publicUrl()) return;
  throw new ForbiddenException('Invalid request origin.');
}

export async function session(req: Request, store: Store): Promise<Actor | undefined> {
  const sid = read<{ subject:string; email:string; expiry:number; broker?:string; applicantId?:string; version?:number; demoRole?:string }>(readCookie(req,cookie));
  if(sid?.demoRole==='signed-out')return;
  if(sid?.applicantId){
    const match=await store.query('SELECT id FROM applicant_accounts WHERE id=$1 AND email=$2 AND session_version=$3',[sid.applicantId,sid.email,sid.version??0]);
    if(!match.rows.length)return;
    return {subject:sid.subject,email:sid.email,applicantId:sid.applicantId,memberships:[]};
  }
  if (demo && (!sid || sid.demoRole)) {
    if (sid?.demoRole === 'school') return {subject:'demo-school',email:'school1@example.test',memberships:[{role:'school_owner',tenant_id:'demo-school-1',country:'NG'}]};
    if (sid?.demoRole === 'nigeria') return {subject:'demo-nigeria',email:'nigeria@example.test',memberships:[{role:'ops',tenant_id:null,country:'NG'}]};
    return {subject:'demo-owner',email:'operator@example.test',memberships:[{role:'owner',tenant_id:null,country:null}]};
  }
  if (!sid) return;
  const result = await store.query('SELECT id,role,country,tenant_id FROM effective_memberships WHERE subject=$1 AND revoked_at IS NULL',[sid.subject]);
  const settings=readConnections();
  return {subject:sid.subject,email:sid.email,broker:sid.broker,memberships:result.rows.filter(m=>permitsMembership(settings,sid.broker,m.tenant_id))};
}
export async function actor(req: Request, store: Store) {
  const person = await session(req,store);
  if (!person) throw new UnauthorizedException('Sign in to continue.');
  return person;
}
export function demoMailbox(req:Request){
  return demo?read<{account:string;expiry:number}>(readCookie(req,'ops_demo_mailbox'))?.account:undefined;
}
export function rememberDemoMailbox(res:Response,account:string){
  if(demo)res.setHeader('Set-Cookie',cookieValue('ops_demo_mailbox',sign({account,expiry:Date.now()+14*86400000}),14*86400));
}
export function applicantSession(res:Response,account:{id:string;email:string;version:number}){
  res.setHeader('Set-Cookie',cookieValue(cookie,sign({subject:'applicant:'+account.id,email:account.email,applicantId:account.id,version:account.version,expiry:Date.now()+lifetime*1000}),lifetime));
}
export function mobileCode(nonce:string){
  const number=createHmac('sha256',authSecret).update('onboarding-mobile:'+nonce).digest().readUInt32BE();
  return (number%1_000_000).toString().padStart(6,'0');
}
export function demoSession(role: string, res: Response) {
  if (!demo || !['school','nigeria','owner'].includes(role)) throw new ForbiddenException();
  res.setHeader('Set-Cookie',cookieValue(cookie,sign({subject:'demo-role',email:'demo@example.test',demoRole:role,expiry:Date.now()+lifetime*1000}),lifetime));
  return {ok:true};
}
export async function startLogin(req: Request,res: Response,store:Store) {
  if (!issuer) throw new BadRequestException('Sign-in is not configured.');
  const state=token(), nonce=token(), verifier=token();
  const query = new URL(req.originalUrl,'http://local').searchParams;
  const broker=query.get('provider');
  if(broker!==null&&!readConnections().providers.some(p=>p.alias===broker))throw new BadRequestException('Unknown sign-in provider.');
  const requested=query.get('return');
  const returnTo=requested?.startsWith('/') && !/^\/[\\/]/.test(requested) && !/[\u0000-\u001f\u007f]/.test(requested)?requested:'/';
  const destination=new URL(returnTo,'http://internal');
  const invite=destination.pathname==='/invite'?destination.searchParams.get('token'):null;
  const invited=invite&&invite.length<=180 ? await store.query("SELECT email FROM memberships WHERE invite_hash=$1 AND invite_expires>now() AND revoked_at IS NULL",[digest(invite)]) : undefined;
  res.setHeader('Set-Cookie',cookieValue('ops_oidc',sign({state,nonce,verifier,returnTo,broker,expiry:Date.now()+600_000}),600));
  const login = new URL(issuer+'/protocol/openid-connect/auth');
  for(const [key,value] of Object.entries({client_id:client,response_type:'code',scope:'openid email profile',
    redirect_uri:publicUrl()+'/api/auth/callback',state,nonce,code_challenge_method:'S256',
    code_challenge:createHash('sha256').update(verifier).digest('base64url')})) login.searchParams.set(key,value);
  if(invited?.rows[0]?.email)login.searchParams.set('login_hint',invited.rows[0].email);
  if(broker)login.searchParams.set('kc_idp_hint',broker);
  if(broker||query.get('switch')==='1')login.searchParams.set('prompt','login');
  res.redirect(login.toString());
}
export async function finishLogin(req: Request,res: Response,store: Store) {
  const saved=read<{state:string;nonce:string;verifier:string;returnTo:string;broker?:string;expiry:number}>(readCookie(req,'ops_oidc'));
  const query=new URL(req.originalUrl,'http://local').searchParams;
  if (!keyset || !saved || !same(saved.state,query.get('state')||'')) throw new UnauthorizedException('Sign-in expired.');
  const retry=()=>{
    res.setHeader('Set-Cookie',cookieValue('ops_oidc','',0));
    res.redirect('/sign-in?'+new URLSearchParams({problem:'identity',return:saved.returnTo}));
  };
  if(!query.get('code')||query.has('error'))return retry();
  const response=await fetch(issuer+'/protocol/openid-connect/token',{
    method:'POST',body:new URLSearchParams({grant_type:'authorization_code',client_id:client,
      ...(process.env.OIDC_CLIENT_SECRET?{client_secret:process.env.OIDC_CLIENT_SECRET}:{}),
      code:query.get('code')!,redirect_uri:publicUrl()+'/api/auth/callback',code_verifier:saved.verifier}),signal:AbortSignal.timeout(12_000),
  });
  if (!response.ok) return retry();
  const data=await response.json();
  const {payload}=await jwtVerify(data.id_token,keyset,{issuer,audience:client});
  if (payload.nonce!==saved.nonce || !payload.sub || typeof payload.email!=='string' || payload.email_verified!==true) return retry();
  const email=payload.email.toLowerCase();
  const settings=readConnections();
  if(settings.providers.length && payload.schoolops_identity_version!=='1')return retry();
  const broker=payload.schoolops_idp;
  if(broker!==undefined && (typeof broker!=='string'||!settings.providers.some(p=>p.alias===broker)))return retry();
  if(saved.broker && saved.broker!==broker)return retry();
  await store.query('UPDATE memberships SET first_seen_at=COALESCE(first_seen_at,now()) WHERE subject=$1 AND revoked_at IS NULL',[payload.sub]);
  if(email===process.env.BOOTSTRAP_OWNER_EMAIL?.toLowerCase()&&permitsMembership(settings,broker,null)){
    await store.query(`UPDATE memberships SET subject=$1,first_seen_at=now() WHERE subject IS NULL AND email=$2 AND role='owner'
      AND country IS NULL AND tenant_id IS NULL AND invite_hash IS NULL AND revoked_at IS NULL`,[payload.sub,email]);
  }
  res.setHeader('Set-Cookie',[
    cookieValue('ops_oidc','',0),cookieValue(cookie,sign({subject:payload.sub,email,broker,expiry:Date.now()+lifetime*1000}),lifetime),
  ]);
  res.redirect(saved.returnTo);
}
export function logout(res: Response, applicant=false) {
  res.setHeader('Set-Cookie',demo&&applicant?cookieValue(cookie,sign({demoRole:'signed-out',expiry:Date.now()+lifetime*1000}),lifetime):cookieValue(cookie,'',0));
  if(applicant)return {ok:true};
  if(!issuer)return {ok:true};
  const end=new URL(issuer+'/protocol/openid-connect/logout');
  end.searchParams.set('client_id',client);
  end.searchParams.set('post_logout_redirect_uri',publicUrl()+'/');
  return {ok:true,logoutUrl:end.toString()};
}
export async function redeemInvite(store: Store, person: Actor, value: string) {
  if(person.applicantId)throw new UnauthorizedException('Sign in to the school portal to accept this invitation.');
  return store.transaction(async db=>{
    const match=await db.query(`SELECT id,tenant_id FROM memberships WHERE invite_hash=$1 AND invite_expires>now()
      AND email=$2 AND subject IS NULL AND revoked_at IS NULL FOR UPDATE`,[digest(value),person.email]);
    const member=match.rows[0];
    if(!member)throw new ForbiddenException('This invitation has expired or belongs to another email.');
    if(!permitsMembership(readConnections(),person.broker,member.tenant_id))throw new ForbiddenException('Use the sign-in method approved by your organization.');
    await db.query('UPDATE memberships SET subject=$1,invite_hash=NULL,invite_expires=NULL,first_seen_at=COALESCE(first_seen_at,now()) WHERE id=$2',[person.subject,member.id]);
    return {ok:true};
  });
}

export async function mcpActor(req:Request,store:Store) {
  const value=header(req,'authorization')||'';
  if(!value.startsWith('Bearer '))throw new UnauthorizedException('Supply an administration MCP access token.');
  const bearer=value.slice(7);
  if(demo && process.env.DEMO_MCP_TOKEN && same(bearer,process.env.DEMO_MCP_TOKEN)) {
    return {subject:'demo-owner',email:'operator@example.test',memberships:[{role:'owner',tenant_id:null,country:null}],scopes:['schoolops.read','schoolops.request']};
  }
  if(!keyset||!issuer)throw new UnauthorizedException('Administration identity provider is unavailable.');
  try {
    const {payload}=await jwtVerify(bearer,keyset,{issuer,audience:process.env.MCP_AUDIENCE||'schoolops-admin-mcp'});
    const scopes=typeof payload.scope==='string'?payload.scope.split(/\s+/):[];
    if(!payload.sub||!scopes.includes('schoolops.read'))throw new Error('Read scope required');
    const broker=payload.schoolops_idp;
    const settings=readConnections();
    if(settings.providers.length && payload.schoolops_identity_version!=='1')throw new Error('Missing identity configuration');
    if(broker!==undefined&&typeof broker!=='string')throw new Error('Invalid identity provider');
    if(!permitsMembership(settings,broker,null))throw new Error('Organization sign-in required');
    const memberships=(await store.query('SELECT id,role,country,tenant_id,email FROM effective_memberships WHERE subject=$1 AND tenant_id IS NULL AND revoked_at IS NULL',[payload.sub])).rows;
    if(!memberships.length)throw new Error('Operator membership required');
    return {subject:payload.sub,email:memberships[0].email,memberships,scopes};
  }catch{throw new UnauthorizedException('An authorized operator access token is required.');}
}
