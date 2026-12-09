export const registrationStages={
  cases:'Registrations started',verified:'Email verified',phone:'Mobile verified',evidence:'Documents supplied',
  submitted:'Application submitted',repeat_requests:'Repeat document requests',approved:'School approved',sis_login:'First SIS sign-in',
} as const;
export type RegistrationStage=keyof typeof registrationStages;
