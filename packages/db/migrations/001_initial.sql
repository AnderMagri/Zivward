-- LedgeFast Phase 0 schema. Runs as ledgerfast_owner inside one transaction.
--
-- Rules this schema enforces, not just the application:
--  * Every tenant-owned row carries tenant_id. Row-level security is enabled and FORCED on every table, so even
--    the owner sees only the tenant set for the transaction (ledgerfast.tenant_id). No tenant set: no rows.
--  * Child rows reference parents through (tenant_id, id), so a row can never point into another tenant.
--  * Source books, edit events, results and checks are append-only (triggers refuse UPDATE and DELETE).
--  * A snapshot's revision moves only one step at a time, and only when the matching edit event exists.
--  * New history is accepted only in order: snapshots start at revision 0; events and results only for the next revision.
--  * The application role may insert only the columns it supplies; IDs, revisions and timestamps come from the database.
--  * IDs are random UUIDs. Money is bigint cents.

CREATE FUNCTION ledgerfast.current_tenant() RETURNS uuid
  LANGUAGE sql STABLE
  AS $$ SELECT nullif(current_setting('ledgerfast.tenant_id', true), '')::uuid $$;

CREATE FUNCTION ledgerfast.refuse_change() RETURNS trigger
  LANGUAGE plpgsql
  AS $$ BEGIN RAISE EXCEPTION 'ledgerfast.% is append-only', TG_TABLE_NAME USING ERRCODE = 'P0001'; END $$;

CREATE TABLE ledgerfast.tenants (
  id         uuid PRIMARY KEY,
  name       text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE ledgerfast.users (
  tenant_id    uuid NOT NULL REFERENCES ledgerfast.tenants (id),
  id           uuid NOT NULL DEFAULT gen_random_uuid(),
  email        text NOT NULL CHECK (email = lower(email) AND position('@' IN email) > 1),
  display_name text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 200),
  role         text NOT NULL CHECK (role IN ('admin', 'reviewer', 'preparer', 'viewer')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (id),
  UNIQUE (tenant_id, email)
);

CREATE TABLE ledgerfast.companies (
  tenant_id  uuid NOT NULL REFERENCES ledgerfast.tenants (id),
  id         uuid NOT NULL DEFAULT gen_random_uuid(),
  name       text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (id)
);

CREATE TABLE ledgerfast.snapshots (
  tenant_id   uuid NOT NULL,
  id          uuid NOT NULL DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL,
  period_end  date NOT NULL,
  basis       text NOT NULL CHECK (basis IN ('accrual', 'cash', 'tax')),
  label       text NOT NULL DEFAULT '' CHECK (length(label) <= 200),
  rate_bps    integer NOT NULL CHECK (rate_bps BETWEEN 0 AND 10000),
  source_hash text NOT NULL CHECK (source_hash ~ '^[0-9a-f]{64}$'),
  revision    integer NOT NULL DEFAULT 0 CHECK (revision >= 0),
  created_by  uuid NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (id),
  FOREIGN KEY (tenant_id, company_id) REFERENCES ledgerfast.companies (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES ledgerfast.users (tenant_id, id)
);

CREATE TABLE ledgerfast.snapshot_accounts (
  tenant_id   uuid NOT NULL,
  snapshot_id uuid NOT NULL,
  account_id  text NOT NULL CHECK (length(account_id) BETWEEN 1 AND 64),
  name        text NOT NULL CHECK (length(name) <= 200),
  kind        text NOT NULL CHECK (kind IN ('revenue', 'expense', 'balance')),
  PRIMARY KEY (tenant_id, snapshot_id, account_id),
  FOREIGN KEY (tenant_id, snapshot_id) REFERENCES ledgerfast.snapshots (tenant_id, id)
);

CREATE TABLE ledgerfast.ledger_rows (
  tenant_id   uuid NOT NULL,
  snapshot_id uuid NOT NULL,
  line        integer NOT NULL CHECK (line >= 1),
  account_id  text NOT NULL,
  region      text NOT NULL DEFAULT '' CHECK (length(region) <= 64),
  cents       bigint NOT NULL,
  PRIMARY KEY (tenant_id, snapshot_id, line),
  FOREIGN KEY (tenant_id, snapshot_id, account_id)
    REFERENCES ledgerfast.snapshot_accounts (tenant_id, snapshot_id, account_id)
);

CREATE TABLE ledgerfast.snapshot_adjustments (
  tenant_id     uuid NOT NULL,
  snapshot_id   uuid NOT NULL,
  adjustment_id text NOT NULL CHECK (length(adjustment_id) BETWEEN 1 AND 64),
  label         text NOT NULL CHECK (length(label) <= 200),
  initial_cents bigint NOT NULL,
  PRIMARY KEY (tenant_id, snapshot_id, adjustment_id),
  FOREIGN KEY (tenant_id, snapshot_id) REFERENCES ledgerfast.snapshots (tenant_id, id)
);

-- The audit log. One row per accepted change; same-value edits are not recorded because nothing changed.
CREATE TABLE ledgerfast.edit_events (
  tenant_id       uuid NOT NULL,
  snapshot_id     uuid NOT NULL,
  revision        integer NOT NULL CHECK (revision >= 1),
  adjustment_id   text NOT NULL,
  old_cents       bigint NOT NULL,
  new_cents       bigint NOT NULL CHECK (new_cents <> old_cents),
  actor_id        uuid NOT NULL,
  actor_kind      text NOT NULL CHECK (actor_kind IN ('user', 'agent')),
  agent_name      text CHECK (length(agent_name) BETWEEN 1 AND 100),
  idempotency_key text NOT NULL CHECK (length(idempotency_key) BETWEEN 8 AND 200),
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, snapshot_id, revision),
  UNIQUE (tenant_id, snapshot_id, idempotency_key),
  CHECK ((actor_kind = 'agent') = (agent_name IS NOT NULL)),
  FOREIGN KEY (tenant_id, snapshot_id, adjustment_id)
    REFERENCES ledgerfast.snapshot_adjustments (tenant_id, snapshot_id, adjustment_id),
  FOREIGN KEY (tenant_id, actor_id) REFERENCES ledgerfast.users (tenant_id, id)
);

-- Figures as computed for each revision, keyed by the engine and rules that produced them.
CREATE TABLE ledgerfast.results (
  tenant_id        uuid NOT NULL,
  snapshot_id      uuid NOT NULL,
  revision         integer NOT NULL CHECK (revision >= 0),
  engine_version   text NOT NULL,
  rules_version    text NOT NULL,
  input_hash       text NOT NULL CHECK (input_hash ~ '^[0-9a-f]{64}$'),
  revenue          bigint NOT NULL,
  expenses         bigint NOT NULL,
  book_income      bigint NOT NULL,
  net_adjustments  bigint NOT NULL,
  taxable_income   bigint NOT NULL,
  illustrative_tax bigint NOT NULL,
  computed_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, snapshot_id, revision),
  FOREIGN KEY (tenant_id, snapshot_id) REFERENCES ledgerfast.snapshots (tenant_id, id)
);

-- Independent rechecks, kept apart from results so a slow recheck can be recorded later by a worker.
CREATE TABLE ledgerfast.result_checks (
  tenant_id      uuid NOT NULL,
  snapshot_id    uuid NOT NULL,
  revision       integer NOT NULL,
  status         text NOT NULL CHECK (status IN ('matched', 'mismatch', 'invalid-source')),
  fields         text[] NOT NULL DEFAULT '{}',
  engine_version text NOT NULL,
  checked_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, snapshot_id, revision),
  FOREIGN KEY (tenant_id, snapshot_id, revision) REFERENCES ledgerfast.results (tenant_id, snapshot_id, revision)
);

CREATE INDEX edit_events_actor ON ledgerfast.edit_events (tenant_id, actor_id, created_at);
CREATE INDEX snapshots_company ON ledgerfast.snapshots (tenant_id, company_id, period_end);

-- Append-only tables.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['snapshot_accounts', 'ledger_rows', 'snapshot_adjustments', 'edit_events', 'results', 'result_checks']
  LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON ledgerfast.%I FOR EACH ROW EXECUTE FUNCTION ledgerfast.refuse_change()', t || '_append_only', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON ledgerfast.%I FOR EACH STATEMENT EXECUTE FUNCTION ledgerfast.refuse_change()', t || '_no_truncate', t);
  END LOOP;
END
$$;

-- A snapshot's revision moves one step at a time, only with its edit event already written, and nothing else
-- about a snapshot changes after creation.
CREATE FUNCTION ledgerfast.snapshot_revision_step() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  IF (NEW.tenant_id, NEW.id, NEW.company_id, NEW.period_end, NEW.basis, NEW.label, NEW.rate_bps, NEW.source_hash, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM
     (OLD.tenant_id, OLD.id, OLD.company_id, OLD.period_end, OLD.basis, OLD.label, OLD.rate_bps, OLD.source_hash, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'only a snapshot''s revision may change' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.revision <> OLD.revision + 1 THEN
    RAISE EXCEPTION 'snapshot revision must advance by exactly one' USING ERRCODE = 'P0001';
  END IF;
  IF NOT EXISTS (SELECT FROM ledgerfast.edit_events e
                 WHERE e.tenant_id = NEW.tenant_id AND e.snapshot_id = NEW.id AND e.revision = NEW.revision) THEN
    RAISE EXCEPTION 'revision % has no edit event', NEW.revision USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER snapshots_revision_step BEFORE UPDATE ON ledgerfast.snapshots
  FOR EACH ROW EXECUTE FUNCTION ledgerfast.snapshot_revision_step();
CREATE TRIGGER snapshots_no_delete BEFORE DELETE ON ledgerfast.snapshots
  FOR EACH ROW EXECUTE FUNCTION ledgerfast.refuse_change();

-- Tenant isolation on every table, forced so the owner is bound by it too.
ALTER TABLE ledgerfast.tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE ledgerfast.tenants FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ledgerfast.tenants
  USING (id = ledgerfast.current_tenant()) WITH CHECK (id = ledgerfast.current_tenant());

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['users', 'companies', 'snapshots', 'snapshot_accounts', 'ledger_rows', 'snapshot_adjustments', 'edit_events', 'results', 'result_checks']
  LOOP
    EXECUTE format('ALTER TABLE ledgerfast.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE ledgerfast.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON ledgerfast.%I USING (tenant_id = ledgerfast.current_tenant()) WITH CHECK (tenant_id = ledgerfast.current_tenant())', t);
  END LOOP;
END
$$;

-- History can only be appended in order: a new snapshot starts at revision 0; an edit event is written only for
-- the snapshot's next revision; a result only for revision 0 of a new snapshot or for a revision whose edit event
-- exists and is the next one. This holds even if the application itself is compromised.
CREATE FUNCTION ledgerfast.snapshot_starts_at_zero() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  IF NEW.revision <> 0 THEN
    RAISE EXCEPTION 'a new snapshot starts at revision 0' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER snapshots_start_at_zero BEFORE INSERT ON ledgerfast.snapshots
  FOR EACH ROW EXECUTE FUNCTION ledgerfast.snapshot_starts_at_zero();

CREATE FUNCTION ledgerfast.written_for_next_revision() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
DECLARE
  current_revision integer;
BEGIN
  SELECT s.revision INTO current_revision FROM ledgerfast.snapshots s
   WHERE s.tenant_id = NEW.tenant_id AND s.id = NEW.snapshot_id;
  IF current_revision IS NULL THEN
    RETURN NEW; -- the foreign key reports the missing snapshot
  END IF;
  IF TG_TABLE_NAME = 'edit_events' THEN
    IF NEW.revision <> current_revision + 1 THEN
      RAISE EXCEPTION 'an edit event must be for revision %', current_revision + 1 USING ERRCODE = 'P0001';
    END IF;
  ELSIF NEW.revision = 0 THEN
    IF current_revision <> 0 THEN
      RAISE EXCEPTION 'a revision 0 result belongs to a new snapshot' USING ERRCODE = 'P0001';
    END IF;
  ELSIF NEW.revision <> current_revision + 1 OR NOT EXISTS (
          SELECT FROM ledgerfast.edit_events e
           WHERE e.tenant_id = NEW.tenant_id AND e.snapshot_id = NEW.snapshot_id AND e.revision = NEW.revision) THEN
    RAISE EXCEPTION 'a result must follow the edit event for revision %', current_revision + 1 USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER edit_events_next_revision BEFORE INSERT ON ledgerfast.edit_events
  FOR EACH ROW EXECUTE FUNCTION ledgerfast.written_for_next_revision();
CREATE TRIGGER results_next_revision BEFORE INSERT ON ledgerfast.results
  FOR EACH ROW EXECUTE FUNCTION ledgerfast.written_for_next_revision();

-- The application role: read, and append only the columns it supplies. IDs, revisions and timestamps come from
-- the database. The only update it may make is a snapshot's revision (checked by snapshots_revision_step).
GRANT USAGE ON SCHEMA ledgerfast TO ledgerfast_app;
GRANT SELECT ON ledgerfast.tenants, ledgerfast.users, ledgerfast.companies, ledgerfast.snapshots, ledgerfast.snapshot_accounts,
  ledgerfast.ledger_rows, ledgerfast.snapshot_adjustments, ledgerfast.edit_events, ledgerfast.results,
  ledgerfast.result_checks TO ledgerfast_app;
GRANT INSERT (tenant_id, email, display_name, role) ON ledgerfast.users TO ledgerfast_app;
GRANT INSERT (tenant_id, name) ON ledgerfast.companies TO ledgerfast_app;
GRANT INSERT (tenant_id, company_id, period_end, basis, label, rate_bps, source_hash, created_by) ON ledgerfast.snapshots TO ledgerfast_app;
GRANT INSERT ON ledgerfast.snapshot_accounts, ledgerfast.ledger_rows, ledgerfast.snapshot_adjustments TO ledgerfast_app;
GRANT INSERT (tenant_id, snapshot_id, revision, adjustment_id, old_cents, new_cents, actor_id, actor_kind, agent_name, idempotency_key)
  ON ledgerfast.edit_events TO ledgerfast_app;
GRANT INSERT (tenant_id, snapshot_id, revision, engine_version, rules_version, input_hash,
  revenue, expenses, book_income, net_adjustments, taxable_income, illustrative_tax) ON ledgerfast.results TO ledgerfast_app;
GRANT INSERT (tenant_id, snapshot_id, revision, status, fields, engine_version) ON ledgerfast.result_checks TO ledgerfast_app;
GRANT UPDATE (revision) ON ledgerfast.snapshots TO ledgerfast_app;
