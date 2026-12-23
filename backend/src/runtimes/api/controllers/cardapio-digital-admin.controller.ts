import { Body, Controller, Get, HttpCode, Post, Put, Query, UseGuards } from '@nestjs/common';
import {
  CardapioDigitalSettingsService,
  DigitalMenuSettings,
} from '@/modules/cardapio-digital/application/use-cases/cardapio-digital-settings.service';
import {
  DigitalPaymentSettingsService, DigitalPaymentSaveDto,
} from '@/modules/cardapio-digital/application/use-cases/digital-payment-settings.service';
import { DigitalPaymentService } from '@/modules/cardapio-digital/application/use-cases/digital-payment.service';
import { JwtAuthGuard } from '@/modules/auth/infrastructure/guards/jwt-auth.guard';
import { PermissionsGuard, RequirePermission } from '@/modules/auth/infrastructure/guards/permissions.guard';

/** Admin > Cardápio > Cardápio digital — vitrine do cardapio-app (boas-vindas, ofertas, destaques...). */
@Controller('cardapio-digital')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@RequirePermission('cardapio')
export class CardapioDigitalAdminController {
  constructor(
    private readonly settings: CardapioDigitalSettingsService,
    private readonly paymentSettings: DigitalPaymentSettingsService,
    private readonly payments: DigitalPaymentService,
  ) {}

  @Get('settings')
  get() {
    return this.settings.getForAdmin();
  }

  @Put('settings')
  save(@Body() body: Partial<DigitalMenuSettings>) {
    return this.settings.save(body);
  }

  // ── Aba "Pagamento digital" ───────────────────────────────────────────────

  @Get('pagamento')
  async getPagamento() {
    return { settings: await this.paymentSettings.getForAdmin(), providers: this.payments.listProviders() };
  }

  @Put('pagamento')
  savePagamento(@Body() body: DigitalPaymentSaveDto) {
    return this.paymentSettings.save(body);
  }

  @Post('pagamento/testar')
  @HttpCode(200)
  testarPagamento(@Body() body: { provider?: string }) {
    return this.payments.testConnection(body?.provider);
  }

  /** Usado pelo relatório de Pedidos — por isso a permissão é a de relatórios, não a do cardápio. */
  @Get('pagamento/nao-concluidos')
  @RequirePermission('relatorios')
  pedidosNaoConcluidos(@Query('from') from?: string, @Query('to') to?: string) {
    return this.payments.listUnfinished(from, to);
  }

  @Get('pagamento/historico')
  historicoPagamento(@Query('limit') limit?: string) {
    return this.payments.listRecent(Number(limit) || 50);
  }
}
