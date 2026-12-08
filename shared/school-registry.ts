export const idFormats={
  uuid:{name:'Tenant UUID',example:'550e8400-e29b-41d4-a716-446655440000'},
  random8:{name:'Random eight-digit number',example:'58310472'},
  countryYear:{name:'Country, approval year and serial',example:'NG-2026-000123'},
  locationType:{name:'Country, state or region, institution type and serial',example:'NG-LA-PRI-000123'},
  random12:{name:'Random twelve-digit number',example:'583104728691'},
  countryRandom10:{name:'Country followed by ten random digits',example:'GH7818817617'},
  random10Country:{name:'Ten random digits followed by country',example:'2677818181NG'}
} as const;
export const invoiceFormats={
  random12:{name:'Random twelve-digit number',example:'583104728691'},
  series:{name:'Country, invoice series, year and serial',example:'NG-INV-2026-000001'},
  countryYear:{name:'Country, year and serial',example:'KE-2026-000001'},
  schoolSerial:{name:'School ID and invoice serial',example:'58310472-INV-000001'},
  countryRandom10:idFormats.countryRandom10,
  random10Country:idFormats.random10Country,
  uuid:{name:'Invoice UUID',example:'550e8400-e29b-41d4-a716-446655440000'}
} as const;
export type InvoiceFormat=keyof typeof invoiceFormats;
export type IdFormat=keyof typeof idFormats;
export type SchoolType={code:string;label:string;sectors:('k12'|'higher')[];active:boolean};
export const geographyLabels:Record<string,[string,string]>={
  KE:['County','Constituency'],
  ZA:['Province','District or metropolitan municipality'],
  CM:['Region','Department'],
  SL:['Province / Western Area','District'],
  LR:['County','District'],
  GM:['Local government area','District'],
  MW:['Region','District or city'],
  NG:['State / FCT','Local government area / area council'],GH:['Region','Metropolitan, municipal or district assembly']
};
