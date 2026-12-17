import assert from 'node:assert/strict';
import { randomInt, randomUUID } from 'node:crypto';
import test from 'node:test';

const baseUrl = new URL(
  process.env.PAYLINK_SYSTEM_BASE_URL ?? 'http://127.0.0.1:3000',
);
const localHosts = new Set(['127.0.0.1', 'localhost', '[::1]']);

test('PayLink black-box system flow', { timeout: 180_000 }, async (t) => {
  if (
    !localHosts.has(baseUrl.hostname) &&
    process.env.PAYLINK_SYSTEM_ALLOW_REMOTE !== 'true'
  ) {
    throw new Error(
      'Remote system-test targets require PAYLINK_SYSTEM_ALLOW_REMOTE=true.',
    );
  }

  const nonce = randomUUID();
  const suffix = Date.now().toString() + randomInt(100, 1000).toString();
  const customer = await registerAndLogin('Customer', nonce, suffix);
  const agent = await registerAndLogin('Agent', nonce, suffix);
  let payment;
  let refundRequest;
  let supportTicket;

  await step(t, 'catalog and authentication boundaries', async () => {
    const billers = await api('/billers', { token: customer.token });
    assert.ok(Array.isArray(billers), 'Expected the active biller catalog.');
    for (const name of ['ElectroCo', 'AquaCo', 'TopUpNet']) {
      assert.ok(
        billers.some((biller) => biller.name === name),
        `Expected active biller ${name}.`,
      );
    }

    await api('/wallet', { expectedStatus: 401 });
    await api('/admin/limits', {
      token: customer.token,
      expectedStatus: 403,
    });
    await api('/support/payments', {
      token: customer.token,
      expectedStatus: 403,
    });
    await api('/admin/support/tickets', {
      token: customer.token,
      expectedStatus: 403,
    });
  });

  await step(t, 'bill inquiry adapters', async () => {
    const billers = await api('/billers', { token: customer.token });
    const electroCo = billers.find((biller) => biller.name === 'ElectroCo');
    assert.ok(electroCo?.services?.length, 'ElectroCo service is missing.');

    for (const name of ['ElectroCo', 'AquaCo', 'TopUpNet']) {
      const biller = billers.find((item) => item.name === name);
      assert.ok(biller?.services?.length, `${name} service is missing.`);
      const service = await api(`/services/${biller.services[0].id}`, {
        token: customer.token,
      });
      const fields = makeFields(service, suffix, customer.phone);
      const inquiry = await api('/bill-inquiries', {
        method: 'POST',
        token: customer.token,
        body: { serviceId: service.id, fields },
        expectedStatus: 201,
      });
      assert.equal(inquiry.found, true, `${name} inquiry was not found.`);
      assert.ok(Number.isInteger(inquiry.inquiryId));
      assert.ok(Number(inquiry.totalAmount) > 0);
      if (name === 'ElectroCo') {
        t.diagnostic(
          `ElectroCo inquiry ${inquiry.inquiryId} is ready for payment.`,
        );
        customer.inquiry = inquiry;
        customer.fields = fields;
      }
    }
  });

  await step(t, 'wallet funding and payment idempotency', async () => {
    const before = await api('/wallet', { token: customer.token });
    assert.equal(before.availableBalance, '0.00');

    const declinedTopUp = await api('/wallet/top-ups', {
      method: 'POST',
      token: customer.token,
      body: {
        amount: '1.00',
        paymentMethod: 'SimulatedCard',
        simulatedCardResult: 'Declined',
      },
      expectedStatus: 201,
    });
    assert.equal(declinedTopUp.topUp.status, 'Declined');
    assert.equal(declinedTopUp.wallet.availableBalance, '0.00');

    const topUpAmount = formatCents(
      moneyToCents(customer.inquiry.totalAmount) + 100n,
    );
    const cardTopUp = await api('/wallet/top-ups', {
      method: 'POST',
      token: customer.token,
      body: { amount: topUpAmount, paymentMethod: 'SimulatedCard' },
      expectedStatus: 201,
    });
    assert.equal(cardTopUp.topUp.status, 'Completed');

    const customerAccount = await api('/auth/me', { token: customer.token });
    const agentTopUp = await api('/wallet/top-ups', {
      method: 'POST',
      token: agent.token,
      body: {
        amount: '1.00',
        paymentMethod: 'AgentCash',
        customerAccountId: customerAccount.id,
      },
      expectedStatus: 201,
    });
    assert.equal(agentTopUp.topUp.status, 'Completed');

    await api('/wallet/top-ups', {
      method: 'POST',
      token: customer.token,
      body: {
        amount: '1.00',
        paymentMethod: 'AgentCash',
        customerAccountId: customerAccount.id,
      },
      expectedStatus: 403,
    });

    const idempotencyKey = `system-test-${nonce}`;
    const requestBody = {
      billInquiryId: customer.inquiry.inquiryId,
      idempotencyKey,
      fields: customer.fields,
    };
    const parallelResponses = await Promise.all(
      Array.from({ length: 100 }, () =>
        api('/payments', {
          method: 'POST',
          token: customer.token,
          body: requestBody,
          expectedStatus: 201,
        }),
      ),
    );
    payment = parallelResponses[0];
    assert.ok(payment, 'The concurrent payment requests returned no response.');
    assert.ok(Number.isInteger(payment.id));
    assert.ok(
      parallelResponses.every((result) => result.id === payment.id),
      'Concurrent requests with the same idempotency key created multiple payments.',
    );

    const paymentDetails = await api(`/payments/${payment.id}`, {
      token: customer.token,
    });
    assert.equal(paymentDetails.status, 'Completed');
    assert.equal(paymentDetails.totalAmount, customer.inquiry.totalAmount);

    const receipt = await api(`/payments/${payment.id}/receipt`, {
      token: customer.token,
    });
    assert.equal(receipt.id, payment.id);

    const payments = await api('/payments?page=1&limit=10', {
      token: customer.token,
    });
    assert.ok(payments.items.some((item) => item.id === payment.id));

    const wallet = await api('/wallet', { token: customer.token });
    assert.equal(wallet.heldBalance, '0.00');
    assert.equal(
      wallet.availableBalance,
      '2.00',
      'Payment did not debit the correct amount from the wallet.',
    );

    const ledger = await api('/wallet/ledger?limit=100', {
      token: customer.token,
    });
    assert.ok(
      ledger.items.some((entry) => entry.paymentId === payment.id),
      'Payment ledger entries are missing.',
    );
    const transactions = await api('/wallet/transactions?page=1&limit=10', {
      token: customer.token,
    });
    assert.ok(Array.isArray(transactions.items));

    const fraudRejections = [];
    for (let attempt = 0; attempt < 5; attempt += 1) {
      fraudRejections.push(
        await api('/payments', {
          method: 'POST',
          token: customer.token,
          body: {
            ...requestBody,
            idempotencyKey: `${idempotencyKey}-fraud-${attempt}`,
          },
          expectedStatus: 201,
        }),
      );
    }
    assert.ok(
      fraudRejections
        .slice(0, 4)
        .every(
          (rejection) =>
            rejection.status === 'Rejected' &&
            rejection.rejectionReason === 'Insufficient available funds.',
        ),
      'Expected low-balance attempts to be rejected with a clear reason.',
    );
    assert.equal(fraudRejections[4]?.status, 'Rejected');
    assert.match(
      fraudRejections[4]?.rejectionReason ?? '',
      /More than 5 payment attempts/,
      'The sixth attempt should be rejected by the velocity rule.',
    );

    refundRequest = await api(`/payments/${payment.id}/refund-requests`, {
      method: 'POST',
      token: customer.token,
      body: { reason: 'Automated system-test verification' },
      expectedStatus: 201,
    });
    assert.equal(refundRequest.status, 'Pending');
    const refundRequests = await api(
      `/payments/${payment.id}/refund-requests`,
      { token: customer.token },
    );
    assert.ok(refundRequests.some((item) => item.id === refundRequest.id));
  });

  await step(t, 'ownership isolation and notifications', async () => {
    const other = await registerAndLogin('Customer', nonce, suffix + '-other');
    supportTicket = await api('/support/tickets', {
      method: 'POST',
      token: customer.token,
      body: {
        subject: `System test ${nonce}`,
        message: 'Please help with my account.',
      },
      expectedStatus: 201,
    });
    assert.equal(supportTicket.status, 'Open');
    assert.equal(supportTicket.messages.length, 1);
    assert.equal(supportTicket.messages[0].sender.id, customer.account.id);
    const customerTickets = await api('/support/tickets', {
      token: customer.token,
    });
    assert.ok(customerTickets.some((ticket) => ticket.id === supportTicket.id));
    const ticketThread = await api(`/support/tickets/${supportTicket.id}`, {
      token: customer.token,
    });
    assert.equal(
      ticketThread.messages[0].message,
      'Please help with my account.',
    );
    await api('/support/tickets', {
      method: 'POST',
      token: agent.token,
      body: {
        subject: 'Not allowed',
        message: 'Agents cannot open customer tickets.',
      },
      expectedStatus: 403,
    });
    assert.equal(
      (await api('/support/tickets', { token: other.token })).length,
      0,
    );
    await api(`/support/tickets/${supportTicket.id}`, {
      token: other.token,
      expectedStatus: 404,
    });
    await api(`/payments/${payment.id}`, {
      token: other.token,
      expectedStatus: 404,
    });

    const otherNotifications = await api('/notifications', {
      token: other.token,
    });
    assert.ok(Array.isArray(otherNotifications));
    assert.equal(otherNotifications.length, 0);

    const notifications = await waitForPaymentNotifications(
      customer.token,
      payment.id,
    );
    assert.ok(
      notifications.length >= 2,
      'Expected SMS and push notifications for the completed payment.',
    );
    const updated = await api(`/notifications/${notifications[0].id}/read`, {
      method: 'PATCH',
      token: customer.token,
    });
    assert.equal(updated.isRead, true);

    await api(`/notifications/${notifications[0].id}/read`, {
      method: 'PATCH',
      token: other.token,
      expectedStatus: 404,
    });
  });

  const support = await optionalStaffLogin('SUPPORT');
  const admin = await optionalStaffLogin('ADMIN');
  const staffToken = admin?.token ?? support?.token;

  if (staffToken) {
    await step(t, 'support search and reconciliation', async () => {
      assert.ok(payment.billerReference, 'Payment has no biller reference.');
      const matchingPayments = await api(
        `/support/payments?reference=${encodeURIComponent(payment.billerReference)}`,
        { token: staffToken },
      );
      assert.ok(
        matchingPayments.some((item) => item.id === payment.id),
        'Support search did not return the test payment.',
      );

      const supportPayment = await api(`/support/payments/${payment.id}`, {
        token: staffToken,
      });
      assert.equal(supportPayment.id, payment.id);

      const settlement = await api('/reconciliation/settlements', {
        method: 'POST',
        token: staffToken,
        body: {
          providerName: 'ElectroCo',
          fileName: `system-test-${nonce}.json`,
          settlementDate: cairoDateString(),
          rows: [
            {
              billerReference: payment.billerReference,
              amount: payment.totalAmount,
            },
          ],
        },
        expectedStatus: 201,
      });
      assert.equal(settlement.matchedCount, 1);
      assert.equal(settlement.mismatchedCount, 0);

      const report = await api(
        `/reconciliation/reports/${settlement.reportId}`,
        { token: staffToken },
      );
      assert.equal(report.id, settlement.reportId);
    });

    if (refundRequest?.id) {
      await step(t, 'refund review', async () => {
        const rejected = await api(
          `/support/refund-requests/${refundRequest.id}/reject`,
          {
            method: 'POST',
            token: staffToken,
            body: { reason: 'Automated system-test cleanup' },
            expectedStatus: 201,
          },
        );
        assert.equal(rejected.status, 'Rejected');
      });
    }
  } else {
    t.diagnostic(
      'Support/reconciliation success paths skipped; configure PAYLINK_SYSTEM_SUPPORT_EMAIL/PASSWORD or PAYLINK_SYSTEM_ADMIN_EMAIL/PASSWORD.',
    );
  }

  if (admin) {
    await step(t, 'admin support inbox and replies', async () => {
      const tickets = await api('/admin/support/tickets', {
        token: admin.token,
      });
      assert.ok(tickets.some((ticket) => ticket.id === supportTicket.id));
      const adminThread = await api(
        `/admin/support/tickets/${supportTicket.id}`,
        { token: admin.token },
      );
      assert.equal(adminThread.messages.length, 1);
      await api(`/admin/support/tickets/${supportTicket.id}/messages`, {
        method: 'POST',
        token: admin.token,
        body: { message: 'We received your request.' },
        expectedStatus: 201,
      });
      const customerThread = await api(`/support/tickets/${supportTicket.id}`, {
        token: customer.token,
      });
      assert.equal(customerThread.status, 'Answered');
      assert.equal(customerThread.messages.length, 2);
      assert.equal(
        customerThread.messages[1].message,
        'We received your request.',
      );
    });

    await step(t, 'admin operational read APIs', async () => {
      const limits = await api('/admin/limits', { token: admin.token });
      assert.ok(Array.isArray(limits));

      const auditLogs = await api('/admin/audit-logs?page=1&limit=5', {
        token: admin.token,
      });
      assert.ok(Array.isArray(auditLogs.items));

      const summary = await api('/admin/dashboard/daily-summary', {
        token: admin.token,
      });
      assert.equal(typeof summary, 'object');

      const failedNotifications = await api('/admin/notifications/failed', {
        token: admin.token,
      });
      assert.ok(Array.isArray(failedNotifications));
    });
  } else {
    t.diagnostic(
      'Admin success paths skipped; configure PAYLINK_SYSTEM_ADMIN_EMAIL and PAYLINK_SYSTEM_ADMIN_PASSWORD.',
    );
  }
});

async function step(t, name, run) {
  await run();
  t.diagnostic(`PASS ${name}`);
}

function cairoDateString(date = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Cairo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    })
      .formatToParts(date)
      .filter((part) => part.type !== 'literal')
      .map((part) => [part.type, part.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

async function registerAndLogin(accountType, nonce, suffix) {
  const phone = `+201${Date.now().toString().slice(-9)}${randomInt(100, 1000)}`;
  const credentials = {
    name: `PayLink System ${accountType}`,
    email: `paylink-system-${accountType.toLowerCase()}-${nonce}-${suffix}@example.test`,
    phone,
    password: `SystemTest-${randomUUID()}-Aa1!`,
    accountType,
  };
  await api('/auth/register', {
    method: 'POST',
    body: credentials,
    expectedStatus: 201,
  });
  const session = await api('/auth/login', {
    method: 'POST',
    body: { email: credentials.email, password: credentials.password },
  });
  assert.ok(session.accessToken, 'Login did not return an access token.');
  const account = await api('/auth/me', { token: session.accessToken });
  assert.equal(account.accountType, accountType);
  return { ...credentials, token: session.accessToken, account };
}

async function optionalStaffLogin(role) {
  const prefix =
    role === 'ADMIN' ? 'PAYLINK_SYSTEM_ADMIN' : 'PAYLINK_SYSTEM_SUPPORT';
  const email = process.env[`${prefix}_EMAIL`];
  const password = process.env[`${prefix}_PASSWORD`];
  if (!email && !password) return undefined;
  if (!email || !password) {
    throw new Error(
      `Both ${prefix}_EMAIL and ${prefix}_PASSWORD are required.`,
    );
  }
  const session = await api('/auth/login', {
    method: 'POST',
    body: { email, password },
  });
  assert.ok(
    session.accessToken,
    `${role} login did not return an access token.`,
  );
  const account = await api('/auth/me', { token: session.accessToken });
  assert.equal(account.accountType, role === 'ADMIN' ? 'Admin' : 'Support');
  return { token: session.accessToken };
}

function makeFields(service, suffix, phone) {
  const fields = {};
  const value = `9${suffix.replace(/\D/g, '').slice(-10).padStart(10, '0')}`;
  for (const field of service.inputFields ?? []) {
    if (field.isRequired) {
      fields[field.fieldName] = /phone|mobile|msisdn/i.test(field.fieldName)
        ? phone
        : value;
    }
  }
  assert.ok(
    Object.keys(fields).length > 0,
    `Service ${service.id} has no required input fields.`,
  );
  return fields;
}

async function waitForPaymentNotifications(token, paymentId) {
  const deadline = Date.now() + 15_000;
  let matches = [];
  while (Date.now() < deadline) {
    const notifications = await api('/notifications', { token });
    matches = notifications.filter((item) => item.paymentId === paymentId);
    if (matches.length >= 2) return matches;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return matches;
}

async function api(
  path,
  { method = 'GET', token, body, expectedStatus = 200 } = {},
) {
  const response = await fetch(new URL(path, baseUrl), {
    method,
    headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(30_000),
  });
  const text = await response.text();
  let result;
  try {
    result = text ? JSON.parse(text) : undefined;
  } catch {
    result = text;
  }
  if (response.status !== expectedStatus) {
    throw new Error(
      `${method} ${path}: expected HTTP ${expectedStatus}, received ${response.status}: ${JSON.stringify(result).slice(0, 500)}`,
    );
  }
  return result;
}

function moneyToCents(value) {
  const [whole, fraction = ''] = String(value).split('.');
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
}

function formatCents(value) {
  return `${value / 100n}.${String(value % 100n).padStart(2, '0')}`;
}
