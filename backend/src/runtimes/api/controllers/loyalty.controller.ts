import { Body, Controller, Delete, Get, Param, Post, Put, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '@/modules/auth/infrastructure/guards/jwt-auth.guard';
import { PermissionsGuard, RequirePermission } from '@/modules/auth/infrastructure/guards/permissions.guard';
import { LoyaltyService } from '@/modules/relacionamentos/application/use-cases/loyalty.service';

@Controller('loyalty')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@RequirePermission('relacionamentos')
export class LoyaltyController {
  constructor(private readonly loyalty: LoyaltyService) {}

  @Get('programs')
  listPrograms() { return this.loyalty.listPrograms(); }

  @Post('programs')
  createProgram(@Body() body: Record<string, any>) { return this.loyalty.createProgram(body); }

  @Put('programs/:id')
  updateProgram(@Param('id') id: string, @Body() body: Record<string, any>) { return this.loyalty.updateProgram(id, body); }

  /** Extrato: saldo, movimentações e presenças. */
  @Get('enrollments/:id')
  getEnrollment(@Param('id') id: string) { return this.loyalty.getEnrollment(id); }

  @Post('enrollments/:id/adjust')
  adjust(@Param('id') id: string, @Body() body: { points: number; description?: string }) { return this.loyalty.adjustPoints(id, body); }

  @Post('enrollments/:id/visits')
  addVisit(@Param('id') id: string, @Body() body: { date: string }) { return this.loyalty.addVisit(id, body); }

  @Delete('enrollments/:id/visits/:visitId')
  removeVisit(@Param('id') id: string, @Param('visitId') visitId: string) { return this.loyalty.removeVisit(id, visitId); }
}
