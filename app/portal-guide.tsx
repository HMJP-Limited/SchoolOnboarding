'use client';
import { useState } from 'react';
import Link from './workspace-link';
import { ArrowRight, Search } from 'lucide-react';
import './portal-guide.css';

export type GuideAudience = 'applicant' | 'school' | 'operator';
type Topic = {
  title: string;
  steps: string[];
  action: string;
  href: string;
  roles?: string[];
};

const corporateSignIn: Topic = {
  title: 'Sign in with Google or Microsoft and link an existing account',
  steps: [
    'For a new invitation, open it and choose the provider approved by your school or company. Use the invited email address, complete the verification and authenticator prompts, then accept the invitation.',
    'If you already have a portal identity, sign in with your existing method first. Open the profile menu, choose Manage sign-in methods, then Linked accounts. Link the Google or Microsoft account you control.',
    'When returning, choose the same connection. A school or company with its own sign-in option may require that option for access. If the wrong account opens, use the invitation’s switch-account link.',
    'Use your provider’s recovery process for its password. For a portal password use Forgot password on the identity screen. If you lose your authenticator, contact your administrator using your registered contact details.'
  ],
  action: 'Open school and staff sign-in', href: '/sign-in'
};

const topics: Record<GuideAudience, Topic[]> = {
  applicant: [
    {
      title: 'Start with an invitation or registration payment',
      steps: ['Choose the country where your institution is registered. Under the default policy, enter its registered name and work email, then request access. Operations reviews the request and emails an invitation on approval.',
        'Open your emailed invitation or enter its single-use code within 14 days. Keep the private resume link to continue on another device.',
        'If a charge applies, review the currency and terms, complete checkout and check the payment status. Then continue to School details.'],
      action: 'Open registration', href: '/apply'
    },
    {
      title: 'Register a school',
      steps: [
        'Choose the country where the school is registered. The country determines which institution types, packages, terms and documents are available.',
        'In Nigeria, select a state or the FCT and then its LGA or area council. In Ghana, select a region and then its metropolitan, municipal or district assembly. Changing the first selection clears the second.',
        'Enter the school and contact details. Choose the education system that fits the institution. Use a work email you can open and a mobile number beginning with + and the country code.',
        'Confirm the campuses and select at least one module. On Review & submit, check the details, attach the requested documents and accept the displayed terms. Use PDF, PNG or JPG files totalling up to 2 MB.',
        'Submit once and check the work inbox for the verification message. You can return to the application while the team reviews it.'
      ],
      action: 'Start school registration', href: '/onboarding/register'
    },
    {
      title: 'Save a draft and return to it',
      steps: [
        'Choose Save draft after the country step. Enter a valid work email in School details to request an emailed resume link. A device-only draft can be reopened in the same browser.',
        'Follow the resume link or open Saved drafts in your applicant workspace. Choose the school and resume before the displayed expiry date.',
        'Review the saved fields and select your document files again before submitting.'
      ],
      action: 'Open saved drafts', href: '/onboarding/drafts'
    },
    {
      title: 'Sign in and verify both contacts',
      steps: [
        'Open the email verification link and follow the confirmation on screen. To return later, choose Continue my registration with the original country and work email. Open the single-use sign-in link within 15 minutes and choose Continue.',
        'Open Contact verification for the correct school. Check the international number, choose Send SMS code and enter the six digits within 10 minutes. Choose Verify number.',
        'Check that both contacts show Verified. If the code expires, request a new one and use the latest message. If the country is missing on applicant sign-in, choose Another country and enter its two-letter code.'
      ],
      action: 'Open contact verification', href: '/onboarding/verification'
    },
    {
      title: 'Correct school details and replace a document',
      steps: [
        'Select the application in your workspace and open School details. While it is open for changes, correct the fields and save.',
        'If you change education systems, review the new questions and document list, confirm the change and save. Open Documents to upload any missing required files.',
        'From Application overview, choose Replace document or Upload document to open the requested file. Read the reviewer’s note, send the correction, then check the filename and receipt time in Documents.',
        'For a reviewer request, select the replacement, add an optional explanation and choose Send correction for review. If several files are needed, save each earlier file and send the final correction together.'
      ],
      action: 'Open documents', href: '/onboarding/documents'
    },
    {
      title: 'Respond to a reviewer and track the decision',
      steps: [
        'Check Overview for the application status. Unverified means contact verification is outstanding. Submitted means the application is with the review team.',
        'For Needs info, read the latest question in Reviewer messages. Make any requested changes, explain what you changed and choose Send reply for review.',
        'Check that your reply appears and the application returns to review. After approval, look for the school owner invitation in the verified inbox.'
      ],
      action: 'Read reviewer messages', href: '/onboarding/messages'
    },
    {
      title: 'Manage applicant access and move to the school portal',
      steps: [
        'Use My profile to manage your applicant profile. Use Sign-in & security to end applicant sessions and invalidate unused sign-in links if you lose access to a device.',
        'After approval, open the owner invitation and sign in or create an identity using the invited email. Choose your institution’s Google or Microsoft connection if offered. Complete the email and authenticator prompts, then accept the invitation.',
        'When choosing a password, use the strength indicator to check your choice. The eye button shows or hides what you typed. Re-enter the same password in the confirmation field.',
        'For future school portal visits use School portal sign-in. Use the password recovery link on the identity sign-in screen if you forget your password.'
      ],
      action: 'School portal sign-in', href: '/sign-in'
    }
  ],
  school: [
    {
      title: 'Find your school ID and update the registered location',
      steps: ['Open My schools and choose your school. Use the school ID shown on its profile when contacting operations.',
        'On the profile, choose Edit registered location, select the state or region and its local area, then save. Changes appear in geographic reports. The school keeps its original ID.'],
      action: 'Open my schools', href: '/schools', roles: ['school_owner','school_admin']
    },
    {
      title: 'Renew a registration document',
      steps: ['Open your school under My schools and choose Registration documents. School owners and administrators can see the review decision, notes and expiry date.',
        'Choose a replacement PDF, PNG or JPG of up to 2 MB. Submit it and return here for the reviewer’s decision. Previous versions remain in the file history.',
        'When the review team asks for a replacement, read the reason and upload the corrected copy. Expiry reminders go to the registered school email.'],
      action: 'Open my schools', href: '/schools', roles: ['school_owner','school_admin']
    },
    {
      title: 'Publish school logos and family enquiry contacts',
      steps: ['Open My schools, choose your school and open School branding and contact information.',
        'Enter the email, telephone or WhatsApp number families should use. Add the visitor address and hours, then save contact information.',
        'Choose the matching logo slot and upload a PNG or JPEG up to 1 MB. Check its preview. Connected systems receive current logos and contact information through the school snapshot.'],
      action: 'Open my schools', href: '/schools', roles: ['school_owner','school_admin']
    },
    corporateSignIn,
    {
      title: 'Invite colleagues with the right access',
      steps: [
        'Open Schools, choose the school and open its team page. Use an account with permission to manage members.',
        'Invite the colleague using their own email and the role appropriate to their work. Ask them to open the invitation and sign in using that address.',
        'Return to the team page to check the invitation or active membership. Review roles when responsibilities change and remove access when someone leaves.'
      ],
      action: 'Find your school', href: '/schools', roles: ['school_owner']
    },
    {
      title: 'Track implementation and module readiness',
      steps: [
        'As a school owner or administrator, open Management and select Implementation. Check that the correct school is selected.',
        'Review the implementation steps and the evidence provided by operations. Record school sign-off when the work meets the stated requirements.',
        'Open the school record to review its module entitlements. Contact support if the education system, module or deployment differs from the agreed setup.'
      ],
      action: 'Open implementation', href: '/management/implementation', roles: ['school_owner','school_admin']
    },
    {
      title: 'Accept an agreement and check activation',
      steps: [
        'Open Schools and select your school. On the Agreements tab, find the offered version and choose Review and accept.',
        'Check the effective date, pricing model, currency and terms before accepting as the school owner. Return to Profile and check the onboarding checklist for any outstanding payment or setup.',
        'Open Modules to see each entitlement and its availability. The school system link appears once the account is eligible and an enabled module is ready at its assigned deployment.'
      ],
      action: 'Review school agreements', href: '/schools', roles: ['school_owner']
    },
    {
      title: 'Authorize a support inspection',
      steps: [
        'In Management, open Support access and select the school. Choose Authorize access and select the support operator investigating the case.',
        'Choose the module or whole-school scope, enter the reason and set the duration. Check the recorded operator, scope and expiry.',
        'Use Inspection history to see activity. Choose Revoke on the active authorization to end access early.'
      ],
      action: 'Manage support access', href: '/management/access', roles: ['school_owner','school_admin']
    },
    {
      title: 'Check a bill and verify an invoice',
      steps: [
        'Open Billing with an account that has billing access. Locate the school invoice and check its currency, tax, total and payment status.',
        'Download the invoice PDF. Scan its QR code to view the verification page and compare the invoice details and current status with the copy you received.',
        'Quote the invoice reference when asking support about a payment or discrepancy.'
      ],
      action: 'Open billing', href: '/billing'
    },
    {
      title: 'Get help and follow a support case',
      steps: [
        'Open Support and look for an existing ticket for the same issue. If you need a new case, select the affected school and describe the problem and its impact.',
        'Include the module, relevant reference and what you expected to happen. Keep passwords, authentication codes and provider keys out of the conversation.',
        'Open the ticket again to read responses and add follow-up information in the same conversation.'
      ],
      action: 'Open support', href: '/support'
    }
  ],
  operator: [
    {title:'Collaborate on a support ticket and hand it over',roles:['owner','ops','support'],action:'Open the support inbox',href:'/support',steps:[
      'Open a ticket and find Ticket team. Claim an unassigned ticket, add a collaborator, or assign it to an eligible operator. Include a handoff note when transferring ownership or releasing a ticket to the queue.',
      'Switch between Public reply and Internal note before writing or attaching a file. Files stay in your private draft. Check their audience and send the reply or internal note to publish them. Preview formatted text, save a private draft, or resolve the ticket when you send a public reply.',
      'Filter the inbox by My ticket team to see your shared work. Open the header account menu to manage profile details, time zone and ticket email notifications.'
    ]},
    {title:'Configure webhook subscriptions and investigate a delivery',roles:['owner','ops','support','finance'],action:'Open Webhooks',href:'/webhooks',steps:[
      'Owners can open Webhooks and choose Add endpoint. Select the country and institution deployment, enter an approved HTTPS destination and select the events it needs. Copy the signing key into the receiving service.',
      'Use the endpoint page to send a test, pause delivery or rotate a key. Install the new key within the 24-hour overlap. The primary SIS endpoint receives all tenant events.',
      'Open Deliveries and filter by endpoint, event ID, topic or state. Open Details for the payload and attempt history. Owners and authorized country operations staff can replay a completed or failed delivery.'
    ]},
    {
      title: 'Set a country’s admission policy',
      steps: ['In Settings, open Admission policy. Choose the company default or a country and select its admission mode.',
        'Choose a registration charge. Select a supported currency, enter the amount the school should pay and check the formatted preview and refund terms. Check the effective policy table after saving.',
        'Use the country override to adapt an individual market. Existing invitations and registration starts retain their original terms.'],
      action: 'Open admission policy', href: '/settings/admission', roles: ['owner']
    },
    {
      title: 'Review registration requests and payments',
      steps: ['In Applications, open Registration requests. Use Assigned to me, Overdue, School has replied or Waiting on school. Under Saved views, give your current filters a name to reuse them. Choose Review request to inspect a case and Next case to continue in that view. Approve access request sends the school an invitation to apply.',
        'Reissue or revoke unused invitations as needed. Rejections and revocations require a reason shared with the school.',
        'Finance can verify a payment with the gateway or record a completed external refund. Deposits credit eligible invoices automatically in the same currency.'],
      action: 'Open registration requests', href: '/applications/admissions', roles: ['owner','ops','finance']
    },
    corporateSignIn,
    {
      title: 'Choose school IDs and manage institution types',
      steps: ['In Settings, open School IDs and institution types. Choose a format, check the example and save. The next approval uses the selected format.',
        'Choose Add institution type, enter a permanent code and display name, and select its education systems. Save to make the type available during intake.',
        'To retire a type, edit it and clear Available for new registrations. Existing school records retain their assigned ID and classification.'],
      action: 'Open registration settings', href: '/settings/school-registry', roles: ['owner']
    },
    {
      title: 'Report school counts and collections by location',
      steps: ['Open Schools by location, choose a country and select a state or region to see its local areas. Location unrecorded includes schools whose location still needs to be supplied.',
        'With finance access, choose a date range to see invoices, payments, refunds and reversals by currency. The dates filter financial transactions. School counts include all approved accounts in the selected area.'],
      action: 'Open schools by location', href: '/reports/geography', roles: ['owner','ops','finance','support']
    },
    {
      title: 'Prepare a country for applications',
      steps: [
        'In Countries, open the market. Enable school onboarding to accept applications under the selected signup status. Turn it off to pause submissions and approvals.',
        'Select Manage country and sector requirements. Choose K–12 or higher education, add the required questions and documents, and mark documents that expire.',
        'Save and preview the draft. A company owner confirms the country team’s approval and publishes it. Saved applications keep their requirements. Set current terms, currencies and education systems in the country settings.',
        'In Hosting, filter missing placements and select the country and education system. Preview the destination, affected schools and credential requirements before saving. In Payment routing, match each currency to the country’s merchant account.',
        'Open Country launches to inspect readiness. Test a registration through the configured market before opening intake to schools.'
      ],
      action: 'Review country launches', href: '/management/launch', roles: ['owner','ops']
    },
    {
      title: 'Review an application and approve the right school',
      steps: [
        'Open Applications, filter by country and status, and select the application. Check both contact verifications, institution type, campuses, requested modules and submitted documents.',
        'If evidence is missing, request information and describe the exact correction needed. Reopen the application after the school replies and inspect the updated files.',
        'Use the decision available to your role and follow the configured approval policy. After approval, check the school record and owner invitation, then track setup under Implementation.'
      ],
      action: 'Review applications', href: '/applications', roles: ['owner','ops']
    },
    {
      title: 'Troubleshoot a missing email, SMS or WhatsApp message',
      steps: [
        'In Settings, open Providers and choose the adapter for the channel. Check the country scope, sender and provider-specific credentials.',
        'Send a test to an authorized recipient. Check delivery activity for the result and inspect the provider response when a delivery fails.',
        'After correcting the configuration, request a fresh verification message from the application and confirm receipt with the recipient.'
      ],
      action: 'Open messaging providers', href: '/settings?tab=providers', roles: ['owner']
    },
    {
      title: 'Connect a school to its services',
      steps: [
        'Open the school record and confirm its country, education system, state and enabled modules. Check that the matching deployment is assigned before handing over access.',
        'In Integrations, configure the authorized consumer. In Webhooks, configure and test the destination. Use delivery history to investigate failed events.',
        'Use Management → Implementation to record the setup evidence and collect school sign-off.'
      ],
      action: 'Open integrations', href: '/integrations', roles: ['owner','ops']
    },
    {
      title: 'Invite operations staff and restrict their access',
      steps: [
        'Open Company staff and start an invitation. Enter each work email and choose the operations, finance, support or owner role appropriate to the work.',
        'For a country assignment, choose that country before sending. Company owners have company-wide access.',
        'Track the invitation in the staff list. Open the staff record to set its department, manager, staff number and induction status. Review effective access, record the review and use offboarding to hand over open tickets and revoke company access.'
      ],
      action: 'Manage company staff', href: '/staff', roles: ['owner']
    },
    {
      title: 'Set up a merchant account and route payments',
      steps: [
        'Open Payment routing and create the merchant account for the gateway and environment. Enter the credentials requested for that adapter. Use a separate account for each set of credentials, including separate accounts for the same gateway in different countries.',
        'Configure the route for the intended country and currency and select that merchant account. Verify that the currency belongs to the country and matches the provider account.',
        'Use a sandbox route to check checkout and reconciliation before configuring the corresponding live route.'
      ],
      action: 'Manage payment routing', href: '/payment-routing', roles: ['owner']
    },
    {
      title: 'Configure brand assets and invoice presentation',
      steps: [
        'Open Settings and select the brand settings. Upload the light and dark logos, wordmark, favicon and invoice logo as needed. Check the previews before saving.',
        'In company-wide Invoices & tax, choose the number format and save. Each new invoice receives its permanent number when issued.',
        'Open the invoice settings and confirm the issuer details, invoice identifiers and tax configuration for the intended scope.',
        'Download an issued invoice from Billing and check its issuer, tax amounts, logo and verification QR code.'
      ],
      action: 'Open settings', href: '/settings', roles: ['owner']
    },
    {
      title: 'Follow daily work and report by country',
      steps: [
        'Open Management → Work queue. Review due work, assign a permitted staff member and follow the link to the source application, ticket or invoice.',
        'In Reports, select the country and reporting period. Check financial totals by currency before exporting.',
        'For recurring delivery, configure the report schedule, recipients and channel. Verify the first delivery and that the intended recipient can open the report.'
      ],
      action: 'Open reports', href: '/reports'
    }
  ]
};

export function PortalGuide({audience, applicantHref, roles}:{
  audience: GuideAudience; applicantHref?: (page: string) => string; roles?: string[];
}) {
  const [search, setSearch] = useState('');
  const needle = search.trim().toLowerCase();
  const available = topics[audience].filter(t => !roles || !t.roles || t.roles.some(r => roles.includes(r)));
  const visible = available.filter(t => [t.title, ...t.steps].join(' ').toLowerCase().includes(needle));
  function destination(href: string) {
    if (applicantHref && href.startsWith('/onboarding/')) return applicantHref(href.slice('/onboarding/'.length));
    return href === '/onboarding/register' ? '/apply' : href;
  }
  return <div className="portal-guide">
    <label className="search"><Search size={16} aria-hidden="true"/><input type="search" aria-label="Search guides"
      placeholder="Search guides…" value={search} onChange={event => setSearch(event.target.value)}/></label>
    {visible.map(topic => <details key={topic.title} className="guide-topic">
      <summary>{topic.title}</summary>
      <ol>{topic.steps.map(step => <li key={step}>{step}</li>)}</ol>
      <Link href={destination(topic.href)}>{topic.action} <ArrowRight size={15} aria-hidden="true"/></Link>
    </details>)}
    {!visible.length && <p role="status">No matching guides. <button type="button" className="entry-link" onClick={() => setSearch('')}>Clear search</button></p>}
  </div>;
}
