import { NotFoundException } from '@nestjs/common';
import { jest } from '@jest/globals';
import { Prisma } from '../../generated/prisma/client';
import { FeeType } from '../../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { FeeCalculatorService } from './fee-calculator.service';

type AsyncMock = jest.Mock<(...args: unknown[]) => Promise<unknown>>;

describe('FeeCalculatorService', () => {
  let feeRuleFindFirst: AsyncMock;
  let serviceFindUnique: AsyncMock;
  let promotionFindFirst: AsyncMock;
  let service: FeeCalculatorService;

  beforeEach(() => {
    feeRuleFindFirst = jest.fn<(...args: unknown[]) => Promise<unknown>>();
    serviceFindUnique = jest.fn<(...args: unknown[]) => Promise<unknown>>();
    promotionFindFirst = jest.fn<(...args: unknown[]) => Promise<unknown>>();

    service = new FeeCalculatorService({
      feeRule: { findFirst: feeRuleFindFirst },
      service: { findUnique: serviceFindUnique },
      promotion: { findFirst: promotionFindFirst },
    } as unknown as PrismaService);
  });

  function mockService(serviceName: string, billerId = 1): void {
    serviceFindUnique.mockResolvedValue({ id: 10, billerId, serviceName });
  }

  it('reads the FeeRule on every call and picks Fixed for electricity', async () => {
    mockService('Electricity');
    feeRuleFindFirst
      .mockResolvedValueOnce({
        feeType: FeeType.Fixed,
        feeValue: new Prisma.Decimal('2.50'),
      })
      .mockResolvedValueOnce({
        feeType: FeeType.Fixed,
        feeValue: new Prisma.Decimal('2.50'),
      });
    promotionFindFirst.mockResolvedValue(null);

    await expect(
      service.calculateFee(10, new Prisma.Decimal('100.00')),
    ).resolves.toMatchObject({ toFixed: expect.any(Function) });
    await expect(
      service.calculateFee(10, new Prisma.Decimal('100.00')),
    ).resolves.toMatchObject({ toFixed: expect.any(Function) });

    expect(feeRuleFindFirst).toHaveBeenCalledTimes(2);
  });

  it('gives electricity a fixed fee of 2.50 EGP', async () => {
    mockService('Electricity');
    feeRuleFindFirst.mockResolvedValue({
      feeType: FeeType.Fixed,
      feeValue: new Prisma.Decimal('2.50'),
    });
    promotionFindFirst.mockResolvedValue(null);

    const fee = await service.calculateFee(
      10,
      new Prisma.Decimal('150.00'),
    );
    expect(fee.toFixed(2)).toBe('2.50');
  });

  it('gives water a fixed fee of 2.50 EGP', async () => {
    mockService('Water');
    feeRuleFindFirst.mockResolvedValue({
      feeType: FeeType.Fixed,
      feeValue: new Prisma.Decimal('2.50'),
    });
    promotionFindFirst.mockResolvedValue(null);

    const fee = await service.calculateFee(
      10,
      new Prisma.Decimal('150.00'),
    );
    expect(fee.toFixed(2)).toBe('2.50');
  });

  it('gives mobile top-up 1.5 percent with a 1 EGP minimum', async () => {
    mockService('Mobile Top-Up');
    feeRuleFindFirst.mockResolvedValue({
      feeType: FeeType.Percentage,
      feeValue: new Prisma.Decimal('1.5'),
      minFee: new Prisma.Decimal('1.00'),
    });
    promotionFindFirst.mockResolvedValue(null);

    const fee = await service.calculateFee(
      10,
      new Prisma.Decimal('20.00'),
    );
    expect(fee.toFixed(2)).toBe('1.00');
  });

  it('gives internet 2 EGP up to 200 EGP', async () => {
    mockService('Internet');
    feeRuleFindFirst.mockResolvedValue({
      feeType: FeeType.Tiered,
      feeValue: new Prisma.Decimal('2'),
      tierThreshold: new Prisma.Decimal('200'),
      tierHighValue: new Prisma.Decimal('4'),
    });
    promotionFindFirst.mockResolvedValue(null);

    const fee = await service.calculateFee(
      10,
      new Prisma.Decimal('200.00'),
    );
    expect(fee.toFixed(2)).toBe('2.00');
  });

  it('gives internet 4 EGP above 200 EGP', async () => {
    mockService('Internet');
    feeRuleFindFirst.mockResolvedValue({
      feeType: FeeType.Tiered,
      feeValue: new Prisma.Decimal('2'),
      tierThreshold: new Prisma.Decimal('200'),
      tierHighValue: new Prisma.Decimal('4'),
    });
    promotionFindFirst.mockResolvedValue(null);

    const fee = await service.calculateFee(
      10,
      new Prisma.Decimal('200.01'),
    );
    expect(fee.toFixed(2)).toBe('4.00');
  });

  it('makes the fee zero for an active promotion for the service biller', async () => {
    mockService('Electricity', 7);
    feeRuleFindFirst.mockResolvedValue({
      feeType: FeeType.Fixed,
      feeValue: new Prisma.Decimal('2.50'),
    });
    promotionFindFirst.mockResolvedValue({
      billerId: 7,
      discountValue: new Prisma.Decimal('100'),
      startDate: new Date('2026-12-01T00:00:00Z'),
      endDate: new Date('2026-12-31T23:59:59Z'),
      isActive: true,
    });

    const fee = await service.calculateFee(
      10,
      new Prisma.Decimal('150.00'),
      new Date('2026-12-11T12:00:00Z'),
    );
    expect(fee.toFixed(2)).toBe('0.00');
    expect(promotionFindFirst).toHaveBeenCalledWith({
      where: {
        billerId: 7,
        isActive: true,
        startDate: { lte: new Date('2026-12-11T12:00:00Z') },
        endDate: { gte: new Date('2026-12-11T12:00:00Z') },
      },
    });
  });

  it('does not make the fee zero for an expired promotion', async () => {
    mockService('Electricity', 7);
    feeRuleFindFirst.mockResolvedValue({
      feeType: FeeType.Fixed,
      feeValue: new Prisma.Decimal('2.50'),
    });
    promotionFindFirst.mockResolvedValue({
      billerId: 7,
      discountValue: new Prisma.Decimal('100'),
      startDate: new Date('2026-11-01T00:00:00Z'),
      endDate: new Date('2026-11-30T23:59:59Z'),
      isActive: true,
    });

    const fee = await service.calculateFee(
      10,
      new Prisma.Decimal('150.00'),
      new Date('2026-12-11T12:00:00Z'),
    );
    expect(fee.toFixed(2)).toBe('2.50');
  });

  it('throws a clear error when the service has no FeeRule', async () => {
    mockService('Electricity');
    feeRuleFindFirst.mockResolvedValue(null);
    promotionFindFirst.mockResolvedValue(null);

    await expect(
      service.calculateFee(10, new Prisma.Decimal('150.00')),
    ).rejects.toThrow('No FeeRule configured for service 10');
  });

  it('throws NotFoundException when the service does not exist', async () => {
    serviceFindUnique.mockResolvedValue(null);
    feeRuleFindFirst.mockResolvedValue({
      feeType: FeeType.Fixed,
      feeValue: new Prisma.Decimal('2.50'),
    });

    await expect(
      service.calculateFee(10, new Prisma.Decimal('150.00')),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('uses the FeeRule minimum fee for percentage calculations', async () => {
    mockService('Mobile Top-Up');
    feeRuleFindFirst.mockResolvedValue({
      feeType: FeeType.Percentage,
      feeValue: new Prisma.Decimal('1.5'),
      minFee: new Prisma.Decimal('3.00'),
      tierThreshold: null,
      tierHighValue: null,
    });
    promotionFindFirst.mockResolvedValue(null);

    const fee = await service.calculateFee(
      10,
      new Prisma.Decimal('20.00'),
    );

    expect(fee.toFixed(2)).toBe('3.00');
  });

  it('uses the FeeRule threshold and high value for tiered calculations', async () => {
    mockService('Internet');
    feeRuleFindFirst.mockResolvedValue({
      feeType: FeeType.Tiered,
      feeValue: new Prisma.Decimal('2.00'),
      minFee: null,
      tierThreshold: new Prisma.Decimal('300.00'),
      tierHighValue: new Prisma.Decimal('6.00'),
    });
    promotionFindFirst.mockResolvedValue(null);

    const feeAtThreshold = await service.calculateFee(
      10,
      new Prisma.Decimal('300.00'),
    );
    const feeAboveThreshold = await service.calculateFee(
      10,
      new Prisma.Decimal('300.01'),
    );

    expect(feeAtThreshold.toFixed(2)).toBe('2.00');
    expect(feeAboveThreshold.toFixed(2)).toBe('6.00');
  });
});
