import { Injectable } from '@nestjs/common';
import { PrismaService } from '@/shared/infrastructure/database/prisma.service';
import { PdvOperationRecord, PdvOperationRepositoryPort } from '@/modules/pdv-mobile/domain/repositories/pdv-operation-repository.port';

// `as any`: mesmo padrão dos módulos de estoque/fiscal para modelos novos.
@Injectable()
export class PrismaPdvOperationRepository implements PdvOperationRepositoryPort {
  constructor(private readonly prisma: PrismaService) {}

  async create(record: PdvOperationRecord) {
    await (this.prisma as any).pdvMobileOperation.create({ data: { ...record, detail: record.detail ?? undefined } });
  }
}
