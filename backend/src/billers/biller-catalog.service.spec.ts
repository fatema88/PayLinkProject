import { jest } from '@jest/globals';
import { PrismaService } from '../prisma/prisma.service';
import { BillerCatalogService } from './biller-catalog.service';

describe('BillerCatalogService', () => {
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