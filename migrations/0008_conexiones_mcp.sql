-- Conexiones del servidor MCP remoto: solicitudes de autorización, conexiones, accesos y límites.

-- Solicitud de autorización que el proveedor OAuth deja pendiente hasta que el usuario decide en
-- Kairos. `peticion` es el AuthRequest serializado. El ticket (solo su hash) se consume poniendo
-- `usada_en`; el estado nunca pasa a «usada».
CREATE TABLE solicitudes_mcp (
  id TEXT PRIMARY KEY,
  cliente_id TEXT NOT NULL,
  cliente_nombre TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  scopes_pedidos TEXT NOT NULL,
  peticion TEXT NOT NULL,
  creada_en TEXT NOT NULL,
  expira_en TEXT NOT NULL,
  estado TEXT NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'aprobada', 'rechazada')),
  usuario_id INTEGER REFERENCES usuarios (id),
  scopes_concedidos TEXT,
  ticket_hash TEXT,
  conexion_id INTEGER REFERENCES conexiones_mcp (id),
  usada_en TEXT
);

CREATE INDEX idx_solicitudes_mcp_expira ON solicitudes_mcp (expira_en);

-- Una conexión es una app de IA autorizada por un usuario. Revocarla pone `revocada_en`.
CREATE TABLE conexiones_mcp (
  id INTEGER PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios (id),
  cliente_id TEXT NOT NULL,
  cliente_nombre TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  scopes TEXT NOT NULL,
  grant_id TEXT,
  autorizada_en TEXT NOT NULL,
  ultimo_uso_en TEXT,
  revocada_en TEXT
);

-- A lo más una conexión vigente por usuario y app.
CREATE UNIQUE INDEX idx_conexiones_mcp_vigente ON conexiones_mcp (usuario_id, cliente_id) WHERE revocada_en IS NULL;

-- Registro de cada llamada de herramienta. No guarda títulos, notas ni comentarios.
CREATE TABLE accesos_mcp (
  id INTEGER PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios (id),
  conexion_id INTEGER NOT NULL REFERENCES conexiones_mcp (id),
  herramienta TEXT NOT NULL,
  serie_id INTEGER,
  fecha TEXT,
  resultado TEXT NOT NULL CHECK (resultado IN ('ok', 'rechazado', 'limite', 'error')),
  creado_en TEXT NOT NULL
);

CREATE INDEX idx_accesos_mcp_usuario ON accesos_mcp (usuario_id, creado_en);

-- Contadores diarios (día UTC). `conexion_id` 0 acumula todas las apps del usuario.
CREATE TABLE limites_mcp (
  usuario_id INTEGER NOT NULL,
  conexion_id INTEGER NOT NULL,
  tipo TEXT NOT NULL CHECK (tipo IN ('lectura', 'escritura')),
  dia TEXT NOT NULL,
  cuenta INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (usuario_id, conexion_id, tipo, dia)
);
