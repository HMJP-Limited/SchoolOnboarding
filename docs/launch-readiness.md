# SchoolOnboarding launch and recovery

SchoolOnboarding owns the school ID, country, institution classification, assigned deployment, subscription, module entitlements and access decisions. The future SIS will own academic and student records, school staff and parent identities, and school SSO for LMS and exams. The reference consumer lets engineering test the boundary before the separate K–12 and higher-education SIS projects are available.

## Country intake

1. In **Countries**, choose the country, then **Manage country and sector requirements**. Select K–12 or higher education. An operations user assigned to the market can draft up to twelve required questions and five required documents. Mark documents that require a reviewer to record an expiry date.
2. Preview the saved draft with the country team. A company owner publishes after confirming sign-off. Concurrent edits require a reload. New registrations use the published version. Existing submissions and resumed server drafts with a selected sector keep their saved version. Earlier installations retain their country document defaults in sectors without a publication. Applications submitted before versioning keep their original approval process.
3. Schools choose their country first. By default they request access and redeem the invitation that operations emails upon approval. Admitted schools select their education system, answer the sector questions, attach documents and accept the current country terms. Changing a published terms text requires a new terms version. Server draft links last fourteen days. Uploads must be reselected on resume. A school changing sectors reviews the new questions and required files before confirming.
4. After email and mobile verification, open **Applications → Review registration documents**. Reviewers can accept each current file or explain a replacement request. Schools upload the corrected file under **Documents** and respond under **Reviewer messages**. Approval checks required current files, expiry, outstanding queries and contact verification. An invitation grants the approved owner access to the school workspace.
5. After approval, school owners and administrators renew files under **My schools → Registration documents**. Accepted files that expire within thirty days generate an email reminder. Expiry generates a second reminder and a country-scoped operations task. A replacement pending review also appears in the work queue. An accepted renewal resolves the old expiry task. Suspension remains an explicit access decision.

## Evidence for opening registration

Use one row for each enabled combination. The corporate owner records the evidence links and decision in the launch record. Keep private documents, personal contact data and credentials in the restricted evidence store.

| Market | Sector | Country team sign-off | Hosted rehearsal | Release decision |
| --- | --- | --- | --- | --- |
| Ghana | K–12 | Pending | Pending | Pending |
| Ghana | Higher education | Pending | Pending | Pending |
| Nigeria | K–12 | Pending | Pending | Pending |
| Nigeria | Higher education | Pending | Pending | Pending |

| Owner | Evidence to collect on the target environment |
| --- | --- |
| Country operations | Confirm legal registration questions, acceptable evidence, expiry handling, approved terms version, privacy notice, retention and query turnaround with the country team. Publish the approved intake and verify each item in **Management → Country launches**. |
| Identity and client support | Register a controlled school on mobile and desktop. Receive actual email and SMS in approved test destinations. Resume a draft, answer a reviewer, replace a document, accept the owner invitation and test staff roles, MFA, recovery and institutional sign-in with the intended identity tenants. Record delivery IDs and timestamps. |
| Finance | Verify each currency and live merchant account, invoice issuer, applicable tax rules, branded PDF and scan-to-verify result. Use provider-approved test transactions for duplicate callbacks, refunds, unsettled payments, cross-currency rejection and reconciliation. Reconcile country totals with the system-wide report by currency. |
| Support and communications | Deliver and reply to a support notification, exercise an SLA escalation and retry a failed delivery. Test the enabled email, SMS and WhatsApp adapters using controlled recipients. Download branded reports and verify scheduled delivery for each enabled channel. |
| Platform and integrations | Confirm DNS, TLS, the approved country/sector hosting allocation, secrets, private file access and transport signing. Verify API, webhook replay, deployment credentials and MCP approvals under each role. Confirm a reference client receives readiness, can launch an eligible school, and loses access after suspension within the configured cache window. Record the actual service available to schools before promising module access. |
| On-call lead | Exercise the recovery and release procedures below. Record start/end times, latest usable backup, private files recovered, identity login, invoice totals, audit history, alert receipt, rollback and the approved release image digest. |

The automated browser run covers four country/sector combinations with a loopback OIDC test issuer. It exercises email-link and SMS-code handling, reviewer decisions, owner invitations, private file renewal, deployment isolation, trial access and suspension. The service suite covers billing, integrations, support, reporting, permissions and upgrade paths. Real delivery, commercial terms, operating capacity and country approval need separate evidence.

## Release and monitoring

Run the **Verify** workflow on the proposed commit on main. Dispatch **Build and deploy** to staging with the full forty-character commit SHA. The workflow checks the successful CI run and browser rehearsal for that SHA, builds and deploys a digest-pinned image, checks portal readiness and the identity redirect, and records the image in a staging artifact for thirty days. Production promotion consumes that same image. Configure the GitHub production environment with the launch approvers. Record the rehearsal links and restoration evidence before approving promotion. A failed deployment attempts to reactivate the previous release. Rehearse with a backward-compatible schema and keep the prior image available.

Run `deploy/monitor.sh` from an independent host every minute with `PORTAL_URL` and `OIDC_ISSUER`. Alert on a nonzero exit. Configure `BACKUP_DESTINATION` for a recovery-point freshness check. For queue checks, run from a trusted monitor with a read-only PostgreSQL service profile named in `MONITOR_PGSERVICE`. Check failed and delayed email, SMS, WhatsApp, webhook and export jobs, then inspect the affected country in the work queue. Record a test incident delivery to the responsible on-call person.

## Backup and recovery

The operating targets are a maximum **one hour of data loss** and **four hours to restore service**. Measure the age of the earliest database snapshot in the recovered set at incident time. Measure recovery through restored login, billing data, private file access and controlled resumption of delivery.

- Schedule `deploy/backup.sh` on the database host every thirty minutes with a non-overlapping scheduler, for example cron running `flock -n /run/lock/schoolops-backup /srv/schoolops/deploy/backup.sh`. Load the deployment environment and its Compose project name. Alert when a run fails, overlaps or takes longer than the interval.
- Set `BACKUP_DESTINATION` to an independent S3 prefix or rclone remote and `BACKUP_AGE_RECIPIENT` to the recovery public key. Set `BACKUP_OBJECT_SOURCE` to an rclone remote for the private application bucket. Set `BACKUP_OBJECT_ARCHIVE` to an rclone **crypt** remote backed by an independent, versioned destination. Use different source and backup credentials. Keep age private keys, rclone recovery configuration, credential-encryption and signing keys, identity secrets, approved image digests and infrastructure configuration in the recovery vault.
- The backup writes app and identity dumps, extracts the exact private-object keys referenced by the app dump, copies missing immutable files, checks their presence and uploads an encrypted manifest and dump hashes. It updates `latest-complete` only when the set is complete. A database-only installation still writes both dumps. Enable retention and object lock in the off-host store under the approved country policy. Retain private file versions for as long as any retained snapshot references them.
- On a clean Linux recovery host with Docker, PostgreSQL 17 image, age, rclone, GNU utilities and AWS CLI for S3, set `BACKUP_DESTINATION`, `BACKUP_OBJECT_ARCHIVE` and the absolute `BACKUP_AGE_IDENTITY` path. Run `deploy/restore-drill.sh`. It decrypts and checks both dumps, retrieves every listed file, restores into a new network-isolated database container, verifies readable portal and identity tables and reports snapshot age and elapsed time. Scratch data and the container are removed on exit.
- In a hosted exercise, restore both databases and private objects into a separate staging environment. Supply the recovered keys, redirect email/SMS/payment/webhooks to controlled sinks, and compare country school counts and balances with pre-incident evidence. Open a restored private document, sign in with a restored identity, verify a stored invoice and exercise a module access check. Record total recovery time including infrastructure, DNS and validation. Obtain incident-owner approval before switching production traffic or replaying queued deliveries.

A CI drill uses disposable databases, synthetic private objects and local encrypted archive storage. Run a timed drill against actual off-host backups at launch and after changes to hosts, storage, credentials or recovery procedures. Record the commit, environment, snapshot timestamp, measured loss window, elapsed recovery time, operator, evidence links and any follow-up action.
