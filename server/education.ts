import { BadRequestException } from '@nestjs/common';
import { knownSector, type EducationSector } from '../shared/education';

export function classifyInstitution(type:string, selected?:EducationSector) {
  const inferred=knownSector(type);
  if(selected&&inferred&&selected!==inferred)throw new BadRequestException('The institution type and education system must match.');
  if(!selected&&!inferred)throw new BadRequestException('Select the education system for this institution.');
  return (selected||inferred)!;
}
