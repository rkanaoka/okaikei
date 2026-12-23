import { Body, Controller, ForbiddenException, Get, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { AuthService } from '@/modules/auth/application/use-cases/auth.service';
import { JwtAuthGuard, JwtPayload } from '@/modules/auth/infrastructure/guards/jwt-auth.guard';
import { CurrentUser } from '@/modules/auth/infrastructure/decorators/current-user.decorator';
import { DigitalRefundService } from '@/modules/cardapio-digital/application/use-cases/digital-refund.service';

// Exclusão de item pago online (com estorno). Fica no cardapio-digital porque fala com o provedor.
@Controller('comandas')
export class ComandaRefundsController {
  constructor(private readonly refunds: DigitalRefundService, private readonly auth: AuthService) {}

  @Get(':id/items/:itemId/estorno')
  preview(@Param('id') id: string, @Param('itemId') itemId: string) {
    return this.refunds.preview(id, itemId);
  }

  @Post(':id/items/:itemId/estorno')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  async refund(
    @Param('id') id: string,
    @Param('itemId') itemId: string,
    @Body() body: { reasonId: string; garcomId: string },
    @CurrentUser() user: JwtPayload,
  ) {
    if (user.role !== 'ADMIN') throw new ForbiddenException('Somente um administrador pode estornar um item pago.');
    const me = await this.auth.me(user.sub);
    return this.refunds.refundAndRemove(id, itemId, body, me.name);
  }
}
