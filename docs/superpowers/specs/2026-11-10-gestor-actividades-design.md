# Gestor de actividades — Especificación de diseño

- **Fecha:** 2026-11-10
- **Estado:** pendiente de revisión por Raul
- **Nombre provisional del proyecto:** `gestor-actividades`

## 1. Propósito

Aplicación web para que un equipo de trabajo pequeño (menos de 10 personas) lleve sus
actividades pendientes en un calendario. Cada día muestra lo que toca hacer y permite
marcarlo como terminado. Muchas actividades son periódicas (diarias, semanales,
mensuales) y deben reaparecer solas.

Objetivo secundario: que Raul aprenda Rust construyendo el backend.

### Criterios de éxito

1. Al abrir la app, cada persona ve qué le toca hoy y qué trae atrasado.
2. Una actividad periódica se captura una sola vez y aparece en todas sus fechas.
3. Un jefe de equipo puede asignar actividades a su gente y ver su cumplimiento.
4. Nadie ve ni modifica información de un equipo que no es el suyo.
5. Se puede exportar lo realizado en un periodo a Excel/CSV y a PDF.
6. La app está desplegada en Cloudflare, en el dominio propio de Raul, dentro del plan
   Workers Paid de 5 USD.

### Fuera de alcance

- Regla de "solo días hábiles" y calendario de días festivos.
- Actividades compartidas entre varios responsables (cada actividad tiene un responsable).
- Funcionamiento sin conexión.
- Recuperación de contraseña por correo.
- Archivos adjuntos.
- Notificaciones push (fase posterior, ver sección 11).

## 2. Decisiones tomadas

| Tema | Decisión |
|---|---|
| Backend | Rust con `workers-rs`, compilado a WebAssembly, en Cloudflare Workers |
| Base de datos | Cloudflare D1 (SQLite) |
| Interfaz | React + TypeScript (SPA), servida como archivos estáticos por el mismo Worker |
| Recurrencia | Regla guardada y ocurrencias calculadas al vuelo (enfoque A) |
| Acceso | Cloudflare Access + inicio de sesión propio con TOTP opcional |
| Usuarios | Equipo con asignación; tres roles; varios equipos aislados entre sí |
| Avisos | Correo electrónico; push después |
| Reportes | Excel/CSV generado por la API y PDF generado en el navegador |
| Pantalla de inicio | Vista "Hoy" |
| Código | Carpeta local con git; despliegue con `wrangler deploy`; repositorio privado en GitHub después de desplegar la versión 1 |

## 3. Arquitectura

```
Navegador (React/TS, PWA)
        │  HTTPS
        ▼
Cloudflare Access  ── valida que el correo esté autorizado
        │
        ▼
Worker (un solo despliegue en el dominio)
  ├── /            archivos estáticos de la interfaz
  ├── /api/*       API en Rust
  └── cron         envío de correos
        │
        ▼
D1 (SQLite)
```

- Un solo Worker sirve la interfaz y la API. Un solo comando de despliegue.
- La API valida en cada petición el token firmado de Access y después la sesión propia.
- El Worker corre en UTC. La app usa una zona horaria fija configurable
  (variable `ZONA_HORARIA`, por ejemplo `America/Hermosillo`) para decidir qué es "hoy".
- Los secretos (clave de cifrado de TOTP, credenciales del servicio de correo) se guardan
  como secretos de Wrangler y nunca en el repositorio.

### Estructura del repositorio

```
api/          Backend en Rust
  src/
    recurrencia/   Motor de recurrencia (Rust puro, sin dependencias de Workers)
    auth/          Access, sesiones, contraseñas, TOTP
    permisos/      Reglas de autorización
    rutas/         Manejadores HTTP
    datos/         Acceso a D1
    correo/        Avisos
web/          Interfaz en React + TypeScript
migrations/   Migraciones SQL de D1, numeradas
docs/         Especificación y planes
wrangler.toml
```

El motor de recurrencia no depende de Workers ni de D1: recibe reglas y fechas y
devuelve fechas. Así se prueba con `cargo test` normal.

## 4. Modelo de datos

```
equipos          (id, nombre, creado_en)

usuarios         (id, equipo_id → equipos, nombre, correo UNIQUE, rol,
                  hash_contrasena, debe_cambiar_contrasena,
                  totp_secreto_cifrado, totp_activo,
                  intentos_fallidos, bloqueado_hasta, activo, creado_en)

codigos_recuperacion (id, usuario_id → usuarios, hash_codigo, usado_en)

sesiones         (id, usuario_id → usuarios, creada_en, ultimo_uso_en, expira_en)

categorias       (id, equipo_id → equipos, nombre, color)

series           (id, equipo_id → equipos, creador_id → usuarios,
                  responsable_id → usuarios, categoria_id → categorias,
                  titulo, descripcion, prioridad,
                  hora, duracion_min,
                  regla_tipo, regla_intervalo, regla_dias_semana,
                  regla_dia_mes, regla_posicion, regla_mes,
                  fecha_inicio, fecha_fin, arrastrar,
                  serie_origen_id → series, creado_en)

pausas           (id, serie_id → series, desde, hasta)

subtareas        (id, serie_id → series, titulo, orden)

ocurrencias      (id, serie_id → series, fecha_original,
                  estado, fecha_nueva, motivo, comentario,
                  completada_en, completada_por → usuarios,
                  version, actualizado_en)
                  UNIQUE (serie_id, fecha_original)

subtareas_hechas (ocurrencia_id → ocurrencias, subtarea_id → subtareas)

preferencias_avisos (usuario_id → usuarios, resumen_activo, resumen_hora,
                  previo_activo, previo_minutos, asignacion_activo,
                  semanal_equipo_activo)

avisos_enviados  (id, usuario_id → usuarios, tipo, clave, enviado_en)
                  UNIQUE (usuario_id, tipo, clave)

auditoria        (id, usuario_id → usuarios, accion, entidad, entidad_id,
                  detalle, creado_en)
```

Notas:

- `rol` es `admin`, `jefe` o `miembro`. El administrador puede no pertenecer a un equipo.
- `prioridad` es `alta`, `media` o `baja`.
- Una actividad de una sola vez es una serie con `regla_tipo = 'unica'`.
- Una fila de `ocurrencias` existe solo cuando pasó algo con esa fecha. Una ocurrencia
  sin fila está pendiente (si su fecha es hoy o futura) o atrasada (si ya pasó).
- `estado` de una ocurrencia es `completada`, `pospuesta` u `omitida`. Una fila también
  puede existir con estado `pendiente` cuando solo tiene subtareas marcadas.
- `serie_origen_id` enlaza una serie con la que la precedió al editar "esta y las
  siguientes".
- `version` sirve para detectar ediciones simultáneas.

## 5. Recurrencia

### Tipos de regla

| `regla_tipo` | Significado | Campos usados |
|---|---|---|
| `unica` | Una sola fecha | `fecha_inicio` |
| `diaria` | Cada N días | `regla_intervalo` |
| `semanal` | Cada N semanas en ciertos días | `regla_intervalo`, `regla_dias_semana` |
| `mensual_dia` | Día N de cada N meses | `regla_intervalo`, `regla_dia_mes` |
| `mensual_posicion` | Primer a cuarto o último día de la semana del mes | `regla_intervalo`, `regla_posicion`, `regla_dias_semana` |
| `anual` | Una fecha fija cada año | `regla_mes`, `regla_dia_mes` |

Reglas de borde:

- `mensual_dia` con un día que el mes no tiene (29, 30 o 31) cae en el último día de ese mes.
- "Último día del mes" se expresa como `mensual_dia` con `regla_dia_mes = 31`.
- `anual` del 29 de febrero cae en 28 de febrero en años no bisiestos.
- Los intervalos se cuentan desde `fecha_inicio`.
- Una serie no produce ocurrencias antes de `fecha_inicio`, después de `fecha_fin`, ni
  dentro de una pausa.

### Estados de una ocurrencia

- **Pendiente:** le toca hoy o después y no está resuelta.
- **Atrasada:** su fecha efectiva ya pasó y no está resuelta.
- **Completada:** guarda quién, cuándo y un comentario de evidencia opcional. Es
  "a tiempo" si se completó en su fecha efectiva o antes; si no, "tarde".
- **Pospuesta:** tiene `fecha_nueva` y motivo obligatorio. Su fecha efectiva pasa a ser
  `fecha_nueva`. Puede posponerse otra vez; `fecha_original` no cambia.
- **Omitida:** no se hará. Motivo obligatorio.

La fecha efectiva de una ocurrencia es `fecha_nueva` si existe; si no, `fecha_original`.

### Arrastre de atrasadas

- Si la serie tiene `arrastrar = sí`, sus ocurrencias atrasadas aparecen arriba en la
  vista "Hoy" hasta completarse u omitirse.
- Si tiene `arrastrar = no`, una ocurrencia no resuelta solo cuenta como incumplida en
  las estadísticas y no se muestra en "Hoy".
- Valor por defecto: sí para series únicas, semanales, mensuales y anuales; no para diarias.
- El arrastre revisa los últimos 90 días.

### Edición de una serie

- **Solo esta ocurrencia:** posponer, omitir, completar o comentar esa fecha.
- **Esta y las siguientes:** la serie actual termina el día anterior (`fecha_fin`) y se
  crea una serie nueva desde esa fecha con `serie_origen_id` apuntando a la anterior.
  Aplica al cambiar regla, hora, duración, responsable u opción de arrastre.
- **Toda la serie:** título, descripción, categoría, prioridad y subtareas se cambian
  sin cortar la serie.

### Pausa y eliminación

- Una pausa tiene inicio y fin opcional. Mientras está vigente no hay ocurrencias.
- Eliminar una serie que ya tiene ocurrencias registradas la termina con
  `fecha_fin = hoy` y conserva el historial.
- Una serie sin ocurrencias registradas se borra de verdad.
- El borrado definitivo de una serie con historial es exclusivo del administrador.

### Cálculo de cumplimiento

```
cumplimiento = completadas / (esperadas − omitidas)
```

- "Esperadas" son las ocurrencias cuya fecha efectiva cae en el periodo y ya pasó o es hoy.
- Los días en pausa no generan ocurrencias esperadas.
- Una ocurrencia pospuesta cuenta en el periodo de su fecha nueva.
- Racha de una serie diaria: número de ocurrencias consecutivas completadas a tiempo
  hasta hoy; las omitidas no la rompen.

## 6. Autenticación

### Capa 1: Cloudflare Access

- Protege todo el dominio. Los correos autorizados se administran en el panel de Cloudflare.
- La API verifica la firma, la audiencia y la expiración del token de Access en cada
  petición usando las claves públicas del equipo de Access.

### Capa 2: sesión propia

- Inicio de sesión con correo y contraseña. El correo debe ser igual al del token de Access.
- Contraseñas con Argon2id. Mínimo 12 caracteres.
- TOTP opcional (RFC 6238, 6 dígitos, 30 segundos), compatible con Google Authenticator
  y similares. Se activa escaneando un código QR y confirmando con un código.
- Al activar TOTP se entregan 10 códigos de recuperación de un solo uso, guardados como hash.
- El secreto TOTP se guarda cifrado con una clave que vive como secreto de Wrangler.
- El administrador puede marcar TOTP como obligatorio por rol.
- Sesión en cookie `HttpOnly`, `Secure`, `SameSite=Strict`. El identificador se guarda
  en D1. Expira tras 8 horas de inactividad y como máximo a los 7 días.
- Tras 5 intentos fallidos de contraseña o de código, la cuenta se bloquea 15 minutos.

### Cuentas

- Sin registro público. El administrador crea la cuenta con una contraseña temporal que
  debe cambiarse en el primer ingreso.
- Si alguien olvida su contraseña o pierde su autenticador, el administrador restablece
  la contraseña o desactiva el TOTP de esa cuenta.
- La primera cuenta de administrador se crea con un comando de inicialización que se
  ejecuta una sola vez contra D1.

## 7. Permisos

| Acción | Miembro | Jefe de equipo | Administrador |
|---|---|---|---|
| Crear y gestionar sus propias actividades | Sí | Sí | Sí |
| Completar, posponer u omitir (con motivo) lo asignado | Sí | Sí | Sí |
| Editar o eliminar una actividad que otro le asignó | No | No | Sí |
| Asignar actividades | No | A su equipo | A cualquiera |
| Ver actividades y estadísticas de otros | No | Su equipo | Todos |
| Exportar reportes | Lo suyo | Su equipo | Todo |
| Gestionar categorías | No | Su equipo | Todas |
| Crear equipos y cuentas, restablecer accesos | No | No | Sí |
| Ver la bitácora de auditoría | No | No | Sí |

Reglas:

- Cada persona pertenece a un solo equipo.
- Un jefe de equipo también tiene actividades propias y puede recibir asignaciones del
  administrador.
- El jefe ve todas las actividades de su gente, las asignadas y las que cada quien creó.
- Una actividad es "asignada" cuando `creador_id` es distinto de `responsable_id`.
  Quien la creó puede editarla y eliminarla; el responsable solo puede completarla,
  marcar subtareas, comentar, posponerla u omitirla con motivo.
- Toda autorización se decide en la API, en un solo módulo (`permisos`), y toda consulta
  filtra por equipo. La interfaz solo oculta lo que no corresponde.

## 8. API

Todas las rutas van bajo `/api`, usan JSON y requieren Access y sesión, salvo el inicio
de sesión, que requiere solo Access.

| Grupo | Rutas principales |
|---|---|
| Sesión | `POST /sesion`, `DELETE /sesion`, `GET /yo`, `POST /yo/contrasena`, `POST /yo/totp`, `DELETE /yo/totp` |
| Calendario | `GET /calendario?desde&hasta&usuario|equipo` (ocurrencias calculadas), `GET /hoy` |
| Series | `GET/POST /series`, `GET/PATCH/DELETE /series/:id`, `POST /series/:id/cortar`, `POST/DELETE /series/:id/pausas` |
| Ocurrencias | `PUT /series/:id/ocurrencias/:fecha` (completar, posponer, omitir, comentar, reabrir), `PUT .../subtareas/:subtarea_id` |
| Catálogos | `GET/POST/PATCH/DELETE /categorias`, `/equipos`, `/usuarios` |
| Seguimiento | `GET /busqueda`, `GET /estadisticas`, `GET /reportes/csv` |
| Administración | `GET /auditoria`, `POST /usuarios/:id/restablecer` |
| Preferencias | `GET/PUT /yo/avisos` |

Formato de error único:

```json
{ "error": { "codigo": "validacion", "mensaje": "El título es obligatorio", "campo": "titulo" } }
```

Códigos: `no_autenticado` (401), `sin_permiso` (403), `no_encontrado` (404),
`validacion` (422), `conflicto` (409), `bloqueado` (423), `interno` (500).

## 9. Interfaz

### Pantallas

- **Hoy (inicio):** atrasadas arriba; después lo del día ordenado por hora y prioridad.
  Cada fila muestra casilla, color de categoría, prioridad y avance de subtareas. Al
  completar se ofrece un campo opcional de comentario de evidencia.
- **Día:** agenda por horas para lo que tiene hora y duración; bloque aparte para lo
  que no tiene hora.
- **Semana:** siete columnas.
- **Mes:** cuadrícula con contadores por día; al tocar un día se abre su lista.
- **Detalle de actividad:** descripción, subtareas, historial de la serie y acciones.
- **Formulario de actividad:** título, responsable, categoría, prioridad, hora y
  duración opcionales, constructor de regla con vista previa de las próximas cinco
  fechas, opción de arrastre.
- **Búsqueda e historial:** por texto, categoría, responsable, estado y rango de fechas.
- **Estadísticas:** cumplimiento por semana y mes, por persona y por categoría, a
  tiempo contra tarde, rachas.
- **Administración:** equipos, cuentas, categorías, bitácora.
- **Mi cuenta:** contraseña, TOTP, preferencias de avisos.

Para jefes y administrador, un selector en la barra superior cambia entre "mis
actividades", una persona o el equipo completo, y aplica a todas las vistas.

### Diseño

- Adaptable a celular: navegación en barra inferior; semana y mes simplificados.
- Tema claro y oscuro.
- Instalable como PWA; requiere conexión.
- La dirección visual (tipografía, paleta, componentes) se define con una maqueta al
  inicio de la fase 1, antes de construir pantallas.
- Aviso visible en los formularios: no capturar datos sensibles de casos u operaciones
  en títulos y comentarios, porque esos textos viajan en los correos.

## 10. Reportes y avisos

### Reportes

- **Excel/CSV:** lo genera la API. Una fila por ocurrencia del periodo con fecha
  original, fecha efectiva, responsable, equipo, categoría, prioridad, estado, fecha de
  terminación, a tiempo o tarde, motivo y comentario. Codificación UTF-8 con BOM para
  que Excel muestre bien los acentos.
- **PDF:** lo genera el navegador con los mismos datos: encabezado, periodo, resumen de
  cumplimiento, gráficas y lista de actividades.
- Ambos respetan los filtros activos y los permisos.

### Avisos por correo

| Aviso | Cuándo | Para quién |
|---|---|---|
| Resumen matutino | A la hora que elija el usuario | Todos |
| Aviso previo | N minutos antes de una actividad con hora | Todos |
| Nueva asignación | Al recibir una actividad asignada | Todos |
| Resumen semanal del equipo | Lunes por la mañana | Jefes y administrador |

- Cada aviso se activa o desactiva por usuario.
- Un Cron Trigger corre cada 5 minutos, calcula qué toca enviar y lo registra en
  `avisos_enviados` para no duplicar.
- El proveedor de correo se elige al planear la fase 4. Requisitos: API HTTP invocable
  desde el Worker y envío desde el dominio de Raul con SPF y DKIM.
- Un fallo de envío se reintenta en la siguiente pasada y nunca bloquea el uso de la app.

## 11. Fases de entrega

Cada fase tiene su propio plan de implementación y termina desplegada y usable.

1. **Base y núcleo.** Estructura del proyecto, D1 y migraciones, Access, inicio de
   sesión con TOTP, usuarios, equipos y roles, motor de recurrencia completo, vista
   "Hoy", marcar como terminada, despliegue en el dominio. Esta es la versión 1; al
   terminarla se sube a un repositorio privado en GitHub.
2. **Calendario y detalle.** Vistas de día, semana y mes, prioridad, categorías,
   subtareas, notas y evidencia, posponer y omitir, arrastre, pausas, asignación.
3. **Seguimiento.** Historial, búsqueda, estadísticas, exportación a Excel/CSV y PDF,
   pantalla de bitácora.
4. **Avisos y móvil.** Correos, preferencias de avisos, PWA.
5. **Posterior.** Notificaciones push.

La bitácora de auditoría se escribe desde la fase 1; su pantalla llega en la fase 3.

## 12. Manejo de errores

- Mensajes al usuario en español y sin detalles internos; el detalle técnico queda en
  los registros del Worker.
- Ediciones simultáneas de una ocurrencia: se compara `version`; la segunda petición
  recibe `conflicto` y la interfaz pide recargar.
- La interfaz muestra estados de carga, vacío y error en cada vista, y revierte el
  cambio visual si el servidor lo rechaza.
- Consultas a D1 siempre parametrizadas.
- Protección contra CSRF en toda petición que modifica datos: cookie `SameSite=Strict`
  más verificación del encabezado `Origin`.

## 13. Pruebas

- **Motor de recurrencia:** pruebas unitarias en Rust puro. Cubren fin de mes, años
  bisiestos, posiciones ("último viernes"), intervalos, pausas, cortes de serie,
  pospuestas, arrastre y cumplimiento.
- **Permisos:** una prueba por cada celda de la tabla de la sección 7, más pruebas de
  aislamiento entre equipos.
- **Autenticación:** contraseña, bloqueo por intentos, TOTP, códigos de recuperación,
  expiración de sesión.
- **API:** pruebas de integración contra D1 local con Wrangler.
- **Interfaz:** pruebas de los componentes con lógica (constructor de reglas, vistas de
  calendario) y un recorrido de punta a punta de los flujos principales.
- Desarrollo guiado por pruebas: primero la prueba, luego el código.

## 14. Entorno de desarrollo

- Windows, con Rust (destino `wasm32-unknown-unknown`), Node.js, Wrangler y git.
- Desarrollo local con `wrangler dev` y D1 local.
- Despliegue con `wrangler deploy` desde la PC de Raul; no depende de GitHub.
- Antes de la fase 1 se verifica qué está instalado; no se instala nada sin avisar.

## 15. Traspaso a Claude Code

### Preparación

1. Crear la carpeta del proyecto y ejecutar `git init`.
2. Guardar este archivo en
   `docs/superpowers/specs/2026-11-10-gestor-actividades-design.md` y hacer el primer commit.
3. Abrir Claude Code en esa carpeta.

### Instrucción inicial sugerida

```
Lee docs/superpowers/specs/2026-11-10-gestor-actividades-design.md.
Es la especificación aprobada del proyecto. Escribe el plan de
implementación solo de la fase 1 (sección 11) y espera mi
confirmación antes de crear código o instalar dependencias.
```

### Reglas de trabajo para la implementación

- **Una fase a la vez.** Cada fase de la sección 11 tiene su propio plan de
  implementación, que Raul revisa y aprueba antes de escribir código.
- **Confirmación previa.** Antes de cualquier cambio complejo se presenta un resumen de
  lo que se hará y se espera la confirmación de Raul.
- **Orden dentro de la fase 1:** empezar por el motor de recurrencia (`api/src/recurrencia`).
  Es Rust puro, se prueba con `cargo test` sin Workers ni D1, y es el mejor punto de
  entrada para aprender el lenguaje antes de tocar WebAssembly. Después: migraciones y
  D1, autenticación, permisos, API y por último la interfaz.
- **Verificar versiones al momento de implementar.** `workers-rs` y Wrangler cambian
  seguido. Consultar la documentación vigente de la API de D1, de los archivos
  estáticos del Worker, de los Cron Triggers y de la validación del token de Access, en
  lugar de asumirlas. Confirmar también que los crates elegidos para Argon2id y TOTP
  compilan a `wasm32-unknown-unknown`.
- **Pruebas primero.** Cada pieza se escribe con su prueba antes que el código (sección 13).
- **Explicar el Rust.** Como el objetivo secundario es aprender el lenguaje, cada paso
  del plan debe explicar brevemente los conceptos de Rust que introduce (propiedad y
  préstamos, `Result` y manejo de errores, traits, `async`).
- **Idioma.** Toda la comunicación, los mensajes de la interfaz y la documentación van
  en español.
- **Sin GitHub hasta la versión 1.** El repositorio es local; el remoto privado se
  agrega cuando la fase 1 esté desplegada.

### Valores fijados que Raul puede ajustar antes de implementar

| Valor | Actual | Sección |
|---|---|---|
| Expiración de sesión por inactividad | 8 horas | 6 |
| Duración máxima de sesión | 7 días | 6 |
| Longitud mínima de contraseña | 12 caracteres | 6 |
| Intentos fallidos antes de bloquear | 5 | 6 |
| Duración del bloqueo | 15 minutos | 6 |
| Códigos de recuperación de TOTP | 10 | 6 |
| Ventana de arrastre de atrasadas | 90 días | 5 |
| Frecuencia del cron de avisos | 5 minutos | 10 |
| Día del resumen semanal del equipo | Lunes | 10 |
| Fechas en la vista previa de una regla | 5 | 9 |

### Decisiones abiertas

| Decisión | Cuándo se toma | Criterio |
|---|---|---|
| Proveedor de correo | Al planear la fase 4 | API HTTP invocable desde el Worker; envío desde el dominio propio con SPF y DKIM |
| Dirección visual de la interfaz | Al inicio de la fase 1, con una maqueta | Aprobación de Raul antes de construir pantallas |
| Nombre definitivo y subdominio | Antes del primer despliegue | Elección de Raul |
| Zona horaria (`ZONA_HORARIA`) | Antes del primer despliegue | La del estado donde trabaja el equipo |
| TOTP obligatorio por rol | Al crear las primeras cuentas | Elección del administrador |
