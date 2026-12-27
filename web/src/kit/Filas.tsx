import { useState } from "react";
import type { Item } from "../api/actividades";
import { FilaActividad } from "../componentes/FilaActividad";
import { atrasada, CATEGORIA, completado, DOS_PERSONAS, FECHA, item, nada } from "./datos";
import { Pieza } from "./Pieza";

const EJEMPLOS: { clave: string; inicial: Item; atrasada?: boolean; guardando?: boolean; mensaje?: string }[] = [
  {
    clave: "pendiente",
    inicial: item({
      serie_id: 1,
      titulo: "Pendiente: márcala para ver caer el sello",
      hora: "08:30",
      duracion_min: 15,
      prioridad: "alta",
      categoria: CATEGORIA,
      subtareas: [
        { id: 1, titulo: "Revisar la bandeja", hecha: true },
        { id: 2, titulo: "Responder lo urgente", hecha: false },
      ],
    }),
  },
  { clave: "atrasada", inicial: atrasada("2026-11-06", { serie_id: 2, titulo: "Atrasada: respaldar los reportes", categoria: { id: 2, nombre: "Soporte", color: "ladrillo" } }), atrasada: true },
  { clave: "hecha", inicial: completado(item({ serie_id: 3, titulo: "Hecha: revisar el correo del turno", hora: "08:00", comentario: "Sin novedades." })) },
  {
    clave: "pospuesta",
    inicial: item({ serie_id: 4, titulo: "Pospuesta: actualizar el inventario", fecha_original: "2026-11-08", fecha_efectiva: FECHA, pospuesta: true, motivo: "Falta la lista.", a_cargo: DOS_PERSONAS }),
  },
  { clave: "movida", inicial: item({ serie_id: 9, titulo: "Movida: cerrar la nómina", fecha_original: "2026-11-08", fecha_efectiva: FECHA, movida_por: "domingo", hora: "12:00" }) },
  { clave: "omitida", inicial: item({ serie_id: 5, titulo: "Omitida: junta de la tarde", hora: "16:00", situacion: "omitida", motivo: "Se canceló." }) },
  { clave: "lectura", inicial: item({ serie_id: 6, titulo: "De solo lectura: la lleva otra persona", puede_resolver: false, puede_editar: false, a_cargo: DOS_PERSONAS }) },
  { clave: "guardando", inicial: completado(item({ serie_id: 7, titulo: "Guardando: el giro ocupa la casilla", hora: "10:00" })), guardando: true },
  { clave: "fallo", inicial: item({ serie_id: 8, titulo: "Con fallo al guardar" }), mensaje: "No se guardó. Inténtalo de nuevo." },
];

export function Filas() {
  const [items, setItems] = useState(() => EJEMPLOS.map((e) => e.inicial));
  const poner = (i: number, cambiar: (actual: Item) => Item) => setItems((todos) => todos.map((actual, j) => (j === i ? cambiar(actual) : actual)));
  return (
    <Pieza
      nombre="Fila de actividad (tira)"
      cuando="Una actividad en una lista (Hoy y la lista del día del Mes): casilla, registro y cuerpo. Marcar no la mueve: recibe el sello."
      importar={'import { FilaActividad } from "../componentes/FilaActividad";'}
    >
      <div className="kit-marco">
        <ul className="charola">
          {EJEMPLOS.map((ejemplo, i) => (
            <FilaActividad
              key={ejemplo.clave}
              id={`kit-${ejemplo.clave}`}
              item={items[i]}
              atrasada={ejemplo.atrasada ?? false}
              fechaHoy={FECHA}
              guardando={ejemplo.guardando ?? false}
              mensaje={ejemplo.mensaje}
              conResponsable={false}
              yoId={7}
              alAlternar={(marcar) => poner(i, (actual) => (marcar ? completado(actual) : { ...actual, situacion: "pendiente", completada_hora: null }))}
              alReabrir={() => poner(i, (actual) => ({ ...actual, situacion: "pendiente", motivo: null }))}
              alMarcarSubtarea={(id, hecha) => poner(i, (actual) => ({ ...actual, subtareas: actual.subtareas.map((s) => (s.id === id ? { ...s, hecha } : s)) }))}
              alComentar={nada}
              alPosponer={nada}
              alOmitir={nada}
              alDeshacerPosponer={nada}
            />
          ))}
        </ul>
      </div>
    </Pieza>
  );
}
