import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { jest } from '@jest/globals';
import { Prisma } from '../../generated/prisma/client';
import { FeeType } from '../../generated/prisma/enums';
import type { AuthenticatedAccount } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { FeeRulesService } from './fee-rules.service';

type AsyncMock = jest.Mock<(...args: unknown[]) => Promise<unknown>>;

interface FeeRuleTransaction {
  feeRule: {
    create: AsyncMock;
    update: AsyncMock;
    findUnique: AsyncMock;
    delete: AsyncMock;
  };
  service: { findUnique: AsyncMock };
  auditRecord: { create: AsyncMock };
}

type TransactionOperation = (
  transaction: FeeRuleTransaction,
) => Promise<unknown>;
type TransactionMock = jest.Mock<
  (operation: TransactionOperation) => Promise<unknown>
>;

describe('FeeRulesService', () => {
  let findMany: AsyncMock;
  let transaction: FeeRuleTransaction;
  let transactionRunner: TransactionMock;
  let service: FeeRulesService;

  const admin = { id: 4, accountType: 'Admin' } as AuthenticatedAccount;
  const nonAdmin = { id: 5, accountType: 'Customer' } as AuthenticatedAccount;

  beforeEach(() => {
    findMany = jest.fn<(...args: unknown[]) => Promise<unknown>>();
    transaction = {
      feeRule: {
        create: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
        update: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
        findUnique: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
        delete: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
      },
      service: {
        findUnique: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
      },
      auditRecord: {
        create: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
      },
    };
    transaction.service.findUnique.mockResolvedValue({ id: 7 });
    transactionRunner = jest
      .fn<(operation: TransactionOperation) => Promise<unknown>>()
      .mockImplementation((operation) => operation(transaction));
    service = new FeeRulesService({
      feeRule: { findMany },
      $transaction: transactionRunner,
    } as unknown as PrismaService);
  });

  it('lists the fee rules', async () => {
    const rules = [
      {
        id: 10,
        serviceId: 7,
        feeType: FeeType.Fixed,
        feeValue: new Prisma.Decimal('2.50'),
        minFee: null,
        tierThreshold: null,
        tierHighValue: null,
      },
    ];
    findMany.mockResolvedValue(rules);

    await expect(service.listFeeRules(admin)).resolves.toEqual(rules);
    expect(findMany).toHaveBeenCalled();
  });

  it('rejects non-admin access to fee-rule list, update, and delete operations', async () => {
    await expect(service.listFeeRules(nonAdmin)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(
      service.updateFeeRule(nonAdmin, 10, {
        feeValue: new Prisma.Decimal('2.50'),
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.deleteFeeRule(nonAdmin, 10)).rejects.toBeInstanceOf(
      ForbiddenException,
    );

    expect(findMany).not.toHaveBeenCalled();
    expect(transactionRunner).not.toHaveBeenCalled();
  });

  it('creates a fee rule with all configured values and writes an AuditRecord', async () => {
    const input = {
      serviceId: 7,
      feeType: FeeType.Tiered,
      feeValue: new Prisma.Decimal('2.00'),
      minFee: new Prisma.Decimal('1.00'),
      tierThreshold: new Prisma.Decimal('200.00'),
      tierHighValue: new Prisma.Decimal('4.00'),
    };
    const createdRule = { id: 10, ...input };
    transaction.feeRule.create.mockResolvedValue(createdRule);
    transaction.auditRecord.create.mockResolvedValue({ id: 20 });

    await expect(service.createFeeRule(admin, input)).resolves.toEqual(
      createdRule,
    );
    expect(transactionRunner).toHaveBeenCalledTimes(1);
    expect(transaction.feeRule.create).toHaveBeenCalledWith({
      data: input,
    });
    expect(transaction.auditRecord.create).toHaveBeenCalled();
  });

  it('rejects creation when the referenced service does not exist', async () => {
    transaction.service.findUnique.mockResolvedValue(null);

    await expect(
      service.createFeeRule(admin, {
        serviceId: 99,
        feeType: FeeType.Fixed,
        feeValue: new Prisma.Decimal('2.50'),
      }),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(transaction.feeRule.create).not.toHaveBeenCalled();
    expect(transaction.auditRecord.create).not.toHaveBeenCalled();
  });

  it('converts a service foreign-key race into NotFoundException', async () => {
    transaction.feeRule.create.mockRejectedValue(
      Object.assign(new Error('Foreign key constraint'), { code: 'P2003' }),
    );

    await expect(
      service.createFeeRule(admin, {
        serviceId: 7,
        feeType: FeeType.Fixed,
        feeValue: new Prisma.Decimal('2.50'),
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rejects create requests from non-admin actors', async () => {
    await expect(
      service.createFeeRule(nonAdmin, {
        serviceId: 7,
        feeType: FeeType.Fixed,
        feeValue: new Prisma.Decimal('2.50'),
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects a Tiered rule without a threshold and high-tier value', async () => {
    await expect(
      service.createFeeRule(admin, {
        serviceId: 7,
        feeType: FeeType.Tiered,
        feeValue: new Prisma.Decimal('2.00'),
        tierThreshold: null,
        tierHighValue: null,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a negative feeValue', async () => {
    await expect(
      service.createFeeRule(admin, {
        serviceId: 7,
        feeType: FeeType.Fixed,
        feeValue: new Prisma.Decimal('-1.00'),
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('updates fee rule values and writes an AuditRecord', async () => {
    const input = {
      feeType: FeeType.Fixed,
      feeValue: new Prisma.Decimal('2.50'),
      minFee: new Prisma.Decimal('1.00'),
      tierThreshold: null,
      tierHighValue: null,
    };
    const updatedRule = { id: 10, serviceId: 7, ...input };
    transaction.feeRule.update.mockResolvedValue(updatedRule);
    transaction.auditRecord.create.mockResolvedValue({ id: 20 });

    await expect(service.updateFeeRule(admin, 10, input)).resolves.toEqual(
      updatedRule,
    );
    expect(transaction.feeRule.update).toHaveBeenCalledWith({
      where: { id: 10 },
      data: input,
    });
    expect(transaction.auditRecord.create).toHaveBeenCalled();
  });

  it('throws NotFoundException when updating a missing fee rule', async () => {
    transaction.feeRule.update.mockRejectedValue(
      Object.assign(new Error('Record not found'), { code: 'P2025' }),
    );

    await expect(
      service.updateFeeRule(admin, 99, {
        feeValue: new Prisma.Decimal('2.50'),
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rejects an updated rule whose persisted fee value is negative', async () => {
    transaction.feeRule.update.mockResolvedValue({
      id: 10,
      feeType: FeeType.Fixed,
      feeValue: new Prisma.Decimal('-0.01'),
    });

    await expect(
      service.updateFeeRule(admin, 10, {
        feeValue: new Prisma.Decimal('1.00'),
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(transaction.auditRecord.create).not.toHaveBeenCalled();
  });

  it('rejects an update that leaves a tiered rule without both tier values', async () => {
    transaction.feeRule.update.mockResolvedValue({
      id: 10,
      feeType: FeeType.Tiered,
      feeValue: new Prisma.Decimal('2.00'),
      tierThreshold: null,
      tierHighValue: new Prisma.Decimal('4.00'),
    });

    await expect(
      service.updateFeeRule(admin, 10, {
        feeType: FeeType.Tiered,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(transaction.auditRecord.create).not.toHaveBeenCalled();
  });

  it('deletes a fee rule and writes an AuditRecord', async () => {
    const deletedRule = {
      id: 10,
      serviceId: 7,
      feeType: FeeType.Fixed,
      feeValue: new Prisma.Decimal('2.50'),
      minFee: null,
      tierThreshold: null,
      tierHighValue: null,
    };
    transaction.feeRule.findUnique.mockResolvedValue({
      serviceId: deletedRule.serviceId,
      feeType: deletedRule.feeType,
      feeValue: deletedRule.feeValue,
      minFee: deletedRule.minFee,
      tierThreshold: deletedRule.tierThreshold,
      tierHighValue: deletedRule.tierHighValue,
    });
    transaction.feeRule.delete.mockResolvedValue(deletedRule);
    transaction.auditRecord.create.mockResolvedValue({ id: 20 });

    await expect(service.deleteFeeRule(admin, 10)).resolves.toEqual(
      deletedRule,
    );
    expect(transaction.feeRule.findUnique).toHaveBeenCalledWith({
      where: { id: 10 },
      select: {
        serviceId: true,
        feeType: true,
        feeValue: true,
        minFee: true,
        tierThreshold: true,
        tierHighValue: true,
      },
    });
    expect(transaction.feeRule.delete).toHaveBeenCalledWith({
      where: { id: 10 },
    });
    expect(transaction.auditRecord.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: 'FEE_RULE_DELETED',
        entityId: 10,
        details: {
          serviceId: 7,
          feeType: FeeType.Fixed,
          feeValue: '2.5',
          minFee: null,
          tierThreshold: null,
          tierHighValue: null,
        },
      }),
    });
  });

  it('throws NotFoundException when deleting a missing fee rule', async () => {
    transaction.feeRule.findUnique.mockResolvedValue(null);

    await expect(service.deleteFeeRule(admin, 99)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(transaction.feeRule.delete).not.toHaveBeenCalled();
    expect(transaction.auditRecord.create).not.toHaveBeenCalled();
  });

  it('converts a concurrent delete race into NotFoundException', async () => {
    transaction.feeRule.findUnique.mockResolvedValue({
      serviceId: 7,
      feeType: FeeType.Fixed,
      feeValue: new Prisma.Decimal('2.50'),
      minFee: null,
      tierThreshold: null,
      tierHighValue: null,
    });
    transaction.feeRule.delete.mockRejectedValue(
      Object.assign(new Error('Record not found'), { code: 'P2025' }),
    );

    await expect(service.deleteFeeRule(admin, 10)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(transaction.auditRecord.create).not.toHaveBeenCalled();
  });
});
