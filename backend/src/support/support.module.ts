import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { CompanySupportController, SupportStaffController } from './support.controller';
import { SupportStaffGuard } from './support.guard';
import { SupportService } from './support.service';

@Module({
  imports: [BillingModule],
  controllers: [CompanySupportController, SupportStaffController],
  providers: [SupportService, SupportStaffGuard],
})
export class SupportModule {}
