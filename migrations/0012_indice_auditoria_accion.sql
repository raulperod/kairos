-- Índice para buscar en la bitácora la entrada más reciente de una acción (p. ej. el último
-- respaldo, que Hoy consulta en cada carga de la administración): WHERE accion = ? ORDER BY id DESC.
CREATE INDEX IF NOT EXISTS idx_auditoria_accion ON auditoria (accion, id);
