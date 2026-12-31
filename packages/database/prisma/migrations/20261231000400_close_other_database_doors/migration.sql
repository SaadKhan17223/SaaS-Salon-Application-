-- Hosted databases can expose tables directly over the web through roles of their own
-- (Neon: authenticated, anonymous; Supabase: authenticated, anon). This app never uses them:
-- everything goes through the API. Take away whatever those roles may have been given, now and for
-- tables created later.
DO $$
DECLARE r text;
BEGIN
  REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC;
  FOR r IN SELECT rolname FROM pg_roles WHERE rolname IN ('authenticated', 'anonymous', 'anon') LOOP
    EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %I', r);
    EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM %I', r);
    EXECUTE format('REVOKE ALL ON SCHEMA public FROM %I', r);
    EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM %I', r);
  END LOOP;
END $$;

-- Second lock: accounts, sessions and codes had no row-level security because only the API's own
-- login reads them. With it on, any other role sees no rows even if it is granted access by mistake.
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_tokens ENABLE ROW LEVEL SECURITY;
-- Tenant code may still read colleagues' names and emails; column grants keep the rest hidden.
CREATE POLICY colleagues ON users FOR SELECT TO salon_app USING (
  EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = users.id AND m.business_id = current_business())
);
