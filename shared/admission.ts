export const admissionModes={open:'Open registration',request:'Request access, then invitation',invite:'Invitation or code only',allowlist:'Approved email list',paused:'Intake paused'} as const;
export const admissionCharges={none:'No charge',deposit:'Deposit credited to invoices',fee:'Nonrefundable registration fee'} as const;
export type AdmissionPolicy={mode:keyof typeof admissionModes;charge:keyof typeof admissionCharges;amount:number;currency:string;terms:string};
export const freeAdmission:AdmissionPolicy={mode:'request',charge:'none',amount:0,currency:'',terms:''};
export function admissionPrice(policy:AdmissionPolicy){
  if(policy.charge==='none')return 'No charge';
  const fmt=new Intl.NumberFormat(undefined,{style:'currency',currency:policy.currency});
  return fmt.format(policy.amount/10**(fmt.resolvedOptions().maximumFractionDigits??2));
}
