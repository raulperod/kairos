-- Ausencias de una persona y quién cubre cada actividad en qué tramo.
CREATE TABLE ausencias (
  id INTEGER PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios (id),
  desde TEXT NOT NULL,          -- día local YYYY-MM-DD, incluido
  hasta TEXT NOT NULL,          -- día local YYYY-MM-DD, incluido
  estado TEXT NOT NULL CHECK (estado IN ('solicitada', 'aprobada', 'rechazada', 'cancelada')),
  nota TEXT,                    -- de quien la pide o registra, hasta 500 caracteres
  motivo_rechazo TEXT,          -- hasta 500 caracteres
  creada_por INTEGER NOT NULL REFERENCES usuarios (id),
  creada_en TEXT NOT NULL,
  decidida_por INTEGER REFERENCES usuarios (id),
  decidida_en TEXT,
  version INTEGER NOT NULL DEFAULT 0,
  actualizada_en TEXT NOT NULL
);
CREATE INDEX idx_ausencias_usuario ON ausencias (usuario_id, desde);

CREATE TABLE suplencias (
  id INTEGER PRIMARY KEY,
  ausencia_id INTEGER NOT NULL REFERENCES ausencias (id) ON DELETE CASCADE,
  serie_id INTEGER NOT NULL REFERENCES series (id) ON DELETE CASCADE,
  suplente_id INTEGER NOT NULL REFERENCES usuarios (id),
  desde TEXT NOT NULL,          -- día local, dentro de la ausencia
  hasta TEXT NOT NULL           -- día local, dentro de la ausencia
);
CREATE INDEX idx_suplencias_ausencia ON suplencias (ausencia_id, serie_id);
CREATE INDEX idx_suplencias_suplente ON suplencias (suplente_id);
