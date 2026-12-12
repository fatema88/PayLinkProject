import { BadRequestException } from '@nestjs/common';

export type TopUpNetCallbackStatus = 'success' | 'failed' | 'pending';

export interface TopUpNetCallback {
  eventId: string;
  reference: string;
  status: TopUpNetCallbackStatus;
}

export function parseTopUpNetCallback(input: unknown): TopUpNetCallback {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new BadRequestException('Callback body must be an object.');
  }
  const body = input as Record<string, unknown>;
  if (
    Object.keys(body).some(
      (key) => key !== 'eventId' && key !== 'reference' && key !== 'status',
    )
  ) {
    throw new BadRequestException('Callback body contains unsupported fields.');
  }
  if (
    typeof body['eventId'] !== 'string' ||
    body['eventId'].trim().length === 0 ||
    body['eventId'].length > 200 ||
    body['eventId'].includes('\0')
  ) {
    throw new BadRequestException('Callback eventId is invalid.');
  }
  if (
    typeof body['reference'] !== 'string' ||
    body['reference'].trim().length === 0 ||
    body['reference'].length > 200 ||
    body['reference'].includes('\0')
  ) {
    throw new BadRequestException('Callback reference is invalid.');
  }
  if (
    body['status'] !== 'success' &&
    body['status'] !== 'failed' &&
    body['status'] !== 'pending'
  ) {
    throw new BadRequestException('Callback status is unsupported.');
  }

  return {
    eventId: body['eventId'],
    reference: body['reference'],
    status: body['status'],
  };
}
