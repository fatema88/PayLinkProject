import { jest } from '@jest/globals';
import { PAYMENT_STATUS_CHANGED_EVENT } from '../events/event-contracts';
import { ReconciliationEventsConsumer } from './payment-events.consumer';

describe('ReconciliationEventsConsumer', () => {
  it('stores relevant payment events idempotently for reconciliation', async () => {
    const createMany = jest.fn(async () => ({ count: 1 }));
    const consumer = new ReconciliationEventsConsumer(
      {} as never,
      { reconciliationEvent: { createMany } } as never,
    );
    const event = {
      id: '729af54c-cd81-46d8-9d26-e4d9c5e0e631',
      type: PAYMENT_STATUS_CHANGED_EVENT,
      version: 1,
      occurredAt: '2026-12-17T12:00:00.000Z',
      aggregateType: 'Payment',
      aggregateId: '42',
      payload: {
        paymentId: 42,
        oldStatus: 'Unknown',
        newStatus: 'Completed',
      },
    };

    await consumer.handle(event);
    await consumer.handle(event);

    expect(createMany).toHaveBeenCalledTimes(2);
    expect(createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: [
          expect.objectContaining({
            eventId: event.id,
            eventType: PAYMENT_STATUS_CHANGED_EVENT,
            aggregateId: '42',
          }),
        ],
        skipDuplicates: true,
      }),
    );
  });
});
