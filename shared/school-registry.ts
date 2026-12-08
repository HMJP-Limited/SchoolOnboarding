export const idFormats={
  uuid:{name:'Tenant UUID',example:'550e8400-e29b-41d4-a716-446655440000'},
  random8:{name:'Random eight-digit number',example:'58310472'},
  countryYear:{name:'Country, approval year and serial',example:'NG-2026-000123'},
  locationType:{name:'Country, state or region, institution type and serial',example:'NG-LA-PRI-000123'}
} as const;
export type IdFormat=keyof typeof idFormats;
export type SchoolType={code:string;label:string;sectors:('k12'|'higher')[];active:boolean};
export const geographyLabels:Record<string,[string,string]>={
  NG:['State / FCT','Local government area / area council'],GH:['Region','Metropolitan, municipal or district assembly']
};
