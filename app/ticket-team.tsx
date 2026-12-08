'use client';
import {useState} from 'react';
import {api,title,type Item} from './components';

const labels:Record<string,string>={claim:'Claim ticket',assign:'Assign or hand off',release:'Release to queue',add:'Add collaborator',remove:'Remove collaborator',leave:'Leave ticket team'};
export function TicketTeamPanel({ticket,team,email,refresh}:{ticket:Item;team:Item;email:string;refresh:()=>void}){
  const [action,choose]=useState(''),[target,setTarget]=useState(''),[reason,setReason]=useState('');
  const [busy,wait]=useState(false),[error,fail]=useState(''),[notice,note]=useState('');
  const me=email.toLowerCase(),owner=ticket.owner?.toLowerCase();
  const collaborators:string[]=team.collaborators.map((a:Item)=>a.email);
  const actions=['assign','add',...(!owner?['claim']:[]),...(owner===me?['release']:[]),...(collaborators.includes(me)?['leave']:[]),...(collaborators.length?['remove']:[])];
  const selection=['assign','add','remove'].includes(action);
  const options:Item[]=action==='remove'?team.collaborators:team.agents.filter((a:Item)=>a.email!==owner&&(action!=='add'||!collaborators.includes(a.email)));
  async function submit(){
    wait(true);fail('');note('');
    try{await api('/v1/tickets/'+ticket.id+'/assignment',{action,email:selection?target:undefined,reason,revision:ticket.routing_revision});
      choose('');setTarget('');setReason('');note('Ticket team updated.');refresh();
    }catch(e){fail((e as Error).message);refresh();}finally{wait(false);}
  }
  return <div className="padded admin-stack"><h3>Ticket team</h3><p><strong>Owner</strong><br/>{ticket.owner||'Unassigned'}</p><p><strong>Collaborators</strong><br/>{collaborators.join(', ')||'None assigned'}</p>
    <form className="admin-stack" onSubmit={e=>{e.preventDefault();void submit();}}><label className="field"><span>Team action</span><select required value={action} onChange={e=>{choose(e.target.value);setTarget('');setReason('');note('');}}><option value="">Choose an action</option>{actions.map(a=><option key={a} value={a}>{labels[a]}</option>)}</select></label>
    {selection&&<label className="field"><span>Staff member</span><select value={target} onChange={e=>setTarget(e.target.value)} required><option value="">Choose a staff member</option>{options.map(a=><option key={a.email} value={a.email}>{a.name?a.name+' · ':''}{a.email}</option>)}</select></label>}
    {action&&<><label className="field"><span>{action==='release'||action==='assign'&&owner?'Handoff note (required)':'Team note (optional)'}</span><textarea value={reason} maxLength={700} required={action==='release'||action==='assign'&&!!owner} rows={2} onChange={e=>setReason(e.target.value)}/></label><button className="button secondary" disabled={busy}>{labels[action]}</button></>}
    </form>{error&&<p role="alert" className="error">{error}</p>}{notice&&<p role="status">{notice}</p>}
    {!!team.activity.length&&<details><summary>Staff activity ({team.activity.length})</summary><ol className="ops-activity">{team.activity.map((a:Item,i:number)=><li key={i}><strong>{labels[a.action]||title(a.action)}</strong><p>{a.detail}</p><small>{a.actor} · {new Date(a.created_at).toLocaleString()}</small></li>)}</ol></details>}
  </div>;
}
