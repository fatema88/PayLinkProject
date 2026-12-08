import { jest } from '@jest/globals';
import { PrismaService } from '../prisma/prisma.service';
import type { AuthenticatedAccount } from '../auth/auth.types';
import { BillerCatalogService } from './biller-catalog.service';

describe('BillerCatalogService', () => {
  it('lists active services only for an active biller', async () => {
    const findMany = jest
      .fn<(...args: unknown[]) => Promise<unknown>>()
      .mockResolvedValue([
        {
          id: 7,
          billerId: 1,
          serviceName: 'Electricity',
          minAmount: { toFixed: () => '5.00' },
          maxAmount: { toFixed: () => '10000.00' },
          status: 'Active',
          inputFields: [],
        },
      ]);
    const service = new BillerCatalogService({
      service: { findMany },
    } as unknown as PrismaService);

    await expect(service.listBillerServices(1)).resolves.toEqual([
      {
        id: 7,
        billerId: 1,
        serviceName: 'Electricity',
        minAmount: '5.00',
        maxAmount: '10000.00',
        status: 'Active',
        inputFields: [],
      },
    ]);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          billerId: 1,
          status: 'Active',
          biller: { status: 'Active' },
        },
      }),
    );
  });

  it('updates biller metadata and audits the admin action', async () => {
    const updatedBiller = { id: 12, name: 'AquaCo Egypt', status: 'Active' };
    const updateBiller = jest
      .fn<(...args: unknown[]) => Promise<unknown>>()
      .mockResolvedValue(updatedBiller);
    const createAuditRecord = jest
      .fn<(...args: unknown[]) => Promise<unknown>>()
      .mockResolvedValue({ id: 32 });
    const transaction = {
      biller: { update: updateBiller },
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
      service.updateBiller(admin, 12, { name: 'AquaCo Egypt' }),
    ).resolves.toEqual(updatedBiller);
    expect(updateBiller).toHaveBeenCalledWith({
      where: { id: 12 },
      data: { name: 'AquaCo Egypt' },
      select: { id: true, name: true, status: true },
    });
    expect(createAuditRecord).toHaveBeenCalled();
  });

  it('updates service data and audits the admin action', async () => {
    const updatedService = {
      id: 21,
      billerId: 12,
      serviceName: 'Water service',
      minAmount: { toFixed: () => '5.00' },
      maxAmount: { toFixed: () => '10000.00' },
      status: 'Active',
      inputFields: [],
    };
    const updateService = jest
      .fn<(...args: unknown[]) => Promise<unknown>>()
      .mockResolvedValue(updatedService);
    const createAuditRecord = jest
      .fn<(...args: unknown[]) => Promise<unknown>>()
      .mockResolvedValue({ id: 33 });
    const transaction = {
      service: { update: updateService },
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
      service.updateService(admin, 21, { serviceName: 'Water service' }),
    ).resolves.toMatchObject({
      id: 21,
      serviceName: 'Water service',
      minAmount: '5.00',
      maxAmount: '10000.00',
      status: 'Active',
    });
    expect(updateService).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 21 },
        data: { serviceName: 'Water service' },
      }),
    );
    expect(createAuditRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          details: { serviceName: 'Water service' },
        }),
      }),
    );
  });

  it('disables a service instead of deleting its historical record', async () => {
    const updateService = jest
      .fn<(...args: unknown[]) => Promise<unknown>>()
      .mockResolvedValue({
        id: 21,
        billerId: 12,
        serviceName: 'Water service',
        minAmount: { toFixed: () => '5.00' },
        maxAmount: { toFixed: () => '10000.00' },
        status: 'Inactive',
        inputFields: [],
      });
    const createAuditRecord = jest
      .fn<(...args: unknown[]) => Promise<unknown>>()
      .mockResolvedValue({ id: 34 });
    const transaction = {
      service: { update: updateService },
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

    await expect(service.disableService(admin, 21)).resolves.toMatchObject({
      id: 21,
      status: 'Inactive',
    });
    expect(updateService).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 21 },
        data: { status: 'Inactive' },
      }),
    );
    expect(createAuditRecord).toHaveBeenCalled();
  });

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