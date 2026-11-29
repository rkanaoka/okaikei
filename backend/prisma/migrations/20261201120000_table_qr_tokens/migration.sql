-- Códigos opacos dos QR Codes das mesas (cardápio digital). Somente aditiva.

-- CreateTable
CREATE TABLE "table_qr_tokens" (
    "table_id" UUID NOT NULL,
    "token" VARCHAR(32) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "table_qr_tokens_pkey" PRIMARY KEY ("table_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "table_qr_tokens_token_key" ON "table_qr_tokens"("token");
