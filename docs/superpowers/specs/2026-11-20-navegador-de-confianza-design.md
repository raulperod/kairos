# Kairos: navegador de confianza (diseño corto)

- **Fecha:** 2026-11-20
- **Estado:** aprobado por Raul el 2026-11-20. Raul ya cambió la duración de la sesión de Access a una semana.
- **Versión:** 1.4.0 (decisión del diseñador).

## Para qué

Raul entra a Kairos cada mañana en su celular y en la computadora de la oficina, y cada vez le pide contraseña y código. Quiere que en esos dos equipos la sesión dure una semana.

Hoy la sesión de Kairos vence tras **8 horas sin uso** o a los **7 días**, lo que llegue primero (`api/src/auth/sesion.rs:16-18`). Una noche sin usarla basta para que venza. Encima está Cloudflare Access, con su propia duración.

## Metas, no metas y antimetas

**Metas**
- Al entrar, cada persona puede marcar **"Confiar en este navegador durante 7 días"**. En ese navegador la sesión deja de vencer por inactividad y dura hasta 7 días desde que entró.
- **"Cerrar sesión en todos mis dispositivos"** en Mi cuenta, por si se pierde un equipo.

**No metas**
- Recordar el navegador más de 7 días, o recordar solo el código y seguir pidiendo la contraseña.
- Que la administración vea o cierre las sesiones de otra persona. Eso ya pasa al desactivar una cuenta o restablecer su contraseña.

**Antimetas**
- Que sin marcar la casilla algo cambie: la sesión normal sigue vencida a las 8 horas.
- Que la casilla venga marcada por omisión.

## Enfoques considerados

1. **Casilla por navegador, a elección de cada persona.** Elegido por Raul. Solo cambia los equipos que cada quien marca.
2. **Alargar la sesión de todos (solo 7 días, sin inactividad).** Más simple, pero alcanza también a las computadoras compartidas donde alguien olvide cerrar sesión. Descartado.
3. **Solo subir la duración de Cloudflare Access.** No basta: Kairos seguiría pidiendo entrar tras 8 horas. Descartado.

## Diseño

- **Datos:**
  - Migración `0005`: `sesiones.confiable INTEGER NOT NULL DEFAULT 0 CHECK (confiable IN (0, 1))`.
  - Las sesiones que ya existen quedan como normales.
- **Regla de vigencia** (`auth::sesion::vigente`):
  - Una sesión confiable solo vence en `expira_en`, que son 7 días desde que se creó. No se renueva con el uso.
  - Una sesión normal sigue igual.
  - La limpieza de sesiones vencidas (`datos/sesiones.rs:69`) respeta la columna.
  - La cookie ya dura 7 días (`Max-Age=604800`).
- **Entrar:**
  - `POST /api/sesion` acepta `confiar: bool`, opcional y falso si no viene.
  - La casilla va en el paso de correo y contraseña, y se conserva si después aparece el paso del código.
  - Texto: "Confiar en este navegador durante 7 días". Ayuda debajo: "Solo en tus equipos; no la marques en una computadora compartida."
  - Va desmarcada siempre que se abre la pantalla.
- **Mi cuenta,** sección nueva "Tus sesiones" al final, visible en todos los anchos (precisión del plan: la sección de "Cerrar sesión" se oculta en escritorio):
  - Una línea que dice si este navegador es de confianza y hasta cuándo: "Este navegador es de confianza hasta el jueves 27 nov". Viene de `GET /api/yo`.
  - El botón secundario "Cerrar sesión en todos mis dispositivos", con confirmación.
  - Borra **todas** las sesiones de la persona, también la actual, y la lleva a entrar.
  - Ruta `DELETE /api/sesiones`, permitida también en modo restringido.
- **Bitácora:**
  - `sesion.inicio` anota `confiable: true` cuando aplica. La frase de la bitácora agrega "(navegador de confianza)".
  - Una acción nueva, `sesion.cierre_todas`.
- **Sin cambios:**
  - Cambiar la contraseña sigue cerrando las otras sesiones (`datos/usuarios.rs:176`).
  - Desactivar una cuenta o restablecer su contraseña sigue cerrándolas todas.
  - El bloqueo de 15 minutos tras 5 intentos sigue igual.

```
Entrar                                  Mi cuenta › (sección de sesión)
┌───────────────────────────────┐       Andrés Valdez · andres@…
│ Correo        [____________]  │       Este navegador es de confianza
│ Contraseña    [____________]  │       hasta el jueves 27 nov.
│ ☐ Confiar en este navegador   │       [Cerrar sesión] [Cerrar sesión en
│   durante 7 días              │        todos mis dispositivos]
│   Solo en tus equipos; no la  │
│   marques en una compartida.  │
│ [        Entrar             ] │
└───────────────────────────────┘
```

## Lo que hace Raul en Cloudflare (no es código)

En Cloudflare Zero Trust, en **Access › Applications › (la de Kairos) › Session Duration**, cambiar de 24 horas a **1 week**. Si no, Access pide el correo cada día aunque Kairos recuerde la sesión. Vale para todas las personas del equipo: Access no distingue por equipo.

## Lo que queda al constructor

- La casilla y el botón usan los componentes de siempre. Es un cambio pequeño que sigue `DESIGN.md`, sin maqueta aparte, salvo que Raul la pida.
- Las pruebas, el plan y el despliegue siguen el patrón de las fases anteriores: TDD, revisión, e2e en la terminal de Raul y respaldo antes de la migración.

## Cierre (1.4.0)

Desplegada el 2026-11-20:
- Migración 0005 aplicada antes de publicar; las 2 sesiones vivas quedaron normales.
- Con respaldo previo de la base y su marcador de Time Travel.

Pruebas al cierre: Rust 632+12, API 277, web 690 y e2e 4. Revisión final: 0 Critical y 0 Important; sus dos menores se corrigieron antes de desplegar:
- Pruebas de que cambiar o restablecer la contraseña y desactivar la cuenta cierran también las sesiones de confianza.
- "Cerrar en todos" queda bloqueado mientras los códigos de recuperación están a la vista.

Comprobado en producción el 2026-11-24:
- La cuenta de administración tiene dos sesiones de confianza vivas, una por equipo.
- La del 21 de noviembre se volvió a usar el 22, más de 8 horas después, sin pedir entrar.
- Los avisos del lunes 23 (resumen y semanal) llegaron a las 07:30.

Menores para después:
- El foco cae al cuerpo de la página mientras un botón ocupado está deshabilitado; pasa con todos los botones.
- `SeccionSesiones` podría vivir en `pantallas/cuenta/`.
- Una línea de SQL pasa de 100 columnas.
- Un comentario de `e2e/ayudas.ts` describe mal la casilla.
