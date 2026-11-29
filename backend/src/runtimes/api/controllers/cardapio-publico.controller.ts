import {
  Controller, Get, Post, Param, Body, HttpCode, UseGuards, Query, Res, NotFoundException,
} from '@nestjs/common';
import { CardapioDigitalService } from '@/modules/cardapio-digital/application/use-cases/cardapio-digital.service';
import { ApiKeyGuard }            from '@/modules/cardapio-digital/guards/api-key.guard';

@Controller('cardapio')
@UseGuards(ApiKeyGuard)
export class CardapioPublicoController {
  constructor(private readonly service: CardapioDigitalService) {}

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

  /** POST /cardapio/pedido — cria uma comanda recebida da VPS */
  @Post('pedido')
  @HttpCode(201)
  createPedido(
    @Body() body: {
      customerName: string;
      tableToken?: string;
      tableId?: string;
      tableNumber?: string;
      items: Array<{ menuItemId: string; qty: number; notes?: string; selectedOptionIds?: string[] }>;
    },
  ) {
    return this.service.createPedido(body);
  }

  /** GET /cardapio/comanda/:token — status da comanda pelo UUID */
  @Get('comanda/:token')
  getComanda(@Param('token') token: string) {
    return this.service.getComanda(token);
  }

  /** POST /cardapio/comanda/:token/items — adiciona itens à comanda existente */
  @Post('comanda/:token/items')
  @HttpCode(201)
  addItems(
    @Param('token') token: string,
    @Body() body: { items: Array<{ menuItemId: string; qty: number; notes?: string; selectedOptionIds?: string[] }> },
  ) {
    return this.service.addItems(token, body);
  }
}
