'use client';
import {Skeleton} from './skeleton';
import {useEffect,useState,type FormEvent} from 'react';
import {api,Table,type Item} from './components';

export function AccessGroups({root,tenant,members,countries,roles}:{root:string;tenant?:string;members:Item[];countries:Item[];roles:[string,[string,string]][]}){
  const [groups,setGroups]=useState<Item[]>(),[edit,setEdit]=useState<Item>(),[selected,setSelected]=useState<string[]>([]);
  const [message,setMessage]=useState(''),[busy,setBusy]=useState(false),[revision,refresh]=useState(0);
  useEffect(()=>{let current=true;api<Item[]>(root+'/access-groups').then(rows=>{if(current)setGroups(rows);}).catch(e=>{if(current)setMessage(e.message);});return ()=>{current=false;};},[root,revision,members]);
  function open(group:Item){setEdit(group);setSelected(group.members||[]);setMessage('');}
  async function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(!edit)return;
    const data=new FormData(event.currentTarget);
    await change({action:'save',id:edit.id,revision:edit.revision,name:data.get('name'),role:data.get('role'),country:data.get('country')||null,members:selected});
  }
  async function change(body:Item){
    setBusy(true);setMessage('');
    try{await api(root+'/access-groups',body);setEdit(undefined);refresh(n=>n+1);setMessage('Access groups updated.');}
    catch(e){setMessage((e as Error).message);refresh(n=>n+1);}finally{setBusy(false);}
  }
  return <section className="card"><div className="card-head"><div><h2>Access groups</h2><p>Give several team members an additional role. Each member keeps their existing country limits.</p></div><button type="button" className="button secondary" onClick={()=>open({})}>New group</button></div>
    {!groups&&!message&&<Skeleton label="Loading access groups…"/>}{!!groups?.length&&<div className="table-wrap"><Table head={['Group','Role','Scope','Members','']}>{groups.map(g=><tr key={g.id}><td>{g.name}</td><td>{roles.find(([role])=>role===g.role)?.[1][0]}</td><td>{g.country||'All assigned countries'}</td><td>{g.members.length}</td><td><button className="button secondary small" onClick={()=>open(g)}>Edit group</button></td></tr>)}</Table></div>}
    {edit&&<form className="padded admin-stack" key={edit.id||'new'} onSubmit={save}><div className="form-grid">
      <label className="field">Group name<input name="name" maxLength={100} required defaultValue={edit.name}/></label>
      <label className="field">Group role<select name="role" defaultValue={edit.role}>{roles.filter(([role])=>!['owner','school_owner'].includes(role)).map(([role,[label]])=><option key={role} value={role}>{label}</option>)}</select></label>
      {!tenant&&<label className="field">Group country<select name="country" defaultValue={edit.country||''}><option value="">All assigned countries</option>{countries.map(c=><option value={c.code} key={c.code}>{c.name}</option>)}</select></label>}
    </div><fieldset><legend>Group members</legend>{members.filter(m=>m.status!=='revoked').map(m=><label className="check-line" key={m.id}><input type="checkbox" checked={selected.includes(m.id)} onChange={e=>setSelected(old=>e.target.checked?[...old,m.id]:old.filter(id=>id!==m.id))}/>{m.email} · {m.role} {m.country||''}</label>)}</fieldset>
    <div className="inline-tools"><button className="button primary" disabled={busy}>Save group</button><button type="button" className="button secondary" onClick={()=>setEdit(undefined)}>Cancel</button>
      {edit.id&&<button className="button secondary" type="button" disabled={busy} onClick={()=>{if(window.confirm('Remove this group and all access it grants?'))void change({action:'remove',id:edit.id,revision:edit.revision});}}>Remove group</button>}</div></form>}
    {message&&<p className="padded" role="status">{message}</p>}</section>;
}
