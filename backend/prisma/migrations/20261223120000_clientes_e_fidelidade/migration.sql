-- AlterTable
ALTER TABLE "comandas" ADD COLUMN     "customer_id" UUID,
ADD COLUMN     "loyalty_details" JSONB,
ADD COLUMN     "loyalty_discount" DECIMAL(10,2) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "customers" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v7(),
    "person_type" VARCHAR(2) NOT NULL DEFAULT 'PF',
    "name" VARCHAR(150) NOT NULL,
    "trade_name" VARCHAR(150),
    "document" VARCHAR(14),
    "ie_indicator" VARCHAR(1) NOT NULL DEFAULT '9',
    "state_registration" VARCHAR(20),
    "birth_date" DATE,
    "whatsapp" VARCHAR(11),
    "phone" VARCHAR(11),
    "email" VARCHAR(200),
    "zip_code" VARCHAR(8),
    "street" VARCHAR(150),
    "number" VARCHAR(20),
    "complement" VARCHAR(100),
    "district" VARCHAR(100),
    "city" VARCHAR(100),
    "city_code" VARCHAR(7),
    "state" VARCHAR(2),
    "notes" VARCHAR(500),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "customers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loyalty_programs" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v7(),
    "name" VARCHAR(100) NOT NULL,
    "description" VARCHAR(500),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "return_enabled" BOOLEAN NOT NULL DEFAULT false,
    "return_day_of_week" INTEGER,
    "return_start_time" VARCHAR(5),
    "return_menu_item_id" UUID,
    "points_enabled" BOOLEAN NOT NULL DEFAULT false,
    "points_per_real" DECIMAL(10,4) NOT NULL DEFAULT 1,
    "cashback_point_value" DECIMAL(10,4),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "loyalty_programs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loyalty_rewards" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v7(),
    "program_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "menu_item_id" UUID,
    "points_cost" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "loyalty_rewards_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loyalty_enrollments" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v7(),
    "customer_id" UUID NOT NULL,
    "program_id" UUID NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "points_balance" INTEGER NOT NULL DEFAULT 0,
    "joined_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "loyalty_enrollments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loyalty_transactions" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v7(),
    "enrollment_id" UUID NOT NULL,
    "type" VARCHAR(20) NOT NULL,
    "points" INTEGER NOT NULL,
    "description" VARCHAR(200) NOT NULL,
    "comanda_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "loyalty_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loyalty_visits" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v7(),
    "enrollment_id" UUID NOT NULL,
    "visit_date" DATE NOT NULL,
    "comanda_id" UUID,
    "benefit_amount" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "loyalty_visits_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "customers_document_key" ON "customers"("document");

-- CreateIndex
CREATE INDEX "customers_whatsapp_idx" ON "customers"("whatsapp");

-- CreateIndex
CREATE INDEX "customers_name_idx" ON "customers"("name");

-- CreateIndex
CREATE INDEX "loyalty_rewards_program_id_idx" ON "loyalty_rewards"("program_id");

-- CreateIndex
CREATE INDEX "loyalty_enrollments_program_id_idx" ON "loyalty_enrollments"("program_id");

-- CreateIndex
CREATE UNIQUE INDEX "loyalty_enrollments_customer_id_program_id_key" ON "loyalty_enrollments"("customer_id", "program_id");

-- CreateIndex
CREATE INDEX "loyalty_transactions_enrollment_id_created_at_idx" ON "loyalty_transactions"("enrollment_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "loyalty_visits_enrollment_id_visit_date_key" ON "loyalty_visits"("enrollment_id", "visit_date");

-- CreateIndex
CREATE INDEX "comandas_customer_id_idx" ON "comandas"("customer_id");

-- AddForeignKey
ALTER TABLE "comandas" ADD CONSTRAINT "comandas_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loyalty_programs" ADD CONSTRAINT "loyalty_programs_return_menu_item_id_fkey" FOREIGN KEY ("return_menu_item_id") REFERENCES "menu_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loyalty_rewards" ADD CONSTRAINT "loyalty_rewards_program_id_fkey" FOREIGN KEY ("program_id") REFERENCES "loyalty_programs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loyalty_rewards" ADD CONSTRAINT "loyalty_rewards_menu_item_id_fkey" FOREIGN KEY ("menu_item_id") REFERENCES "menu_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loyalty_enrollments" ADD CONSTRAINT "loyalty_enrollments_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loyalty_enrollments" ADD CONSTRAINT "loyalty_enrollments_program_id_fkey" FOREIGN KEY ("program_id") REFERENCES "loyalty_programs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loyalty_transactions" ADD CONSTRAINT "loyalty_transactions_enrollment_id_fkey" FOREIGN KEY ("enrollment_id") REFERENCES "loyalty_enrollments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loyalty_visits" ADD CONSTRAINT "loyalty_visits_enrollment_id_fkey" FOREIGN KEY ("enrollment_id") REFERENCES "loyalty_enrollments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

