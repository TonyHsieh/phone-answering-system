import { z } from 'zod';

// ==========================================
// 1. Voice Streaming & AI Provider Ports
// ==========================================

export interface AudioChunk {
  payload: Buffer; // Raw PCM or μ-law audio
  sampleRate: number;
  encoding: 'mulaw' | 'pcm16' | 'pcm32';
}

export interface STTTranscriptEvent {
  transcript: string;
  isFinal: boolean;
  speechFinal?: boolean;
}

export interface ISTTProvider {
  connect(): Promise<void>;
  sendAudio(chunk: Buffer): void;
  onTranscript(callback: (event: STTTranscriptEvent) => void): void;
  onError(callback: (err: Error) => void): void;
  close(): Promise<void>;
}

export interface ITTSProvider {
  connect(): Promise<void>;
  sendTextChunk(text: string): void;
  onAudio(callback: (audioChunk: Buffer) => void): void;
  flushAndCancel(): void; // Triggered during hard barge-in
  close(): Promise<void>;
}

export interface ILLMMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  toolCallId?: string;
  name?: string;
}

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, any>;
}

export interface ILLMProvider {
  generateStream(params: {
    messages: ILLMMessage[];
    systemPrompt?: string;
    temperature?: number;
    signal?: AbortSignal;
    tools?: ToolDefinition[];
  }): AsyncIterable<string>;
  
  executeStructuredTool<T>(params: {
    messages: ILLMMessage[];
    schema: z.ZodSchema<T>;
    toolName: string;
    signal?: AbortSignal;
  }): Promise<T>;
}

export interface ITelephonyBridge {
  onMedia(callback: (payload: Buffer) => void): void;
  onStart(callback: (streamSid: string, callSid: string) => void): void;
  onStop(callback: () => void): void;
  sendAudio(payload: Buffer): void;
  sendClearBuffer(): void; // Twilio "clear" frame to abort queued audio
  close(): void; // Closes media stream / terminates telephony call
}

// ==========================================
// 2. Business Persistence & Event Bus Ports
// ==========================================

export interface QueueTask {
  id: string;
  taskName: string;
  payload: Record<string, any>;
  status: 'pending' | 'processing' | 'completed' | 'failed';
  attempts: number;
  maxAttempts: number;
  lastError?: string;
}

export interface IQueueService {
  enqueue(taskName: string, payload: Record<string, any>, maxAttempts?: number): Promise<string>;
  processNextBatch(batchSize: number, handler: (task: QueueTask) => Promise<void>): Promise<number>;
  listTasks(limit?: number): Promise<QueueTask[]>;
  retryTask(id: string): Promise<boolean>;
}

export interface IStorageService {
  uploadRecording(callSid: string, audioBuffer: Buffer, mimeType: string): Promise<string>;
  getSignedDownloadUrl(filePath: string, expiresInSeconds: number): Promise<string>;
}

export interface ISchedulingService {
  checkAvailability(dateStr: string): Promise<Array<{ start: string; end: string }>>;
  bookAppointment(details: { customerName: string; email: string; start: string; end: string; summary: string }): Promise<boolean>;
}

export interface INotificationService {
  sendSMS(to: string, message: string): Promise<void>;
  sendEmail(to: string, subject: string, htmlContent: string): Promise<void>;
}

// Multi-tenant domain models
export interface Tenant {
  id: string;
  businessName: string;
  twilioPhoneNumber: string;
  ownerPhone: string;
  ownerEmail: string;
  pricingRules: {
    laborRateHourly: number;
    tripFee: number;
    [key: string]: any;
  };
  createdAt?: Date;
}

export interface Customer {
  id: string;
  tenantId: string;
  phoneNumber?: string;
  email?: string;
  fullName?: string;
  serviceAddress?: string;
  createdAt?: Date;
}

export interface Quote {
  id: string;
  tenantId: string;
  customerId: string;
  status: 'pending_owner_approval' | 'approved' | 'rejected' | 'sent';
  serviceScope: string;
  internalReasoning: Record<string, any>;
  internalCostEstimate: number;
  customerLineItems: Array<{ title: string; description: string; amount: number }>;
  totalQuotedPrice: number;
  magicToken: string;
  magicTokenExpiresAt: Date;
  createdAt?: Date;
}

export interface CallAudit {
  id: string;
  tenantId: string;
  customerId?: string;
  twilioCallSid: string;
  recordingUrl?: string;
  rawTranscript?: string;
  guardrailViolations: any[];
  durationSeconds: number;
  createdAt?: Date;
}

export type DeliveryStatus = 'queued' | 'sent' | 'delivered' | 'failed' | 'bounced';

export interface NotificationDeliveryLog {
  id: string;
  providerMessageId: string;
  quoteId?: string;
  channel: 'sms' | 'email';
  recipient: string;
  status: DeliveryStatus;
  errorCode?: string;
  errorMessage?: string;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface IRepository {
  ensureDefaultTenant(): Promise<Tenant>;
  getTenantByPhoneNumber(phone: string): Promise<Tenant | null>;
  findOrCreateCustomer(tenantId: string, phone: string, name?: string): Promise<Customer>;
  saveQuote(quoteData: Omit<Quote, 'id' | 'createdAt'>): Promise<Quote>;
  getQuoteByMagicToken(token: string): Promise<Quote | null>;
  updateQuoteStatus(id: string, status: Quote['status'], updatedTotal?: number): Promise<Quote>;
  saveCallAudit(auditData: Omit<CallAudit, 'id' | 'createdAt'>): Promise<CallAudit>;
  listRecentCalls(limit?: number): Promise<CallAudit[]>;
  listQuotes(limit?: number): Promise<Quote[]>;
  listCustomers(limit?: number): Promise<Customer[]>;
  recordDeliveryReceipt(entry: Omit<NotificationDeliveryLog, 'id' | 'createdAt' | 'updatedAt'>): Promise<NotificationDeliveryLog>;
  listDeliveryReceipts(limit?: number): Promise<NotificationDeliveryLog[]>;
}

// Dependency Injection Service Registry
export interface IServiceContainer {
  stt: () => ISTTProvider;
  tts: () => ITTSProvider;
  llm: () => ILLMProvider;
  queue: IQueueService;
  storage: IStorageService;
  scheduling: ISchedulingService;
  notifications: INotificationService;
  repo: IRepository;
}

// ==========================================
// 3. Tool Validation Schemas (Zod)
// ==========================================

export const ToolBookingSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD required"),
  time: z.string().regex(/^\d{2}:\d{2}$/, "HH:MM (24-hour) required"),
  summary: z.string().min(3),
  customerName: z.string().min(2),
  customerEmail: z.string().email()
});
export type ToolBookingData = z.infer<typeof ToolBookingSchema>;

export const ToolQuoteSchema = z.object({
  serviceType: z.string().min(2),
  scopeDescription: z.string().min(10),
  laborHoursEstimate: z.number().positive(),
  materialsEstimate: z.number().nonnegative(),
  riskFactor: z.number().min(1.0).max(2.0),
  reasoningJustification: z.string().min(10),
  lineItems: z.array(z.object({
    title: z.string(),
    description: z.string(),
    amount: z.number().positive()
  }))
});
export type ToolQuoteData = z.infer<typeof ToolQuoteSchema>;
