export const educationSectors = ['k12', 'higher'] as const;
export type EducationSector = typeof educationSectors[number];
export const sectorNames = {k12:'Basic and secondary (K–12)', higher:'Higher education'};
export function sectorName(value:unknown) {
  return value==='higher'||value==='k12'?sectorNames[value]:'Classification required';
}
export const institutionTypes = {
  k12:['K–12 school','Early childhood centre','Primary school','Secondary school','International school'],
  higher:['University','Polytechnic','College of education','Tertiary college'],
};
export const otherInstitutionTypes=['Vocational institution','Other'];
export function knownSector(type:string):EducationSector|undefined {
  return educationSectors.find(sector=>institutionTypes[sector].some(label=>label.toLowerCase().replace('–','-')===type.trim().toLowerCase().replace('–','-')));
}
