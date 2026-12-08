'use client';
import {Skeleton} from './skeleton';
import Link from './workspace-link';
import {useEffect, useState} from 'react';
import {api} from './components';
import type {McpAccessCatalog, McpFeature} from '../shared/mcp-access';

const groups = [
  ['owner','Company owner'], ['ops','Operations'], ['finance','Finance'], ['support','Support'],
  ['school','School users'], ['applicant','Applicants']
] as const;
type Group = typeof groups[number][0];
function permission(feature:McpFeature, group:Group){
  if(group==='school'||group==='applicant')return 'None';
  return feature.access[group] || 'None';
}

export function McpAccessPage(){
  const [catalog,setCatalog]=useState<McpAccessCatalog>();
  const [error,setError]=useState('');
  const [attempt,retry]=useState(0);
  const [status,setStatus]=useState('all');
  const [group,setGroup]=useState('all');
  const [search,setSearch]=useState('');
  useEffect(()=>{
    let active=true;
    setError('');
    api<McpAccessCatalog>('/v1/mcp-access').then(data=>{if(active)setCatalog(data);})
      .catch(e=>{if(active)setError(e.message);});
    return ()=>{active=false;};
  },[attempt]);
  const term=search.trim().toLowerCase();
  const rows=catalog?.features.filter(f=>(status==='all'||f.status===status)&&[f.label,f.identifier,f.detail].some(value=>value?.toLowerCase().includes(term)))||[];
  const columns=groups.filter(([id])=>group==='all'||id===group);
  return <div className="admin-stack"><Link href="/integrations">Integrations</Link>
    <header className="page-head"><div><h1>MCP features and access</h1><p>Administration tools, resources and access by user group.</p></div></header>
    {error&&<p role="alert" className="error">{error} <button type="button" className="entry-link" onClick={()=>retry(n=>n+1)}>Retry</button></p>}
    {!catalog&&!error&&<Skeleton label="Loading MCP access…"/>}
    {catalog&&<>
      <section className="card padded admin-stack" aria-label="MCP connection">
        <div><strong>{catalog.features.filter(f=>f.kind==='Tool').length} tools · {catalog.features.filter(f=>f.kind==='Resource').length} resources · {catalog.features.filter(f=>f.status==='Pending').length} pending workflows</strong></div>
        <p>Streamable HTTP endpoint <code>{catalog.endpoint}</code>. {catalog.issuerConfigured?'The OAuth issuer is configured.':'OAuth issuer setup is pending.'}{catalog.demoTokenConfigured?' A local demo token is configured.':''}</p>
        <p>All MCP calls require <code>schoolops.read</code>. Drafts and approval requests also require <code>schoolops.request</code>. Management tools require a separate <code>schoolops.manage</code> grant. Company staff can use their assigned countries. A company-wide grant covers every market.</p>
      </section>
      <section className="card mcp-matrix">
        <div className="card-head"><div><h2>Feature access</h2><p>Select an access level to see the workflows available in its assigned countries.</p></div></div>
        <div className="padded inline-tools">
          <div className="field"><label htmlFor="mcp-search">Find a feature</label><input type="search" id="mcp-search" value={search} onChange={e=>setSearch(e.target.value)}/></div>
          <div className="field"><label htmlFor="mcp-status">Status</label><select id="mcp-status" value={status} onChange={e=>setStatus(e.target.value)}><option value="all">All statuses</option><option>Available</option><option>Pending</option></select></div>
          <div className="field"><label htmlFor="mcp-role">Access level</label><select id="mcp-role" value={group} onChange={e=>setGroup(e.target.value)}><option value="all">All access levels</option>{groups.map(([id,label])=><option value={id} key={id}>{label}</option>)}</select></div>
        </div>
        <div className="table-wrap" role="region" aria-label="MCP access matrix" tabIndex={0}>
          <table><caption className="entry-sr">MCP feature status, required scope and effective access by role</caption>
            <thead><tr><th scope="col">Feature</th><th scope="col">Status</th><th scope="col">Required scope</th>{columns.map(([id,label])=><th key={id} scope="col">{label}</th>)}</tr></thead>
            <tbody>{!rows.length&&<tr><td colSpan={3+columns.length}>No matching features.</td></tr>}{rows.map(f=><tr key={f.identifier||f.label}><th scope="row"><strong>{f.label}</strong>{f.identifier&&<code>{f.identifier}</code>}{f.detail&&<small>{f.detail}</small>}</th>
              <td>{f.status}</td><td>{f.scope?<code>{f.scope}</code>:'—'}</td>{columns.map(([id])=><td key={id}>{permission(f,id)}</td>)}</tr>)}</tbody>
          </table>
        </div>
      </section>
      <p className="subtle">School users include school owners, administrators, billing and support staff. School and applicant memberships alone grant no administration MCP access. Deployment service tokens use the integration API. Sending replies and deciding approval requests happen in the portal.</p>
    </>}
  </div>;
}
