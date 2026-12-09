import {staffInput,offboardInput} from './staff-profile';
import {assignmentInput} from './ticket-team';
import {newEndpoint,editEndpoint,rotateInput,endpointFilter} from './webhooks';
import {caseNote,reviewSettings,verifyInstitution,retentionHold} from './registration';
import {admissionIdentity,decisionInput,queueFilter,reviewerViewInput,savePolicyInput} from './admission';
import {z} from 'zod';
import type {McpRole} from '../shared/mcp-access';
import {countrySchema,marketSchema,reviewSchema,inviteSchema,tenantEditSchema,ticketSchema} from './operations';
import {decisionSchema} from './intake-documents';
import {rulesEdit} from './intake-rules';
import {progressFilters} from './registration-progress';
import {directoryFilter} from './directories';
import {geographicFilter} from './geographic-report';
import {exportSchema} from './exports';
import {scheduleInput} from './report-schedules';
import {appearanceInput,communityInput,logoInput} from './school-identity';
import {accessGroupInput,memberActionSchema,teamInviteSchema} from './team';
import {providerSchema} from './communications';
import {merchantAccountSchema,paymentRuleSchema} from './payment-routing';
import {formatInput,invoiceFormatInput,typeInput} from './school-registry';
import {classificationSchema,hostingRegionSchema,placementSchema} from './hosting';
import {deliveryFilters,issueCredentialSchema} from './integration-operations';
import {captchaInput} from './captcha';
import {settingsPatch,scopeSchema,brandingUpload,slotSchema} from './settings';
import {invoiceProfileSchema} from './tax';
import {agreementSchema} from './billing';
import {settlementImport,settlementReview} from './settlements';
import {supportRule} from './support-routing';
import {contentSchema,supportUpdate} from './support';
import {key,note,sector} from './management-access';
import {workFilters,taskUpdate} from './work-queue';
import {rehearsalInput,recoveryInput} from './market-management';
import {templateInput,entryInput} from './school-management';
import {packageInput} from './packages';

const owner:McpRole[]=['owner'],operations:McpRole[]=['owner','ops'],finance:McpRole[]=['owner','finance'];
const billing:McpRole[]=['owner','ops','finance'],service:McpRole[]=['owner','ops','support'],everyone:McpRole[]=[...billing,'support'];
const support:McpRole[]=['owner','support'];
const optionalCountry=z.object({country:countrySchema.optional()});
const code=z.string().trim().min(1).max(180);
const money=z.number().int().positive().max(1_000_000_000_000);
const attachment=z.object({filename:code,type:z.enum(['application/pdf','image/png','image/jpeg']),data:z.string().max(2_800_000),internal:z.boolean().optional()});
const pathTypes:Record<string,z.ZodType>={country:countrySchema,sector,scope:scopeSchema};
function workflow(name:string,label:string,roles:McpRole[],path:string,method:'GET'|'POST',payload?:z.ZodType){
  const parts=path.split('/');
  const shape:Record<string,z.ZodType>={};
  for(const part of parts.filter(p=>p.startsWith(':'))){
    const optional=part.endsWith('?'),field=part.slice(1,optional?-1:undefined);
    const type=pathTypes[field]||key;
    shape[field]=optional?type.optional():type;
  }
  if(payload)shape[method==='GET'?'filters':'body']=method==='GET'&&payload.safeParse({}).success?payload.optional():payload;
  const scope=method==='GET'?'schoolops.read' as const:'schoolops.manage' as const;
  return {name,label,roles,parts,method,scope,input:z.object(shape).strict()};
}
const read=(name:string,label:string,roles:McpRole[],path:string,filters?:z.ZodType)=>workflow(name,label,roles,path,'GET',filters);
const manage=(name:string,label:string,roles:McpRole[],path:string,body?:z.ZodType)=>workflow(name,label,roles,path,'POST',body);

// Only these fixed portal routes are callable with an operator token. File responses
// use the portal's authenticated reader. Callers never supply a URL or HTTP method.
export const workflows=[
  read('get_staff_record','Read employment details, access grants, workload and review status',owner,'staff-records/:memberId'),
  manage('update_staff_record','Maintain staff number, reporting line, department and induction',owner,'staff-records/:memberId',staffInput),
  manage('offboard_company_staff','Revoke all company grants and route open support work after confirming the staff email',owner,'staff-records/:memberId/offboard',offboardInput),
  manage('attest_staff_access','Record an administrative review of current staff access',owner,'staff-records/:memberId/review'),
  manage('manage_ticket_team','Claim, hand off, release, add or remove collaborators using the routing revision',service,'tickets/:ticketId/assignment',assignmentInput),
  read('list_webhook_endpoints','Read webhook subscriptions, pause state and delivery counts',everyone,'webhooks',endpointFilter),
  manage('create_webhook_endpoint','Create a scoped destination and obtain its one-time signing secret',owner,'webhooks/endpoints',newEndpoint),
  manage('update_webhook_endpoint','Edit subscriptions or pause and resume delivery',owner,'webhooks/endpoints/:endpointId/edit',editEndpoint),
  manage('retire_webhook_endpoint','Retire a paused additional subscription and cancel its queued deliveries',owner,'webhooks/endpoints/:endpointId/retire',rotateInput),
  manage('rotate_webhook_signing_key','Rotate a signing secret with a 24-hour overlap',owner,'webhooks/endpoints/:endpointId/rotate',rotateInput),
  manage('test_webhook_endpoint','Queue a signed test for one active endpoint',owner,'webhooks/endpoints/:endpointId/test'),
  read('get_registration_dossier','Read evidence, correspondence, deadlines and existing school matches',operations,'registrations/:caseId'),
  read('download_registration_evidence','Download a scanner-cleared file from a registration case',operations,'registrations/:caseId/files/:fileId'),
  read('registration_conversion_metrics','Count requests through approval and overdue cases by assigned country',operations,'registrations/metrics'),
  manage('verify_institution_representative','Record independent registry and representative checks',operations,'registrations/:caseId/verify',verifyInstitution),
  manage('assign_registration_reviewer','Set the country reviewer and review deadline',operations,'registrations/:caseId/assign',reviewSettings),
  manage('message_registration_contact','Send a message to the registration case workspace',operations,'registrations/:caseId/message',caseNote),
  manage('refer_registration_claim','Refer a verified claimant to existing school owners for authorization',operations,'registrations/:caseId/claim',z.object({tenantId:key})),
  manage('hold_registration_records','Place or release a registration record retention hold',owner,'registrations/:caseId/hold',retentionHold),
  read('get_admission_policies','Read registration policies and country overrides',owner,'admissions/policy'),
  manage('set_admission_policy','Configure a registration policy',owner,'admissions/policy',savePolicyInput),
  manage('manage_reviewer_view','Save or remove the signed-in reviewer’s named admission filters',billing,'admissions/views',reviewerViewInput),
  read('list_reviewer_views','List the signed-in reviewer’s saved admission filters',billing,'admissions/views'),
  read('list_admission_cases','List registration requests, invitations and payments',billing,'admissions/queue',queueFilter),
  manage('issue_admission_invite','Invite an institution to start registration',operations,'admissions/invite',admissionIdentity),
  manage('review_admission_request','Review a request or manage an invitation',operations,'admissions/cases/:caseId',decisionInput),
  manage('verify_admission_payment','Reconcile a registration payment with its gateway',finance,'admissions/payments/:reference/verify'),
  manage('record_admission_refund','Record an externally completed refund of the unallocated balance',finance,'admissions/payments/:reference/refund',z.object({receipt:key})),
  read('get_mcp_access_catalog','Read the administration MCP access matrix',owner,'mcp-access'),
  read('get_school_geography','List regions or the districts of a region',everyone,'school-geography/:country/:region?'),
  read('list_operating_countries','List accessible operating markets including closed markets',everyone,'operations-records/countries',optionalCountry),
  read('list_agreements','Read current and historic school agreements',billing,'operations-records/agreements',optionalCountry),
  read('list_student_counts','Read reported and approved enrolments',billing,'operations-records/counts',optionalCountry),
  read('list_payments','Read payment records',finance,'operations-records/payments',optionalCountry),
  read('list_administration_approvals','Read access and financial approval requests',billing,'operations-records/approvals',optionalCountry),
  read('list_school_campuses','Read school campuses',everyone,'operations-records/campuses',z.object({school:key.optional(),country:countrySchema.optional()})),
  read('list_activity','Read recent operations activity',everyone,'operations-records/activity',optionalCountry),
  read('list_delivery_jobs','List queued and failed delivery jobs',owner,'operations-records/jobs',optionalCountry),
  read('list_school_groups','Read linked school groups',owner,'operations-records/groups'),
  read('get_operating_controls','Read approval and outage policies',owner,'operations-records/controls'),
  manage('invite_school_contact','Invite a user to a school in your market',operations,'tenants/:tenantId/invite',inviteSchema),
  read('search_applications','Search onboarding applications',operations,'directory/applications',directoryFilter),
  read('get_application','Read a school application',operations,'applications/:applicationId'),
  read('list_application_files','List application documents',operations,'applications/:applicationId/files'),
  read('read_attachment','Read an authorized application or ticket attachment',service,'attachments/:fileId'),
  read('list_application_messages','Read application correspondence',operations,'applications/:applicationId/messages'),
  read('get_application_delivery','Check verification and invitation delivery',operations,'applications/:applicationId/delivery'),
  manage('resend_application_mail','Resend application or invitation mail',operations,'applications/:applicationId/resend',z.object({kind:z.enum(['verification','status','invitation'])})),
  manage('review_application','Assign or decide an onboarding application',operations,'applications/:applicationId/review',reviewSchema),
  manage('review_application_document','Accept a document or request replacement',operations,'applications/:applicationId/document-decisions/:fileId',decisionSchema),
  read('get_intake_rules','Read country and sector intake rules',operations,'intake-rules/:country/:sector'),
  manage('save_intake_rules','Save draft intake requirements',operations,'intake-rules/:country/:sector/draft',rulesEdit),
  manage('publish_intake_rules','Publish intake requirements',owner,'intake-rules/:country/:sector/publish',rulesEdit),
  read('get_geographic_report','Report on schools and collections by location',everyone,'geographic-report',geographicFilter),
  manage('create_report_export','Generate a PDF, XLSX, CSV or JSON report',everyone,'reports/exports',exportSchema),
  read('list_report_exports','List your report exports',everyone,'reports/exports'),
  read('download_report_export','Download your completed report',everyone,'reports/exports/:exportId'),
  read('list_report_schedules','List your recurring reports',everyone,'reports/schedules'),
  manage('create_report_schedule','Schedule recurring report delivery',everyone,'reports/schedules',scheduleInput),
  manage('stop_report_schedule','Stop a recurring report',everyone,'reports/schedules/:scheduleId/stop'),
  read('get_school_identity','Read school branding and family contacts',operations,'tenants/:tenantId/identity'),
  manage('set_school_appearance','Set school portal accent, typeface and colour mode',operations,'tenants/:tenantId/appearance',appearanceInput),
  manage('set_school_contacts','Update family and admissions contacts',operations,'tenants/:tenantId/identity',communityInput),
  manage('set_school_logo','Upload or remove a school logo',operations,'tenants/:tenantId/logos',logoInput),
  manage('edit_school_profile','Update school details',operations,'tenants/:tenantId/profile',tenantEditSchema),
  manage('set_school_location','Set school region and district',operations,'tenants/:tenantId/location',z.object({regionCode:key,districtCode:key})),
  manage('add_school_campus','Add a campus',operations,'tenants/:tenantId/campuses',z.object({name:key,address:note})),
  manage('classify_school','Set education system and deployment',operations,'tenants/:tenantId/classification',classificationSchema),
  read('list_school_documents','List school documents and renewals',operations,'tenants/:tenantId/documents'),
  read('read_school_document','Read an authorized school document',operations,'tenants/:tenantId/documents/:fileId'),
  manage('export_school','Export a school record',operations,'tenants/:tenantId/export'),
  manage('group_schools','Link schools under a group',owner,'groups',z.object({name:key,tenants:z.array(key).min(1).max(50)})),
  read('list_company_staff','List company staff',owner,'team'),
  manage('invite_company_staff','Invite company staff',owner,'team/invite',teamInviteSchema),
  manage('manage_company_member','Resend, revoke or change a staff role',owner,'team/members/:memberId',memberActionSchema),
  read('list_school_team','List school users',owner,'team/schools/:tenantId'),
  manage('invite_school_team','Invite school users',owner,'team/schools/:tenantId/invite',teamInviteSchema),
  manage('manage_school_member','Resend, revoke or change a school role',owner,'team/schools/:tenantId/members/:memberId',memberActionSchema),
  read('list_company_access_groups','List company access groups',owner,'team/access-groups'),
  manage('manage_company_access_group','Manage company access groups',owner,'team/access-groups',accessGroupInput),
  read('list_school_access_groups','List school access groups',owner,'team/schools/:tenantId/access-groups'),
  manage('manage_school_access_group','Manage school access groups',owner,'team/schools/:tenantId/access-groups',accessGroupInput),
  read('get_country','Read country setup and hosting assignments',everyone,'countries/:country'),
  manage('create_country','Create a country',owner,'countries/create',marketSchema),
  manage('update_country','Update country and registration availability',owner,'countries/:country',marketSchema),
  read('get_registry_settings','Read institution types and numbering formats',owner,'school-registry'),
  manage('set_school_id_format','Select the school ID format',owner,'school-registry/format',formatInput),
  manage('set_invoice_id_format','Select the invoice number format',owner,'school-registry/invoice-format',invoiceFormatInput),
  manage('save_institution_type','Create or edit an institution type',owner,'school-registry/types/:typeId?',typeInput),
  read('list_registration_milestone_cases','List authorized cases behind a registration milestone',operations,'reports/registration-cases',progressFilters),
  read('get_hosting','Read hosting regions and placements',everyone,'hosting'),
  manage('save_hosting_region','Create or update a hosting region',owner,'hosting/regions/:regionId?',hostingRegionSchema),
  {...manage('preview_hosting_placement','Preview the affected institutions, destination and credential requirements',owner,'hosting/placements/:country/preview',placementSchema),scope:'schoolops.read' as const},
  manage('set_hosting_placement','Set a country and sector deployment',owner,'hosting/placements/:country',placementSchema),
  read('get_payment_routing','Read merchant accounts and payment routing',owner,'payment-routing'),
  manage('save_merchant_account','Configure a payment provider account',owner,'payment-routing/accounts/:accountId?',merchantAccountSchema),
  manage('save_payment_rule','Configure a payment routing rule',owner,'payment-routing/rules/:ruleId?',paymentRuleSchema),
  manage('test_payment_rule','Test a payment routing rule',owner,'payment-routing/rules/:ruleId/test',z.object({email:z.email()})),
  read('list_messaging_providers','Read email, SMS and WhatsApp providers',owner,'providers'),
  manage('save_messaging_provider','Configure a messaging provider',owner,'providers',providerSchema),
  manage('test_messaging_provider','Send a provider test message',owner,'providers/:providerId/test',z.object({to:key})),
  read('get_registration_protection','Read CAPTCHA settings',owner,'captcha-settings'),
  manage('set_registration_protection','Configure registration CAPTCHA',owner,'captcha-settings',captchaInput),
  read('get_portal_settings','Read corporate settings, branding and invoice profiles',owner,'settings/:scope'),
  manage('update_portal_settings','Edit general or brand settings',owner,'settings/:scope',settingsPatch),
  manage('upload_brand_asset','Upload a corporate brand asset',owner,'settings/:scope/brand',brandingUpload),
  manage('clear_brand_asset','Remove a corporate brand asset',owner,'settings/:scope/clear-asset',z.object({slot:slotSchema})),
  manage('publish_invoice_profile','Publish invoice layout and tax rules',owner,'settings/:country/invoices',invoiceProfileSchema),
  manage('preview_invoice_tax','Calculate an invoice tax preview',owner,'settings/:country/tax-preview',z.object({date:z.iso.date(),amount:z.number().int().nonnegative(),taxCode:key.optional(),withholding:z.boolean().optional(),profile:invoiceProfileSchema.optional()})),
  read('search_invoices','Search the invoice directory',billing,'directory/invoices',directoryFilter),
  read('list_invoice_documents','List receipts and credit notes',billing,'invoices/:invoiceId/documents'),
  read('download_invoice_document','Download an invoice, receipt or credit note',billing,'invoices/:invoiceId/pdf',z.object({kind:z.enum(['invoice','receipt','credit']).optional(),reference:key.optional()})),
  manage('start_invoice_checkout','Start an invoice checkout',finance,'invoices/:invoiceId/checkout',z.object({method:z.enum(['card','bank_transfer','mobile_money'])})),
  manage('report_bank_transfer','Record an offline transfer',finance,'invoices/:invoiceId/transfer',z.object({reference:key,amount:money})),
  manage('reconcile_payment','Reconcile a provider payment',finance,'payments/reconcile',z.object({route:key,reference:key,transaction:key.optional()})),
  manage('draft_billing_agreement','Draft a school billing agreement',finance,'tenants/:tenantId/agreements',agreementSchema),
  manage('record_student_count','Record or approve a billable student count',finance,'tenants/:tenantId/counts',z.object({period:z.iso.date(),count:z.number().int().nonnegative(),approve:z.boolean().optional()})),
  read('list_settlements','Review settlement reconciliations',finance,'settlements',z.object({country:countrySchema.optional(),currency:z.string().length(3).optional()})),
  manage('import_settlements','Import settlement entries',finance,'settlements/import',settlementImport),
  manage('review_settlement','Review a settlement exception',finance,'settlements/:entryId/review',settlementReview),
  read('get_renewals','Review renewals and recovery cases',finance,'management/renewals',optionalCountry),
  manage('create_recovery_case','Create a recovery entry',finance,'management/renewals',recoveryInput),
  manage('close_recovery_case','Close a recovery entry',finance,'management/renewals/:entryId/close'),
  read('get_support_rules','Read support routing and escalation',service,'support-rules'),
  manage('set_support_rule','Update a support routing rule',service,'support-rules',supportRule),
  read('list_support_content','Read published articles and staff templates',service,'support-content',optionalCountry),
  manage('save_support_content','Publish help content or a staff template',service,'support-content',contentSchema),
  manage('create_support_ticket','Open a support ticket',service,'tickets',ticketSchema),
  manage('update_support_ticket','Assign and update a ticket',service,'tickets/:ticketId/update',supportUpdate),
  manage('add_ticket_attachment','Attach a file to a ticket',service,'tickets/:ticketId/attachment',attachment),
  read('get_integration_status','List deployment connections and deliveries',everyone,'integration-ops',deliveryFilters),
  read('get_delivery_history','Read webhook delivery history',everyone,'integration-ops/deliveries/:eventId'),
  manage('replay_webhook','Retry a webhook delivery',operations,'integration-ops/deliveries/:eventId/replay'),
  manage('test_deployment_webhook','Queue a webhook test',owner,'integration-ops/deployments/:deploymentId/test'),
  manage('issue_deployment_credential','Issue a scoped deployment credential',owner,'integration-ops/deployments/:deploymentId/credentials',issueCredentialSchema),
  manage('revoke_deployment_credential','Revoke a deployment credential',owner,'integration-ops/deployments/:deploymentId/credentials/:credentialId/revoke'),
  manage('retry_delivery_job','Retry a failed communication or webhook job',operations,'jobs/:jobId'),
  read('get_system_health','Check database, worker and scheduler health',owner,'system-health'),
  manage('set_operating_control','Update approval or outage policy',owner,'controls',z.union([z.object({key:z.literal('approvals'),value:z.enum(['two_person','direct','owner'])}),z.object({key:z.literal('outage'),value:z.enum(['live','short','long'])})])),
  read('get_work_queue','Read the work queue',everyone,'management/work',workFilters.extend({country:countrySchema.optional()})),
  read('get_work_item','Read an assigned task',everyone,'management/work/:taskId'),
  manage('update_work_item','Update a work item',everyone,'management/work/:taskId',taskUpdate),
  read('list_packages','Read country and sector packages',billing,'management/packages',optionalCountry),
  manage('preview_package','Preview package impact',operations,'management/packages/preview',packageInput),
  manage('publish_package','Publish a versioned package',operations,'management/packages/publish',packageInput.extend({confirmation:key})),
  read('get_launch_readiness','Read market launch readiness',operations,'management/launch/:country'),
  manage('record_launch_rehearsal','Attest a completed staging run using delivery, sandbox payment and SIS sign-in receipts and the current checklist fingerprint',operations,'management/launch/:country/rehearsal',rehearsalInput),
  manage('verify_launch_item','Verify launch evidence',operations,'management/launch/:country/verify',z.object({item:key})),
  manage('open_market','Open a verified market',owner,'management/launch/:country/open',z.object({})),
  manage('set_launch_sectors','Set sectors for a market launch',owner,'management/launch/:country/scope',z.object({sectors:z.array(sector).min(1).max(2)})),
  read('get_implementation_template','Read an implementation template',operations,'management/templates/:country',z.object({sector})),
  manage('save_implementation_template','Save an implementation template',operations,'management/templates',templateInput),
  read('get_implementation_plan','Read school implementation progress',operations,'management/implementation/:tenantId'),
  manage('complete_implementation_step','Complete an operations implementation step',operations,'management/implementation/:tenantId/:stepId',z.object({note})),
  read('get_success_account','Read school success history',service,'management/success/:tenantId'),
  manage('assign_success_manager','Assign a school success manager',service,'management/success/:tenantId/manager',z.object({member:key.nullable()})),
  manage('add_success_entry','Log training, follow-up or escalation',service,'management/success/:tenantId/entry',entryInput),
  manage('complete_success_entry','Complete a success follow-up',service,'management/success/:tenantId/complete',z.object({entry:key})),
  read('get_support_permissions','Read your school-granted support permissions',support,'management/access/:tenantId'),
  manage('inspect_school_diagnostics','Inspect diagnostics under active school consent',['support'],'management/access/:tenantId/inspect',z.object({permission:key}))
];
