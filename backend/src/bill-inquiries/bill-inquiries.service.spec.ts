import {
  BadGatewayException,
  BadRequestException,
  ForbiddenException,
  InternalServerErrorException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { jest } from '@jest/globals';
import { Prisma } from '../../generated/prisma/client';
import { AccountType } from '../../generated/prisma/enums';
import type { AuthenticatedAccount } from '../auth/auth.types';
import { BillerAdapterFactory } from '../billers/biller-adapter.factory';
import {
  BillerTimeoutError,
  BillerUnavailableError,
} from '../billers/biller-adapters';
import { FeeCalculatorService } from '../fees/fee-calculator.service';
import { PrismaService } from '../prisma/prisma.service';
import { BillInquiriesService } from './bill-inquiries.service';

type AsyncMock = jest.Mock<(...args: unknown[]) => Promise<unknown>>;

describe('BillInquiriesService', () => {
  const originalFingerprintSecret =
    process.env['BILL_INQUIRY_FINGERPRINT_SECRET'];
  const actor = {
    id: 42,
    accountType: AccountType.Customer,
  } as AuthenticatedAccount;

  let serviceFindUnique: AsyncMock;
  let inquiryCreate: AsyncMock;
  let adapterInquiry: AsyncMock;
  let adapterForBiller: jest.Mock<(...args: unknown[]) => unknown>;
  let calculateFee: AsyncMock;
  let billInquiriesService: BillInquiriesService;

  beforeEach(() => {
    process.env['BILL_INQUIRY_FINGERPRINT_SECRET'] =
      'test-bill-inquiry-fingerprint-secret';
    serviceFindUnique = jest.fn<(...args: unknown[]) => Promise<unknown>>();
    inquiryCreate = jest.fn<(...args: unknown[]) => Promise<unknown>>();
    adapterInquiry = jest.fn<(...args: unknown[]) => Promise<unknown>>();
    adapterForBiller = jest.fn<(...args: unknown[]) => unknown>();
    calculateFee = jest.fn<(...args: unknown[]) => Promise<unknown>>();

    serviceFindUnique.mockResolvedValue(activeService());
    adapterInquiry.mockResolvedValue({
      found: true,
      amount: '350.00',
      billerReference: 'provider-ref',
    });
    adapterForBiller.mockReturnValue({ inquire: adapterInquiry });
    calculateFee.mockResolvedValue(new Prisma.Decimal('2.50'));

    billInquiriesService = new BillInquiriesService(
      {
        service: { findUnique: serviceFindUnique },
        billInquiry: { create: inquiryCreate },
      } as unknown as PrismaService,
      { forBiller: adapterForBiller } as unknown as BillerAdapterFactory,
      { calculateFee } as unknown as FeeCalculatorService,
    );
  });

  afterAll(() => {
    if (originalFingerprintSecret === undefined) {
      delete process.env['BILL_INQUIRY_FINGERPRINT_SECRET'];
    } else {
      process.env['BILL_INQUIRY_FINGERPRINT_SECRET'] =
        originalFingerprintSecret;
    }
  });

  it('rejects non-customer actors', async () => {
    await expect(
      billInquiriesService.createInquiry(
        { ...actor, accountType: AccountType.Agent },
        inquiryInput(),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(serviceFindUnique).not.toHaveBeenCalled();
  });

  it('returns NotFound for a missing service', async () => {
    serviceFindUnique.mockResolvedValue(null);

    await expect(
      billInquiriesService.createInquiry(actor, inquiryInput()),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rejects an inactive service', async () => {
    serviceFindUnique.mockResolvedValue(
      activeService({ status: 'Inactive' }),
    );

    await expect(
      billInquiriesService.createInquiry(actor, inquiryInput()),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(adapterForBiller).not.toHaveBeenCalled();
  });

  it('rejects an inactive biller', async () => {
    serviceFindUnique.mockResolvedValue(
      activeService({ biller: { name: 'ElectroCo', status: 'Inactive' } }),
    );

    await expect(
      billInquiriesService.createInquiry(actor, inquiryInput()),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(adapterForBiller).not.toHaveBeenCalled();
  });

  it('rejects a service whose biller relation is missing', async () => {
    serviceFindUnique.mockResolvedValue(activeService({ biller: null }));

    await expect(
      billInquiriesService.createInquiry(actor, inquiryInput()),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(adapterForBiller).not.toHaveBeenCalled();
  });

  it('allows configured optional fields to be omitted', async () => {
    serviceFindUnique.mockResolvedValue(
      activeService({
        inputFields: [
          { fieldName: 'meterNumber', isRequired: true },
          { fieldName: 'customerNote', isRequired: false },
        ],
      }),
    );
    inquiryCreate.mockResolvedValue({
      id: 126,
      serviceId: 7,
      billAmount: new Prisma.Decimal('350.00'),
      serviceFee: new Prisma.Decimal('2.50'),
      totalAmount: new Prisma.Decimal('352.50'),
      billerReference: 'provider-ref',
      expiresAt: new Date('2026-12-11T18:10:00.000Z'),
    });

    await billInquiriesService.createInquiry(actor, inquiryInput());

    expect(adapterInquiry).toHaveBeenCalledWith({
      fields: { meterNumber: '123456789' },
    });
  });

  it.each([
    [{}, 'missing required field'],
    [{ meterNumber: '   ' }, 'empty required field'],
    [{ meterNumber: '123', extra: 'unexpected' }, 'unknown service field'],
  ])('rejects %s', async (fields) => {
    await expect(
      billInquiriesService.createInquiry(actor, {
        serviceId: 7,
        fields,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(adapterInquiry).not.toHaveBeenCalled();
  });

  it('returns a not-found bill without calculating or persisting a fee', async () => {
    adapterInquiry.mockResolvedValue({
      found: false,
      reason: 'No bill found.',
    });

    await expect(
      billInquiriesService.createInquiry(actor, inquiryInput()),
    ).resolves.toEqual({ found: false, reason: 'No bill found.' });
    expect(calculateFee).not.toHaveBeenCalled();
    expect(inquiryCreate).not.toHaveBeenCalled();
  });

  it('does not include an absent provider reason in a not-found response', async () => {
    adapterInquiry.mockResolvedValue({ found: false });

    await expect(
      billInquiriesService.createInquiry(actor, inquiryInput()),
    ).resolves.toEqual({ found: false });
    expect(calculateFee).not.toHaveBeenCalled();
    expect(inquiryCreate).not.toHaveBeenCalled();
  });

  it('propagates unexpected adapter errors without persisting an inquiry', async () => {
    const adapterError = new Error('unexpected adapter failure');
    adapterInquiry.mockRejectedValue(adapterError);

    await expect(
      billInquiriesService.createInquiry(actor, inquiryInput()),
    ).rejects.toBe(adapterError);
    expect(calculateFee).not.toHaveBeenCalled();
    expect(inquiryCreate).not.toHaveBeenCalled();
  });

  it('persists a total at the Decimal(12,2) upper bound', async () => {
    const expiresAt = new Date('2026-12-11T18:10:00.000Z');
    serviceFindUnique.mockResolvedValue(
      activeService({
        maxAmount: new Prisma.Decimal('9999999999.99'),
      }),
    );
    adapterInquiry.mockResolvedValue({
      found: true,
      amount: '9999999999.00',
    });
    calculateFee.mockResolvedValue(new Prisma.Decimal('0.99'));
    inquiryCreate.mockResolvedValue({
      id: 125,
      serviceId: 7,
      billAmount: new Prisma.Decimal('9999999999.00'),
      serviceFee: new Prisma.Decimal('0.99'),
      totalAmount: new Prisma.Decimal('9999999999.99'),
      billerReference: null,
      expiresAt,
    });

    await expect(
      billInquiriesService.createInquiry(actor, inquiryInput()),
    ).resolves.toMatchObject({
      found: true,
      billAmount: '9999999999.00',
      serviceFee: '0.99',
      totalAmount: '9999999999.99',
    });
    expect(inquiryCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          billAmount: new Prisma.Decimal('9999999999.00'),
          serviceFee: new Prisma.Decimal('0.99'),
          totalAmount: new Prisma.Decimal('9999999999.99'),
        }),
      }),
    );
  });

  it('rejects a total above the Decimal(12,2) limit without persisting', async () => {
    serviceFindUnique.mockResolvedValue(
      activeService({
        maxAmount: new Prisma.Decimal('9999999999.99'),
      }),
    );
    adapterInquiry.mockResolvedValue({
      found: true,
      amount: '9999999999.99',
    });
    calculateFee.mockResolvedValue(new Prisma.Decimal('0.01'));

    await expect(
      billInquiriesService.createInquiry(actor, inquiryInput()),
    ).rejects.toThrow(
      'The calculated inquiry total exceeds the supported monetary range.',
    );
    expect(inquiryCreate).not.toHaveBeenCalled();
  });

  it('rejects a service fee above the Decimal(12,2) limit without persisting', async () => {
    serviceFindUnique.mockResolvedValue(
      activeService({
        maxAmount: new Prisma.Decimal('9999999999.99'),
      }),
    );
    adapterInquiry.mockResolvedValue({ found: true, amount: '5.00' });
    calculateFee.mockResolvedValue(new Prisma.Decimal('10000000000.00'));

    await expect(
      billInquiriesService.createInquiry(actor, inquiryInput()),
    ).rejects.toThrow(
      new InternalServerErrorException(
        'The calculated service fee exceeds the supported monetary range.',
      ),
    );
    expect(inquiryCreate).not.toHaveBeenCalled();
  });

  it('rejects a non-finite calculated service fee without persisting', async () => {
    calculateFee.mockResolvedValue(new Prisma.Decimal('Infinity'));

    await expect(
      billInquiriesService.createInquiry(actor, inquiryInput()),
    ).rejects.toThrow(
      new InternalServerErrorException(
        'The calculated service fee exceeds the supported monetary range.',
      ),
    );
    expect(inquiryCreate).not.toHaveBeenCalled();
  });

  it('rejects a negative calculated service fee without persisting', async () => {
    calculateFee.mockResolvedValue(new Prisma.Decimal('-0.01'));

    await expect(
      billInquiriesService.createInquiry(actor, inquiryInput()),
    ).rejects.toThrow(
      new InternalServerErrorException(
        'The calculated service fee must not be negative.',
      ),
    );
    expect(inquiryCreate).not.toHaveBeenCalled();
  });

  it.each([
    ['not-money', 'invalid'],
    ['0', 'zero'],
    ['-1.00', 'negative'],
    ['4.99', 'below the service minimum'],
    ['10000.01', 'above the service maximum'],
    ['10000000000.00', 'above the Decimal(12,2) maximum'],
    ['1.001', 'excess precision'],
  ])('rejects %s as %s', async (amount) => {
    adapterInquiry.mockResolvedValue({ found: true, amount });

    await expect(
      billInquiriesService.createInquiry(actor, inquiryInput()),
    ).rejects.toBeInstanceOf(BadGatewayException);
    expect(calculateFee).not.toHaveBeenCalled();
    expect(inquiryCreate).not.toHaveBeenCalled();
  });

  it('persists and returns the decimal snapshot, authenticated identity, and 10-minute expiry', async () => {
    const createdAt = new Date('2026-12-11T18:00:00.000Z');
    const expiresAt = new Date('2026-12-11T18:10:00.000Z');
    jest.useFakeTimers().setSystemTime(createdAt);
    inquiryCreate.mockResolvedValue({
      id: 123,
      serviceId: 7,
      billAmount: new Prisma.Decimal('350.00'),
      serviceFee: new Prisma.Decimal('2.50'),
      totalAmount: new Prisma.Decimal('352.50'),
      billerReference: 'provider-ref',
      expiresAt,
    });

    try {
      await expect(
        billInquiriesService.createInquiry(actor, inquiryInput()),
      ).resolves.toEqual({
        found: true,
        inquiryId: 123,
        serviceId: 7,
        billAmount: '350.00',
        serviceFee: '2.50',
        totalAmount: '352.50',
        billerReference: 'provider-ref',
        expiresAt: expiresAt.toISOString(),
      });
    } finally {
      jest.useRealTimers();
    }

    expect(adapterForBiller).toHaveBeenCalledWith('ElectroCo');
    expect(adapterInquiry).toHaveBeenCalledWith({
      fields: { meterNumber: '123456789' },
    });
    expect(calculateFee).toHaveBeenCalledWith(
      7,
      new Prisma.Decimal('350.00'),
    );
    const createArguments = inquiryCreate.mock.calls[0]?.[0] as {
      data: Record<string, unknown>;
    };
    expect(createArguments.data).toMatchObject({
      customerAccountId: actor.id,
      requestingAccountId: actor.id,
      serviceId: 7,
      providerName: 'ElectroCo',
      billAmount: new Prisma.Decimal('350.00'),
      serviceFee: new Prisma.Decimal('2.50'),
      totalAmount: new Prisma.Decimal('352.50'),
      billerReference: 'provider-ref',
      createdAt,
      expiresAt: new Date(createdAt.getTime() + 10 * 60 * 1000),
    });
    expect(createArguments.data).not.toHaveProperty('fields');
    expect(createArguments.data['inputFingerprint']).toMatch(
      /^[0-9a-f]{64}$/,
    );
  });

  it('omits an absent biller reference from the response', async () => {
    adapterInquiry.mockResolvedValue({ found: true, amount: '10.00' });
    inquiryCreate.mockResolvedValue({
      id: 124,
      serviceId: 7,
      billAmount: new Prisma.Decimal('10.00'),
      serviceFee: new Prisma.Decimal('2.50'),
      totalAmount: new Prisma.Decimal('12.50'),
      billerReference: null,
      expiresAt: new Date('2026-12-11T18:10:00.000Z'),
    });

    const result = await billInquiriesService.createInquiry(
      actor,
      inquiryInput(),
    );

    expect(result).not.toHaveProperty('billerReference');
  });

  it.each([
    new BillerTimeoutError('ElectroCo'),
    new BillerUnavailableError(
      'ElectroCo',
      '123456789 test-bill-inquiry-fingerprint-secret',
    ),
  ])(
    'maps provider failures to a generic temporary-unavailability response',
    async (error) => {
      adapterInquiry.mockRejectedValue(error);
      const request = billInquiriesService.createInquiry(actor, inquiryInput());
      const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
      const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

      try {
        await expect(request).rejects.toBeInstanceOf(
          ServiceUnavailableException,
        );
        await expect(request).rejects.toThrow(
          'The biller is temporarily unavailable.',
        );
        expect(logSpy).not.toHaveBeenCalled();
        expect(errorSpy).not.toHaveBeenCalled();
      } finally {
        logSpy.mockRestore();
        errorSpy.mockRestore();
      }

      expect(inquiryCreate).not.toHaveBeenCalled();
    },
  );
});

function inquiryInput() {
  return {
    serviceId: 7,
    fields: { meterNumber: '123456789' },
  };
}

function activeService(overrides: Record<string, unknown> = {}) {
  return {
    id: 7,
    status: 'Active',
    minAmount: new Prisma.Decimal('5.00'),
    maxAmount: new Prisma.Decimal('10000.00'),
    inputFields: [{ fieldName: 'meterNumber', isRequired: true }],
    biller: { name: 'ElectroCo', status: 'Active' },
    ...overrides,
  };
}
