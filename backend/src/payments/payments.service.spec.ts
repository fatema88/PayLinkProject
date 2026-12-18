import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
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
import { encryptPaymentDispatchRequest } from './payment-security';
import { PaymentsService } from './payments.service';

type AsyncMock = jest.Mock<(...args: unknown[]) => Promise<unknown>>;
type DispatchTestRecord = {
  id: number;
  paymentId: number;
  providerName: string;
  encryptedRequest: string;
  state: string;
  submissionAttempts: number;
  statusCheckAttempts: number;
  nextAttemptAt: Date;
  leaseExpiresAt: Date | null;
  leaseToken: string | null;
  lastError: string | null;
};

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
  let idempotencyDelete: AsyncMock;
  let inquiryFindFirst: AsyncMock;
  let walletHold: AsyncMock;
  let walletCapture: AsyncMock;
  let walletRelease: AsyncMock;
  let rawQuery: AsyncMock;
  let rawExecute: AsyncMock;
  let paymentCreate: AsyncMock;
  let paymentUpdate: AsyncMock;
  let paymentHistoryCreate: AsyncMock;
  let outboxRecord: AsyncMock;
  let transactionPaymentFindFirst: AsyncMock;
  let transactionPaymentFindUnique: AsyncMock;
  let refundRequestFindUnique: AsyncMock;
  let refundRequestCreate: AsyncMock;
  let refundRequestFindMany: AsyncMock;
  let dispatchFindFirst: AsyncMock;
  let dispatchFindUnique: AsyncMock;
  let dispatchCreate: AsyncMock;
  let dispatchUpdate: AsyncMock;
  let callbackFindUnique: AsyncMock;
  let callbackCreate: AsyncMock;
  let outerCallbackFindUnique: AsyncMock;
  let paymentFindUnique: AsyncMock;
  let adapterStatus: AsyncMock;
  let adapterReplaySafe: boolean;
  let currentPaymentStatus: string;
  let currentRejectionReason: string | null;
  let currentBillerReference: string | null;
  let currentProviderName: string;
  let dispatchRecord: DispatchTestRecord | null;
  let callbackRecords: Map<
    string,
    { payloadHash: string | null; processingOutcome: string }
  >;
  let transaction: {
    $queryRaw: AsyncMock;
    $executeRaw: AsyncMock;
    payment: {
      create: AsyncMock;
      update: AsyncMock;
      findFirst: AsyncMock;
      findUnique: AsyncMock;
      aggregate: AsyncMock;
      count: AsyncMock;
    };
    paymentIdempotency: {
      findUnique: AsyncMock;
      create: AsyncMock;
      delete: AsyncMock;
    };
    billInquiry: { findFirst: AsyncMock };
    paymentStatusHistory: { create: AsyncMock };
    refundRequest: {
      findUnique: AsyncMock;
      create: AsyncMock;
    };
    paymentDispatch: {
      findFirst: AsyncMock;
      findUnique: AsyncMock;
      create: AsyncMock;
      update: AsyncMock;
    };
    billerCallback: {
      findUnique: AsyncMock;
      create: AsyncMock;
    };
    account: {
      findUnique: AsyncMock;
      update: AsyncMock;
    };
    paymentLimit: { findUnique: AsyncMock };
    ledgerEntry: { groupBy: AsyncMock };
    auditRecord: { create: AsyncMock };
  };
  let originalFingerprintSecret: string | undefined;
  let originalDispatchKey: string | undefined;

  beforeEach(() => {
    originalFingerprintSecret = process.env['BILL_INQUIRY_FINGERPRINT_SECRET'];
    originalDispatchKey = process.env['PAYMENT_DISPATCH_ENCRYPTION_KEY'];
    process.env['BILL_INQUIRY_FINGERPRINT_SECRET'] =
      'test-fingerprint-secret-with-at-least-32-bytes';
    process.env['PAYMENT_DISPATCH_ENCRYPTION_KEY'] = '3'.repeat(64);
    paymentFindMany = jest.fn<(...args: unknown[]) => Promise<unknown>>();
    paymentFindFirst = jest.fn<(...args: unknown[]) => Promise<unknown>>();
    paymentCount = jest.fn<(...args: unknown[]) => Promise<unknown>>();

    adapterPay = jest.fn<(...args: unknown[]) => Promise<unknown>>();
    idempotencyFindUnique = jest.fn<(...args: unknown[]) => Promise<unknown>>();
    idempotencyCreate = jest.fn<(...args: unknown[]) => Promise<unknown>>();
    idempotencyDelete = jest.fn<(...args: unknown[]) => Promise<unknown>>();
    inquiryFindFirst = jest.fn<(...args: unknown[]) => Promise<unknown>>();
    walletHold = jest.fn<(...args: unknown[]) => Promise<unknown>>();
    walletCapture = jest.fn<(...args: unknown[]) => Promise<unknown>>();
    walletRelease = jest.fn<(...args: unknown[]) => Promise<unknown>>();
    rawQuery = jest.fn<(...args: unknown[]) => Promise<unknown>>();
    rawExecute = jest.fn<(...args: unknown[]) => Promise<unknown>>();
    paymentCreate = jest.fn<(...args: unknown[]) => Promise<unknown>>();
    paymentUpdate = jest.fn<(...args: unknown[]) => Promise<unknown>>();
    paymentHistoryCreate = jest.fn<(...args: unknown[]) => Promise<unknown>>();
    outboxRecord = jest.fn<(...args: unknown[]) => Promise<unknown>>();
    transactionPaymentFindFirst =
      jest.fn<(...args: unknown[]) => Promise<unknown>>();
    transactionPaymentFindUnique =
      jest.fn<(...args: unknown[]) => Promise<unknown>>();
    refundRequestFindUnique =
      jest.fn<(...args: unknown[]) => Promise<unknown>>();
    refundRequestCreate = jest.fn<(...args: unknown[]) => Promise<unknown>>();
    refundRequestFindMany = jest.fn<(...args: unknown[]) => Promise<unknown>>();
    dispatchFindFirst = jest.fn<(...args: unknown[]) => Promise<unknown>>();
    dispatchFindUnique = jest.fn<(...args: unknown[]) => Promise<unknown>>();
    dispatchCreate = jest.fn<(...args: unknown[]) => Promise<unknown>>();
    dispatchUpdate = jest.fn<(...args: unknown[]) => Promise<unknown>>();
    callbackFindUnique = jest.fn<(...args: unknown[]) => Promise<unknown>>();
    callbackCreate = jest.fn<(...args: unknown[]) => Promise<unknown>>();
    outerCallbackFindUnique =
      jest.fn<(...args: unknown[]) => Promise<unknown>>();
    paymentFindUnique = jest.fn<(...args: unknown[]) => Promise<unknown>>();
    adapterStatus = jest.fn<(...args: unknown[]) => Promise<unknown>>();
    adapterReplaySafe = false;
    currentPaymentStatus = 'Completed';
    currentRejectionReason = null;
    currentBillerReference = 'provider-ref';
    currentProviderName = 'ElectroCo';
    dispatchRecord = null;
    callbackRecords = new Map();
    transaction = {
      $queryRaw: rawQuery,
      $executeRaw: rawExecute,
      payment: {
        create: paymentCreate,
        update: paymentUpdate,
        findFirst: transactionPaymentFindFirst,
        findUnique: transactionPaymentFindUnique,
        aggregate: jest.fn().mockResolvedValue({
          _sum: { totalAmount: new Prisma.Decimal('0.00') },
        }),
        count: paymentCount,
      },
      paymentIdempotency: {
        findUnique: idempotencyFindUnique,
        create: idempotencyCreate,
        delete: idempotencyDelete,
      },
      billInquiry: { findFirst: inquiryFindFirst },
      paymentStatusHistory: { create: paymentHistoryCreate },
      refundRequest: {
        findUnique: refundRequestFindUnique,
        create: refundRequestCreate,
      },
      paymentDispatch: {
        findFirst: dispatchFindFirst,
        findUnique: dispatchFindUnique,
        create: dispatchCreate,
        update: dispatchUpdate,
      },
      billerCallback: {
        findUnique: callbackFindUnique,
        create: callbackCreate,
      },
      account: {
        findUnique: jest.fn().mockResolvedValue({
          status: 'Active',
          verificationLevel: 'Basic',
          temporarilyBlockedUntil: null,
        }),
        update: jest.fn().mockResolvedValue({}),
      },
      paymentLimit: {
        findUnique: jest.fn().mockResolvedValue({
          dailyLimit: new Prisma.Decimal('5000.00'),
          minPayment: new Prisma.Decimal('5.00'),
          maxPayment: new Prisma.Decimal('10000.00'),
          isActive: true,
        }),
      },
      ledgerEntry: {
        groupBy: jest.fn().mockResolvedValue([
          {
            balanceType: 'Available',
            _sum: { amount: new Prisma.Decimal('1000.00') },
          },
        ]),
      },
      auditRecord: { create: jest.fn().mockResolvedValue({}) },
    };
    rawQuery.mockResolvedValue([{ wallet_id: 9 }]);
    paymentCount.mockResolvedValue(0);
    rawExecute.mockImplementation(async (...args: unknown[]) => {
      const [template, ...values] = args;
      const query = (template as TemplateStringsArray).join(' ');
      if (!dispatchRecord) {
        return 0;
      }

      if (query.includes('IS NOT DISTINCT FROM')) {
        const [
          state,
          leaseToken,
          leaseDuration,
          submissionIncrement,
          paymentId,
          previousState,
          previousToken,
        ] = values;
        const due =
          dispatchRecord.state === 'Pending' ||
          dispatchRecord.state === 'AwaitingStatus'
            ? dispatchRecord.nextAttemptAt.getTime() <= Date.now()
            : dispatchRecord.leaseExpiresAt !== null &&
              dispatchRecord.leaseExpiresAt.getTime() <= Date.now();
        if (
          dispatchRecord.paymentId !== paymentId ||
          dispatchRecord.state !== previousState ||
          dispatchRecord.leaseToken !== previousToken ||
          !due
        ) {
          return 0;
        }
        await dispatchUpdate({
          data: {
            state,
            leaseToken,
            leaseExpiresAt: new Date(Date.now() + Number(leaseDuration)),
            submissionAttempts: { increment: Number(submissionIncrement) },
          },
        });
        return 1;
      }

      if (query.includes('"status_check_attempts" = COALESCE')) {
        const [
          state,
          statusCheckAttempts,
          nextAttemptCondition,
          nextAttemptDelay,
          lastError,
          paymentId,
          expectedState,
          leaseToken,
        ] = values;
        if (
          dispatchRecord.paymentId !== paymentId ||
          dispatchRecord.state !== expectedState ||
          dispatchRecord.leaseToken !== leaseToken ||
          !dispatchRecord.leaseExpiresAt ||
          dispatchRecord.leaseExpiresAt.getTime() <= Date.now()
        ) {
          return 0;
        }
        await dispatchUpdate({
          data: {
            state,
            ...(statusCheckAttempts === null
              ? {}
              : { statusCheckAttempts: Number(statusCheckAttempts) }),
            ...(nextAttemptCondition === null
              ? {}
              : {
                  nextAttemptAt: new Date(
                    Date.now() + Number(nextAttemptDelay),
                  ),
                }),
            leaseExpiresAt: null,
            leaseToken: null,
            lastError,
          },
        });
        return 1;
      }

      if (query.includes('"lease_expires_at" = clock_timestamp() +')) {
        const [leaseDuration, paymentId, expectedState, leaseToken] = values;
        if (
          dispatchRecord.paymentId !== paymentId ||
          dispatchRecord.state !== expectedState ||
          dispatchRecord.leaseToken !== leaseToken ||
          !dispatchRecord.leaseExpiresAt ||
          dispatchRecord.leaseExpiresAt.getTime() <= Date.now()
        ) {
          return 0;
        }
        await dispatchUpdate({
          data: {
            leaseExpiresAt: new Date(Date.now() + Number(leaseDuration)),
          },
        });
        return 1;
      }
      throw new Error(`Unexpected raw execute: ${query}`);
    });
    idempotencyFindUnique.mockResolvedValue(null);
    inquiryFindFirst.mockResolvedValue(billInquiryRecord());
    paymentCreate.mockResolvedValue({
      ...paymentRecord(),
      status: 'Initiated',
      walletId: 9,
      billInquiryId: 83,
    });
    paymentCreate.mockImplementation(async (argument: unknown) => {
      const options = argument as {
        data: {
          billerReference: string | null;
          rejectionReason?: string;
        };
      };
      currentPaymentStatus = 'Initiated';
      currentRejectionReason = options.data.rejectionReason ?? null;
      currentBillerReference = options.data.billerReference;
      return {
        ...paymentRecord(),
        status: 'Initiated',
        walletId: 9,
        billInquiryId: 83,
        rejectionReason: options.data.rejectionReason ?? null,
      };
    });
    paymentUpdate.mockImplementation(async (argument: unknown) => {
      const options = argument as {
        data: {
          status: string;
          billerReference?: string | null;
          rejectionReason?: string;
        };
      };
      currentPaymentStatus = options.data.status;
      currentRejectionReason =
        options.data.rejectionReason ?? currentRejectionReason;
      currentBillerReference =
        options.data.billerReference ?? currentBillerReference;
      return {
        ...paymentRecord(),
        status: options.data.status,
        rejectionReason: currentRejectionReason,
        billerReference: currentBillerReference,
      };
    });
    transactionPaymentFindUnique.mockImplementation(async () => ({
      ...paymentRecord({
        status: currentPaymentStatus,
        billerReference: currentBillerReference,
      }),
      rejectionReason: currentRejectionReason,
      walletId: 9,
      totalAmount: new Prisma.Decimal('352.50'),
      wallet: { accountId: 17, currency: 'EGP' },
      service: { biller: { name: currentProviderName } },
    }));
    transactionPaymentFindFirst.mockResolvedValue(refundablePayment());
    refundRequestFindUnique.mockResolvedValue(null);
    refundRequestCreate.mockResolvedValue(refundRequestRecord());
    refundRequestFindMany.mockResolvedValue([]);
    dispatchFindFirst.mockImplementation(async () => dispatchRecord);
    dispatchFindUnique.mockImplementation(async () => dispatchRecord);
    dispatchCreate.mockImplementation(async (argument: unknown) => {
      const options = argument as {
        data: Omit<
          DispatchTestRecord,
          'id' | 'leaseExpiresAt' | 'leaseToken' | 'lastError'
        >;
      };
      dispatchRecord = {
        id: 1,
        ...options.data,
        leaseExpiresAt: null,
        leaseToken: null,
        lastError: null,
      };
      return dispatchRecord;
    });
    dispatchUpdate.mockImplementation(async (argument: unknown) => {
      const options = argument as {
        data: Record<string, unknown>;
      };
      if (!dispatchRecord) {
        throw new Error('Expected a payment dispatch record.');
      }
      const data = options.data;
      dispatchRecord = {
        ...dispatchRecord,
        ...data,
        submissionAttempts:
          typeof data['submissionAttempts'] === 'object' &&
          data['submissionAttempts'] !== null
            ? dispatchRecord.submissionAttempts +
              Number(
                (data['submissionAttempts'] as { increment: number }).increment,
              )
            : Number(
                data['submissionAttempts'] ?? dispatchRecord.submissionAttempts,
              ),
        statusCheckAttempts: Number(
          data['statusCheckAttempts'] ?? dispatchRecord.statusCheckAttempts,
        ),
        nextAttemptAt:
          data['nextAttemptAt'] instanceof Date
            ? data['nextAttemptAt']
            : dispatchRecord.nextAttemptAt,
        leaseExpiresAt:
          data['leaseExpiresAt'] instanceof Date ||
          data['leaseExpiresAt'] === null
            ? data['leaseExpiresAt']
            : dispatchRecord.leaseExpiresAt,
        lastError:
          typeof data['lastError'] === 'string' || data['lastError'] === null
            ? data['lastError']
            : dispatchRecord.lastError,
      };
      return dispatchRecord;
    });
    callbackFindUnique.mockImplementation(async (argument: unknown) => {
      const options = argument as { where: { externalEventId: string } };
      return callbackRecords.get(options.where.externalEventId) ?? null;
    });
    callbackCreate.mockImplementation(async (argument: unknown) => {
      const options = argument as {
        data: {
          externalEventId: string;
          payloadHash: string;
          processingOutcome: string;
        };
      };
      callbackRecords.set(options.data.externalEventId, {
        payloadHash: options.data.payloadHash,
        processingOutcome: options.data.processingOutcome,
      });
      return options.data;
    });
    outerCallbackFindUnique.mockImplementation(async (argument: unknown) => {
      const options = argument as { where: { externalEventId: string } };
      return callbackRecords.get(options.where.externalEventId) ?? null;
    });
    paymentFindUnique.mockImplementation(async () =>
      paymentRecord({
        status: currentPaymentStatus,
        billerReference: currentBillerReference,
      }),
    );
    adapterStatus.mockResolvedValue({ status: 'Pending' });
    adapterPay.mockResolvedValue({ status: 'Completed' });
    const prisma = {
      payment: {
        findMany: paymentFindMany,
        findFirst: paymentFindFirst,
        findUnique: paymentFindUnique,
        count: paymentCount,
      },
      refundRequest: { findMany: refundRequestFindMany },
      billerCallback: { findUnique: outerCallbackFindUnique },
      $executeRaw: rawExecute,
      $transaction: async (callback: (tx: typeof transaction) => unknown) => {
        const statusBefore = currentPaymentStatus;
        const referenceBefore = currentBillerReference;
        const dispatchBefore = dispatchRecord ? { ...dispatchRecord } : null;
        const callbacksBefore = new Map(callbackRecords);
        try {
          return await callback(transaction);
        } catch (error) {
          currentPaymentStatus = statusBefore;
          currentBillerReference = referenceBefore;
          dispatchRecord = dispatchBefore;
          callbackRecords = callbacksBefore;
          throw error;
        }
      },
    };
    const adapterFactory = {
      forBiller: jest.fn(() => ({
        pay: adapterPay,
        getPaymentStatus: adapterStatus,
        get supportsIdempotentSubmission() {
          return adapterReplaySafe;
        },
      })),
    };
    const walletService = {
      holdFunds: walletHold,
      captureHeldFunds: walletCapture,
      releaseHeldFunds: walletRelease,
      creditAgentCommission: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    };

    service = new PaymentsService(
      { ...prisma } as unknown as PrismaService,
      adapterFactory as never,
      walletService as never,
      { record: outboxRecord } as never,
    );
  });

  afterEach(() => {
    if (originalFingerprintSecret === undefined) {
      delete process.env['BILL_INQUIRY_FINGERPRINT_SECRET'];
    } else {
      process.env['BILL_INQUIRY_FINGERPRINT_SECRET'] =
        originalFingerprintSecret;
    }
    if (originalDispatchKey === undefined) {
      delete process.env['PAYMENT_DISPATCH_ENCRYPTION_KEY'];
    } else {
      process.env['PAYMENT_DISPATCH_ENCRYPTION_KEY'] = originalDispatchKey;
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

    await expect(service.getPayment(customer, 51)).rejects.toBeInstanceOf(
      NotFoundException,
    );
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

    await expect(service.getPaymentReceipt(customer, 51)).resolves.toEqual(
      serializedPayment(),
    );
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
    await expect(
      service.createPayment(customer, createInput()),
    ).resolves.toEqual({ ...serializedPayment(), status: 'Completed' });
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
      signal: expect.any(AbortSignal),
    });

    expect(dispatchCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          paymentId: 51,
          providerName: 'ElectroCo',
          state: 'Pending',
        }),
      }),
    );
    expect(dispatchRecord?.encryptedRequest).not.toContain('accountNumber');
    expect(dispatchRecord?.encryptedRequest).not.toContain(
      '{"accountNumber":"123"}',
    );
    expect(paymentHistoryCreate).toHaveBeenLastCalledWith({
      data: expect.objectContaining({
        oldStatus: 'SentToBiller',
        newStatus: 'Completed',
        changedAt: expect.any(Date),
      }),
    });
    expect(walletCapture).toHaveBeenCalledWith(
      transaction,
      51,
      9,
      new Prisma.Decimal('352.50'),
    );
    expect(transaction.auditRecord.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: 'payment.funds_held',
          entityId: 51,
          reason: 'payment_authorized',
        }),
      }),
    );
    expect(transaction.auditRecord.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: 'payment.funds_captured',
          entityId: 51,
          reason: 'biller_payment_completed',
        }),
      }),
    );
    expect(outboxRecord).toHaveBeenCalledWith(
      transaction,
      expect.objectContaining({
        eventType: 'paylink.payment.status-changed.v1',
        aggregateType: 'Payment',
        aggregateId: '51',
        payload: expect.objectContaining({
          paymentId: 51,
          newStatus: 'Completed',
        }),
      }),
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

  it('records a rejected sixth attempt and temporarily blocks the account', async () => {
    paymentCount.mockResolvedValue(5);

    await expect(
      service.createPayment(customer, createInput()),
    ).resolves.toMatchObject({
      status: 'Rejected',
      rejectionReason: expect.stringContaining('More than 5 payment attempts'),
    });

    expect(paymentCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'Initiated',
          rejectionReason: expect.stringContaining(
            'More than 5 payment attempts',
          ),
        }),
      }),
    );
    expect(transaction.account.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { temporarilyBlockedUntil: expect.any(Date) },
      }),
    );
    expect(transaction.auditRecord.create).toHaveBeenCalled();
    expect(idempotencyCreate).toHaveBeenCalled();
    expect(adapterPay).not.toHaveBeenCalled();
    expect(walletHold).not.toHaveBeenCalled();
  });

  it('creates a pending refund request without changing payment or wallet state', async () => {
    rawQuery.mockResolvedValue([{ payment_id: 51 }]);
    transactionPaymentFindFirst.mockResolvedValue(refundablePayment());
    refundRequestCreate.mockResolvedValue(refundRequestRecord());

    await expect(
      service.createRefundRequest(customer, 51, {
        reason: 'Duplicate charge',
      }),
    ).resolves.toEqual(serializedRefundRequest());

    expect(transactionPaymentFindFirst).toHaveBeenCalledWith({
      where: {
        id: 51,
        wallet: { is: { accountId: customer.id } },
      },
      select: {
        id: true,
        status: true,
        createdAt: true,
        totalAmount: true,
      },
    });
    expect(refundRequestCreate).toHaveBeenCalledWith({
      data: {
        paymentId: 51,
        amount: new Prisma.Decimal('352.50'),
        reason: 'Duplicate charge',
        status: 'Pending',
      },
      select: {
        id: true,
        paymentId: true,
        amount: true,
        reason: true,
        status: true,
        createdAt: true,
      },
    });
    expect(paymentUpdate).not.toHaveBeenCalled();
    expect(paymentHistoryCreate).not.toHaveBeenCalled();
    expect(walletHold).not.toHaveBeenCalled();
    expect(walletCapture).not.toHaveBeenCalled();
    expect(walletRelease).not.toHaveBeenCalled();
  });

  it('rejects unauthenticated and non-customer refund access', async () => {
    await expect(
      service.createRefundRequest(null, 51, { reason: 'Refund' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(service.listRefundRequests(null, 51)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    const agent = { ...customer, accountType: AccountType.Agent };
    await expect(
      service.createRefundRequest(agent, 51, { reason: 'Refund' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.listRefundRequests(agent, 51)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(rawQuery).not.toHaveBeenCalled();
    expect(paymentFindFirst).not.toHaveBeenCalled();
  });

  it('hides missing and other-customer payments when creating refund requests', async () => {
    rawQuery.mockResolvedValueOnce([]);
    await expect(
      service.createRefundRequest(customer, 51, { reason: 'Refund' }),
    ).rejects.toBeInstanceOf(NotFoundException);

    rawQuery.mockResolvedValueOnce([{ payment_id: 51 }]);
    transactionPaymentFindFirst.mockResolvedValueOnce(null);
    await expect(
      service.createRefundRequest(customer, 51, { reason: 'Refund' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(refundRequestCreate).not.toHaveBeenCalled();
  });

  it('rejects refund requests for payments that are not completed', async () => {
    rawQuery.mockResolvedValue([{ payment_id: 51 }]);
    transactionPaymentFindFirst.mockResolvedValue({
      ...refundablePayment(),
      status: 'SentToBiller',
    });

    await expect(
      service.createRefundRequest(customer, 51, { reason: 'Refund' }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(refundRequestCreate).not.toHaveBeenCalled();
  });

  it('rejects refund requests for payments older than 30 days', async () => {
    rawQuery.mockResolvedValue([{ payment_id: 51 }]);
    transactionPaymentFindFirst.mockResolvedValue({
      ...refundablePayment(),
      createdAt: new Date(Date.now() - 31 * 24 * 60 * 60 * 1000),
    });

    await expect(
      service.createRefundRequest(customer, 51, { reason: 'Refund' }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(refundRequestCreate).not.toHaveBeenCalled();
  });

  it('rejects refund requests for a payment timestamp in the future', async () => {
    rawQuery.mockResolvedValue([{ payment_id: 51 }]);
    transactionPaymentFindFirst.mockResolvedValue({
      ...refundablePayment(),
      createdAt: new Date(Date.now() + 1_000),
    });

    await expect(
      service.createRefundRequest(customer, 51, { reason: 'Refund' }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(refundRequestCreate).not.toHaveBeenCalled();
    expect(walletCapture).not.toHaveBeenCalled();
    expect(walletRelease).not.toHaveBeenCalled();
  });

  it('rejects a second refund request for the same payment', async () => {
    rawQuery.mockResolvedValue([{ payment_id: 51 }]);
    refundRequestFindUnique.mockResolvedValue({ id: 62 });

    await expect(
      service.createRefundRequest(customer, 51, { reason: 'Refund' }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(refundRequestCreate).not.toHaveBeenCalled();
  });

  it('maps a concurrent refund-request unique-key collision to conflict', async () => {
    rawQuery.mockResolvedValue([{ payment_id: 51 }]);
    refundRequestCreate.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed.', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );

    await expect(
      service.createRefundRequest(customer, 51, { reason: 'Refund' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('applies a valid TopUpNet success callback and captures once', async () => {
    configureTopUpPayment();
    const callback = topUpCallback('success', 'event-success');
    const rawBody = Buffer.from(JSON.stringify(callback));

    await expect(
      service.processTopUpNetCallback(callback, rawBody),
    ).resolves.toMatchObject({ duplicate: false, outcome: 'applied' });

    expect(currentPaymentStatus).toBe('Completed');
    expect(walletCapture).toHaveBeenCalledTimes(1);
    expect(walletCapture).toHaveBeenCalledWith(
      transaction,
      51,
      9,
      new Prisma.Decimal('352.50'),
    );
    expect(walletRelease).not.toHaveBeenCalled();
    expect(callbackCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          externalEventId: 'event-success',
          providerReference: 'TOPUP-PAY-51',
          callbackStatus: 'success',
          processingOutcome: 'Applied',
        }),
      }),
    );
    expect(paymentHistoryCreate).toHaveBeenLastCalledWith({
      data: expect.objectContaining({
        oldStatus: 'SentToBiller',
        newStatus: 'Completed',
        changedAt: expect.any(Date),
      }),
    });
  });

  it('applies a valid TopUpNet failure callback and releases once', async () => {
    configureTopUpPayment();
    const callback = topUpCallback('failed', 'event-failed');

    await service.processTopUpNetCallback(
      callback,
      Buffer.from(JSON.stringify(callback)),
    );

    expect(currentPaymentStatus).toBe('Refunded');
    expect(paymentHistoryCreate).toHaveBeenLastCalledWith({
      data: expect.objectContaining({
        oldStatus: 'Failed',
        newStatus: 'Refunded',
      }),
    });
    expect(walletRelease).toHaveBeenCalledTimes(1);
    expect(walletCapture).not.toHaveBeenCalled();
  });

  it('deduplicates callback event IDs without repeating wallet operations', async () => {
    configureTopUpPayment();
    const callback = topUpCallback('success', 'event-duplicate');
    const rawBody = Buffer.from(JSON.stringify(callback));

    await service.processTopUpNetCallback(callback, rawBody);
    await expect(
      service.processTopUpNetCallback(callback, rawBody),
    ).resolves.toMatchObject({ duplicate: true });

    expect(walletCapture).toHaveBeenCalledTimes(1);
    expect(paymentHistoryCreate).toHaveBeenCalledTimes(1);
  });

  it('rejects callback event ID reuse with a different payload', async () => {
    configureTopUpPayment();
    const first = topUpCallback('success', 'event-conflict');
    await service.processTopUpNetCallback(
      first,
      Buffer.from(JSON.stringify(first)),
    );
    const conflicting = topUpCallback('failed', 'event-conflict');

    await expect(
      service.processTopUpNetCallback(
        conflicting,
        Buffer.from(JSON.stringify(conflicting)),
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(walletCapture).toHaveBeenCalledTimes(1);
    expect(walletRelease).not.toHaveBeenCalled();
  });

  it('rejects invalid callback status before database or wallet operations', async () => {
    configureTopUpPayment();
    const callback = {
      ...topUpCallback('success', 'event-invalid-status'),
      status: 'processing',
    };

    await expect(
      service.processTopUpNetCallback(
        callback,
        Buffer.from(JSON.stringify(callback)),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(callbackCreate).not.toHaveBeenCalled();
    expect(walletCapture).not.toHaveBeenCalled();
    expect(walletRelease).not.toHaveBeenCalled();
  });

  it('persists and rejects a callback for an unknown payment reference', async () => {
    configureTopUpPayment();
    rawQuery.mockResolvedValue([]);
    const callback = {
      eventId: 'event-unknown',
      reference: 'TOPUP-PAY-999',
      status: 'success',
    };

    await expect(
      service.processTopUpNetCallback(
        callback,
        Buffer.from(JSON.stringify(callback)),
      ),
    ).resolves.toMatchObject({ outcome: 'unknown_reference' });
    expect(callbackCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          paymentId: null,
          processingOutcome: 'UnknownReference',
        }),
      }),
    );
    expect(walletCapture).not.toHaveBeenCalled();
    expect(walletRelease).not.toHaveBeenCalled();
  });

  it('rejects a provider-reference mismatch without changing payment or wallet', async () => {
    configureTopUpPayment();
    currentBillerReference = 'TOPUP-PAY-52';
    const callback = topUpCallback('success', 'event-mismatch');

    await expect(
      service.processTopUpNetCallback(
        callback,
        Buffer.from(JSON.stringify(callback)),
      ),
    ).resolves.toMatchObject({ outcome: 'rejected' });
    expect(currentPaymentStatus).toBe('SentToBiller');
    expect(walletCapture).not.toHaveBeenCalled();
    expect(walletRelease).not.toHaveBeenCalled();
  });

  it('ignores callbacks received after a terminal payment state', async () => {
    configureTopUpPayment('Completed');
    const callback = topUpCallback('failed', 'event-after-terminal');

    await expect(
      service.processTopUpNetCallback(
        callback,
        Buffer.from(JSON.stringify(callback)),
      ),
    ).resolves.toMatchObject({ outcome: 'ignored_terminal' });
    expect(currentPaymentStatus).toBe('Completed');
    expect(walletCapture).not.toHaveBeenCalled();
    expect(walletRelease).not.toHaveBeenCalled();
  });

  it('keeps funds held for a pending callback', async () => {
    configureTopUpPayment('Unknown');
    const callback = topUpCallback('pending', 'event-pending');

    await service.processTopUpNetCallback(
      callback,
      Buffer.from(JSON.stringify(callback)),
    );

    expect(currentPaymentStatus).toBe('SentToBiller');
    expect(walletCapture).not.toHaveBeenCalled();
    expect(walletRelease).not.toHaveBeenCalled();
  });

  it('rolls back callback receipt and payment transition when capture fails', async () => {
    configureTopUpPayment();
    walletCapture.mockRejectedValue(new Error('database operation failed'));
    const callback = topUpCallback('success', 'event-rollback');

    await expect(
      service.processTopUpNetCallback(
        callback,
        Buffer.from(JSON.stringify(callback)),
      ),
    ).rejects.toThrow('database operation failed');
    expect(currentPaymentStatus).toBe('SentToBiller');
    expect(callbackRecords.has('event-rollback')).toBe(false);
  });

  it('lists safe refund request fields for an owned payment', async () => {
    paymentFindFirst.mockResolvedValue({ id: 51 });
    refundRequestFindMany.mockResolvedValue([
      {
        ...refundRequestRecord(),
        supportAccountId: 99,
        internalNote: 'must not be exposed',
      },
    ]);

    await expect(service.listRefundRequests(customer, 51)).resolves.toEqual([
      serializedRefundRequest(),
    ]);
    expect(paymentFindFirst).toHaveBeenCalledWith({
      where: {
        id: 51,
        wallet: { is: { accountId: customer.id } },
      },
      select: { id: true },
    });
    expect(refundRequestFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { paymentId: 51 } }),
    );
  });

  it('does not list refund requests for another customer payment', async () => {
    paymentFindFirst.mockResolvedValue(null);

    await expect(
      service.listRefundRequests(customer, 51),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(refundRequestFindMany).not.toHaveBeenCalled();
  });

  it('requires customerAccountId for agent payment creation', async () => {
    await expect(
      service.createPayment(
        { ...customer, accountType: AccountType.Agent },
        createInput(),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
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
    walletHold.mockRejectedValue(
      new BadRequestException('Insufficient funds.'),
    );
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
    ).resolves.toMatchObject({ status: 'Refunded' });
    expect(walletRelease).toHaveBeenCalledWith(
      transaction,
      51,
      9,
      new Prisma.Decimal('352.50'),
    );
    expect(walletCapture).not.toHaveBeenCalled();
  });

  it('keeps funds held when the adapter accepts an asynchronous payment', async () => {
    const now = Date.now();
    adapterPay.mockResolvedValue({ status: 'Accepted' });
    await expect(
      service.createPayment(customer, createInput()),
    ).resolves.toMatchObject({ status: 'SentToBiller' });
    expect(walletCapture).not.toHaveBeenCalled();
    expect(walletRelease).not.toHaveBeenCalled();
    expect(dispatchRecord?.state).toBe('AwaitingStatus');
    if (!dispatchRecord) {
      throw new Error('Expected the payment dispatch record to exist.');
    }
    expect(dispatchRecord.nextAttemptAt.getTime() - now).toBeGreaterThan(
      55_000,
    );
    expect(dispatchRecord.nextAttemptAt.getTime() - now).toBeLessThan(65_000);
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

  it('resumes an unsubmitted durable dispatch after restart', async () => {
    currentPaymentStatus = 'FundsHeld';
    currentProviderName = 'ElectroCo';
    dispatchRecord = {
      id: 1,
      paymentId: 51,
      providerName: 'ElectroCo',
      encryptedRequest: encryptPaymentDispatchRequest(
        { accountNumber: '123' },
        51,
        'ElectroCo',
      ),
      state: 'Pending',
      submissionAttempts: 0,
      statusCheckAttempts: 0,
      nextAttemptAt: new Date(Date.now() - 1_000),
      leaseExpiresAt: null,
      leaseToken: null,
      lastError: null,
    };

    await service.runRecoverySweep();

    expect(adapterPay).toHaveBeenCalledWith({
      fields: { accountNumber: '123' },
      reference: 'PAY-51',
      amount: '350.00',
      signal: expect.any(AbortSignal),
    });
    expect(currentPaymentStatus).toBe('Completed');
    expect(walletCapture).toHaveBeenCalledTimes(1);
    expect(dispatchRecord.state).toBe('Completed');
  });

  it('renews a long-running provider lease and prevents a competing sweep from claiming it', async () => {
    jest.useFakeTimers();
    try {
      const request = deferred<{ status: 'Completed' }>();
      let markStarted: () => void = () => undefined;
      const started = new Promise<void>((resolve) => {
        markStarted = resolve;
      });
      adapterPay.mockImplementation(async () => {
        markStarted();
        return request.promise;
      });

      const paymentPromise = service.createPayment(customer, createInput());
      await started;
      const token = dispatchRecord?.leaseToken;
      const firstExpiry = dispatchRecord?.leaseExpiresAt?.getTime();

      await jest.advanceTimersByTimeAsync(75_000);
      expect(dispatchRecord?.leaseToken).toBe(token);
      expect(dispatchRecord?.leaseExpiresAt?.getTime()).toBeGreaterThan(
        firstExpiry ?? 0,
      );
      expect(dispatchRecord?.leaseExpiresAt?.getTime()).toBeGreaterThan(
        Date.now(),
      );

      await service.runRecoverySweep();
      expect(adapterPay).toHaveBeenCalledTimes(1);
      expect(adapterStatus).not.toHaveBeenCalled();

      request.resolve({ status: 'Completed' });
      await expect(paymentPromise).resolves.toMatchObject({
        status: 'Completed',
      });
    } finally {
      jest.useRealTimers();
    }
  });

  it('does not apply an expired worker response even when no replacement has claimed the dispatch', async () => {
    const request = deferred<{ status: 'Completed' }>();
    let markStarted: () => void = () => undefined;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    adapterPay.mockImplementation(async () => {
      markStarted();
      return request.promise;
    });

    const paymentPromise = service.createPayment(customer, createInput());
    await started;
    if (!dispatchRecord) {
      throw new Error('Expected the payment dispatch record to exist.');
    }
    dispatchRecord.leaseExpiresAt = new Date(Date.now() - 1_000);

    request.resolve({ status: 'Completed' });
    await expect(paymentPromise).resolves.toMatchObject({
      status: 'SentToBiller',
    });
    expect(walletCapture).not.toHaveBeenCalled();
    expect(walletRelease).not.toHaveBeenCalled();
    expect(currentPaymentStatus).toBe('SentToBiller');
  });

  it('fences a late provider response after another worker resolves the expired dispatch', async () => {
    const request = deferred<{ status: 'Failed' }>();
    let markStarted: () => void = () => undefined;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    adapterPay.mockImplementation(async () => {
      markStarted();
      return request.promise;
    });
    adapterStatus.mockResolvedValue({ status: 'Completed' });

    const paymentPromise = service.createPayment(customer, createInput());
    await started;
    if (!dispatchRecord) {
      throw new Error('Expected the payment dispatch record to exist.');
    }
    dispatchRecord.leaseExpiresAt = new Date(Date.now() - 1_000);

    await service.runRecoverySweep();
    expect(currentPaymentStatus).toBe('Completed');
    expect(walletCapture).toHaveBeenCalledTimes(1);

    request.resolve({ status: 'Failed' });
    await expect(paymentPromise).resolves.toMatchObject({
      status: 'Completed',
    });
    expect(currentPaymentStatus).toBe('Completed');
    expect(walletCapture).toHaveBeenCalledTimes(1);
    expect(walletRelease).not.toHaveBeenCalled();
    expect(dispatchRecord.state).toBe('Completed');
    expect(dispatchRecord.leaseToken).toBeNull();
  });

  it('queries provider status after an expired dispatch lease and does not treat NotFound as failure', async () => {
    configureTopUpPayment();
    dispatchRecord = {
      ...dispatchRecord!,
      state: 'Dispatching',
      leaseExpiresAt: new Date(Date.now() - 1_000),
    };
    adapterStatus.mockResolvedValue({ status: 'NotFound' });
    const now = Date.now();

    await service.runRecoverySweep();

    expect(adapterStatus).toHaveBeenCalledWith({
      reference: 'PAY-51',
      signal: expect.any(AbortSignal),
    });
    expect(adapterPay).not.toHaveBeenCalled();
    expect(currentPaymentStatus).toBe('Unknown');
    expect(dispatchRecord.state).toBe('AwaitingStatus');
    expect(dispatchRecord.statusCheckAttempts).toBe(1);
    expect(dispatchRecord.nextAttemptAt.getTime() - now).toBeGreaterThan(
      4 * 60_000,
    );
    expect(dispatchRecord.nextAttemptAt.getTime() - now).toBeLessThan(
      6 * 60_000,
    );
    expect(walletCapture).not.toHaveBeenCalled();
    expect(walletRelease).not.toHaveBeenCalled();
  });

  it('re-queries after five and fifteen minutes, then stops with funds held', async () => {
    configureTopUpPayment('Unknown');
    dispatchRecord = {
      ...dispatchRecord!,
      state: 'AwaitingStatus',
      statusCheckAttempts: 1,
      nextAttemptAt: new Date(Date.now() - 1_000),
    };
    adapterStatus.mockResolvedValue({ status: 'Indeterminate' });
    const beforeSecondCheck = Date.now();

    await service.runRecoverySweep();

    expect(dispatchRecord.statusCheckAttempts).toBe(2);
    expect(dispatchRecord.state).toBe('AwaitingStatus');
    expect(
      dispatchRecord.nextAttemptAt.getTime() - beforeSecondCheck,
    ).toBeGreaterThan(14 * 60_000);
    expect(
      dispatchRecord.nextAttemptAt.getTime() - beforeSecondCheck,
    ).toBeLessThan(16 * 60_000);

    dispatchRecord = {
      ...dispatchRecord,
      nextAttemptAt: new Date(Date.now() - 1_000),
    };
    await service.runRecoverySweep();

    expect(dispatchRecord.statusCheckAttempts).toBe(3);
    expect(dispatchRecord.state).toBe('Exhausted');
    expect(currentPaymentStatus).toBe('Unknown');
    expect(walletCapture).not.toHaveBeenCalled();
    expect(walletRelease).not.toHaveBeenCalled();
  });

  it('retries NotFound only when the adapter explicitly confirms same-reference idempotency', async () => {
    configureTopUpPayment();
    dispatchRecord = {
      ...dispatchRecord!,
      state: 'Dispatching',
      encryptedRequest: encryptPaymentDispatchRequest(
        { phoneNumber: '+201012345678' },
        51,
        'TopUpNet',
      ),
      leaseExpiresAt: new Date(Date.now() - 1_000),
    };
    adapterReplaySafe = true;
    adapterStatus.mockResolvedValue({ status: 'NotFound' });
    adapterPay.mockResolvedValue({
      status: 'Accepted',
      billerReference: 'TOPUP-PAY-51',
    });

    await service.runRecoverySweep();

    expect(adapterStatus).toHaveBeenCalledWith({
      reference: 'PAY-51',
      signal: expect.any(AbortSignal),
    });
    expect(adapterPay).toHaveBeenCalledWith({
      fields: { phoneNumber: '+201012345678' },
      reference: 'PAY-51',
      amount: '350.00',
      signal: expect.any(AbortSignal),
    });
    expect(dispatchRecord.submissionAttempts).toBe(2);
    expect(currentPaymentStatus).toBe('SentToBiller');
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

  it('accepts a payment exactly at the 30-day refund eligibility boundary', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-12T12:00:00.000Z'));
    rawQuery.mockResolvedValue([{ payment_id: 51 }]);
    transactionPaymentFindFirst.mockResolvedValue({
      ...refundablePayment(),
      createdAt: new Date('2026-11-12T12:00:00.000Z'),
    });

    try {
      await expect(
        service.createRefundRequest(customer, 51, { reason: 'Refund' }),
      ).resolves.toMatchObject({ status: 'Pending' });
    } finally {
      jest.useRealTimers();
    }

    expect(refundRequestCreate).toHaveBeenCalledTimes(1);
    expect(paymentUpdate).not.toHaveBeenCalled();
    expect(walletCapture).not.toHaveBeenCalled();
    expect(walletRelease).not.toHaveBeenCalled();
  });

  it('expires an idempotency record at its 24-hour boundary and treats the key as new', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-12T12:00:00.000Z'));
    idempotencyFindUnique.mockResolvedValue({
      id: 2,
      expiresAt: new Date('2026-12-12T12:00:00.000Z'),
      requestFingerprint: billInquiryRecord().inputFingerprint,
      payment: {
        ...paymentRecord(),
        status: 'Completed',
        billInquiryId: 83,
      },
    });

    try {
      await expect(
        service.createPayment(customer, createInput()),
      ).resolves.toMatchObject({ status: 'Completed' });
    } finally {
      jest.useRealTimers();
    }

    expect(idempotencyDelete).toHaveBeenCalledWith({ where: { id: 2 } });
    expect(paymentCreate).toHaveBeenCalledTimes(1);
    expect(adapterPay).toHaveBeenCalledTimes(1);
  });

  function configureTopUpPayment(status = 'SentToBiller'): void {
    currentPaymentStatus = status;
    currentBillerReference = 'TOPUP-PAY-51';
    currentProviderName = 'TopUpNet';
    dispatchRecord = {
      id: 1,
      paymentId: 51,
      providerName: 'TopUpNet',
      encryptedRequest: 'unused',
      state: 'AwaitingStatus',
      submissionAttempts: 1,
      statusCheckAttempts: 0,
      nextAttemptAt: new Date(Date.now() + 60_000),
      leaseExpiresAt: null,
      leaseToken: null,
      lastError: null,
    };
  }
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

function topUpCallback(
  status: 'success' | 'failed' | 'pending',
  eventId: string,
) {
  return {
    eventId,
    reference: 'TOPUP-PAY-51',
    status,
  };
}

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

function paymentRecord(
  overrides: Partial<{
    status: string;
    billerReference: string | null;
  }> = {},
) {
  return {
    id: 51,
    serviceId: 7,
    billAmount: new Prisma.Decimal('350.00'),
    serviceFee: new Prisma.Decimal('2.50'),
    totalAmount: new Prisma.Decimal('352.50'),
    status: overrides.status ?? 'Completed',
    billerReference:
      overrides.billerReference === undefined
        ? 'provider-ref'
        : overrides.billerReference,
    createdAt: new Date('2026-12-11T18:00:00.000Z'),
  };
}

function refundablePayment() {
  return {
    id: 51,
    status: 'Completed',
    createdAt: new Date('2026-12-01T00:00:00.000Z'),
    totalAmount: new Prisma.Decimal('352.50'),
  };
}

function refundRequestRecord() {
  return {
    id: 62,
    paymentId: 51,
    amount: new Prisma.Decimal('352.50'),
    reason: 'Duplicate charge',
    status: 'Pending',
    createdAt: new Date('2026-12-11T19:00:00.000Z'),
  };
}

function serializedRefundRequest() {
  return {
    id: 62,
    paymentId: 51,
    amount: '352.50',
    reason: 'Duplicate charge',
    status: 'Pending',
    createdAt: new Date('2026-12-11T19:00:00.000Z'),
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
