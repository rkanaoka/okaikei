import { ConflictException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '@/shared/infrastructure/database/prisma.service';
import { CustomerRepositoryPort } from '@/modules/relacionamentos/domain/repositories/customer-repository.port';

const INCLUDE = {
  enrollments: {
    include: { program: { select: { id: true, name: true, active: true, returnEnabled: true, pointsEnabled: true } } },
    orderBy: [{ joinedAt: 'asc' as const }, { id: 'asc' as const }],
  },
};

/** Dois cadastros simultâneos do mesmo documento: o banco recusa o segundo. */
async function uniqueDocument<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException('CPF/CNPJ já cadastrado');
    throw e;
  }
}

@Injectable()
export class PrismaCustomerRepository implements CustomerRepositoryPort {
  constructor(private readonly prisma: PrismaService) {}

  async findAll() {
    return this.prisma.customer.findMany({ include: INCLUDE, orderBy: { name: 'asc' } });
  }

  async findById(id: string) {
    return this.prisma.customer.findUnique({ where: { id }, include: INCLUDE });
  }

  async findByDocument(document: string) {
    return this.prisma.customer.findUnique({ where: { document } });
  }

  async search(q: { document?: string; phone?: string; name?: string }, limit: number) {
    const or: Prisma.CustomerWhereInput[] = [];
    if (q.document) or.push({ document: q.document });
    if (q.phone) or.push({ whatsapp: q.phone }, { phone: q.phone });
    if (q.name) or.push({ name: { contains: q.name, mode: 'insensitive' } }, { tradeName: { contains: q.name, mode: 'insensitive' } });
    if (!or.length) return [];
    return this.prisma.customer.findMany({ where: { active: true, OR: or }, include: INCLUDE, orderBy: { name: 'asc' }, take: limit });
  }

  async create(data: Record<string, any>) {
    return uniqueDocument(() => this.prisma.customer.create({ data: data as Prisma.CustomerUncheckedCreateInput, include: INCLUDE }));
  }

  async update(id: string, data: Record<string, any>) {
    return uniqueDocument(() => this.prisma.customer.update({ where: { id }, data, include: INCLUDE }));
  }
}
