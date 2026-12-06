import { jest } from '@jest/globals';
import { PrismaService } from '../prisma/prisma.service';
import type { AuthenticatedAccount } from '../auth/auth.types';
import { BillerCatalogService } from './biller-catalog.service';

describe('BillerCatalogService', () => {
  it('creates a service with required fields and audits the admin action', async () => {
    const createdService = {
      id: 21,
      billerId: 12,
      serviceName: 'Water bills',
      minAmount: { toFixed: () => '5.00' },
      maxAmount: { toFixed: () => '10000.00' },
      status: 'Active',
      inputFields: [
        { fieldName: 'accountNumber', fieldType: 'string', isRequired: true },
      ],
    };
    const createService = jest
      .fn<(...args: unknown[]) => Promise<unknown>>()
      .mockResolvedValue(createdService);
    const createAuditRecord = jest
      .fn<(...args: unknown[]) => Promise<unknown>>()
      .mockResolvedValue({ id: 31 });
    const transaction = {
      service: { create: createService },
      auditRecord: { create: createAuditRecord },
    };
    const transactionRunner = jest
      .fn<
        (operation: (tx: typeof transaction) => Promise<unknown>) =>
          Promise<unknown>
      >()
      .mockImplementation(async (operation) => operation(transaction));
    const service = new BillerCatalogService({
      $transaction: transactionRunner,
    } as unknown as PrismaService);
    const admin = { id: 4, accountType: 'Admin' } as AuthenticatedAccount;

    await expect(
      service.createService(admin, 12, {
        serviceName: 'Water bills',
        minAmount: '5.00',
        maxAmount: '10000.00',
        inputFields: [
          { fieldName: 'accountNumber', fieldType: 'string', isRequired: true },
        ],
      }),
    ).resolves.toEqual({
      id: 21,
      billerId: 12,
      serviceName: 'Water bills',
      minAmount: '5.00',
      maxAmount: '10000.00',
      status: 'Active',
      inputFields: [
        { fieldName: 'accountNumber', fieldType: 'string', isRequired: true },
      ],
    });
    expect(createService).toHaveBeenCalledWith({
      data: {
        billerId: 12,
        serviceName: 'Water bills',
        minAmount: '5.00',
        maxAmount: '10000.00',
        status: 'Active',
        inputFields: {
          create: [
            {
              fieldName: 'accountNumber',
              fieldType: 'string',
              isRequired: true,
            },
          ],
        },
      },
      select: expect.any(Object),
    });
    expect(createAuditRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          actorAccountId: admin.id,
          action: 'SERVICE_CREATED',
          entityId: 21,
        }),
      }),
    );
  });

  it('returns an active service with amount limits and input fields', async () => {
    const findUnique = jest
      .fn<(...args: unknown[]) => Promise<unknown>>()
      .mockResolvedValue({
        id: 7,
        billerId: 1,
        serviceName: 'Electricity',
        status: 'Active',
        minAmount: { toFixed: () => '5.00' },
        maxAmount: { toFixed: () => '10000.00' },
        inputFields: [
          { fieldName: 'meterNumber', fieldType: 'string', isRequired: true },
        ],
      });
    const service = new BillerCatalogService({
      service: { findUnique },
    } as unknown as PrismaService);

    await expect(service.getService(7)).resolves.toEqual({
      id: 7,
      billerId: 1,
      serviceName: 'Electricity',
      minAmount: '5.00',
      maxAmount: '10000.00',
      inputFields: [
        { fieldName: 'meterNumber', fieldType: 'string', isRequired: true },
      ],
    });
    expect(findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 7, status: 'Active' },
      }),
    );
  });

  it('creates a biller for an admin and records the action atomically', async () => {
    const createBiller = jest
      .fn<(...args: unknown[]) => Promise<unknown>>()
      .mockResolvedValue({
      id: 12,
      name: 'AquaCo',
      status: 'Active',
    });
    const createAuditRecord = jest
      .fn<(...args: unknown[]) => Promise<unknown>>()
      .mockResolvedValue({ id: 30 });
    const transaction = {
      biller: { create: createBiller },
      auditRecord: { create: createAuditRecord },
    };
    const transactionRunner = jest
      .fn<
        (operation: (tx: typeof transaction) => Promise<unknown>) =>
          Promise<unknown>
      >()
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
    const findUnique = jest
      .fn<(...args: unknown[]) => Promise<unknown>>()
      .mockResolvedValue({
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
    const findMany = jest
      .fn<(...args: unknown[]) => Promise<unknown>>()
      .mockResolvedValue([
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