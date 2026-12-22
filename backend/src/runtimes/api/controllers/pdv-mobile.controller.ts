import { Body, Controller, Get, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { ApiKeyGuard } from '@/modules/cardapio-digital/guards/api-key.guard';
import { PdvAuthService } from '@/modules/pdv-mobile/application/use-cases/pdv-auth.service';
import { PdvOperationsService } from '@/modules/pdv-mobile/application/use-cases/pdv-operations.service';
import { PdvMenuService } from '@/modules/pdv-mobile/application/use-cases/pdv-menu.service';
import { PdvSessionGuard } from '@/modules/pdv-mobile/infrastructure/guards/pdv-session.guard';

/** IP do cliente final repassado pelo nginx do pdvmobile-app (confiável porque a chamada já exige a x-api-key). */
const clientIp = (req: any): string => String(req.headers['x-real-ip'] ?? req.ip ?? 'desconhecido');

/**
 * API do pdvmobile-app (VPS → backend local via WireGuard).
 * Duas camadas: x-api-key (só a VPS chama) + sessão do usuário (60 min). Operações exigem ainda o
 * código do garçom, conferido no service.
 */
@Controller('pdv-mobile')
@UseGuards(ApiKeyGuard)
export class PdvMobileController {
  constructor(
    private readonly auth: PdvAuthService,
    private readonly pdv: PdvOperationsService,
    private readonly menu: PdvMenuService,
  ) {}

  // ── Sessão ───────────────────────────────────────────────────────────────
  @Post('auth/login')
  @HttpCode(200)
  login(@Body() body: any, @Req() req: any) {
    return this.auth.loginPassword(body?.username, body?.password, clientIp(req));
  }

  @Post('auth/google')
  @HttpCode(200)
  google(@Body() body: any, @Req() req: any) {
    return this.auth.loginGoogle(body?.idToken, clientIp(req));
  }

  @Get('auth/me')
  @UseGuards(PdvSessionGuard)
  me(@Req() req: any) {
    return req.pdvUser;
  }

  // ── Cardápio (permissão 'pdvmobile-cardapio'; sem código de garçom) ───────
  @Get('menu')
  @UseGuards(PdvSessionGuard)
  getMenu(@Req() req: any) {
    return this.menu.get(req.pdvUser);
  }

  @Post('menu/items/:id/available')
  @HttpCode(200)
  @UseGuards(PdvSessionGuard)
  setItemAvailable(@Param('id') id: string, @Body() body: any, @Req() req: any) {
    return this.menu.setItemAvailable(req.pdvUser, id, body);
  }

  @Post('menu/categories/:id/visible')
  @HttpCode(200)
  @UseGuards(PdvSessionGuard)
  setCategoryVisible(@Param('id') id: string, @Body() body: any, @Req() req: any) {
    return this.menu.setCategoryVisible(req.pdvUser, id, body);
  }

  @Post('menu/templates/:id/apply')
  @HttpCode(200)
  @UseGuards(PdvSessionGuard)
  applyTemplate(@Param('id') id: string, @Req() req: any) {
    return this.menu.applyTemplate(req.pdvUser, id);
  }

  // ── Consultas ────────────────────────────────────────────────────────────
  @Get('comandas')
  @UseGuards(PdvSessionGuard)
  comandas() {
    return this.pdv.listOpenComandas();
  }

  @Get('comandas/:id')
  @UseGuards(PdvSessionGuard)
  comanda(@Param('id') id: string) {
    return this.pdv.getComanda(id);
  }

  @Get('tables')
  @UseGuards(PdvSessionGuard)
  tables() {
    return this.pdv.listTables();
  }

  @Get('payment-methods')
  @UseGuards(PdvSessionGuard)
  paymentMethods() {
    return this.pdv.listPaymentMethods();
  }

  @Get('discount-reasons')
  @UseGuards(PdvSessionGuard)
  discountReasons() {
    return this.pdv.listDiscountReasons();
  }

  @Get('vouchers/:code')
  @UseGuards(PdvSessionGuard)
  voucher(@Param('code') code: string, @Req() req: any) {
    return this.pdv.findVoucher(req.pdvUser, code);
  }

  @Get('partnerships/:code')
  @UseGuards(PdvSessionGuard)
  partnership(@Param('code') code: string) {
    return this.pdv.findPartnership(code);
  }

  // ── Operações (todas pedem o código do garçom) ───────────────────────────
  @Post('comandas/:id/preview')
  @HttpCode(200)
  @UseGuards(PdvSessionGuard)
  preview(@Param('id') id: string, @Body() body: any) {
    return this.pdv.preview(id, body); // só calcula, não altera nada
  }

  @Post('comandas/:id/authorize')
  @HttpCode(200)
  @UseGuards(PdvSessionGuard)
  authorize(@Param('id') id: string, @Body() body: any, @Req() req: any) {
    return this.pdv.authorize(req.pdvUser, id, body);
  }

  @Post('comandas/:id/close')
  @HttpCode(200)
  @UseGuards(PdvSessionGuard)
  close(@Param('id') id: string, @Body() body: any, @Req() req: any) {
    return this.pdv.close(req.pdvUser, id, body);
  }

  @Post('comandas/:id/table')
  @HttpCode(200)
  @UseGuards(PdvSessionGuard)
  changeTable(@Param('id') id: string, @Body() body: any, @Req() req: any) {
    return this.pdv.changeTable(req.pdvUser, id, body);
  }

  @Post('comandas/:id/merge')
  @HttpCode(200)
  @UseGuards(PdvSessionGuard)
  merge(@Param('id') id: string, @Body() body: any, @Req() req: any) {
    return this.pdv.merge(req.pdvUser, id, body);
  }

  @Post('comandas/:id/print-summary')
  @HttpCode(200)
  @UseGuards(PdvSessionGuard)
  printSummary(@Param('id') id: string, @Body() body: any, @Req() req: any) {
    return this.pdv.printSummary(req.pdvUser, id, body);
  }
}
