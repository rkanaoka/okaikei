import {
  Controller, Get, Post, Put, Delete, Param, Body, Query, HttpCode, UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '@/modules/auth/infrastructure/guards/jwt-auth.guard';
import { PermissionsGuard, RequirePermission } from '@/modules/auth/infrastructure/guards/permissions.guard';
import { ComandaHistoryService } from '@/modules/ponto-de-venda/application/use-cases/comanda-history.service';
import { OrdersService } from '@/modules/ponto-de-venda/application/use-cases/orders.service';
import { LoyaltyChoices } from '@/modules/relacionamentos/domain/value-objects/loyalty-rules';
import { ComandaStatus } from '@prisma/client';

@Controller('comandas')
export class OrdersController {
  constructor(private readonly orders: OrdersService, private readonly history: ComandaHistoryService) {}

  /** Detalhamento da venda (Admin › Relatórios › Pedidos). */
  @Get(':id/history')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('relatorios')
  getHistory(@Param('id') id: string) {
    return this.history.get(id);
  }

  @Get()
  list(@Query('status') status?: ComandaStatus, @Query('caixa') caixa?: string) {
    // caixa=atual: só o que pertence à tela do frente de caixa aberto
    return caixa === 'atual' ? this.orders.listCurrentSession() : this.orders.listComandas(status);
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.orders.getComanda(id);
  }

  @Post()
  open(@Body() body: {
    tableId?: string;
    customerName?: string;
    userId?: string;
    notes?: string;
  }) {
    return this.orders.openComanda(body);
  }

  @Post(':id/items')
  @HttpCode(201)
  addItems(
    @Param('id') id: string,
    @Body() body: {
      items: Array<{ menuItemId: string; quantity: number; notes?: string }>;
      print?: boolean;
    },
  ) {
    return this.orders.addItems(id, body);
  }

  @Delete(':id/items/:itemId')
  @HttpCode(200)
  removeItem(
    @Param('id') id: string,
    @Param('itemId') itemId: string,
    @Body() body: { reasonId: string; garcomId: string },
  ) {
    return this.orders.removeItem(id, itemId, body);
  }

  @Post(':id/transfer-items')
  @HttpCode(200)
  transferItems(
    @Param('id') id: string,
    @Body() body: { itemIds: string[]; targetComandaId: string },
  ) {
    return this.orders.transferItems(id, body);
  }

  @Put(':id/table')
  changeTable(@Param('id') id: string, @Body() body: { tableId: string }) {
    return this.orders.changeTable(id, body);
  }

  /** Cliente identificado no Caixa; customerId null remove. */
  @Put(':id/customer')
  setCustomer(@Param('id') id: string, @Body() body: { customerId: string | null }) {
    return this.orders.setCustomer(id, body?.customerId ?? null);
  }

  /** Totais do fechamento sem gravar nada (inclui os benefícios de fidelidade do cliente). */
  @Post(':id/preview-close')
  @HttpCode(200)
  previewClose(
    @Param('id') id: string,
    @Body() body: {
      surchargeType?: string; surchargeValue?: number; discountType?: string; discountValue?: number;
      voucherId?: string; partnershipId?: string; loyalty?: LoyaltyChoices;
    },
  ) {
    return this.orders.previewClose(id, body ?? {});
  }

  @Post(':id/print-summary')
  @HttpCode(200)
  printSummary(@Param('id') id: string) {
    return this.orders.printSummary(id);
  }

  @Post('merge-table')
  @HttpCode(200)
  mergeTable(@Body() body: { tableId: string }) {
    return this.orders.mergeTableComandas(body.tableId);
  }

  @Post(':id/pay')
  @HttpCode(200)
  close(
    @Param('id') id: string,
    @Body() body: {
      surchargeType?:  string;
      surchargeValue?: number;
      discountType?:   string;
      discountValue?:  number;
      voucherId?:      string;
      partnershipId?:  string;
      closedByGarcomId?: string;
      discountReasonId?: string;
      loyalty?: LoyaltyChoices;
      payments: Array<{ method: string; amount: number; notes?: string }>;
      printReceipt?: boolean;
    },
  ) {
    return this.orders.closeComanda(id, body);
  }
}
