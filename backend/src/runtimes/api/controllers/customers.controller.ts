import { Body, Controller, Get, HttpCode, Param, Post, Put, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '@/modules/auth/infrastructure/guards/jwt-auth.guard';
import { PermissionsGuard, RequirePermission } from '@/modules/auth/infrastructure/guards/permissions.guard';
import { CustomersService } from '@/modules/relacionamentos/application/use-cases/customers.service';
import { LoyaltyService } from '@/modules/relacionamentos/application/use-cases/loyalty.service';

@Controller('customers')
export class CustomersController {
  constructor(private readonly customers: CustomersService, private readonly loyalty: LoyaltyService) {}

  /** Busca do Caixa (sem login, dados mascarados). POST para CPF/telefone não irem parar no log de URLs. */
  @Post('identify')
  @HttpCode(200)
  identify(@Body() body: { query: string }) {
    return this.customers.identify(body?.query);
  }

  @Get()
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('relacionamentos')
  list() {
    return this.customers.list();
  }

  @Get(':id')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('relacionamentos')
  get(@Param('id') id: string) {
    return this.customers.get(id);
  }

  @Post()
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('relacionamentos')
  create(@Body() body: Record<string, any>) {
    return this.customers.create(body);
  }

  @Put(':id')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('relacionamentos')
  update(@Param('id') id: string, @Body() body: Record<string, any>) {
    return this.customers.update(id, body);
  }

  /** Programas de que o cliente participa (a lista enviada substitui a atual). */
  @Put(':id/programs')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('relacionamentos')
  setPrograms(@Param('id') id: string, @Body() body: { programIds: string[] }) {
    return this.loyalty.setEnrollments(id, body?.programIds);
  }
}
