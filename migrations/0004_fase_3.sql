-- Fase 3: índices de la auditoría para la bitácora (filtro por periodo y por usuario).
CREATE INDEX idx_auditoria_creado ON auditoria(creado_en);
CREATE INDEX idx_auditoria_usuario ON auditoria(usuario_id, creado_en);
