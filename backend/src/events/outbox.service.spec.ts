import { jest } from '@jest/globals';
import { OutboxService } from './outbox.service';

describe('OutboxService', () => {
  it('publishes a committed versioned event and marks it published', async () => {
    const now = new Date('2026-12-17T12:00:00.000Z');
    const event = {
      id: '729af54c-cd81-46d8-9d26-e4d9c5e0e631',
      eventType: 'paylink.payment.status-changed.v1',
      schemaVersion: 1,
      aggregateType: 'Payment',
      aggregateId: '42',
      payload: { paymentId: 42, oldStatus: 'Unknown', newStatus: 'Completed' },
      occurredAt: now,
      createdAt: now,
      publishedAt: null,
      publishAttempts: 0,
    };
    const findMany = jest.fn(async () => [{ id: event.id }]);
    const updateMany = jest.fn(async () => ({ count: 1 }));
    const findUnique = jest.fn(async () => event);
    const publish = jest.fn(async () => undefined);
    const service = new OutboxService(
      {
        outboxEvent: { findMany, updateMany, findUnique },
      } as never,
      { publish } as never,
    );

    await service.publishPending();

    expect(publish).toHaveBeenCalledWith({
      id: event.id,
      type: event.eventType,
      version: 1,
      occurredAt: now.toISOString(),
      aggregateType: event.aggregateType,
      aggregateId: event.aggregateId,
      payload: event.payload,
    });
    expect(updateMany).toHaveBeenCalledTimes(2);
    expect(updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: event.id }),
        data: expect.objectContaining({
          publishedAt: expect.any(Date),
          leaseToken: null,
        }),
      }),
    );
  });

  it('keeps an event pending and records a retry when RabbitMQ is unavailable', async () => {
    const now = new Date('2026-12-17T12:00:00.000Z');
    const event = {
      id: '729af54c-cd81-46d8-9d26-e4d9c5e0e631',
      eventType: 'paylink.payment.status-changed.v1',
      schemaVersion: 1,
      aggregateType: 'Payment',
      aggregateId: '42',
      payload: { paymentId: 42, oldStatus: 'Unknown', newStatus: 'Completed' },
      occurredAt: now,
      createdAt: now,
      publishedAt: null,
      publishAttempts: 0,
    };
    const updateMany = jest.fn(async () => ({ count: 1 }));
    const service = new OutboxService(
      {
        outboxEvent: {
          findMany: jest.fn(async () => [{ id: event.id }]),
          updateMany,
          findUnique: jest.fn(async () => event),
        },
      } as never,
      { publish: jest.fn(async () => Promise.reject(new Error('offline'))) } as never,
    );

    await expect(service.publishPending()).resolves.toBeUndefined();

    expect(updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: event.id }),
        data: expect.objectContaining({
          publishAttempts: { increment: 1 },
          nextAttemptAt: expect.any(Date),
          lastError: 'Error',
        }),
      }),
    );
  });
});
