import { Controller, Post, Put, Body, Get, Param, UseGuards } from '@nestjs/common';
import { PrintingService } from '@/modules/ponto-de-venda/application/use-cases/printing.service';
import { PrismaService } from '@/shared/infrastructure/database/prisma.service';
import { PrintersService } from '@/modules/ponto-de-venda/application/use-cases/printers.service';
import { PrintRetryQueueService } from '@/modules/ponto-de-venda/application/use-cases/print-retry-queue.service';
import { JwtAuthGuard } from '@/modules/auth/infrastructure/guards/jwt-auth.guard';
import { PermissionsGuard, RequirePermission } from '@/modules/auth/infrastructure/guards/permissions.guard';

@Controller('print')
export class PrintingController {
  constructor(
    private readonly printing: PrintingService,
    private readonly prisma: PrismaService,
    private readonly printers: PrintersService,
    private readonly retryQueue: PrintRetryQueueService,
  ) {}

  // ── Cadastro (Admin > Configurações > Impressoras) ─────────────────────────
  @Get('printers')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('configuracoes')
  listPrinters() {
    return this.printers.list();
  }

  @Put('printers/:category')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('configuracoes')
  savePrinter(@Param('category') category: string, @Body() body: { ip?: string; port?: number; label?: string | null; enabled?: boolean }) {
    return this.printers.save(category, body);
  }

  // ── Teste de impressora ────────────────────────────────────────────────────
  // POST /api/print/test/:category   (category: kitchen | bar | cashier)
  // Body opcional { ip, port }: testa um endereço ainda não salvo (tela de Impressoras).
  @Post('test/:category')
  async test(@Param('category') category: string, @Body() body?: { ip?: string; port?: number }) {
    const saved = await this.prisma.printer.findUnique({ where: { category } });
    const printer = body?.ip
      ? { ip: body.ip.trim(), port: Number(body.port) || 9100, label: saved?.label ?? category, enabled: true }
      : saved;
    if (!printer) return { ok: false, error: `Impressora '${category}' não cadastrada — configure em Admin > Configurações > Impressoras.` };
    if (!printer.enabled) return { ok: false, error: `Impressora '${category}' está desativada.` };

    try {
      await this.printing.printTest(category, printer);
      return { ok: true, message: `Teste enviado para ${printer.label} (${printer.ip}:${printer.port})` };
    } catch (e: any) {
      return { ok: false, error: e.message };
    }
  }

  // ── Fila de contingência ───────────────────────────────────────────────────
  // GET /api/print/retry-queue — reimpressões pendentes e últimas falhas definitivas
  @Get('retry-queue')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermission('configuracoes')
  retryQueueStatus() {
    return this.retryQueue.status();
  }

  // ── Status das impressoras ─────────────────────────────────────────────────
  // GET /api/print/status
  @Get('status')
  async status() {
    const printers = await this.prisma.printer.findMany({ orderBy: { category: 'asc' } });
    return printers.map(p => ({
      category: p.category,
      label:    p.label,
      ip:       p.ip,
      port:     p.port,
      enabled:  p.enabled,
    }));
  }

  // ── Re-impressão manual ───────────────────────────────────────────────────
  // POST /api/print/reprint
  @Post('reprint')
  async reprint(@Body() body: { type: 'order' | 'receipt'; comandaId: string }) {
    const comanda = await this.prisma.comanda.findUnique({
      where:   { id: body.comandaId },
      include: { table: true, items: { include: { menuItem: true } }, payments: true },
    });
    if (!comanda) return { ok: false, error: 'Comanda não encontrada' };

    if (body.type === 'receipt') {
      const total = comanda.payments.reduce((s: number, p: any) => s + Number(p.amount), 0);
      await this.printing.printReceipt(comanda, comanda.payments, total);
    } else {
      await this.printing.printOrderItems(comanda, comanda.items);
    }

    return { ok: true };
  }

  // ── Reenvio de um item (Caixa › comanda › botão 🔁 do item) ──────────────
  // POST /api/print/reprint-item  { comandaId, itemId } — ticket sai marcado como REENVIO
  @Post('reprint-item')
  async reprintItem(@Body() body: { comandaId?: string; itemId?: string }) {
    const item = body?.itemId
      ? await this.prisma.comandaItem.findUnique({ where: { id: body.itemId }, include: { menuItem: true } })
      : null;
    if (!item || item.comandaId !== body.comandaId) return { ok: false, error: 'Item não encontrado nesta comanda' };
    if (String(item.status) === 'CANCELLED') return { ok: false, error: 'Item cancelado não pode ser reenviado' };

    const comanda = await this.prisma.comanda.findUnique({
      where:   { id: item.comandaId },
      include: { table: true, user: { select: { name: true } } },
    });
    if (!comanda) return { ok: false, error: 'Comanda não encontrada' };

    const results = await this.printing.reprintOrderItems(comanda, [item]);
    const AREA: Record<string, string> = { kitchen: 'Cozinha', bar: 'Bar', cashier: 'Caixa' };
    const name = (c: string) => AREA[c] ?? c;
    const printed = results.filter((r) => r.status === 'printed').map((r) => name(r.category));
    const queued  = results.filter((r) => r.status === 'queued').map((r) => name(r.category));
    const skipped = results.filter((r) => r.status === 'skipped');
    if (!printed.length && !queued.length) {
      return {
        ok: false,
        error: skipped.length
          ? `Não impresso: ${skipped.map((r) => `${name(r.category)} (${r.reason})`).join(', ')}`
          : 'Item sem área de impressão configurada',
      };
    }
    const msg = [
      printed.length ? `Reenviado para ${printed.join(' e ')}` : '',
      queued.length ? `${queued.join(' e ')} sem resposta — vai tentar de novo automaticamente` : '',
    ].filter(Boolean).join('. ');
    return { ok: true, message: msg, results };
  }
}
