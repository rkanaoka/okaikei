import { Controller, Get, Post, Put, Delete, Param, Body, Query, Res, UseGuards } from '@nestjs/common';
import { MenuService } from '@/modules/ponto-de-venda/application/use-cases/menu.service';
import { MenuExportService } from '@/modules/ponto-de-venda/application/use-cases/menu-export.service';
import { MenuTemplatesService } from '@/modules/ponto-de-venda/application/use-cases/menu-templates.service';
import { JwtAuthGuard } from '@/modules/auth/infrastructure/guards/jwt-auth.guard';
import { PermissionsGuard, RequirePermission } from '@/modules/auth/infrastructure/guards/permissions.guard';

@Controller('menu')
export class MenuController {
  constructor(
    private readonly menu: MenuService,
    private readonly exporter: MenuExportService,
    private readonly templates: MenuTemplatesService,
  ) {}

  // ── Modelos de cardápio (categorias visíveis no cardápio digital) — antes de ':id' ──
  // 'default' = modelo fixo "todas as categorias" (só aplicar).

  @Get('templates')
  listTemplates() {
    return this.templates.list();
  }

  @Post('templates')
  createTemplate(@Body() body: { name: string; visibleCategoryIds: string[] }) {
    return this.templates.create(body);
  }

  @Put('templates/:id')
  updateTemplate(@Param('id') id: string, @Body() body: { name?: string; visibleCategoryIds?: string[] }) {
    return this.templates.update(id, body);
  }

  @Delete('templates/:id')
  deleteTemplate(@Param('id') id: string) {
    return this.templates.remove(id);
  }

  @Post('templates/:id/apply')
  applyTemplate(@Param('id') id: string) {
    return this.templates.apply(id);
  }

  // ── Categorias (declaradas antes de ':id' para não colidir na rota) ────────

  @Get('categories')
  findAllCategories() {
    return this.menu.findAllCategories();
  }

  @Post('categories')
  createCategory(@Body() body: { name: string; sortOrder?: number; showInDigitalMenu?: boolean }) {
    return this.menu.createCategory(body);
  }

  @Put('categories/:id')
  updateCategory(@Param('id') id: string, @Body() body: { name?: string; sortOrder?: number; showInDigitalMenu?: boolean }) {
    return this.menu.updateCategory(id, body);
  }

  // ── Exportação (Admin › Cardápio › Itens) — antes de ':id' ─────────────────
  /** GET /menu/export — planilha .xlsx com todos os pratos, opções e categorias */
  @Get('export')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('cardapio')
  async export(@Res() reply: any) {
    const file = await this.exporter.exportXlsx();
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
    reply
      .header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .header('Content-Disposition', `attachment; filename="cardapio-bodogami-${today}.xlsx"`)
      .header('Cache-Control', 'no-store')
      .send(file);
  }

  // ── Itens ────────────────────────────────────────────────────────────────

  @Get()
  findAll(@Query('all') all?: string) {
    return this.menu.findAll(all === 'true');
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.menu.findOne(id);
  }

  @Post()
  create(@Body() body: {
    name: string; description?: string; price: number;
    category: string; subcategory?: string; sortOrder?: number;
    categoryId?: string; printCategories?: string[];
    imageUrl?: string; chargeServiceFee?: boolean; availabilitySchedule?: any;
    optionGroupIds?: string[];
  }) {
    return this.menu.create(body);
  }

  @Put(':id')
  update(@Param('id') id: string, @Body() body: any) {
    return this.menu.update(id, body);
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.menu.remove(id);
  }
}
