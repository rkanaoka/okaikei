import { Module } from '@nestjs/common';
import { AuthModule } from '@/modules/auth/auth.module';
import { PontoDeVendaModule } from '@/modules/ponto-de-venda/ponto-de-venda.module';
import { CardapioDigitalService }    from './application/use-cases/cardapio-digital.service';
import { CardapioDigitalSettingsService } from './application/use-cases/cardapio-digital-settings.service';
import { CardapioPublicoController } from '@/runtimes/api/controllers/cardapio-publico.controller';
import { CardapioDigitalAdminController } from '@/runtimes/api/controllers/cardapio-digital-admin.controller';

@Module({
  imports: [AuthModule, PontoDeVendaModule],
  controllers: [CardapioPublicoController, CardapioDigitalAdminController],
  providers: [CardapioDigitalService, CardapioDigitalSettingsService],
})
export class CardapioDigitalModule {}
