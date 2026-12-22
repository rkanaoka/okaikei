import { BadRequestException, ForbiddenException, Inject, Injectable, Logger } from '@nestjs/common';
import { MenuService } from '@/modules/ponto-de-venda/application/use-cases/menu.service';
import { MenuTemplatesService } from '@/modules/ponto-de-venda/application/use-cases/menu-templates.service';
import { PDV_OPERATION_REPOSITORY_PORT, PdvOperationRepositoryPort } from '@/modules/pdv-mobile/domain/repositories/pdv-operation-repository.port';
import type { PdvUser } from '@/modules/pdv-mobile/application/use-cases/pdv-auth.service';

/**
 * Aba "Cardápio" do pdvmobile-app: liga/desliga itens (disponibilidade — vale para o Caixa e o
 * cardápio digital), mostra/oculta categorias no cardápio digital e aplica modelos de cardápio.
 * Exige a permissão 'pdvmobile-cardapio' (ou ADMIN). Não pede código de garçom; fica registrado.
 */
@Injectable()
export class PdvMenuService {
  private readonly logger = new Logger(PdvMenuService.name);

  constructor(
    private readonly menu: MenuService,
    private readonly templates: MenuTemplatesService,
    @Inject(PDV_OPERATION_REPOSITORY_PORT) private readonly log: PdvOperationRepositoryPort,
  ) {}

  private assertAccess(user: PdvUser) {
    if (!user.canEditMenu) {
      throw new ForbiddenException('Seu usuário não pode editar o cardápio. Peça a permissão "PDV Mobile – Cardápio" a um administrador.');
    }
  }

  private async record(user: PdvUser, action: string, detail: Record<string, unknown>) {
    try {
      await this.log.create({ userId: user.id, userName: user.name, garcomId: null, garcomName: null, action, comandaId: null, detail });
    } catch (err: any) {
      this.logger.warn(`Falha ao registrar ${action}: ${err.message}`); // a alteração já foi feita
    }
  }

  async get(user: PdvUser) {
    this.assertAccess(user);
    const [items, categories, templates] = await Promise.all([
      this.menu.listLite(), this.menu.findAllCategories(), this.templates.list(),
    ]);
    return {
      categories: categories.map((c: any) => ({ id: c.id, name: c.name, showInDigitalMenu: c.showInDigitalMenu !== false })),
      items: items.map((i) => ({ id: i.id, name: i.name, price: i.price, available: i.available, categoryId: i.categoryId })),
      templates: templates.map((t) => ({ id: t.id, name: t.name, isDefault: t.isDefault, visibleCategoryIds: t.visibleCategoryIds })),
    };
  }

  async setItemAvailable(user: PdvUser, id: string, body: any) {
    this.assertAccess(user);
    if (typeof body?.available !== 'boolean') throw new BadRequestException('Informe available (true/false).');
    const current = await this.menu.findOne(id);
    if (current.deletedAt) throw new BadRequestException('Item excluído.');
    await this.menu.update(id, { available: body.available });
    await this.record(user, 'MENU_ITEM', { itemId: id, name: current.name, available: body.available });
    return { ok: true };
  }

  async setCategoryVisible(user: PdvUser, id: string, body: any) {
    this.assertAccess(user);
    if (typeof body?.visible !== 'boolean') throw new BadRequestException('Informe visible (true/false).');
    const cat: any = await this.menu.updateCategory(id, { showInDigitalMenu: body.visible });
    await this.record(user, 'MENU_CATEGORY', { categoryId: id, name: cat.name, showInDigitalMenu: body.visible });
    return { ok: true };
  }

  async applyTemplate(user: PdvUser, id: string) {
    this.assertAccess(user);
    const tpl = (await this.templates.list()).find((t) => t.id === id);
    const res = await this.templates.apply(id); // 404 se não existir
    await this.record(user, 'MENU_TEMPLATE', { templateId: id, name: tpl?.name ?? null });
    return res;
  }
}
