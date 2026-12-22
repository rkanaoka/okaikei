export const PERMISSION_GROUPS = [
  'dashboard', 'cardapio', 'financeiro', 'relacionamentos', 'relatorios', 'estoque', 'configuracoes', 'fiscal', 'pdvmobile',
  // Aba "Cardápio" do pdvmobile-app (itens, categorias e modelos do cardápio digital). Exige também 'pdvmobile'.
  'pdvmobile-cardapio',
] as const;

export type PermissionGroup = typeof PERMISSION_GROUPS[number];

export const MASTER_ADMIN_EMAIL = 'admin@bodogami.com.br';
