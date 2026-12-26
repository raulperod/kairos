-- Avisos que fallan: apartados con vencimiento y el resultado de las pasadas del revisor.

-- Hasta cuándo vale un aviso apartado y aún sin enviar. NULL = hecho (también las filas previas).
ALTER TABLE avisos_enviados ADD COLUMN en_curso_hasta TEXT;

-- Una fila por día local de Hermosillo; cada pasada suma a la del día.
CREATE TABLE estado_avisos (
  fecha TEXT PRIMARY KEY,               -- día local YYYY-MM-DD
  pasadas INTEGER NOT NULL DEFAULT 0,
  ultima_pasada_en TEXT NOT NULL,
  correos_enviados INTEGER NOT NULL DEFAULT 0,
  correos_fallidos INTEGER NOT NULL DEFAULT 0,
  correos_permanentes INTEGER NOT NULL DEFAULT 0,
  push_enviados INTEGER NOT NULL DEFAULT 0,
  push_fallidos INTEGER NOT NULL DEFAULT 0,
  push_borradas INTEGER NOT NULL DEFAULT 0,
  errores_bd INTEGER NOT NULL DEFAULT 0,
  por_tope INTEGER NOT NULL DEFAULT 0,  -- 1 si alguna pasada del día se detuvo por el tope
  por_cuota INTEGER NOT NULL DEFAULT 0, -- 1 si alguna se detuvo por la cuota de Resend
  ultimo_problema TEXT,                 -- código, sin datos personales
  ultimo_problema_en TEXT
);
