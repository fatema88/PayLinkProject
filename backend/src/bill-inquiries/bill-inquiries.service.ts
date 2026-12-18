import {
  BadGatewayException,
  BadRequestException,
  ForbiddenException,
  InternalServerErrorException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import {
  AccountStatus,
  AccountType,
  BillerStatus,
  ServiceStatus,
} from '../../generated/prisma/enums';
import type { AuthenticatedAccount } from '../auth/auth.types';
import { BillerAdapterFactory } from '../billers/biller-adapter.factory';
import type { BillerInquiryResult } from '../billers/biller-adapters';
import {
  BillerTimeoutError,
  BillerUnavailableError,
} from '../billers/biller-adapters';
import { FeeCalculatorService } from '../fees/fee-calculator.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  BILL_INQUIRY_FINGERPRINT_KEY_VERSION,
  createBillInquiryFingerprint,
  getBillInquiryFingerprintSecret,
} from './bill-inquiry-fingerprint';
import { parseBillInquiryInput } from './bill-inquiries.dto';

const INQUIRY_VALIDITY_MS = 10 * 60 * 1000;
const MAX_DECIMAL_12_2 = new Prisma.Decimal('9999999999.99');

@Injectable()
export class BillInquiriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly adapterFactory: BillerAdapterFactory,
    private readonly feeCalculator: FeeCalculatorService,
  ) {}

  async createInquiry(actor: AuthenticatedAccount, input: unknown) {
    const inquiryInput = parseBillInquiryInput(input);
    let customerAccountId = actor.id;
    if (actor.accountType === AccountType.Agent) {
      if (inquiryInput.customerAccountId === undefined) {
        throw new BadRequestException(
          'customerAccountId is required for agent bill inquiries.',
        );
      }
      customerAccountId = inquiryInput.customerAccountId;
      const customer = await this.prisma.account.findUnique({
        where: { id: customerAccountId },
        select: {
          accountType: true,
          status: true,
          wallet: { select: { id: true } },
        },
      });
      if (
        !customer ||
        customer.accountType !== AccountType.Customer ||
        customer.status !== AccountStatus.Active ||
        !customer.wallet
      ) {
        throw new NotFoundException('Customer wallet not found.');
      }
    } else if (actor.accountType !== AccountType.Customer) {
      throw new ForbiddenException('Only customers and agents can inquire about bills.');
    }

    const service = await this.prisma.service.findUnique({
      where: { id: inquiryInput.serviceId },
      select: {
        id: true,
        status: true,
        minAmount: true,
        maxAmount: true,
        inputFields: {
          select: {
            fieldName: true,
            isRequired: true,
          },
        },
        biller: {
          select: {
            name: true,
            status: true,
          },
        },
      },
    });

    if (!service || service.status !== ServiceStatus.Active) {
      throw new NotFoundException('Service not found or inactive.');
    }
    if (!service.biller || service.biller.status !== BillerStatus.Active) {
      throw new NotFoundException('Biller not found or inactive.');
    }

    validateSubmittedFields(inquiryInput.fields, service.inputFields);
    const adapter = this.adapterFactory.forBiller(service.biller.name);

    let result: BillerInquiryResult;
    try {
      result = await adapter.inquire({ fields: inquiryInput.fields });
    } catch (error) {
      if (
        error instanceof BillerTimeoutError ||
        error instanceof BillerUnavailableError
      ) {
        throw new ServiceUnavailableException(
          'The biller is temporarily unavailable.',
        );
      }
      throw error;
    }

    if (!result.found) {
      return {
        found: false as const,
        ...(result.reason === undefined ? {} : { reason: result.reason }),
      };
    }

    const billAmount = parseBillAmount(result.amount);
    if (
      billAmount.lt(service.minAmount) ||
      billAmount.gt(service.maxAmount)
    ) {
      throw new BadGatewayException(
        'The biller returned an amount outside the service limits.',
      );
    }

    const serviceFee = await this.feeCalculator.calculateFee(
      service.id,
      billAmount,
    );
    if (serviceFee.isNegative()) {
      throw new InternalServerErrorException(
        'The calculated service fee must not be negative.',
      );
    }
    if (!serviceFee.isFinite() || serviceFee.gt(MAX_DECIMAL_12_2)) {
      throw new InternalServerErrorException(
        'The calculated service fee exceeds the supported monetary range.',
      );
    }

    const totalAmount = billAmount.add(serviceFee);
    if (!totalAmount.isFinite() || totalAmount.gt(MAX_DECIMAL_12_2)) {
      throw new InternalServerErrorException(
        'The calculated inquiry total exceeds the supported monetary range.',
      );
    }

    const inputFingerprint = createBillInquiryFingerprint(
      service.id,
      inquiryInput.fields,
      getBillInquiryFingerprintSecret(),
    );
    const createdAt = new Date();
    const expiresAt = new Date(createdAt.getTime() + INQUIRY_VALIDITY_MS);

    const inquiry = await this.prisma.billInquiry.create({
      data: {
        customerAccountId,
        requestingAccountId: actor.id,
        serviceId: service.id,
        providerName: service.biller.name,
        billAmount,
        serviceFee,
        totalAmount,
        billerReference: result.billerReference ?? null,
        inputFingerprint,
        fingerprintKeyVersion: BILL_INQUIRY_FINGERPRINT_KEY_VERSION,
        createdAt,
        expiresAt,
      },
      select: {
        id: true,
        serviceId: true,
        billAmount: true,
        serviceFee: true,
        totalAmount: true,
        billerReference: true,
        expiresAt: true,
      },
    });

    return {
      found: true as const,
      inquiryId: inquiry.id,
      serviceId: inquiry.serviceId,
      billAmount: inquiry.billAmount.toFixed(2),
      serviceFee: inquiry.serviceFee.toFixed(2),
      totalAmount: inquiry.totalAmount.toFixed(2),
      ...(inquiry.billerReference === null
        ? {}
        : { billerReference: inquiry.billerReference }),
      expiresAt: inquiry.expiresAt.toISOString(),
    };
  }
}

function validateSubmittedFields(
  fields: Record<string, string>,
  configuredFields: { fieldName: string; isRequired: boolean }[],
): void {
  const configuredByName = new Map(
    configuredFields.map((field) => [field.fieldName, field]),
  );

  for (const fieldName of Object.keys(fields)) {
    if (!configuredByName.has(fieldName)) {
      throw new BadRequestException('Request contains an unknown service field.');
    }
  }

  for (const configuredField of configuredFields) {
    if (!configuredField.isRequired) {
      continue;
    }
    const value = fields[configuredField.fieldName];
    if (value === undefined || value.trim().length === 0) {
      throw new BadRequestException(
        `Required field ${configuredField.fieldName} is missing or empty.`,
      );
    }
  }
}

function parseBillAmount(value: string | undefined): Prisma.Decimal {
  if (typeof value !== 'string' || !/^\d+(?:\.\d{1,2})?$/.test(value)) {
    throw new BadGatewayException('The biller returned an invalid bill amount.');
  }

  let amount: Prisma.Decimal;
  try {
    amount = new Prisma.Decimal(value);
  } catch {
    throw new BadGatewayException('The biller returned an invalid bill amount.');
  }

  if (
    !amount.isFinite() ||
    !amount.gt(0) ||
    amount.gt(MAX_DECIMAL_12_2)
  ) {
    throw new BadGatewayException('The biller returned an invalid bill amount.');
  }
  return amount;
}
