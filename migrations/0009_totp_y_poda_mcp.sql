-- Anti-replay del TOTP e índices de la poda y del registro del MCP.

-- Último paso TOTP (número de paso de 30 s, RFC 6238) aceptado de la cuenta: un código solo vale si
-- su paso es mayor. Se actualiza con un UPDATE condicional, así que dos usos simultáneos del mismo
-- código no pueden pasar los dos. NULL mientras no se haya aceptado ninguno.
ALTER TABLE usuarios ADD COLUMN totp_ultimo_paso INTEGER;

-- Las llamadas de una conexión (revocar, listar su uso).
CREATE INDEX idx_accesos_mcp_conexion ON accesos_mcp (conexion_id);

-- La poda del Cron Trigger (cada 5 minutos) borra por fecha sin recorrer las tablas enteras.
CREATE INDEX idx_accesos_mcp_creado ON accesos_mcp (creado_en);
CREATE INDEX idx_limites_mcp_dia ON limites_mcp (dia);
