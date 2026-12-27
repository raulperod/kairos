-- Días hábiles y festivos: la lista de festivos y qué hace cada serie cuando toca en uno.

CREATE TABLE festivos (
  fecha TEXT PRIMARY KEY,       -- día local YYYY-MM-DD
  nombre TEXT NOT NULL,         -- 1 a 80 caracteres
  agregado_el TEXT NOT NULL,    -- día local en que se agregó
  agregado_por INTEGER NOT NULL REFERENCES usuarios (id)
);

ALTER TABLE series ADD COLUMN si_no_habil TEXT NOT NULL DEFAULT 'igual'
  CHECK (si_no_habil IN ('igual', 'saltar', 'siguiente', 'anterior'));

UPDATE series SET si_no_habil = 'saltar' WHERE regla_tipo IN ('diaria', 'semanal');

-- La fecha que tocaba al completar u omitir; NULL = `fecha_original`.
ALTER TABLE ocurrencias ADD COLUMN fecha_tocaba TEXT;
