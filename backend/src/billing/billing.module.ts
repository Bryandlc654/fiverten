import { Module } from '@nestjs/common';
import {
  AdminBillingController,
  AdminPaypalController,
  CompanyBillingController,
  PaypalWebhookController,
  PublicBillingController,
} from './billing.controller';
import { BillingService } from './billing.service';
import { PaypalCheckoutService } from './paypal-checkout.service';
import { PaypalConfigService } from './paypal-config.service';
import { PaypalService } from './paypal.service';

@Module({
  controllers: [
    AdminBillingController,
    AdminPaypalController,
    CompanyBillingController,
    PublicBillingController,
    PaypalWebhookController,
  ],
  providers: [BillingService, PaypalConfigService, PaypalService, PaypalCheckoutService],
  exports: [BillingService],
})
export class BillingModule {}
