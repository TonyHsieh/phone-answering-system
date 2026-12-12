import pg from 'pg';
import crypto from 'node:crypto';
import {
  IRepository,
  Tenant,
  Customer,
  Quote,
  CallAudit,
  NotificationDeliveryLog
} from '../../core/interfaces.js';
import { MockRepository } from '../mock/MockRepository.js';

const { Pool } = pg;

export class PostgresRepository implements IRepository {
  private pool: pg.Pool;
  private fallbackRepo: MockRepository = new MockRepository();

  constructor(connectionStringOrConfig?: string | pg.PoolConfig) {
    if (typeof connectionStringOrConfig === 'string') {
      this.pool = new Pool({
        connectionString: connectionStringOrConfig,
        connectionTimeoutMillis: 1500
      });
    } else {
      this.pool = new Pool({
        connectionTimeoutMillis: 1500,
        ...connectionStringOrConfig
      });
    }
    this.pool.on('error', () => {});
  }

  async isConnected(): Promise<boolean> {
    try {
      await this.pool.query('SELECT 1');
      return true;
    } catch {
      return false;
    }
  }

  private async safeQuery<T>(queryFn: () => Promise<T>, fallbackFn: () => Promise<T>): Promise<T> {
    try {
      return await queryFn();
    } catch (err: any) {
      console.warn(`[PostgresRepository] Database unreachable (${err?.message || err}). Falling back to memory store.`);
      return await fallbackFn();
    }
  }

  async close(): Promise<void> {
    try {
      await this.pool.end();
    } catch {}
  }

  async ensureDefaultTenant(): Promise<Tenant> {
    return this.safeQuery(async () => {
      // 1. Try to find the default primary tenant by phone number
      const defaultPhone = '+15551234567';
      const found = await this.getTenantByPhoneNumber(defaultPhone);
      if (found) return found;

      // 2. Try to find any existing tenant in the database
      const anyTenant = await this.pool.query(
        `SELECT id, business_name, twilio_phone_number, owner_phone, owner_email, pricing_rules, created_at
         FROM tenants ORDER BY created_at ASC LIMIT 1`
      );
      if (anyTenant.rows.length > 0) {
        const r = anyTenant.rows[0];
        return {
          id: r.id,
          businessName: r.business_name,
          twilioPhoneNumber: r.twilio_phone_number,
          ownerPhone: r.owner_phone,
          ownerEmail: r.owner_email,
          pricingRules: r.pricing_rules,
          createdAt: r.created_at
        };
      }

      // 3. Auto-seed primary tenant if table is completely empty
      const seeded = await this.pool.query(
        `INSERT INTO tenants (
            id, business_name, twilio_phone_number, owner_phone, owner_email, pricing_rules
         ) VALUES (
            '00000000-0000-0000-0000-000000000001',
            'Apex Home & Lawn Care',
            '+15551234567',
            '+15559876543',
            'owner@apexservices.com',
            '{"labor_rate_hourly": 95.0, "trip_fee": 49.0}'::jsonb
         ) ON CONFLICT (twilio_phone_number) DO UPDATE
           SET business_name = EXCLUDED.business_name
         RETURNING id, business_name, twilio_phone_number, owner_phone, owner_email, pricing_rules, created_at;`
      );
      const r = seeded.rows[0];
      return {
        id: r.id,
        businessName: r.business_name,
        twilioPhoneNumber: r.twilio_phone_number,
        ownerPhone: r.owner_phone,
        ownerEmail: r.owner_email,
        pricingRules: r.pricing_rules,
        createdAt: r.created_at
      };
    }, () => this.fallbackRepo.ensureDefaultTenant());
  }

  async getTenantByPhoneNumber(phone: string): Promise<Tenant | null> {
    return this.safeQuery<Tenant | null>(async () => {
      const res = await this.pool.query(
        `SELECT id, business_name, twilio_phone_number, owner_phone, owner_email, pricing_rules, created_at
         FROM tenants
         WHERE twilio_phone_number = $1 LIMIT 1`,
        [phone]
      );
      if (res.rows.length === 0) return null;
      const r = res.rows[0];
      return {
        id: r.id,
        businessName: r.business_name,
        twilioPhoneNumber: r.twilio_phone_number,
        ownerPhone: r.owner_phone,
        ownerEmail: r.owner_email,
        pricingRules: r.pricing_rules,
        createdAt: r.created_at
      };
    }, () => this.fallbackRepo.getTenantByPhoneNumber(phone));
  }

  async findOrCreateCustomer(tenantId: string, phone: string, name?: string): Promise<Customer> {
    return this.safeQuery<Customer>(async () => {
      const existing = await this.pool.query(
        `SELECT id, tenant_id, phone_number, email, full_name, service_address, created_at
         FROM customers
         WHERE tenant_id = $1 AND phone_number = $2 LIMIT 1`,
        [tenantId, phone]
      );

      if (existing.rows.length > 0) {
        const r = existing.rows[0];
        if (name && !r.full_name) {
          await this.pool.query(`UPDATE customers SET full_name = $1, updated_at = NOW() WHERE id = $2`, [name, r.id]);
          r.full_name = name;
        }
        return {
          id: r.id,
          tenantId: r.tenant_id,
          phoneNumber: r.phone_number,
          email: r.email,
          fullName: r.full_name,
          serviceAddress: r.service_address,
          createdAt: r.created_at
        };
      }

      const inserted = await this.pool.query(
        `INSERT INTO customers (tenant_id, phone_number, full_name)
         VALUES ($1, $2, $3)
         RETURNING id, tenant_id, phone_number, email, full_name, service_address, created_at`,
        [tenantId, phone, name || 'Valued Customer']
      );
      const r = inserted.rows[0];
      return {
        id: r.id,
        tenantId: r.tenant_id,
        phoneNumber: r.phone_number,
        email: r.email,
        fullName: r.full_name,
        serviceAddress: r.service_address,
        createdAt: r.created_at
      };
    }, () => this.fallbackRepo.findOrCreateCustomer(tenantId, phone, name));
  }

  async saveQuote(quoteData: Omit<Quote, 'id' | 'createdAt'>): Promise<Quote> {
    return this.safeQuery<Quote>(async () => {
      const res = await this.pool.query(
        `INSERT INTO quotes (
          tenant_id, customer_id, status, service_scope,
          internal_reasoning, internal_cost_estimate,
          customer_line_items, total_quoted_price,
          magic_token, magic_token_expires_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
        RETURNING id, tenant_id, customer_id, status, service_scope,
                  internal_reasoning, internal_cost_estimate,
                  customer_line_items, total_quoted_price,
                  magic_token, magic_token_expires_at, created_at`,
        [
          quoteData.tenantId,
          quoteData.customerId,
          quoteData.status,
          quoteData.serviceScope,
          JSON.stringify(quoteData.internalReasoning),
          quoteData.internalCostEstimate,
          JSON.stringify(quoteData.customerLineItems),
          quoteData.totalQuotedPrice,
          quoteData.magicToken,
          quoteData.magicTokenExpiresAt
        ]
      );

      const r = res.rows[0];
      return {
        id: r.id,
        tenantId: r.tenant_id,
        customerId: r.customer_id,
        status: r.status,
        serviceScope: r.service_scope,
        internalReasoning: r.internal_reasoning,
        internalCostEstimate: parseFloat(r.internal_cost_estimate),
        customerLineItems: r.customer_line_items,
        totalQuotedPrice: parseFloat(r.total_quoted_price),
        magicToken: r.magic_token,
        magicTokenExpiresAt: r.magic_token_expires_at,
        createdAt: r.created_at
      };
    }, () => this.fallbackRepo.saveQuote(quoteData));
  }

  async getQuoteByMagicToken(token: string): Promise<Quote | null> {
    return this.safeQuery<Quote | null>(async () => {
      const res = await this.pool.query(
        `SELECT id, tenant_id, customer_id, status, service_scope,
                internal_reasoning, internal_cost_estimate,
                customer_line_items, total_quoted_price,
                magic_token, magic_token_expires_at, created_at
         FROM quotes
         WHERE magic_token = $1 AND magic_token_expires_at > NOW() LIMIT 1`,
        [token]
      );
      if (res.rows.length === 0) return null;
      const r = res.rows[0];
      return {
        id: r.id,
        tenantId: r.tenant_id,
        customerId: r.customer_id,
        status: r.status,
        serviceScope: r.service_scope,
        internalReasoning: r.internal_reasoning,
        internalCostEstimate: parseFloat(r.internal_cost_estimate),
        customerLineItems: r.customer_line_items,
        totalQuotedPrice: parseFloat(r.total_quoted_price),
        magicToken: r.magic_token,
        magicTokenExpiresAt: r.magic_token_expires_at,
        createdAt: r.created_at
      };
    }, () => this.fallbackRepo.getQuoteByMagicToken(token));
  }

  async updateQuoteStatus(id: string, status: Quote['status'], updatedTotal?: number): Promise<Quote> {
    return this.safeQuery<Quote>(async () => {
      let query = `UPDATE quotes SET status = $1, updated_at = NOW()`;
      const params: any[] = [status];

      if (updatedTotal !== undefined) {
        query += `, total_quoted_price = $2 WHERE id = $3`;
        params.push(updatedTotal, id);
      } else {
        query += ` WHERE id = $2`;
        params.push(id);
      }

      query += ` RETURNING id, tenant_id, customer_id, status, service_scope,
                           internal_reasoning, internal_cost_estimate,
                           customer_line_items, total_quoted_price,
                           magic_token, magic_token_expires_at, created_at`;

      const res = await this.pool.query(query, params);
      if (res.rows.length === 0) throw new Error(`Quote not found: ${id}`);
      const r = res.rows[0];
      return {
        id: r.id,
        tenantId: r.tenant_id,
        customerId: r.customer_id,
        status: r.status,
        serviceScope: r.service_scope,
        internalReasoning: r.internal_reasoning,
        internalCostEstimate: parseFloat(r.internal_cost_estimate),
        customerLineItems: r.customer_line_items,
        totalQuotedPrice: parseFloat(r.total_quoted_price),
        magicToken: r.magic_token,
        magicTokenExpiresAt: r.magic_token_expires_at,
        createdAt: r.created_at
      };
    }, () => this.fallbackRepo.updateQuoteStatus(id, status, updatedTotal));
  }

  async saveCallAudit(auditData: Omit<CallAudit, 'id' | 'createdAt'>): Promise<CallAudit> {
    return this.safeQuery<CallAudit>(async () => {
      const res = await this.pool.query(
        `INSERT INTO call_audits (
          tenant_id, customer_id, twilio_call_sid, recording_url,
          raw_transcript, guardrail_violations, duration_seconds
        ) VALUES ($1, $2, $3, $4, $5, $6, $7)
        RETURNING id, tenant_id, customer_id, twilio_call_sid, recording_url,
                  raw_transcript, guardrail_violations, duration_seconds, created_at`,
        [
          auditData.tenantId,
          auditData.customerId || null,
          auditData.twilioCallSid,
          auditData.recordingUrl || null,
          auditData.rawTranscript || '',
          JSON.stringify(auditData.guardrailViolations || []),
          auditData.durationSeconds
        ]
      );
      const r = res.rows[0];
      return {
        id: r.id,
        tenantId: r.tenant_id,
        customerId: r.customer_id,
        twilioCallSid: r.twilio_call_sid,
        recordingUrl: r.recording_url,
        rawTranscript: r.raw_transcript,
        guardrailViolations: r.guardrail_violations,
        durationSeconds: r.duration_seconds,
        createdAt: r.created_at
      };
    }, () => this.fallbackRepo.saveCallAudit(auditData));
  }

  async listRecentCalls(limit = 50): Promise<CallAudit[]> {
    return this.safeQuery<CallAudit[]>(async () => {
      const res = await this.pool.query(
        `SELECT id, tenant_id, customer_id, twilio_call_sid, recording_url,
                raw_transcript, guardrail_violations, duration_seconds, created_at
         FROM call_audits
         ORDER BY created_at DESC LIMIT $1`,
        [limit]
      );
      return res.rows.map((r) => ({
        id: r.id,
        tenantId: r.tenant_id,
        customerId: r.customer_id,
        twilioCallSid: r.twilio_call_sid,
        recordingUrl: r.recording_url,
        rawTranscript: r.raw_transcript,
        guardrailViolations: r.guardrail_violations,
        durationSeconds: r.duration_seconds,
        createdAt: r.created_at
      }));
    }, () => this.fallbackRepo.listRecentCalls(limit));
  }

  async listQuotes(limit = 50): Promise<Quote[]> {
    return this.safeQuery<Quote[]>(async () => {
      const res = await this.pool.query(
        `SELECT id, tenant_id, customer_id, status, service_scope,
                internal_reasoning, internal_cost_estimate,
                customer_line_items, total_quoted_price,
                magic_token, magic_token_expires_at, created_at
         FROM quotes
         ORDER BY created_at DESC LIMIT $1`,
        [limit]
      );
      return res.rows.map((r) => ({
        id: r.id,
        tenantId: r.tenant_id,
        customerId: r.customer_id,
        status: r.status,
        serviceScope: r.service_scope,
        internalReasoning: r.internal_reasoning,
        internalCostEstimate: parseFloat(r.internal_cost_estimate),
        customerLineItems: r.customer_line_items,
        totalQuotedPrice: parseFloat(r.total_quoted_price),
        magicToken: r.magic_token,
        magicTokenExpiresAt: r.magic_token_expires_at,
        createdAt: r.created_at
      }));
    }, () => this.fallbackRepo.listQuotes(limit));
  }

  async listCustomers(limit = 50): Promise<Customer[]> {
    return this.safeQuery<Customer[]>(async () => {
      const res = await this.pool.query(
        `SELECT id, tenant_id, phone_number, email, full_name, service_address, created_at
         FROM customers
         ORDER BY created_at DESC LIMIT $1`,
        [limit]
      );
      return res.rows.map((r) => ({
        id: r.id,
        tenantId: r.tenant_id,
        phoneNumber: r.phone_number,
        email: r.email,
        fullName: r.full_name,
        serviceAddress: r.service_address,
        createdAt: r.created_at
      }));
    }, () => this.fallbackRepo.listCustomers(limit));
  }

  async recordDeliveryReceipt(
    entry: Omit<NotificationDeliveryLog, 'id' | 'createdAt' | 'updatedAt'>
  ): Promise<NotificationDeliveryLog> {
    return this.safeQuery<NotificationDeliveryLog>(async () => {
      const res = await this.pool.query(
        `INSERT INTO notification_delivery_logs
           (provider_message_id, quote_id, channel, recipient, status, error_code, error_message)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (provider_message_id) DO UPDATE
           SET status = EXCLUDED.status,
               quote_id = COALESCE(EXCLUDED.quote_id, notification_delivery_logs.quote_id),
               error_code = COALESCE(EXCLUDED.error_code, notification_delivery_logs.error_code),
               error_message = COALESCE(EXCLUDED.error_message, notification_delivery_logs.error_message),
               updated_at = NOW()
         RETURNING id, provider_message_id, quote_id, channel, recipient, status, error_code, error_message, created_at, updated_at`,
        [entry.providerMessageId, entry.quoteId || null, entry.channel, entry.recipient, entry.status, entry.errorCode || null, entry.errorMessage || null]
      );
      const r = res.rows[0];
      return {
        id: r.id, providerMessageId: r.provider_message_id, quoteId: r.quote_id ?? undefined,
        channel: r.channel, recipient: r.recipient, status: r.status,
        errorCode: r.error_code ?? undefined, errorMessage: r.error_message ?? undefined,
        createdAt: r.created_at, updatedAt: r.updated_at
      };
    }, () => this.fallbackRepo.recordDeliveryReceipt(entry));
  }

  async listDeliveryReceipts(limit = 50): Promise<NotificationDeliveryLog[]> {
    return this.safeQuery<NotificationDeliveryLog[]>(async () => {
      const res = await this.pool.query(
        `SELECT id, provider_message_id, quote_id, channel, recipient, status, error_code, error_message, created_at, updated_at
         FROM notification_delivery_logs ORDER BY updated_at DESC LIMIT $1`,
        [limit]
      );
      return res.rows.map((r) => ({
        id: r.id, providerMessageId: r.provider_message_id, quoteId: r.quote_id ?? undefined,
        channel: r.channel, recipient: r.recipient, status: r.status,
        errorCode: r.error_code ?? undefined, errorMessage: r.error_message ?? undefined,
        createdAt: r.created_at, updatedAt: r.updated_at
      }));
    }, () => this.fallbackRepo.listDeliveryReceipts(limit));
  }
}
