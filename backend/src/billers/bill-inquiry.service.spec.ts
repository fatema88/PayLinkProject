import { jest } from '@jest/globals';
import { FeeCalculator } from '../fees/fee-calculator.service';
import type { AuthenticatedAccount } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { BillerAdapterFactory } from './biller-adapter.factory';
import { BillInquiryService } from './bill-inquiry.service';

describe('BillInquiryService', () => {
  it('gets the bill from its adapter, calculates the fee, and stores a ten-minute inquiry', async () => {
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
    const billerInquiryCreate = jest
      .fn<(...args: unknown[]) => Promise<unknown>>()
      .mockResolvedValue({
        id: 45,
        serviceId: 7,
        billAmount: { toFixed: () => '350.00' },
        serviceFee: { toFixed: () => '2.50' },
        totalAmount: { toFixed: () => '352.50' },
        billerReference: 'E-45',
        expiresAt,
      });
    const prisma = {
      service: {
        findUnique: jest.fn<(...args: unknown[]) => Promise<unknown>>().mockResolvedValue({
          id: 7,
          serviceName: 'Electricity',
          minAmount: { toFixed: () => '5.00' },
          maxAmount: { toFixed: () => '10000.00' },
          status: 'Active',
          inputFields: [
            { fieldName: 'meterNumber', isRequired: true },
          ],
          feeRules: [{ feeType: 'Fixed', feeValue: { toString: () => '2.50' } }],
          biller: {
            id: 3,
            name: 'ElectroCo',
            status: 'Active',
            promotions: [],
          },
        }),
      },
      billInquiry: { create: billerInquiryCreate },
    } as unknown as PrismaService;
    const adapter = {
      inquire: jest.fn<(...args: unknown[]) => Promise<unknown>>().mockResolvedValue({
        found: true,
        amount: '350.00',
        billerReference: 'E-45',
      }),
    };
    const factory = {
      forBiller: jest.fn().mockReturnValue(adapter),
    } as unknown as BillerAdapterFactory;
    const service = new BillInquiryService(
      prisma,
      factory,
      new FeeCalculator(),
    );
    const actor = {
      id: 17,
      accountType: 'Customer',
      status: 'Active',
    } as AuthenticatedAccount;

    await expect(
      service.inquire(actor, {
        serviceId: 7,
        fields: { meterNumber: 'MTR-45' },
      }),
    ).resolves.toMatchObject({
      id: 45,
      billAmount: '350.00',
      serviceFee: '2.50',
      totalAmount: '352.50',
      billerReference: 'E-45',
    });
    expect(adapter.inquire).toHaveBeenCalledWith({
      fields: { meterNumber: 'MTR-45' },
    });
    expect(billerInquiryCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          accountId: actor.id,
          serviceId: 7,
          billAmount: '350.00',
          serviceFee: '2.50',
          totalAmount: '352.50',
          expiresAt: expect.any(Date),
        }),
      }),
    );
  });
});