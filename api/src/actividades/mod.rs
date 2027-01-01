//! Actividades (series y ocurrencias): validación de la entrada de sus rutas, conversión de
//! las filas de D1 a los tipos del motor de recurrencia y forma de sus respuestas.
//!
//! Puro y probado en nativo: los manejadores (wasm32) solo leen, validan, autorizan,
//! consultan, llaman a esto, escriben y responden.

pub mod a_cargo;
pub mod alcance;
pub mod avisos;
pub mod calendario;
pub mod cuerpo;
pub mod cuerpo_ocurrencia;
pub mod cumplimiento;
pub mod decision;
pub mod detalle;
pub mod edicion;
pub mod estadisticas;
pub mod filas;
pub mod filtros;
pub mod libro;
pub mod pertenencia;
pub mod seguimiento;
pub mod vista;

pub use a_cargo::{
    ACargo, ACargoPedido, RESPONSABLES_MAXIMOS, ResponsableSerie, a_cargo_de, a_cargo_del_cuerpo,
};
pub use alcance::{Alcance, DIAS_MAXIMOS_CALENDARIO, alcance_pedido, rango};
pub use avisos::{
    ATENCION_MAXIMA, AusenciaSemana, AvisoActividad, LineaAtencion, LineaAtrasada, LineaHoy,
    LineaPersona, MotivoAtencion, ResumenDia, SemanalEquipo, ausencias_de_la_semana, repeticion,
    resumen_dia, semana_de_las_ausencias, semanal_equipo,
};
pub use calendario::{Calendario, armar_calendario};
pub use cuerpo::{
    FechaMovible, FechaSaltada, NuevaSerie, PRIORIDADES, SUBTAREAS_MAXIMAS, VistaPrevia,
    categoria_del_equipo, cuantas_caben, fecha_estricta, nueva_serie, pedido_agregar_subtareas,
    pedido_orden, pedido_titulo_subtarea, proximas_movibles, serie_de_vista_previa, vista_previa,
};
pub use cuerpo_ocurrencia::{
    Accion, COMENTARIO_MAXIMO, MOTIVO_MAXIMO, PedidoOcurrencia, PedidoSubtarea, pedido_ocurrencia,
    pedido_subtarea,
};
pub use decision::{Cambio, Campo, DIAS_MAXIMOS_POSPONER, cambio, decidir, decidir_subtarea};
pub use detalle::{
    CargaDetalle, Detalle, FilaHistorial, HISTORIAL_MAXIMO, Lector, SALTOS_MAXIMOS_ORIGEN,
    armar_detalle,
};
pub use edicion::{
    CierrePausa, EdicionSerie, Eliminacion, NuevaPausa, PedidoCorte, SerieCortada, SubtareaEditada,
    cerrar_pausa, cierre_de_pausa, definitivo, edicion_serie, fin_al_terminar, nueva_pausa,
    pedido_corte, planear_corte, planear_eliminacion, plazo_editado, serie_con_subtareas,
    subtareas_de_la_serie,
};
pub use estadisticas::{
    DIAS_RACHA_MAXIMOS, Estadisticas, Grupo, PersonaPeriodos, RACHAS_MAXIMAS, Racha, Resumen,
    Tramo, estadisticas, personas_del_alcance,
};
pub use filas::{
    FilaHecha, FilaOcurrencia, FilaPausa, FilaPertenencia, FilaResponsable, FilaSerie,
    FilaSubtarea, Resuelta, llenar_a_cargo, llenar_resueltas, toca_de,
};
pub use filtros::{
    DIAS_MAXIMOS_SEGUIMIENTO, FiltroCategoria, FiltroEstado, Filtros, TEXTO_BUSQUEDA_MAXIMO,
    filtros, normalizar,
};
pub use libro::{libro, nombre_archivo};
pub use pertenencia::{
    Periodo, contiene, pausas_fuera, periodos_de, recortar, solo_equipos_actuales, solo_las_que_ve,
};
pub use seguimiento::{
    Busqueda, EncabezadoReporte, FILAS_MAXIMAS_BUSQUEDA, FILAS_MAXIMAS_REPORTE, FilaSeguimiento,
    Reporte, armar_reporte, buscar, detalle_exportacion, filas_de, filtros_del_encabezado,
    marcar_cubiertas_por,
};
pub use vista::{
    Cargado, CategoriaItem, Hoy, Item, SituacionItem, SubtareaItem, armar_hoy, desde_ventana,
    item_de, ordenar_atrasadas, ordenar_del_dia, situacion_item,
};

/// Cuántas fechas devuelve la vista previa de una regla.
pub const FECHAS_VISTA_PREVIA: usize = 5;
/// Prioridad de una serie nueva cuando no se indica.
pub const PRIORIDAD_POR_DEFECTO: &str = "media";

#[cfg(test)]
mod pruebas_avisos;
#[cfg(test)]
mod pruebas_calendario;
#[cfg(test)]
mod pruebas_cuerpo;
#[cfg(test)]
mod pruebas_cuerpo_ocurrencia;
#[cfg(test)]
mod pruebas_cumplimiento;
#[cfg(test)]
mod pruebas_decision;
#[cfg(test)]
mod pruebas_detalle;
#[cfg(test)]
mod pruebas_edicion;
#[cfg(test)]
mod pruebas_estadisticas;
#[cfg(test)]
mod pruebas_festivos;
#[cfg(test)]
mod pruebas_libro;
#[cfg(test)]
mod pruebas_seguimiento;
#[cfg(test)]
pub(crate) mod pruebas_vista;
