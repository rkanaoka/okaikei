// Configurações padrão dos modelos de impressão térmica.
// Compartilhado entre o CRUD de templates e o PrintingService (que aplica os campos de fato).

export const TEMPLATE_TYPES = ['kitchen', 'bar', 'receipt', 'fiscal'] as const;
export type TemplateType = typeof TEMPLATE_TYPES[number];

export const TEMPLATE_LABELS: Record<TemplateType, string> = {
  kitchen: 'Pedido — Cozinha',
  bar:     'Pedido — Bar',
  receipt: 'Fechamento de Conta',
  fiscal:  'Cupom Fiscal',
};

export const DEFAULT_ENABLED: Record<TemplateType, boolean> = {
  kitchen: true,
  bar:     true,
  receipt: true,
  fiscal:  false, // não há emissão fiscal real integrada — desligado por padrão
};

/**
 * Linhas em branco antes do corte. A lâmina fica alguns milímetros acima da cabeça de impressão:
 * com poucas linhas o corte pega o fim do ticket. Antes eram 2 fixas.
 */
export const DEFAULT_FEED_LINES = 5;
export const MAX_FEED_LINES = 20;

/** cutMode: 'partial' | 'full' | 'none' (sem corte — destacar manualmente). */
export const DEFAULT_CONFIGS: Record<TemplateType, Record<string, any>> = {
  kitchen: {
    footerText:      '',
    cutMode:         'partial',
    feedLines:       DEFAULT_FEED_LINES,
    showComanda:     true,
    showCliente:     true,
    showObservacoes: true,
    showGarcom:      true,
  },
  bar: {
    footerText:      '',
    cutMode:         'partial',
    feedLines:       DEFAULT_FEED_LINES,
    showComanda:     true,
    showCliente:     true,
    showObservacoes: true,
    showGarcom:      true,
  },
  receipt: {
    storeName:       'BODOGAMI',
    headerText:      'Restaurante Japonês',
    showEndereco:    false,
    endereco:        '',
    showTaxaServico: true,
    showDesconto:    true,
    showAssinatura:  false,
    footerText:      'Obrigado pela visita! @bodogami',
    cutMode:         'full',
    feedLines:       DEFAULT_FEED_LINES,
  },
  fiscal: {
    razaoSocial: 'Bodogami Ltda',
    cnpj:        '00.000.000/0001-00',
    endereco:    '',
    footerText:  'Documento sem valor fiscal — emissão simplificada',
    cutMode:     'full',
    feedLines:   DEFAULT_FEED_LINES,
  },
};

export function isTemplateType(v: string): v is TemplateType {
  return (TEMPLATE_TYPES as readonly string[]).includes(v);
}
