import {
  Controller, Get, Post, Param, Body, HttpCode, UseGuards, Query, Res, NotFoundException,
} from '@nestjs/common';
import { CardapioDigitalService } from '@/modules/cardapio-digital/application/use-cases/cardapio-digital.service';
import { ApiKeyGuard }            from '@/modules/cardapio-digital/guards/api-key.guard';
import { DigitalPaymentService }  from '@/modules/cardapio-digital/application/use-cases/digital-payment.service';

type PedidoItemBody = { menuItemId: string; qty: number; notes?: string; selectedOptionIds?: string[] };

/** Pedido de mesa com pagamento digital: 202 (aguardando pagamento) em vez de 201 (comanda criada). */
function withPaymentStatus<T>(result: T, reply: any): T {
  if ((result as any)?.paymentRequired) reply.status(202);
  return result;
}

@Controller('cardapio')
@UseGuards(ApiKeyGuard)
export class CardapioPublicoController {
  constructor(
    private readonly service: CardapioDigitalService,
    private readonly payments: DigitalPaymentService,
  ) {}

  /** GET /cardapio/menu — cardápio completo para a VPS cachear */
  @Get('menu')
  getMenu() {
    return this.service.getMenu();
  }

  /** GET /cardapio/images/:id?size=sm|lg — foto do item em binário (a VPS cacheia) */
  @Get('images/:id')
  async getImage(@Param('id') id: string, @Query('size') size: string, @Res() reply: any) {
    const img = await this.service.getImage(id, size === 'sm' ? 'sm' : 'lg');
    if (!img) throw new NotFoundException('Foto não encontrada');
    reply.header('Content-Type', img.contentType).header('Cache-Control', 'public, max-age=300').send(img.body);
  }

  /** POST /cardapio/mesa/acesso — troca o código do QR permanente por um código de acesso temporário */
  @Post('mesa/acesso')
  @HttpCode(201)
  createMesaAccess(@Body() body: { qrToken?: string }) {
    return this.service.createMesaAccess(String(body?.qrToken ?? ''));
  }

  /**
   * POST /cardapio/pedido — cria uma comanda recebida da VPS.
   * Mesa com pagamento digital → 202 { paymentRequired, paymentId, checkoutUrl }: nada vai
   * para a cozinha até o pagamento ser aprovado.
   */
  @Post('pedido')
  @HttpCode(201)
  async createPedido(
    @Body() body: {
      customerName: string;
      tableToken?: string;
      tableId?: string;
      tableNumber?: string;
      returnUrl?: string;
      items: PedidoItemBody[];
    },
    @Res({ passthrough: true }) reply: any,
  ) {
    return withPaymentStatus(await this.service.createPedido(body), reply);
  }

  /** GET /cardapio/comanda/:token — status da comanda pelo UUID */
  @Get('comanda/:token')
  getComanda(@Param('token') token: string) {
    return this.service.getComanda(token);
  }

  /** POST /cardapio/comanda/:token/items — adiciona itens à comanda existente */
  @Post('comanda/:token/items')
  @HttpCode(201)
  async addItems(
    @Param('token') token: string,
    @Body() body: { items: PedidoItemBody[]; returnUrl?: string },
    @Res({ passthrough: true }) reply: any,
  ) {
    return withPaymentStatus(await this.service.addItems(token, body), reply);
  }

  // ── Pagamento digital ─────────────────────────────────────────────────────

  /** GET /cardapio/pagamentos/:id — estado do pagamento (consulta o provedor se ainda pendente) */
  @Get('pagamentos/:id')
  getPagamento(@Param('id') id: string) {
    return this.payments.getStatus(id);
  }

  /** POST /cardapio/pagamentos/:id/cancelar — cliente desistiu / voltou do checkout sem pagar */
  @Post('pagamentos/:id/cancelar')
  @HttpCode(200)
  cancelarPagamento(@Param('id') id: string) {
    return this.payments.cancel(id);
  }

  /**
   * POST /cardapio/pagamentos/webhook/:provider — webhook do provedor repassado pela VPS.
   * Corpo: { payload: <corpo bruto, como recebido>, signature: <cabeçalho de assinatura> }.
   * A assinatura é validada aqui (o segredo fica só no restaurante).
   */
  @Post('pagamentos/webhook/:provider')
  @HttpCode(200)
  webhook(@Param('provider') provider: string, @Body() body: { payload?: string; signature?: string }) {
    return this.payments.handleWebhook(provider, String(body?.payload ?? ''), String(body?.signature ?? ''));
  }
}
