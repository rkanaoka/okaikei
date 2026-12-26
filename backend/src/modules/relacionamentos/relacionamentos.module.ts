import { Module } from '@nestjs/common';
import { AuthModule } from '@/modules/auth/auth.module';
import { CUSTOMER_REPOSITORY_PORT } from './domain/repositories/customer-repository.port';
import { LOYALTY_REPOSITORY_PORT }  from './domain/repositories/loyalty-repository.port';
import { CustomersService } from './application/use-cases/customers.service';
import { LoyaltyService }   from './application/use-cases/loyalty.service';
import { PrismaCustomerRepository } from './infrastructure/repositories/prisma-customer.repository';
import { PrismaLoyaltyRepository }  from './infrastructure/repositories/prisma-loyalty.repository';
import { CustomersController } from '@/runtimes/api/controllers/customers.controller';
import { LoyaltyController }   from '@/runtimes/api/controllers/loyalty.controller';

@Module({
  imports: [AuthModule],
  controllers: [CustomersController, LoyaltyController],
  providers: [
    CustomersService,
    LoyaltyService,
    { provide: CUSTOMER_REPOSITORY_PORT, useClass: PrismaCustomerRepository },
    { provide: LOYALTY_REPOSITORY_PORT,  useClass: PrismaLoyaltyRepository },
  ],
  exports: [CustomersService, LoyaltyService],
})
export class RelacionamentosModule {}
