import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { jest } from '@jest/globals';
import { Prisma } from '../../generated/prisma/client';
import {
  AccountStatus,
  AccountType,
  VerificationLevel,
} from '../../generated/prisma/enums';
import type { AuthenticatedAccount } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { createBillInquiryFingerprint } from '../bill-inquiries/bill-inquiry-fingerprint';
import { PaymentsService } from './payments.service';

type AsyncMock = jest.Mock<(...args: unknown[]) => Promise<unknown>>;

describe('PaymentsService', () => {
  const customer: AuthenticatedAccount = {
    id: 17,
    name: 'Customer',
    email: 'customer@example.com',
    phone: '+201012345678',
    accountType: AccountType.Customer,
    verificationLevel: VerificationLevel.Basic,
    status: AccountStatus.Active,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    wallet: { id: 9, currency: 'EGP' },
  };

  let paymentFindMany: AsyncMock;
  let paymentFindFirst: AsyncMock;
  let paymentCount: AsyncMock;
  let service: PaymentsService;
  let adapterPay: AsyncMock;
  let idempotencyFindUnique: AsyncMock;
  let idempotencyCreate: AsyncMock;
  let inquiryFindFirst: AsyncMock;
  let walletHold: AsyncMock;
  let walletCapture: AsyncMock;
  let walletRelease: AsyncMock;
  let rawQuery: AsyncMock;
  let paymentCreate: AsyncMock;
  let paymentUpdate: AsyncMock;
  let paymentHistoryCreate: AsyncMock;
  let transaction: {
    $queryRaw: AsyncMock;
    payment: { create: AsyncMock; update: AsyncMock };
    paymentIdempotency: {
      findUnique: AsyncMock;
      create: AsyncMock;
      delete: AsyncMock;
    };
    billInquiry: { findFirst: AsyncMock };
    paymentStatusHistory: { create: AsyncMock };
  };
  let originalFingerprintSecret: string | undefined;

  beforeEach(() => {
    originalFingerprintSecret =
      process.env['BILL_INQUIRY_FINGERPRINT_SECRET'];
    process.env['BILL_INQUIRY_FINGERPRINT_SECRET'] =
      'test-fingerprint-secret-with-at-least-32-bytes';
    paymentFindMany = jest.fn<(...args: unknown[]) => Promise<unknown>>();
    paymentFindFirst = jest.fn<(...args: unknown[]) => Promise<unknown>>();
    paymentCount = jest.fn<(...args: unknown[]) => Promise<unknown>>();

    adapterPay = jest.fn<(...args: unknown[]) => Promise<unknown>>();
    idempotencyFindUnique = jest.fn<(...args: unknown[]) => Promise<unknown>>();
    idempotencyCreate = jest.fn<(...args: unknown[]) => Promise<unknown>>();
    inquiryFindFirst = jest.fn<(...args: unknown[]) => Promise<unknown>>();
    walletHold = jest.fn<(...args: unknown[]) => Promise<unknown>>();
    walletCapture = jest.fn<(...args: unknown[]) => Promise<unknown>>();
    walletRelease = jest.fn<(...args: unknown[]) => Promise<unknown>>();
    rawQuery = jest.fn<(...args: unknown[]) => Promise<unknown>>();
    paymentCreate = jest.fn<(...args: unknown[]) => Promise<unknown>>();
    paymentUpdate = jest.fn<(...args: unknown[]) => Promise<unknown>>();
    paymentHistoryCreate = jest.fn<(...args: unknown[]) => Promise<unknown>>();
    transaction = {
      $queryRaw: rawQuery,
      payment: { create: paymentCreate, update: paymentUpdate },
      paymentIdempotency: {
        findUnique: idempotencyFindUnique,
        create: idempotencyCreate,
        delete: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
      },
      billInquiry: { findFirst: inquiryFindFirst },
      paymentStatusHistory: { create: paymentHistoryCreate },
    };
    rawQuery.mockResolvedValue([{ wallet_id: 9 }]);
    idempotencyFindUnique.mockResolvedValue(null);
    inquiryFindFirst.mockResolvedValue(billInquiryRecord());
    paymentCreate.mockResolvedValue({
      ...paymentRecord(),
      status: 'Initiated',
      walletId: 9,
      billInquiryId: 83,
    });
    paymentUpdate.mockImplementation(async (argument: unknown) => {
      const options = argument as {
        data: { status: string; billerReference?: string };
      };
      return {
        ...paymentRecord(),
        status: options.data.status,
        billerReference: options.data.billerReference ?? 'provider-ref',
      };
    });
    adapterPay.mockResolvedValue({ status: 'Completed' });
    const prisma = {
      payment: {
        findMany: paymentFindMany,
        findFirst: paymentFindFirst,
        count: paymentCount,
      },
      $transaction: async (callback: (tx: typeof transaction) => unknown) =>
        callback(transaction),
    };
    const adapterFactory = {
      forBiller: jest.fn(() => ({ pay: adapterPay })),
    };
    const walletService = {
      holdFunds: walletHold,
      captureHeldFunds: walletCapture,
      releaseHeldFunds: walletRelease,
    };

    service = new PaymentsService({
      ...prisma,
    } as unknown as PrismaService, adapterFactory as never, walletService as never);
  });

  afterEach(() => {
    if (originalFingerprintSecret === undefined) {
      delete process.env['BILL_INQUIRY_FINGERPRINT_SECRET'];
    } else {
      process.env['BILL_INQUIRY_FINGERPRINT_SECRET'] =
        originalFingerprintSecret;
    }
  });

  it('lists only the authenticated customer’s payments with pagination', async () => {
    paymentFindMany.mockResolvedValue([paymentRecord()]);
    paymentCount.mockResolvedValue(1);

    await expect(
      service.listPayments(customer, { page: 2, limit: 10 }),
    ).resolves.toEqual({
      items: [serializedPayment()],
      page: 2,
      limit: 10,
      total: 1,
    });
    expect(paymentFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { wallet: { is: { accountId: customer.id } } },
        skip: 10,
        take: 10,
      }),
    );
    expect(paymentCount).toHaveBeenCalledWith({
      where: { wallet: { is: { accountId: customer.id } } },
    });
  });

  it('returns an owned payment without exposing internal fields', async () => {
    paymentFindFirst.mockResolvedValue(paymentRecord());

    await expect(service.getPayment(customer, 51)).resolves.toEqual(
      serializedPayment(),
    );
    expect(paymentFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 51,
          wallet: { is: { accountId: customer.id } },
        },
      }),
    );
    expect(paymentFindFirst.mock.calls[0]?.[0]).not.toHaveProperty(
      'select.walletId',
    );
  });

  it('returns Not Found for a missing payment', async () => {
    paymentFindFirst.mockResolvedValue(null);

    await expect(service.getPayment(customer, 51)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('returns Not Found for a payment not owned by the customer', async () => {
    paymentFindFirst.mockResolvedValue(null);

    await expect(
      service.getPayment(customer, 51),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(paymentFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 51,
          wallet: { is: { accountId: customer.id } },
        },
      }),
    );
  });

  it('returns a receipt using only persisted payment fields', async () => {
    paymentFindFirst.mockResolvedValue(paymentRecord());

    await expect(
      service.getPaymentReceipt(customer, 51),
    ).resolves.toEqual(serializedPayment());
  });

  it('returns Not Found for a receipt not owned by the customer', async () => {
    paymentFindFirst.mockResolvedValue(null);

    await expect(
      service.getPaymentReceipt(customer, 51),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rejects non-customer actors', async () => {
    await expect(
      service.listPayments(
        { ...customer, accountType: AccountType.Agent },
        { page: 1, limit: 20 },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(paymentFindMany).not.toHaveBeenCalled();
    expect(paymentCount).not.toHaveBeenCalled();
  });

  it('creates a payment from persisted inquiry amounts and captures completed funds', async () => {
    await expect(service.createPayment(customer, createInput())).resolves.toEqual(
      { ...serializedPayment(), status: 'Completed' },
    );
    expect(walletHold).toHaveBeenCalledWith(
      transaction,
      51,
      9,
      new Prisma.Decimal('352.50'),
    );
    expect(paymentCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          billAmount: new Prisma.Decimal('350.00'),
          serviceFee: new Prisma.Decimal('2.50'),
          totalAmount: new Prisma.Decimal('352.50'),
          agentCommission: new Prisma.Decimal('0.00'),
          billInquiryId: 83,
        }),
      }),
    );
    expect(adapterPay).toHaveBeenCalledWith({
      fields: { accountNumber: '123' },
      reference: 'PAY-51',
      amount: '350.00',
    });
    expect(walletCapture).toHaveBeenCalledWith(
      transaction,
      51,
      9,
      new Prisma.Decimal('352.50'),
    );
    const firstIdempotencyCall = idempotencyCreate.mock.calls[0];
    if (!firstIdempotencyCall) {
      throw new Error('Expected the payment idempotency record to be created.');
    }
    const idempotencyData = (
      firstIdempotencyCall[0] as {
        data: { createdAt: Date; expiresAt: Date };
      }
    ).data;
    expect(
      idempotencyData.expiresAt.getTime() - idempotencyData.createdAt.getTime(),
    ).toBe(24 * 60 * 60 * 1000);
  });

  it('rejects payment creation by a non-customer', async () => {
    await expect(
      service.createPayment(
        { ...customer, accountType: AccountType.Agent },
        createInput(),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(rawQuery).not.toHaveBeenCalled();
  });

  it('returns Not Found when the inquiry is not owned by the customer', async () => {
    inquiryFindFirst.mockResolvedValue(null);
    await expect(
      service.createPayment(customer, createInput()),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(adapterPay).not.toHaveBeenCalled();
  });

  it('rejects an expired inquiry', async () => {
    inquiryFindFirst.mockResolvedValue(
      billInquiryRecord({ expiresAt: new Date('2020-01-01T00:00:00Z') }),
    );
    await expect(
      service.createPayment(customer, createInput()),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(paymentCreate).not.toHaveBeenCalled();
  });

  it('rejects fields that do not match the stored inquiry fingerprint', async () => {
    await expect(
      service.createPayment(
        customer,
        createInput({ fields: { accountNumber: 'different' } }),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(paymentCreate).not.toHaveBeenCalled();
  });

  it('rejects an invalid stored inquiry fingerprint', async () => {
    inquiryFindFirst.mockResolvedValue(
      billInquiryRecord({ inputFingerprint: 'a'.repeat(64) }),
    );
    await expect(
      service.createPayment(customer, createInput()),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(paymentCreate).not.toHaveBeenCalled();
  });

  it('does not contact the adapter when the wallet cannot hold funds', async () => {
    walletHold.mockRejectedValue(new BadRequestException('Insufficient funds.'));
    await expect(
      service.createPayment(customer, createInput()),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(adapterPay).not.toHaveBeenCalled();
    expect(idempotencyCreate).not.toHaveBeenCalled();
  });

  it('releases held funds after a confirmed adapter failure', async () => {
    adapterPay.mockResolvedValue({ status: 'Failed' });
    await expect(
      service.createPayment(customer, createInput()),
    ).resolves.toMatchObject({ status: 'Failed' });
    expect(walletRelease).toHaveBeenCalledWith(
      transaction,
      51,
      9,
      new Prisma.Decimal('352.50'),
    );
    expect(walletCapture).not.toHaveBeenCalled();
  });

  it('keeps funds held when the adapter accepts an asynchronous payment', async () => {
    adapterPay.mockResolvedValue({ status: 'Accepted' });
    await expect(
      service.createPayment(customer, createInput()),
    ).resolves.toMatchObject({ status: 'SentToBiller' });
    expect(walletCapture).not.toHaveBeenCalled();
    expect(walletRelease).not.toHaveBeenCalled();
  });

  it('marks thrown adapter outcomes unknown and leaves funds held', async () => {
    adapterPay.mockRejectedValue(new Error('timeout'));
    await expect(
      service.createPayment(customer, createInput()),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(paymentUpdate).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: { status: 'Unknown' },
      }),
    );
    expect(walletCapture).not.toHaveBeenCalled();
    expect(walletRelease).not.toHaveBeenCalled();
  });

  it('returns an existing payment for the same customer and request', async () => {
    idempotencyFindUnique.mockResolvedValue({
      id: 2,
      expiresAt: new Date(Date.now() + 60_000),
      requestFingerprint: billInquiryRecord().inputFingerprint,
      payment: {
        ...paymentRecord(),
        status: 'Completed',
        billInquiryId: 83,
      },
    });

    await expect(
      service.createPayment(customer, createInput()),
    ).resolves.toMatchObject({ id: 51, status: 'Completed' });
    expect(adapterPay).not.toHaveBeenCalled();
    expect(paymentCreate).not.toHaveBeenCalled();
    expect(walletHold).not.toHaveBeenCalled();
  });

  it('rejects a different request using the same customer idempotency key', async () => {
    idempotencyFindUnique.mockResolvedValue({
      id: 2,
      expiresAt: new Date(Date.now() + 60_000),
      requestFingerprint: billInquiryRecord().inputFingerprint,
      payment: {
        ...paymentRecord(),
        status: 'Completed',
        billInquiryId: 83,
      },
    });

    await expect(
      service.createPayment(
        customer,
        createInput({ fields: { accountNumber: 'other' } }),
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(adapterPay).not.toHaveBeenCalled();
  });

  it('does not reuse another customer’s idempotency record', async () => {
    const anotherCustomer = { ...customer, id: 18 };
    await expect(
      service.createPayment(anotherCustomer, createInput()),
    ).resolves.toMatchObject({ status: 'Completed' });
    expect(idempotencyFindUnique).toHaveBeenCalledWith({
      where: {
        customerAccountId_idempotencyKey: {
          customerAccountId: anotherCustomer.id,
          idempotencyKey: 'request-1',
        },
      },
      include: { payment: true },
    });
    expect(adapterPay).toHaveBeenCalledTimes(1);
  });
});

function createInput(
  overrides: Partial<{
    billInquiryId: number;
    idempotencyKey: string;
    fields: Record<string, string>;
  }> = {},
) {
  return {
    billInquiryId: 83,
    idempotencyKey: 'request-1',
    fields: { accountNumber: '123' },
    ...overrides,
  };
}

function billInquiryRecord(
  overrides: Partial<{
    expiresAt: Date;
    inputFingerprint: string;
  }> = {},
) {
  const fields = { accountNumber: '123' };
  return {
    id: 83,
    customerAccountId: 17,
    serviceId: 7,
    providerName: 'ElectroCo',
    billAmount: new Prisma.Decimal('350.00'),
    serviceFee: new Prisma.Decimal('2.50'),
    totalAmount: new Prisma.Decimal('352.50'),
    billerReference: 'provider-ref',
    inputFingerprint: createBillInquiryFingerprint(7, fields),
    fingerprintKeyVersion: 1,
    expiresAt: new Date(Date.now() + 60_000),
    service: {
      status: 'Active',
      biller: { name: 'ElectroCo', status: 'Active' },
    },
    ...overrides,
  };
}

function paymentRecord() {
  return {
    id: 51,
    serviceId: 7,
    billAmount: new Prisma.Decimal('350.00'),
    serviceFee: new Prisma.Decimal('2.50'),
    totalAmount: new Prisma.Decimal('352.50'),
    status: 'Completed',
    billerReference: 'provider-ref',
    createdAt: new Date('2026-12-11T18:00:00.000Z'),
  };
}

function serializedPayment() {
  return {
    id: 51,
    serviceId: 7,
    billAmount: '350.00',
    serviceFee: '2.50',
    totalAmount: '352.50',
    status: 'Completed',
    billerReference: 'provider-ref',
    createdAt: new Date('2026-12-11T18:00:00.000Z'),
  };
}
