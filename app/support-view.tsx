'use client';
import {WorkItem} from '@schoolops/ui/layouts';
import {StatusBadge} from '@schoolops/ui/records';
import {Skeleton} from './skeleton';
import { useEffect,useState,type FormEvent } from 'react';
import Link,{useFilter} from './workspace-link';
import {RichMessage,TicketComposer,MarkdownEditor} from './support-editor';
import {TicketTeamPanel} from './ticket-team';
import { ArrowLeft,ArrowRight,BookOpen,Clock,Headphones,MessageSquare,Paperclip,Plus,Send } from 'lucide-react';
import { api,Badge,Control,Country,date,Empty,SearchField,Table,title,type Item,type ModalData } from './components';
import type { actions as actionFactory } from './actions';

type Actions=ReturnType<typeof actionFactory>;
type Run=(path:string,body:unknown,message?:string)=>Promise<Item>;
type Show=(modal:ModalData)=>void;
const teams=['General','Billing','Onboarding','Technical'];
const states=['open','in_progress','waiting_school','resolved'];
const choices=(items:string[])=>items.map(value=>({value,label:title(value)}));


export function Support({data,country,countryName,actions,ticketId,run,show}:{data:Item;country:string;countryName:(value:string)=>string;actions:Actions;ticketId?:string;run:Run;show:Show}) {
  const timestamp=(value:string)=>new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',timeZone:data.actor.timezone||undefined,timeZoneName:'short'}).format(new Date(value));
  const [search,setSearch]=useState('');
  const [state,setState]=useFilter('status','all');
  const [team,setTeam]=useState('');
  const [assignee,setAssignee]=useFilter('assignment','all');
  const [page,setPage]=useState(0);
  const [mode,setMode]=useState('inbox');
  const [pageResult,setPageResult]=useState<{filter:string;value:Item}>();
  const [detail,setDetail]=useState<Item>();
  const [content,setContent]=useState<{path:string;entries:Item[]}>();
  const [contentError,setContentError]=useState('');
  const [error,setError]=useState('');
  const [editing,setEditing]=useState<Item|null>(null);
  const [refreshCount,refresh]=useState(0);
  const staff=data.actor.owner||data.actor.memberships.some((m:Item)=>['ops','support'].includes(m.role)&&(!m.country||!country||m.country===country));
  const item=detail?.ticket.id===ticketId?detail?.ticket:undefined;
  const canAssign=!!detail?.team&&!!item;
  const filter=new URLSearchParams({q:search,state,offset:String(page*30),...(country?{country}:{}),...(team?{team}:{}),
    ...(assignee==='mine'?{owner:data.actor.email}:assignee==='unassigned'?{owner:''}:assignee==='participating'?{participating:'me'}:{})}).toString();
  const contentPath='/v1/support-content'+(country?'?country='+country:'');
  const queue=pageResult?.filter===filter?pageResult.value:undefined;
  const entries=content?.path===contentPath?content.entries:undefined;
  useEffect(()=>{
    let current=true;setError('');
    const load=()=>api(ticketId?'/v1/tickets/'+ticketId:'/v1/tickets?'+filter)
      .then(value=>{if(current){if(ticketId)setDetail(value);else setPageResult({filter,value});setError('');}})
      .catch(e=>{if(current)setError(e.message);});
    const timeout=setTimeout(()=>void load(),search&&!ticketId?300:0);
    const interval=setInterval(()=>void load(),12000);
    return ()=>{current=false;clearTimeout(timeout);clearInterval(interval);};
  },[ticketId,filter,refreshCount,search]);
  useEffect(()=>{
    let current=true;
    setContentError('');
    api<Item[]>(contentPath).then(entries=>{if(current)setContent({path:contentPath,entries});}).catch(e=>{if(current)setContentError(e.message);});
    return ()=>{current=false;};
  },[contentPath,refreshCount]);
  function createContent(existing?:Item){setEditing(existing||{country:country||(data.actor.owner?'':data.countries[0]?.code),kind:'article',title:'',body:'',published:true});}
  if(editing)return <><div className="page-head"><div><h1>{editing.id?'Edit help content':'Create help content'}</h1></div></div><form className="card padded admin-stack" onSubmit={async e=>{e.preventDefault();try{await run('/v1/support-content',editing,'Support content saved.');setEditing(null);refresh(x=>x+1);setError('');}catch(err){setError((err as Error).message);}}}>
    <label className="field"><span>Country scope</span><select disabled={!!editing.id} value={editing.country} onChange={e=>setEditing({...editing,country:e.target.value})}>{data.actor.owner&&<option value="">Company-wide</option>}{data.countries.map((c:Item)=><option key={c.code} value={c.code}>{c.name}</option>)}</select></label>
    <label className="field"><span>Content type</span><select value={editing.kind} onChange={e=>setEditing({...editing,kind:e.target.value})}><option value="article">Help article</option><option value="template">Canned response</option></select></label>
    <label className="field"><span>Title</span><input required maxLength={160} value={editing.title} onChange={e=>setEditing({...editing,title:e.target.value})}/></label>
    <MarkdownEditor label="Content" value={editing.body} onChange={body=>setEditing({...editing,body})} max={12000}/>
    <label><input type="checkbox" checked={editing.published} onChange={e=>setEditing({...editing,published:e.target.checked})}/> Published</label>
    {error&&<p className="error" role="alert">{error}</p>}<div className="inline-tools"><button className="button primary" disabled={!editing.body.trim()}>Save content</button><button type="button" className="button secondary" onClick={()=>setEditing(null)}>Cancel</button></div></form></>;
  if(ticketId)return <><Link href="/support" className="back"><ArrowLeft size={16}/>Support inbox</Link>
    {error&&<p className="error" role="alert">{error}</p>}{item?<><div className="page-head"><div><h1>{item.title}</h1><p>{countryName(item.country)} · Opened {date(item.created_at)}</p></div>
      <div className="page-actions"><StatusBadge tone={item.state==='resolved'?'success':'neutral'}>{title(item.state)}</StatusBadge>{canAssign&&<button className="button secondary" onClick={()=>show({
        title:'Manage ticket',fields:[{name:'state',label:'Status',value:item.state,options:choices(states)},
          {name:'team',label:'Team',value:item.team,options:choices(teams)},
          {name:'priority',label:'Priority',value:item.priority,options:choices(['normal','high','urgent'])}],
        onSubmit:async values=>{await run('/v1/tickets/'+item.id+'/update',{...values,owner:item.owner||'',revision:item.routing_revision},'Ticket updated.');refresh(x=>x+1);},
      })}>Manage ticket</button>}</div></div>
      <WorkItem propertiesLabel="Ticket details" properties={<section className="card ticket-meta"><div className="card-head"><h2>Ticket details</h2><Clock size={18}/></div>
        <dl>{[['Team',item.team],['Assigned to',item.owner||'Unassigned'],['Priority',title(item.priority)],
          ['First response due',item.due_at?timestamp(item.due_at):'—'],['First response',item.first_response_at?timestamp(item.first_response_at):'Awaiting reply'],
          ['Resolution due',item.resolution_due_at?timestamp(item.resolution_due_at):'—'],['Resolved',item.resolved_at?timestamp(item.resolved_at):'—'],
        ].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        {canAssign&&detail?.team&&<TicketTeamPanel ticket={item} team={detail.team} email={data.actor.email} refresh={()=>refresh(x=>x+1)}/>}
        {item.escalated_at&&<p className="notice">Escalated after an SLA deadline.</p>}
      </section>}><section className="card"><div className="card-head"><div><h2>Conversation</h2><p>Replies and attachments for this ticket.</p></div><span className="metric-icon mint"><MessageSquare size={18}/></span></div>
        <div className="thread">{detail?.messages.map((message:Item)=><article className={message.internal?'private-note':''} key={message.id}>
          <div><strong>{message.author}</strong><small>{timestamp(message.created_at)}{message.internal?' · Internal note':''}</small></div><RichMessage body={message.body} format={message.format}/>
        {detail?.attachments.filter((f:Item)=>f.message_id===message.id).map((f:Item)=><a key={f.id} href={'/api/v1/attachments/'+f.id}><Paperclip size={14}/> {f.filename}</a>)}</article>)}{detail?.attachments.filter((f:Item)=>!f.message_id).map((file:Item)=><a key={file.id} href={'/api/v1/attachments/'+file.id}><Paperclip size={14}/> {file.filename}</a>)}</div>
        <TicketComposer key={item.id} ticket={item} staff={!!canAssign} drafts={detail?.drafts||[]} entries={entries||[]} refresh={()=>refresh(x=>x+1)}/>
      </section></WorkItem></>:!error&&<Skeleton kind="thread" label="Loading ticket…"/>}</>;
  return <>
    <div className="page-head"><div><h1>Support</h1><p>Manage school conversations, response targets, and help content.</p>{staff&&<Link href="/support/routing">Routing and alerts</Link>}</div>
      <div className="page-actions">{mode==='help'&&staff?<button className="button primary" onClick={()=>createContent()}><Plus size={16}/>Create content</button>:
        <button className="button primary" disabled={!data.tenants.length} onClick={actions.createTicket}><Plus size={16}/>New ticket</button>}</div></div>
    <div className="tabs"><button className={'tab '+(mode==='inbox'?'selected':'')} onClick={()=>setMode('inbox')}>Inbox</button><button className={'tab '+(mode==='help'?'selected':'')} onClick={()=>setMode('help')}>Help centre</button></div>
    {error&&<p className="error" role="alert">{error}</p>}
    {mode==='help'?<div className="market-grid">{!entries?<Skeleton kind="cards" label="Loading help articles…" error={contentError}/>:entries.length?entries.filter(e=>staff||e.kind==='article').map(e=><section className="card country-card" key={e.id}>
      <div className="country-card-top"><span className="metric-icon mint"><BookOpen size={18}/></span><div><h2>{e.title}</h2><p>{e.kind==='article'?'Help article':'Canned response'} · {e.country?countryName(e.country):'All countries'}</p></div></div>
      <p className="preserve help-excerpt">{e.body}</p>
      <div className="inline-tools settings-space"><button className="button secondary small" onClick={()=>show({title:e.title,detail:<RichMessage body={e.body}/>,cancel:'Close'})}>Read</button>
        {staff&&(e.country||data.actor.owner)&&<button className="button secondary small" onClick={()=>createContent(e)}>Edit</button>}</div>
    </section>):<Empty text="No help articles published yet."/>}</div>:<section className="card">
      <div className="table-tools inbox-tools"><SearchField value={search} onChange={value=>{setSearch(value);setPage(0);}} placeholder="Search tickets and replies…"/>
        <select aria-label="Ticket status" value={state} onChange={event=>{setState(event.target.value);setPage(0);}}><option value="all">All statuses</option><option value="unresolved">All open tickets</option><option value="priority">High priority open tickets</option>{choices(states).map(o=><option key={o.value} value={o.value}>{o.label}</option>)}</select>
        {staff&&<><select aria-label="Team" value={team} onChange={event=>{setTeam(event.target.value);setPage(0);}}><option value="">All teams</option>{teams.map(value=><option key={value}>{value}</option>)}</select>
          <select aria-label="Ticket assignment" value={assignee} onChange={event=>{setAssignee(event.target.value);setPage(0);}}><option value="all">All assignments</option><option value="mine">Assigned to me</option><option value="participating">My ticket team</option><option value="unassigned">Unassigned</option></select></>}
      </div>
      {!queue?(!error&&<Skeleton label="Loading support inbox…"/>):queue.items.length?<Table compact="tickets" head={['Ticket','Country','Team','Priority','Next deadline','Status','']}>{queue.items.map((row:Item)=><tr key={row.id}><td><Link className="record" href={'/support/'+row.id}>
        <span className="metric-icon mint"><Headphones size={16}/></span><span><strong>{row.title}</strong><small>{row.school_name}</small></span>
      </Link></td><td><Country code={row.country} name={countryName(row.country)}/></td><td>{row.team}<small className="block">{row.owner||'Unassigned'}</small></td><td><Badge value={row.priority}/></td>
        <td>{row.state==='resolved'?'—':date(row.first_response_at?row.resolution_due_at:row.due_at)}{row.escalated_at&&row.state!=='resolved'&&<small className="block">Escalated</small>}</td><td><Badge value={row.state}/></td><td><Link href={'/support/'+row.id} className="icon-button" aria-label={'Open '+row.title}><ArrowRight size={16}/></Link></td></tr>)}</Table>:<Empty text="No tickets match your filters."/>}
      {(page>0||queue?.hasMore)&&<div className="card-footer pagination"><button className="button secondary small" disabled={page===0} onClick={()=>setPage(x=>x-1)}>Previous</button>
        <span>Page {page+1}</span><button className="button secondary small" disabled={!queue?.hasMore} onClick={()=>setPage(x=>x+1)}>Next</button></div>}
    </section>}
  </>;
}
