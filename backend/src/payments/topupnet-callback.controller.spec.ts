import {
  BadRequestException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { jest } from '@jest/globals';
import { signTopUpNetCallback } from './payment-security';
import { TopUpNetCallbackController } from './topupnet-callback.controller';
import type { PaymentsService } from './payments.service';

describe('TopUpNetCallbackController', () => {
  const secret = 'controller-test-topupnet-secret-with-32-bytes';
  const originalSecret = process.env['TOPUPNET_CALLBACK_SECRET'];
  let processCallback: jest.Mock;
  let controller: TopUpNetCallbackController;

  beforeEach(() => {
    process.env['TOPUPNET_CALLBACK_SECRET'] = secret;
    processCallback = jest.fn().mockResolvedValue({
      received: true,
      duplicate: false,
      outcome: 'applied',
    });
    controller = new TopUpNetCallbackController({
      processTopUpNetCallback: processCallback,
    } as unknown as PaymentsService);
  });

  afterEach(() => {
    if (originalSecret === undefined) {
      delete process.env['TOPUPNET_CALLBACK_SECRET'];
    } else {
      process.env['TOPUPNET_CALLBACK_SECRET'] = originalSecret;
    }
  });

  it('accepts a valid signed raw callback', async () => {
    const body = {
      eventId: 'event-1',
      reference: 'TOPUP-PAY-51',
      status: 'success',
    };
    const rawBody = Buffer.from(JSON.stringify(body));
    const timestamp = Date.now().toString();
    const request = {
      rawBody,
      headers: {
        'x-timestamp': timestamp,
        'x-signature': signTopUpNetCallback(rawBody, timestamp, secret),
      },
    };

    await expect(controller.receive(request as never, body)).resolves.toEqual({
      received: true,
      duplicate: false,
      outcome: 'applied',
    });
    expect(processCallback).toHaveBeenCalledWith(body, rawBody);
  });

  it('rejects missing and invalid signatures before processing', async () => {
    const body = {
      eventId: 'event-1',
      reference: 'TOPUP-PAY-51',
      status: 'success',
    };
    const rawBody = Buffer.from(JSON.stringify(body));
    const request = {
      rawBody,
      headers: { 'x-timestamp': Date.now().toString() },
    };

    await expect(
      controller.receive(request as never, body),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(processCallback).not.toHaveBeenCalled();
  });

  it('maps safely rejected callback references to client errors', async () => {
    const body = {
      eventId: 'event-unknown',
      reference: 'TOPUP-PAY-999',
      status: 'success',
    };
    const rawBody = Buffer.from(JSON.stringify(body));
    const timestamp = Date.now().toString();
    const request = {
      rawBody,
      headers: {
        'x-timestamp': timestamp,
        'x-signature': signTopUpNetCallback(rawBody, timestamp, secret),
      },
    };
    processCallback.mockResolvedValue({
      received: true,
      duplicate: false,
      outcome: 'unknown_reference',
    });

    await expect(
      controller.receive(request as never, body),
    ).rejects.toBeInstanceOf(NotFoundException);

    processCallback.mockResolvedValue({
      received: true,
      duplicate: false,
      outcome: 'rejected',
    });
    await expect(
      controller.receive(request as never, body),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
