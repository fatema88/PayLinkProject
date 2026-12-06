import { jest } from '@jest/globals';
import { PrismaService } from '../prisma/prisma.service';
import type { AuthenticatedAccount } from '../auth/auth.types';
import { BillerCatalogService } from './biller-catalog.service';

describe('BillerCatalogService', () => {
  it('creates a biller for an admin and records the action atomically', async () => {
    const createBiller = jest.fn().mockResolvedValue({
      id: 12,
      name: 'AquaCo',
      status: 'Active',
    });
    const createAuditRecord = jest.fn().mockResolvedValue({ id: 30 });
    const transaction = {
      biller: { create: createBiller },
      auditRecord: { create: createAuditRecord },
    };
    const transactionRunner = jest
      .fn()
      .mockImplementation(
        async (operation: (tx: typeof transaction) => Promise<unknown>) =>
          operation(transaction),
      );
    const service = new BillerCatalogService({
      $transaction: transactionRunner,
    } as unknown as PrismaService);
    const admin = { id: 4, accountType: 'Admin' } as AuthenticatedAccount;

    await expect(service.createBiller(admin, { name: 'AquaCo' })).resolves.toEqual({
      id: 12,
      name: 'AquaCo',
      status: 'Active',
    });
    expect(createBiller).toHaveBeenCalledWith({
      data: { name: 'AquaCo', status: 'Active' },
      select: { id: true, name: true, status: true },
    });
    expect(createAuditRecord).toHaveBeenCalledWith({
      data: {
        actorAccountId: admin.id,
        action: 'BILLER_CREATED',
        entityType: 'Biller',
        entityId: 12,
        reason: 'biller_created',
        details: { name: 'AquaCo', status: 'Active' },
      },
    });
  });

  it('returns an active biller with its active services', async () => {
    const findUnique = jest.fn().mockResolvedValue({
      id: 1,
      name: 'ElectroCo',
      status: 'Active',
      services: [
        {
          id: 7,
          serviceName: 'Electricity',
          minAmount: { toFixed: () => '5.00' },
          maxAmount: { toFixed: () => '10000.00' },
          inputFields: [
            { fieldName: 'meterNumber', fieldType: 'string', isRequired: true },
          ],
        },
      ],
    });
    const service = new BillerCatalogService({
      biller: { findUnique },
    } as unknown as PrismaService);

    await expect(service.getBiller(1)).resolves.toEqual({
      id: 1,
      name: 'ElectroCo',
      services: [
        {
          id: 7,
          serviceName: 'Electricity',
          minAmount: '5.00',
          maxAmount: '10000.00',
          inputFields: [
            { fieldName: 'meterNumber', fieldType: 'string', isRequired: true },
          ],
        },
      ],
    });
    expect(findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 1 },
        select: expect.objectContaining({
          services: expect.objectContaining({ where: { status: 'Active' } }),
        }),
      }),
    );
  });

  it('lists active billers with active services and their required fields', async () => {
    const findMany = jest.fn().mockResolvedValue([
      {
        id: 1,
        name: 'ElectroCo',
        status: 'Active',
        services: [
          {
            id: 7,
            serviceName: 'Electricity',
            minAmount: { toFixed: () => '5.00' },
            maxAmount: { toFixed: () => '10000.00' },
            status: 'Active',
            inputFields: [
              {
                fieldName: 'meterNumber',
                fieldType: 'string',
                isRequired: true,
              },
            ],
          },
        ],
      },
    ]);
    const service = new BillerCatalogService({
      biller: { findMany },
    } as unknown as PrismaService);

    await expect(service.listActive()).resolves.toEqual([
      {
        id: 1,
        name: 'ElectroCo',
        services: [
          {
            id: 7,
            serviceName: 'Electricity',
            minAmount: '5.00',
            maxAmount: '10000.00',
            inputFields: [
              {
                fieldName: 'meterNumber',
                fieldType: 'string',
                isRequired: true,
              },
            ],
          },
        ],
      },
    ]);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          status: 'Active',
          services: { some: { status: 'Active' } },
        },
      }),
    );
  });
});