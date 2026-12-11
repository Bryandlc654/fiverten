import { Module } from '@nestjs/common';
import {
  AdminBillingController,
  CompanyBillingController,
  PaypalWebhookController,
  PublicBillingController,
} from './billing.controller';
import { BillingService } from './billing.service';
import { PaypalCheckoutService } from './paypal-checkout.service';
import { PaypalService } from './paypal.service';

@Module({
  controllers: [
    AdminBillingController,
    CompanyBillingController,
    PublicBillingController,
    PaypalWebhookController,
  ],
  providers: [BillingService, PaypalService, PaypalCheckoutService],
  exports: [BillingService],
})
export class BillingModule {}
