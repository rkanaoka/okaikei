-- Modelos de cardápio: conjuntos de categorias visíveis no cardápio digital. Somente aditiva.

-- CreateTable
CREATE TABLE "menu_templates" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v7(),
    "name" VARCHAR(60) NOT NULL,
    "visible_category_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "menu_templates_pkey" PRIMARY KEY ("id")
);
