'use client';
import { useEffect,useState,type FormEvent } from 'react';
import Link from 'next/link';
import { ArrowLeft,ArrowRight,BookOpen,Clock,Headphones,MessageSquare,Paperclip,Plus,Send } from 'lucide-react';
import { api,Badge,Control,Country,date,Empty,SearchField,Table,title,type Item,type ModalData } from './components';
import type { actions as actionFactory } from './actions';

type Actions=ReturnType<typeof actionFactory>;
type Run=(path:string,body:unknown,message?:string)=>Promise<Item>;
type Show=(modal:ModalData)=>void;
const teams=['General','Billing','Onboarding','Technical'];
const states=['open','in_progress','waiting_school','resolved'];
const choices=(items:string[])=>items.map(value=>({value,label:title(value)}));
const timestamp=(value:string)=>new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}).format(new Date(value));

export function Support({data,country,countryName,actions,ticketId,run,show}:{data:Item;country:string;countryName:(value:string)=>string;actions:Actions;ticketId?:string;run:Run;show:Show}) {
  const [search,setSearch]=useState('');
  const [state,setState]=useState('all');
  const [team,setTeam]=useState('');
  const [assignee,setAssignee]=useState('all');
  const [page,setPage]=useState(0);
  const [mode,setMode]=useState('inbox');
  const [queue,setQueue]=useState<Item>({items:[],hasMore:false});
  const [detail,setDetail]=useState<Item>();
  const [entries,setEntries]=useState<Item[]>([]);
  const [error,setError]=useState('');
  const [reply,setReply]=useState('');
  const [internal,setInternal]=useState(false);
  const [draftId,setDraftId]=useState<string>();
  const [busy,setBusy]=useState(false);
  const [refreshCount,refresh]=useState(0);
  const staff=data.actor.owner||data.actor.memberships.some((m:Item)=>['ops','support'].includes(m.role)&&(!m.country||!country||m.country===country));
  const item=detail?.ticket.id===ticketId?detail?.ticket:undefined;
  const canAssign=staff&&item&&(data.actor.owner||data.actor.memberships.some((m:Item)=>['ops','support'].includes(m.role)&&(!m.country||m.country===item.country)));
  const filter=new URLSearchParams({q:search,state,offset:String(page*30),...(country?{country}:{}),...(team?{team}:{}),
    ...(assignee==='mine'?{owner:data.actor.email}:assignee==='unassigned'?{owner:''}:{})}).toString();
  const contentPath='/v1/support-content'+(country?'?country='+country:'');
  useEffect(()=>{
    let current=true;
    const load=()=>api(ticketId?'/v1/tickets/'+ticketId:'/v1/tickets?'+filter)
      .then(value=>{if(current){if(ticketId)setDetail(value);else setQueue(value);setError('');}})
      .catch(e=>{if(current)setError(e.message);});
    const timeout=setTimeout(()=>void load(),search&&!ticketId?300:0);
    const interval=setInterval(()=>void load(),12000);
    return ()=>{current=false;clearTimeout(timeout);clearInterval(interval);};
  },[ticketId,filter,refreshCount,search]);
  useEffect(()=>{
    let current=true;
    api<Item[]>(contentPath).then(value=>{if(current)setEntries(value);}).catch(e=>{if(current)setError(e.message);});
    return ()=>{current=false;};
  },[contentPath,refreshCount]);
  useEffect(()=>{setReply('');setInternal(false);setDraftId(undefined);},[ticketId]);
  function createContent(existing?:Item) {
    show({title:existing?'Edit help content':'Create help content',fields:[
      {name:'country',label:'Country scope',value:existing?.country??country,options:[...(data.actor.owner?[{value:'',label:'Company-wide'}]:[]),...data.countries.map((m:Item)=>({value:m.code,label:m.name}))]},
      {name:'kind',label:'Content type',value:existing?.kind,options:[{value:'article',label:'Help article'},{value:'template',label:'Canned response'}]},
      {name:'title',label:'Title',required:true,value:existing?.title,full:true},{name:'body',label:'Content',value:existing?.body,type:'textarea',full:true,required:true},
      {name:'published',label:'Published',value:existing?.published??true,type:'checkbox'},
    ],onSubmit:async values=>{await run('/v1/support-content',{...values,id:existing?.id},'Support content saved.');refresh(x=>x+1);}});
  }
  async function submitReply(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();if(!reply.trim())return;
    setBusy(true);setError('');
    try{await run('/v1/tickets/'+ticketId+'/reply',{body:reply,internal,draftId},internal?'Internal note added.':'Reply sent.');setReply('');setDraftId(undefined);refresh(x=>x+1);}
    catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  async function attach(file:File) {
    setError('');
    try{
      if(file.size>2*1024*1024)throw new Error('Files must be 2 MB or smaller.');
      const data=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=reject;reader.readAsDataURL(file);});
      await run('/v1/tickets/'+item?.id+'/attachment',{filename:file.name,type:file.type,data,internal},'Attachment uploaded.');refresh(x=>x+1);
    }catch(e){setError((e as Error).message);}
  }
  if(ticketId)return <><Link href="/support" className="back"><ArrowLeft size={16}/>Support inbox</Link>
    {error&&<p className="error" role="alert">{error}</p>}{item?<><div className="page-head"><div><h1>{item.title}</h1><p>{countryName(item.country)} · Opened {date(item.created_at)}</p></div>
      <div className="page-actions"><Badge value={item.state}/>{canAssign&&<button className="button secondary" onClick={()=>show({
        title:'Manage ticket',fields:[{name:'state',label:'Status',value:item.state,options:choices(states)},
          {name:'team',label:'Team',value:item.team,options:choices(teams)},{name:'owner',label:'Assigned operator email',value:item.owner||''},
          {name:'priority',label:'Priority',value:item.priority,options:choices(['normal','high','urgent'])}],
        onSubmit:async values=>{await run('/v1/tickets/'+item.id+'/update',values,'Ticket updated.');refresh(x=>x+1);},
      })}>Manage ticket</button>}</div></div>
      <div className="ticket-layout"><section className="card"><div className="card-head"><div><h2>Conversation</h2><p>Replies and attachments for this ticket.</p></div><span className="metric-icon mint"><MessageSquare size={18}/></span></div>
        <div className="thread">{detail?.messages.map((message:Item)=><article className={message.internal?'private-note':''} key={message.id}>
          <div><strong>{message.author}</strong><small>{timestamp(message.created_at)}{message.internal?' · Internal note':''}</small></div><p className="preserve">{message.body}</p>
        </article>)}{detail?.attachments.map((file:Item)=><a key={file.id} href={'/api/v1/attachments/'+file.id}><Paperclip size={14}/> {file.filename}</a>)}</div>
        <form className="reply-composer" onSubmit={submitReply}>
          <label className="field"><span>{internal?'Internal note':'Reply to conversation'}</span><textarea rows={4} value={reply} onChange={event=>setReply(event.target.value)} required maxLength={6500}/></label>
          {canAssign&&<div className="inline-tools settings-space">
            <label className="check-list"><input type="checkbox" checked={internal} onChange={event=>setInternal(event.target.checked)}/> Internal note</label>
            <select aria-label="Insert canned response" className="composer-select" value="" onChange={event=>{const entry=entries.find(e=>e.id===event.target.value);if(entry)setReply(v=>v+(v?'\n\n':'')+entry.body);}}>
              <option value="">Insert saved response</option>{entries.filter(e=>e.kind==='template'&&e.published&&(!e.country||e.country===item.country)).map(e=><option key={e.id} value={e.id}>{e.title}</option>)}</select>
            {!!detail?.drafts.length&&<select className="composer-select" aria-label="Load saved draft" value="" onChange={event=>{const draft=detail?.drafts.find((d:Item)=>d.id===event.target.value);if(draft){setReply(draft.body);setDraftId(draft.id);}}}>
              <option value="">Load MCP draft</option>{detail?.drafts.map((d:Item)=><option key={d.id} value={d.id}>{d.body.slice(0,50)}</option>)}</select>}
          </div>}
          <div className="dialog-actions"><label className="button secondary upload"><Paperclip size={15}/>Attach file<input type="file" aria-label="Attach file" accept=".pdf,.png,.jpg,.jpeg" onChange={event=>{const file=event.currentTarget.files?.[0];event.currentTarget.value='';if(file)void attach(file);}}/></label>
            <button className="button primary" disabled={busy||!reply.trim()}><Send size={15}/>{internal?'Save note':'Send reply'}</button>
          </div>
        </form>
      </section><section className="card ticket-meta"><div className="card-head"><h2>Ticket details</h2><Clock size={18}/></div>
        <dl>{[['Team',item.team],['Assigned to',item.owner||'Unassigned'],['Priority',title(item.priority)],
          ['First response due',item.due_at?timestamp(item.due_at):'—'],['First response',item.first_response_at?timestamp(item.first_response_at):'Awaiting reply'],
          ['Resolution due',item.resolution_due_at?timestamp(item.resolution_due_at):'—'],['Resolved',item.resolved_at?timestamp(item.resolved_at):'—'],
        ].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        {item.escalated_at&&<p className="notice">Escalated after an SLA deadline.</p>}
      </section></div></>:<Empty text={error?'Ticket could not be loaded.':'Loading ticket…'}/>}</>;
  return <>
    <div className="page-head"><div><h1>Support</h1><p>Manage school conversations, response targets, and help content.</p>{staff&&<Link href="/support/routing">Routing and alerts</Link>}</div>
      <div className="page-actions">{mode==='help'&&staff?<button className="button primary" onClick={()=>createContent()}><Plus size={16}/>Create content</button>:
        <button className="button primary" disabled={!data.tenants.length} onClick={actions.createTicket}><Plus size={16}/>New ticket</button>}</div></div>
    <div className="tabs"><button className={'tab '+(mode==='inbox'?'selected':'')} onClick={()=>setMode('inbox')}>Inbox</button><button className={'tab '+(mode==='help'?'selected':'')} onClick={()=>setMode('help')}>Help centre</button></div>
    {error&&<p className="error" role="alert">{error}</p>}
    {mode==='help'?<div className="market-grid">{entries.length?entries.filter(e=>staff||e.kind==='article').map(e=><section className="card country-card" key={e.id}>
      <div className="country-card-top"><span className="metric-icon mint"><BookOpen size={18}/></span><div><h2>{e.title}</h2><p>{e.kind==='article'?'Help article':'Canned response'} · {e.country?countryName(e.country):'All countries'}</p></div></div>
      <p className="preserve help-excerpt">{e.body}</p>
      <div className="inline-tools settings-space"><button className="button secondary small" onClick={()=>show({title:e.title,detail:<p className="preserve">{e.body}</p>,cancel:'Close'})}>Read</button>
        {staff&&(e.country||data.actor.owner)&&<button className="button secondary small" onClick={()=>createContent(e)}>Edit</button>}</div>
    </section>):<Empty text="No help articles published yet."/>}</div>:<section className="card">
      <div className="table-tools inbox-tools"><SearchField value={search} onChange={value=>{setSearch(value);setPage(0);}} placeholder="Search tickets and replies…"/>
        <select aria-label="Ticket status" value={state} onChange={event=>{setState(event.target.value);setPage(0);}}><option value="all">All statuses</option>{choices(states).map(o=><option key={o.value} value={o.value}>{o.label}</option>)}</select>
        {staff&&<><select aria-label="Team" value={team} onChange={event=>{setTeam(event.target.value);setPage(0);}}><option value="">All teams</option>{teams.map(value=><option key={value}>{value}</option>)}</select>
          <select aria-label="Ticket assignment" value={assignee} onChange={event=>{setAssignee(event.target.value);setPage(0);}}><option value="all">All assignments</option><option value="mine">Assigned to me</option><option value="unassigned">Unassigned</option></select></>}
      </div>
      {queue.items.length?<Table head={['Ticket','Country','Team','Priority','Next deadline','Status','']}>{queue.items.map((row:Item)=><tr key={row.id}><td><Link className="record" href={'/support/'+row.id}>
        <span className="metric-icon mint"><Headphones size={16}/></span><span><strong>{row.title}</strong><small>{row.school_name}</small></span>
      </Link></td><td><Country code={row.country} name={countryName(row.country)}/></td><td>{row.team}<small className="block">{row.owner||'Unassigned'}</small></td><td><Badge value={row.priority}/></td>
        <td>{row.state==='resolved'?'—':date(row.first_response_at?row.resolution_due_at:row.due_at)}{row.escalated_at&&row.state!=='resolved'&&<small className="block">Escalated</small>}</td><td><Badge value={row.state}/></td><td><Link href={'/support/'+row.id} className="icon-button" aria-label={'Open '+row.title}><ArrowRight size={16}/></Link></td></tr>)}</Table>:<Empty text="No tickets match your filters."/>}
      {(page>0||queue.hasMore)&&<div className="card-footer pagination"><button className="button secondary small" disabled={page===0} onClick={()=>setPage(x=>x-1)}>Previous</button>
        <span>Page {page+1}</span><button className="button secondary small" disabled={!queue.hasMore} onClick={()=>setPage(x=>x+1)}>Next</button></div>}
    </section>}
  </>;
}
