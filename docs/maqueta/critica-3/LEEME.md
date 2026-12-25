# Crítica 3: todas las pantallas (2026-12-25)

Method: cuatro revisiones de diseño independientes (Assessment A, una por área, con subagentes
Sonnet) más el detector determinista sobre `web/src`. Las revisiones salen de leer el TSX y el CSS;
no se recorrió la app en el navegador, así que las medidas en px son cálculos sobre el CSS y los
puntos marcados «verificar» faltan de confirmar en pantalla.

Informes por área (con todos los hallazgos, personas e inventario de movimiento):

| Área | Informe | Heurísticas | P1 | P2 | P3 |
|---|---|---|---|---|---|
| Hoy, marco y acceso | [informe-H.md](informe-H.md) | 26/40 | 3 | 14 | 16 |
| Calendario y detalle | [informe-C.md](informe-C.md) | 24/40 | 3 | 18 | 19 |
| Formularios y Mi cuenta | [informe-F.md](informe-F.md) | 25/40 | 2 | 14 | 30 |
| Administración y Seguimiento | [informe-A.md](informe-A.md) | 26/40 | 3 | 15 | 18 |
| **Total** | | **~25/40, Aceptable** | **11** | **61** | **83** |

Ningún P0. Detector (`impeccable detect --json web/src`): 0 hallazgos sobre los TSX; no juzga
diseño ni CSS, así que no cuenta como limpio.

## Veredicto de especificidad

Hecho para Kairos. La fila como orilla de tarjeta, el sello azul con hora, el registro tecleado,
el vocabulario de cinco estados con palabra, forma y tinta, y la frase resumen en lugar de cifras
grandes no se pueden trasplantar a otro gestor de tareas. El carácter se adelgaza en los bordes:
Administración es una pila de CRUD, la mitad baja del detalle parece una página de ajustes, la
agenda del Día habla otro idioma que las tiras, y los estados de fallo, vacío y carga se
resolvieron a mano en cada pantalla.

## Impresión general

La base es firme y coherente en lo que se diseñó primero (Hoy, Seguimiento). Lo que falla se
repite en todas las áreas: la app pierde lo que la persona escribió con demasiada facilidad, hace
desaparecer cosas sin decir a dónde fueron, y resuelve el mismo estado (ocupado, vacío, fallo,
cargando) de tres o cuatro maneras. La mayor oportunidad es un kit de componentes que cierre esas
variantes de una vez.

## Lo que funciona

1. **El vocabulario de estado.** Palabra, glifo y tinta por estado, sin semáforo; ámbar solo para
   lo atrasado. Se respeta en casi todas partes (la excepción está en H11 y C14).
2. **El texto.** Las frases dicen consecuencias concretas («Marcar salda…», «Lo verá tu jefe»),
   los vacíos dicen qué se filtró y los nombres accesibles están escritos a mano.
3. **Seguimiento y Bitácora.** Resumen en frase, relleno como porcentaje, glifo en la columna de la
   casilla: lo más maduro del producto.

## Problemas prioritarios (transversales)

- **[H02, C03 · P1] Posponer hace desaparecer la actividad sin confirmación visible.** En Hoy y en
  el calendario la fila se va y solo el lector de pantalla se entera. *Arreglo:* un aviso visible y
  persistente «Pospuesta al mar 17 nov · Deshacer · Ver», el mismo componente en las dos pantallas.
- **[F01, A03, A04, H04, H07, C13, F12 · P1/P2] Se pierde lo escrito.** Un 409 en Editar remonta el
  formulario; «Volver» en Suplencias, cambiar de fila en Administración, marcar otra fila en Hoy, o
  un toque en el velo de Posponer/Omitir tiran el texto sin preguntar. *Arreglo:* una sola regla:
  si hay texto, no se cierra sin preguntar (`DialogoDescartar`) y el velo no cierra.
- **[C01, F11 · P1] «Nueva actividad» desde un día del calendario crea para hoy.** *Arreglo:*
  `/nueva?fecha=AAAA-MM-DD`.
- **[H03 · P1] Marcar una serie atrasada salda solo la última fecha sin decirlo.** *Arreglo:*
  decirlo antes y después de marcar.
- **[H01, A01, A02, C02, F02 · P1] Errores puntuales de prevención:** el código de recuperación no
  se puede teclear en el celular; «Cancelar» junto a «Cancelar la ausencia»; los campos de fecha de
  Seguimiento consultan a medio teclear el año; en el detalle en celular «Marcar como hecha» queda
  bajo el pliegue; «No hay cambios que guardar» aparece fuera de vista.

## Incoherencias para el kit

| Concepto | Variantes encontradas | Hallazgos |
|---|---|---|
| Botón ocupado | `disabled` en `Boton` frente a `aria-busy` + `aria-disabled` en Exportar, Pruebas, EsteEquipo | A-11, F09, H §6.6 |
| Giro | `.boton__giro`, `.cargando__giro`, `.casilla__giro`, `.giro` de 900 ms | H §6.8, F20 |
| Fallo de carga | `VistaFallo`, `Alerta` + botón, `.fallo` copiado a mano en 7+ pantallas | H §6.1, A §6 |
| Vacío | `VistaVacia`, `.vacio`, `.admin__vacio`, `Nota`, «Nada» | C19, A §6 |
| Cargando | esqueleto en Hoy/Calendario/Detalle/Seguimiento, `.cargando` en Administración y acceso | A §6, C §6 |
| Éxito | `Nota` visible en Hoy y Detalle, solo `solo-lector` en Administración y parte de Mi cuenta | A-06, F22 |
| Diálogo | `Dialogo` y `DialogoDescartar` duplicados; el texto de cancelar no se puede cambiar | A-01, H §6.5 |
| Títulos de sección | 16 px en Administración, igual que los nombres de fila | A-07, F08 |
| Barra de acciones fija | se pega también dentro de formularios en línea | A-13, F03 |
| Aviso de datos sensibles | en Posponer sí, en Omitir no; menciona correos que no lo llevan | H14, H15, C09 |
| Valores sueltos | 160 ms, 180 ms, 900 ms, curva repetida, 600 de peso, 2 px, 4.25rem | todos los §6 |

## Personas (resumen)

- **Persona del equipo en celular, con prisa:** marca una serie atrasada y cree que quedó al día
  (H03); pospone y la fila se va sin rastro (H02); un roce en el velo borra su motivo (H07).
- **Jefe que asigna:** abre «Nueva» desde el día 14 y se crea para hoy, a su nombre si las personas
  tardaron en cargar (C01, F07).
- **Administrador:** pulsa «Cancelar» creyendo que cancela la ausencia (A01); guarda y no ve
  confirmación (A06).
- **Quien usa lector de pantalla:** cuatro botones «Ver cifras» iguales (A16); el foco salta al
  título tras posponer (H13).

## Preguntas para pensar

- ¿Hoy debería saldar una racha completa con un gesto explícito («Marcar las 14»), o el modelo
  correcto es que cada fecha se resuelva por separado?
- Si Administración es una pila de CRUD, ¿la portada para un jefe debería ser «lo que espera tu
  decisión» (ausencias por revisar, respaldo) y el resto ir detrás?
- ¿La agenda del Día necesita existir, o las tiras con hora al margen bastan y ahorran un idioma?
