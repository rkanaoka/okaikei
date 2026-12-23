import { Module } from '@nestjs/common';
import { AuthModule } from '@/modules/auth/auth.module';
import { PontoDeVendaModule } from '@/modules/ponto-de-venda/ponto-de-venda.module';
import { CardapioDigitalService }    from './application/use-cases/cardapio-digital.service';
import { CardapioDigitalSettingsService } from './application/use-cases/cardapio-digital-settings.service';
import { CardapioOrderWriterService } from './application/use-cases/cardapio-order-writer.service';
import { DigitalPaymentService } from './application/use-cases/digital-payment.service';
import { DigitalPaymentSettingsService } from './application/use-cases/digital-payment-settings.service';
import { DigitalRefundService } from './application/use-cases/digital-refund.service';
import { ComandaRefundsController } from '@/runtimes/api/controllers/comanda-refunds.controller';
import { DIGITAL_PAYMENT_PROVIDERS } from './application/contracts/digital-payment-provider.port';
import { StripePaymentProvider } from './infrastructure/payment-providers/stripe-payment.provider';
import { CardapioPublicoController } from '@/runtimes/api/controllers/cardapio-publico.controller';
import { CardapioDigitalAdminController } from '@/runtimes/api/controllers/cardapio-digital-admin.controller';

@Module({
  imports: [AuthModule, PontoDeVendaModule],
  controllers: [CardapioPublicoController, CardapioDigitalAdminController, ComandaRefundsController],
  providers: [
    CardapioDigitalService,
    CardapioDigitalSettingsService,
    CardapioOrderWriterService,
    DigitalPaymentSettingsService,
    DigitalPaymentService,
    DigitalRefundService,
    StripePaymentProvider,
    // Integrações de pagamento digital disponíveis no admin — nova integração entra nesta lista
    { provide: DIGITAL_PAYMENT_PROVIDERS, useFactory: (stripe: StripePaymentProvider) => [stripe], inject: [StripePaymentProvider] },
  ],
})
export class CardapioDigitalModule {}
