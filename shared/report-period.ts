export type ReportCadence='daily'|'weekly'|'monthly'|'quarterly'|'semiannual'|'annual'|'custom';
export function addDays(day: string, count: number) {
  const value = new Date(day + 'T00:00:00Z');
  value.setUTCDate(value.getUTCDate() + count);
  return value.toISOString().slice(0,10);
}
export function nextBoundary(start:string,frequency:ReportCadence,days:number,anchor:number){
  if(frequency==='daily'||frequency==='weekly'||frequency==='custom')return addDays(start,frequency==='daily'?1:frequency==='weekly'?7:days);
  const date=new Date(start+'T00:00:00Z');
  const month=date.getUTCMonth()+{monthly:1,quarterly:3,semiannual:6,annual:12}[frequency];
  const end=new Date(Date.UTC(date.getUTCFullYear(),month+1,0));
  end.setUTCDate(Math.min(anchor,end.getUTCDate()));
  return end.toISOString().slice(0,10);
}
