import crypto from 'node:crypto';
import { IQueueService, QueueTask } from '../../core/interfaces.js';

export class MockQueueService implements IQueueService {
  public tasks: QueueTask[] = [];

  async enqueue(taskName: string, payload: Record<string, any>, maxAttempts = 3): Promise<string> {
    const id = crypto.randomUUID();
    const task: QueueTask = {
      id,
      taskName,
      payload,
      status: 'pending',
      attempts: 0,
      maxAttempts
    };
    this.tasks.push(task);
    return id;
  }

  async processNextBatch(batchSize: number, handler: (task: QueueTask) => Promise<void>): Promise<number> {
    const pending = this.tasks
      .filter(t => t.status === 'pending')
      .slice(0, batchSize);

    let processedCount = 0;
    for (const task of pending) {
      task.status = 'processing';
      task.attempts++;
      try {
        await handler(task);
        task.status = 'completed';
        processedCount++;
      } catch (err: any) {
        task.lastError = err?.message || String(err);
        if (task.attempts >= task.maxAttempts) {
          task.status = 'failed';
        } else {
          task.status = 'pending';
        }
      }
    }
    return processedCount;
  }

  async listTasks(limit = 50): Promise<QueueTask[]> {
    return this.tasks.slice(-limit).reverse();
  }

  async retryTask(id: string): Promise<boolean> {
    const task = this.tasks.find((t) => t.id === id);
    if (!task) return false;
    task.status = 'pending';
    task.attempts = 0;
    task.lastError = undefined;
    return true;
  }
}
