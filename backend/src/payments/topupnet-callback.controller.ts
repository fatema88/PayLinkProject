import {
  Body,
  BadRequestException,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import type { Request } from 'express';
import { PaymentsService } from './payments.service';
import { verifyTopUpNetCallbackSignature } from './payment-security';

@Public()
@Controller('callbacks')
export class TopUpNetCallbackController {
  constructor(private readonly paymentsService: PaymentsService) {}

  @Post('topupnet')
  @HttpCode(HttpStatus.OK)
  async receive(
    @Req() request: RawBodyRequest<Request>,
    @Body() body: unknown,
  ): Promise<{ received: true; duplicate: boolean; outcome: string }> {
    const rawBody = request.rawBody;
    const timestamp = request.headers['x-timestamp'];
    const signature = request.headers['x-signature'];
    if (
      !rawBody ||
      !verifyTopUpNetCallbackSignature(
        rawBody,
        typeof timestamp === 'string' ? timestamp : undefined,
        typeof signature === 'string' ? signature : undefined,
        process.env['TOPUPNET_CALLBACK_SECRET'],
      )
    ) {
      throw new UnauthorizedException('Invalid callback signature.');
    }

    const result = await this.paymentsService.processTopUpNetCallback(
      body,
      rawBody,
    );
    if (result.outcome === 'unknown_reference') {
      throw new NotFoundException('Callback reference was not found.');
    }
    if (result.outcome === 'rejected') {
      throw new BadRequestException('Callback does not match an active payment.');
    }
    return result;
  }
}
