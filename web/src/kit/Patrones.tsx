import { useState } from "react";
import type { Cuenta } from "../api/administracion";
import { Boton } from "../componentes/Boton";
import { Campo, CampoArea } from "../componentes/Campo";
import { Cargando, Fallo, Vacio } from "../componentes/EstadoVista";
import { Icono } from "../componentes/Icono";
import { Nota } from "../componentes/Nota";
import { FilaCuenta } from "../pantallas/administracion/FilaCuenta";
import { ERROR_RED, nada } from "./datos";
import { Pieza, Seccion } from "./Pieza";

const CUENTA: Cuenta = {
  id: 7,
  nombre: "Ana López",
  correo: "ana@example.com",
  rol: "miembro",
  equipo_id: 1,
  activo: true,
  totp_activo: true,
  debe_cambiar_contrasena: false,
  bloqueado: false,
  creado_en: "2026-11-10T19:00:00Z",
};
const CUENTAS: Cuenta[] = [CUENTA, { ...CUENTA, id: 8, nombre: "Diego Robles", correo: "diego@example.com", rol: "jefe", totp_activo: false }];

const ESTADOS = ["cargando", "fallo", "vacio", "contenido"] as const;
const NOMBRES = { cargando: "Cargando", fallo: "Fallo", vacio: "Vacío", contenido: "Contenido" };

export function Patrones() {
  const [estado, setEstado] = useState<(typeof ESTADOS)[number]>("cargando");
  return (
    <Seccion id="patrones" titulo="Patrones">
      <Pieza nombre="Formulario de página" cuando="Capturar o editar en su propia pantalla. La barra: la principal primero y «Cancelar» al otro extremo; en celular se pega sobre la navegación.">
        <div className="hoja">
          <p className="separador__pestana">Nueva actividad</p>
          <form className="hoja__tarjeta" noValidate onSubmit={(e) => e.preventDefault()}>
            <Campo id="kit-pagina-titulo" etiqueta="Título" />
            <CampoArea id="kit-pagina-descripcion" etiqueta="Descripción" rows={2} />
            <div className="formulario__acciones">
              <Boton type="submit">Guardar</Boton>
              <Boton variante="texto" className="formulario__cancelar">
                Cancelar
              </Boton>
            </div>
          </form>
        </div>
      </Pieza>

      <Pieza nombre="Formulario en línea" cuando="Alta o cambio corto dentro de una lista. Uno abierto por sección; Escape cancela y, con cambios, pregunta. Su barra no se pega.">
        <form className="alta kit-marco" noValidate onSubmit={(e) => e.preventDefault()}>
          <Campo id="kit-linea-nombre" etiqueta="Nombre del equipo" />
          <div className="alta__acciones">
            <Boton type="submit">Guardar</Boton>
            <Boton variante="texto">Cancelar</Boton>
          </div>
        </form>
      </Pieza>

      <Pieza nombre="Lista de filas con acciones" cuando="Cosas que se administran (cuentas, equipos, categorías, apps): .lista y .lista__fila, con Boton de texto o secundario a la derecha (.fila-acciones si son varias).">
        <ul className="lista kit-marco">
          {CUENTAS.map((cuenta) => (
            <FilaCuenta key={cuenta.id} cuenta={cuenta} propia={cuenta.id === 7} refEditar={null} alEditar={nada} />
          ))}
          <li className="lista__fila">
            <span className="lista__nombre">Equipo Soporte</span>
            <span className="fila-acciones">
              <Boton variante="texto">Editar</Boton>
              <Boton variante="texto">Eliminar</Boton>
            </span>
          </li>
        </ul>
      </Pieza>

      <Pieza nombre="Estados de pantalla" cuando="Todo lo que se pide al servidor tiene los cuatro: cargando, fallo, vacío y contenido. Hoy, el calendario, el detalle y Seguimiento usan esqueleto con su forma en lugar de Cargando.">
        <div className="kit-muestras kit-estado--ancho" role="group" aria-label="Estado a mostrar">
          {ESTADOS.map((e) => (
            <Boton key={e} variante="secundario" aria-pressed={estado === e} onClick={() => setEstado(e)}>
              {NOMBRES[e]}
            </Boton>
          ))}
        </div>
        <div className="kit-marco">
          {estado === "cargando" && <Cargando texto="Cargando categorías…" />}
          {estado === "fallo" && <Fallo titulo="No se pudieron cargar las categorías." error={ERROR_RED} alReintentar={() => setEstado("cargando")} />}
          {estado === "vacio" && (
            <Vacio
              titulo="Este equipo aún no tiene categorías."
              accion={
                <Boton variante="secundario">
                  <Icono nombre="mas" />
                  Nueva categoría
                </Boton>
              }
            />
          )}
          {estado === "contenido" && <Nota>Aquí va el contenido.</Nota>}
        </div>
      </Pieza>
    </Seccion>
  );
}
