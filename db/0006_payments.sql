-- 0006: Paystack checkout and webhook transaction ledger
CREATE TABLE IF NOT EXISTS payment_transactions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 church_id uuid NOT NULL REFERENCES churches(id) ON DELETE CASCADE,
 member_id uuid NULL REFERENCES members(id) ON DELETE SET NULL,
 fund_id uuid NULL REFERENCES funds(id) ON DELETE SET NULL,
 giving_plan_id uuid NULL REFERENCES giving_plans(id) ON DELETE SET NULL,
 reference text NOT NULL UNIQUE,
 amount numeric(14,2) NOT NULL CHECK(amount>0),
 currency char(3) NOT NULL DEFAULT 'GHS',
 donor_email text NOT NULL,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','success','failed','abandoned')),
 authorization_url text NULL,
 provider_response jsonb NULL,
 contribution_id uuid NULL REFERENCES contributions(id) ON DELETE SET NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 paid_at timestamptz NULL
);
CREATE INDEX IF NOT EXISTS idx_payment_transactions_church_date ON payment_transactions(church_id,created_at DESC);
