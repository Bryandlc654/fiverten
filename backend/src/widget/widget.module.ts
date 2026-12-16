import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { WidgetController } from './widget.controller';

@Module({
  imports: [BillingModule],
  controllers: [WidgetController],
})
export class WidgetModule {}
