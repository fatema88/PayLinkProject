import { BadRequestException } from '@nestjs/common';
import { parseTopUpNetCallback } from './topupnet-callback.dto';

describe('parseTopUpNetCallback', () => {
  it('accepts the project callback payload statuses', () => {
    expect(
      parseTopUpNetCallback({
        eventId: 'event-1',
        reference: 'TOPUP-PAY-51',
        status: 'pending',
      }),
    ).toEqual({
      eventId: 'event-1',
      reference: 'TOPUP-PAY-51',
      status: 'pending',
    });
  });

  it.each([
    null,
    [],
    {},
    { eventId: 'e', reference: 'r', status: 'success', amount: '10.00' },
    { eventId: '', reference: 'r', status: 'success' },
    { eventId: 'e', reference: '', status: 'success' },
    { eventId: 'e', reference: 'TOPUP-PAY-1', status: 'unknown' },
  ])('rejects invalid callback payload %j', (payload) => {
    expect(() => parseTopUpNetCallback(payload)).toThrow(
      BadRequestException,
    );
  });
});
