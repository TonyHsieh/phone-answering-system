import {
  IServiceContainer,
  ISTTProvider,
  ITTSProvider,
  ILLMProvider,
  IQueueService,
  IStorageService,
  ISchedulingService,
  INotificationService,
  IRepository
} from './interfaces.js';
import { MockSTTProvider } from '../adapters/mock/MockSTTProvider.js';
import { MockTTSProvider } from '../adapters/mock/MockTTSProvider.js';
import { MockLLMProvider } from '../adapters/mock/MockLLMProvider.js';
import { MockRepository } from '../adapters/mock/MockRepository.js';
import { MockQueueService } from '../adapters/mock/MockQueueService.js';
import {
  MockStorageService,
  MockSchedulingService,
  MockNotificationService
} from '../adapters/mock/MockServices.js';
import { DeepgramSTTProvider } from '../adapters/stt/DeepgramSTT.js';
import { CartesiaTTSProvider } from '../adapters/tts/CartesiaTTS.js';
import { AnthropicLLMProvider } from '../adapters/llm/AnthropicLLM.js';
import { ProductionNotificationService } from '../adapters/notifications/ProductionNotificationService.js';
import { S3CompatibleStorage } from '../adapters/storage/S3CompatibleStorage.js';
import { GoogleCalendarScheduling } from '../adapters/scheduling/GoogleCalendarScheduling.js';
import { PostgresRepository } from '../adapters/db/PostgresRepository.js';
import { PostgresQueueService } from '../adapters/db/PostgresQueueService.js';
import { EnvConfig } from '../config/env.js';

export class ServiceContainer implements IServiceContainer {
  public stt: () => ISTTProvider;
  public tts: () => ITTSProvider;
  public llm: () => ILLMProvider;
  public queue: IQueueService;
  public storage: IStorageService;
  public scheduling: ISchedulingService;
  public notifications: INotificationService;
  public repo: IRepository;
  public readonly env: EnvConfig;

  constructor(env: EnvConfig, overrides: Partial<IServiceContainer> = {}) {
    this.env = env;
    const isLive = env.ADAPTER_MODE === 'live';

    // 1. STT Provider: Deepgram Nova-3 in live mode (if key provided), else MockSTTProvider
    if (overrides.stt) {
      this.stt = overrides.stt;
    } else if (isLive && env.DEEPGRAM_API_KEY) {
      this.stt = () => new DeepgramSTTProvider({ apiKey: env.DEEPGRAM_API_KEY });
    } else {
      this.stt = () => new MockSTTProvider();
    }

    // 2. TTS Provider: Cartesia Sonic-3 in live mode (if key provided), else MockTTSProvider
    if (overrides.tts) {
      this.tts = overrides.tts;
    } else if (isLive && env.CARTESIA_API_KEY) {
      this.tts = () => new CartesiaTTSProvider({
        apiKey: env.CARTESIA_API_KEY,
        modelId: env.CARTESIA_MODEL || 'sonic-3'
      });
    } else {
      this.tts = () => new MockTTSProvider();
    }

    // 3. LLM Provider: Claude 3.5 Haiku in live mode (if key provided), else MockLLMProvider
    if (overrides.llm) {
      this.llm = overrides.llm;
    } else if (isLive && env.ANTHROPIC_API_KEY) {
      this.llm = () => new AnthropicLLMProvider({
        apiKey: env.ANTHROPIC_API_KEY,
        model: env.ANTHROPIC_MODEL
      });
    } else {
      this.llm = () => new MockLLMProvider();
    }

    // 4. Persistence / Database: PostgresRepository if DATABASE_URL provided, else MockRepository
    if (overrides.repo) {
      this.repo = overrides.repo;
    } else if (env.DATABASE_URL) {
      this.repo = new PostgresRepository(env.DATABASE_URL);
    } else {
      this.repo = new MockRepository();
    }

    // 5. Queue: Transactional Outbox Queue
    if (overrides.queue) {
      this.queue = overrides.queue;
    } else if (env.DATABASE_URL) {
      this.queue = new PostgresQueueService(env.DATABASE_URL);
    } else {
      this.queue = new MockQueueService();
    }

    // 6. Storage: Cloudflare R2 / S3 (or local disk fallback)
    if (overrides.storage) {
      this.storage = overrides.storage;
    } else if (isLive || env.STORAGE_BUCKET_URL) {
      this.storage = new S3CompatibleStorage({ bucketUrl: env.STORAGE_BUCKET_URL });
    } else {
      this.storage = new MockStorageService();
    }

    // 7. Scheduling: Google Calendar
    if (overrides.scheduling) {
      this.scheduling = overrides.scheduling;
    } else if (isLive && env.GOOGLE_CALENDAR_CREDENTIALS) {
      this.scheduling = new GoogleCalendarScheduling({ credentialsJson: env.GOOGLE_CALENDAR_CREDENTIALS });
    } else {
      this.scheduling = new MockSchedulingService();
    }

    // 8. Notifications: Twilio SMS & Resend Email
    if (overrides.notifications) {
      this.notifications = overrides.notifications;
    } else if (isLive && (env.TWILIO_ACCOUNT_SID || env.RESEND_API_KEY)) {
      this.notifications = new ProductionNotificationService({
        twilioAccountSid: env.TWILIO_ACCOUNT_SID,
        twilioAuthToken: env.TWILIO_AUTH_TOKEN,
        twilioFromPhone: env.TWILIO_PHONE_NUMBER,
        statusCallbackUrl: env.PUBLIC_DOMAIN ? `https://${env.PUBLIC_DOMAIN}/webhooks/twilio/sms-status` : undefined,
        resendApiKey: env.RESEND_API_KEY,
        fromEmail: env.RESEND_FROM_EMAIL
      });
    } else {
      this.notifications = new MockNotificationService();
    }
  }

  static createMockContainer(overrides: Partial<IServiceContainer> = {}): ServiceContainer {
    return new ServiceContainer(
      {
        NODE_ENV: 'test',
        PORT: 3000,
        HOST: '0.0.0.0',
        PUBLIC_DOMAIN: 'localhost:3000',
        ADAPTER_MODE: 'mock',
        TEST_MODE: 'mock'
      },
      overrides
    );
  }
}
