-- Taxa de serviço opcional no pagamento digital do cardápio
ALTER TABLE "digital_payments" ADD COLUMN "service_fee" DECIMAL(10,2) NOT NULL DEFAULT 0;
ALTER TABLE "digital_payments" ADD COLUMN "service_fee_percent" DECIMAL(5,2);
