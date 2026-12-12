import { BadRequestException } from '@nestjs/common';
import {
  parseCreateRefundRequestInput,
  parsePaymentId,
  parsePaymentPagination,
} from './payments.dto';

describe('payment request parsing', () => {
  it('trims a valid refund reason', () => {
    expect(
      parseCreateRefundRequestInput({ reason: '  Duplicate charge  ' }),
    ).toEqual({ reason: 'Duplicate charge' });
  });

  it.each([
    undefined,
    null,
    {},
    { reason: '' },
    { reason: '   ' },
    { reason: 42 },
    { reason: 'valid reason', extra: true },
    { reason: 'x'.repeat(1001) },
  ])('rejects invalid refund request input', (input) => {
    expect(() => parseCreateRefundRequestInput(input)).toThrow(
      BadRequestException,
    );
  });

  it('parses positive safe payment IDs', () => {
    expect(parsePaymentId('51')).toBe(51);
  });

  it.each(['0', '-1', '1.5', 'not-an-id', '9007199254740992'])(
    'rejects invalid payment ID %s',
    (paymentId) => {
      expect(() => parsePaymentId(paymentId)).toThrow(BadRequestException);
    },
  );

  it('uses the project pagination defaults', () => {
    expect(parsePaymentPagination()).toEqual({ page: 1, limit: 20 });
  });

  it.each(['0', '-1', '1.5', 'not-a-number', '9007199254740992'])(
    'rejects invalid page value %s',
    (page) => {
      expect(() => parsePaymentPagination(page, '20')).toThrow(
        BadRequestException,
      );
    },
  );

  it.each(['0', '-1', '1.5', 'not-a-number', '101'])(
    'rejects invalid limit value %s',
    (limit) => {
      expect(() => parsePaymentPagination('1', limit)).toThrow(
        BadRequestException,
      );
    },
  );

  it('accepts the maximum limit', () => {
    expect(parsePaymentPagination('1', '100')).toEqual({
      page: 1,
      limit: 100,
    });
  });

  it('accepts valid custom page and limit values', () => {
    expect(parsePaymentPagination('3', '25')).toEqual({
      page: 3,
      limit: 25,
    });
  });
});
