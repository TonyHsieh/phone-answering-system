import crypto from 'node:crypto';
import {
  IRepository,
  Tenant,
  Customer,
  Quote,
  CallAudit,
  NotificationDeliveryLog
} from '../../core/interfaces.js';

export class MockRepository implements IRepository {
  public tenants: Map<string, Tenant> = new Map();
  public customers: Map<string, Customer> = new Map();
  public quotes: Map<string, Quote> = new Map();
  public callAudits: Map<string, CallAudit> = new Map();
  public deliveryLogs: Map<string, NotificationDeliveryLog> = new Map();

  constructor() {
    // Seed default tenant for tests and local development
    const defaultTenant: Tenant = {
      id: '00000000-0000-0000-0000-000000000001',
      businessName: 'Apex Home & Lawn Care',
      twilioPhoneNumber: '+15551234567',
      ownerPhone: '+15559876543',
      ownerEmail: 'owner@apexservices.com',
      pricingRules: {
        laborRateHourly: 95.0,
        tripFee: 49.0
      },
      createdAt: new Date()
    };
    this.tenants.set(defaultTenant.id, defaultTenant);
  }

  async ensureDefaultTenant(): Promise<Tenant> {
    return Array.from(this.tenants.values())[0];
  }

  async getTenantByPhoneNumber(phone: string): Promise<Tenant | null> {
    for (const tenant of this.tenants.values()) {
      if (tenant.twilioPhoneNumber === phone) {
        return tenant;
      }
    }
    // Fallback: return default tenant if only one exists
    if (this.tenants.size === 1) {
      return Array.from(this.tenants.values())[0];
    }
    return null;
  }

  async findOrCreateCustomer(tenantId: string, phone: string, name?: string): Promise<Customer> {
    const key = `${tenantId}:${phone}`;
    for (const cust of this.customers.values()) {
      if (cust.tenantId === tenantId && cust.phoneNumber === phone) {
        if (name && !cust.fullName) {
          cust.fullName = name;
        }
        return cust;
      }
    }

    const newCustomer: Customer = {
      id: crypto.randomUUID(),
      tenantId,
      phoneNumber: phone,
      fullName: name ?? 'Valued Customer',
      createdAt: new Date()
    };
    this.customers.set(newCustomer.id, newCustomer);
    return newCustomer;
  }

  async saveQuote(quoteData: Omit<Quote, 'id' | 'createdAt'>): Promise<Quote> {
    const id = crypto.randomUUID();
    const quote: Quote = {
      ...quoteData,
      id,
      createdAt: new Date()
    };
    this.quotes.set(id, quote);
    return quote;
  }

  async getQuoteByMagicToken(token: string): Promise<Quote | null> {
    for (const quote of this.quotes.values()) {
      if (quote.magicToken === token && quote.magicTokenExpiresAt.getTime() > Date.now()) {
        return quote;
      }
    }
    return null;
  }

  async updateQuoteStatus(id: string, status: Quote['status'], updatedTotal?: number): Promise<Quote> {
    const quote = this.quotes.get(id);
    if (!quote) {
      throw new Error(`Quote not found: ${id}`);
    }
    quote.status = status;
    if (updatedTotal !== undefined) {
      quote.totalQuotedPrice = updatedTotal;
    }
    return quote;
  }

  async saveCallAudit(auditData: Omit<CallAudit, 'id' | 'createdAt'>): Promise<CallAudit> {
    const id = crypto.randomUUID();
    const audit: CallAudit = {
      ...auditData,
      id,
      createdAt: new Date()
    };
    this.callAudits.set(id, audit);
    return audit;
  }

  async listRecentCalls(limit = 50): Promise<CallAudit[]> {
    return Array.from(this.callAudits.values())
      .sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0))
      .slice(0, limit);
  }

  async listQuotes(limit = 50): Promise<Quote[]> {
    return Array.from(this.quotes.values())
      .sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0))
      .slice(0, limit);
  }

  async listCustomers(limit = 50): Promise<Customer[]> {
    return Array.from(this.customers.values())
      .sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0))
      .slice(0, limit);
  }

  async recordDeliveryReceipt(
    entry: Omit<NotificationDeliveryLog, 'id' | 'createdAt' | 'updatedAt'>
  ): Promise<NotificationDeliveryLog> {
    const existing = this.deliveryLogs.get(entry.providerMessageId);
    const now = new Date();
    const record: NotificationDeliveryLog = {
      id: existing?.id ?? crypto.randomUUID(),
      ...existing,
      ...entry,
      quoteId: entry.quoteId ?? existing?.quoteId,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now
    };
    this.deliveryLogs.set(entry.providerMessageId, record);
    return record;
  }

  async listDeliveryReceipts(limit = 50): Promise<NotificationDeliveryLog[]> {
    return Array.from(this.deliveryLogs.values())
      .sort((a, b) => (b.updatedAt?.getTime() ?? 0) - (a.updatedAt?.getTime() ?? 0))
      .slice(0, limit);
  }
}
