import { BadRequestException } from '@nestjs/common';
import { parseBillInquiryInput } from './bill-inquiries.dto';

describe('parseBillInquiryInput', () => {
  it('parses a positive safe service ID and preserves field values', () => {
    expect(
      parseBillInquiryInput({
        serviceId: 7,
        fields: { meterNumber: ' 00123 ' },
      }),
    ).toEqual({
      serviceId: 7,
      fields: { meterNumber: ' 00123 ' },
    });
  });

  it.each([0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, '7'])(
    'rejects invalid service ID %s',
    (serviceId) => {
      expect(() =>
        parseBillInquiryInput({ serviceId, fields: { meterNumber: '1' } }),
      ).toThrow(BadRequestException);
    },
  );

  it.each([undefined, null, [], {}, { meterNumber: 123 }])(
    'rejects invalid fields value %j',
    (fields) => {
      expect(() => parseBillInquiryInput({ serviceId: 7, fields })).toThrow(
        BadRequestException,
      );
    },
  );

  it('rejects request-supplied identity and money fields', () => {
    expect(() =>
      parseBillInquiryInput({
        serviceId: 7,
        fields: { meterNumber: '123' },
        customerAccountId: 99,
        amount: '1.00',
      }),
    ).toThrow(BadRequestException);
  });
});
