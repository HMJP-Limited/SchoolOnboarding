'use client';
import { useEffect, useState } from 'react';
import { api, type Item } from './components';

type Filters={country?:string;search?:string;status?:string;sector?:string};
function directoryUrl(kind:string,filters:Filters,offset:number,limit:number){
  const params=new URLSearchParams({offset:String(offset),limit:String(limit)});
  for(const [key,value] of Object.entries(filters))if(value)params.set(key,value);
  return '/v1/directory/'+kind+'?'+params;
}
type Page={rows:Item[];hasMore:boolean};
export function useDirectory(kind:string,filters:Filters,revision:Item){
  const size=30;
  const filterKey=directoryUrl(kind,filters,0,size);
  const [cursor,setCursor]=useState({filterKey,offset:0});
  const offset=cursor.filterKey===filterKey?cursor.offset:0;
  const url=directoryUrl(kind,filters,offset,size);
  const [result,setResult]=useState<{url:string;page?:Page;error?:string}>();
  useEffect(()=>{
    let current=true;
    api<Page>(url).then(page=>{if(current)setResult({url,page});}).catch(e=>{if(current)setResult({url,error:e.message});});
    return ()=>{current=false;};
  },[url,revision]);
  const visible=result?.url===url?result:undefined;
  return {rows:visible?.page?.rows||[],error:visible?.error,loading:!visible,
    pager:<div className="inline-tools padded"><button className="button secondary small" disabled={!offset} onClick={()=>setCursor({filterKey,offset:Math.max(0,offset-size)})}>Previous</button>
      <span>Page {1+offset/size}</span><button className="button secondary small" disabled={!visible?.page?.hasMore} onClick={()=>setCursor({filterKey,offset:offset+size})}>Next</button></div>};
}
export async function exportRows(kind:string,filters:Filters){
  const rows:Item[]=[];
  let page:Page;
  do{
    page=await api<Page>(directoryUrl(kind,filters,rows.length,500));
    rows.push(...page.rows);
  }while(page.hasMore);
  return rows;
}
