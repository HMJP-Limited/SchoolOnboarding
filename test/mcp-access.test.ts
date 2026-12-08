import assert from 'node:assert/strict';
import {after, before, test} from 'node:test';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {InMemoryTransport} from '@modelcontextprotocol/sdk/inMemory.js';
import {Store} from '../server/db';
import {seed} from '../server/seed';
import {createAdministrationMcp} from '../server/mcp';
import {workflows} from '../server/mcp-workflows';
import {mcpTools,mcpAccessCatalog} from '../server/mcp-access';
import type {McpRole} from '../shared/mcp-access';

const read = ['schoolops.read'];
const write = [...read, 'schoolops.request'];
function operator(role:string, country:string|null, scopes=write, tenant_id:string|null=null) {
  return {subject:'test-'+role,email:role+'@example.test',memberships:[{role,country,tenant_id}],scopes};
}
const owner=operator('owner',null);
let store:Store;
before(async()=>{store=await Store.open({local:'memory://'});await seed(store,true);});
after(async()=>{await store.close();});

async function connect(actor:ReturnType<typeof operator>, check:(client:Client)=>Promise<void>){
  const client=new Client({name:'catalog-test',version:'1'});
  const server=createAdministrationMcp(store,actor);
  const [clientTransport,serverTransport]=InMemoryTransport.createLinkedPair();
  try{
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    await check(client);
  }finally{await client.close();await server.close();}
}

test('only a global company owner can inspect the MCP access catalog',()=>{
  assert.ok(mcpAccessCatalog(owner).features.length);
  for(const role of ['ops','finance','support','owner']){
    assert.throws(()=>mcpAccessCatalog(operator(role,'NG')),/access/);
  }
  for(const role of ['school_owner','school_admin','school_billing','school_support']){
    assert.throws(()=>mcpAccessCatalog(operator(role,'NG',read,'demo-school-1')),/access/);
  }
  assert.throws(()=>mcpAccessCatalog({...owner,memberships:[],applicantId:'applicant'}),/access/);
});

test('published catalog matches MCP discovery and identifies the read and write scopes',async()=>{
  const {features}=mcpAccessCatalog(owner);
  await connect(owner,async client=>{
    const {tools}=await client.listTools();
    const {resources}=await client.listResources();
    const available=features.filter(f=>f.status==='Available');
    assert.deepEqual(available.map(f=>f.identifier).sort(),[...tools.map(t=>t.name),...resources.map(r=>r.uri)].sort());
    for(const tool of tools){
      const feature=available.find(f=>f.identifier===tool.name);
      assert.equal(feature?.scope,tool.annotations?.readOnlyHint?'schoolops.read':Object.hasOwn(mcpTools,tool.name)?'schoolops.request':'schoolops.manage');
    }
    const contents=await client.readResource({uri:'schoolops://integrations/openapi'});
    assert.equal(contents.contents[0].mimeType,'application/yaml');
    for(const uri of ['schoolops://administration/guide','schoolops://administration/admissions']){
      const {contents}=await client.readResource({uri});
      assert.equal(contents[0].mimeType,'text/markdown');
      assert.ok('text' in contents[0]);
      assert.match(contents[0].text,/get_admission_policies/);
    }
    const doc=await client.readResource({uri:'schoolops://administration/tools'});
    assert.ok('text' in doc.contents[0]);
    const reference=JSON.parse(doc.contents[0].text);
    assert.equal(reference.tools.length,tools.length);
    for(const tool of tools){
      const entry=reference.tools.find((item:{name:string})=>item.name===tool.name);
      const feature=available.find(f=>f.identifier===tool.name)!;
      assert.deepEqual(entry,JSON.parse(JSON.stringify({...tool,scope:feature.scope,access:feature.access})),tool.name+' documentation differs from discovery');
    }
    assert.ok(workflows.length>100);
    assert.equal(features.filter(f=>f.status==='Pending').length,0);
    for(const feature of features.filter(f=>f.status==='Pending')){
      assert.equal(feature.identifier,undefined);
      assert.deepEqual(feature.access,{});
    }
  });
});

test('tool results enforce the published operator permissions, scopes and country grants',async()=>{
  const country={country:'NG'}, ticket={ticketId:'demo-ticket-1'}, tenant={tenantId:'demo-school-1'};
  const calls:Record<string,Record<string,unknown>>={
    get_operations_overview:country,list_schools:country,get_tenant_status:tenant,list_overdue_invoices:country,
    get_country_report:country,search_support_tickets:country,get_support_ticket:ticket,
    draft_ticket_reply:{...ticket,body:'Draft for review'},request_administration_approval:{...tenant,kind:'suspend',reason:'Test review'}
  };
  const features=mcpAccessCatalog(owner).features.filter(f=>f.identifier&&Object.hasOwn(mcpTools,f.identifier));
  for(const role of ['owner','ops','finance','support'] as McpRole[]){
    await connect(role==='owner'?owner:operator(role,'NG'),async client=>{
      for(const feature of features){
        const name=feature.identifier!;
        const financial=role==='finance' && name==='request_administration_approval';
        const args=financial?{...tenant,kind:'credit',reason:'Review',invoiceId:'invoice-fixture',reference:'credit-fixture',amount:10}:calls[name];
        assert.ok(args,'Missing test arguments for '+name);
        const result=await client.callTool({name,arguments:args});
        assert.equal(!result.isError,Boolean(feature.access[role]),role+' / '+name+' '+JSON.stringify(result.content));
        if(!result.isError&&name==='request_administration_approval')assert.match(JSON.stringify(result.content),/pending/);
        if(role==='support'&&name==='get_country_report'){
          const [{text}]=result.content as {text:string}[];
          assert.deepEqual(JSON.parse(text).finance,[]);
          assert.ok(JSON.parse(text).operations.length);
        }
      }
      if(role!=='owner'){
        const result=await client.callTool({name:'list_schools',arguments:{country:'GH'}});
        assert.equal(result.isError,true);
      }
      if(role==='ops'||role==='finance'){
        const args=role==='finance'?calls.request_administration_approval:{...tenant,kind:'credit',reason:'Review',invoiceId:'invoice-fixture',reference:'credit-fixture',amount:10};
        assert.equal((await client.callTool({name:'request_administration_approval',arguments:args})).isError,true);
      }
    });
  }
  await connect(operator('owner',null,read),async client=>{
    for(const name of ['draft_ticket_reply','request_administration_approval']){
      const result=await client.callTool({name,arguments:calls[name]});
      assert.equal(result.isError,true);
      assert.match(JSON.stringify(result.content),/scope/i);
    }
  });
});


test('expanded MCP workflows enforce the management scope and portal record permissions',async()=>{
  const granted=['schoolops.read','schoolops.manage'];
  const contact={email:'families@example.test',phone:'',admissionsEmail:'',whatsapp:'',website:'',address:'',hours:''};
  for(const [role,country,scopes,allowed] of [
    ['owner',null,read,false],['ops','GH',granted,false],['support','NG',granted,false],['ops','NG',granted,true]
  ] as const){
    await connect(operator(role,country,[...scopes]),async client=>{
      const result=await client.callTool({name:'set_school_contacts',arguments:{tenantId:'demo-school-1',body:contact}});
      assert.equal(!result.isError,allowed,JSON.stringify(result.content));
    });
  }
  await connect(operator('ops','NG',granted),async client=>{
    for(const [name,args] of [
      ['get_geographic_report',{filters:{country:'NG'}}],['search_applications',{filters:{country:'NG'}}],
      ['get_school_identity',{tenantId:'demo-school-1'}],['create_report_export',{body:{report:'operations',format:'pdf',filters:{country:'NG'}}}],
      ['get_country',{country:'NG'}],['list_agreements',{filters:{country:'NG'}}]
    ] as const){
      const result=await client.callTool({name,arguments:args});
      assert.ok(!result.isError,name+' '+JSON.stringify(result.content));
    }
    assert.equal((await client.callTool({name:'list_company_staff',arguments:{}})).isError,true);
    assert.equal((await client.callTool({name:'get_geographic_report',arguments:{filters:{country:'GH'}}})).isError,true);
  });
  await connect(operator('owner',null,granted),async client=>{
    for(const [name,args] of [
      ['list_company_staff',{}],['list_company_access_groups',{}],['get_payment_routing',{}],['list_messaging_providers',{}],
      ['get_registration_protection',{}],['get_portal_settings',{scope:'global'}],
      ['invite_company_staff',{body:{role:'ops',country:'NG',emails:['new-mcp@example.test']}}]
    ] as const){
      const result=await client.callTool({name,arguments:args});
      assert.ok(!result.isError,name+' '+JSON.stringify(result.content));
    }
  });
});
