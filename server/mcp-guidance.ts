export const documentationResources=[
  {name:'integration-contract',uri:'schoolops://integrations/openapi',label:'Integration API contract',mimeType:'application/yaml',file:'../reference/openapi.yaml',detail:'Deployment REST endpoints, authentication and the signed webhook contract.'},
  {name:'administration-guide',uri:'schoolops://administration/guide',label:'Administration decision guide',mimeType:'text/markdown',file:'../docs/mcp-administration.md',detail:'Choose a workflow, read its current settings, apply the appropriate scope and verify the result.'},
  {name:'admission-guide',uri:'schoolops://administration/admissions',label:'Registration policy guide',mimeType:'text/markdown',file:'../docs/registration-policy.md',detail:'Admission modes, charges, precedence, revisions, invitation decisions, money handling and examples.'},
  {name:'administration-tools',uri:'schoolops://administration/tools',label:'Administration tool reference',mimeType:'application/json',file:'../reference/administration-tools.json',detail:'All registered tools with input schemas, options, scope, role access and effects.'},
] as const;

const notes:Record<string,string>={
  preview_hosting_placement:'Submit the proposed country and sector placement. Inspect the list of schools, both destinations and warnings. Pass the returned previewToken with the same settings to set_hosting_placement. If the plan is stale, preview again.',
  get_admission_policies:'Returns the built-in default, saved rows (including reset revisions), recent changes and the effective policy, currency choices and source per country.',
  set_admission_policy:'Read get_admission_policies first. Replace the policy at global or one country using its latest revision. Send null to restore inheritance. A charge requires a supported currency, a positive minor-unit amount and published terms. Existing grants retain their terms.',
  list_admission_cases:'Lists requests and their latest payment in assigned countries. Filter by country, state and search text (q). Search matches institution, email, payment reference or assigned reviewer. Each result carries the total matched count. Use offset in steps of 50. The 51st row indicates another page.',
  issue_admission_invite:'Issues and emails a single-use code valid for 14 days. Use the registered school name, country and contact email. Issuing again replaces an unused code.',
  review_admission_request:'Approve or reject a requested case. Reissue or revoke an invited case. Read list_admission_cases first. Rejection and revocation email the required reason to the institution.',
  verify_admission_payment:'Use the exact payment reference from list_admission_cases. The gateway confirms the amount and currency before the portal marks the registration paid.',
  record_admission_refund:'Record a refund already completed at the gateway. Supply its unique receipt reference. For a paid charge return the full unallocated balance. For a mismatch return the full reported amount.',
  update_portal_settings:'Read get_portal_settings at the same scope. Send only changed values for general or brand. Reset clears the entire selected country section. Set onboardingGuideEnabled at global scope.',
  set_school_appearance:'Read the school identity first. Supply the complete desired appearance. Use a six-digit hex accent, light, dark or system mode, and sans or serif font. Omitted fields inherit portal defaults. Saving changes the tenant revision and emits tenant.brand.changed.',
  set_school_id_format:'Read get_registry_settings for examples. This format applies to newly approved schools.',
  set_invoice_id_format:'Read get_registry_settings for examples. This format applies to newly issued invoices.',
  set_registration_protection:'Read get_registration_protection. Set the selected vendor, hostname and public site key. Store its secret on setup. Switching to off disables challenges.',
  save_messaging_provider:'Read list_messaging_providers. Choose the driver for the specified channel. Provider-specific credentials and adapter options are described in schoolops://administration/guide.',
  test_messaging_provider:'Sends a real test message to the specified recipient using the selected provider’s test controls.',
  save_merchant_account:'Read get_payment_routing. Keep accounts separate by country and environment. Supply the account ID to edit an existing account and omit it to create one.',
  save_payment_rule:'Read get_payment_routing. Select an enabled merchant account for the same country and environment. The rule matches currency and payment method in priority order.',
  test_payment_rule:'Create a sandbox checkout for the selected test rule and email address.',
  publish_invoice_profile:'Read get_portal_settings for the country and use preview_invoice_tax first. Publish a dated issuer and tax profile. Previously issued invoices keep their snapshots.',
  set_hosting_placement:'Call preview_hosting_placement for the country and sector. Review its current and proposed destinations, affected institutions and credential warnings. Pass the same proposal and its previewToken. Set confirmSwitch after confirming existing schools are ready.',
  record_launch_rehearsal:'Read get_launch_readiness and use its rehearsal fingerprint for this country and sector. Supply the staging origin, release SHA, controlled email and SMS receipts, sandbox merchant and payment reference, and an actual SIS sign-in event ID. Store only receipt references.',
  manage_reviewer_view:'Save or remove a named filter for the current operator. Country scope is rechecked when listing and using a view.',
  update_country:'Read get_country first. Preserve the complete country configuration when changing onboarding availability. Open a verified market through open_market when a launch checklist applies.',
  publish_package:'Use preview_package for the same country, sector and version before publishing with the required confirmation.',
  publish_intake_rules:'Read get_intake_rules and review the saved draft before publishing requirements for a country and education system.',
  issue_deployment_credential:'Returns a one-time credential for a deployment, with selected scopes and expiry. Store it using the deployment’s secret manager.',
  replay_webhook:'Use get_delivery_history to identify the delivery. Replay reuses the event identifier. The receiving endpoint must handle duplicates.',
  set_operating_control:'Read get_operating_controls before changing company-wide approval or outage behavior.',
  inspect_school_diagnostics:'Read get_support_permissions first. Diagnostics require an active school-issued consent grant for the requested inspection.',
};
export function workflowDetail(name:string,label:string){
  return notes[name]||(label?label+'.':'');
}
