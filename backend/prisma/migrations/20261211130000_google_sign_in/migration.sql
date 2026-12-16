-- Inicio de sesión con Google: identificador estable de la cuenta de Google
-- ("sub" del id_token). Se usa en vez del correo, que puede cambiar.
ALTER TABLE "users" ADD COLUMN "google_sub" VARCHAR(255);
CREATE UNIQUE INDEX "users_google_sub_key" ON "users"("google_sub");
