-- Histórico da comanda (itens cancelados, alterações) e estorno de itens pagos online. Somente aditiva.

-- AlterTable
ALTER TABLE "comanda_items" ADD COLUMN "digital_payment_id" UUID,
                            ADD COLUMN "origin" VARCHAR(100);

ALTER TABLE "cancellations" ADD COLUMN "unit_price" DECIMAL(10,2),
                            ADD COLUMN "notes" VARCHAR(300),
                            ADD COLUMN "ordered_at" TIMESTAMP(3),
                            ADD COLUMN "origin" VARCHAR(100),
                            ADD COLUMN "digital_payment_id" UUID,
                            ADD COLUMN "refunded_amount" DECIMAL(10,2),
                            ADD COLUMN "refund_ref" VARCHAR(255),
                            ADD COLUMN "authorized_by" VARCHAR(100);

ALTER TABLE "payments" ADD COLUMN "digital_payment_id" UUID;

ALTER TABLE "digital_payments" ADD COLUMN "refunded_amount" DECIMAL(10,2) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "comanda_events" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v7(),
    "comanda_id" UUID NOT NULL,
    "type" VARCHAR(30) NOT NULL,
    "description" VARCHAR(500) NOT NULL,
    "actor" VARCHAR(100),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "comanda_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "comanda_events_comanda_id_idx" ON "comanda_events"("comanda_id");
CREATE INDEX "cancellations_comanda_id_idx" ON "cancellations"("comanda_id");

-- Pagamentos online já existentes: liga o lançamento na comanda e os itens pagos (criados no
-- mesmo instante da aprovação), para o bloqueio de exclusão valer também nas comandas abertas.
UPDATE "payments" p SET "digital_payment_id" = dp."id"
  FROM "digital_payments" dp
 WHERE dp."status" = 'PAID'
   AND p."notes" = 'Cardápio digital · ' || COALESCE(dp."provider_payment_id", dp."provider_ref");

UPDATE "comanda_items" ci SET "digital_payment_id" = dp."id", "origin" = 'Cardápio digital'
  FROM "digital_payments" dp
 WHERE dp."status" = 'PAID'
   AND ci."created_at" BETWEEN dp."paid_at" - INTERVAL '15 seconds' AND dp."paid_at" + INTERVAL '15 seconds'
   AND EXISTS (
     SELECT 1 FROM jsonb_array_elements(dp."items"::jsonb) AS e
      WHERE (e->>'menuItemId') = ci."menu_item_id"::text AND (e->>'quantity')::int = ci."quantity"
   );

UPDATE "cancellations" SET "unit_price" = ROUND("amount" / "quantity", 2)
 WHERE "unit_price" IS NULL AND "quantity" > 0;
