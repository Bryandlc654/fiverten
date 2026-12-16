-- La API empieza a aplicar `plans.features`. Los planes creados desde el panel no
-- podían definirlas: conservan todo lo que ya tenían.
UPDATE "plans"
SET "features" = '{"qr": true, "campaigns": true, "resolutions": true, "widgets": true, "analytics": "advanced"}'::jsonb
WHERE "features" = '{}'::jsonb AND "code" NOT IN ('free', 'starter', 'business', 'enterprise');

-- Campañas: función nueva en la lista, a partir de Starter.
UPDATE "plans"
SET "features" = "features" || jsonb_build_object('campaigns', "code" <> 'free')
WHERE NOT ("features" ? 'campaigns');

-- Responder reseñas está en todos los planes.
UPDATE "plans"
SET "description" = '500 reseñas, 3 usuarios, QR, campañas y resolución de incidencias.'
WHERE "code" = 'starter'
  AND "description" = '500 reseñas, 3 usuarios, QR, respuestas y resolución de incidencias.';
