-- Fase 2: eliminación lógica de series e índices para el calendario, el detalle y las categorías.

-- Instante en que se eliminó la serie; NULL mientras sigue vigente.
ALTER TABLE series ADD COLUMN eliminada_en TEXT;

CREATE INDEX idx_series_origen ON series (serie_origen_id);
CREATE INDEX idx_pausas_serie ON pausas (serie_id);
CREATE INDEX idx_subtareas_serie ON subtareas (serie_id);
CREATE INDEX idx_ocurrencias_fecha_nueva ON ocurrencias (fecha_nueva);
-- Una categoría por nombre en cada equipo, sin distinguir mayúsculas.
CREATE UNIQUE INDEX idx_categorias_equipo_nombre ON categorias (equipo_id, nombre COLLATE NOCASE);
