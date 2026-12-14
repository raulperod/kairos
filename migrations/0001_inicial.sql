-- Esquema inicial de Kairos (sección 4 de la especificación).
-- Fechas 'YYYY-MM-DD', horas 'HH:MM' e instantes 'YYYY-MM-DDTHH:MM:SSZ' (UTC), todos como TEXT.
-- Booleanos como INTEGER 0/1.

-- Equipos de trabajo.
CREATE TABLE equipos (
  id INTEGER PRIMARY KEY,
  nombre TEXT NOT NULL,
  creado_en TEXT NOT NULL
);

-- Personas que usan el sistema; el administrador puede no tener equipo.
CREATE TABLE usuarios (
  id INTEGER PRIMARY KEY,
  equipo_id INTEGER REFERENCES equipos (id),
  nombre TEXT NOT NULL,
  correo TEXT NOT NULL UNIQUE,
  rol TEXT NOT NULL CHECK (rol IN ('admin', 'jefe', 'miembro')),
  hash_contrasena TEXT NOT NULL,
  debe_cambiar_contrasena INTEGER NOT NULL DEFAULT 0 CHECK (debe_cambiar_contrasena IN (0, 1)),
  totp_secreto_cifrado TEXT,
  totp_activo INTEGER NOT NULL DEFAULT 0 CHECK (totp_activo IN (0, 1)),
  intentos_fallidos INTEGER NOT NULL DEFAULT 0,
  bloqueado_hasta TEXT,
  activo INTEGER NOT NULL DEFAULT 1 CHECK (activo IN (0, 1)),
  creado_en TEXT NOT NULL
);
CREATE INDEX idx_usuarios_equipo ON usuarios (equipo_id);

-- Códigos de recuperación de un solo uso (se guarda solo su hash).
CREATE TABLE codigos_recuperacion (
  id INTEGER PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios (id) ON DELETE CASCADE,
  hash_codigo TEXT NOT NULL,
  usado_en TEXT
);

-- Sesiones abiertas; el id es el identificador aleatorio de la cookie.
CREATE TABLE sesiones (
  id TEXT PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios (id) ON DELETE CASCADE,
  creada_en TEXT NOT NULL,
  ultimo_uso_en TEXT NOT NULL,
  expira_en TEXT NOT NULL
);
CREATE INDEX idx_sesiones_usuario ON sesiones (usuario_id);

-- Categorías de actividades, con color, propias de cada equipo.
CREATE TABLE categorias (
  id INTEGER PRIMARY KEY,
  equipo_id INTEGER NOT NULL REFERENCES equipos (id),
  nombre TEXT NOT NULL,
  color TEXT NOT NULL
);

-- Actividades: una serie con su regla de recurrencia (las únicas usan regla_tipo 'unica').
CREATE TABLE series (
  id INTEGER PRIMARY KEY,
  equipo_id INTEGER REFERENCES equipos (id),
  creador_id INTEGER NOT NULL REFERENCES usuarios (id),
  responsable_id INTEGER NOT NULL REFERENCES usuarios (id),
  categoria_id INTEGER REFERENCES categorias (id),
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
  serie_origen_id INTEGER REFERENCES series (id),
  creado_en TEXT NOT NULL
);
CREATE INDEX idx_series_responsable ON series (responsable_id);
CREATE INDEX idx_series_equipo ON series (equipo_id);

-- Periodos en los que una serie no genera ocurrencias (hasta vacío = sin fin).
CREATE TABLE pausas (
  id INTEGER PRIMARY KEY,
  serie_id INTEGER NOT NULL REFERENCES series (id) ON DELETE CASCADE,
  desde TEXT NOT NULL,
  hasta TEXT
);

-- Subtareas de una serie, en el orden indicado.
CREATE TABLE subtareas (
  id INTEGER PRIMARY KEY,
  serie_id INTEGER NOT NULL REFERENCES series (id) ON DELETE CASCADE,
  titulo TEXT NOT NULL,
  orden INTEGER NOT NULL
);

-- Ocurrencias con historia: solo existe fila cuando pasó algo con esa fecha.
-- El UNIQUE ya crea el índice por (serie_id, fecha_original).
CREATE TABLE ocurrencias (
  id INTEGER PRIMARY KEY,
  serie_id INTEGER NOT NULL REFERENCES series (id) ON DELETE CASCADE,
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

-- Subtareas marcadas como hechas en una ocurrencia.
CREATE TABLE subtareas_hechas (
  ocurrencia_id INTEGER NOT NULL REFERENCES ocurrencias (id) ON DELETE CASCADE,
  subtarea_id INTEGER NOT NULL REFERENCES subtareas (id) ON DELETE CASCADE,
  PRIMARY KEY (ocurrencia_id, subtarea_id)
);

-- Preferencias de avisos por correo de cada usuario.
CREATE TABLE preferencias_avisos (
  usuario_id INTEGER PRIMARY KEY REFERENCES usuarios (id) ON DELETE CASCADE,
  resumen_activo INTEGER NOT NULL DEFAULT 0 CHECK (resumen_activo IN (0, 1)),
  resumen_hora TEXT,
  previo_activo INTEGER NOT NULL DEFAULT 0 CHECK (previo_activo IN (0, 1)),
  previo_minutos INTEGER,
  asignacion_activo INTEGER NOT NULL DEFAULT 0 CHECK (asignacion_activo IN (0, 1)),
  semanal_equipo_activo INTEGER NOT NULL DEFAULT 0 CHECK (semanal_equipo_activo IN (0, 1))
);

-- Avisos ya enviados, para no repetirlos (UNIQUE por usuario, tipo y clave).
CREATE TABLE avisos_enviados (
  id INTEGER PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios (id) ON DELETE CASCADE,
  tipo TEXT NOT NULL,
  clave TEXT NOT NULL,
  enviado_en TEXT NOT NULL,
  UNIQUE (usuario_id, tipo, clave)
);

-- Registro de auditoría de acciones relevantes.
CREATE TABLE auditoria (
  id INTEGER PRIMARY KEY,
  usuario_id INTEGER REFERENCES usuarios (id),
  accion TEXT NOT NULL,
  entidad TEXT NOT NULL,
  entidad_id INTEGER,
  detalle TEXT,
  creado_en TEXT NOT NULL
);
