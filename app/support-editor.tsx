'use client';
import {StatusBadge} from '@schoolops/ui/records';
import {Fragment,useId,useRef,useState} from 'react';
import {Bold,Italic,Code,List,ListOrdered,Quote,Link2,Eye,Pencil,Paperclip,Send,Save} from 'lucide-react';
import {api,type Item} from './components';

function inline(text:string){
  const parts=text.split(/(\*\*[^*\n]+\*\*|\*[^*\n]+\*|`[^`\n]+`|\[[^\]\n]+\]\(https?:\/\/[^\s)]+\))/g);
  return parts.map((part,i)=>{
    if(part.startsWith('**')&&part.endsWith('**')&&part.length>4)return <strong key={i}>{part.slice(2,-2)}</strong>;
    if(part.startsWith('*')&&part.endsWith('*')&&part.length>2)return <em key={i}>{part.slice(1,-1)}</em>;
    if(part.startsWith('`')&&part.endsWith('`')&&part.length>2)return <code key={i}>{part.slice(1,-1)}</code>;
    const link=part.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/);
    return link?<a key={i} href={link[2]} target="_blank" rel="noopener noreferrer">{link[1]}</a>:<Fragment key={i}>{part}</Fragment>;
  });
}
export function RichMessage({body,format='markdown'}:{body:string;format?:string}){
  if(format!=='markdown')return <p className="preserve">{body}</p>;
  const blocks:{kind:string;lines:string[]}[]=[];
  for(const line of body.split(/\r?\n/)){
    const kind=/^[-*] /.test(line)?'ul':/^\d+\. /.test(line)?'ol':line.startsWith('> ')?'quote':line.trim()?'p':'break';
    const value=line.replace(/^([-*] |\d+\. |> )/,'');
    if(kind==='break'||blocks.at(-1)?.kind!==kind)blocks.push({kind,lines:[]});
    if(kind!=='break')blocks.at(-1)!.lines.push(value);
  }
  return <div className="ops-rich">{blocks.map(({kind,lines},i)=>{
    if(kind==='break')return null;
    if(kind==='quote')return <blockquote key={i}>{inline(lines.join('\n'))}</blockquote>;
    if(kind==='ul'||kind==='ol'){const Tag=kind;return <Tag key={i}>{lines.map((line,j)=><li key={j}>{inline(line)}</li>)}</Tag>;}
    return <p key={i}>{inline(lines.join('\n'))}</p>;
  })}</div>;
}
export function MarkdownEditor({label,value,onChange,max=6500}:{label:string;value:string;onChange:(v:string)=>void;max?:number}){
  const [preview,setPreview]=useState(false),ref=useRef<HTMLTextAreaElement>(null),uid=useId();
  function insert(before:string,after='',fallback='text',line=false){
    const node=ref.current;if(!node)return;
    const start=node.selectionStart,end=node.selectionEnd,selection=value.slice(start,end)||fallback;
    const content=line?selection.split('\n').map((v,i)=>(before==='1. '?(i+1)+'. ':before)+v).join('\n'):before+selection+after;
    const output=value.slice(0,start)+content+value.slice(end);if(output.length>max)return;onChange(output);
    requestAnimationFrame(()=>{node.focus();node.setSelectionRange(start+before.length,start+content.length-after.length);});
  }
  const tools=[{label:'Bold',icon:Bold,run:()=>insert('**','**')},{label:'Italic',icon:Italic,run:()=>insert('*','*')},{label:'Inline code',icon:Code,run:()=>insert('`','`')},{label:'Bullet list',icon:List,run:()=>insert('- ','','item',true)},{label:'Numbered list',icon:ListOrdered,run:()=>insert('1. ','','item',true)},{label:'Quote',icon:Quote,run:()=>insert('> ','','quote',true)},{label:'Insert link',icon:Link2,run:()=>insert('[','](https://example.org)','link text')}];
  return <div><label htmlFor={uid}><strong>{label}</strong></label><div className="ops-editor"><div className="ops-toolbar" role="group" aria-label="Text formatting">{tools.map(x=><button type="button" key={x.label} title={x.label} aria-label={x.label} disabled={preview} onClick={x.run}><x.icon size={16}/></button>)}<button type="button" aria-pressed={preview} onClick={()=>setPreview(!preview)}>{preview?<Pencil size={15}/>:<Eye size={15}/>} {preview?'Write':'Preview'}</button></div>
    {preview?<div className="ops-preview">{value?<RichMessage body={value}/>:<p className="ops-muted">Nothing to preview.</p>}</div>:<textarea ref={ref} id={uid} value={value} maxLength={max} rows={5} onChange={e=>onChange(e.target.value)} onKeyDown={e=>{if((e.ctrlKey||e.metaKey)&&['b','i'].includes(e.key)){e.preventDefault();const tag=e.key==='b'?'**':'*';insert(tag,tag);}}}/>}</div></div>;
}
type PendingFile={filename:string;type:string;data:string};
type BufferState={body:string;files?:PendingFile[];id?:string;request?:string;format?:string};
export function TicketComposer({ticket,staff,drafts,entries,refresh}:{ticket:Item;staff:boolean;drafts:Item[];entries:Item[];refresh:()=>void}){
  const [internal,setInternal]=useState(false),[buffers,setBuffers]=useState<Record<string,BufferState>>({}),[outcome,setOutcome]=useState('');
  const [busy,wait]=useState(false),[error,fail]=useState(''),[notice,note]=useState('');
  const key=internal?'note':'reply',buffer=buffers[key]||{body:''};
  const path='/v1/tickets/'+encodeURIComponent(ticket.id);
  function change(body:string){setBuffers({...buffers,[key]:{...buffer,body,format:'markdown',request:undefined}});note('');}
  async function perform(fn:()=>Promise<void>){wait(true);fail('');note('');try{await fn();refresh();}catch(e){fail((e as Error).message);}finally{wait(false);}}
  async function saveDraft(){
    const d=await api(path+'/drafts',{id:buffer.id,body:buffer.body,files:buffer.files||[],internal,format:buffer.format||'markdown'});
    setBuffers({...buffers,[key]:{...buffer,id:d.id}});note('Private draft saved.');
  }
  async function send(){
    const request=buffer.request||crypto.randomUUID();
    setBuffers({...buffers,[key]:{...buffer,request}});
    await api(path+'/reply',{body:buffer.body,files:buffer.files||[],internal,draftId:buffer.id,format:buffer.format||'markdown',clientId:request,outcome:!internal&&outcome||undefined});
    setBuffers({...buffers,[key]:{body:''}});setOutcome('');note(internal?'Internal note added.':'Reply sent.');
  }
  async function upload(file:File){
    const files=buffer.files||[];
    if(files.length>=5||files.reduce((n,f)=>n+atob(f.data).length,0)+file.size>2097152)throw new Error('Choose up to five attachments totalling 2 MB or less.');
    const encoded=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=reject;reader.readAsDataURL(file);});
    setBuffers({...buffers,[key]:{...buffer,request:undefined,files:[...files,{filename:file.name,type:file.type,data:encoded}]}});note('File added to draft.');
  }
  return <form className="reply-composer admin-stack" onSubmit={e=>{e.preventDefault();if(buffer.body.trim())void perform(send);}}>
    {staff&&<div className="tabs"><button type="button" disabled={busy} className={'tab '+(!internal?'selected':'')} onClick={()=>setInternal(false)}>Public reply</button><button type="button" disabled={busy} className={'tab '+(internal?'selected':'')} onClick={()=>setInternal(true)}>Internal note</button></div>}
    <fieldset className={'plain-fieldset admin-stack reply-audience '+(internal?'staff-only':'school-visible')} disabled={busy}><div aria-live="polite"><StatusBadge tone={internal?'warning':'neutral'}>{internal?'Staff only':'Visible to school'}</StatusBadge><span> {internal?'Only authorized staff can read this note and its files.':'The school can read this message and its files after you send it.'}</span></div><MarkdownEditor key={key} label={internal?'Staff-only note':'Reply to conversation'} value={buffer.body} onChange={change}/>
    <div className="inline-tools">{staff&&<select aria-label="Insert canned response" value="" onChange={e=>{const entry=entries.find(v=>v.id===e.target.value);if(entry)change(buffer.body+(buffer.body?'\n\n':'')+entry.body);}}><option value="">Insert saved response</option>{entries.filter(e=>e.kind==='template'&&e.published&&(!e.country||e.country===ticket.country)).map(e=><option key={e.id} value={e.id}>{e.title}</option>)}</select>}
    {!!drafts.length&&<select aria-label="Load saved draft" value="" onChange={e=>{const id=e.target.value;if(id)void perform(async()=>{const d=await api(path+'/drafts/'+encodeURIComponent(id));setInternal(!!d.internal);setBuffers({...buffers,[d.internal?'note':'reply']:{body:d.body,id:d.id,format:d.format,files:d.files||[]}});});}}><option value="">Load private draft</option>{drafts.map(d=><option key={d.id} value={d.id}>{d.internal?'Note':'Reply'} · {d.body.slice(0,48)}</option>)}</select>}
    {staff&&!internal&&<select aria-label="Status after reply" value={outcome} onChange={e=>{setOutcome(e.target.value);setBuffers({...buffers,[key]:{...buffer,request:undefined}});}}><option value="">Normal reply workflow</option><option value="waiting_school">Wait for school</option><option value="resolved">Resolve after reply</option></select>}</div>
    {!!buffer.files?.length&&<ul>{buffer.files.map((f,i)=><li key={i}>{f.filename} · {internal?'Staff only':'Visible to the school when sent'} <button className="button secondary small" type="button" onClick={()=>setBuffers({...buffers,[key]:{...buffer,request:undefined,files:buffer.files?.filter((_,index)=>i!==index)}})}>Remove</button></li>)}</ul>}<div className="inline-tools"><label className="button secondary upload"><Paperclip size={15}/>Attach file<input type="file" aria-label="Attach file" accept=".pdf,.png,.jpg,.jpeg" onChange={e=>{const f=e.currentTarget.files?.[0];e.currentTarget.value='';if(f)void perform(()=>upload(f));}}/></label><button type="button" className="button secondary" disabled={!buffer.body.trim()} onClick={()=>void perform(saveDraft)}><Save size={15}/>Save draft</button><button className="button primary" disabled={!buffer.body.trim()}><Send size={15}/>{internal?'Add internal note':'Send reply'}</button></div></fieldset>
    {error&&<p role="alert" className="error">{error}</p>}{notice&&<p className="notice" role="status">{notice}</p>}</form>;
}
