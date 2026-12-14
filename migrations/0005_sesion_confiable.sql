-- Sesión de un navegador de confianza: no vence por inactividad, solo a los 7 días.
ALTER TABLE sesiones ADD COLUMN confiable INTEGER NOT NULL DEFAULT 0 CHECK (confiable IN (0, 1));
