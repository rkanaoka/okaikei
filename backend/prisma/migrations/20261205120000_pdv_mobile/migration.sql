-- PDV Mobile: trilha das operações feitas pelo pdvmobile-app. Somente aditiva.

-- CreateTable
CREATE TABLE "pdv_mobile_operations" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v7(),
    "user_id" UUID NOT NULL,
    "user_name" VARCHAR(100) NOT NULL,
    "garcom_id" UUID NOT NULL,
    "garcom_name" VARCHAR(100) NOT NULL,
    "action" VARCHAR(30) NOT NULL,
    "comanda_id" UUID NOT NULL,
    "detail" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pdv_mobile_operations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "pdv_mobile_operations_comanda_id_idx" ON "pdv_mobile_operations"("comanda_id");

-- CreateIndex
CREATE INDEX "pdv_mobile_operations_created_at_idx" ON "pdv_mobile_operations"("created_at");

