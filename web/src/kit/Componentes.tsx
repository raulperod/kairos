import { useState } from "react";
import { Alerta } from "../componentes/Alerta";
import { AvisoAccion, useAvisoAccion } from "../componentes/AvisoAccion";
import { Boton } from "../componentes/Boton";
import { BotonIcono } from "../componentes/BotonIcono";
import { Campo, CampoArea, CampoSeleccion } from "../componentes/Campo";
import { Casilla } from "../componentes/Casilla";
import { useConfirmacion } from "../componentes/Dialogo";
import { DialogoDescartar } from "../componentes/DialogoDescartar";
import { Cargando, Fallo, Vacio } from "../componentes/EstadoVista";
import { Giro } from "../componentes/Giro";
import { type EstadoGlifo, Glifo } from "../componentes/Glifo";
import { Icono } from "../componentes/Icono";
import { Interruptor } from "../componentes/Interruptor";
import { InterruptorTema } from "../componentes/InterruptorTema";
import { claseColor, DatoCategoria } from "../componentes/Jinete";
import { Nota } from "../componentes/Nota";
import { COLORES_CATEGORIA, ERROR_RED, nada } from "./datos";
import { Filas } from "./Filas";
import { Estado, Pieza, Seccion } from "./Pieza";

const VARIANTES = ["primario", "secundario", "texto"] as const;
const GLIFOS: [EstadoGlifo, string][] = [
  ["hecha", "Hecha"],
  ["pendiente", "Pendiente"],
  ["atrasada", "Atrasada"],
  ["sin-resolver", "Sin resolver"],
  ["omitida", "Omitida"],
];

export function Componentes() {
  const { confirmar, dialogo } = useConfirmacion();
  const { aviso, mostrar, cerrar } = useAvisoAccion();
  const [descartando, setDescartando] = useState(false);
  const [respuesta, setRespuesta] = useState("");

  return (
    <Seccion id="componentes" titulo="Componentes">
      <Pieza
        nombre="Boton"
        cuando="Toda acción. Primario: la principal de la vista o del formulario; secundario: las demás; texto: las de una fila y «Cancelar». Mientras trabaja, «ocupado» (conserva el foco), no «disabled». Si navega, un Link con las clases boton."
        importar={'import { Boton } from "../componentes/Boton";'}
      >
        {VARIANTES.map((variante) => (
          <Estado key={variante} rotulo={variante} ancho>
            <span className="kit-muestras">
              <Boton variante={variante}>Guardar</Boton>
              <Boton variante={variante}>
                <Icono nombre="mas" />
                Con icono
              </Boton>
              <Boton variante={variante} ocupado>
                Guardando…
              </Boton>
              <Boton variante={variante} disabled>
                Deshabilitado
              </Boton>
            </span>
          </Estado>
        ))}
        <Estado rotulo="ancho (acceso)" ancho>
          <Boton ancho>Entrar</Boton>
        </Estado>
      </Pieza>

      <Pieza nombre="BotonIcono" cuando="Una acción que se entiende por su icono (cerrar, quitar, subir, «⋯»). «nombre» es obligatorio: es su nombre accesible." importar={'import { BotonIcono } from "../componentes/BotonIcono";'}>
        <Estado rotulo="normal">
          <BotonIcono icono="quitar" nombre="Cerrar" />
        </Estado>
        <Estado rotulo="acciones">
          <BotonIcono icono="masAcciones" nombre="Acciones" />
        </Estado>
        <Estado rotulo="deshabilitado">
          <BotonIcono icono="subir" nombre="Subir" disabled />
        </Estado>
      </Pieza>

      <Pieza
        nombre="Campo, CampoArea, CampoSeleccion"
        cuando="Toda entrada: etiqueta visible arriba, ayuda abajo y el error del campo debajo, con icono y palabra."
        importar={'import { Campo, CampoArea, CampoSeleccion } from "../componentes/Campo";'}
      >
        <Estado rotulo="con ayuda">
          <Campo id="kit-ayuda" etiqueta="Título" ayuda="Lo verá tu jefe de equipo." />
        </Estado>
        <Estado rotulo="requerido">
          <Campo id="kit-requerido" etiqueta="Nombre" required />
        </Estado>
        <Estado rotulo="con error">
          <Campo id="kit-error" etiqueta="Correo" type="email" defaultValue="ana@" error="Escribe un correo completo." />
        </Estado>
        <Estado rotulo="deshabilitado">
          <Campo id="kit-apagado" etiqueta="Correo" defaultValue="ana@example.com" disabled />
        </Estado>
        <Estado rotulo="con sufijo">
          <Campo id="kit-sufijo" etiqueta="Plazo" type="number" defaultValue={1} sufijo="días" />
        </Estado>
        <Estado rotulo="contraseña mostrable">
          <Campo id="kit-clave" etiqueta="Contraseña" type="password" mostrable />
        </Estado>
        <Estado rotulo="código">
          <Campo id="kit-codigo" etiqueta="Código de verificación" codigo inputMode="numeric" maxLength={6} />
        </Estado>
        <Estado rotulo="área">
          <CampoArea id="kit-area" etiqueta="Comentario" rows={3} />
        </Estado>
        <Estado rotulo="selección con error">
          <CampoSeleccion id="kit-seleccion" etiqueta="Equipo" error="Elige un equipo.">
            <option>Sin equipo</option>
            <option>Equipo Soporte</option>
          </CampoSeleccion>
        </Estado>
      </Pieza>

      <Pieza
        nombre="Casilla"
        cuando="Marcar algo hecho o elegir una opción que se guarda con el formulario. Para encender algo al momento, el Interruptor."
        importar={'import { Casilla } from "../componentes/Casilla";'}
      >
        <Estado rotulo="sin marcar">
          <Casilla aria-label="Sin marcar" />
        </Estado>
        <Estado rotulo="marcada">
          <Casilla aria-label="Marcada" defaultChecked />
        </Estado>
        <Estado rotulo="deshabilitada">
          <Casilla aria-label="Deshabilitada" defaultChecked disabled />
        </Estado>
      </Pieza>

      <Pieza nombre="Interruptor" cuando="Encender o apagar algo que se guarda al momento, sin botón." importar={'import { Interruptor } from "../componentes/Interruptor";'}>
        <Estado rotulo="apagado">
          <Interruptor id="kit-int-1" nombre="Apagado" />
        </Estado>
        <Estado rotulo="encendido">
          <Interruptor id="kit-int-2" nombre="Encendido" defaultChecked />
        </Estado>
        <Estado rotulo="deshabilitado">
          <Interruptor id="kit-int-3" nombre="Deshabilitado" disabled />
        </Estado>
      </Pieza>

      <Pieza nombre="Glifo" cuando="El estado de una fecha donde no cabe la palabra (Mes, historial). Siempre junto a la palabra o a un nombre que la dice." importar={'import { Glifo } from "../componentes/Glifo";'}>
        {GLIFOS.map(([estado, palabra]) => (
          <Estado key={estado} rotulo={palabra}>
            <Glifo estado={estado} />
          </Estado>
        ))}
      </Pieza>

      <Pieza nombre="Jinete y categoría" cuando="El color de una categoría: jinete en el canto de la fila y su nombre en los datos. Nunca el color solo." importar={'import { claseColor, DatoCategoria, Jinete } from "../componentes/Jinete";'}>
        {COLORES_CATEGORIA.map((color, i) => (
          <Estado key={color} rotulo={color}>
            <ul className={`tira__datos ${claseColor(color)}`}>
              <DatoCategoria categoria={{ id: i, nombre: "Categoría", color }} />
            </ul>
          </Estado>
        ))}
      </Pieza>

      <Pieza nombre="Nota" cuando="Informa sin alarmar (aviso de datos sensibles, un resultado junto a lo que se hizo, con icono de palomita)." importar={'import { Nota } from "../componentes/Nota";'}>
        <Estado rotulo="información" ancho>
          <Nota>Al cambiarla se cierran tus otras sesiones.</Nota>
        </Estado>
        <Estado rotulo="hecho" ancho>
          <Nota icono="check">Tu contraseña se cambió.</Nota>
        </Estado>
      </Pieza>

      <Pieza
        nombre="Alerta"
        cuando="Falló un formulario o una acción de la pantalla. El error de un campo va en el campo; el de una acción junto a ella, con .error-en-linea."
        importar={'import { Alerta } from "../componentes/Alerta";'}
      >
        <Estado rotulo="con texto" ancho>
          <Alerta id="kit-alerta" titulo="No se pudo entrar." texto="Revisa tu correo y tu contraseña." anunciar={false} />
        </Estado>
        <Estado rotulo="con salida" ancho>
          <Alerta id="kit-alerta-salida" titulo="Alguien más cambió este registro." anunciar={false}>
            <Boton variante="secundario">
              <Icono nombre="reintentar" />
              Volver a cargar
            </Boton>
          </Alerta>
        </Estado>
        <Estado rotulo=".error-en-linea" ancho>
          <p className="error-en-linea">
            <Icono nombre="alerta" chico />
            No se pudo generar el PDF. Inténtalo de nuevo.
          </p>
        </Estado>
      </Pieza>

      <Pieza
        nombre="AvisoAccion"
        cuando="Lo que acaba de pasar en una lista, a la vista y sin autocierre; hasta dos acciones (Deshacer, Ver). Uno por pantalla o sección, con useAvisoAccion."
        importar={'import { AvisoAccion, useAvisoAccion } from "../componentes/AvisoAccion";'}
      >
        <Estado rotulo="con Deshacer y Ver" ancho>
          <AvisoAccion texto="Pospuesta para el jue 12 nov." acciones={[{ texto: "Deshacer", alActivar: nada }, { texto: "Ver", alActivar: nada }]} alCerrar={nada} />
        </Estado>
        <Estado rotulo="pruébalo" ancho>
          <Boton variante="secundario" onClick={() => mostrar("Guardaste la categoría «Redes».", [{ texto: "Deshacer", alActivar: cerrar }])}>
            Mostrar un aviso
          </Boton>
          {aviso}
        </Estado>
      </Pieza>

      <Pieza
        nombre="Fallo"
        cuando="No se pudo cargar algo: título, motivo y «Reintentar». «plano» dentro de una hoja o charola."
        importar={'import { Fallo } from "../componentes/EstadoVista";'}
      >
        <Estado rotulo="normal" ancho>
          <Fallo titulo="No se pudo cargar tu lista." error={ERROR_RED} alReintentar={nada} />
        </Estado>
        <Estado rotulo="plano" ancho>
          <Fallo plano titulo="No se pudieron cargar las categorías." error={ERROR_RED} alReintentar={nada} />
        </Estado>
        <Estado rotulo="con texto y otra salida" ancho>
          <Fallo titulo="Algo falló al mostrar la página." texto="Recarga para intentarlo de nuevo." textoAccion="Recargar" alReintentar={nada} />
        </Estado>
      </Pieza>

      <Pieza nombre="Vacio" cuando="No hay nada que mostrar: se dice, y si se puede se ofrece qué hacer. «plano» dentro de una charola o sección." importar={'import { Vacio } from "../componentes/EstadoVista";'}>
        <Estado rotulo="con acción" ancho>
          <Vacio titulo="No tienes actividades para hoy" texto="Lo que te asignen o captures para esta fecha aparecerá aquí." accion={<Boton variante="secundario">Nueva actividad</Boton>} />
        </Estado>
        <Estado rotulo="sin acción, plano" ancho>
          <Vacio plano titulo="Aún no hay equipos." />
        </Estado>
      </Pieza>

      <Pieza nombre="Cargando y Giro" cuando="Cargando: una parte de la pantalla (no se ve si tarda menos de --espera-lenta). Giro: decorativo, junto al texto que dice qué pasa." importar={'import { Cargando } from "../componentes/EstadoVista";\nimport { Giro } from "../componentes/Giro";'}>
        <Estado rotulo="Cargando" ancho>
          <Cargando texto="Cargando categorías…" />
        </Estado>
        <Estado rotulo="Giro">
          <Giro />
        </Estado>
        <Estado rotulo="chico">
          <Giro tamano="chico" />
        </Estado>
      </Pieza>

      <Pieza
        nombre="Dialogo y DialogoDescartar"
        cuando="Confirmar algo delicado (useConfirmacion). DialogoDescartar antes de perder lo escrito sin guardar: el foco empieza en el botón que se queda."
        importar={'import { useConfirmacion } from "../componentes/Dialogo";\nimport { DialogoDescartar } from "../componentes/DialogoDescartar";'}
      >
        <Estado rotulo="confirmación">
          <Boton
            variante="secundario"
            onClick={() => void confirmar({ titulo: "¿Revocar el acceso?", texto: "La app dejará de ver tus pendientes.", confirmar: "Revocar" }).then((si) => setRespuesta(si ? "Confirmaste." : "Cancelaste."))}
          >
            Abrir confirmación
          </Boton>
        </Estado>
        <Estado rotulo="descartar">
          <Boton variante="secundario" onClick={() => setDescartando(true)}>
            Abrir «¿Salir sin guardar?»
          </Boton>
        </Estado>
        <p className="kit-rotulo" role="status">
          {respuesta}
        </p>
        {dialogo}
        {descartando && (
          <DialogoDescartar
            titulo="¿Salir sin guardar?"
            texto="Se perderá lo que escribiste."
            quedarse="Seguir aquí"
            descartar="Salir sin guardar"
            alQuedarse={() => setDescartando(false)}
            alDescartar={() => setDescartando(false)}
          />
        )}
      </Pieza>

      <Pieza nombre="InterruptorTema" cuando="Botón en las barras; «conOpciones» (con palabras) en Mi cuenta." importar={'import { InterruptorTema } from "../componentes/InterruptorTema";'}>
        <Estado rotulo="botón">
          <InterruptorTema />
        </Estado>
        <Estado rotulo="con opciones">
          <InterruptorTema conOpciones />
        </Estado>
      </Pieza>

      <Pieza nombre="Separador con pestaña y hoja" cuando="El separador agrupa filas en una charola (Hoy, detalle); la hoja es una pantalla de formulario o de ajustes. Son clases, no componentes.">
        <div className="separador kit-marco">
          <div className="separador__cabeza">
            <p className="separador__pestana">Hoy</p>
            <span className="separador__cuenta">2</span>
          </div>
          <div className="charola">
            <Vacio plano titulo="Contenido de la charola" />
          </div>
        </div>
        <div className="separador separador--atrasadas kit-marco">
          <div className="separador__cabeza">
            <p className="separador__pestana">Atrasadas</p>
            <span className="separador__cuenta">1</span>
          </div>
          <div className="charola">
            <Vacio plano titulo="Solo lo que Hoy todavía pide" />
          </div>
        </div>
        <div className="hoja">
          <p className="separador__pestana">Mi cuenta</p>
          <div className="hoja__tarjeta">
            <p className="seccion__titulo">.seccion__titulo</p>
            <p className="seccion__subtitulo">.seccion__subtitulo</p>
          </div>
        </div>
      </Pieza>

      <Filas />
    </Seccion>
  );
}
