-- Pagos online con PayPal (Orders v2).
-- Cada intento de pago guarda el plan y el ciclo que se contratan, el id de la
-- orden de PayPal (reference) y el id de la captura cuando se cobra.
ALTER TABLE "payments"
  ADD COLUMN "plan_id" UUID,
  ADD COLUMN "billing_cycle" VARCHAR(20),
  ADD COLUMN "provider_capture_id" VARCHAR(120);

ALTER TABLE "payments"
  ADD CONSTRAINT "payments_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "plans"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Una orden de PayPal solo puede corresponder a un pago (idempotencia de
-- captura y webhooks).
CREATE UNIQUE INDEX "payments_paypal_reference_key" ON "payments"("reference") WHERE "method" = 'paypal';
CREATE UNIQUE INDEX "payments_provider_capture_id_key" ON "payments"("provider_capture_id");

-- Nuevo método de pago.
ALTER TABLE "payments" DROP CONSTRAINT IF EXISTS "payments_method_check";
ALTER TABLE "payments" ADD CONSTRAINT "payments_method_check"
  CHECK ("method" IN ('manual', 'card', 'transfer', 'paypal', 'other'));
ALTER TABLE "payments" ADD CONSTRAINT "payments_billing_cycle_check"
  CHECK ("billing_cycle" IS NULL OR "billing_cycle" IN ('monthly', 'yearly'));
