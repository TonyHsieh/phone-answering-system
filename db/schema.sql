-- Multi-Tenant Telephony & AI Unified Chat Framework Schema

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- 1. Tenant Registry (Local Businesses)
CREATE TABLE IF NOT EXISTS tenants (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    business_name VARCHAR(255) NOT NULL,
    twilio_phone_number VARCHAR(20) UNIQUE NOT NULL,
    owner_phone VARCHAR(20) NOT NULL,
    owner_email VARCHAR(255) NOT NULL,
    pricing_rules JSONB DEFAULT '{"labor_rate_hourly": 95.0, "trip_fee": 49.0}'::jsonb,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 2. Unified Customer Profile (Bridging Phone and Web)
CREATE TABLE IF NOT EXISTS customers (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE,
    phone_number VARCHAR(20) CHECK (phone_number IS NULL OR phone_number ~ '^\+[1-9][0-9]{9,14}$'),
    email VARCHAR(255) CHECK (email IS NULL OR email ~* '^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,24}$'),
    full_name VARCHAR(100),
    service_address TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(tenant_id, phone_number)
);

-- 3. Two-Tier Quotes
CREATE TABLE IF NOT EXISTS quotes (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE,
    customer_id UUID REFERENCES customers(id) ON DELETE CASCADE,
    status VARCHAR(30) DEFAULT 'pending_owner_approval', -- 'pending_owner_approval', 'approved', 'rejected', 'sent'
    service_scope TEXT NOT NULL,
    
    -- TIER 1: Internal Reasoned View (For Owner Only)
    internal_reasoning JSONB NOT NULL,
    internal_cost_estimate NUMERIC(10, 2) NOT NULL,
    
    -- TIER 2: External Sanitized View (Customer Facing)
    customer_line_items JSONB NOT NULL,
    total_quoted_price NUMERIC(10, 2) NOT NULL,
    
    magic_token VARCHAR(255) UNIQUE NOT NULL,
    magic_token_expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 4. Call Audits & Guardrail Violation Logs
CREATE TABLE IF NOT EXISTS call_audits (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE,
    customer_id UUID REFERENCES customers(id) ON DELETE SET NULL,
    twilio_call_sid VARCHAR(100) UNIQUE NOT NULL,
    recording_url TEXT,
    raw_transcript TEXT,
    guardrail_violations JSONB DEFAULT '[]'::jsonb,
    duration_seconds INT DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 5. Transactional Outbox Task Queue
CREATE TABLE IF NOT EXISTS queue_tasks (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    task_name VARCHAR(100) NOT NULL,
    payload JSONB NOT NULL,
    status VARCHAR(20) DEFAULT 'pending', -- 'pending', 'processing', 'completed', 'failed'
    attempts INT DEFAULT 0,
    max_attempts INT DEFAULT 3,
    last_error TEXT,
    next_retry_at TIMESTAMPTZ DEFAULT NOW(),
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tenants_twilio_num ON tenants(twilio_phone_number);
CREATE INDEX IF NOT EXISTS idx_customers_lookup ON customers(tenant_id, phone_number);
CREATE INDEX IF NOT EXISTS idx_quotes_magic_token ON quotes(magic_token);
CREATE INDEX IF NOT EXISTS idx_queue_pending ON queue_tasks(status, next_retry_at) WHERE status = 'pending';

-- 6. Notification Delivery Receipts (Twilio SMS & Resend Email Webhooks)
CREATE TABLE IF NOT EXISTS notification_delivery_logs (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    provider_message_id VARCHAR(120) UNIQUE NOT NULL,
    quote_id UUID REFERENCES quotes(id) ON DELETE SET NULL,
    channel VARCHAR(10) NOT NULL CHECK (channel IN ('sms', 'email')),
    recipient VARCHAR(255) NOT NULL,
    status VARCHAR(20) NOT NULL CHECK (status IN ('queued', 'sent', 'delivered', 'failed', 'bounced')),
    error_code VARCHAR(40),
    error_message TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_delivery_logs_quote ON notification_delivery_logs(quote_id, created_at DESC);

-- Seed default primary tenant for out-of-the-box operation
INSERT INTO tenants (
    id,
    business_name,
    twilio_phone_number,
    owner_phone,
    owner_email,
    pricing_rules
) VALUES (
    '00000000-0000-0000-0000-000000000001',
    'Apex Home & Lawn Care',
    '+15551234567',
    '+15559876543',
    'owner@apexservices.com',
    '{"labor_rate_hourly": 95.0, "trip_fee": 49.0}'::jsonb
) ON CONFLICT (twilio_phone_number) DO NOTHING;
