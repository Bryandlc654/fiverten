-- Da de baja las cuentas que crean las pruebas E2E de produccion (correo del
-- simulador de SES) y sus empresas. Borrado logico: el registro de auditoria
-- (verification_events) es de solo insercion y no se toca.
-- Uso: docker compose exec -T postgres psql -U fiverten_owner -d fiverten -v ON_ERROR_STOP=1 < qa-cleanup.sql
BEGIN;
CREATE TEMP TABLE qa_users AS
  SELECT id FROM users
  WHERE email LIKE 'success+fiverten-qa-%@simulator.amazonses.com' AND deleted_at IS NULL;
CREATE TEMP TABLE qa_orgs AS
  SELECT DISTINCT m.organization_id AS id
  FROM organization_memberships m JOIN qa_users q ON q.id = m.user_id
  WHERE NOT EXISTS (
    SELECT 1 FROM organization_memberships m2
    WHERE m2.organization_id = m.organization_id AND m2.user_id NOT IN (SELECT id FROM qa_users)
  );
UPDATE organizations
  SET deleted_at = now(), is_active = false, is_public = false, status = 'inactive'
  WHERE id IN (SELECT id FROM qa_orgs);
UPDATE public_badges SET state = 'revoked', revoked_at = now()
  WHERE organization_id IN (SELECT id FROM qa_orgs) AND state = 'active';
UPDATE users SET deleted_at = now(), is_active = false WHERE id IN (SELECT id FROM qa_users);
UPDATE sessions SET revoked_at = now() WHERE user_id IN (SELECT id FROM qa_users) AND revoked_at IS NULL;
UPDATE refresh_tokens SET revoked_at = now() WHERE user_id IN (SELECT id FROM qa_users) AND revoked_at IS NULL;
SELECT (SELECT count(*) FROM qa_users) AS usuarios_qa, (SELECT count(*) FROM qa_orgs) AS empresas_qa;
COMMIT;
