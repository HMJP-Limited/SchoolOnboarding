import {allowedHost} from './operations';

export const headerModes=['bearer','x-api-key','api-key'] as const;
export function deliveryEndpoint(value:string){
  const url=new URL(value);
  if(url.protocol!=='https:'||url.hash||url.search||!allowedHost(value))
    throw new Error('Use an HTTPS endpoint on APPROVED_INTEGRATION_HOSTS with credentials supplied in a header.');
  return url.href;
}
const variables=['to','sender','subject','body','html','replyTo'];
export function messagePayload(template:string,values:Record<string,string>){
  const root=JSON.parse(template);
  if(!root||typeof root!=='object'||Array.isArray(root))throw new Error('Enter a JSON object for the request body.');
  const used=new Set<string>();
  function render(value:unknown,depth:number):unknown{
    if(depth>15)throw new Error('The JSON template is nested too deeply.');
    if(Array.isArray(value))return value.map(item=>render(item,depth+1));
    if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([key,item])=>[key,render(item,depth+1)]));
    if(typeof value!=='string')return value;
    return value.replace(/\{\{([^{}]*)\}\}/g,(_,name:string)=>{
      if(!variables.includes(name))throw new Error('Unknown message template field.');
      used.add(name);
      return values[name]||'';
    });
  }
  const result=render(root,0) as object;
  if(!used.has('to')||!used.has('body')&&!used.has('html'))throw new Error('Include {{to}} and either {{body}} or {{html}}.');
  return result;
}
