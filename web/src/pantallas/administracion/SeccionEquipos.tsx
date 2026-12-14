import { type FormEvent, useRef, useState } from "react";
import { crearEquipo, type Equipo, renombrarEquipo } from "../../api/administracion";
import { aErrorApi } from "../../api/cliente";
import { Alerta } from "../../componentes/Alerta";
import { Boton } from "../../componentes/Boton";
import { Campo } from "../../componentes/Campo";
import { useErroresDeCampo } from "../../componentes/useErroresDeCampo";
import { useFoco } from "../../componentes/useFoco";
import type { Contexto } from "../Administracion";

/**
 * Guarda un nombre (alta o cambio) con errores junto al campo: 422 `nombre` en el campo
 * y lo demás (también un 403, cuya recarga de sesión hace el proveedor) como aviso. Devuelve
 * el equipo guardado o `null`.
 */
function useGuardarNombre(idAviso: string) {
  const errores = useErroresDeCampo<"nombre">(idAviso);
  const { refs, enfocar } = useFoco<"nombre" | "aviso">();
  const [enviando, setEnviando] = useState(false);
  const enVuelo = useRef(false);

  async function guardar(peticion: () => Promise<Equipo>): Promise<Equipo | null> {
    if (enVuelo.current) return null;
    enVuelo.current = true;
    setEnviando(true);
    try {
      return await peticion();
    } catch (causa) {
      const error = aErrorApi(causa);
      if (error.estado === 401) return null;
      if (error.estado === 422 && error.campo === "nombre") {
        errores.mostrarErrores({ nombre: error.mensaje });
        enfocar("nombre");
      } else {
        errores.mostrarAviso({ titulo: error.mensaje });
        enfocar("aviso");
      }
      return null;
    } finally {
      enVuelo.current = false;
      setEnviando(false);
    }
  }

  return { ...errores, refs, enviando, guardar };
}

interface Props extends Contexto {
  equipos: Equipo[];
  alAgregar(equipo: Equipo): void;
  alRenombrar(equipo: Equipo): void;
}

/**
 * Lista compacta de equipos con alta y cambio de nombre en línea (no se borran en esta fase).
 * "Cambiar nombre" va siempre en el renglón del nombre: un nombre largo se parte, el botón no baja.
 */
export function SeccionEquipos({ equipos, alAgregar, alRenombrar, ...contexto }: Props) {
  const [nombre, setNombre] = useState("");
  const alta = useGuardarNombre("equipo-nuevo-aviso");
  const [editando, setEditando] = useState<number | null>(null);
  const { refs, enfocar } = useFoco<string>();

  async function agregar(evento: FormEvent) {
    evento.preventDefault();
    const nuevo = await alta.guardar(() => crearEquipo(nombre.trim()));
    if (!nuevo) return;
    alAgregar(nuevo);
    setNombre("");
    contexto.anunciar(`Equipo «${nuevo.nombre}» creado.`);
  }

  function terminar(id: number, nuevo: Equipo | null) {
    if (nuevo) alRenombrar(nuevo);
    setEditando(null);
    enfocar(`cambiar-${id}`);
  }

  return (
    <section className="formulario__grupo admin__seccion" id="equipos" aria-labelledby="admin-equipos">
      <h2 className="formulario__titulo" id="admin-equipos">
        Equipos
      </h2>
      {equipos.length === 0 ? (
        <p className="admin__vacio">Aún no hay equipos</p>
      ) : (
        <ul className="lista">
          {equipos.map((equipo) =>
            editando === equipo.id ? (
              <RenombrarEquipo key={equipo.id} equipo={equipo} contexto={contexto} alTerminar={(nuevo) => terminar(equipo.id, nuevo)} />
            ) : (
              <li key={equipo.id} className="lista__fila equipo-fila">
                <span className="lista__nombre">{equipo.nombre}</span>
                <Boton variante="texto" ref={refs(`cambiar-${equipo.id}`)} aria-label={`Cambiar nombre de ${equipo.nombre}`} onClick={() => setEditando(equipo.id)}>
                  Cambiar nombre
                </Boton>
              </li>
            ),
          )}
        </ul>
      )}
      <form className="alta" noValidate aria-label="Nuevo equipo" onSubmit={agregar}>
        {alta.aviso && <Alerta id="equipo-nuevo-aviso" ref={alta.refs("aviso")} titulo={alta.aviso.titulo} />}
        <Campo
          id="equipo-nuevo"
          ref={alta.refs("nombre")}
          etiqueta="Nombre del equipo nuevo"
          value={nombre}
          maxLength={120}
          onChange={(e) => {
            setNombre(e.target.value);
            alta.alCambiar("nombre");
          }}
          {...alta.deCampo("nombre")}
        />
        <Boton type="submit" variante="secundario" ocupado={alta.enviando}>
          {alta.enviando ? "Agregando…" : "Agregar equipo"}
        </Boton>
      </form>
    </section>
  );
}

/** El cambio de nombre de un equipo, en su propia fila. `alTerminar(null)` si se cancela o no cambió. */
function RenombrarEquipo({ equipo, contexto, alTerminar }: { equipo: Equipo; contexto: Contexto; alTerminar(nuevo: Equipo | null): void }) {
  const [nombre, setNombre] = useState(equipo.nombre);
  const guardado = useGuardarNombre(`equipo-${equipo.id}-aviso`);

  async function enviar(evento: FormEvent) {
    evento.preventDefault();
    if (nombre.trim() === equipo.nombre) return alTerminar(null);
    const nuevo = await guardado.guardar(() => renombrarEquipo(equipo.id, nombre.trim()));
    if (!nuevo) return;
    contexto.anunciar(`Equipo «${equipo.nombre}» renombrado a «${nuevo.nombre}».`);
    alTerminar(nuevo);
  }

  return (
    <li className="lista__fila lista__fila--abierta">
      <form className="alta" noValidate aria-label={`Cambiar nombre de ${equipo.nombre}`} onSubmit={enviar}>
        {guardado.aviso && <Alerta id={`equipo-${equipo.id}-aviso`} ref={guardado.refs("aviso")} titulo={guardado.aviso.titulo} />}
        <Campo
          id={`equipo-${equipo.id}-nombre`}
          ref={guardado.refs("nombre")}
          etiqueta={`Nuevo nombre para ${equipo.nombre}`}
          value={nombre}
          maxLength={120}
          autoFocus
          onChange={(e) => {
            setNombre(e.target.value);
            guardado.alCambiar("nombre");
          }}
          {...guardado.deCampo("nombre")}
        />
        <div className="alta__acciones">
          <Boton type="submit" ocupado={guardado.enviando}>
            {guardado.enviando ? "Guardando…" : "Guardar nombre"}
          </Boton>
          <Boton variante="texto" disabled={guardado.enviando} onClick={() => alTerminar(null)}>
            Cancelar
          </Boton>
        </div>
      </form>
    </li>
  );
}
