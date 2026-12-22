-- Exclusão lógica de itens do cardápio. Antes "Excluir" só marcava available=false e o item
-- continuava na lista do admin. Itens já vendidos não podem ser apagados (FK de comanda_items).
ALTER TABLE "menu_items" ADD COLUMN "deleted_at" TIMESTAMP(3);
