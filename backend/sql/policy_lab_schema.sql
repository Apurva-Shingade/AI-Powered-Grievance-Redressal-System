-- LokVani (IGRS 2.0) — HackFusion 4.0 Live Policy Update Lab
-- Reference PostgreSQL DDL matching backend/app/db/models.py
-- All citizen identity fields remain masked in traces/logs/observability views.

-- 1. Version Audit Log (active / superseded / rolled_back / rejected snapshot attempts)
CREATE TABLE IF NOT EXISTS policy_versions (
    id SERIAL PRIMARY KEY,
    version INTEGER NOT NULL,
    version_tag VARCHAR(16) NOT NULL,
    status VARCHAR(24) NOT NULL, -- ACTIVE | SUPERSEDED | ROLLED_BACK | REJECTED
    payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    checksum VARCHAR(64) NOT NULL,
    error_message TEXT,
    migrated_cases_count INTEGER NOT NULL DEFAULT 0,
    applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS ix_policy_versions_version ON policy_versions (version);
CREATE INDEX IF NOT EXISTS ix_policy_versions_status ON policy_versions (status);

-- 2. Snapshot Reference Tables (atomically replaced together inside one DB transaction)
CREATE TABLE IF NOT EXISTS department_directory (
    department_id VARCHAR(32) PRIMARY KEY,
    department_name VARCHAR(220) NOT NULL,
    service_scope TEXT,
    jurisdiction_type VARCHAR(120),
    jurisdiction_mapping TEXT,
    contact_email_demo VARCHAR(180),
    contact_channel VARCHAR(180),
    mock_webhook_id VARCHAR(120),
    is_real_contact BOOLEAN NOT NULL DEFAULT FALSE,
    notes TEXT,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS grievance_category_master (
    category_id VARCHAR(32) PRIMARY KEY,
    category VARCHAR(160) NOT NULL,
    subcategory VARCHAR(220),
    responsible_department_id VARCHAR(32) REFERENCES department_directory (department_id),
    responsible_department VARCHAR(220),
    default_assignee VARCHAR(220),
    sla_days INTEGER NOT NULL DEFAULT 3 CHECK (sla_days > 0),
    sensitive BOOLEAN NOT NULL DEFAULT FALSE,
    identity_hiding BOOLEAN NOT NULL DEFAULT FALSE,
    default_priority VARCHAR(40),
    auto_resolution_allowed BOOLEAN NOT NULL DEFAULT TRUE,
    policy_note TEXT,
    CONSTRAINT ck_master_safe_closure
        CHECK (NOT ((sensitive OR identity_hiding) AND auto_resolution_allowed))
);

CREATE TABLE IF NOT EXISTS policy_field_definitions (
    field_id VARCHAR(64) PRIMARY KEY,
    prompt VARCHAR(220) NOT NULL,
    field_type VARCHAR(24) NOT NULL, -- text | integer | boolean | enum
    constraint_raw VARCHAR(400),
    policy_version INTEGER NOT NULL DEFAULT 1,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS category_policy_rules (
    category_id VARCHAR(32) PRIMARY KEY,
    category_name VARCHAR(160) NOT NULL,
    subcategory VARCHAR(220),
    department_id VARCHAR(32) NOT NULL REFERENCES department_directory (department_id),
    department_name VARCHAR(220),
    default_assignee VARCHAR(220),
    default_priority VARCHAR(40),
    auto_resolution_allowed BOOLEAN NOT NULL DEFAULT TRUE,
    policy_note TEXT,
    sla_days INTEGER NOT NULL DEFAULT 3 CHECK (sla_days > 0),
    sensitive BOOLEAN NOT NULL DEFAULT FALSE,
    identity_hiding BOOLEAN NOT NULL DEFAULT FALSE,
    required_fields_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    evidence_mode VARCHAR(32) NOT NULL DEFAULT 'default', -- default | before_after | officer_note
    supervisor_escalation_hours INTEGER NOT NULL DEFAULT 24 CHECK (supervisor_escalation_hours > 0),
    senior_escalation_hours INTEGER NOT NULL DEFAULT 12 CHECK (senior_escalation_hours > 0),
    policy_version INTEGER NOT NULL DEFAULT 1,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS policy_local_rules (
    id SERIAL PRIMARY KEY,
    category_id VARCHAR(32) NOT NULL,
    taluka VARCHAR(120) NOT NULL,
    department_id VARCHAR(32) NOT NULL REFERENCES department_directory (department_id),
    department_name VARCHAR(220),
    default_assignee VARCHAR(220),
    sla_days INTEGER NOT NULL CHECK (sla_days > 0),
    require_review BOOLEAN NOT NULL DEFAULT FALSE,
    policy_version INTEGER NOT NULL DEFAULT 1,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_policy_local_rule_cat_taluka UNIQUE (category_id, taluka)
);

-- 3. Original 800-Row Historical RAG Seed (ChromaDB indexes ONLY this dataset)
CREATE TABLE IF NOT EXISTS mock_grievance_history (
    id SERIAL PRIMARY KEY,
    grievance_id VARCHAR(32) UNIQUE,
    complaint_text TEXT,
    category_id VARCHAR(32),
    category VARCHAR(160) NOT NULL,
    subcategory VARCHAR(220),
    department_id VARCHAR(32),
    broad_location_taluka VARCHAR(120),
    broad_location_locality VARCHAR(180),
    submission_date DATE,
    resolution_date DATE,
    status VARCHAR(60),
    resolution_text TEXT,
    citizen_feedback VARCHAR(120),
    priority VARCHAR(40),
    sla_days INTEGER,
    sensitive BOOLEAN,
    identity_hiding BOOLEAN,
    resolution_actor VARCHAR(80),
    ai_auto_closed BOOLEAN,
    data_origin VARCHAR(60),
    authority_id VARCHAR(80) REFERENCES authorities (id),
    department VARCHAR(220) NOT NULL,
    ward VARCHAR(180) NOT NULL,
    sla_hours INTEGER NOT NULL,
    resolution_hours DOUBLE PRECISION NOT NULL,
    breached BOOLEAN NOT NULL DEFAULT FALSE,
    resolved_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS ix_mock_grievance_history_gid ON mock_grievance_history (grievance_id);

-- 4. Core Grievance Cases, Idempotent Work Orders & Append-Only Audit Events
-- In production SQLAlchemy manages full columns on grievances; key idempotency constraints:
--   grievances.client_request_id          UNIQUE (prevents duplicate submissions)
--   grievance_triage.work_order_id        UNIQUE (prevents duplicate work orders on re-eval/re-import)
--   root_incidents.incident_code          UNIQUE
--   incident_memberships(root_incident_id, grievance_id) UNIQUE
--   supervisor_alerts.event_key           UNIQUE
--   webhook_outbox.idempotency_key        UNIQUE (prevents duplicate mock webhook dispatches)
--   escalation_history.trigger_key        UNIQUE (counts each missed deadline trigger once)

CREATE TABLE IF NOT EXISTS grievance_events (
    id SERIAL PRIMARY KEY,
    grievance_id INTEGER NOT NULL REFERENCES grievances (id) ON DELETE CASCADE,
    root_incident_id INTEGER REFERENCES root_incidents (id) ON DELETE SET NULL,
    event_type VARCHAR(64) NOT NULL, -- POLICY_MIGRATED | ESCALATION_LEVEL_ADVANCED | HANDOFF_LOOP_ESCALATED | ...
    actor VARCHAR(120),
    previous_status VARCHAR(64),
    new_status VARCHAR(64),
    message TEXT,
    event_metadata JSONB,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS ix_grievance_events_gid_created ON grievance_events (grievance_id, created_at);

CREATE TABLE IF NOT EXISTS webhook_outbox (
    id SERIAL PRIMARY KEY,
    idempotency_key VARCHAR(100) NOT NULL UNIQUE,
    event_type VARCHAR(80) NOT NULL,
    payload_json JSONB NOT NULL,
    status VARCHAR(24) NOT NULL DEFAULT 'PENDING',
    attempts INTEGER NOT NULL DEFAULT 0,
    last_status_code INTEGER,
    last_error TEXT,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    delivered_at TIMESTAMP
);

CREATE TABLE IF NOT EXISTS escalation_history (
    id SERIAL PRIMARY KEY,
    grievance_id INTEGER NOT NULL REFERENCES grievances (id) ON DELETE CASCADE,
    trigger_key VARCHAR(120) NOT NULL UNIQUE,
    reason VARCHAR(64) NOT NULL,
    from_level INTEGER NOT NULL DEFAULT 0,
    to_level INTEGER NOT NULL DEFAULT 1,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 5. Extension 03: Department Dependencies & A->B->A Hand-Off Loop Breaker
-- Matches backend/app/db/models.py GrievanceTask & TaskTransferHistory
--   grievance_tasks.task_id               PRIMARY KEY (e.g. TSK-0001)
--   grievance_tasks.progress_version      increments only when meaningful progress is recorded
--   task_transfer_history                 append-only transfer log with loop_detected boolean
