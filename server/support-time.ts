export function supportDeadline(start:Date,hours:number,settings:{timezone:string;businessDays:number[];businessOpen:string;businessClose:string}) {
  const formatter=new Intl.DateTimeFormat('en-GB',{timeZone:settings.timezone,weekday:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  const days=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
  let cursor=new Date(Math.ceil(start.getTime()/60_000)*60_000),remaining=Math.ceil(hours*60);
  for(let i=0;i<60*24*370;i++){
    const parts=formatter.formatToParts(cursor);
    const get=(type:string)=>parts.find(part=>part.type===type)?.value||'';
    const clock=get('hour')+':'+get('minute');
    if(settings.businessDays.includes(days.indexOf(get('weekday')))&&clock>=settings.businessOpen&&clock<settings.businessClose){
      if(--remaining===0)return new Date(cursor.getTime()+60_000);
    }
    cursor=new Date(cursor.getTime()+60_000);
  }
  return new Date(start.getTime()+hours*3_600_000);
}
