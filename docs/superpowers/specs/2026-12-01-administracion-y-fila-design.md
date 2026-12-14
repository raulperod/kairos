# Administración ordenada y menos ruido en la fila (crítica 2: P2-c y P3)

## Intención

La segunda crítica (`.impeccable/critique/2026-12-01T19-36-08Z__web-src.md`) señaló dos problemas:

- **Administración es una sola hoja sin forma.** Mide unos 3 200 px en el celular. Va en este orden: equipos, 12 cuentas de 4 líneas cada una con etiquetas que salen en todas, categorías empezando en un equipo vacío, y al fondo la bitácora, que es lo que más se usa.
- **Cada fila repite lo que ya se sabe:**
  - "Media", la prioridad por omisión, sale en casi todas.
  - "Asignada por Sofía Jefa" sale en cada fila de la miembro, porque todo le llega de su jefa.

**Lo que decidió Raul:**
- Hoy hay 2 equipos.
- Enfoque A: saltos en la misma página, como en Mi cuenta.
- A la miembro le basta con un iconito; el nombre de quien asignó va en el detalle.

## Metas

### Administración (administración y jefe)

- **Saltos arriba:** "Cuentas · Equipos · Categorías · Bitácora", con la forma de `cuenta__indice` de Mi cuenta (enlaces a anclas de 44 px de alto). Se ocultan en pantallas anchas si todo cabe a la vista, igual que en Mi cuenta.
- **El acceso a la Bitácora sube** junto a los saltos.
- **Cuentas, en primer lugar:**
  - Agrupadas por equipo, cada grupo con su subtítulo. Las cuentas de administración sin equipo forman su propio grupo, "Administración". Dentro de cada grupo, el orden actual.
  - Cada cuenta en dos líneas: nombre y correo, y luego el papel. El equipo ya lo dice el grupo.
  - **Etiquetas solo para lo que está fuera de lo normal:** "Inactiva", "Debe cambiar contraseña", "Sin verificación en dos pasos" y "Bloqueada". "Activa" y "Verificación en dos pasos" dejan de salir.
- **Equipos:** lista compacta; "Cambiar nombre" va siempre en el mismo renglón que el nombre, también con nombres largos a 375 px.
- **Categorías:** el selector arranca en el primer equipo que tenga categorías. Si ninguno tiene, arranca en el primero, como hoy.
- **La jefa** solo ve Categorías, como hoy. Para ella no hay saltos, porque es una sola sección.

### Fila de actividad (Hoy, Calendario, Seguimiento)

- **"Media" no se muestra.** Se muestran "Alta" y "Baja", con sus barras.
  - En el detalle y en el formulario la prioridad sigue completa.
  - El lector de pantalla tampoco anuncia "Media".
- **"Asignada por …" pasa a un iconito**, sin el texto visible:
  - El icono lleva el nombre accesible "Asignada por Sofía Jefa" y un `title` para el ratón.
  - El nombre visible queda en el detalle, que ya lo muestra.
  - La crítica vio que el icono actual (bandeja con flecha) se lee como "descargar", así que la maqueta propone uno que se lea como "asignada", dentro del sistema de iconos actual.

## Fuera de alcance

- No hay cambios en la API ni en la base: todo lo que hace falta ya llega (`activo`, `totp_activo`, `debe_cambiar_contrasena`, `bloqueado`, `equipo_id`, `asignada`, `creador_nombre`).
- No hay buscador de cuentas: con 2 equipos no hace falta.
- No se tocan los títulos truncados de la fila (P3); eso queda para otra ronda.
- No hay pestañas ni páginas nuevas.

## Lo que sería un fracaso

- Que la administradora deje de ver algo importante de una cuenta, como que esté inactiva, bloqueada, o sin verificación cuando debería tenerla.
- Que la prioridad o quién asignó se vuelvan invisibles también para el lector de pantalla.

## Enfoques

- **A. Saltos en la misma página (elegido).** Es el mismo patrón de Mi cuenta: todo queda a la vista y se puede buscar.
- **B. Pestañas (descartado).** Esconden secciones y agregan una forma de navegar nueva.
- **C. Una página por sección (descartado).** Suma toques y botones de "Volver" para tres listas cortas.

## Interfaz

**Maqueta primero.** Se aprueba antes de tocar `web/src` y debe incluir:

- Administración a 375 px (claro y oscuro) y a 1 280 px, con los saltos, las cuentas agrupadas y una cuenta con excepciones (inactiva y bloqueada) al lado de las normales.
- Una fila de Hoy de la miembro: con el icono de "asignada", sin "Media", y con una Alta y una Baja para comparar.

## Lo que decide quien construya

- El orden de los grupos de cuentas: propuesta, "Administración" primero y luego los equipos por nombre.
- El icono exacto de "asignada", en la maqueta.
