-- Plazo en días: cuántos días naturales (contando el de inicio) tiene cada ocurrencia para terminarse.
ALTER TABLE series ADD COLUMN plazo_dias INTEGER NOT NULL DEFAULT 1
  CHECK (plazo_dias BETWEEN 1 AND 31);
