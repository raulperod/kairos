import { type FormEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { ordenar, type Equipo } from "../../api/administracion";
import { type Categoria, categorias, type ColorCategoria, crearCategoria, editarCategoria, eliminarCategoria } from "../../api/categorias";
import { aErrorApi, type ErrorApi } from "../../api/cliente";
import { Alerta } from "../../componentes/Alerta";
import { useAvisoAccion } from "../../componentes/AvisoAccion";
import { Boton } from "../../componentes/Boton";
import { Campo, CampoSeleccion } from "../../componentes/Campo";
import { useConfirmacion } from "../../componentes/Dialogo";
import { Cargando, Fallo, motivoDelFallo, Vacio } from "../../componentes/EstadoVista";
import { Icono } from "../../componentes/Icono";
import { claseColor } from "../../componentes/Jinete";
import { Nota } from "../../componentes/Nota";
import { useErroresDeCampo } from "../../componentes/useErroresDeCampo";
import { useFoco } from "../../componentes/useFoco";
import { useSesion } from "../../sesion/ProveedorSesion";
import { type Sucio, useCancelar, useEnLinea, useMarcarSucio } from "./enLinea";

/** Máximo de categorías por equipo (lo fija la API). */
const MAXIMO = 30;

/** Los ocho colores, en el orden de la maqueta, con el nombre que se lee y se anuncia. */
const COLORES: { valor: ColorCategoria; nombre: string }[] = [
  { valor: "azul", nombre: "Azul" },
  { valor: "verde", nombre: "Verde" },
  { valor: "ocre", nombre: "Ocre" },
  { valor: "ladrillo", nombre: "Ladrillo" },
  { valor: "ciruela", nombre: "Ciruela" },
  { valor: "petroleo", nombre: "Petróleo" },
  { valor: "rosa", nombre: "Rosa" },
  { valor: "grafito", nombre: "Grafito" },
];
const NOMBRE_COLOR = Object.fromEntries(COLORES.map((c) => [c.valor, c.nombre])) as Record<ColorCategoria, string>;

type Carga = { estado: "cargando" } | { estado: "error"; error: ErrorApi } | { estado: "lista"; lista: Categoria[] };

interface Props {
  /** Los equipos entre los que elige el administrador; `null` para un jefe (solo el suyo). */
  equipos: Equipo[] | null;
  /** La lista ya está a la vista (o no la habrá): lo de abajo ya no se mueve. */
  alListar?(): void;
}

/** El equipo con el que arranca el administrador y su lista, si ya se pidió (`null` si falló). */
type Arranque = { equipoId: number; lista: Categoria[] | null };

/**
 * Busca el primer equipo (en el orden de la lista) que tiene categorías, pidiendo uno tras otro
 * hasta encontrarlo. Si ninguno tiene, arranca en el primero; si una petición falla, también
 * (y la lista de ese equipo la vuelve a pedir su sección, que muestra el error y "Reintentar").
 * Lo que ya se pidió se entrega, para no volver a pedirlo. Solo para el administrador.
 */
function useArranque(equipos: Equipo[] | null): Arranque | null {
  const [arranque, setArranque] = useState<Arranque | null>(null);

  useEffect(() => {
    if (equipos === null || equipos.length === 0 || arranque !== null) return;
    let vigente = true;
    void (async () => {
      let primera: Categoria[] | null = null;
      for (const equipo of equipos) {
        let lista: Categoria[];
        try {
          lista = await categorias(equipo.id);
        } catch (causa) {
          if (vigente && aErrorApi(causa).estado !== 401) setArranque({ equipoId: equipos[0].id, lista: primera });
          return;
        }
        if (!vigente) return;
        if (lista.length > 0) return setArranque({ equipoId: equipo.id, lista });
        primera ??= lista;
      }
      setArranque({ equipoId: equipos[0].id, lista: primera });
    })();
    return () => {
      vigente = false;
    };
  }, [equipos, arranque]);

  return arranque;
}

/**
 * Categorías: el jefe gestiona las de su equipo; el administrador elige el equipo y arranca en
 * el primero que tiene categorías (`useArranque`). Cada equipo se monta aparte (`key`), así
 * cambiar de equipo descarta formularios abiertos y la lista anterior sin que se mezclen.
 */
export function SeccionCategorias({ equipos, alListar }: Props) {
  const { aviso, mostrar: anunciar, cerrar } = useAvisoAccion();
  const enLinea = useEnLinea();
  const { yo } = useSesion();
  const [elegido, setElegido] = useState<number | null>(null);
  const arranque = useArranque(equipos);
  const esAdmin = equipos !== null;
  /** El administrador aún no sabe con qué equipo arrancar. */
  const buscando = esAdmin && equipos.length > 0 && elegido === null && arranque === null;

  let equipoId: number | null;
  let nombreEquipo: string;
  if (esAdmin) {
    const actual = equipos.find((e) => e.id === (elegido ?? arranque?.equipoId)) ?? equipos[0];
    equipoId = actual?.id ?? null;
    nombreEquipo = actual?.nombre ?? "";
  } else {
    equipoId = yo?.equipo_id ?? null;
    nombreEquipo = yo?.equipo_nombre ?? "tu equipo";
  }

  const sinEquipo = !buscando && equipoId === null;
  useEffect(() => {
    if (sinEquipo) alListar?.();
  }, [sinEquipo, alListar]);

  const titulo = esAdmin ? "Categorías" : `Categorías de ${nombreEquipo}`;
  const selector =
    esAdmin && equipoId !== null ? (
      <div className="admin__selector">
        <CampoSeleccion id="categorias-equipo" etiqueta="Equipo" value={equipoId} onChange={(e) => {
          const id = Number(e.target.value);
          enLinea.salir(() => {
            cerrar();
            setElegido(id);
          });
        }}>
          {equipos.map((e) => (
            <option key={e.id} value={e.id}>
              {e.nombre}
            </option>
          ))}
        </CampoSeleccion>
      </div>
    ) : null;

  return (
    <section className="formulario__grupo admin__seccion" id="categorias" aria-labelledby="admin-categorias">
      <h2 className="seccion__titulo" id="admin-categorias">
        {titulo}
      </h2>
      {aviso}
      {buscando ? (
        <Cargando texto="Cargando categorías…" />
      ) : equipoId === null ? (
        <Nota>
          {esAdmin
            ? "Aún no hay equipos. Crea un equipo primero para poder gestionar sus categorías."
            : "No tienes un equipo asignado, así que no hay categorías que gestionar. Pide a la administración que te asigne uno."}
        </Nota>
      ) : (
        <CategoriasDelEquipo
          key={equipoId}
          equipoId={equipoId}
          nombreEquipo={nombreEquipo}
          esAdmin={esAdmin}
          selector={selector}
          // Solo al arrancar: la lista que ya trajo la búsqueda. Al elegir otro equipo se vuelve a pedir.
          inicial={elegido === null && arranque?.equipoId === equipoId ? (arranque.lista ?? undefined) : undefined}
          anunciar={anunciar}
          alListar={alListar}
          sucio={enLinea.sucio}
          salir={enLinea.salir}
        />
      )}
      {enLinea.dialogo}
    </section>
  );
}

interface PropsEquipo {
  anunciar(mensaje: string): void;
  alListar?(): void;
  sucio: Sucio;
  salir(seguir: () => void): void;
  equipoId: number;
  /** Para decir de quién son las actividades que se quedan sin categoría al borrar una. */
  nombreEquipo: string;
  esAdmin: boolean;
  selector: ReactNode;
  /** La lista ya pedida (al arrancar el administrador): se muestra sin volver a pedirla. */
  inicial?: Categoria[];
}

function CategoriasDelEquipo({ equipoId, nombreEquipo, esAdmin, selector, inicial, anunciar, alListar, sucio, salir }: PropsEquipo) {
  const [carga, setCarga] = useState<Carga>(inicial ? { estado: "lista", lista: ordenar(inicial) } : { estado: "cargando" });
  /** Se fija al montar: si ya llegó la lista, no se pide al entrar (ni al repetir el efecto). */
  const precargada = useRef(inicial !== undefined);
  /** `"alta"`, el id de la categoría en edición, o nada. */
  const [abierto, setAbierto] = useState<"alta" | number | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const ultima = useRef(0);
  const enVuelo = useRef(false);
  const { refs, enfocar } = useFoco<string>();
  const { confirmar, dialogo } = useConfirmacion();

  const cargar = useCallback(async () => {
    const pedida = ++ultima.current;
    // Lo que se avise de la lista anterior (un fallo al eliminar) ya no aplica a la que llega.
    setAviso(null);
    setCarga({ estado: "cargando" });
    try {
      const lista = await categorias(equipoId);
      if (pedida === ultima.current) setCarga({ estado: "lista", lista: ordenar(lista) });
    } catch (causa) {
      const error = aErrorApi(causa);
      if (pedida !== ultima.current || error.estado === 401) return;
      setCarga({ estado: "error", error });
    }
  }, [equipoId]);

  useEffect(() => {
    if (!precargada.current) void cargar();
    return () => {
      ultima.current += 1;
    };
  }, [cargar]);

  const llego = carga.estado !== "cargando";
  useEffect(() => {
    if (llego) alListar?.();
  }, [llego, alListar]);

  const cambiar = (cambio: (lista: Categoria[]) => Categoria[]) => setCarga((actual) => (actual.estado === "lista" ? { estado: "lista", lista: ordenar(cambio(actual.lista)) } : actual));

  /** Otra persona ya la borró: se avisa y se vuelve a pedir la lista. */
  function yaNoExiste(nombre: string) {
    setAbierto(null);
    anunciar(`Otra persona ya había borrado la categoría «${nombre}». Se actualizó la lista.`);
    void cargar();
  }

  async function eliminar(categoria: Categoria) {
    const si = await confirmar({
      titulo: `¿Eliminar la categoría ${categoria.nombre}?`,
      texto: `Las actividades de ${nombreEquipo} que la usan quedarán sin categoría. No se borra ninguna actividad.`,
      confirmar: "Eliminar categoría",
    });
    if (!si || enVuelo.current) return;
    enVuelo.current = true;
    setAviso(null);
    try {
      await eliminarCategoria(categoria.id);
      cambiar((lista) => lista.filter((c) => c.id !== categoria.id));
      anunciar(`Categoría «${categoria.nombre}» eliminada.`);
      enfocar("nueva");
    } catch (causa) {
      const error = aErrorApi(causa);
      if (error.estado === 404) yaNoExiste(categoria.nombre);
      else if (error.estado !== 401) setAviso(motivoDelFallo(error));
    } finally {
      enVuelo.current = false;
    }
  }

  const lista = carga.estado === "lista" ? carga.lista : [];
  const lleno = lista.length >= MAXIMO;
  const contador = lleno
    ? `${lista.length} de ${MAXIMO} categorías. Es el máximo de un equipo. Elimina una para crear otra.`
    : `${lista.length} de ${MAXIMO} categorías. Al borrar una, sus actividades quedan sin categoría.`;

  return (
    <>
      <div className="admin__cabeza admin__cabeza--abajo">
        {selector}
        {carga.estado === "lista" && (
          <Boton variante="secundario" ref={refs("nueva")} disabled={lleno || abierto === "alta"} aria-describedby="categorias-contador" onClick={() => salir(() => setAbierto("alta"))}>
            <Icono nombre="mas" />
            Nueva categoría
          </Boton>
        )}
      </div>
      {carga.estado === "cargando" && (
        <Cargando texto="Cargando categorías…" />
      )}
      {carga.estado === "error" && (
        <Fallo plano titulo="No se pudieron cargar las categorías." error={carga.error} alReintentar={() => void cargar()} />
      )}
      {carga.estado === "lista" && (
        <>
          <p className="campo__ayuda" id="categorias-contador">
            {contador}
          </p>
          {aviso && <Alerta id="categorias-aviso" titulo={aviso} />}
          {abierto === "alta" && (
            <FormularioCategoria
              equipoId={equipoId}
              esAdmin={esAdmin}
              sucio={sucio}
              usados={lista.map((c) => c.color)}
              alGuardar={(nueva) => {
                cambiar((actual) => [...actual, nueva]);
                setAbierto(null);
                setAviso(null);
                anunciar(`Categoría «${nueva.nombre}» creada.`);
                enfocar("nueva");
              }}
              alCancelar={() => {
                setAbierto(null);
                enfocar("nueva");
              }}
            />
          )}
          {lista.length === 0 ? (
            <Vacio plano titulo="Este equipo aún no tiene categorías." />
          ) : (
            <ul className="lista">
              {lista.map((categoria) =>
                abierto === categoria.id ? (
                  <li key={categoria.id} className="lista__fila lista__fila--abierta">
                    <FormularioCategoria
                      categoria={categoria}
                      equipoId={equipoId}
                      esAdmin={esAdmin}
                      sucio={sucio}
                      alGuardar={(nueva) => {
                        cambiar((actual) => actual.map((c) => (c.id === nueva.id ? nueva : c)));
                        setAbierto(null);
                        setAviso(null);
                        anunciar(`Categoría «${nueva.nombre}» actualizada.`);
                        enfocar(`editar-${categoria.id}`);
                      }}
                      alCancelar={() => {
                        setAbierto(null);
                        enfocar(`editar-${categoria.id}`);
                      }}
                      alNoExiste={() => yaNoExiste(categoria.nombre)}
                    />
                  </li>
                ) : (
                  <li key={categoria.id} className="lista__fila">
                    <span className="cat-fila__datos">
                      <span className={`muestra-cat ${claseColor(categoria.color)}`} aria-hidden="true" />
                      <span className="cat-fila__nombre">{categoria.nombre}</span>
                      <span className="cat-fila__color">{NOMBRE_COLOR[categoria.color]}</span>
                    </span>
                    <span className="fila-acciones">
                      <Boton variante="texto" ref={refs(`editar-${categoria.id}`)} aria-label={`Editar la categoría ${categoria.nombre}`} onClick={() => salir(() => setAbierto(categoria.id))}>
                        Editar
                      </Boton>
                      <Boton variante="texto" aria-label={`Eliminar la categoría ${categoria.nombre}`} onClick={() => void eliminar(categoria)}>
                        Eliminar
                      </Boton>
                    </span>
                  </li>
                ),
              )}
            </ul>
          )}
        </>
      )}
      {dialogo}
    </>
  );
}

interface PropsFormulario {
  sucio: Sucio;
  /** Los colores que ya tiene el equipo: el alta arranca en el primero libre. */
  usados?: ColorCategoria[];
  /** La categoría que se edita; sin ella, es un alta. */
  categoria?: Categoria;
  equipoId: number;
  /** El administrador debe indicar el equipo al crear. */
  esAdmin: boolean;
  alGuardar(categoria: Categoria): void;
  alCancelar(): void;
  /** Al editar: la API respondió 404 (otra persona la borró). */
  alNoExiste?(): void;
}

/** Alta y edición: nombre y ocho colores con nombre. Errores 422 junto a su campo. */
function FormularioCategoria({ categoria, equipoId, esAdmin, alGuardar, alCancelar, alNoExiste, sucio, usados = [] }: PropsFormulario) {
  const base = `categoria-${categoria?.id ?? "nueva"}`;
  const [nombre, setNombre] = useState(categoria?.nombre ?? "");
  const [colorInicial] = useState<ColorCategoria>(() => categoria?.color ?? COLORES.find((c) => !usados.includes(c.valor))?.valor ?? "azul");
  const [color, setColor] = useState(colorInicial);
  useMarcarSucio(sucio, nombre !== (categoria?.nombre ?? "") || color !== colorInicial);
  const [enviando, setEnviando] = useState(false);
  const enVuelo = useRef(false);
  const errores = useErroresDeCampo<"nombre" | "color">(`${base}-aviso`);
  const { refs, enfocar } = useFoco<"nombre" | "color" | "aviso">();

  const salida = useCancelar(sucio, alCancelar, enviando);

  async function enviar(evento: FormEvent) {
    evento.preventDefault();
    if (enVuelo.current) return;
    const limpio = nombre.trim();
    if (!limpio) {
      errores.mostrarErrores({ nombre: "Escribe el nombre de la categoría." });
      enfocar("nombre");
      return;
    }
    let peticion: () => Promise<Categoria>;
    if (categoria) {
      const cambios: { nombre?: string; color?: ColorCategoria } = {};
      if (limpio !== categoria.nombre) cambios.nombre = limpio;
      if (color !== categoria.color) cambios.color = color;
      if (Object.keys(cambios).length === 0) return alCancelar();
      peticion = () => editarCategoria(categoria.id, cambios);
    } else {
      peticion = () => crearCategoria({ nombre: limpio, color, ...(esAdmin ? { equipo_id: equipoId } : {}) });
    }
    enVuelo.current = true;
    setEnviando(true);
    try {
      alGuardar(await peticion());
    } catch (causa) {
      const error = aErrorApi(causa);
      if (error.estado === 401) return;
      if (error.estado === 404 && categoria && alNoExiste) return alNoExiste();
      if (error.estado === 422 && (error.campo === "nombre" || error.campo === "color")) {
        errores.mostrarErrores({ [error.campo]: error.mensaje });
        enfocar(error.campo);
      } else {
        errores.mostrarAviso({ titulo: motivoDelFallo(error) });
        enfocar("aviso");
      }
    } finally {
      enVuelo.current = false;
      setEnviando(false);
    }
  }

  const errorColor = errores.errores.color;
  return (
    <>
    <form className="cuenta-formulario" noValidate aria-label={categoria ? `Editar la categoría ${categoria.nombre}` : "Nueva categoría"} onSubmit={enviar} onKeyDown={salida.alTeclear}>
      {errores.aviso && <Alerta id={`${base}-aviso`} ref={refs("aviso")} titulo={errores.aviso.titulo} />}
      <Campo
        id={`${base}-nombre`}
        ref={refs("nombre")}
        etiqueta="Nombre"
        value={nombre}
        maxLength={40}
        autoFocus
        autoComplete="off"
        onChange={(e) => {
          setNombre(e.target.value);
          errores.alCambiar("nombre");
        }}
        {...errores.deCampo("nombre")}
      />
      <fieldset className="colores" aria-describedby={errorColor ? `${base}-color-error` : undefined}>
        <legend className="campo__etiqueta">Color</legend>
        <div className="colores__lista">
          {COLORES.map((c) => (
            <label key={c.valor} className="color">
              <input
                type="radio"
                name={`${base}-color`}
                value={c.valor}
                checked={color === c.valor}
                ref={color === c.valor ? refs("color") : undefined}
                onChange={() => {
                  setColor(c.valor);
                  errores.alCambiar("color");
                }}
              />
              <span className={`muestra-cat ${claseColor(c.valor)}`} aria-hidden="true" />
              {c.nombre}
              <Icono nombre="check" chico />
            </label>
          ))}
        </div>
        {errorColor && (
          <p className="campo__error" id={`${base}-color-error`} role="alert">
            <Icono nombre="alerta" chico />
            {errorColor}
          </p>
        )}
      </fieldset>
      <div className="formulario__acciones">
        <Boton type="submit" ocupado={enviando}>
          {enviando ? "Guardando…" : "Guardar"}
        </Boton>
        <Boton variante="texto" disabled={enviando} onClick={salida.cancelar}>
          Cancelar
        </Boton>
      </div>
    </form>
    {salida.dialogo}
    </>
  );
}
