import crypto from 'node:crypto';
import {
  ToolQuoteSchema,
  ToolQuoteData,
  Quote,
  IRepository,
  IQueueService
} from './interfaces.js';

export interface GenerateQuoteParams {
  tenantId: string;
  customerId: string;
  rawPayload: unknown;
  laborRateHourly?: number;
}

export class QuoteEngine {
  constructor(
    private readonly repo: IRepository,
    private readonly queue: IQueueService
  ) {}

  async generateTwoTierQuote(params: {
    tenantId: string;
    customerId: string;
    rawPayload: unknown;
    laborRateHourly?: number;
  }): Promise<Quote> {
    // 1. Strict Zod schema compliance
    const validated: ToolQuoteData = ToolQuoteSchema.parse(params.rawPayload);

    // 2. Deterministic cost calculations
    const laborRate = params.laborRateHourly ?? 95.0;
    const rawCogs = (validated.laborHoursEstimate * laborRate + validated.materialsEstimate) * validated.riskFactor;
    const roundedCogs = Math.round(rawCogs * 100) / 100;

    const customerTotal = validated.lineItems.reduce((acc, item) => acc + item.amount, 0);
    const roundedCustomerTotal = Math.round(customerTotal * 100) / 100;

    // 3. Cryptographic magic link token (256-bit) with 48-hour expiration
    const magicToken = crypto.randomBytes(32).toString('hex');
    const magicTokenExpiresAt = new Date(Date.now() + 48 * 3600 * 1000);

    // 4. Persist quote record via repository
    const quote = await this.repo.saveQuote({
      tenantId: params.tenantId,
      customerId: params.customerId,
      status: 'pending_owner_approval',
      serviceScope: validated.scopeDescription,
      internalReasoning: {
        serviceType: validated.serviceType,
        laborHours: validated.laborHoursEstimate,
        laborRateHourly: laborRate,
        materials: validated.materialsEstimate,
        riskMultiplier: validated.riskFactor,
        justification: validated.reasoningJustification
      },
      internalCostEstimate: roundedCogs,
      customerLineItems: validated.lineItems,
      totalQuotedPrice: roundedCustomerTotal,
      magicToken,
      magicTokenExpiresAt
    });

    // 5. Enqueue transactional notification task for owner review
    await this.queue.enqueue('dispatch_owner_quote_alert', {
      quoteId: quote.id,
      tenantId: params.tenantId,
      customerId: params.customerId,
      magicToken: quote.magicToken,
      totalQuotedPrice: quote.totalQuotedPrice,
      internalCostEstimate: quote.internalCostEstimate
    });

    return quote;
  }
}
