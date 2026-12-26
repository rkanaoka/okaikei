import { Module } from '@nestjs/common';
import { SyncModule } from '@/modules/sync/sync.module';
import { AuthModule } from '@/modules/auth/auth.module';
import { RelacionamentosModule } from '@/modules/relacionamentos/relacionamentos.module';

// Domain — Repository Ports (tokens)
import { MENU_REPOSITORY_PORT }           from './domain/repositories/menu-repository.port';
import { OPTION_GROUP_REPOSITORY_PORT }   from './domain/repositories/option-group-repository.port';
import { ORDERS_REPOSITORY_PORT }         from './domain/repositories/orders-repository.port';
import { TABLE_REPOSITORY_PORT }          from './domain/repositories/table-repository.port';
import { CASH_REPOSITORY_PORT }           from './domain/repositories/cash-repository.port';
import { VOUCHER_REPOSITORY_PORT }        from './domain/repositories/voucher-repository.port';
import { PARTNERSHIP_REPOSITORY_PORT }    from './domain/repositories/partnership-repository.port';
import { PRINTER_REPOSITORY_PORT }        from './domain/repositories/printer-repository.port';
import { PRINT_TEMPLATE_REPOSITORY_PORT } from './domain/repositories/print-template-repository.port';
import { REASONS_REPOSITORY_PORT }        from './domain/repositories/reasons-repository.port';
import { GARCOM_REPOSITORY_PORT }         from './domain/repositories/garcom-repository.port';
import { PAYMENT_METHOD_REPOSITORY_PORT } from './domain/repositories/payment-method-repository.port';

// Application — Contracts (tokens)
import { COMANDA_EVENT_PUBLISHER_PORT }   from './application/contracts/comanda-event-publisher.port';
import { ESC_POS_CLIENT_PORT }            from './application/contracts/esc-pos-client.port';
import { PRINT_FAILURE_NOTIFIER_PORT }    from './application/contracts/print-failure-notifier.port';
import { IMAGE_PROCESSOR_PORT }           from './application/contracts/image-processor.port';

// Application — Use Cases (Services)
import { MenuService }           from './application/use-cases/menu.service';
import { MenuExportService }     from './application/use-cases/menu-export.service';
import { MenuTemplatesService }  from './application/use-cases/menu-templates.service';
import { OptionGroupsService }   from './application/use-cases/option-groups.service';
import { OrdersService }         from './application/use-cases/orders.service';
import { ComandaHistoryService } from './application/use-cases/comanda-history.service';
import { TablesService }         from './application/use-cases/tables.service';
import { CashService }           from './application/use-cases/cash.service';
import { VouchersService }       from './application/use-cases/vouchers.service';
import { PartnershipsService }   from './application/use-cases/partnerships.service';
import { PrintingService }       from './application/use-cases/printing.service';
import { PrintTemplatesService } from './application/use-cases/print-templates.service';
import { ReasonsService }        from './application/use-cases/reasons.service';
import { GarconsService }        from './application/use-cases/garcons.service';
import { PrintersService }       from './application/use-cases/printers.service';
import { PrintRetryQueueService } from './application/use-cases/print-retry-queue.service';
import { PaymentMethodsService } from './application/use-cases/payment-methods.service';

// Infrastructure — Repository Adapters
import { PrismaMenuRepository }          from './infrastructure/repositories/prisma-menu.repository';
import { PrismaOptionGroupRepository }   from './infrastructure/repositories/prisma-option-group.repository';
import { PrismaOrdersRepository }        from './infrastructure/repositories/prisma-orders.repository';
import { PrismaTableRepository }         from './infrastructure/repositories/prisma-table.repository';
import { PrismaCashRepository }          from './infrastructure/repositories/prisma-cash.repository';
import { PrismaVoucherRepository }       from './infrastructure/repositories/prisma-voucher.repository';
import { PrismaPartnershipRepository }   from './infrastructure/repositories/prisma-partnership.repository';
import { PrismaPrinterRepository }       from './infrastructure/repositories/prisma-printer.repository';
import { PrismaPrintTemplateRepository } from './infrastructure/repositories/prisma-print-template.repository';
import { PrismaReasonsRepository }       from './infrastructure/repositories/prisma-reasons.repository';
import { PrismaGarcomRepository }        from './infrastructure/repositories/prisma-garcom.repository';
import { PrismaPaymentMethodRepository } from './infrastructure/repositories/prisma-payment-method.repository';

// Infrastructure — Publishers & API Clients
import { NatsComandaPublisher } from './infrastructure/publishers/nats-comanda.publisher';
import { TcpEscPosClient }      from './infrastructure/api-clients/tcp-esc-pos.client';
import { BodogamiBotWebhookNotifier } from './infrastructure/api-clients/bodogami-bot-webhook.notifier';
import { SharpImageProcessor }  from './infrastructure/api-clients/sharp-image.processor';

// Controllers
import { MenuController }          from '@/runtimes/api/controllers/menu.controller';
import { OptionGroupsController }  from '@/runtimes/api/controllers/option-groups.controller';
import { OrdersController }        from '@/runtimes/api/controllers/orders.controller';
import { TablesController }        from '@/runtimes/api/controllers/tables.controller';
import { CashController }          from '@/runtimes/api/controllers/cash.controller';
import { VouchersController }      from '@/runtimes/api/controllers/vouchers.controller';
import { PartnershipsController }  from '@/runtimes/api/controllers/partnerships.controller';
import { PrintingController }      from '@/runtimes/api/controllers/printing.controller';
import { PrintTemplatesController } from '@/runtimes/api/controllers/print-templates.controller';
import { ReasonsController }       from '@/runtimes/api/controllers/reasons.controller';
import { GarconsController }       from '@/runtimes/api/controllers/garcons.controller';
import { PaymentMethodsController } from '@/runtimes/api/controllers/payment-methods.controller';

@Module({
  imports: [SyncModule, AuthModule, RelacionamentosModule],
  controllers: [
    MenuController,
    OptionGroupsController,
    OrdersController,
    TablesController,
    CashController,
    VouchersController,
    PartnershipsController,
    PrintingController,
    PrintTemplatesController,
    ReasonsController,
    GarconsController,
    PaymentMethodsController,
  ],
  providers: [
    // Services
    MenuService,
    MenuExportService,
    MenuTemplatesService,
    OptionGroupsService,
    OrdersService,
    ComandaHistoryService,
    TablesService,
    CashService,
    VouchersService,
    PartnershipsService,
    PrintingService,
    PrintTemplatesService,
    ReasonsService,
    GarconsService,
    PaymentMethodsService,
    PrintersService,
    PrintRetryQueueService,

    // Repository Port → Adapter bindings
    { provide: MENU_REPOSITORY_PORT,           useClass: PrismaMenuRepository },
    { provide: OPTION_GROUP_REPOSITORY_PORT,   useClass: PrismaOptionGroupRepository },
    { provide: ORDERS_REPOSITORY_PORT,         useClass: PrismaOrdersRepository },
    { provide: TABLE_REPOSITORY_PORT,          useClass: PrismaTableRepository },
    { provide: CASH_REPOSITORY_PORT,           useClass: PrismaCashRepository },
    { provide: VOUCHER_REPOSITORY_PORT,        useClass: PrismaVoucherRepository },
    { provide: PARTNERSHIP_REPOSITORY_PORT,    useClass: PrismaPartnershipRepository },
    { provide: PRINTER_REPOSITORY_PORT,        useClass: PrismaPrinterRepository },
    { provide: PRINT_TEMPLATE_REPOSITORY_PORT, useClass: PrismaPrintTemplateRepository },
    { provide: REASONS_REPOSITORY_PORT,        useClass: PrismaReasonsRepository },
    { provide: GARCOM_REPOSITORY_PORT,         useClass: PrismaGarcomRepository },
    { provide: PAYMENT_METHOD_REPOSITORY_PORT, useClass: PrismaPaymentMethodRepository },

    // Publisher and API Client Port → Adapter bindings
    { provide: COMANDA_EVENT_PUBLISHER_PORT,   useClass: NatsComandaPublisher },
    { provide: ESC_POS_CLIENT_PORT,            useClass: TcpEscPosClient },
    { provide: PRINT_FAILURE_NOTIFIER_PORT,    useClass: BodogamiBotWebhookNotifier },
    { provide: IMAGE_PROCESSOR_PORT,           useClass: SharpImageProcessor },
  ],
  exports: [
    MenuService,
    MenuTemplatesService,
    OptionGroupsService,
    OrdersService,
    TablesService,
    CashService,
    VouchersService,
    PartnershipsService,
    PrintingService,
    PrintTemplatesService,
    ReasonsService,
    GarconsService,
    PaymentMethodsService,
  ],
})
export class PontoDeVendaModule {}
