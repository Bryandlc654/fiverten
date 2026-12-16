import {
  BadRequestException,
  Body,
  Controller,
  DefaultValuePipe,
  Delete,
  ForbiddenException,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { PlatformAdmin } from '../auth/decorators/platform-admin.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { AllowSuspended } from '../auth/decorators/allow-suspended.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { StaffMfaGuard } from '../auth/guards/staff-mfa.guard';
import { PlatformAdminGuard } from '../auth/guards/platform-admin.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { BillingService } from './billing.service';
import { PaypalCheckoutService } from './paypal-checkout.service';
import { PaypalConfigService } from './paypal-config.service';
import { PaypalService, type PaypalWebhookEvent } from './paypal.service';
import {
  CancelSubscriptionDto,
  CaptureCheckoutDto,
  ChangePlanDto,
  CheckoutDto,
  CreatePaymentDto,
  PaypalConfigDto,
  PlanDto,
  UpdatePaymentDto,
  UpdatePlanDto,
  UpdateSubscriptionDto,
  UpsertSubscriptionDto,
} from './dto/billing.dto';

@Controller('admin')
@UseGuards(JwtAuthGuard, StaffMfaGuard, PlatformAdminGuard)
@PlatformAdmin()
export class AdminBillingController {
  constructor(private readonly billing: BillingService) {}

  @Get('billing/stats')
  stats() {
    return this.billing.stats();
  }

  @Get('plans')
  listPlans() {
    return this.billing.listPlans(true);
  }

  @Post('plans')
  createPlan(@Body() dto: PlanDto) {
    return this.billing.createPlan(dto);
  }

  @Patch('plans/:id')
  updatePlan(@Param('id') id: string, @Body() dto: UpdatePlanDto) {
    return this.billing.updatePlan(id, dto);
  }

  @Get('subscriptions')
  listSubscriptions(
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number,
    @Query('pageSize', new DefaultValuePipe(20), ParseIntPipe) pageSize: number,
    @Query('search') search?: string,
    @Query('status') status?: string,
  ) {
    return this.billing.listSubscriptions({ page, pageSize, search, status });
  }

  @Get('organizations/:id/subscription')
  getOrganizationSubscription(@Param('id') id: string) {
    return this.billing.getOrganizationSubscription(id);
  }

  @Put('organizations/:id/subscription')
  upsertOrganizationSubscription(
    @CurrentUser('userId') userId: string,
    @Param('id') id: string,
    @Body() dto: UpsertSubscriptionDto,
  ) {
    return this.billing.upsertOrganizationSubscription(id, dto, userId);
  }

  @Patch('subscriptions/:id')
  updateSubscription(
    @CurrentUser('userId') userId: string,
    @Param('id') id: string,
    @Body() dto: UpdateSubscriptionDto,
  ) {
    return this.billing.updateSubscription(id, dto, userId);
  }

  @Post('subscriptions/:id/cancel')
  cancelSubscription(
    @CurrentUser('userId') userId: string,
    @Param('id') id: string,
    @Body() dto: CancelSubscriptionDto,
  ) {
    return this.billing.cancelSubscription(id, dto, userId);
  }

  @Get('payments')
  listPayments(
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number,
    @Query('pageSize', new DefaultValuePipe(20), ParseIntPipe) pageSize: number,
    @Query('status') status?: string,
    @Query('organizationId') organizationId?: string,
  ) {
    return this.billing.listPayments({ page, pageSize, status, organizationId });
  }

  @Post('payments')
  createPayment(@CurrentUser('userId') userId: string, @Body() dto: CreatePaymentDto) {
    return this.billing.createPayment(dto, userId);
  }

  @Patch('payments/:id')
  updatePayment(@Param('id') id: string, @Body() dto: UpdatePaymentDto) {
    return this.billing.updatePayment(id, dto);
  }
}

/** Credenciales de PayPal. El secreto se puede escribir, pero nunca se devuelve. */
@Controller('admin/billing/paypal')
@UseGuards(JwtAuthGuard, StaffMfaGuard, PlatformAdminGuard)
@PlatformAdmin()
export class AdminPaypalController {
  constructor(
    private readonly settings: PaypalConfigService,
    private readonly paypal: PaypalService,
  ) {}

  @Get()
  async get() {
    const { clientSecret, ...config } = await this.settings.current();
    return {
      ...config,
      hasSecret: Boolean(clientSecret),
      enabled: Boolean(config.clientId && clientSecret),
    };
  }

  /** Comprueba las credenciales con PayPal y, solo si son válidas, las guarda. */
  @Put()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async save(@CurrentUser('userId') userId: string, @Body() dto: PaypalConfigDto) {
    const current = await this.settings.current();
    const sameApp = current.clientId === dto.clientId && current.environment === dto.environment;
    const clientSecret = dto.clientSecret || (sameApp ? current.clientSecret : '');
    if (!clientSecret) {
      throw new BadRequestException('Indica el Secret de la app de PayPal');
    }
    if (dto.environment === 'live' && !dto.webhookId) {
      throw new BadRequestException('El Webhook ID es obligatorio para cobrar en real (Live)');
    }
    const credentials = {
      environment: dto.environment,
      clientId: dto.clientId,
      clientSecret,
      webhookId: dto.webhookId ?? '',
      brandName: dto.brandName || 'FIVERTEN',
    };
    await this.paypal.verifyCredentials(credentials);
    await this.settings.save(credentials, userId);
    return this.get();
  }

  /** Borra las credenciales del panel (vuelve a las del servidor, si las hay). */
  @Delete()
  async clear(@CurrentUser('userId') userId: string) {
    await this.settings.clear(userId);
    return this.get();
  }
}

@Controller('organizations/me')
@UseGuards(JwtAuthGuard, RolesGuard)
@AllowSuspended()
export class CompanyBillingController {
  constructor(
    private readonly billing: BillingService,
    private readonly checkout: PaypalCheckoutService,
  ) {}

  @Get('subscription')
  async subscription(@CurrentUser('organizationId') orgId: string | null) {
    return this.billing.companySubscription(
      this.requireOrg(orgId),
      await this.checkout.publicConfig(),
    );
  }

  /** Crea la orden de PayPal y devuelve el enlace al que redirigir al comprador. */
  @Post('subscription/checkout')
  @HttpCode(HttpStatus.OK)
  @Roles('admin')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  startCheckout(
    @CurrentUser('organizationId') orgId: string | null,
    @CurrentUser('userId') userId: string,
    @Body() dto: CheckoutDto,
  ) {
    return this.checkout.startCheckout(
      this.requireOrg(orgId),
      userId,
      dto.planId,
      dto.billingCycle ?? 'monthly',
    );
  }

  /** El comprador vuelve de PayPal: se cobra la orden y se activa el plan. */
  @Post('subscription/checkout/capture')
  @HttpCode(HttpStatus.OK)
  @Roles('admin')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  captureCheckout(
    @CurrentUser('organizationId') orgId: string | null,
    @Body() dto: CaptureCheckoutDto,
  ) {
    return this.checkout.captureCheckout(this.requireOrg(orgId), dto.orderId);
  }

  @Post('subscription/change')
  @HttpCode(HttpStatus.OK)
  @Roles('admin')
  changePlan(
    @CurrentUser('organizationId') orgId: string | null,
    @CurrentUser('userId') userId: string,
    @Body() dto: ChangePlanDto,
  ) {
    return this.billing.changeCompanyPlan(this.requireOrg(orgId), userId, dto.planId);
  }

  @Get('payments')
  payments(
    @CurrentUser('organizationId') orgId: string | null,
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number,
    @Query('pageSize', new DefaultValuePipe(20), ParseIntPipe) pageSize: number,
  ) {
    return this.billing.companyPayments(this.requireOrg(orgId), { page, pageSize });
  }

  private requireOrg(orgId: string | null): string {
    if (!orgId) {
      throw new ForbiddenException('La cuenta no está asociada a ninguna empresa');
    }
    return orgId;
  }
}

@Controller('public')
export class PublicBillingController {
  constructor(private readonly billing: BillingService) {}

  @Get('plans')
  @Header('Cache-Control', 'public, max-age=300, stale-while-revalidate=900')
  async plans() {
    const result = await this.billing.listPlans(false);
    return { plans: result.plans.filter((plan) => plan.isPublic) };
  }
}

/** Webhooks de PayPal. Sin autenticación: la firma se verifica con la API de PayPal. */
@Controller('billing/paypal')
@SkipThrottle()
export class PaypalWebhookController {
  constructor(private readonly checkout: PaypalCheckoutService) {}

  @Post('webhook')
  @HttpCode(HttpStatus.OK)
  webhook(@Req() req: Request, @Body() event: PaypalWebhookEvent) {
    const headers: Record<string, string | undefined> = {};
    for (const [key, value] of Object.entries(req.headers)) {
      headers[key.toLowerCase()] = Array.isArray(value) ? value[0] : value;
    }
    return this.checkout.handleWebhook(headers, event);
  }
}
