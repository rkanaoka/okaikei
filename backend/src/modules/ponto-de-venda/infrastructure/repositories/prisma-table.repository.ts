import { Injectable } from '@nestjs/common';
import { PrismaService } from '@/shared/infrastructure/database/prisma.service';
import { TableRepositoryPort } from '@/modules/ponto-de-venda/domain/repositories/table-repository.port';

/** Mesma chave lida pelo módulo cardapio-digital ao gerar o código de acesso. */
export const ACCESS_HOURS_KEY = 'mesa_qr_acesso_horas';

@Injectable()
export class PrismaTableRepository implements TableRepositoryPort {
  constructor(private readonly prisma: PrismaService) {}

  async findAll() {
    return this.prisma.table.findMany({
      include: { comandas: { where: { status: { in: ['OPEN', 'PREPARING'] } } } },
      orderBy: [{ type: 'asc' }, { number: 'asc' }],
    });
  }

  async findById(id: string) {
    return this.prisma.table.findUnique({ where: { id } });
  }

  async findByTypeAndNumber(type: string, number: number) {
    return (this.prisma.table as any).findUnique({ where: { type_number: { type, number } } });
  }

  async create(data: { id: string; type: string; number: number; label: string; capacity?: number }) {
    return this.prisma.table.create({ data: data as any });
  }

  async update(id: string, data: Partial<{ type: string; number: number; label: string; capacity: number; status: string }>) {
    return this.prisma.table.update({ where: { id }, data: data as any });
  }

  async remove(id: string) {
    return this.prisma.table.delete({ where: { id } });
  }

  async setStatus(id: string, status: string) {
    return this.prisma.table.update({ where: { id }, data: { status: status as any } });
  }

  async findQrToken(tableId: string) {
    const row = await this.prisma.tableQrToken.findUnique({ where: { tableId } });
    return row?.token ?? null;
  }

  async getAccessHours() {
    const row = await this.prisma.systemConfig.findUnique({ where: { key: ACCESS_HOURS_KEY } });
    const n = Number(row?.value);
    return Number.isFinite(n) && n > 0 ? n : null;
  }

  async setAccessHours(hours: number) {
    await this.prisma.systemConfig.upsert({
      where:  { key: ACCESS_HOURS_KEY },
      update: { value: hours },
      create: { key: ACCESS_HOURS_KEY, value: hours },
    });
  }

  async saveQrToken(tableId: string, token: string) {
    await this.prisma.tableQrToken.upsert({
      where:  { tableId },
      update: { token, createdAt: new Date() },
      create: { tableId, token },
    });
  }
}
