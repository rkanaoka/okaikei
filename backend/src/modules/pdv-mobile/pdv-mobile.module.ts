import { Module } from '@nestjs/common';
import { AuthModule } from '@/modules/auth/auth.module';
import { PontoDeVendaModule } from '@/modules/ponto-de-venda/ponto-de-venda.module';
import { PdvAuthService } from './application/use-cases/pdv-auth.service';
import { PdvOperationsService } from './application/use-cases/pdv-operations.service';
import { PdvMenuService } from './application/use-cases/pdv-menu.service';
import { PDV_OPERATION_REPOSITORY_PORT } from './domain/repositories/pdv-operation-repository.port';
import { PrismaPdvOperationRepository } from './infrastructure/repositories/prisma-pdv-operation.repository';
import { PdvSessionGuard } from './infrastructure/guards/pdv-session.guard';
import { PdvMobileController } from '@/runtimes/api/controllers/pdv-mobile.controller';

/** API do pdvmobile-app: reaproveita as regras do PDV; acrescenta sessão própria e autorização por garçom. */
@Module({
  imports: [AuthModule, PontoDeVendaModule],
  controllers: [PdvMobileController],
  providers: [
    PdvAuthService,
    PdvOperationsService,
    PdvMenuService,
    PdvSessionGuard,
    { provide: PDV_OPERATION_REPOSITORY_PORT, useClass: PrismaPdvOperationRepository },
  ],
})
export class PdvMobileModule {}
