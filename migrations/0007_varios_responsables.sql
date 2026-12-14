-- Varios responsables por tarea y tareas para el equipo entero.

-- Los responsables de una serie. Una serie con para_equipo = 0 tiene una o más filas aquí.
CREATE TABLE responsables_serie (
  serie_id INTEGER NOT NULL REFERENCES series (id) ON DELETE CASCADE,
  usuario_id INTEGER NOT NULL REFERENCES usuarios (id),
  PRIMARY KEY (serie_id, usuario_id)
);

CREATE INDEX idx_responsables_serie_usuario ON responsables_serie (usuario_id);

-- Con 1, la serie es del equipo entero (series.equipo_id) y no tiene filas en responsables_serie.
ALTER TABLE series ADD COLUMN para_equipo INTEGER NOT NULL DEFAULT 0 CHECK (para_equipo IN (0, 1));

-- Historial de equipos de cada cuenta, con fechas locales YYYY-MM-DD; hasta es NULL mientras siga ahí.
CREATE TABLE pertenencias (
  id INTEGER PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios (id) ON DELETE CASCADE,
  equipo_id INTEGER NOT NULL REFERENCES equipos (id),
  desde TEXT NOT NULL,
  hasta TEXT
);

CREATE INDEX idx_pertenencias_usuario ON pertenencias (usuario_id);
CREATE INDEX idx_pertenencias_equipo ON pertenencias (equipo_id);

-- Relleno. series.responsable_id se queda (NOT NULL, sin reconstruir la tabla para no arriesgar
-- las llaves foráneas de ocurrencias, pausas y subtareas): nadie la lee y se llena con el primer
-- responsable, o con creador_id en una serie de equipo. Se borra solo su índice.
INSERT INTO responsables_serie (serie_id, usuario_id) SELECT id, responsable_id FROM series;

-- Cada cuenta con equipo abre una pertenencia desde el día en que se creó.
INSERT INTO pertenencias (usuario_id, equipo_id, desde) SELECT id, equipo_id, date(creado_en) FROM usuarios WHERE equipo_id IS NOT NULL;

DROP INDEX idx_series_responsable;
