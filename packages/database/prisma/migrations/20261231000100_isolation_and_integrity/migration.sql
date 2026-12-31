-- Rules Prisma's schema language cannot express. Review by hand; do not regenerate.

-- 1. No double booking. Active appointments for one staff member may never overlap,
--    whatever code path or race produced them. Buffer time is included.
CREATE EXTENSION IF NOT EXISTS btree_gist;
ALTER TABLE appointments
  ADD CONSTRAINT appointments_valid_range CHECK (starts_at < ends_at AND ends_at <= blocked_until),
  ADD CONSTRAINT appointments_no_overlap EXCLUDE USING gist (
    staff_id WITH =,
    tstzrange(starts_at, blocked_until, '[)') WITH &&
  ) WHERE (status IN ('PENDING_CONFIRMATION', 'CONFIRMED', 'CHECKED_IN', 'IN_PROGRESS'));

-- 2. Value checks.
ALTER TABLE services ADD CONSTRAINT services_values CHECK (price_minor >= 0 AND duration_min > 0 AND buffer_min >= 0);
ALTER TABLE business_hours ADD CONSTRAINT business_hours_range CHECK (weekday BETWEEN 1 AND 7 AND start_min >= 0 AND start_min < end_min AND end_min <= 1440);
ALTER TABLE staff_shifts ADD CONSTRAINT staff_shifts_range CHECK (weekday BETWEEN 1 AND 7 AND start_min >= 0 AND start_min < end_min AND end_min <= 1440);
ALTER TABLE staff_breaks ADD CONSTRAINT staff_breaks_range CHECK (weekday BETWEEN 1 AND 7 AND start_min >= 0 AND start_min < end_min AND end_min <= 1440);
ALTER TABLE staff_leaves ADD CONSTRAINT staff_leaves_range CHECK (starts_at < ends_at);
ALTER TABLE trials ADD CONSTRAINT trials_range CHECK (started_at < expires_at);

-- 3. History cannot be rewritten.
CREATE FUNCTION reject_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
END $$;
CREATE TRIGGER trials_immutable BEFORE UPDATE OR DELETE ON trials FOR EACH ROW EXECUTE FUNCTION reject_change();
CREATE TRIGGER trial_adjustments_immutable BEFORE UPDATE OR DELETE ON trial_adjustments FOR EACH ROW EXECUTE FUNCTION reject_change();
CREATE TRIGGER appointment_events_immutable BEFORE UPDATE OR DELETE ON appointment_events FOR EACH ROW EXECUTE FUNCTION reject_change();
CREATE TRIGGER audit_logs_immutable BEFORE UPDATE OR DELETE ON audit_logs FOR EACH ROW EXECUTE FUNCTION reject_change();

-- 4. Tenant isolation. The API switches to salon_app inside every tenant transaction and
--    sets app.business_id. With no business set, the policies match nothing.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'salon_app') THEN
    CREATE ROLE salon_app NOLOGIN;
  END IF;
END $$;
GRANT salon_app TO CURRENT_USER;
GRANT USAGE ON SCHEMA public TO salon_app;

CREATE FUNCTION current_business() RETURNS uuid LANGUAGE sql STABLE AS
  $$ SELECT NULLIF(current_setting('app.business_id', true), '')::uuid $$;

DO $$
DECLARE t text;
BEGIN
  FOR t IN
    SELECT c.table_name FROM information_schema.columns c
    WHERE c.table_schema = 'public' AND c.column_name = 'business_id'
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant ON %I TO salon_app USING (business_id = current_business()) WITH CHECK (business_id = current_business())', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO salon_app', t);
  END LOOP;
END $$;

ALTER TABLE businesses ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON businesses TO salon_app USING (id = current_business()) WITH CHECK (id = current_business());
GRANT SELECT, UPDATE ON businesses TO salon_app;

REVOKE UPDATE, DELETE ON trials, trial_adjustments, appointment_events, audit_logs, customer_consents FROM salon_app;
-- Extensions are a platform-admin action, never a tenant one.
REVOKE INSERT ON trial_adjustments FROM salon_app;

-- Tenant code may show a colleague's name and email. Password hashes and sessions stay out of reach.
GRANT SELECT (id, name, email) ON users TO salon_app;
