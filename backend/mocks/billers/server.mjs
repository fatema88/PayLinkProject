import { createHmac, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';

const biller = process.env.BILLER_KIND;
const port = Number(process.env.PORT ?? defaultPort(biller));
const waterBills = new Map();

const server = createServer(async (request, response) => {
  if (request.url === '/health') {
    return sendJson(response, 200, { status: 'ok', biller });
  }

  try {
    await delay(configuredNumber('MOCK_DELAY_MS', 0));
    const body = await readBody(request);
    switch (biller) {
      case 'ElectroCo':
        return handleElectroCo(request, response, body);
      case 'AquaCo':
        return handleAquaCo(response, body);
      case 'TopUpNet':
        return handleTopUpNet(response, body);
      default:
        return sendJson(response, 500, { message: 'Unknown mock biller.' });
    }
  } catch (error) {
    return sendJson(response, 400, {
      message: error instanceof Error ? error.message : 'Invalid request.',
    });
  }
});

server.listen(port, '0.0.0.0');

function handleElectroCo(request, response, rawBody) {
  if (!verifyElectroSignature(request, rawBody)) {
    return sendJson(response, 401, {
      status: 'failed',
      message: 'Invalid signature.',
    });
  }
  const body = parseJson(rawBody);
  if (request.url === '/v2/inquiries') {
    if (body.meter_id === 'missing') {
      return sendJson(response, 200, { status: 'not_found' });
    }
    return sendJson(response, 200, {
      status: 'found',
      amount_piasters: 35000,
      reference: `ELEC-${body.meter_id}`,
    });
  }
  if (request.url === '/v2/payments') {
    if (process.env.MOCK_FAIL_PAYMENTS === 'true') {
      return sendJson(response, 200, {
        status: 'failed',
        reference: `ELEC-${body.reference}`,
        message: 'ElectroCo is configured to refuse payments.',
      });
    }
    return sendJson(response, 200, {
      status: 'paid',
      reference: `ELEC-${body.reference}`,
    });
  }
  return sendJson(response, 404, { message: 'Unknown ElectroCo endpoint.' });
}

function handleAquaCo(response, xml) {
  const accountNumber = xmlValue(xml, 'WaterAccountNumber');
  if (accountNumber === 'missing') {
    return sendXml(
      response,
      '<Envelope><Body><InquiryResponse><Found>false</Found><Message>Water account not found.</Message></InquiryResponse></Body></Envelope>',
    );
  }
  if (xml.includes('<Inquiry>')) {
    waterBills.set(accountNumber, '350.00');
    return sendXml(
      response,
      `<Envelope><Body><InquiryResponse><Found>true</Found><Amount>350.00</Amount><Reference>AQUA-${escapeXml(accountNumber)}</Reference></InquiryResponse></Body></Envelope>`,
    );
  }
  if (xml.includes('<Payment>')) {
    const amount = xmlValue(xml, 'Amount');
    const billAmount = waterBills.get(accountNumber) ?? '350.00';
    if (toMinorUnits(amount) > toMinorUnits(billAmount)) {
      return sendXml(
        response,
        '<Envelope><Body><PaymentResponse><Status>refused</Status><Message>Payment exceeds the bill amount.</Message><ErrorCode>OVERPAY</ErrorCode></PaymentResponse></Body></Envelope>',
      );
    }
    if (process.env.MOCK_FAIL_PAYMENTS === 'true') {
      return sendXml(
        response,
        '<Envelope><Body><PaymentResponse><Status>refused</Status><Message>AquaCo payment was refused.</Message><ErrorCode>DECLINED</ErrorCode></PaymentResponse></Body></Envelope>',
      );
    }
    return sendXml(
      response,
      `<Envelope><Body><PaymentResponse><Status>paid</Status><Reference>AQUA-${escapeXml(xmlValue(xml, 'Reference'))}</Reference></PaymentResponse></Body></Envelope>`,
    );
  }
  return sendXml(
    response,
    '<Envelope><Body><Fault>Unknown request.</Fault></Body></Envelope>',
    404,
  );
}

function handleTopUpNet(response, rawBody) {
  const body = parseJson(rawBody);
  if (body.phone_number === 'missing') {
    return sendJson(response, 200, {
      status: 'not_found',
      message: 'Mobile number not found.',
    });
  }
  if (body.reference === undefined) {
    return sendJson(response, 200, {
      status: 'found',
      amount: '100.00',
      reference: `TOPUP-${body.phone_number}`,
    });
  }
  const reference = `TOPUP-${body.reference}`;
  void sendTopUpCallback(body.callback_url, reference);
  return sendJson(response, 202, { status: 'accepted', reference });
}

async function sendTopUpCallback(callbackUrl, reference) {
  const callback = {
    eventId: `TOPUP-EVENT-${reference}`,
    reference,
    status: process.env.TOPUPNET_FINAL_STATUS ?? 'success',
  };
  const send = async () => {
    await delay(configuredNumber('TOPUPNET_CALLBACK_DELAY_MS', 1000));
    try {
      await fetch(callbackUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(callback),
      });
    } catch {
      return;
    }
  };
  void send();
  if (process.env.TOPUPNET_DUPLICATE_CALLBACK === 'true') {
    void send();
  }
}

function verifyElectroSignature(request, rawBody) {
  const timestamp = request.headers['x-timestamp'];
  const received = request.headers['x-signature'];
  const secret = process.env.ELECTROCO_SIGNING_SECRET;
  if (
    typeof timestamp !== 'string' ||
    typeof received !== 'string' ||
    !secret
  ) {
    return false;
  }
  const expected = createHmac('sha256', secret)
    .update(`${timestamp}.${rawBody}`)
    .digest('hex');
  const expectedBytes = Buffer.from(expected);
  const receivedBytes = Buffer.from(received);
  return (
    expectedBytes.length === receivedBytes.length &&
    timingSafeEqual(expectedBytes, receivedBytes)
  );
}

async function readBody(request) {
  let body = '';
  for await (const chunk of request) {
    body += chunk;
  }
  return body;
}

function parseJson(value) {
  const parsed = JSON.parse(value);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('Request body must be an object.');
  }
  return parsed;
}

function xmlValue(xml, name) {
  const value = xml.match(new RegExp(`<${name}>(.*?)</${name}>`))?.[1] ?? '';
  return value
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'");
}

function sendJson(response, status, value) {
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(JSON.stringify(value));
}

function sendXml(response, value, status = 200) {
  response.writeHead(status, { 'content-type': 'text/xml; charset=utf-8' });
  response.end(value);
}

function escapeXml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function toMinorUnits(value) {
  const [whole, fraction = ''] = String(value).split('.');
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
}

function configuredNumber(name, fallback) {
  const value = Number(process.env[name] ?? fallback);
  return Number.isSafeInteger(value) && value >= 0 ? value : fallback;
}

function defaultPort(name) {
  return name === 'ElectroCo' ? 4100 : name === 'AquaCo' ? 4200 : 4300;
}