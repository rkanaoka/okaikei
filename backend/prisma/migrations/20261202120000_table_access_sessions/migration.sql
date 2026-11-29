-- Códigos de acesso temporários do cardápio digital (gerados a cada leitura do QR da mesa). Somente aditiva.

-- CreateTable
CREATE TABLE "table_access_sessions" (
    "code" VARCHAR(32) NOT NULL,
    "table_id" UUID NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "table_access_sessions_pkey" PRIMARY KEY ("code")
);

-- CreateIndex
CREATE INDEX "table_access_sessions_expires_at_idx" ON "table_access_sessions"("expires_at");
