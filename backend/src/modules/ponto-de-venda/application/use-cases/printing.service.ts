import { Inject, Injectable, Logger, BadRequestException } from '@nestjs/common';
import { PRINTER_REPOSITORY_PORT, PrinterRepositoryPort } from '@/modules/ponto-de-venda/domain/repositories/printer-repository.port';
import { ESC_POS_CLIENT_PORT, EscPosClientPort }          from '@/modules/ponto-de-venda/application/contracts/esc-pos-client.port';
import {
  TemplateType, DEFAULT_CONFIGS, DEFAULT_ENABLED, isTemplateType, DEFAULT_FEED_LINES, MAX_FEED_LINES,
  FontSize, FONT_SIZES, DEFAULT_FONT_SIZE,
} from '@/modules/ponto-de-venda/application/use-cases/print-template-defaults';
import { PrintTemplatesService } from '@/modules/ponto-de-venda/application/use-cases/print-templates.service';
import { OptionGroupsService } from '@/modules/ponto-de-venda/application/use-cases/option-groups.service';
import { NotesGroup, parseItemNotes, wrapLine } from '@/modules/ponto-de-venda/application/use-cases/order-item-notes';
import { PaymentMethodsService } from '@/modules/ponto-de-venda/application/use-cases/payment-methods.service';
import { PrintRetryQueueService, PrintJobContext } from '@/modules/ponto-de-venda/application/use-cases/print-retry-queue.service';

const ESC = 0x1b;
const GS  = 0x1d;

const CMD = {
  INIT:          Buffer.from([ESC, 0x40]),
  ALIGN_CENTER:  Buffer.from([ESC, 0x61, 0x01]),
  ALIGN_LEFT:    Buffer.from([ESC, 0x61, 0x00]),
  BOLD_ON:       Buffer.from([ESC, 0x45, 0x01]),
  BOLD_OFF:      Buffer.from([ESC, 0x45, 0x00]),
  DOUBLE_HEIGHT: Buffer.from([ESC, 0x21, 0x10]),
  NORMAL_SIZE:   Buffer.from([ESC, 0x21, 0x00]),
  LF:            Buffer.from([0x0a]),
  DOUBLE_SIZE:   Buffer.from([ESC, 0x21, 0x30]),
  REVERSE_ON:    Buffer.from([GS,  0x42, 0x01]),
  REVERSE_OFF:   Buffer.from([GS,  0x42, 0x00]),
  CUT_PARTIAL:   Buffer.from([GS,  0x56, 0x01]),
  CUT_FULL:      Buffer.from([GS,  0x56, 0x00]),
};

function txt(s: string)          { return Buffer.from(s, 'latin1'); }

/** ESC ! n do corpo do ticket: bit 0 = fonte B, bit 4 = altura dupla (largura em colunas inalterada). */
const BODY_SIZE_MODE: Record<FontSize, number> = { small: 0x01, normal: 0x00, large: 0x10 };

/** Tamanho da letra do corpo conforme o modelo (fontSize); valor desconhecido → normal. */
export function bodySize(cfg: Record<string, any> | undefined): Buffer {
  const size: FontSize = (FONT_SIZES as readonly string[]).includes(cfg?.fontSize) ? cfg!.fontSize : DEFAULT_FONT_SIZE;
  return Buffer.from([ESC, 0x21, BODY_SIZE_MODE[size]]);
}

/**
 * Final do ticket conforme o modelo: N linhas em branco (feedLines) e o corte (cutMode
 * 'partial' | 'full' | 'none'). Sem corte, o papel avança do mesmo jeito para destacar à mão.
 */
export function ticketEnding(cfg: Record<string, any> | undefined): Buffer {
  const raw = Number(cfg?.feedLines);
  const n = Number.isFinite(raw) ? Math.min(MAX_FEED_LINES, Math.max(0, Math.round(raw))) : DEFAULT_FEED_LINES;
  // Volta ao tamanho normal antes do avanço: com altura dupla cada linha em branco avançaria mais.
  const parts: Buffer[] = [CMD.NORMAL_SIZE, ...Array.from({ length: n }, () => CMD.LF)];
  if (cfg?.cutMode !== 'none') parts.push(cfg?.cutMode === 'full' ? CMD.CUT_FULL : CMD.CUT_PARTIAL);
  return Buffer.concat(parts);
}
function line(c = '-', n = 32)  { return txt(c.repeat(n) + '\n'); }
function fmtBRL(v: number)       { return `R$ ${v.toFixed(2).replace('.', ',')}`.padStart(9); }

const DEFAULT_METHOD_LABELS: Record<string, string> = { CASH: 'Dinheiro', CARD: 'Cartao', PIX: 'Pix', VOUCHER: 'Voucher' };

/** Rótulo da forma de pagamento no cupom: maiúsculo e sem acento (impressora em latin1). */
function receiptMethodLabel(p: { method: string; label?: string }): string {
  return (p.label ?? DEFAULT_METHOD_LABELS[p.method] ?? p.method)
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .slice(0, 22);
}

function serviceFeeBase(items: any[]): number {
  return (items ?? []).reduce((s: number, i: any) => {
    const eligible = i.menuItem?.chargeServiceFee !== false;
    return eligible ? s + Number(i.unitPrice) * i.quantity : s;
  }, 0);
}

@Injectable()
export class PrintingService {
  private readonly logger = new Logger(PrintingService.name);

  constructor(
    @Inject(PRINTER_REPOSITORY_PORT) private readonly printerRepo: PrinterRepositoryPort,
    @Inject(ESC_POS_CLIENT_PORT)     private readonly escPos:      EscPosClientPort,
    private readonly templates: PrintTemplatesService,
    private readonly paymentMethods: PaymentMethodsService,
    private readonly retryQueue: PrintRetryQueueService,
    private readonly optionGroups: OptionGroupsService,
  ) {}

  // Catálogo de grupos de opções (para separar opções × observações no ticket). Cache curto:
  // muda pouco e a impressão de pedido não deve esperar uma consulta a cada ticket.
  private groupsCache: { at: number; byItem: Map<string, NotesGroup[]>; all: NotesGroup[] } | null = null;

  private async notesGroups(): Promise<{ byItem: Map<string, NotesGroup[]>; all: NotesGroup[] }> {
    if (this.groupsCache && Date.now() - this.groupsCache.at < 60_000) return this.groupsCache;
    try {
      const rows: any[] = await this.optionGroups.findAll();
      const byItem = new Map<string, NotesGroup[]>();
      const all: NotesGroup[] = [];
      for (const g of rows ?? []) {
        const group: NotesGroup = { name: String(g.name ?? ''), options: (g.options ?? []).map((o: any) => String(o.name)) };
        all.push(group);
        for (const mi of g.menuItems ?? []) byItem.set(mi.id, [...(byItem.get(mi.id) ?? []), group]);
      }
      this.groupsCache = { at: Date.now(), byItem, all };
    } catch (err: any) {
      this.logger.warn(`Grupos de opções indisponíveis para o ticket: ${err.message}`);
      this.groupsCache = { at: Date.now(), byItem: new Map(), all: [] };
    }
    return this.groupsCache;
  }

  /** Grupos do item primeiro (vínculo atual); senão todos — o vínculo pode ter mudado depois do pedido. */
  private groupsFor(menuItemId: string | undefined, catalog: { byItem: Map<string, NotesGroup[]>; all: NotesGroup[] }) {
    const own = menuItemId ? catalog.byItem.get(menuItemId) ?? [] : [];
    return [...own, ...catalog.all.filter((g) => !own.includes(g))];
  }

  /**
   * Envio de impressões automáticas (pedido, recibo, cupom, junção): tenta na hora e,
   * se a impressora não responder, entrega o ticket à fila de contingência
   * (PrintRetryQueueService), que reenvia e avisa por WhatsApp se esgotar.
   * Retorna true se imprimiu agora. Impressões interativas (teste, amostra, resumo,
   * DANFE) continuam usando escPos.send direto: o erro volta para a tela do operador.
   */
  private async deliver(
    printer: { category: string; ip: string; port: number; label?: string | null },
    ticket: Buffer,
    context: PrintJobContext,
  ): Promise<boolean> {
    try {
      await this.escPos.send(printer.ip, printer.port, ticket);
      return true;
    } catch (err) {
      await this.retryQueue.enqueueFailed(printer, ticket, err, context);
      return false;
    }
  }

  private jobContext(kind: string, comanda: any, items?: any[]): PrintJobContext {
    return {
      kind,
      comandaNumber: comanda?.number ?? null,
      tableLabel:    comanda?.table?.label ?? (comanda?.table?.number != null ? String(comanda.table.number) : null),
      customerName:  comanda?.customerName ?? null,
      items: items?.map((i) => {
        const name = i.menuItem?.name ?? i.name ?? '';
        return `${i.quantity}x ${name}${i.notes ? ` (${i.notes})` : ''}`;
      }),
    };
  }

  private async getPrinter(category: string) {
    return this.printerRepo.findByCategory(category);
  }

  /** Final (linhas em branco + corte) do modelo — usado pelo DANFE-NFC-e do módulo fiscal. */
  async ticketEndingFor(type: TemplateType): Promise<Buffer> {
    return ticketEnding((await this.getTemplate(type)).config);
  }

  private async getTemplate(type: TemplateType) {
    const tpl = await this.templates.getEffective(type);
    return { enabled: tpl.enabled, config: tpl.config };
  }

  /**
   * Reenvio manual de itens já lançados (botão por item no Caixa). Mesmo roteamento por
   * categoria do pedido original, com o ticket marcado como REENVIO. Diferente do envio
   * automático, informa o resultado para a tela.
   */
  async reprintOrderItems(comanda: any, items: any[]) {
    return this.printOrderItems(comanda, items, { reprint: true });
  }

  async printOrderItems(comanda: any, items: any[], opts: { reprint?: boolean } = {}) {
    const byCategory: Record<string, any[]> = {};
    for (const item of items) {
      const targets: string[] = item.menuItem?.printCategories?.length
        ? item.menuItem.printCategories
        : [item.menuItem?.category ?? item.category];
      for (const cat of targets) {
        if (!byCategory[cat]) byCategory[cat] = [];
        byCategory[cat].push(item);
      }
    }

    const results: Array<{ category: string; status: 'printed' | 'queued' | 'skipped'; reason?: string }> = [];
    const catalog = await this.notesGroups();
    await Promise.allSettled(
      Object.entries(byCategory).map(async ([cat, catItems]) => {
        const isTemplated = cat === 'kitchen' || cat === 'bar';
        const template = isTemplated
          ? await this.getTemplate(cat as TemplateType)
          : { enabled: true, config: DEFAULT_CONFIGS.kitchen };
        if (!template.enabled) {
          results.push({ category: cat, status: 'skipped', reason: 'modelo de impressão desativado' });
          return;
        }

        const printer = await this.getPrinter(cat);
        if (!printer || !printer.enabled) {
          this.logger.warn(`Impressora ${cat} não configurada ou desativada`);
          results.push({ category: cat, status: 'skipped', reason: 'impressora não configurada ou desativada' });
          return;
        }
        const ticket = this.buildOrderTicket(comanda, catItems, cat, template.config, opts.reprint, catalog);
        const label = opts.reprint ? 'Reenvio de pedido' : 'Pedido';
        if (await this.deliver(printer, ticket, this.jobContext(label, comanda, catItems))) {
          this.logger.log(`${label} impresso em ${cat} (${printer.ip})`);
          results.push({ category: cat, status: 'printed' });
        } else {
          results.push({ category: cat, status: 'queued' });
        }
      }),
    );
    return results;
  }

  async printReceipt(comanda: any, rawPayments: any[], total: number) {
    const printer = await this.getPrinter('cashier');
    if (!printer || !printer.enabled) {
      this.logger.warn('Impressora caixa não configurada');
      return;
    }

    const labels   = await this.paymentMethods.labelMap();
    const payments = rawPayments.map((p) => ({ ...p, label: labels[p.method] }));

    const receiptTemplate = await this.getTemplate('receipt');
    if (receiptTemplate.enabled) {
      const ticket = this.buildReceiptTicket(comanda, payments, total, receiptTemplate.config);
      if (await this.deliver(printer, ticket, this.jobContext('Recibo', comanda))) {
        this.logger.log(`Recibo impresso (${printer.ip})`);
      }
    }

    const fiscalTemplate = await this.getTemplate('fiscal');
    if (fiscalTemplate.enabled) {
      const fiscalTicket = this.buildFiscalTicket(comanda, payments, total, fiscalTemplate.config);
      if (await this.deliver(printer, fiscalTicket, this.jobContext('Cupom', comanda))) {
        this.logger.log(`Cupom fiscal impresso (${printer.ip})`);
      }
    }
  }

  /**
   * Envia um ticket ESC/POS já montado por outro módulo (ex.: DANFE-NFC-e do módulo fiscal)
   * para a impressora da categoria informada. Lança erro se a impressora não estiver configurada.
   */
  async printBuffer(category: string, ticket: Buffer) {
    const printer = await this.getPrinter(category);
    if (!printer || !printer.enabled) throw new Error(`Impressora '${category}' não configurada ou desativada`);
    await this.escPos.send(printer.ip, printer.port, ticket);
    this.logger.log(`Ticket enviado para ${category} (${printer.ip})`);
  }

  async printSummary(comanda: any) {
    const printer = await this.getPrinter('cashier');
    if (!printer || !printer.enabled) throw new Error(`Impressora 'cashier' não configurada ou desativada`);
    const ticket = this.buildSummaryTicket(comanda, (await this.getTemplate('receipt')).config);
    await this.escPos.send(printer.ip, printer.port, ticket);
    this.logger.log(`Resumo de conferência impresso (${printer.ip})`);
  }

  async printMergeReceipt(table: any, snapshot: any[], merged: any) {
    const printer = await this.getPrinter('cashier');
    if (!printer || !printer.enabled) throw new Error(`Impressora 'cashier' não configurada ou desativada`);
    const ticket = this.buildMergeReceiptTicket(table, snapshot, merged, (await this.getTemplate('receipt')).config);
    if (await this.deliver(printer, ticket, this.jobContext('Comprovante de junção de mesas', { ...merged, table }))) {
      this.logger.log(`Comprovante de junção impresso (${printer.ip})`);
    }
  }

  async printTest(category: string, printer: { ip: string; port: number; label?: string | null }) {
    const label  = printer.label ?? category.toUpperCase();
    const now    = new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
    const ticket = Buffer.concat([
      CMD.INIT, CMD.ALIGN_CENTER, CMD.BOLD_ON, CMD.DOUBLE_HEIGHT,
      txt(`BODOGAMI\n`), CMD.NORMAL_SIZE, CMD.BOLD_OFF,
      txt(`TESTE DE IMPRESSORA\n`), line('='),
      CMD.ALIGN_LEFT,
      txt(`Local : ${label}\n`),
      txt(`IP    : ${printer.ip}:${printer.port}\n`),
      txt(`Hora  : ${now}\n`),
      line('='),
      CMD.ALIGN_CENTER, txt(`Impressora OK!\n`),
      ticketEnding({ cutMode: 'partial' }),
    ]);
    await this.escPos.send(printer.ip, printer.port, ticket);
    this.logger.log(`Teste impresso em ${label} (${printer.ip})`);
  }

  async printTemplateSample(type: string, override: { enabled?: boolean; config?: Record<string, any> }) {
    if (!isTemplateType(type)) throw new BadRequestException(`Tipo de modelo inválido: ${type}`);
    const cfg = { ...DEFAULT_CONFIGS[type as TemplateType], ...(override.config ?? {}) };

    const sampleComanda: any = {
      number: 42, table: { label: 'Mesa 5' }, customerName: 'Cliente Teste',
      user: { name: 'Garçom Teste' }, surchargeType: 'percent', surchargeValue: 10,
      discountType: 'fixed', discountValue: 2,
    };
    const sampleItems    = [
      { quantity: 2, notes: 'sem cebola', unitPrice: 20, menuItem: { name: 'Ramen Shoyu' } },
      { quantity: 1, notes: '',           unitPrice: 16, menuItem: { name: 'Cerveja Asahi' } },
    ];
    const samplePayments = [{ method: 'CASH', amount: 56 }];
    const sampleTotal    = sampleItems.reduce((s, i) => s + i.quantity * i.unitPrice, 0);

    const printerCategory = (type === 'receipt' || type === 'fiscal') ? 'cashier' : type;
    const printer = await this.getPrinter(printerCategory);
    if (!printer || !printer.enabled) throw new Error(`Impressora '${printerCategory}' não configurada ou desativada`);

    let ticket: Buffer;
    if (type === 'kitchen' || type === 'bar') {
      ticket = this.buildOrderTicket(sampleComanda, sampleItems, type, cfg, false, await this.notesGroups());
    } else if (type === 'receipt') {
      ticket = this.buildReceiptTicket({ ...sampleComanda, items: sampleItems }, samplePayments, sampleTotal, cfg);
    } else {
      ticket = this.buildFiscalTicket(sampleComanda, samplePayments, sampleTotal, cfg);
    }
    await this.escPos.send(printer.ip, printer.port, ticket);
  }

  // ── Builders (lógica pura de montagem de tickets ESC/POS) ─────────────────

  private buildOrderTicket(
    comanda: any, items: any[], category: string, cfg: Record<string, any>, reprint = false,
    catalog: { byItem: Map<string, NotesGroup[]>; all: NotesGroup[] } = { byItem: new Map(), all: [] },
  ): Buffer {
    const area = category.toUpperCase();
    const now  = new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
    // Reenvio: faixa em destaque (letra dupla, fundo preto) para a cozinha/bar não preparar em dobro sem querer
    const body = bodySize(cfg);
    const reprintBanner = [
      CMD.ALIGN_CENTER, CMD.BOLD_ON, CMD.DOUBLE_SIZE, CMD.REVERSE_ON,
      txt(` REENVIO \n`), CMD.REVERSE_OFF, body, CMD.BOLD_OFF,
    ];
    const parts: Buffer[] = [
      CMD.INIT,
      ...(reprint ? [...reprintBanner, txt(`*** ITEM JA ENVIADO ANTES ***\n`), CMD.LF] : []),
      CMD.ALIGN_CENTER, CMD.BOLD_ON, CMD.DOUBLE_HEIGHT,
      txt(`BODOGAMI\n`), body, CMD.BOLD_OFF,
      txt(`${area}\n`), line('='),
      CMD.ALIGN_LEFT,
      CMD.BOLD_ON, txt(`Mesa: ${comanda.table?.label ?? '-'}\n`), CMD.BOLD_OFF,
    ];
    if (cfg.showCliente && comanda.customerName) parts.push(txt(`Cliente: ${comanda.customerName}\n`));
    if (cfg.showComanda) parts.push(txt(`Comanda: #${comanda.number}\n`));
    if (cfg.showGarcom && comanda.user?.name) parts.push(txt(`Garçom: ${comanda.user.name}\n`));
    parts.push(txt(`${now}\n`), line('-'));
    for (const item of items) {
      const name = item.menuItem?.name ?? item.name;
      parts.push(CMD.BOLD_ON, txt(`${item.quantity}x  ${name}\n`), CMD.BOLD_OFF);
      // Opções: uma por linha, só a opção (sem a pergunta do grupo), em negrito para leitura rápida.
      // Observações livres: linha "OBS:" (respeita "Mostrar observações" do modelo).
      const parsed = parseItemNotes(item.notes, this.groupsFor(item.menuItem?.id ?? item.menuItemId, catalog));
      for (const opt of parsed.options) {
        parts.push(CMD.BOLD_ON, ...wrapLine('   >> ', opt, 32).map((l) => txt(`${l}\n`)), CMD.BOLD_OFF);
      }
      if (cfg.showObservacoes) {
        for (const obs of parsed.observations) parts.push(...wrapLine('   OBS: ', obs, 32).map((l) => txt(`${l}\n`)));
      }
      if (reprint && item.createdAt) {
        const original = new Date(item.createdAt).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
        parts.push(txt(`    (pedido original: ${original})\n`));
      }
    }
    parts.push(line('='));
    if (cfg.footerText) parts.push(CMD.ALIGN_CENTER, txt(`${cfg.footerText}\n`), CMD.ALIGN_LEFT);
    if (reprint) parts.push(...reprintBanner, CMD.ALIGN_LEFT);
    parts.push(ticketEnding(cfg));
    return Buffer.concat(parts);
  }

  private buildReceiptTicket(comanda: any, payments: any[], total: number, cfg: Record<string, any>): Buffer {
    const now   = new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
    const items = comanda.items ?? [];
    const subtotal = items.reduce((s: number, i: any) => s + Number(i.unitPrice) * i.quantity, 0);
    const parts: Buffer[] = [
      CMD.INIT, CMD.ALIGN_CENTER, CMD.BOLD_ON, CMD.DOUBLE_HEIGHT,
      txt(`${cfg.storeName || 'BODOGAMI'}\n`), bodySize(cfg), CMD.BOLD_OFF,
    ];
    if (cfg.headerText) parts.push(txt(`${cfg.headerText}\n`));
    if (cfg.showEndereco && cfg.endereco) parts.push(txt(`${cfg.endereco}\n`));
    parts.push(txt(`RECIBO\n`), line('='), CMD.ALIGN_LEFT, txt(`Mesa: ${comanda.table?.label ?? '-'}\n`));
    if (comanda.customerName) parts.push(txt(`Cliente: ${comanda.customerName}\n`));
    parts.push(txt(`Comanda: #${comanda.number}   ${now}\n`), line('-'));
    for (const item of items) {
      const name  = (item.menuItem?.name ?? item.name ?? '').slice(0, 20).padEnd(20);
      const qty   = `${item.quantity}x`.padStart(3);
      const price = fmtBRL(Number(item.unitPrice) * item.quantity);
      parts.push(txt(`${qty} ${name} ${price}\n`));
    }
    parts.push(line('-'), txt(`${'Subtotal'.padEnd(23)}${fmtBRL(subtotal)}\n`));
    if (cfg.showTaxaServico && parseFloat(comanda.surchargeValue) > 0 && comanda.surchargeType) {
      const v = comanda.surchargeType === 'percent'
        ? serviceFeeBase(items) * parseFloat(comanda.surchargeValue) / 100
        : parseFloat(comanda.surchargeValue);
      parts.push(txt(`${'Taxa de servico'.padEnd(23)}${fmtBRL(v)}\n`));
    }
    if (cfg.showDesconto && parseFloat(comanda.discountValue) > 0 && comanda.discountType) {
      const v = comanda.discountType === 'percent'
        ? subtotal * parseFloat(comanda.discountValue) / 100
        : parseFloat(comanda.discountValue);
      parts.push(txt(`${'Desconto'.padEnd(23)}-${fmtBRL(v).trim()}\n`));
    }
    if (Number(comanda.loyaltyDiscount ?? 0) > 0) {
      parts.push(txt(`${'Fidelidade'.padEnd(23)}-${fmtBRL(Number(comanda.loyaltyDiscount)).trim()}\n`));
    }
    parts.push(line('='), CMD.BOLD_ON, txt(`${'TOTAL'.padEnd(23)}${fmtBRL(total)}\n`), CMD.BOLD_OFF, line('-'));
    for (const p of payments) {
      parts.push(txt(`${receiptMethodLabel(p).padEnd(23)}${fmtBRL(Number(p.amount))}\n`));
    }
    for (const e of comanda.loyaltyDetails?.earned ?? []) parts.push(txt(`Pontos ganhos: +${e.points}\n`));
    if (cfg.showAssinatura) {
      parts.push(line('-'), CMD.LF, txt('_'.repeat(28) + '\n'), CMD.ALIGN_CENTER, txt('Assinatura cliente\n'), CMD.ALIGN_LEFT);
    }
    parts.push(line('='), CMD.ALIGN_CENTER);
    if (cfg.footerText) parts.push(txt(`${cfg.footerText}\n`));
    parts.push(ticketEnding(cfg));
    return Buffer.concat(parts);
  }

  private buildFiscalTicket(comanda: any, payments: any[], total: number, cfg: Record<string, any>): Buffer {
    const now = new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
    const parts: Buffer[] = [
      CMD.INIT, bodySize(cfg), CMD.ALIGN_CENTER, CMD.BOLD_ON,
      txt(`${cfg.razaoSocial || 'Bodogami Ltda'}\n`), CMD.BOLD_OFF,
      txt(`CNPJ: ${cfg.cnpj || ''}\n`),
    ];
    if (cfg.endereco) parts.push(txt(`${cfg.endereco}\n`));
    parts.push(
      line('='), CMD.BOLD_ON, txt(`CUPOM FISCAL\n`), CMD.BOLD_OFF, line('='),
      CMD.ALIGN_LEFT, txt(`Comanda: #${comanda.number}   ${now}\n`), line('-'),
      CMD.ALIGN_CENTER, CMD.BOLD_ON, txt(`${'TOTAL'.padEnd(10)}${fmtBRL(total)}\n`), CMD.BOLD_OFF, line('-'),
    );
    if (cfg.footerText) parts.push(txt(`${cfg.footerText}\n`));
    parts.push(ticketEnding(cfg));
    return Buffer.concat(parts);
  }

  private buildSummaryTicket(comanda: any, endCfg?: Record<string, any>): Buffer {
    const now   = new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
    const items = comanda.items ?? [];
    const subtotal = items.reduce((s: number, i: any) => s + Number(i.unitPrice) * i.quantity, 0);
    const feeBase  = serviceFeeBase(items);
    let total = subtotal;
    const sv = Number(comanda.surchargeValue ?? 0);
    const dv = Number(comanda.discountValue  ?? 0);
    if (sv > 0 && comanda.surchargeType) total += comanda.surchargeType === 'percent' ? feeBase * sv / 100 : sv;
    if (dv > 0 && comanda.discountType)  total -= comanda.discountType  === 'percent' ? subtotal * dv / 100 : dv;
    const parts: Buffer[] = [
      CMD.INIT, CMD.ALIGN_CENTER, CMD.BOLD_ON, CMD.DOUBLE_HEIGHT,
      txt(`BODOGAMI\n`), bodySize(endCfg), CMD.BOLD_OFF,
      txt(`RESUMO PARA CONFERENCIA\n`), line('='), CMD.ALIGN_LEFT,
      txt(`Mesa: ${comanda.table?.label ?? '-'}\n`),
    ];
    if (comanda.customerName) parts.push(txt(`Cliente: ${comanda.customerName}\n`));
    parts.push(txt(`Comanda: #${comanda.number}   ${now}\n`), line('-'));
    for (const item of items) {
      const name  = (item.menuItem?.name ?? item.name ?? '').slice(0, 20).padEnd(20);
      const qty   = `${item.quantity}x`.padStart(3);
      const price = fmtBRL(Number(item.unitPrice) * item.quantity);
      parts.push(txt(`${qty} ${name} ${price}\n`));
    }
    parts.push(line('-'), txt(`${'Subtotal'.padEnd(23)}${fmtBRL(subtotal)}\n`));
    if (sv > 0 && comanda.surchargeType) {
      const v = comanda.surchargeType === 'percent' ? feeBase * sv / 100 : sv;
      parts.push(txt(`${'Taxa de servico'.padEnd(23)}${fmtBRL(v)}\n`));
    }
    if (dv > 0 && comanda.discountType) {
      const v = comanda.discountType === 'percent' ? subtotal * dv / 100 : dv;
      parts.push(txt(`${'Desconto'.padEnd(23)}-${fmtBRL(v).trim()}\n`));
    }
    const paidOnline = (comanda.payments ?? []).reduce((s: number, p: any) => s + Number(p.amount), 0);
    parts.push(
      line('='), CMD.BOLD_ON, txt(`${'TOTAL PARCIAL'.padEnd(23)}${fmtBRL(total)}\n`), CMD.BOLD_OFF,
      ...(paidOnline > 0 ? [
        txt(`${'Ja pago online'.padEnd(23)}-${fmtBRL(paidOnline).trim()}\n`),
        CMD.BOLD_ON, txt(`${'FALTA PAGAR'.padEnd(23)}${fmtBRL(Math.max(0, total - paidOnline))}\n`), CMD.BOLD_OFF,
      ] : []),
      line('='), CMD.ALIGN_CENTER,
      txt(`Documento sem valor fiscal\n`), txt(`Apenas para conferencia\n`),
      ticketEnding({ ...endCfg, cutMode: endCfg?.cutMode === 'none' ? 'none' : 'partial' }),
    );
    return Buffer.concat(parts);
  }

  private buildMergeReceiptTicket(table: any, snapshot: any[], merged: any, endCfg?: Record<string, any>): Buffer {
    const now = new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
    const parts: Buffer[] = [
      CMD.INIT, CMD.ALIGN_CENTER, CMD.BOLD_ON, CMD.DOUBLE_HEIGHT,
      txt(`BODOGAMI\n`), bodySize(endCfg), CMD.BOLD_OFF,
      txt(`COMPROVANTE DE JUNCAO\n`), line('='), CMD.ALIGN_LEFT,
      txt(`Mesa: ${table?.label ?? '-'}\n`), txt(`${now}\n`), line('-'),
    ];
    for (const c of snapshot) {
      parts.push(CMD.BOLD_ON, txt(`Comanda #${c.number}${c.customerName ? ' - ' + c.customerName : ''}\n`), CMD.BOLD_OFF);
      for (const item of c.items) {
        parts.push(txt(`  ${item.quantity}x  ${item.name}\n`));
        if (item.notes) parts.push(txt(`      >> ${item.notes}\n`));
      }
      parts.push(txt(`  Subtotal: ${fmtBRL(c.subtotal)}\n`), line('-'));
    }
    const mergedSubtotal = (merged.items ?? []).reduce((s: number, i: any) => s + Number(i.unitPrice) * i.quantity, 0);
    parts.push(
      CMD.BOLD_ON, txt(`Comandas unificadas em #${merged.number}\n`), CMD.BOLD_OFF,
      txt(`Novo subtotal total: ${fmtBRL(mergedSubtotal)}\n`),
      line('='), CMD.ALIGN_CENTER, txt(`Comprovante interno - sem valor fiscal\n`),
      ticketEnding({ ...endCfg, cutMode: endCfg?.cutMode === 'none' ? 'none' : 'partial' }),
    );
    return Buffer.concat(parts);
  }
}
