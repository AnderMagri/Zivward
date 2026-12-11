-- Phase 1: each account mapped to a tax-form line, kept per company so every later period of that company
-- starts from the same mapping. Runs as ledgerfast_owner inside one transaction.
--
-- Rules this schema enforces:
--  * The mapping history is append-only. A mapping revision is a numbered batch of changes; revisions only grow
--    one at a time, and changes are accepted only for the company's latest revision.
--  * Each revision records who made it (and the agent, if any) and an idempotency key, as edit events do.
--  * The current mapping is the latest change per account; a change with no line clears the account's line.
--  * Which lines exist and which accounts they take is checked by the engine before anything is written.

-- The file's own account type (for example QuickBooks "Other Current Asset"), kept as a hint for suggestions.
-- Not part of the source fingerprint: it never changes a figure.
ALTER TABLE ledgerfast.snapshot_accounts ADD COLUMN type_text text NOT NULL DEFAULT '' CHECK (length(type_text) <= 64);

CREATE TABLE ledgerfast.mapping_revisions (
  tenant_id       uuid NOT NULL,
  company_id      uuid NOT NULL,
  revision        integer NOT NULL CHECK (revision >= 1),
  catalog         text NOT NULL CHECK (catalog ~ '^[a-z0-9-]{1,32}$'),
  actor_id        uuid NOT NULL,
  actor_kind      text NOT NULL CHECK (actor_kind IN ('user', 'agent')),
  agent_name      text CHECK (length(agent_name) BETWEEN 1 AND 100),
  idempotency_key text NOT NULL CHECK (length(idempotency_key) BETWEEN 8 AND 200),
  -- SHA-256 of the request's changes, so a reused key with a different request is refused, not replayed.
  request_hash    text NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, company_id, revision),
  UNIQUE (tenant_id, company_id, idempotency_key),
  CHECK ((actor_kind = 'agent') = (agent_name IS NOT NULL)),
  FOREIGN KEY (tenant_id, company_id) REFERENCES ledgerfast.companies (tenant_id, id),
  FOREIGN KEY (tenant_id, actor_id) REFERENCES ledgerfast.users (tenant_id, id)
);

CREATE TABLE ledgerfast.mapping_changes (
  tenant_id  uuid NOT NULL,
  company_id uuid NOT NULL,
  revision   integer NOT NULL,
  account_id text NOT NULL CHECK (length(account_id) BETWEEN 1 AND 64),
  line_id    text CHECK (line_id ~ '^[A-Za-z0-9.]{1,16}$'),
  PRIMARY KEY (tenant_id, company_id, revision, account_id),
  FOREIGN KEY (tenant_id, company_id, revision) REFERENCES ledgerfast.mapping_revisions (tenant_id, company_id, revision)
);
CREATE INDEX mapping_changes_latest ON ledgerfast.mapping_changes (tenant_id, company_id, account_id, revision DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['mapping_revisions', 'mapping_changes']
  LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON ledgerfast.%I FOR EACH ROW EXECUTE FUNCTION ledgerfast.refuse_change()', t || '_append_only', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON ledgerfast.%I FOR EACH STATEMENT EXECUTE FUNCTION ledgerfast.refuse_change()', t || '_no_truncate', t);
    EXECUTE format('ALTER TABLE ledgerfast.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE ledgerfast.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON ledgerfast.%I USING (tenant_id = ledgerfast.current_tenant()) WITH CHECK (tenant_id = ledgerfast.current_tenant())', t);
  END LOOP;
END
$$;

-- Revisions are numbered 1, 2, 3… per company, with no gaps; changes belong to the latest revision only.
CREATE FUNCTION ledgerfast.mapping_in_order() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
DECLARE
  latest integer;
BEGIN
  SELECT coalesce(max(r.revision), 0) INTO latest FROM ledgerfast.mapping_revisions r
   WHERE r.tenant_id = NEW.tenant_id AND r.company_id = NEW.company_id;
  IF TG_TABLE_NAME = 'mapping_revisions' THEN
    IF NEW.revision <> latest + 1 THEN
      RAISE EXCEPTION 'the next mapping revision is %', latest + 1 USING ERRCODE = 'P0001';
    END IF;
  ELSIF NEW.revision <> latest THEN
    RAISE EXCEPTION 'mapping changes belong to the latest revision, %', latest USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER mapping_revisions_in_order BEFORE INSERT ON ledgerfast.mapping_revisions
  FOR EACH ROW EXECUTE FUNCTION ledgerfast.mapping_in_order();
CREATE TRIGGER mapping_changes_in_order BEFORE INSERT ON ledgerfast.mapping_changes
  FOR EACH ROW EXECUTE FUNCTION ledgerfast.mapping_in_order();

GRANT SELECT ON ledgerfast.mapping_revisions, ledgerfast.mapping_changes TO ledgerfast_app;
GRANT INSERT (tenant_id, company_id, revision, catalog, actor_id, actor_kind, agent_name, idempotency_key, request_hash)
  ON ledgerfast.mapping_revisions TO ledgerfast_app;
GRANT INSERT ON ledgerfast.mapping_changes TO ledgerfast_app;
