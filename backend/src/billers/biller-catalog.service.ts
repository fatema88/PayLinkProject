import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import type { AuthenticatedAccount } from '../auth/auth.types';
import type { Prisma } from '../../generated/prisma/client';

const INPUT_FIELDS_SELECT = {
  select: {
    fieldName: true,
    fieldType: true,
    isRequired: true,
  },
} as const;

@Injectable()
export class BillerCatalogService {
  constructor(private readonly prisma: PrismaService) {}

  async createBiller(actor: AuthenticatedAccount, input: unknown) {
    ensureAdmin(actor);
    const body = asRecord(input);
    const name = parseName(body['name']);

    return this.prisma.$transaction(async (transaction) => {
      const biller = await transaction.biller.create({
        data: { name, status: 'Active' },
        select: { id: true, name: true, status: true },
      });
      await transaction.auditRecord.create({
        data: {
          actorAccountId: actor.id,
          action: 'BILLER_CREATED',
          entityType: 'Biller',
          entityId: biller.id,
          reason: 'biller_created',
          details: { name, status: 'Active' },
        },
      });
      return biller;
    });
  }

  async createService(
    actor: AuthenticatedAccount,
    billerId: number,
    input: unknown,
  ) {
    ensureAdmin(actor);
    const body = asRecord(input);
    const serviceName = parseName(body['serviceName'], 'serviceName');
    const minAmount = parseMoney(body['minAmount'], 'minAmount');
    const maxAmount = parseMoney(body['maxAmount'], 'maxAmount');
    if (moneyToMinorUnits(minAmount) > moneyToMinorUnits(maxAmount)) {
      throw new BadRequestException('minAmount cannot exceed maxAmount.');
    }
    const inputFields = parseInputFields(body['inputFields']);

    return this.prisma.$transaction(async (transaction) => {
      const service = await transaction.service.create({
        data: {
          billerId,
          serviceName,
          minAmount,
          maxAmount,
          status: 'Active',
          inputFields: { create: inputFields },
        },
        select: {
          id: true,
          billerId: true,
          serviceName: true,
          minAmount: true,
          maxAmount: true,
          status: true,
          inputFields: INPUT_FIELDS_SELECT,
        },
      });
      await transaction.auditRecord.create({
        data: {
          actorAccountId: actor.id,
          action: 'SERVICE_CREATED',
          entityType: 'Service',
          entityId: service.id,
          reason: 'service_created',
          details: {
            billerId,
            serviceName,
            minAmount,
            maxAmount,
            inputFields,
          },
        },
      });
      return serializeService(service);
    });
  }

  async updateBiller(
    actor: AuthenticatedAccount,
    billerId: number,
    input: unknown,
  ) {
    ensureAdmin(actor);
    const body = asRecord(input);
    const data: { name?: string; status?: 'Active' | 'Inactive' } = {};
    if (body['name'] !== undefined) {
      data.name = parseName(body['name']);
    }
    if (body['status'] !== undefined) {
      data.status = parseStatus(body['status']);
    }
    if (Object.keys(data).length === 0) {
      throw new BadRequestException('At least one biller field is required.');
    }

    return this.prisma.$transaction(async (transaction) => {
      const biller = await transaction.biller.update({
        where: { id: billerId },
        data,
        select: { id: true, name: true, status: true },
      });
      await transaction.auditRecord.create({
        data: {
          actorAccountId: actor.id,
          action: 'BILLER_UPDATED',
          entityType: 'Biller',
          entityId: billerId,
          reason: 'biller_updated',
          details: data,
        },
      });
      return biller;
    });
  }

  async updateService(
    actor: AuthenticatedAccount,
    serviceId: number,
    input: unknown,
  ) {
    ensureAdmin(actor);
    const body = asRecord(input);
    const data: Record<string, unknown> = {};
    let auditInputFields: ReturnType<typeof parseInputFields> | undefined;
    if (body['serviceName'] !== undefined) {
      data['serviceName'] = parseName(body['serviceName'], 'serviceName');
    }
    if (body['status'] !== undefined) {
      data['status'] = parseStatus(body['status']);
    }
    if (body['minAmount'] !== undefined) {
      data['minAmount'] = parseMoney(body['minAmount'], 'minAmount');
    }
    if (body['maxAmount'] !== undefined) {
      data['maxAmount'] = parseMoney(body['maxAmount'], 'maxAmount');
    }
    if (data['minAmount'] !== undefined && data['maxAmount'] !== undefined) {
      if (
        moneyToMinorUnits(data['minAmount'] as string) >
        moneyToMinorUnits(data['maxAmount'] as string)
      ) {
        throw new BadRequestException('minAmount cannot exceed maxAmount.');
      }
    }
    if (body['inputFields'] !== undefined) {
      auditInputFields = parseInputFields(body['inputFields']);
      data['inputFields'] = {
        deleteMany: {},
        create: auditInputFields,
      };
    }
    if (Object.keys(data).length === 0) {
      throw new BadRequestException('At least one service field is required.');
    }
    const auditDetails: Prisma.InputJsonObject = {
      ...(typeof data['serviceName'] === 'string'
        ? { serviceName: data['serviceName'] }
        : {}),
      ...(typeof data['status'] === 'string'
        ? { status: data['status'] }
        : {}),
      ...(typeof data['minAmount'] === 'string'
        ? { minAmount: data['minAmount'] }
        : {}),
      ...(typeof data['maxAmount'] === 'string'
        ? { maxAmount: data['maxAmount'] }
        : {}),
      ...(auditInputFields === undefined
        ? {}
        : { inputFields: auditInputFields }),
    };

    return this.prisma.$transaction(async (transaction) => {
      const service = await transaction.service.update({
        where: { id: serviceId },
        data,
        select: {
          id: true,
          billerId: true,
          serviceName: true,
          minAmount: true,
          maxAmount: true,
          status: true,
          inputFields: INPUT_FIELDS_SELECT,
        },
      });
      await transaction.auditRecord.create({
        data: {
          actorAccountId: actor.id,
          action: 'SERVICE_UPDATED',
          entityType: 'Service',
          entityId: serviceId,
          reason: 'service_updated',
          details: auditDetails,
        },
      });
      return serializeService(service);
    });
  }

  async disableService(actor: AuthenticatedAccount, serviceId: number) {
    ensureAdmin(actor);
    return this.prisma.$transaction(async (transaction) => {
      const service = await transaction.service.update({
        where: { id: serviceId },
        data: { status: 'Inactive' },
        select: {
          id: true,
          billerId: true,
          serviceName: true,
          minAmount: true,
          maxAmount: true,
          status: true,
          inputFields: INPUT_FIELDS_SELECT,
        },
      });
      await transaction.auditRecord.create({
        data: {
          actorAccountId: actor.id,
          action: 'SERVICE_DISABLED',
          entityType: 'Service',
          entityId: serviceId,
          reason: 'service_disabled',
          details: { status: 'Inactive' },
        },
      });
      return serializeService(service);
    });
  }

  async getBiller(billerId: number) {
    const biller = await this.prisma.biller.findUnique({
      where: { id: billerId },
      select: {
        id: true,
        name: true,
        status: true,
        services: {
          where: { status: 'Active' },
          select: {
            id: true,
            serviceName: true,
            minAmount: true,
            maxAmount: true,
            inputFields: INPUT_FIELDS_SELECT,
          },
        },
      },
    });

    if (!biller || biller.status !== 'Active') {
      throw new NotFoundException('Biller not found.');
    }

    return serializeBiller(biller);
  }

  async getService(serviceId: number) {
    const service = await this.prisma.service.findUnique({
      where: { id: serviceId, status: 'Active' },
      select: {
        id: true,
        billerId: true,
        serviceName: true,
        minAmount: true,
        maxAmount: true,
        inputFields: INPUT_FIELDS_SELECT,
      },
    });

    if (!service) {
      throw new NotFoundException('Service not found.');
    }

    return {
      id: service.id,
      billerId: service.billerId,
      serviceName: service.serviceName,
      minAmount: service.minAmount.toFixed(2),
      maxAmount: service.maxAmount.toFixed(2),
      inputFields: service.inputFields,
    };
  }

  async listBillerServices(billerId: number) {
    const services = await this.prisma.service.findMany({
      where: {
        billerId,
        status: 'Active',
        biller: { status: 'Active' },
      },
      select: {
        id: true,
        billerId: true,
        serviceName: true,
        minAmount: true,
        maxAmount: true,
        status: true,
        inputFields: INPUT_FIELDS_SELECT,
      },
      orderBy: { serviceName: 'asc' },
    });
    return services.map(serializeService);
  }

  async listActive() {
    const billers = await this.prisma.biller.findMany({
      where: {
        status: 'Active',
        services: { some: { status: 'Active' } },
      },
      select: {
        id: true,
        name: true,
        services: {
          where: { status: 'Active' },
          select: {
            id: true,
            serviceName: true,
            minAmount: true,
            maxAmount: true,
            inputFields: INPUT_FIELDS_SELECT,
          },
        },
      },
      orderBy: { name: 'asc' },
    });

    return billers.map(serializeBiller);
  }
}

function serializeBiller(biller: {
  id: number;
  name: string;
  services: {
    id: number;
    serviceName: string;
    minAmount: { toFixed: (decimalPlaces: number) => string };
    maxAmount: { toFixed: (decimalPlaces: number) => string };
    inputFields: {
      fieldName: string;
      fieldType: string;
      isRequired: boolean;
    }[];
  }[];
}) {
  return {
    id: biller.id,
    name: biller.name,
    services: biller.services.map((service) => ({
      id: service.id,
      serviceName: service.serviceName,
      minAmount: service.minAmount.toFixed(2),
      maxAmount: service.maxAmount.toFixed(2),
      inputFields: service.inputFields,
    })),
  };
}

function ensureAdmin(actor: AuthenticatedAccount): void {
  if (actor.accountType !== 'Admin') {
    throw new ForbiddenException('Only admins can manage billers and services.');
  }
}

function parseName(value: unknown, name = 'name'): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new BadRequestException(`${name} must be a non-empty string.`);
  }
  return value.trim();
}

function parseMoney(value: unknown, name: string): string {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!/^\d+(?:\.\d{1,2})?$/.test(raw)) {
    throw new BadRequestException(
      `${name} must be a positive decimal with up to two places.`,
    );
  }
  const [whole, fraction = ''] = raw.split('.');
  const normalized = `${BigInt(whole)}.${fraction.padEnd(2, '0')}`;
  if (moneyToMinorUnits(normalized) <= 0n) {
    throw new BadRequestException(`${name} must be greater than zero.`);
  }
  return normalized;
}

function moneyToMinorUnits(value: string): bigint {
  const [whole, fraction] = value.split('.');
  return BigInt(whole) * 100n + BigInt(fraction);
}

function parseInputFields(value: unknown) {
  if (!Array.isArray(value) || value.length === 0) {
    throw new BadRequestException('inputFields must be a non-empty array.');
  }
  return value.map((field, index) => {
    const record = asRecord(field);
    const fieldName = parseName(record['fieldName'], `inputFields[${index}].fieldName`);
    const fieldType = parseName(record['fieldType'], `inputFields[${index}].fieldType`);
    const isRequired = record['isRequired'];
    if (typeof isRequired !== 'boolean') {
      throw new BadRequestException(
        `inputFields[${index}].isRequired must be a boolean.`,
      );
    }
    return { fieldName, fieldType, isRequired };
  });
}

function serializeService(service: {
  id: number;
  billerId: number;
  serviceName: string;
  minAmount: { toFixed: (decimalPlaces: number) => string };
  maxAmount: { toFixed: (decimalPlaces: number) => string };
  status: string;
  inputFields: {
    fieldName: string;
    fieldType: string;
    isRequired: boolean;
  }[];
}) {
  return {
    id: service.id,
    billerId: service.billerId,
    serviceName: service.serviceName,
    minAmount: service.minAmount.toFixed(2),
    maxAmount: service.maxAmount.toFixed(2),
    status: service.status,
    inputFields: service.inputFields,
  };
}

function asRecord(input: unknown): Record<string, unknown> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new BadRequestException('Request body must be an object.');
  }
  return input as Record<string, unknown>;
}

function parseStatus(value: unknown): 'Active' | 'Inactive' {
  if (value !== 'Active' && value !== 'Inactive') {
    throw new BadRequestException('status must be Active or Inactive.');
  }
  return value;
}