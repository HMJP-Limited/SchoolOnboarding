# School registration and verification

## School representative

Choose the country on **Register a school** and enter the institution’s legal name and work email. In a request-access country, the email receipt contains a private link and a case reference. Open the link and select **Confirm my email and open my case**. Progress shows the review target. In **Messages**, the reviewer can ask questions before issuing an invitation. An expired private link can be renewed at `/registration` using the case reference and the invited email address.

In **Verification**, enter the authority that registered or accredited the institution and its official number. If the institution already uses SchoolOps, enter its existing SchoolOps ID under **Claim an existing school**. The operations reviewer checks the representative’s authority. An existing school owner decides whether to invite a claimant to the school team.

| Responsibility | Actions before approval |
| --- | --- |
| Registration lead | Manage the case, invite or remove collaborators, prepare details, submit documents, authorize agreements and transfer responsibility |
| Preparer | Enter the institution’s contact, address and city and correct the verified application |
| Uploader | Stage documents before submission and supply additional or replacement evidence during review |
| Authorizer | Declare the official registration and record acceptance of the published terms and data processing agreement as a named signatory |

Each collaborator verifies their own email link. To transfer ownership, invite an authorizer and wait for their confirmation. Then use **Collaborators → Transfer case ownership**. Transfer revokes the former lead’s case access and resume credentials and sends a fresh link to the successor. After submission, the successor must verify the contact mobile number and operations must review the representative again. Previously signed receipts retain their original signer.

Use **Documents** to upload a PDF, PNG or JPEG under the exact document name requested by the application. The wizard can also upload required files directly. The limit is five files and 2 MB in total. For an interrupted transfer, select the same file again. The server checks its checksum and resumes from acknowledged bytes. After submission, replacements enter the application’s existing document review history.

Redeem the registration code from the invitation, complete the country and sector requirements, and review the current agreements. If a delegate has authorized different versions, they must return to **Verification** and accept the current versions before submission. Download the acceptance receipt from the applicant overview or registration case. It includes the signer, timestamp and text accepted. The **Language / Langue** selector changes the registration language. Reviewers write messages in the recipient’s language. Countries can publish French versions of legal text and verification instructions.

## Operations reviewer

Open **Applications → Registration requests**, then choose a reviewer view or enter a search. **Saved views** keeps a named combination of filters for your account. **Review request** opens the dossier and **Next case** continues within the same filters. The queue shows how long each case has been waiting. Set the reviewer and target date. Inspect scanner-cleared evidence and correspondence. Record the issuing authority, official identifier, independent source, verification method, representative contact and finding. A published regulator register, callback to a number from the regulator’s directory or confirmation from the issuing authority are supported evidence sources. The reviewer records who was authorized to act for the institution.

The access invitation lets the school apply. Final school approval additionally checks the institution review, verified email and mobile number, and the application’s document rules. An official identifier can belong to one school per issuing authority and country. Possible existing schools appear in the dossier. Referring an existing school claim closes the duplicate request and emails the registered owners. Billing and membership stay under their control.

The conversion table shows cases, verified contacts, invitations or starts, submissions, approvals and overdue reviews by country. The worker alerts assigned reviewers and owners about overdue verified requests. Country-scoped staff see their assigned markets. Company owners can place or release a retention hold in a dossier.

## Networks and SIS activation

In **School network**, a verified lead can request another institution in an enabled request-access country. Each legal entity has its own case, invitation, review, payment policy and school account. Within the network, the lead can copy a cleared document by source school and document name. Each receiving school reviews its own copy. Each school separately invites its own tenant members.

**School platform** shows the assigned country and education sector, SIS readiness and activation. The school can launch the SIS after the correct deployment acknowledges readiness and subscription access is eligible. The worker alerts operations about stalled handoffs and requests provisioning again for assigned deployments. The reference consumer can demonstrate an idempotent provisioning callback with `REFERENCE_PROVISION_DIR` set to a writable private directory. A production SIS returns readiness after its own provisioning completes.

## Deployment and retention

The Compose API uses the internal ClamAV service. To host the scanner separately, configure `CLAMAV_HOST` and `CLAMAV_PORT` on the private network. The API rejects uploads if the scanner cannot return clearance. Legacy evidence is scanned on first review or download. The local demo simulates scanning. Production needs reachable object storage, current scanner signatures, and email and SMS delivery configured for the enabled markets.

Under **Countries → Signup and retention**, publish the applicable terms, optional DPA and versions, and retention periods for rejected, withdrawn and abandoned records. Defaults are 90, 90 and 180 days respectively, measured from the latest relevant activity. A company owner’s legal hold suspends erasure. Cases with unresolved payment exceptions or unallocated deposits also stay available for reconciliation. The worker removes registration evidence and personal case data, revokes links and queues unreferenced stored files for deletion. Billing and reviewer audit records follow their accounting and audit lifecycles. Configure appropriate retention periods for each jurisdiction before launch.

Encrypted backups also publish the current holds and erasure ledger separately from the selected recovery point. Use `deploy/backup.sh --privacy-only` to refresh the encrypted ledger independently of a full backup. Keep it current and access-controlled. During restoration, apply the current schema and replay the latest ledger before returning a restored database or private objects to service. The restore drill performs this replay and removes erased objects from the restored copy. Configure archive lifecycle and object-lock periods with the backup provider. Immutable backup copies expire according to those periods. [Restore replay SQL](../deploy/restore-registration-privacy.sql)

The operations MCP exposes case reading, evidence download, reviewer assignment, representative verification, correspondence, claims, retention holds and conversion reporting under the portal’s role and country checks. The catalog includes the input schema and authorization scope for each workflow. [Administration tool reference](../reference/administration-tools.json)

