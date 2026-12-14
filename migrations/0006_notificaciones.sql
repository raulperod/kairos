-- Fase 5: notificaciones push.

-- Interruptores de notificación por aviso. NULL = la persona aún no los inicializó (se toman
-- como apagados); la primera suscripción copia los de correo.
ALTER TABLE preferencias_avisos ADD COLUMN resumen_push INTEGER CHECK (resumen_push IN (0, 1));
ALTER TABLE preferencias_avisos ADD COLUMN asignacion_push INTEGER CHECK (asignacion_push IN (0, 1));
ALTER TABLE preferencias_avisos ADD COLUMN previo_push INTEGER CHECK (previo_push IN (0, 1));
ALTER TABLE preferencias_avisos ADD COLUMN semanal_push INTEGER CHECK (semanal_push IN (0, 1));

-- Un equipo (navegador) suscrito a Web Push. El endpoint es único: si el mismo navegador cambia
-- de cuenta, la fila pasa a la cuenta nueva.
CREATE TABLE suscripciones_push (
  id INTEGER PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios (id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  creada_en TEXT NOT NULL,
  ultimo_envio_en TEXT
);

CREATE INDEX idx_suscripciones_push_usuario ON suscripciones_push (usuario_id);
