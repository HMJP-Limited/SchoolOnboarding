import {writeFile} from 'node:fs/promises';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {InMemoryTransport} from '@modelcontextprotocol/sdk/inMemory.js';
import {Store} from '../server/db';
import {createAdministrationMcp} from '../server/mcp';
import {mcpAccessCatalog} from '../server/mcp-access';

const actor={subject:'documentation',email:'docs@example.test',memberships:[{role:'owner',country:null,tenant_id:null}],scopes:['schoolops.read']};
const store=await Store.open({url:'',local:'memory://'});
const server=createAdministrationMcp(store,actor);
const client=new Client({name:'documentation',version:'1'});
try{
  const [consumer,provider]=InMemoryTransport.createLinkedPair();
  await server.connect(provider);
  await client.connect(consumer);
  const {tools}=await client.listTools();
  const features=mcpAccessCatalog(actor).features;
  const entries=tools.map(tool=>{
    const feature=features.find(f=>f.identifier===tool.name);
    if(!feature)throw new Error('Missing access entry for '+tool.name);
    return {...tool,scope:feature.scope,access:feature.access};
  }).sort((a,b)=>a.name<b.name?-1:1);
  const reference={endpoint:'/api/mcp',requiredConnectionScope:'schoolops.read',tools:entries};
  await writeFile(new URL('./administration-tools.json',import.meta.url),JSON.stringify(reference,null,2)+'\n');
}finally{await client.close();await server.close();await store.close();}
