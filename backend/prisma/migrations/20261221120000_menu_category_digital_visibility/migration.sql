-- Categoria visível ou não no cardápio digital (cardapio-app); o Caixa sempre mostra todas
ALTER TABLE "menu_categories" ADD COLUMN "show_in_digital_menu" BOOLEAN NOT NULL DEFAULT true;
