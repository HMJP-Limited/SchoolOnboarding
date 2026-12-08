import {BadRequestException,ConflictException,NotFoundException} from '@nestjs/common';
import {z} from 'zod';
import {id,json,one,type Database,type Row,type Store} from './db';
import {audit} from './events';
import {digest,modules,type Actor} from './policy';
import {inMarkets,key,market,markets,ops,requireMarket,sector} from './management-access';

const mod=z.enum(modules);
export const packageInput=z.object({country:market,sector,name:z.string().trim().min(1).max(100),modules:z.array(mod).min(1).max(modules.length),
 dependencies:z.partialRecord(mod,z.array(mod).max(modules.length)),available:z.boolean().default(true)});
type Definition=z.infer<typeof packageInput>;
const latest=`SELECT DISTINCT ON(country,sector,name) * FROM package_versions ORDER BY country,sector,name,version DESC`;
export async function catalog(db:Database,country:string,sectorName:string){
  return (await db.query(`SELECT * FROM (${latest}) p WHERE country=$1 AND sector=$2 ORDER BY name`,[country,sectorName])).rows;
}
export async function packageDirectory(db:Database,actor:Actor,country?:string){
  return (await db.query(`SELECT * FROM (${latest}) p WHERE ${inMarkets('country')} ORDER BY country,sector,name`,markets(actor,['owner','ops','finance'],country))).rows;
}
function validate(def:Definition){
  if(new Set(def.modules).size!==def.modules.length)throw new BadRequestException('Repeated module.');
  for(const [module,deps] of Object.entries(def.dependencies)){
    if(!def.modules.includes(module as typeof modules[number])||deps.some(d=>!def.modules.includes(d)))throw new BadRequestException('Include every module and its dependencies in the package.');
  }
  function visit(module:typeof modules[number],path:string[]){
    if(path.includes(module))throw new BadRequestException('Module dependencies form a cycle.');
    for(const d of def.dependencies[module]||[])visit(d,[...path,module]);
  }
  def.modules.forEach(module=>visit(module,[]));
}
export async function packageImpact(db:Database,actor:Actor,input:Definition){
  requireMarket(actor,ops,input.country);validate(input);
  const latestVersion=await one(db,'SELECT max(version)::int AS version FROM package_versions WHERE country=$1 AND sector=$2 AND name=$3',[input.country,input.sector,input.name]);
  const schools=(await db.query(`SELECT DISTINCT t.id,t.name FROM tenants t JOIN agreements a ON a.tenant_id=t.id WHERE t.country=$1
   AND t.education_sector=$2 AND a.state IN ('offered','accepted') AND (a.terms->>'packageName'=$3 OR a.terms->>'packageName' IS NULL) ORDER BY t.name,t.id`,[input.country,input.sector,input.name])).rows;
  const version=(latestVersion?.version||0)+1;
  return {schools,version,confirmation:digest(JSON.stringify([input,version,schools.map(s=>s.id)]))};
}
export async function publishPackage(store:Store,actor:Actor,input:Definition,confirmation:string){
  return store.transaction(async db=>{
    if(!await one(db,'SELECT code FROM countries WHERE code=$1 FOR UPDATE',[input.country]))throw new NotFoundException('Unknown country.');
    const impact=await packageImpact(db,actor,input);
    if(confirmation!==impact.confirmation)throw new ConflictException('Refresh the impact preview before publishing.');
    const versionId=id();
    await db.query('INSERT INTO package_versions(id,country,sector,name,version,modules,dependencies,published_by,available) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',
      [versionId,input.country,input.sector,input.name,impact.version,json(input.modules),json(input.dependencies),actor.email,input.available]);
    await audit(db,actor.email,'package.published',input.name+' v'+impact.version,input.country);
    return {id:versionId};
  });
}
export async function validateSelection(db:Database,country:string,sectorName:string,requested:string[],packageId?:string,whole=false){
  const launch=await one(db,'SELECT sectors FROM launch_scopes WHERE country=$1',[country]);
  if(launch&&!launch.sectors.includes(sectorName))throw new BadRequestException('This education system is outside the country offering.');
  const options=await catalog(db,country,sectorName);
  if(!options.length&&!packageId)return;
  const matches=(p:Row)=>p.available&&(!whole||p.modules.length===new Set(requested).size)&&requested.every(m=>p.modules.includes(m)&&(p.dependencies[m]||[]).every((dep:string)=>requested.includes(dep)));
  const selected=packageId?options.find(p=>p.id===packageId):options.find(matches);
  if(!selected||!matches(selected))throw new BadRequestException('Choose available modules and their dependencies from one current package.');
  return selected;
}

export async function applicationPackages(db:Database,country:string){
  return (await Promise.all(['k12','higher'].map(s=>catalog(db,country,s)))).flat().map(p=>({id:p.id,name:p.name,sector:p.sector,modules:p.modules,dependencies:p.dependencies,available:p.available}));
}
