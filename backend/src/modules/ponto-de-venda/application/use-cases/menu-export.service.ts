import { Inject, Injectable } from '@nestjs/common';
import * as ExcelJS from 'exceljs';
import { MENU_REPOSITORY_PORT, MenuRepositoryPort } from '@/modules/ponto-de-venda/domain/repositories/menu-repository.port';
import { OptionGroupsService } from '@/modules/ponto-de-venda/application/use-cases/option-groups.service';

const PRINT_LABEL: Record<string, string> = { kitchen: 'Cozinha', bar: 'Bar', cashier: 'Caixa' };
const WEEKDAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const BRL = '"R$" #,##0.00';

const yesNo = (v: unknown) => (v ? 'Sim' : 'Não');

/** { enabled, days, startTime, endTime } → "Seg, Ter, Qua · 11:00–15:00" (vazio = sempre disponível). */
function scheduleText(s: any): string {
  if (!s || s.enabled === false) return 'Sempre';
  const days = Array.isArray(s.days) && s.days.length && s.days.length < 7
    ? [...s.days].sort((a: number, b: number) => a - b).map((d: number) => WEEKDAYS[d] ?? d).join(', ')
    : 'Todos os dias';
  const hours = s.startTime && s.endTime ? ` · ${s.startTime}–${s.endTime}` : '';
  return `${days}${hours}`;
}

/** Datas do Prisma → horário de São Paulo, sem fuso (o Excel não guarda fuso). */
function localDate(d: Date | string | null | undefined): Date | null {
  if (!d) return null;
  const date = new Date(d);
  const p = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(date).reduce<Record<string, string>>((a, x) => { a[x.type] = x.value; return a; }, {});
  return new Date(Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second));
}

function styleSheet(ws: ExcelJS.Worksheet) {
  const header = ws.getRow(1);
  header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0D1B2A' } };
  header.alignment = { vertical: 'middle', wrapText: true };
  header.height = 30;
  ws.views = [{ state: 'frozen', ySplit: 1, xSplit: 0 }];
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: ws.columnCount } };
}

/**
 * Exporta o cardápio completo (Admin › Cardápio › Itens do cardápio) em .xlsx:
 *  - "Cardápio": um prato por linha, com cadastro, impressão, disponibilidade, opções e dados fiscais;
 *  - "Opções": grupos de opções e cada opção (preço adicional, ativa, pratos vinculados);
 *  - "Categorias".
 * Inclui itens indisponíveis (coluna "Disponível").
 */
@Injectable()
export class MenuExportService {
  constructor(
    @Inject(MENU_REPOSITORY_PORT) private readonly repo: MenuRepositoryPort,
    private readonly optionGroups: OptionGroupsService,
  ) {}

  async exportXlsx(): Promise<Buffer> {
    const [items, groups, categories] = await Promise.all([
      this.repo.findAllItemsForExport(),
      this.optionGroups.findAll(),
      this.repo.findAllCategories(),
    ]);

    const wb = new ExcelJS.Workbook();
    wb.creator = 'Bodogami — Okaikei';
    wb.created = new Date();

    // ── Cardápio ────────────────────────────────────────────────────────────
    const ws = wb.addWorksheet('Cardápio');
    ws.columns = [
      { header: 'Categoria', key: 'categoria', width: 18 },
      { header: 'Subcategoria', key: 'subcategoria', width: 16 },
      { header: 'Nome', key: 'nome', width: 32 },
      { header: 'Descrição', key: 'descricao', width: 50 },
      { header: 'Preço (R$)', key: 'preco', width: 12, style: { numFmt: BRL } },
      { header: 'Disponível', key: 'disponivel', width: 11 },
      { header: 'Horário de disponibilidade', key: 'horario', width: 28 },
      { header: 'Impressão (destino)', key: 'impressao', width: 18 },
      { header: 'Cobra taxa de serviço', key: 'taxa', width: 13 },
      { header: 'Grupos de opções', key: 'grupos', width: 40 },
      { header: 'Ordem', key: 'ordem', width: 8 },
      { header: 'Tem foto', key: 'foto', width: 9 },
      { header: 'Modelo fiscal', key: 'modeloFiscal', width: 22 },
      { header: 'NCM', key: 'ncm', width: 11 },
      { header: 'CEST', key: 'cest', width: 10 },
      { header: 'CFOP', key: 'cfop', width: 8 },
      { header: 'Unidade', key: 'unidade', width: 9 },
      { header: 'Origem (ICMS)', key: 'origem', width: 10 },
      { header: 'CST/CSOSN ICMS', key: 'icms', width: 10 },
      { header: 'CST PIS', key: 'pis', width: 8 },
      { header: 'CST COFINS', key: 'cofins', width: 9 },
      { header: 'Cód. benefício fiscal', key: 'beneficio', width: 14 },
      { header: 'CST IBS/CBS', key: 'ibsCbs', width: 10 },
      { header: 'Classificação IBS/CBS', key: 'ibsCbsClass', width: 14 },
      { header: 'Outros campos fiscais', key: 'fiscalExtra', width: 40 },
      { header: 'Criado em', key: 'criado', width: 17, style: { numFmt: 'dd/mm/yyyy hh:mm' } },
      { header: 'Atualizado em', key: 'atualizado', width: 17, style: { numFmt: 'dd/mm/yyyy hh:mm' } },
      { header: 'ID', key: 'id', width: 38 },
    ];

    for (const i of items) {
      const groupNames = new Map<string, string>((i.optionGroups ?? []).map((g: any) => [g.id, g.name]));
      const ordered = [
        ...(i.optionGroupOrder ?? []).filter((id: string) => groupNames.has(id)),
        ...[...groupNames.keys()].filter((id) => !(i.optionGroupOrder ?? []).includes(id)),
      ];
      const extra = i.fiscalExtra && typeof i.fiscalExtra === 'object'
        ? Object.entries(i.fiscalExtra).filter(([k]) => !k.startsWith('interno_')).map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : v}`).join('; ')
        : '';
      const printTargets: string[] = i.printCategories?.length ? i.printCategories : [i.category];
      ws.addRow({
        categoria: i.menuCategory?.name ?? '',
        subcategoria: i.subcategory ?? '',
        nome: i.name,
        descricao: i.description ?? '',
        preco: Number(i.price),
        disponivel: yesNo(i.available),
        horario: scheduleText(i.availabilitySchedule),
        impressao: printTargets.map((c) => PRINT_LABEL[c] ?? c).join(', '),
        taxa: yesNo(i.chargeServiceFee !== false),
        grupos: ordered.map((id) => groupNames.get(id)).join('; '),
        ordem: i.sortOrder ?? 0,
        foto: yesNo(i.imageUrl),
        modeloFiscal: i.fiscalTemplate?.name ?? (i.fiscalNcm ? 'Manual' : ''),
        ncm: i.fiscalNcm ?? '',
        cest: i.fiscalCest ?? '',
        cfop: i.fiscalCfop ?? '',
        unidade: i.fiscalUnidadeComercial ?? '',
        origem: i.fiscalIcmsOrigem ?? '',
        icms: i.fiscalIcmsSituacao ?? '',
        pis: i.fiscalPisSituacao ?? '',
        cofins: i.fiscalCofinsSituacao ?? '',
        beneficio: i.fiscalCodigoBeneficio ?? '',
        ibsCbs: i.fiscalIbsCbsSituacao ?? '',
        ibsCbsClass: i.fiscalIbsCbsClassificacao ?? '',
        fiscalExtra: extra,
        criado: localDate(i.createdAt),
        atualizado: localDate(i.updatedAt),
        id: i.id,
      });
    }
    // Códigos fiscais como texto (não perder zeros à esquerda, ex.: CST "01", NCM "0901…")
    for (const key of ['ncm', 'cest', 'cfop', 'origem', 'icms', 'pis', 'cofins', 'beneficio', 'ibsCbs', 'ibsCbsClass']) {
      ws.getColumn(key).numFmt = '@';
    }
    ws.getColumn('descricao').alignment = { wrapText: true, vertical: 'top' };
    styleSheet(ws);
    // Indisponíveis em cinza
    ws.eachRow((row, n) => {
      if (n > 1 && row.getCell('disponivel').value === 'Não') row.font = { color: { argb: 'FF999999' } };
    });

    // ── Opções ──────────────────────────────────────────────────────────────
    const wo = wb.addWorksheet('Opções');
    wo.columns = [
      { header: 'Grupo', key: 'grupo', width: 36 },
      { header: 'Mín. escolhas', key: 'min', width: 10 },
      { header: 'Máx. escolhas', key: 'max', width: 10 },
      { header: 'Grupo ativo', key: 'grupoAtivo', width: 10 },
      { header: 'Opção', key: 'opcao', width: 30 },
      { header: 'Preço adicional (R$)', key: 'preco', width: 14, style: { numFmt: BRL } },
      { header: 'Opção ativa', key: 'ativa', width: 10 },
      { header: 'Pratos vinculados', key: 'pratos', width: 60 },
    ];
    for (const g of groups ?? []) {
      const pratos = (g.menuItems ?? []).map((m: any) => m.name).join('; ');
      const opts = g.options?.length ? g.options : [null];
      for (const o of opts) {
        wo.addRow({
          grupo: g.name, min: g.minSelect, max: g.maxSelect, grupoAtivo: yesNo(g.active !== false),
          opcao: o?.name ?? '(sem opções)', preco: o ? Number(o.price ?? 0) : null, ativa: o ? yesNo(o.active !== false) : '',
          pratos,
        });
      }
    }
    styleSheet(wo);

    // ── Categorias ──────────────────────────────────────────────────────────
    const wc = wb.addWorksheet('Categorias');
    wc.columns = [
      { header: 'Categoria', key: 'nome', width: 28 },
      { header: 'Ordem', key: 'ordem', width: 8 },
      { header: 'Pratos', key: 'pratos', width: 8 },
      { header: 'Disponíveis', key: 'disponiveis', width: 11 },
    ];
    for (const c of categories ?? []) {
      const own = items.filter((i: any) => i.categoryId === c.id);
      wc.addRow({ nome: c.name, ordem: c.sortOrder ?? 0, pratos: own.length, disponiveis: own.filter((i: any) => i.available).length });
    }
    const noCat = items.filter((i: any) => !i.categoryId);
    if (noCat.length) wc.addRow({ nome: '(sem categoria)', ordem: null, pratos: noCat.length, disponiveis: noCat.filter((i: any) => i.available).length });
    styleSheet(wc);

    return Buffer.from(await wb.xlsx.writeBuffer());
  }
}
