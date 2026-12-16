import { Injectable } from '@nestjs/common';
import {
  AuthenticationModule,
  AuthenticationRegistry,
  JwtBearerProvider,
  TokenService,
  type JwtClaims,
} from '@nestjs/authentication';
import { Test, TestingModule } from '@nestjs/testing';
import {
  AccountStatus,
  AccountType,
  NotificationChannel,
  NotificationDeliveryStatus,
  VerificationLevel,
} from '../generated/prisma/enums';
import type { AuthenticatedAccount } from '../src/auth/auth.types';
import { NotificationsModule } from '../src/notifications/notifications.module';
import {
  NOTIFICATION_SENDER,
  type NotificationMessage,
} from '../src/notifications/notification-sender';
import { NotificationsService } from '../src/notifications/notifications.service';
import { PrismaService } from '../src/prisma/prisma.service';
import request from 'supertest';
import { App } from 'supertest/types';
import { INestApplication } from '@nestjs/common';
import { jest } from '@jest/globals';

type TestNotification = {
  id: number;
  accountId: number;
  paymentId: number | null;
  channel: NotificationChannel;
  message: string;
  deliveryStatus: NotificationDeliveryStatus;
  retryCount: number;
  isRead: boolean;
  nextAttemptAt: Date | null;
  leaseExpiresAt: Date | null;
  leaseToken: string | null;
  createdAt: Date;
};

const systemTestAccounts = new Map<string, AuthenticatedAccount>();
const jwtSecret = 'notifications-system-test-secret-with-32-bytes';

@Injectable()
class SystemTestJwtProvider extends JwtBearerProvider<AuthenticatedAccount> {
  constructor(registry: AuthenticationRegistry) {
    super();
    registry.registerProvider(this);
  }

  protected validate(claims: JwtClaims): AuthenticatedAccount | null {
    return claims.sub ? (systemTestAccounts.get(claims.sub) ?? null) : null;
  }
}

describe('Notifications system', () => {
  let app: INestApplication<App>;
  let moduleFixture: TestingModule;
  let rows: TestNotification[];
  let prisma: ReturnType<typeof createInMemoryPrisma>;
  let send: jest.Mock<(notification: NotificationMessage) => Promise<void>>;
  let customerToken: string;
  let adminToken: string;

  beforeEach(async () => {
    systemTestAccounts.clear();
    const customer = createAccount(17, AccountType.Customer);
    const otherCustomer = createAccount(18, AccountType.Customer);
    const admin = createAccount(1, AccountType.Admin);
    systemTestAccounts.set(String(customer.id), customer);
    systemTestAccounts.set(String(otherCustomer.id), otherCustomer);
    systemTestAccounts.set(String(admin.id), admin);

    rows = [];
    prisma = createInMemoryPrisma(rows);
    send = jest.fn<(notification: NotificationMessage) => Promise<void>>();

    moduleFixture = await Test.createTestingModule({
      imports: [
        AuthenticationModule.forRoot({
          accessToken: {
            key: jwtSecret,
            issuer: 'paylink-api',
            audience: 'paylink-client',
            ttl: '15m',
          },
          refreshToken: false,
        }),
        NotificationsModule,
      ],
      providers: [SystemTestJwtProvider],
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(NOTIFICATION_SENDER)
      .useValue({ send })
      .compile();

    app = moduleFixture.createNestApplication();
    await app.init();
    app.get(NotificationsService).onModuleDestroy();

    const tokens = moduleFixture.get(TokenService);
    customerToken = (await tokens.issue('17')).accessToken;
    adminToken = (await tokens.issue('1')).accessToken;
  });

  afterEach(async () => {
    await app.close();
    systemTestAccounts.clear();
  });

  it('authenticates, lists only owned notifications, and marks one read', async () => {
    rows.push(
      notification(31, 17, NotificationDeliveryStatus.Sent),
      notification(32, 18, NotificationDeliveryStatus.Sent),
    );

    const response = await request(app.getHttpServer())
      .get('/notifications')
      .set('Authorization', `Bearer ${customerToken}`)
      .expect(200);

    expect(response.body).toHaveLength(1);
    expect(response.body[0]).toMatchObject({
      id: 31,
      accountId: 17,
      isRead: false,
    });

    await request(app.getHttpServer())
      .patch('/notifications/31/read')
      .set('Authorization', `Bearer ${customerToken}`)
      .expect(200)
      .expect(({ body }) => {
        expect(body).toMatchObject({ id: 31, isRead: true });
      });

    await request(app.getHttpServer())
      .patch('/notifications/32/read')
      .set('Authorization', `Bearer ${customerToken}`)
      .expect(404);
  });

  it('requires authentication and restricts failed-notification operations to admins', async () => {
    rows.push(notification(41, 17, NotificationDeliveryStatus.Undelivered));

    await request(app.getHttpServer()).get('/notifications').expect(401);

    await request(app.getHttpServer())
      .get('/admin/notifications/failed')
      .set('Authorization', `Bearer ${customerToken}`)
      .expect(403);

    const response = await request(app.getHttpServer())
      .get('/admin/notifications/failed')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(response.body.map((item: { id: number }) => item.id)).toEqual([41]);
  });

  it('requeues an undelivered message and dispatches it through the sender port', async () => {
    rows.push(notification(51, 17, NotificationDeliveryStatus.Undelivered));

    await request(app.getHttpServer())
      .post('/admin/notifications/51/retry')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(201)
      .expect(({ body }) => {
        expect(body).toMatchObject({
          id: 51,
          deliveryStatus: NotificationDeliveryStatus.Pending,
          retryCount: 0,
        });
      });

    await app.get(NotificationsService).processPendingNotifications();

    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 51,
        accountId: 17,
        channel: NotificationChannel.SMS,
      }),
    );
    expect(rows[0]?.deliveryStatus).toBe(NotificationDeliveryStatus.Sent);
  });
});

function createAccount(
  id: number,
  accountType: AccountType,
): AuthenticatedAccount {
  return {
    id,
    name: `Account ${id}`,
    email: `account-${id}@example.com`,
    phone: `+2010000000${id}`,
    accountType,
    verificationLevel: VerificationLevel.Basic,
    status: AccountStatus.Active,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    wallet: null,
  };
}

function notification(
  id: number,
  accountId: number,
  deliveryStatus: NotificationDeliveryStatus,
): TestNotification {
  return {
    id,
    accountId,
    paymentId: 70,
    channel: NotificationChannel.SMS,
    message: 'A payment notification.',
    deliveryStatus,
    retryCount:
      deliveryStatus === NotificationDeliveryStatus.Undelivered ? 3 : 0,
    isRead: false,
    nextAttemptAt: null,
    leaseExpiresAt: null,
    leaseToken: null,
    createdAt: new Date(`2026-12-16T22:00:0${id % 10}.000Z`),
  };
}

function createInMemoryPrisma(rows: TestNotification[]) {
  return {
    notification: {
      findMany: async (input: unknown) => {
        const options = asRecord(input);
        const where = asRecord(options['where']);
        const matching = rows.filter((row) => matchesWhere(row, where));
        const orderBy = asRecord(options['orderBy']);
        const [orderField, direction] = Object.entries(orderBy)[0] ?? [];
        if (orderField === 'createdAt') {
          matching.sort((left, right) =>
            direction === 'asc'
              ? left.createdAt.getTime() - right.createdAt.getTime()
              : right.createdAt.getTime() - left.createdAt.getTime(),
          );
        }
        const limited =
          typeof options['take'] === 'number'
            ? matching.slice(0, options['take'])
            : matching;
        if ('select' in options) {
          return limited.map(({ id }) => ({ id }));
        }
        return limited.map((row) => ({ ...row }));
      },
      findUnique: async (input: unknown) => {
        const options = asRecord(input);
        const where = asRecord(options['where']);
        const row = rows.find((item) => item.id === where['id']);
        if (!row) {
          return null;
        }
        if ('include' in options) {
          return {
            ...row,
            account: {
              phone: systemTestAccounts.get(String(row.accountId))?.phone,
            },
          };
        }
        return { ...row };
      },
      updateMany: async (input: unknown) => {
        const options = asRecord(input);
        const where = asRecord(options['where']);
        const data = asRecord(options['data']);
        const matching = rows.filter((row) => matchesWhere(row, where));
        for (const row of matching) {
          Object.assign(row, data);
        }
        return { count: matching.length };
      },
    },
  };
}

function matchesWhere(
  row: TestNotification,
  where: Record<string, unknown>,
): boolean {
  for (const [key, expected] of Object.entries(where)) {
    if (key === 'OR') {
      if (
        !Array.isArray(expected) ||
        !expected.some((clause) => matchesWhere(row, asRecord(clause)))
      ) {
        return false;
      }
      continue;
    }

    const comparison = asRecord(expected);
    if ('lte' in comparison) {
      const actual = row[key as keyof TestNotification];
      const maximum = comparison['lte'];
      if (
        !(actual instanceof Date) ||
        !(maximum instanceof Date) ||
        actual > maximum
      ) {
        return false;
      }
      continue;
    }

    if (row[key as keyof TestNotification] !== expected) {
      return false;
    }
  }
  return true;
}

function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return {};
  }
  return value as Record<string, unknown>;
}
