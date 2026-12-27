import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { uuidv7 } from 'uuidv7';
import { PrismaService } from '@/shared/infrastructure/database/prisma.service';
import { LoyaltyRepositoryPort, LoyaltySettlement, TransactionHandle } from '@/modules/relacionamentos/domain/repositories/loyalty-repository.port';
import { LoyaltyMember } from '@/modules/relacionamentos/domain/value-objects/loyalty-rules';

const PROGRAM_INCLUDE = {
  returnMenuItem: { select: { id: true, name: true, price: true } },
  rewards: { orderBy: { pointsCost: 'asc' as const }, include: { menuItem: { select: { id: true, name: true, price: true } } } },
  _count: { select: { enrollments: { where: { active: true } } } },
};

const dateOnly = (date: string) => new Date(`${date}T00:00:00Z`);
const isoDate = (d: Date) => d.toISOString().slice(0, 10);

@Injectable()
export class PrismaLoyaltyRepository implements LoyaltyRepositoryPort {
  constructor(private readonly prisma: PrismaService) {}

  async listPrograms() {
    return this.prisma.loyaltyProgram.findMany({ include: PROGRAM_INCLUDE, orderBy: { createdAt: 'asc' } });
  }

  async findProgram(id: string) {
    return this.prisma.loyaltyProgram.findUnique({ where: { id }, include: PROGRAM_INCLUDE });
  }

  async saveProgram(id: string | null, data: Record<string, any>, rewards: any[] | null) {
    return this.prisma.$transaction(async (tx) => {
      const programId = id ?? uuidv7();
      if (id) await tx.loyaltyProgram.update({ where: { id }, data });
      else await tx.loyaltyProgram.create({ data: { ...data, id: programId } as Prisma.LoyaltyProgramUncheckedCreateInput });

      if (rewards) {
        const existing = new Set((await tx.loyaltyReward.findMany({ where: { programId }, select: { id: true } })).map((r) => r.id));
        const kept = rewards.filter((r) => r.id && existing.has(r.id));
        await tx.loyaltyReward.deleteMany({ where: { programId, id: { notIn: kept.map((r) => r.id) } } });
        for (const { id: rewardId, ...fields } of rewards) {
          if (rewardId && existing.has(rewardId)) await tx.loyaltyReward.update({ where: { id: rewardId }, data: fields });
          else await tx.loyaltyReward.create({ data: { id: uuidv7(), programId, ...fields } });
        }
      }
      return tx.loyaltyProgram.findUnique({ where: { id: programId }, include: PROGRAM_INCLUDE });
    });
  }

  async countUsableMenuItems(ids: string[]) {
    return this.prisma.menuItem.count({ where: { id: { in: ids }, deletedAt: null } });
  }

  async countCategories(ids: string[]) {
    return this.prisma.menuCategory.count({ where: { id: { in: ids } } });
  }

  async findActiveMembers(customerId: string): Promise<LoyaltyMember[]> {
    const rows = await this.prisma.loyaltyEnrollment.findMany({
      where: { customerId, active: true, program: { active: true } },
      include: { program: { include: { rewards: { orderBy: { pointsCost: 'asc' } } } }, visits: { orderBy: { visitDate: 'desc' }, take: 60 } },
      orderBy: [{ joinedAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map((e) => ({
      enrollmentId: e.id,
      pointsBalance: e.pointsBalance,
      visits: e.visits.map((v) => ({ date: isoDate(v.visitDate), benefitAmount: Number(v.benefitAmount) })),
      program: {
        ...e.program,
        pointsPerReal: Number(e.program.pointsPerReal),
        returnMinConsumption: e.program.returnMinConsumption == null ? null : Number(e.program.returnMinConsumption),
        cashbackPointValue: e.program.cashbackPointValue == null ? null : Number(e.program.cashbackPointValue),
      },
    }));
  }

  async setEnrollments(customerId: string, programIds: string[]) {
    await this.prisma.$transaction([
      this.prisma.loyaltyEnrollment.updateMany({ where: { customerId, programId: { notIn: programIds } }, data: { active: false } }),
      ...programIds.map((programId) => this.prisma.loyaltyEnrollment.upsert({
        where:  { customerId_programId: { customerId, programId } },
        create: { id: uuidv7(), customerId, programId },
        update: { active: true },
      })),
    ]);
  }

  async findEnrollment(id: string) {
    const e = await this.prisma.loyaltyEnrollment.findUnique({
      where: { id },
      include: {
        program: true,
        customer: { select: { id: true, name: true } },
        transactions: { orderBy: { createdAt: 'desc' }, take: 100 },
        visits: { orderBy: { visitDate: 'desc' }, take: 60 },
      },
    });
    return e && { ...e, visits: e.visits.map((v) => ({ ...v, visitDate: isoDate(v.visitDate) })) };
  }

  async adjustPoints(enrollmentId: string, points: number, description: string) {
    await this.prisma.$transaction(async (tx) => {
      const done = await tx.loyaltyEnrollment.updateMany({
        where: { id: enrollmentId, ...(points < 0 ? { pointsBalance: { gte: -points } } : {}) },
        data:  { pointsBalance: { increment: points } },
      });
      if (done.count === 0) throw new BadRequestException('O cliente não tem esse saldo de pontos');
      await tx.loyaltyTransaction.create({ data: { id: uuidv7(), enrollmentId, type: 'ADJUST', points, description } });
    });
  }

  async addManualVisit(enrollmentId: string, date: string) {
    await this.prisma.loyaltyVisit.createMany({ data: [{ id: uuidv7(), enrollmentId, visitDate: dateOnly(date) }], skipDuplicates: true });
  }

  async removeManualVisit(visitId: string) {
    const r = await this.prisma.loyaltyVisit.deleteMany({ where: { id: visitId, comandaId: null, benefitAmount: 0 } });
    return r.count > 0;
  }

  async settle(handle: TransactionHandle, s: LoyaltySettlement) {
    const tx = handle as Prisma.TransactionClient;
    for (const v of s.visits) {
      await tx.loyaltyVisit.createMany({
        data: [{ id: uuidv7(), enrollmentId: v.enrollmentId, visitDate: dateOnly(v.date), comandaId: s.comandaId }], skipDuplicates: true,
      });
      if (v.benefitAmount <= 0) continue;
      // Só um fechamento consegue marcar o benefício do dia (duas comandas do mesmo cliente em paralelo)
      const used = await tx.loyaltyVisit.updateMany({
        where: { enrollmentId: v.enrollmentId, visitDate: dateOnly(v.date), benefitAmount: 0 },
        data:  { benefitAmount: v.benefitAmount, comandaId: s.comandaId },
      });
      if (used.count === 0) throw new ConflictException('O benefício de hoje deste cliente já foi usado em outra comanda');
    }
    for (const r of s.redemptions) {
      const paid = await tx.loyaltyEnrollment.updateMany({
        where: { id: r.enrollmentId, pointsBalance: { gte: r.points } }, data: { pointsBalance: { decrement: r.points } },
      });
      if (paid.count === 0) throw new ConflictException('O saldo de pontos do cliente mudou. Atualize a comanda e tente de novo');
      await tx.loyaltyTransaction.create({ data: {
        id: uuidv7(), enrollmentId: r.enrollmentId, type: r.type, points: -r.points, description: r.description, comandaId: s.comandaId,
      } });
    }
    for (const e of s.earned) {
      await tx.loyaltyEnrollment.update({ where: { id: e.enrollmentId }, data: { pointsBalance: { increment: e.points } } });
      await tx.loyaltyTransaction.create({ data: {
        id: uuidv7(), enrollmentId: e.enrollmentId, type: 'EARN', points: e.points, description: e.description, comandaId: s.comandaId,
      } });
    }
  }
}
