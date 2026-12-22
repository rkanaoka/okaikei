import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '@/shared/infrastructure/database/prisma.service';
import * as sharp from 'sharp';
import { randomBytes } from 'crypto';
import { uuidv7 } from 'uuidv7';
import { CardapioDigitalSettingsService } from './cardapio-digital-settings.service';
import { CardapioOrderWriterService, EnrichedOrderItem } from './cardapio-order-writer.service';
import { DigitalPaymentService, PaymentRequiredResponse } from './digital-payment.service';
import { DigitalPaymentSettingsService } from './digital-payment-settings.service';

const OPTION_GROUPS_INCLUDE = {
  optionGroups: {
    where:   { active: true },
    include: { options: { where: { active: true }, orderBy: [{ sortOrder: 'asc' as const }, { name: 'asc' as const }] } },
  },
};

// A relação M2M não preserva ordem customizada — reordena pelos ids em optionGroupOrder (mesma lógica de MenuService).
function orderGroups(groups: any[], order: string[]): any[] {
  if (!order?.length) return groups;
  const byId    = new Map(groups.map((g) => [g.id, g]));
  const ordered = order.filter((id) => byId.has(id)).map((id) => byId.get(id));
  const rest    = groups.filter((g) => !order.includes(g.id));
  return [...ordered, ...rest];
}

/**
 * Itens que o cliente vê/pede no cardápio digital: sem categoria ou com categoria marcada para
 * aparecer (Admin › Cardápio › Categorias). Categoria oculta continua no Caixa normalmente.
 */
const VISIBLE_IN_DIGITAL_MENU = {
  OR: [{ categoryId: null }, { menuCategory: { showInDigitalMenu: true } }],
};

/** Token da comanda = id UUID; outro formato iria ao Prisma e viraria erro 500. */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class CardapioDigitalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: CardapioDigitalSettingsService,
    private readonly writer: CardapioOrderWriterService,
    private readonly payments: DigitalPaymentService,
    private readonly paymentSettings: DigitalPaymentSettingsService,
  ) {}

  // ── GET /cardapio/menu ────────────────────────────────────────────────────

  async getMenu() {
    // As fotos NÃO vão no JSON (eram ~99% dos bytes: 5,9 MB para 124 itens). O item traz
    // só a URL da foto, versionada por updatedAt; a VPS busca/cacheia cada imagem em
    // GET /cardapio/images/:id e o navegador guarda por 1 ano (a URL muda quando a foto muda).
    const [items, categories] = await Promise.all([
      this.prisma.menuItem.findMany({
        where: { available: true, ...VISIBLE_IN_DIGITAL_MENU },
        select: {
          id: true, name: true, description: true, price: true, category: true, categoryId: true,
          available: true, sortOrder: true, optionGroupOrder: true, updatedAt: true, chargeServiceFee: true,
          ...OPTION_GROUPS_INCLUDE,
        },
        orderBy: [{ menuCategory: { sortOrder: 'asc' } }, { sortOrder: 'asc' }],
      }),
      this.prisma.menuCategory.findMany({ where: { showInDigitalMenu: true }, orderBy: { sortOrder: 'asc' } }),
    ]);
    // Quais itens têm foto e se ela é externa (http) — sem carregar o conteúdo das fotos embutidas
    const withPhoto = await this.prisma.menuItem.findMany({
      where:  { available: true, imageUrl: { not: null } },
      select: { id: true, imageUrl: false, updatedAt: true },
    });
    const external = await this.prisma.menuItem.findMany({
      where:  { available: true, imageUrl: { startsWith: 'http' } },
      select: { id: true, imageUrl: true },
    });
    const externalById = new Map(external.map((e) => [e.id, e.imageUrl]));
    const photoVersion = new Map(withPhoto.map((p) => [p.id, p.updatedAt.getTime().toString(36)]));
    const photoUrl = (id: string) => {
      if (externalById.has(id)) return externalById.get(id) ?? null;
      const v = photoVersion.get(id);
      return v ? `/api/menu/images/${id}?v=${v}` : null;
    };

    return {
      // Vitrine do app (boas-vindas, ofertas, destaques, avaliações, favoritos) —
      // editada em Admin > Cardápio > Cardápio digital; só o que está ligado vem aqui.
      settings: {
        ...(await this.settings.getPublic(items.map((i) => i.id))),
        // Taxa de serviço sugerida no pagamento digital (null = desligada). Vai no cardápio para o
        // app refletir o admin sem o cliente reescanear o QR (o acesso da mesa é gravado no aparelho).
        serviceFeePercent: await this.paymentSettings.serviceFeePercent(),
      },
      categories: categories.map((c) => ({
        id: c.id,
        name: c.name,
        sortOrder: c.sortOrder,
      })),
      items: items.map((item) => ({
        id: item.id,
        name: item.name,
        description: item.description ?? null,
        price: Number(item.price),
        category: item.category,
        categoryId: item.categoryId ?? null,
        available: item.available,
        sortOrder: item.sortOrder,
        // false = não entra na base da taxa de serviço (o app calcula a taxa sugerida no carrinho)
        chargeServiceFee: item.chargeServiceFee !== false,
        imageUrl: photoUrl(item.id),
        optionGroups: orderGroups(item.optionGroups as any[], item.optionGroupOrder).map((g: any) => ({
          id: g.id,
          name: g.name,
          minSelect: g.minSelect,
          maxSelect: g.maxSelect,
          options: g.options.map((o: any) => ({ id: o.id, name: o.name, price: Number(o.price) })),
        })),
      })),
    };
  }

  // ── GET /cardapio/images/:id ──────────────────────────────────────────────

  /**
   * Foto do item em binário (para a VPS cachear). size 'sm' = miniatura de 320px para os
   * cards (as fotos têm 800px e os cards exibem ~112px); 'lg' = foto como foi salva.
   */
  async getImage(id: string, size: 'sm' | 'lg'): Promise<{ contentType: string; body: Buffer } | null> {
    const item = await this.prisma.menuItem.findUnique({ where: { id }, select: { imageUrl: true } });
    const value = item?.imageUrl;
    if (!value || !value.startsWith('data:image/')) return null;
    const contentType = value.slice(5, value.indexOf(';'));
    const body = Buffer.from(value.slice(value.indexOf(',') + 1), 'base64');
    if (size === 'lg') return { contentType, body };
    const thumb = await sharp(body).resize(320, 320, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 72 }).toBuffer();
    return { contentType: 'image/webp', body: thumb };
  }

  // Soma ao preço base do item o valor das opções selecionadas — a fonte da
  // verdade do preço é sempre o servidor (nunca o total calculado no
  // cliente), validando que cada opção pertence de fato a um grupo
  // vinculado ao item (evita id de opção de outro item/grupo).
  private async computeUnitPrice(menuItemId: string, selectedOptionIds?: string[]): Promise<{ menuItem: any; unitPrice: number }> {
    const menuItem = await this.prisma.menuItem.findUnique({
      where: { id: menuItemId },
      include: { ...OPTION_GROUPS_INCLUDE, menuCategory: { select: { showInDigitalMenu: true } } },
    });
    if (!menuItem) throw new BadRequestException(`Item ${menuItemId} não encontrado`);
    if (!menuItem.available) throw new BadRequestException(`Item "${menuItem.name}" não disponível`);
    // Categoria oculta no cardápio digital: o item não pode ser pedido pelo app (só pelo Caixa)
    if (menuItem.menuCategory && !menuItem.menuCategory.showInDigitalMenu) {
      throw new BadRequestException(`Item "${menuItem.name}" não disponível no cardápio digital`);
    }

    const base = Number(menuItem.price);
    if (!selectedOptionIds?.length) return { menuItem, unitPrice: base };

    const priceByOptionId = new Map<string, number>();
    for (const g of (menuItem as any).optionGroups ?? []) {
      for (const o of g.options ?? []) priceByOptionId.set(o.id, Number(o.price));
    }

    let extra = 0;
    for (const optionId of selectedOptionIds) {
      const price = priceByOptionId.get(optionId);
      if (price === undefined) {
        throw new BadRequestException(`Opção inválida para o item "${menuItem.name}"`);
      }
      extra += price;
    }
    return { menuItem, unitPrice: base + extra };
  }

  // ── POST /cardapio/mesa/acesso ────────────────────────────────────────────

  /**
   * Leitura do QR permanente da mesa → código de acesso ALEATÓRIO gerado aqui, válido por
   * N horas (Admin › Configurações › Mesas e Comandas; padrão 15h). O app só guarda este
   * código (nunca o do QR) e o usa para pedir; vencido, o cliente escaneia o QR de novo.
   */
  async createMesaAccess(qrToken: string) {
    const table = await this.tableByQrToken(qrToken);
    if (!table) throw new NotFoundException('QR Code inválido ou desatualizado. Peça ajuda ao atendente.');

    const row = await this.prisma.systemConfig.findUnique({ where: { key: 'mesa_qr_acesso_horas' } });
    const hours = Number(row?.value) > 0 ? Number(row?.value) : 15;
    const code = randomBytes(16).toString('base64url'); // 22 caracteres, 128 bits
    const expiresAt = new Date(Date.now() + hours * 60 * 60 * 1000);

    await this.prisma.tableAccessSession.create({ data: { code, tableId: table.id, expiresAt } });
    // Limpeza oportunista: apaga códigos vencidos há mais de 1 dia
    this.prisma.tableAccessSession
      .deleteMany({ where: { expiresAt: { lt: new Date(Date.now() - 24 * 60 * 60 * 1000) } } })
      .catch(() => undefined);

    // digitalPayment: só para o app rotular o botão ("Pagar e enviar"); quem decide é o pedido
    const digitalPayment = await this.paymentSettings.requiresPayment(table);
    // Taxa de serviço sugerida no pagamento online (o cliente pode desmarcar); null = sem taxa
    const serviceFeePercent = digitalPayment ? await this.paymentSettings.serviceFeePercent() : null;
    return { code, label: table.label, expiresAt: expiresAt.toISOString(), digitalPayment, serviceFeePercent };
  }

  /** Mesa de um código de acesso. `expired` diferencia vencido de inexistente (mensagem ao cliente). */
  private async tableByAccessCode(code: string): Promise<{ table: any | null; expired: boolean }> {
    if (!/^[A-Za-z0-9_-]{16,32}$/.test(code ?? '')) return { table: null, expired: false };
    const session = await this.prisma.tableAccessSession.findUnique({ where: { code } });
    if (!session) return { table: null, expired: false };
    if (session.expiresAt.getTime() <= Date.now()) return { table: null, expired: true };
    return { table: await this.prisma.table.findUnique({ where: { id: session.tableId } }), expired: false };
  }

  private async tableByQrToken(token: string) {
    if (!/^[A-Za-z0-9_-]{8,32}$/.test(token ?? '')) return null;
    const row = await this.prisma.tableQrToken.findUnique({ where: { token } });
    return row ? this.prisma.table.findUnique({ where: { id: row.tableId } }) : null;
  }

  // ── POST /cardapio/pedido ─────────────────────────────────────────────────

  async createPedido(dto: {
    customerName: string;
    tableToken?: string;
    tableId?: string;
    tableNumber?: string;
    /** Origem do cardapio-app (retorno do checkout quando o admin não fixou o endereço). */
    returnUrl?: string;
    /** Pagamento digital: true = cliente manteve a taxa sugerida; false = desmarcou; ausente = não foi exibida. */
    serviceFee?: boolean;
    items: Array<{ menuItemId: string; qty: number; notes?: string; selectedOptionIds?: string[] }>;
  }): Promise<ReturnType<CardapioDigitalService['getComanda']> | PaymentRequiredResponse> {
    // tableToken: código de ACESSO temporário (gerado na leitura do QR) — único caminho do app atual.
    // tableId: QR Code antigo (?mesa=<id>), aceito até os QR impressos serem trocados.
    // tableNumber: digitação manual legada (o app não oferece mais).
    let table: any = null;
    if (dto.tableToken) {
      const found = await this.tableByAccessCode(dto.tableToken);
      if (found.expired) throw new BadRequestException('Seu acesso à mesa expirou. Escaneie o QR Code da mesa novamente.');
      if (!found.table) throw new BadRequestException('QR Code inválido ou desatualizado. Peça ajuda ao atendente.');
      table = found.table;
    } else if (dto.tableId) {
      table = await this.prisma.table.findUnique({ where: { id: dto.tableId } });
    } else if (dto.tableNumber) {
      table = await this.prisma.table.findFirst({ where: { type: 'MESA' as any, number: Number(dto.tableNumber) } });
    }

    const enrichedItems = await this.enrichItems(dto.items);

    // Pagamento digital: mesa configurada no admin → o pedido só vira comanda (e vai para a
    // cozinha) depois que o pagamento for aprovado. Aqui só nasce o checkout.
    if (await this.paymentSettings.requiresPayment(table)) {
      return this.payments.start({
        kind: 'NEW',
        table,
        customerName: dto.customerName ?? null,
        items: enrichedItems,
        returnUrl: dto.returnUrl,
        serviceFee: dto.serviceFee,
      });
    }

    const comandaId = uuidv7();
    await this.writer.createComanda(this.prisma, {
      comandaId,
      table,
      customerName: dto.customerName ?? null,
      notes: !table ? `Mesa: ${dto.tableNumber ?? dto.tableId ?? '?'}` : null,
      items: enrichedItems,
    });
    await this.writer.markTableOccupied(table?.id);
    await this.writer.dispatchToKitchen(comandaId, enrichedItems.map((i) => i.id), 'created');
    return this.getComanda(comandaId);
  }

  /** Valida itens/opções e congela o preço (sempre calculado aqui, nunca no cliente). */
  private async enrichItems(
    items: Array<{ menuItemId: string; qty: number; notes?: string; selectedOptionIds?: string[] }>,
  ): Promise<EnrichedOrderItem[]> {
    const out: EnrichedOrderItem[] = [];
    for (const it of items) {
      const { menuItem, unitPrice } = await this.computeUnitPrice(it.menuItemId, it.selectedOptionIds);
      out.push({
        id: uuidv7(),
        menuItemId: it.menuItemId,
        name: menuItem.name,
        quantity: it.qty ?? 1,
        unitPrice,
        notes: it.notes ?? null,
        chargeServiceFee: menuItem.chargeServiceFee !== false,
      });
    }
    return out;
  }

  // ── GET /cardapio/comanda/:token ──────────────────────────────────────────

  async getComanda(token: string) {
    if (!UUID_RE.test(token ?? '')) throw new NotFoundException('Comanda não encontrada');
    const comanda = await this.prisma.comanda.findUnique({
      where: { id: token },
      include: {
        items: { include: { menuItem: true } },
        table: true,
      },
    });

    if (!comanda) throw new NotFoundException(`Comanda ${token} não encontrada`);
    return this.mapComandaToResponse(comanda);
  }

  // ── POST /cardapio/comanda/:token/items ───────────────────────────────────

  async addItems(
    token: string,
    dto: { items: Array<{ menuItemId: string; qty: number; notes?: string; selectedOptionIds?: string[] }>; returnUrl?: string; serviceFee?: boolean },
  ): Promise<ReturnType<CardapioDigitalService['getComanda']> | PaymentRequiredResponse> {
    if (!UUID_RE.test(token ?? '')) throw new NotFoundException('Comanda não encontrada');
    const comanda = await this.prisma.comanda.findUnique({ where: { id: token }, include: { table: true } });
    if (!comanda) throw new NotFoundException(`Comanda ${token} não encontrada`);
    if (comanda.status !== 'OPEN' && comanda.status !== 'PREPARING') {
      throw new BadRequestException('Comanda não está aberta para receber novos itens');
    }

    const toInsert = await this.enrichItems(dto.items);

    if (await this.paymentSettings.requiresPayment(comanda.table)) {
      return this.payments.start({
        kind: 'ADD',
        comandaId: token,
        table: comanda.table,
        customerName: comanda.customerName,
        items: toInsert,
        returnUrl: dto.returnUrl,
        serviceFee: dto.serviceFee,
      });
    }

    await this.writer.insertItems(this.prisma, token, toInsert);
    await this.writer.dispatchToKitchen(token, toInsert.map((i) => i.id), 'updated');
    return this.getComanda(token);
  }

  // ── Helper ────────────────────────────────────────────────────────────────

  private mapComandaToResponse(comanda: any) {
    const tableNumber =
      comanda.table?.label ??
      comanda.table?.number?.toString() ??
      (comanda.notes?.startsWith('Mesa: ')
        ? comanda.notes.replace('Mesa: ', '')
        : null);

    const total = (comanda.items ?? [])
      .filter((i: any) => i.status !== 'CANCELLED')
      .reduce((s: number, i: any) => s + Number(i.unitPrice) * i.quantity, 0);

    return {
      token: comanda.id,
      customerName: comanda.customerName ?? null,
      tableNumber,
      status: comanda.status,
      items: (comanda.items ?? []).map((i: any) => ({
        id: i.id,
        name: i.menuItem?.name ?? '',
        quantity: i.quantity,
        unitPrice: Number(i.unitPrice),
        status: i.status,
        notes: i.notes ?? null,
      })),
      total: Math.round(total * 100) / 100,
    };
  }
}
