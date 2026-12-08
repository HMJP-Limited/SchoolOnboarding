-- Run on the isolated restored database with the latest decrypted privacy ledger.
BEGIN;
CREATE TEMP TABLE exported_privacy(case_id text PRIMARY KEY,application_id text,erased boolean NOT NULL,hold_reason text);
\copy exported_privacy FROM '/tmp/registration-privacy.csv' WITH (FORMAT csv)
CREATE TEMP TABLE latest_registration_privacy AS SELECT d.case_id,l.erased,l.hold_reason
  FROM exported_privacy l JOIN admission_cases c ON c.id=l.case_id OR (l.application_id IS NOT NULL AND c.application_id=l.application_id)
  JOIN registration_dossiers d ON d.case_id=c.id;
UPDATE registration_dossiers d SET hold_reason=NULL WHERE hold_reason IS NOT NULL AND NOT EXISTS(SELECT 1 FROM latest_registration_privacy l WHERE l.case_id=d.case_id);
UPDATE registration_dossiers d SET hold_reason=l.hold_reason FROM latest_registration_privacy l WHERE l.case_id=d.case_id;
-- A case may still have been awaiting review at the selected recovery point.
UPDATE applications a SET status='withdrawn' FROM admission_cases c JOIN latest_registration_privacy l ON l.case_id=c.id
  WHERE l.erased AND a.id=c.application_id AND NOT EXISTS(SELECT 1 FROM tenants t WHERE t.application_id=a.id);
SELECT erase_registration_case(case_id) FROM latest_registration_privacy WHERE erased;
DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM latest_registration_privacy l JOIN registration_dossiers d USING(case_id) WHERE l.erased AND d.erased_at IS NULL)
  THEN RAISE EXCEPTION 'A retained registration conflicts with the erasure ledger. Keep this restore offline.'; END IF;
END $$;
COMMIT;
