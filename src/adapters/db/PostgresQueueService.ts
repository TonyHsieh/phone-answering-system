import pg from 'pg';
import { IQueueService, QueueTask } from '../../core/interfaces.js';
import { MockQueueService } from '../mock/MockQueueService.js';

const { Pool } = pg;

export class PostgresQueueService implements IQueueService {
  private pool: pg.Pool;
  private fallbackQueue: MockQueueService = new MockQueueService();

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

  private async safeQuery<T>(queryFn: () => Promise<T>, fallbackFn: () => Promise<T>): Promise<T> {
    try {
      return await queryFn();
    } catch (err: any) {
      console.warn(`[PostgresQueueService] Database unreachable (${err?.message || err}). Falling back to memory queue.`);
      return await fallbackFn();
    }
  }

  private mapRow(r: any): QueueTask {
    return {
      id: r.id,
      taskName: r.task_name,
      payload: r.payload,
      status: r.status,
      attempts: r.attempts,
      maxAttempts: r.max_attempts,
      lastError: r.last_error ?? undefined
    };
  }

  async enqueue(taskName: string, payload: Record<string, any>, maxAttempts = 3): Promise<string> {
    return this.safeQuery<string>(async () => {
      const res = await this.pool.query(
        `INSERT INTO queue_tasks (task_name, payload, max_attempts)
         VALUES ($1, $2, $3)
         RETURNING id`,
        [taskName, JSON.stringify(payload), maxAttempts]
      );
      return res.rows[0].id;
    }, () => this.fallbackQueue.enqueue(taskName, payload, maxAttempts));
  }

  async processNextBatch(batchSize: number, handler: (task: QueueTask) => Promise<void>): Promise<number> {
    let claimed: QueueTask[];
    try {
      const res = await this.pool.query(
        `WITH claimed AS (
           SELECT id
           FROM queue_tasks
           WHERE status = 'pending' AND next_retry_at <= NOW()
           ORDER BY created_at ASC
           LIMIT $1
           FOR UPDATE SKIP LOCKED
         )
         UPDATE queue_tasks q
         SET status = 'processing',
             attempts = q.attempts + 1
         FROM claimed
         WHERE q.id = claimed.id
         RETURNING q.id, q.task_name, q.payload, q.status, q.attempts, q.max_attempts, q.last_error`,
        [batchSize]
      );
      claimed = res.rows.map((r) => this.mapRow(r));
    } catch (err: any) {
      console.warn(`[PostgresQueueService] Database unreachable (${err?.message || err}). Falling back to memory queue.`);
      return this.fallbackQueue.processNextBatch(batchSize, handler);
    }

    let processedCount = 0;
    for (const task of claimed) {
      try {
        await handler(task);
        try {
          await this.pool.query(
            `UPDATE queue_tasks SET status = 'completed', last_error = NULL WHERE id = $1`,
            [task.id]
          );
        } catch (updateErr: any) {
          console.warn(`[PostgresQueueService] Failed to mark task completed (${updateErr?.message || updateErr}).`);
        }
        processedCount++;
      } catch (err: any) {
        const lastError = err?.message || String(err);
        try {
          if (task.attempts >= task.maxAttempts) {
            await this.pool.query(
              `UPDATE queue_tasks SET status = 'failed', last_error = $2 WHERE id = $1`,
              [task.id, lastError]
            );
          } else {
            const backoffSeconds = Math.pow(2, task.attempts);
            await this.pool.query(
              `UPDATE queue_tasks
               SET status = 'pending',
                   last_error = $2,
                   next_retry_at = NOW() + ($3 * INTERVAL '1 second')
               WHERE id = $1`,
              [task.id, lastError, backoffSeconds]
            );
          }
        } catch (updateErr: any) {
          console.warn(`[PostgresQueueService] Failed to record task failure (${updateErr?.message || updateErr}).`);
        }
      }
    }

    return processedCount;
  }

  async listTasks(limit = 50): Promise<QueueTask[]> {
    return this.safeQuery<QueueTask[]>(async () => {
      const res = await this.pool.query(
        `SELECT id, task_name, payload, status, attempts, max_attempts, last_error
         FROM queue_tasks
         ORDER BY created_at DESC
         LIMIT $1`,
        [limit]
      );
      return res.rows.map((r) => this.mapRow(r));
    }, () => this.fallbackQueue.listTasks(limit));
  }

  async retryTask(id: string): Promise<boolean> {
    return this.safeQuery<boolean>(async () => {
      const res = await this.pool.query(
        `UPDATE queue_tasks
         SET status = 'pending',
             attempts = 0,
             last_error = NULL,
             next_retry_at = NOW()
         WHERE id = $1`,
        [id]
      );
      return (res.rowCount ?? 0) > 0;
    }, () => this.fallbackQueue.retryTask(id));
  }

  async close(): Promise<void> {
    try {
      await this.pool.end();
    } catch {}
  }
}
