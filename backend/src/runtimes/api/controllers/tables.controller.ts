import { Controller, Get, Post, Put, Param, Body, UseGuards } from '@nestjs/common';
import { TablesService } from '@/modules/ponto-de-venda/application/use-cases/tables.service';
import { JwtAuthGuard } from '@/modules/auth/infrastructure/guards/jwt-auth.guard';
import { PermissionsGuard, RequirePermission } from '@/modules/auth/infrastructure/guards/permissions.guard';

@Controller('tables')
export class TablesController {
  constructor(private readonly tables: TablesService) {}

  // Sem guard — usado pela tela de Garçom (chão de loja) pra listar mesas
  @Get()
  findAll() { return this.tables.findAll(); }

  @Post()
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('configuracoes')
  create(@Body() b: { type: string; number: number; capacity?: number }) { return this.tables.create(b); }

  // Rotas fixas ANTES das com :id (senão PUT /tables/qr-settings cairia em PUT /tables/:id)
  /** Validade do código de acesso gerado a cada leitura do QR (padrão 15h). */
  @Get('qr-settings')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('configuracoes')
  qrSettings() { return this.tables.getQrSettings(); }

  @Put('qr-settings')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('configuracoes')
  saveQrSettings(@Body() b: { accessHours?: number }) { return this.tables.saveQrSettings(b); }

  /** Código do QR Code do cardápio digital (só admin — nunca vai na listagem aberta). */
  @Get(':id/qr')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('configuracoes')
  qr(@Param('id') id: string) { return this.tables.getQrToken(id); }

  /** Gera um novo código: o QR impresso anterior deixa de funcionar. */
  @Post(':id/qr/rotate')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('configuracoes')
  rotateQr(@Param('id') id: string) { return this.tables.rotateQrToken(id); }

  @Put(':id')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('configuracoes')
  update(@Param('id') id: string, @Body() b: { type?: string; number?: number; capacity?: number }) { return this.tables.update(id, b); }
}
