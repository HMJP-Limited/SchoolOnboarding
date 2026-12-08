export type McpRole = 'owner' | 'ops' | 'finance' | 'support';
export type McpFeature = {
  label: string;
  detail: string;
  kind: 'Tool' | 'Resource' | 'Portal workflow';
  status: 'Available' | 'Pending';
  identifier?: string;
  scope?: 'schoolops.read' | 'schoolops.request' | 'schoolops.manage';
  access: Partial<Record<McpRole, string>>;
};
export type McpAccessCatalog = {
  endpoint: string;
  issuerConfigured: boolean;
  demoTokenConfigured: boolean;
  features: McpFeature[];
};
