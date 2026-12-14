-- Identificadores que no se reutilizan (Tarea 12b de la fase 2).
--
-- Sin AUTOINCREMENT, SQLite da a una fila nueva el mayor id más uno: al borrar la fila de id
-- más alto, la siguiente alta recibe ese id, hereda su auditoría y una petición reintentada
-- (DELETE, PATCH) actuaría sobre ella. Con AUTOINCREMENT el último id dado queda en la tabla
-- sqlite_sequence y nunca se vuelve a dar.
--
-- SQLite no permite agregar AUTOINCREMENT con ALTER TABLE: se reconstruyen las tablas
-- categorias, series, pausas, subtareas, ocurrencias y subtareas_hechas (esta no tiene id
-- propio, pero referencia a dos que se reconstruyen). Esquema de partida: 0001 + 0002.
--
-- Orden obligatorio: con las claves foráneas activas, DROP TABLE hace un DELETE implícito que
-- dispara ON DELETE CASCADE en las tablas que referencian a la borrada. Por eso las tablas
-- nuevas (_n) referencian a las _n de su familia (nunca a las viejas), los datos se copian
-- antes de borrar nada y las viejas se borran de las hijas a las padres. Fuera de la familia
-- ninguna tabla las referencia. D1 aplica la migración como una sola transacción.
PRAGMA defer_foreign_keys = true;

-- 1. Tablas nuevas: mismas columnas, CHECK, UNIQUE y valores por defecto; id AUTOINCREMENT.
CREATE TABLE categorias_n (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  equipo_id INTEGER NOT NULL REFERENCES equipos (id),
  nombre TEXT NOT NULL,
  color TEXT NOT NULL
);

CREATE TABLE series_n (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  equipo_id INTEGER REFERENCES equipos (id),
  creador_id INTEGER NOT NULL REFERENCES usuarios (id),
  responsable_id INTEGER NOT NULL REFERENCES usuarios (id),
  categoria_id INTEGER REFERENCES categorias_n (id),
  titulo TEXT NOT NULL,
  descripcion TEXT,
  prioridad TEXT NOT NULL DEFAULT 'media' CHECK (prioridad IN ('alta', 'media', 'baja')),
  hora TEXT,
  duracion_min INTEGER,
  regla_tipo TEXT NOT NULL
    CHECK (regla_tipo IN ('unica', 'diaria', 'semanal', 'mensual_dia', 'mensual_posicion', 'anual')),
  regla_intervalo INTEGER,
  regla_dias_semana INTEGER,
  regla_dia_mes INTEGER,
  regla_posicion INTEGER,
  regla_mes INTEGER,
  fecha_inicio TEXT NOT NULL,
  fecha_fin TEXT,
  arrastrar INTEGER NOT NULL CHECK (arrastrar IN (0, 1)),
  serie_origen_id INTEGER REFERENCES series_n (id),
  creado_en TEXT NOT NULL,
  eliminada_en TEXT
);

CREATE TABLE pausas_n (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  serie_id INTEGER NOT NULL REFERENCES series_n (id) ON DELETE CASCADE,
  desde TEXT NOT NULL,
  hasta TEXT
);

CREATE TABLE subtareas_n (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  serie_id INTEGER NOT NULL REFERENCES series_n (id) ON DELETE CASCADE,
  titulo TEXT NOT NULL,
  orden INTEGER NOT NULL
);

CREATE TABLE ocurrencias_n (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  serie_id INTEGER NOT NULL REFERENCES series_n (id) ON DELETE CASCADE,
  fecha_original TEXT NOT NULL,
  estado TEXT NOT NULL CHECK (estado IN ('pendiente', 'completada', 'pospuesta', 'omitida')),
  fecha_nueva TEXT,
  motivo TEXT,
  comentario TEXT,
  completada_en TEXT,
  completada_por INTEGER REFERENCES usuarios (id),
  version INTEGER NOT NULL DEFAULT 0,
  actualizado_en TEXT NOT NULL,
  UNIQUE (serie_id, fecha_original)
);

CREATE TABLE subtareas_hechas_n (
  ocurrencia_id INTEGER NOT NULL REFERENCES ocurrencias_n (id) ON DELETE CASCADE,
  subtarea_id INTEGER NOT NULL REFERENCES subtareas_n (id) ON DELETE CASCADE,
  PRIMARY KEY (ocurrencia_id, subtarea_id)
);

-- 2. Copia de los datos con sus ids, padres primero. Insertar ids explícitos deja en
--    sqlite_sequence el mayor id copiado de cada tabla.
INSERT INTO categorias_n (id, equipo_id, nombre, color)
  SELECT id, equipo_id, nombre, color FROM categorias;

INSERT INTO series_n (id, equipo_id, creador_id, responsable_id, categoria_id, titulo, descripcion,
                      prioridad, hora, duracion_min, regla_tipo, regla_intervalo, regla_dias_semana,
                      regla_dia_mes, regla_posicion, regla_mes, fecha_inicio, fecha_fin, arrastrar,
                      serie_origen_id, creado_en, eliminada_en)
  SELECT id, equipo_id, creador_id, responsable_id, categoria_id, titulo, descripcion,
         prioridad, hora, duracion_min, regla_tipo, regla_intervalo, regla_dias_semana,
         regla_dia_mes, regla_posicion, regla_mes, fecha_inicio, fecha_fin, arrastrar,
         serie_origen_id, creado_en, eliminada_en
  FROM series;

INSERT INTO pausas_n (id, serie_id, desde, hasta)
  SELECT id, serie_id, desde, hasta FROM pausas;

INSERT INTO subtareas_n (id, serie_id, titulo, orden)
  SELECT id, serie_id, titulo, orden FROM subtareas;

INSERT INTO ocurrencias_n (id, serie_id, fecha_original, estado, fecha_nueva, motivo, comentario,
                           completada_en, completada_por, version, actualizado_en)
  SELECT id, serie_id, fecha_original, estado, fecha_nueva, motivo, comentario,
         completada_en, completada_por, version, actualizado_en
  FROM ocurrencias;

INSERT INTO subtareas_hechas_n (ocurrencia_id, subtarea_id)
  SELECT ocurrencia_id, subtarea_id FROM subtareas_hechas;

-- 3. Borrado de las viejas, hijas primero (sus índices se van con ellas).
DROP TABLE subtareas_hechas;
DROP TABLE ocurrencias;
DROP TABLE subtareas;
DROP TABLE pausas;
DROP TABLE series;
DROP TABLE categorias;

-- 4. Nombres finales. SQLite reescribe las referencias de las demás tablas de la familia.
ALTER TABLE categorias_n RENAME TO categorias;
ALTER TABLE series_n RENAME TO series;
ALTER TABLE pausas_n RENAME TO pausas;
ALTER TABLE subtareas_n RENAME TO subtareas;
ALTER TABLE ocurrencias_n RENAME TO ocurrencias;
ALTER TABLE subtareas_hechas_n RENAME TO subtareas_hechas;

-- 5. Índices de 0001 y 0002, con los mismos nombres.
CREATE INDEX idx_series_responsable ON series (responsable_id);
CREATE INDEX idx_series_equipo ON series (equipo_id);
CREATE INDEX idx_series_origen ON series (serie_origen_id);
CREATE INDEX idx_pausas_serie ON pausas (serie_id);
CREATE INDEX idx_subtareas_serie ON subtareas (serie_id);
CREATE INDEX idx_ocurrencias_fecha_nueva ON ocurrencias (fecha_nueva);
-- Una categoría por nombre en cada equipo, sin distinguir mayúsculas.
CREATE UNIQUE INDEX idx_categorias_equipo_nombre ON categorias (equipo_id, nombre COLLATE NOCASE);
