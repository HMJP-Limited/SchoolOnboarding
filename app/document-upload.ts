import type {Item} from './components';

export function encodeDocument(file:File) {
  return new Promise<string>((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(String(reader.result).split(',')[1]);
    reader.onerror=reject;
    reader.readAsDataURL(file);
  });
}

export async function uploadChunks(file:File,label:string,current:Item|undefined,send:(body:Item)=>Promise<Item>,progress:(n:number)=>void){
  if(!file.size||file.size>2097152)throw new Error('Maximum 2 MB / 2 Mo maximum.');
  const bytes=await file.arrayBuffer(),checksum=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
  let offset=current?.checksum===checksum?Number(current.received):0;
  if(offset===file.size&&current?.clean)return current.id;
  let id=current?.id;
  while(offset<file.size){
    const slice=new Uint8Array(bytes.slice(offset,offset+65536));
    let binary='';for(const value of slice)binary+=String.fromCharCode(value);
    const result=await send({label,filename:file.name,mime:file.type,size:file.size,checksum,offset,chunk:btoa(binary)});
    if(result.received<=offset)throw new Error('Upload interrupted / Transfert interrompu.');
    id=result.id;offset=result.received;progress(Math.round(100*offset/file.size));
  }
  return id as string;
}
