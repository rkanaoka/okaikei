export const MENU_REPOSITORY_PORT = Symbol('MenuRepositoryPort');

export interface MenuRepositoryPort {
  // Itens
  findAllItems(filter?: { available?: boolean }): Promise<any[]>;
  findItemById(id: string): Promise<any | null>;
  /** Itens não excluídos, só campos leves (sem foto/opções) — editor do cardápio no pdvmobile. */
  findItemsLite(): Promise<Array<{ id: string; name: string; price: any; available: boolean; categoryId: string | null; sortOrder: number }>>;
  createItem(data: {
    id: string; name: string; description?: string; price: number;
    category: string; subcategory?: string; sortOrder?: number;
    categoryId?: string; printCategories?: string[];
    imageUrl?: string; chargeServiceFee?: boolean; availabilitySchedule?: any;
    optionGroupOrder?: string[];
    optionGroupIds?: string[];
  }): Promise<any>;
  updateItem(id: string, data: Partial<{
    name: string; description: string; price: number; category: string;
    subcategory: string; available: boolean; sortOrder: number;
    categoryId: string | null; printCategories: string[];
    imageUrl: string | null; chargeServiceFee: boolean; availabilitySchedule: any;
    optionGroupOrder: string[]; optionGroupIds: string[];
  }>): Promise<any>;
  /** Exclusão lógica (deletedAt + indisponível). */
  deleteItem(id: string): Promise<any>;

  // Categorias
  findAllCategories(): Promise<any[]>;
  /** Todos os itens (inclusive indisponíveis) com categoria, grupos de opções e modelo fiscal — exportação. */
  findAllItemsForExport(): Promise<any[]>;
  findCategoryById(id: string): Promise<any | null>;
  createCategory(data: { id: string; name: string; sortOrder?: number; showInDigitalMenu?: boolean }): Promise<any>;
  updateCategory(id: string, data: Partial<{ name: string; sortOrder: number; showInDigitalMenu: boolean }>): Promise<any>;
  /** Marca como visíveis no cardápio digital exatamente estas categorias; as demais ficam ocultas (uma transação). */
  setDigitalMenuVisibility(visibleCategoryIds: string[]): Promise<void>;

  // Modelos de cardápio
  findAllTemplates(): Promise<Array<{ id: string; name: string; visibleCategoryIds: string[] }>>;
  findTemplateById(id: string): Promise<{ id: string; name: string; visibleCategoryIds: string[] } | null>;
  createTemplate(data: { id: string; name: string; visibleCategoryIds: string[] }): Promise<any>;
  updateTemplate(id: string, data: Partial<{ name: string; visibleCategoryIds: string[] }>): Promise<any>;
  deleteTemplate(id: string): Promise<void>;
}
