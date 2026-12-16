import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { AnalyticsService } from './analytics.service';
import { CompanyAnalyticsController, PublicAnalyticsController } from './analytics.controller';

@Module({
  imports: [BillingModule],
  controllers: [CompanyAnalyticsController, PublicAnalyticsController],
  providers: [AnalyticsService],
  exports: [AnalyticsService],
})
export class AnalyticsModule {}
