import {createServer,request} from 'node:http';
import {spawn} from 'node:child_process';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {createHash,randomUUID} from 'node:crypto';
import {exportJWK,generateKeyPair,SignJWT} from 'jose';
import {chromium} from 'playwright-core';

const root=fileURLToPath(new URL('../../',import.meta.url));
async function listen(server){
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  return 'http://127.0.0.1:'+server.address().port;
}
async function port(){
  const s=createServer();const url=await listen(s);
  await new Promise(resolve=>s.close(resolve));return new URL(url).port;
}

// A loopback-only issuer for the synthetic school and staff identities. Exercise the portal's
// authorization-code callback, PKCE, signature verification and invite binding.
async function localIdentity(origin){
  const {publicKey,privateKey}=await generateKeyPair('RS256');
  const jwk={...await exportJWK(publicKey),kid:'journey'};
  const codes=new Map();
  const s=createServer(async(req,res)=>{
    try{
      const url=new URL(req.url,issuer),p=url.searchParams;
      if(url.pathname.endsWith('/certs'))return res.end(JSON.stringify({keys:[jwk]}));
      if(url.pathname.endsWith('/auth')){
        const email=p.get('login_hint');
        if(p.get('redirect_uri')!==origin+'/api/auth/callback'||!/^journey-([a-z]{2})-(higher|k12|staff)@example\.test$/.test(email))throw Error();
        const broker=p.get('kc_idp_hint')||undefined;
        if(broker&&!['google','microsoft'].includes(broker))throw Error();
        const code=randomUUID();codes.set(code,{email,broker,nonce:p.get('nonce'),challenge:p.get('code_challenge')});
        const callback=new URL(p.get('redirect_uri'));callback.search=new URLSearchParams({code,state:p.get('state')});
        res.writeHead(302,{location:callback.href});return res.end();
      }
      if(req.method==='POST'&&url.pathname.endsWith('/token')){
        let body='';for await(const chunk of req)body+=chunk;
        const data=new URLSearchParams(body),code=data.get('code'),record=codes.get(code);codes.delete(code);
        if(!record||createHash('sha256').update(data.get('code_verifier')||'').digest('base64url')!==record.challenge)throw Error();
        const jwt=await new SignJWT({email:record.email,email_verified:true,schoolops_identity_version:'1',schoolops_idp:record.broker,nonce:record.nonce}).setProtectedHeader({alg:'RS256',kid:'journey'})
          .setIssuer(issuer).setAudience('school-portal').setSubject(record.email).setIssuedAt().setExpirationTime('2m').sign(privateKey);
        return res.end(JSON.stringify({id_token:jwt}));
      }
      res.writeHead(404);res.end();
    }catch{res.writeHead(400);res.end();}
  });
  const issuer=await listen(s);
  const mcpToken=(subject,scope)=>new SignJWT({scope,schoolops_identity_version:'1'}).setProtectedHeader({alg:'RS256',kid:'journey'})
    .setIssuer(issuer).setAudience('schoolops-admin-mcp').setSubject(subject).setIssuedAt().setExpirationTime('2m').sign(privateKey);
  return {issuer,server:s,mcpToken};
}
export async function withPortal(run){
  const scratch=await mkdtemp(join(tmpdir(),'schoolops-journey-'));
  const children=[],servers=[];let browser;
  try{
    const apiPort=await port(),webPort=await port();
    const gateway=createServer((req,res)=>{
      const upstream=request({hostname:'127.0.0.1',port:req.url.startsWith('/api/')?apiPort:webPort,path:req.url,method:req.method,headers:req.headers},response=>{
        res.writeHead(response.statusCode,response.headers);response.pipe(res);
      });upstream.on('error',()=>{res.writeHead(503);res.end();});req.pipe(upstream);
    });
    servers.push(gateway);const origin=await listen(gateway);
    const idp=await localIdentity(origin);servers.push(idp.server);
    // A fresh database, directory and environment prevent real delivery and
    // keep all synthetic school data outside the developer's working copy.
    const env={PATH:process.env.PATH,HOME:scratch,TMPDIR:scratch,DEMO_MODE:'true',DEMO_DB:'memory://',PUBLIC_URL:origin,
      APPROVED_INTEGRATION_HOSTS:'hooks.example.test',API_PORT:apiPort,OIDC_ISSUER:idp.issuer,OIDC_CONNECTIONS:JSON.stringify({providers:[{provider:'google'},{provider:'microsoft'}]}),NEXT_TELEMETRY_DISABLED:'1',TSX_TSCONFIG_PATH:join(root,'tsconfig.api.json')};
    function start(args,cwd){
      const child=spawn(process.execPath,args,{cwd,env,stdio:['ignore','ignore','inherit']});children.push(child);return child;
    }
    start(['--import',import.meta.resolve('tsx'),join(root,'test/browser/registration-server.ts')],scratch);
    start([join(root,'node_modules/next/dist/bin/next'),'start','-H','127.0.0.1','-p',webPort],root);
    for(const path of ['/api/ready','/apply']){
      let ok=false;
      for(let i=0;i<160;i++){if(children.some(p=>p.exitCode!==null))throw Error('Journey server exited');
        ok=await fetch(origin+path).then(r=>r.ok).catch(()=>false);if(ok)break;await delay(250);}
      if(!ok)throw Error('Timed out starting '+path);
    }
    browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,args:['--disable-dev-shm-usage']});
    async function receipt(address){
      for(let i=0;i<80;i++){
        const links=await readFile(join(scratch,'test-mail.json'),'utf8').then(JSON.parse).catch(()=>({}));
        if(links[address])return links[address];await delay(125);
      }
      throw Error('The synthetic registration receipt did not arrive.');
    }
    await run(browser,origin,idp.mcpToken,receipt);
  }finally{
    if(browser)await browser.close();
    for(const child of children){if(child.exitCode===null&&child.signalCode===null){
      const ended=new Promise(resolve=>child.once('exit',resolve));child.kill();const timeout=setTimeout(()=>child.kill('SIGKILL'),4000);await ended;clearTimeout(timeout);}}
    for(const s of servers){s.closeAllConnections();await new Promise(resolve=>s.close(resolve));}
    await rm(scratch,{recursive:true,force:true});
  }
}
