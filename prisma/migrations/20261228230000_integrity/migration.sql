-- One live disbursement per loan: a new attempt is only possible after a confirmed failure or reversal.
CREATE UNIQUE INDEX "disbursements_one_live_per_loan" ON "disbursements" ("loan_id")
  WHERE "status" IN ('PENDING', 'QUEUED', 'PROCESSING', 'SUCCESSFUL', 'REQUIRES_RECONCILIATION');

-- One live offer per application, one live version per product and for the credit policy.
CREATE UNIQUE INDEX "loan_offers_one_issued" ON "loan_offers" ("application_id") WHERE "status" = 'ISSUED';
CREATE UNIQUE INDEX "product_versions_one_active" ON "loan_product_versions" ("product_id") WHERE "status" = 'ACTIVE';
CREATE UNIQUE INDEX "credit_policy_one_active" ON "credit_policy_versions" ("status") WHERE "status" = 'ACTIVE';

ALTER TABLE "loans" ADD CONSTRAINT "loans_balances_nonneg" CHECK (
  "principal_kobo" > 0 AND "outstanding_principal_kobo" >= 0 AND "outstanding_interest_kobo" >= 0
  AND "outstanding_fees_kobo" >= 0 AND "credit_balance_kobo" >= 0
  AND "outstanding_principal_kobo" <= "principal_kobo");
ALTER TABLE "instalments" ADD CONSTRAINT "instalments_not_overpaid" CHECK (
  "principal_paid_kobo" BETWEEN 0 AND "principal_kobo"
  AND "interest_paid_kobo" BETWEEN 0 AND "interest_kobo"
  AND "fees_paid_kobo" BETWEEN 0 AND "fees_kobo");
ALTER TABLE "payments" ADD CONSTRAINT "payments_amount_positive" CHECK ("amount_kobo" > 0);
ALTER TABLE "disbursements" ADD CONSTRAINT "disbursements_amount_positive" CHECK ("amount_kobo" > 0);
ALTER TABLE "loan_applications" ADD CONSTRAINT "applications_amount_positive" CHECK ("requested_kobo" > 0);
ALTER TABLE "approval_requests" ADD CONSTRAINT "approvals_maker_is_not_checker" CHECK ("checker_id" IS NULL OR "checker_id" <> "maker_id" OR "status" = 'CANCELLED');

-- Audit rows are append-only. Combined with the hash chain this makes tampering evident.
CREATE FUNCTION reject_audit_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only';
END $$;
CREATE TRIGGER "audit_logs_append_only" BEFORE UPDATE OR DELETE ON "audit_logs"
  FOR EACH ROW EXECUTE FUNCTION reject_audit_change();
