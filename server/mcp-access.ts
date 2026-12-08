import type {McpAccessCatalog, McpFeature} from '../shared/mcp-access';
import {demo} from './db';
import {requireRole, type Actor} from './policy';

const readAll = {owner:'Read', ops:'Read', finance:'Read', support:'Read'};
const readFinance = {owner:'Read', ops:'Read', finance:'Read'};
const readSupport = {owner:'Read', ops:'Read', support:'Read'};

type ToolEntry = Pick<McpFeature, 'label' | 'detail' | 'access'> & {scope: NonNullable<McpFeature['scope']>};
export const mcpTools = {
  get_operations_overview: {
    label:'Operations overview', scope:'schoolops.read', access:{...readAll, ops:'Operations, billing and support', finance:'Schools and billing', support:'Schools, tickets and module events'},
    detail:'School counts and work queues by market. Operations can also see application reviews, module readiness and delivery failures.'
  },
  list_schools: {
    label:'Search schools', scope:'schoolops.read', access:readAll,
    detail:'Find schools by name or country and read their status, education system and deployment.'
  },
  get_tenant_status: {
    label:'School status and modules', scope:'schoolops.read', access:readAll,
    detail:'Read a school’s access deadline, assigned deployment, enabled modules and readiness.'
  },
  list_overdue_invoices: {
    label:'Overdue invoices', scope:'schoolops.read', access:readFinance,
    detail:'List unpaid balances past their due date in the original invoice currency.'
  },
  get_country_report: {
    label:'Country reports', scope:'schoolops.read', access:{...readAll, support:'Nonfinancial'},
    detail:'Filter by country, date or currency. Financial figures require an owner, operations or finance grant in the relevant market.'
  },
  search_support_tickets: {
    label:'Search support tickets', scope:'schoolops.read', access:readSupport,
    detail:'Search authorized support queues by country and text.'
  },
  get_support_ticket: {
    label:'Read a support conversation', scope:'schoolops.read', access:readSupport,
    detail:'Read ticket details, the latest 30 messages and attachment names.'
  },
  draft_ticket_reply: {
    label:'Draft a ticket reply', scope:'schoolops.request', access:{owner:'Draft', ops:'Draft', support:'Draft'},
    detail:'Save a draft for the operator to review, edit and send from the portal.'
  },
  request_administration_approval: {
    label:'Request administrative approval', scope:'schoolops.request', access:{owner:'Access or finance', ops:'Access requests', finance:'Credit or refund'},
    detail:'Request suspension, restoration or non-renewal, or request a credit or refund. A human decides the request in the portal.'
  }
} satisfies Record<string, ToolEntry>;

export const contractResource = 'schoolops://integrations/openapi';
const pendingCoverage: [string, string][] = [
  ['Application and document review','Operations reviews submissions and supporting documents in Applications.'],
  ['Geographic school and collections reports','Reports offers state, region and local-area breakdowns.'],
  ['Report exports and schedules','Exports and recurring delivery are managed in Reports.'],
  ['School branding and family contacts','Approved schools maintain these fields in their profile. Assigned deployments can read the tenant snapshot through the integration API.'],
  ['Staff invitations and role changes','Company staff and school team pages manage invitations and grants.'],
  ['Country and provider configuration','Country settings, payment routing and messaging providers are managed in the operations portal.']
];

export function mcpAccessCatalog(actor:Actor): McpAccessCatalog {
  requireRole(actor, []);
  const features:McpFeature[] = Object.entries(mcpTools).map(([identifier, tool])=>({
    ...tool, identifier, kind:'Tool', status:'Available'
  }));
  features.push({label:'Integration API contract', detail:'Read the versioned OpenAPI and signed webhook contract as YAML.',
    identifier:contractResource, kind:'Resource', status:'Available', scope:'schoolops.read', access:readAll});
  for(const [label, detail] of pendingCoverage){
    features.push({label, detail, kind:'Portal workflow', status:'Pending', access:{}});
  }
  return {endpoint:'/api/mcp', issuerConfigured:Boolean(process.env.OIDC_ISSUER),
    demoTokenConfigured:Boolean(demo && process.env.DEMO_MCP_TOKEN), features};
}
