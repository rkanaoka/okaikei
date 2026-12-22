import { Injectable } from '@nestjs/common';
import { PrismaService } from '@/shared/infrastructure/database/prisma.service';
import { MenuRepositoryPort } from '@/modules/ponto-de-venda/domain/repositories/menu-repository.port';
import { uuidv7 } from 'uuidv7';

const OPTION_GROUPS_INCLUDE = {
  optionGroups: {
    where:   { active: true },
    include: { options: { where: { active: true }, orderBy: [{ sortOrder: 'asc' as const }, { name: 'asc' as const }] } },
  },
};

@Injectable()
export class PrismaMenuRepository implements MenuRepositoryPort {
  constructor(private readonly prisma: PrismaService) {}

  async findAllItems(filter?: { available?: boolean }) {
    return this.prisma.menuItem.findMany({
      where:   { deletedAt: null, ...(filter?.available !== undefined ? { available: filter.available } : {}) },
      include: { menuCategory: true, ...OPTION_GROUPS_INCLUDE },
      orderBy: [{ menuCategory: { sortOrder: 'asc' } }, { sortOrder: 'asc' }, { name: 'asc' }],
    });
  }

  async findItemsLite() {
    return this.prisma.menuItem.findMany({
      where:   { deletedAt: null },
      select:  { id: true, name: true, price: true, available: true, categoryId: true, sortOrder: true },
      orderBy: [{ menuCategory: { sortOrder: 'asc' } }, { sortOrder: 'asc' }, { name: 'asc' }],
    });
  }

  async findItemById(id: string) {
    return this.prisma.menuItem.findUnique({
      where:   { id },
      include: { menuCategory: true, ...OPTION_GROUPS_INCLUDE },
    });
  }

  async createItem(data: {
    id: string; name: string; description?: string; price: number;
    category: string; subcategory?: string; sortOrder?: number;
    categoryId?: string; printCategories?: string[];
    imageUrl?: string; chargeServiceFee?: boolean; availabilitySchedule?: any;
    optionGroupOrder?: string[]; optionGroupIds?: string[];
  }) {
    const { optionGroupIds, ...rest } = data;
    return this.prisma.menuItem.create({
      data: {
        ...rest,
        optionGroupOrder: optionGroupIds ?? [],
        ...(optionGroupIds ? { optionGroups: { connect: optionGroupIds.map((gid) => ({ id: gid })) } } : {}),
      } as any,
      include: { menuCategory: true },
    });
  }

  async updateItem(id: string, data: Partial<{
    name: string; description: string; price: number; category: string;
    subcategory: string; available: boolean; sortOrder: number;
    categoryId: string | null; printCategories: string[];
    imageUrl: string | null; chargeServiceFee: boolean; availabilitySchedule: any;
    optionGroupOrder: string[]; optionGroupIds: string[];
  }>) {
    const { optionGroupIds, ...rest } = data;
    return this.prisma.menuItem.update({
      where: { id },
      data: {
        ...rest,
        ...(optionGroupIds !== undefined ? {
          optionGroupOrder: optionGroupIds,
          optionGroups: { set: optionGroupIds.map((gid) => ({ id: gid })) },
        } : {}),
      },
      include: { menuCategory: true },
    });
  }

  /** Exclusão lógica: some das listagens e fica indisponível (o histórico de vendas continua apontando para ele). */
  async deleteItem(id: string) {
    return this.prisma.menuItem.update({ where: { id }, data: { available: false, deletedAt: new Date() } });
  }

  async findAllItemsForExport() {
    return this.prisma.menuItem.findMany({
      where: { deletedAt: null },
      include: {
        menuCategory: true,
        optionGroups: { select: { id: true, name: true } },
        fiscalTemplate: { select: { name: true } },
      },
      orderBy: [{ menuCategory: { sortOrder: 'asc' } }, { sortOrder: 'asc' }, { name: 'asc' }],
    });
  }

  async findAllCategories() {
    return this.prisma.menuCategory.findMany({ orderBy: { sortOrder: 'asc' } });
  }

  async findCategoryById(id: string) {
    return this.prisma.menuCategory.findUnique({ where: { id } });
  }

  async createCategory(data: { id: string; name: string; sortOrder?: number; showInDigitalMenu?: boolean }) {
    return this.prisma.menuCategory.create({ data });
  }

  async updateCategory(id: string, data: Partial<{ name: string; sortOrder: number; showInDigitalMenu: boolean }>) {
    return this.prisma.menuCategory.update({ where: { id }, data });
  }

  async setDigitalMenuVisibility(visibleCategoryIds: string[]) {
    await this.prisma.$transaction([
      this.prisma.menuCategory.updateMany({ where: { id: { in: visibleCategoryIds } },    data: { showInDigitalMenu: true } }),
      this.prisma.menuCategory.updateMany({ where: { id: { notIn: visibleCategoryIds } }, data: { showInDigitalMenu: false } }),
    ]);
  }

  // ── Modelos de cardápio ──────────────────────────────────────────────────

  async findAllTemplates() {
    return this.prisma.menuTemplate.findMany({ orderBy: { name: 'asc' } });
  }

  async findTemplateById(id: string) {
    return this.prisma.menuTemplate.findUnique({ where: { id } });
  }

  async createTemplate(data: { id: string; name: string; visibleCategoryIds: string[] }) {
    return this.prisma.menuTemplate.create({ data });
  }

  async updateTemplate(id: string, data: Partial<{ name: string; visibleCategoryIds: string[] }>) {
    return this.prisma.menuTemplate.update({ where: { id }, data });
  }

  async deleteTemplate(id: string) {
    await this.prisma.menuTemplate.delete({ where: { id } });
  }
}
