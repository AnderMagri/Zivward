-- Run once per database by an administrator (not by the application).
-- ledgerfast_owner owns the schema and runs migrations. ledgerfast_app is what the API uses: it does not own
-- any table, so row-level security always applies to it. Neither role may be a superuser or have BYPASSRLS.
-- In production, give each role LOGIN and a credential from the secret store, or grant them to login roles.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'ledgerfast_owner') THEN
    CREATE ROLE ledgerfast_owner NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'ledgerfast_app') THEN
    CREATE ROLE ledgerfast_app NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
  EXECUTE format('GRANT CREATE ON DATABASE %I TO ledgerfast_owner', current_database());
END
$$;
