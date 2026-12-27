-- Retorno semanal com consumo mínimo (nulo = sem mínimo, regra de conversão em consumação)
ALTER TABLE "loyalty_programs" ADD COLUMN "return_min_consumption" DECIMAL(10,2);
-- Categorias do cardápio que contam para o mínimo (vazio = todas)
ALTER TABLE "loyalty_programs" ADD COLUMN "return_min_category_ids" TEXT[] DEFAULT ARRAY[]::TEXT[];
