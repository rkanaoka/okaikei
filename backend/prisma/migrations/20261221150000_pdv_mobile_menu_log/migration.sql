-- PDV mobile: edições do cardápio (aba Cardápio) também vão para o registro de operações,
-- sem garçom nem comanda. Somente afrouxa NOT NULL.
ALTER TABLE "pdv_mobile_operations" ALTER COLUMN "garcom_id" DROP NOT NULL;
ALTER TABLE "pdv_mobile_operations" ALTER COLUMN "garcom_name" DROP NOT NULL;
ALTER TABLE "pdv_mobile_operations" ALTER COLUMN "comanda_id" DROP NOT NULL;
