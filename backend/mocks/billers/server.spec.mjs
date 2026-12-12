import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const serverFile = fileURLToPath(new URL('./server.mjs', import.meta.url));
const signingSecret = 'mock-test-electroco-secret';
const topUpNetCallbackSecret = 'mock-test-topupnet-callback-secret-32-bytes';

const providers = [
  {
    name: 'ElectroCo',
    paymentPath: '/v2/payments',
    statusPath: '/v2/payment-status',
    paymentBody: (reference, variant) => ({
      meter_id: `MTR-${variant}`,
      amount_piasters: 10000 + variant,
      reference,
    }),
    parseQueryStatus: (value) => value.status,
    paymentStatus: 'paid',
  },
  {
    name: 'AquaCo',
    paymentPath: '/soap',
    statusPath: '/soap',
    paymentBody: (reference, variant) =>
      `<Envelope><Body><Payment><WaterAccountNumber>W-${variant}</WaterAccountNumber><Amount>${100 + variant}.00</Amount><Reference>${reference}</Reference></Payment></Body></Envelope>`,
    parseQueryStatus: (value) => value.match(/<Status>(.*?)<\/Status>/)?.[1],
    paymentStatus: 'paid',
  },
  {
    name: 'TopUpNet',
    paymentPath: '/v1/payments',
    statusPath: '/v1/payment-status',
    paymentBody: (reference, variant, callbackUrl) => ({
      phone_number: `+2010123456${variant}`,
      amount: `${100 + variant}.00`,
      reference,
      callback_url: callbackUrl,
    }),
    parseQueryStatus: (value) => value.status,
    paymentStatus: 'accepted',
    queryStatus: 'success',
  },
];

for (const provider of providers) {
  test(`${provider.name} mock deduplicates, rejects conflicts, queries status, and survives restart`, async () => {
    const runtime = await startMock(provider.name);
    try {
      const reference = `PAY-${provider.name}-1`;
      const firstPayload = provider.paymentBody(
        reference,
        1,
        runtime.callbackUrl,
      );
      const [first, concurrentReplay] = await Promise.all([
        submitPayment(runtime, provider, firstPayload),
        submitPayment(runtime, provider, firstPayload),
      ]);
      assert.equal(first.status, provider.name === 'TopUpNet' ? 202 : 200);
      const firstBody = await first.text();
      assert.equal(concurrentReplay.status, first.status);
      assert.equal(await concurrentReplay.text(), firstBody);
      assert.equal(await paymentRecordCount(runtime.stateDirectory), 1);

      const conflict = await submitPayment(
        runtime,
        provider,
        provider.paymentBody(reference, 2, runtime.callbackUrl),
      );
      assert.equal(conflict.status, 409);
      assert.equal(await paymentRecordCount(runtime.stateDirectory), 1);

      const unknownStatus = await queryStatus(runtime, provider, 'PAY-unknown');
      assert.equal(unknownStatus.status, 200);
      assert.equal(
        provider.parseQueryStatus(await parseResponse(unknownStatus)),
        'not_found',
      );

      if (provider.name === 'TopUpNet') {
        await delay(40);
        assert.equal(runtime.callbackCount(), 1);
        assertSignedTopUpNetCallbacks(runtime);
      }
      const knownStatus = await queryStatus(runtime, provider, reference);
      assert.equal(knownStatus.status, 200);
      assert.equal(
        provider.parseQueryStatus(await parseResponse(knownStatus)),
        provider.queryStatus ?? provider.paymentStatus,
      );

      await runtime.restart();
      const replayAfterRestart = await submitPayment(
        runtime,
        provider,
        firstPayload,
      );
      assert.equal(replayAfterRestart.status, first.status);
      assert.equal(await replayAfterRestart.text(), firstBody);
      assert.equal(await paymentRecordCount(runtime.stateDirectory), 1);
      if (provider.name === 'TopUpNet') {
        assert.equal(runtime.callbackCount(), 1);
      }
    } finally {
      await runtime.close();
    }
  });
}

for (const [duplicateCallbacks, expectedCallbacks] of [
  [false, 1],
  [true, 2],
]) {
  test(`TopUpNet duplicate callback setting ${duplicateCallbacks} sends ${expectedCallbacks} callback(s) only once per payment`, async () => {
    const runtime = await startMock('TopUpNet', { duplicateCallbacks });
    try {
      const provider = providers.find(({ name }) => name === 'TopUpNet');
      const reference = `PAY-TOPUP-CALLBACK-${duplicateCallbacks}`;
      const payload = provider.paymentBody(reference, 3, runtime.callbackUrl);

      const [first, concurrentReplay] = await Promise.all([
        submitPayment(runtime, provider, payload),
        submitPayment(runtime, provider, payload),
      ]);
      assert.equal(first.status, 202);
      assert.equal(concurrentReplay.status, 202);
      await waitForCallbackCount(runtime, expectedCallbacks);
      assert.equal(runtime.callbackCount(), expectedCallbacks);

      const laterReplay = await submitPayment(runtime, provider, payload);
      assert.equal(laterReplay.status, 202);
      await delay(40);
      assert.equal(runtime.callbackCount(), expectedCallbacks);
    } finally {
      await runtime.close();
    }
  });
}

test('mock request JSON errors return safe HTTP 400 responses', async () => {
  for (const name of ['ElectroCo', 'TopUpNet']) {
    const runtime = await startMock(name);
    try {
      const provider = providers.find((candidate) => candidate.name === name);
      for (const [body, expectedMessage] of [
        ['{invalid', 'Invalid JSON request body.'],
        ['[]', 'Request body must be a JSON object.'],
      ]) {
        const path = name === 'ElectroCo' ? '/v2/payments' : '/v1/payments';
        const response = await sendProviderRequest(runtime, provider, path, body);
        assert.equal(response.status, 400);
        const responseText = await response.text();
        assert.deepEqual(JSON.parse(responseText), {
          message: expectedMessage,
        });
        assert.doesNotMatch(responseText, /SyntaxError|stack|server\.mjs|at\s/);
      }
    } finally {
      await runtime.close();
    }
  }
});

async function startMock(name, options = {}) {
  const stateDirectory = await mkdtemp(join(tmpdir(), 'paylink-mock-'));
  const port = await getFreePort();
  const callbackRequests = [];
  const callbackReceiver = createServer((request, response) => {
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      callbackRequests.push({
        body: Buffer.concat(chunks),
        timestamp: request.headers['x-timestamp'],
        signature: request.headers['x-signature'],
      });
      callbackReceiver.callbacks += 1;
      response.writeHead(204);
      response.end();
    });
  });
  callbackReceiver.callbacks = 0;
  callbackReceiver.listen(0, '127.0.0.1');
  await once(callbackReceiver, 'listening');
  const callbackPort = callbackReceiver.address().port;

  let child;
  let stderr = '';
  const start = async () => {
    child = spawn(process.execPath, [serverFile], {
      env: {
        ...process.env,
        BILLER_KIND: name,
        PORT: String(port),
        MOCK_DELAY_MS: '0',
        MOCK_STATE_DIR: stateDirectory,
        MOCK_FAIL_PAYMENTS: 'false',
        ELECTROCO_SIGNING_SECRET: signingSecret,
        TOPUPNET_CALLBACK_SECRET: topUpNetCallbackSecret,
        TOPUPNET_CALLBACK_DELAY_MS: '10',
        TOPUPNET_FINAL_STATUS: 'success',
        TOPUPNET_DUPLICATE_CALLBACK: String(options.duplicateCallbacks ?? false),
      },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    await waitForHealth(
      port,
      () => child.exitCode !== null,
      () => stderr,
    );
  };
  const stop = async () => {
    if (!child || child.exitCode !== null) {
      return;
    }
    const exited = once(child, 'exit');
    child.kill();
    await exited;
  };

  await start();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    callbackUrl: `http://127.0.0.1:${callbackPort}/callback`,
    callbackCount: () => callbackReceiver.callbacks,
    callbackRequests,
    stateDirectory,
    restart: async () => {
      await stop();
      await start();
    },
    close: async () => {
      await stop();
      callbackReceiver.close();
      await once(callbackReceiver, 'close');
      await rm(stateDirectory, { recursive: true, force: true });
    },
  };
}

async function submitPayment(runtime, provider, payload) {
  const body = typeof payload === 'string' ? payload : JSON.stringify(payload);
  return sendProviderRequest(runtime, provider, provider.paymentPath, body);
}

async function queryStatus(runtime, provider, reference) {
  const body =
    provider.name === 'AquaCo'
      ? `<Envelope><Body><PaymentStatus><Reference>${reference}</Reference></PaymentStatus></Body></Envelope>`
      : JSON.stringify({ reference });
  return sendProviderRequest(runtime, provider, provider.statusPath, body);
}

async function sendProviderRequest(runtime, provider, path, body) {
  const headers = {
    'content-type':
      provider.name === 'AquaCo'
        ? 'text/xml; charset=utf-8'
        : 'application/json',
  };
  if (provider.name === 'ElectroCo') {
    const timestamp = Date.now().toString();
    headers['x-timestamp'] = timestamp;
    headers['x-signature'] = createHmac('sha256', signingSecret)
      .update(`${timestamp}.${body}`)
      .digest('hex');
  }
  return fetch(`${runtime.baseUrl}${path}`, {
    method: 'POST',
    headers,
    body,
  });
}

function assertSignedTopUpNetCallbacks(runtime) {
  for (const callback of runtime.callbackRequests) {
    assert.equal(typeof callback.timestamp, 'string');
    assert.equal(typeof callback.signature, 'string');
    const expected = createHmac('sha256', topUpNetCallbackSecret)
      .update(`${callback.timestamp}.`)
      .update(callback.body)
      .digest('hex');
    assert.equal(callback.signature, expected);
    const payload = JSON.parse(callback.body.toString('utf8'));
    assert.deepEqual(Object.keys(payload).sort(), [
      'eventId',
      'reference',
      'status',
    ]);
  }
}

async function parseResponse(response) {
  const value = await response.text();
  return value.startsWith('<') ? value : JSON.parse(value);
}

async function paymentRecordCount(stateDirectory) {
  const contents = await readFile(
    join(stateDirectory, 'payments.json'),
    'utf8',
  );
  return JSON.parse(contents).length;
}

async function getFreePort() {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  server.close();
  await once(server, 'close');
  return port;
}

async function waitForHealth(port, hasExited, getStderr) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (hasExited()) {
      throw new Error(`Mock server exited during startup: ${getStderr()}`);
    }
    try {
      const response = await fetch(`http://127.0.0.1:${port}/health`);
      if (response.ok) {
        return;
      }
    } catch {
      await delay(25);
    }
  }
  throw new Error(`Mock server did not become healthy: ${getStderr()}`);
}

async function waitForCallbackCount(runtime, expected) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (runtime.callbackCount() >= expected) {
      assertSignedTopUpNetCallbacks(runtime);
      return;
    }
    await delay(10);
  }
  assert.equal(runtime.callbackCount(), expected);
}
