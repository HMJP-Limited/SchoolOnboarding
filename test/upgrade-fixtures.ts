import { supportDeadline } from '../server/support-time';
import type { Request } from '../server/auth';
export function businessWindow() {
  return supportDeadline(new Date('2026-12-04T16:00:00Z'),3,{timezone:'UTC',businessDays:[1,2,3,4,5],businessOpen:'08:00',businessClose:'17:00'});
}
export function supportFix(mark:string):Request {
  return {method:'POST',url:'/',originalUrl:'/',headers:{authorization:'Basic '+Buffer.from('schoolops:inbound-key').toString('base64')},body:{
    From:'school1@example.test',ToFull:[{Email:'support+demo-ticket-1.'+mark+'@support.example.test'}],
    MessageID:'incoming-1',StrippedTextReply:'Inbound test message',
  }};
}
