import { z } from 'zod';

const domain = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const provider = z.object({
  provider: z.enum(['google','microsoft']),
  organization: z.string().optional(),
  label: z.string().trim().min(1).max(90).optional()
}).strict();
const config = z.object({
  providers: z.array(provider).default([]),
  staff: z.array(z.string()).min(1).optional(),
  schools: z.record(z.string().min(1),z.array(z.string()).min(1)).default({})
}).strict();

export function readConnections(raw = process.env.OIDC_CONNECTIONS) {
  const settings = config.parse(JSON.parse(raw?.trim() || '{}'));
  const providers = settings.providers.map(p => {
    if (p.organization !== undefined && !(p.provider === 'google' ? domain.test(p.organization) : z.guid().safeParse(p.organization).success)) {
      throw new Error('Use a Google Workspace domain or a Microsoft Entra tenant UUID for organization.');
    }
    const alias = p.organization ? p.provider + '-' + p.organization.toLowerCase() : p.provider;
    const name = p.provider === 'google' ? 'Google' : 'Microsoft';
    return {...p, alias, label: p.label || (p.organization ? name+' · '+p.organization : name)};
  });
  if (new Set(providers.map(p => p.alias)).size !== providers.length) throw new Error('Duplicate identity connection.');
  for (const alias of [...(settings.staff ?? []), ...Object.values(settings.schools).flat()]) {
    if (!providers.some(p => p.alias === alias && p.organization)) throw new Error('Corporate access requires a configured organization-specific connection.');
  }
  return {providers, staff:settings.staff, schools:settings.schools};
}

export type Connections = ReturnType<typeof readConnections>;
export function permitsMembership(settings:Connections, broker:string|undefined, tenant:string|null) {
  if (broker && !settings.providers.some(p => p.alias === broker)) return false;
  if (!tenant) return settings.staff ? !!broker && settings.staff.includes(broker) : !broker;
  const allowed = Object.hasOwn(settings.schools,tenant) ? settings.schools[tenant] : undefined;
  return !allowed || !!broker && allowed.includes(broker);
}
