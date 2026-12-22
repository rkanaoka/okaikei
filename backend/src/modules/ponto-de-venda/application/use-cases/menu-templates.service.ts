import { Inject, Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { MENU_REPOSITORY_PORT, MenuRepositoryPort } from '@/modules/ponto-de-venda/domain/repositories/menu-repository.port';
import { RedisService } from '@/shared/infrastructure/cache/redis.service';
import { uuidv7 } from 'uuidv7';

/** Modelo fixo: todas as categorias visíveis. Não fica no banco e não pode ser editado nem excluído. */
export const DEFAULT_TEMPLATE_ID = 'default';
const DEFAULT_TEMPLATE_NAME = 'Padrão — todas as categorias';

export interface MenuTemplateView {
  id: string;
  name: string;
  isDefault: boolean;
  visibleCategoryIds: string[];
}

/**
 * Modelos de cardápio (Admin › Cardápio › Categorias › Modelos de cardápio): conjuntos salvos de
 * categorias visíveis no cardápio digital. Aplicar grava MenuCategory.showInDigitalMenu de todas as
 * categorias — o Caixa não é afetado (ver cardapio-digital/CLAUDE.md).
 */
@Injectable()
export class MenuTemplatesService {
  constructor(
    @Inject(MENU_REPOSITORY_PORT) private readonly repo: MenuRepositoryPort,
    private readonly redis: RedisService,
  ) {}

  private async categoryIds(): Promise<string[]> {
    return (await this.repo.findAllCategories()).map((c) => c.id);
  }

  /** Mantém só ids de categorias que existem (categoria removida some do modelo). */
  private async sanitize(ids: unknown): Promise<string[]> {
    if (!Array.isArray(ids)) throw new BadRequestException('visibleCategoryIds deve ser uma lista');
    const existing = new Set(await this.categoryIds());
    return [...new Set(ids.map(String))].filter((id) => existing.has(id));
  }

  private name(raw: unknown): string {
    const name = String(raw ?? '').trim();
    if (!name) throw new BadRequestException('Informe o nome do modelo');
    if (name.length > 60) throw new BadRequestException('Nome do modelo: no máximo 60 caracteres');
    return name;
  }

  private assertEditable(id: string) {
    if (id === DEFAULT_TEMPLATE_ID) throw new BadRequestException('O modelo padrão não pode ser alterado nem excluído');
  }

  async list(): Promise<MenuTemplateView[]> {
    const [ids, rows] = await Promise.all([this.categoryIds(), this.repo.findAllTemplates()]);
    const existing = new Set(ids);
    return [
      { id: DEFAULT_TEMPLATE_ID, name: DEFAULT_TEMPLATE_NAME, isDefault: true, visibleCategoryIds: ids },
      ...rows.map((t) => ({
        id: t.id, name: t.name, isDefault: false,
        visibleCategoryIds: t.visibleCategoryIds.filter((id) => existing.has(id)),
      })),
    ];
  }

  async create(dto: { name: string; visibleCategoryIds: string[] }) {
    return this.repo.createTemplate({
      id: uuidv7(), name: this.name(dto.name), visibleCategoryIds: await this.sanitize(dto.visibleCategoryIds),
    });
  }

  async update(id: string, dto: Partial<{ name: string; visibleCategoryIds: string[] }>) {
    this.assertEditable(id);
    if (!(await this.repo.findTemplateById(id))) throw new NotFoundException('Modelo não encontrado');
    return this.repo.updateTemplate(id, {
      ...(dto.name !== undefined ? { name: this.name(dto.name) } : {}),
      ...(dto.visibleCategoryIds !== undefined ? { visibleCategoryIds: await this.sanitize(dto.visibleCategoryIds) } : {}),
    });
  }

  async remove(id: string) {
    this.assertEditable(id);
    if (!(await this.repo.findTemplateById(id))) throw new NotFoundException('Modelo não encontrado');
    await this.repo.deleteTemplate(id);
    return { ok: true };
  }

  /** Aplica o modelo: as categorias do modelo ficam visíveis no cardápio digital e todas as outras, ocultas. */
  async apply(id: string) {
    let visible: string[];
    if (id === DEFAULT_TEMPLATE_ID) {
      visible = await this.categoryIds();
    } else {
      const tpl = await this.repo.findTemplateById(id);
      if (!tpl) throw new NotFoundException('Modelo não encontrado');
      visible = await this.sanitize(tpl.visibleCategoryIds);
    }
    await this.repo.setDigitalMenuVisibility(visible);
    await this.redis.invalidateMenu();
    return { ok: true, visibleCategoryIds: visible };
  }
}
