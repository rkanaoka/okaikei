-- Pagamento digital do cardápio digital (pedido só vai à cozinha após aprovação). Somente aditiva.

-- CreateTable
CREATE TABLE "digital_payments" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v7(),
    "provider" VARCHAR(20) NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'PENDING',
    "kind" VARCHAR(10) NOT NULL,
    "comanda_id" UUID,
    "table_id" UUID,
    "customer_name" VARCHAR(100),
    "items" JSONB NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "currency" VARCHAR(3) NOT NULL DEFAULT 'brl',
    "provider_ref" VARCHAR(255),
    "provider_payment_id" VARCHAR(255),
    "checkout_url" TEXT,
    "failure_reason" VARCHAR(300),
    "expires_at" TIMESTAMP(3) NOT NULL,
    "paid_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "digital_payments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "digital_payments_provider_ref_key" ON "digital_payments"("provider_ref");
CREATE INDEX "digital_payments_status_idx" ON "digital_payments"("status");
CREATE INDEX "digital_payments_created_at_idx" ON "digital_payments"("created_at");
