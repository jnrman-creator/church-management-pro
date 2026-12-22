-- 0004: family, ministry, child safety, recurring giving and accounting foundations
-- Additive and idempotent. Existing church/member/account records are retained.
CREATE TABLE IF NOT EXISTS households (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), church_id uuid NOT NULL REFERENCES churches(id) ON DELETE CASCADE,
 branch_id uuid NULL REFERENCES branches(id) ON DELETE SET NULL, household_name text NOT NULL, address text NULL,
 primary_contact_member_id uuid NULL REFERENCES members(id) ON DELETE SET NULL, notes text NULL,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_households_church ON households(church_id,household_name);
CREATE TABLE IF NOT EXISTS household_members (
 household_id uuid NOT NULL REFERENCES households(id) ON DELETE CASCADE, member_id uuid NOT NULL REFERENCES members(id) ON DELETE CASCADE,
 relationship text NOT NULL DEFAULT 'member', is_guardian boolean NOT NULL DEFAULT false, is_primary_contact boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(household_id,member_id)
);
CREATE INDEX IF NOT EXISTS idx_household_members_member ON household_members(member_id);
CREATE TABLE IF NOT EXISTS ministry_groups (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), church_id uuid NOT NULL REFERENCES churches(id) ON DELETE CASCADE,
 branch_id uuid NULL REFERENCES branches(id) ON DELETE SET NULL, department_id uuid NULL REFERENCES departments(id) ON DELETE SET NULL,
 name text NOT NULL, description text NULL, group_type text NOT NULL DEFAULT 'ministry',
 leader_member_id uuid NULL REFERENCES members(id) ON DELETE SET NULL, is_active boolean NOT NULL DEFAULT true,
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(church_id,name)
);
CREATE INDEX IF NOT EXISTS idx_ministry_groups_church ON ministry_groups(church_id,is_active);
CREATE TABLE IF NOT EXISTS ministry_group_members (
 group_id uuid NOT NULL REFERENCES ministry_groups(id) ON DELETE CASCADE, member_id uuid NOT NULL REFERENCES members(id) ON DELETE CASCADE,
 role text NOT NULL DEFAULT 'member', joined_at date NOT NULL DEFAULT CURRENT_DATE, status text NOT NULL DEFAULT 'active',
 PRIMARY KEY(group_id,member_id)
);
CREATE INDEX IF NOT EXISTS idx_ministry_group_members_member ON ministry_group_members(member_id);
CREATE TABLE IF NOT EXISTS volunteer_assignments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), church_id uuid NOT NULL REFERENCES churches(id) ON DELETE CASCADE,
 branch_id uuid NULL REFERENCES branches(id) ON DELETE SET NULL, member_id uuid NOT NULL REFERENCES members(id) ON DELETE CASCADE,
 event_id uuid NULL REFERENCES events(id) ON DELETE SET NULL, group_id uuid NULL REFERENCES ministry_groups(id) ON DELETE SET NULL,
 role_name text NOT NULL, starts_at timestamptz NULL, ends_at timestamptz NULL,
 status text NOT NULL DEFAULT 'assigned' CHECK(status IN ('assigned','confirmed','completed','cancelled')),
 notes text NULL, created_by uuid NULL REFERENCES app_users(id) ON DELETE SET NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_volunteer_assignments_church_date ON volunteer_assignments(church_id,starts_at);
CREATE TABLE IF NOT EXISTS child_checkins (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), church_id uuid NOT NULL REFERENCES churches(id) ON DELETE CASCADE,
 branch_id uuid NULL REFERENCES branches(id) ON DELETE SET NULL, child_member_id uuid NOT NULL REFERENCES members(id) ON DELETE CASCADE,
 guardian_member_id uuid NOT NULL REFERENCES members(id) ON DELETE RESTRICT, service_name text NOT NULL, pickup_name text NOT NULL,
 pickup_code_hash text NOT NULL, checked_in_at timestamptz NOT NULL DEFAULT now(),
 checked_in_by uuid NULL REFERENCES app_users(id) ON DELETE SET NULL, checked_out_at timestamptz NULL,
 checked_out_by uuid NULL REFERENCES app_users(id) ON DELETE SET NULL, released_to text NULL,
 status text NOT NULL DEFAULT 'checked_in' CHECK(status IN ('checked_in','checked_out','cancelled'))
);
CREATE INDEX IF NOT EXISTS idx_child_checkins_church_open ON child_checkins(church_id,checked_in_at DESC) WHERE status='checked_in';
CREATE TABLE IF NOT EXISTS giving_plans (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), church_id uuid NOT NULL REFERENCES churches(id) ON DELETE CASCADE,
 member_id uuid NULL REFERENCES members(id) ON DELETE SET NULL, fund_id uuid NULL REFERENCES funds(id) ON DELETE SET NULL,
 amount numeric(14,2) NOT NULL CHECK(amount>0), currency char(3) NOT NULL DEFAULT 'GHS',
 frequency text NOT NULL CHECK(frequency IN ('weekly','monthly','quarterly','annually')), next_due_date date NOT NULL,
 status text NOT NULL DEFAULT 'pending_setup' CHECK(status IN ('pending_setup','active','paused','cancelled')),
 provider text NULL, provider_subscription_id text NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_giving_plans_church_status ON giving_plans(church_id,status,next_due_date);
INSERT INTO chart_accounts(church_id,code,name,account_type,is_system)
SELECT c.id,a.code,a.name,a.account_type,true FROM churches c
CROSS JOIN (VALUES
 ('1000','Cash on Hand','asset'),('1010','Bank Account','asset'),('1020','Mobile Money','asset'),
 ('1200','Accounts Receivable','asset'),('2000','Accounts Payable','liability'),('2100','Restricted Funds Held','liability'),
 ('3000','Opening / Accumulated Funds','equity'),('4000','Tithes','income'),('4010','Offerings','income'),
 ('4020','Donations','income'),('4030','Other Church Income','income'),('5000','Administration Expenses','expense'),
 ('5010','Ministry Expenses','expense'),('5020','Welfare and Benevolence','expense'),('5030','Utilities and Maintenance','expense')
) AS a(code,name,account_type) ON CONFLICT(church_id,code) DO NOTHING;
CREATE TABLE IF NOT EXISTS communication_outbox (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), church_id uuid NOT NULL REFERENCES churches(id) ON DELETE CASCADE,
 channel text NOT NULL CHECK(channel IN ('email','sms')), recipient text NOT NULL, subject text NULL, body text NOT NULL,
 status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','sent','failed','cancelled')),
 provider_message_id text NULL,error_message text NULL,created_by uuid NULL REFERENCES app_users(id) ON DELETE SET NULL,
 created_at timestamptz NOT NULL DEFAULT now(),sent_at timestamptz NULL
);
CREATE INDEX IF NOT EXISTS idx_communication_outbox_church ON communication_outbox(church_id,created_at DESC);
