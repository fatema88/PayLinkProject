import {
  Body,
  Controller,
  Delete,
  Get,
  Patch,
  Param,
  ParseIntPipe,
  Post,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { ApiOperation,
         ApiTags,
         ApiBearerAuth,

 } from '@nestjs/swagger';
import type { AuthenticatedAccount } from '../auth/auth.types';
import { BillerCatalogService } from './biller-catalog.service';

@ApiTags('billers')
@ApiBearerAuth('JWT-auth')
@Controller()
export class BillerCatalogController {
  constructor(private readonly billerCatalogService: BillerCatalogService) {}

  @Get('billers')
  @ApiOperation({ summary: 'List active billers and services' })
  listActive() {
    return this.billerCatalogService.listActive();
  }

  @Get('billers/:billerId')
  @ApiOperation({ summary: 'Get an active biller and its services' })
  getBiller(@Param('billerId', ParseIntPipe) billerId: number) {
    return this.billerCatalogService.getBiller(billerId);
  }

  @Get('billers/:billerId/services')
  @ApiOperation({ summary: 'List active services for a biller' })
  listBillerServices(@Param('billerId', ParseIntPipe) billerId: number) {
    return this.billerCatalogService.listBillerServices(billerId);
  }

  @Post('/admin/billers')
  @ApiOperation({ summary: 'Create a biller' })
  createBiller(
    @CurrentUser() actor: AuthenticatedAccount,
    @Body() body: unknown,
  ) {
    return this.billerCatalogService.createBiller(actor, body);
  }

  @Get('services/:serviceId')
  @ApiOperation({ summary: 'Get an active service and its required fields' })
  getService(@Param('serviceId', ParseIntPipe) serviceId: number) {
    return this.billerCatalogService.getService(serviceId);
  }

  @Post('admin/billers/:billerId/services')
  @ApiOperation({ summary: 'Create a service for a biller' })
  createService(
    @CurrentUser() actor: AuthenticatedAccount,
    @Param('billerId', ParseIntPipe) billerId: number,
    @Body() body: unknown,
  ) {
    return this.billerCatalogService.createService(actor, billerId, body);
  }

  @Patch('admin/billers/:billerId')
  @ApiOperation({ summary: 'Update a biller' })
  updateBiller(
    @CurrentUser() actor: AuthenticatedAccount,
    @Param('billerId', ParseIntPipe) billerId: number,
    @Body() body: unknown,
  ) {
    return this.billerCatalogService.updateBiller(actor, billerId, body);
  }

  @Patch('admin/services/:serviceId')
  @ApiOperation({ summary: 'Update a service' })
  updateService(
    @CurrentUser() actor: AuthenticatedAccount,
    @Param('serviceId', ParseIntPipe) serviceId: number,
    @Body() body: unknown,
  ) {
    return this.billerCatalogService.updateService(actor, serviceId, body);
  }

  @Delete('admin/services/:serviceId')
  @ApiOperation({ summary: 'Disable a service' })
  disableService(
    @CurrentUser() actor: AuthenticatedAccount,
    @Param('serviceId', ParseIntPipe) serviceId: number,
  ) {
    return this.billerCatalogService.disableService(actor, serviceId);
  }
}