//! Permisos: toda la autorización de la API se decide aquí, con funciones puras.

use crate::error::{ErrorApi, Resultado};

/// Rol de una cuenta (columna `usuarios.rol`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Rol {
    Admin,
    Jefe,
    Miembro,
}

impl Rol {
    /// Rol desde su texto en D1 (`admin`, `jefe`, `miembro`); `None` si no es ninguno.
    pub fn desde_texto(texto: &str) -> Option<Rol> {
        match texto {
            "admin" => Some(Rol::Admin),
            "jefe" => Some(Rol::Jefe),
            "miembro" => Some(Rol::Miembro),
            _ => None,
        }
    }

    /// Texto con el que se guarda en D1 y se envía en JSON.
    pub fn como_texto(self) -> &'static str {
        match self {
            Rol::Admin => "admin",
            Rol::Jefe => "jefe",
            Rol::Miembro => "miembro",
        }
    }
}

/// Quien hace la petición, ya autenticado.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Actor {
    pub id: i64,
    pub rol: Rol,
    pub equipo_id: Option<i64>,
}

/// Datos de una serie que importan para autorizar.
#[derive(Debug, Clone, PartialEq)]
pub struct DatosSerie {
    pub creador_id: i64,
    pub a_cargo: ACargoPermiso,
}

/// A cargo de una serie, para autorizar.
#[derive(Debug, Clone, PartialEq)]
pub enum ACargoPermiso {
    /// Sus responsables, cada uno con su equipo ACTUAL.
    Personas(Vec<Persona>),
    /// El equipo entero (`series.equipo_id`): sus miembros actuales.
    Equipo(i64),
}

/// Persona sobre la que se actúa (ver, asignar, exportar).
#[derive(Debug, Clone, PartialEq)]
pub struct Persona {
    pub id: i64,
    pub equipo_id: Option<i64>,
}

impl Persona {
    /// La persona que corresponde al actor.
    pub fn de(actor: &Actor) -> Persona {
        Persona {
            id: actor.id,
            equipo_id: actor.equipo_id,
        }
    }
}

/// Lo que alguien quiere hacer; presta los datos sobre los que actúa.
#[derive(Debug, Clone)]
pub enum Accion<'a> {
    CrearPropia,
    /// Editar o eliminar una serie.
    EditarSerie(&'a DatosSerie),
    /// Completar, posponer, omitir, comentar, subtareas.
    ResolverOcurrencia(&'a DatosSerie),
    /// Ver una serie (su detalle, sus ocurrencias).
    VerSerie(&'a DatosSerie),
    /// Asignar a una sola persona (también una lista de una).
    AsignarA(&'a Persona),
    /// Asignar a dos o más personas.
    AsignarVarios(&'a [Persona]),
    /// Asignar al equipo entero.
    AsignarEquipo(i64),
    /// Actividades y estadísticas de una persona.
    VerDe(&'a Persona),
    ExportarDe(&'a Persona),
    /// Categorías de un equipo (`None`: categoría sin equipo).
    GestionarCategoriasDe(Option<i64>),
    /// Equipos, cuentas y restablecer accesos.
    AdministrarCuentas,
    VerAuditoria,
    /// Ver juntas las actividades de un equipo (selector "equipo completo").
    VerEquipo(Option<i64>),
    /// Exportar las actividades de un equipo completo (misma regla que `VerEquipo`).
    ExportarEquipo(Option<i64>),
    /// Listar las categorías de un equipo para elegir una.
    VerCategoriasDe(Option<i64>),
    /// Borrado definitivo de una serie con historial.
    BorrarSerieDefinitivo,
    /// Registrar como aprobada, aprobar, rechazar, editar o cancelar la ausencia de una persona.
    DecidirAusencia {
        persona: &'a Persona,
        rol_persona: Rol,
    },
}

/// Mismo equipo: solo si ambos tienen equipo y es el mismo. Dos `None` nunca coinciden.
fn mismo_equipo(a: Option<i64>, b: Option<i64>) -> bool {
    matches!((a, b), (Some(x), Some(y)) if x == y)
}

/// ¿Alcanza el actor a esta persona? Uno mismo siempre; el jefe, a su equipo; el admin, a todos.
fn alcanza(actor: &Actor, persona: &Persona) -> bool {
    if actor.id == persona.id {
        return true;
    }
    match actor.rol {
        Rol::Admin => true,
        Rol::Jefe => mismo_equipo(actor.equipo_id, persona.equipo_id),
        Rol::Miembro => false,
    }
}

/// Decide si el actor puede hacer la acción. Total: nunca entra en pánico.
pub fn puede(actor: &Actor, accion: &Accion) -> bool {
    let es_admin = actor.rol == Rol::Admin;
    match (actor.rol, accion) {
        (_, Accion::CrearPropia) => true,
        // Lo propio siempre; lo que asignó a otros, solo mientras todos sigan en su equipo (o
        // mientras el equipo de la serie siga siendo el suyo).
        (_, Accion::EditarSerie(serie)) => {
            es_admin
                || (serie.creador_id == actor.id
                    && match &serie.a_cargo {
                        ACargoPermiso::Personas(personas) => personas.iter().all(|p| {
                            p.id == actor.id || mismo_equipo(actor.equipo_id, p.equipo_id)
                        }),
                        ACargoPermiso::Equipo(equipo) => {
                            mismo_equipo(actor.equipo_id, Some(*equipo))
                        }
                    })
        }
        // Cualquiera de sus responsables; en una de equipo, cualquier miembro actual.
        (_, Accion::ResolverOcurrencia(serie)) => {
            es_admin
                || match &serie.a_cargo {
                    ACargoPermiso::Personas(personas) => personas.iter().any(|p| p.id == actor.id),
                    ACargoPermiso::Equipo(equipo) => mismo_equipo(actor.equipo_id, Some(*equipo)),
                }
        }
        // Quien alcanza a alguno de sus responsables; en una de equipo, sus miembros actuales.
        (_, Accion::VerSerie(serie)) => {
            es_admin
                || match &serie.a_cargo {
                    ACargoPermiso::Personas(personas) => personas.iter().any(|p| alcanza(actor, p)),
                    ACargoPermiso::Equipo(equipo) => mismo_equipo(actor.equipo_id, Some(*equipo)),
                }
        }
        // Admin: si todos comparten un mismo equipo; jefe: si todos son de su equipo.
        (Rol::Admin, Accion::AsignarVarios(personas)) => match personas.first() {
            Some(primera) => {
                primera.equipo_id.is_some()
                    && personas.iter().all(|p| p.equipo_id == primera.equipo_id)
            }
            None => false,
        },
        (Rol::Jefe, Accion::AsignarVarios(personas)) => {
            !personas.is_empty()
                && personas
                    .iter()
                    .all(|p| mismo_equipo(actor.equipo_id, p.equipo_id))
        }
        (Rol::Miembro, Accion::AsignarVarios(_)) => false,
        (Rol::Admin, Accion::AsignarEquipo(_)) => true,
        (Rol::Jefe, Accion::AsignarEquipo(equipo)) => mismo_equipo(actor.equipo_id, Some(*equipo)),
        (Rol::Miembro, Accion::AsignarEquipo(_)) => false,
        (_, Accion::AsignarA(persona))
        | (_, Accion::VerDe(persona))
        | (_, Accion::ExportarDe(persona)) => alcanza(actor, persona),
        (Rol::Admin, Accion::GestionarCategoriasDe(_)) => true,
        (Rol::Jefe, Accion::GestionarCategoriasDe(equipo)) => {
            mismo_equipo(actor.equipo_id, *equipo)
        }
        (Rol::Miembro, Accion::GestionarCategoriasDe(_)) => false,
        (_, Accion::AdministrarCuentas) => es_admin,
        (_, Accion::VerAuditoria) => es_admin,
        // Admin: cualquier equipo indicado; jefe: el suyo; miembro: nunca.
        (Rol::Admin, Accion::VerEquipo(equipo) | Accion::ExportarEquipo(equipo)) => {
            equipo.is_some()
        }
        (Rol::Jefe, Accion::VerEquipo(equipo) | Accion::ExportarEquipo(equipo)) => {
            mismo_equipo(actor.equipo_id, *equipo)
        }
        (Rol::Miembro, Accion::VerEquipo(_) | Accion::ExportarEquipo(_)) => false,
        (Rol::Admin, Accion::VerCategoriasDe(_)) => true,
        (_, Accion::VerCategoriasDe(equipo)) => mismo_equipo(actor.equipo_id, *equipo),
        (_, Accion::BorrarSerieDefinitivo) => es_admin,
        // Nadie decide la suya. El jefe, solo la de los miembros de su equipo.
        (Rol::Admin, Accion::DecidirAusencia { persona, .. }) => persona.id != actor.id,
        (
            Rol::Jefe,
            Accion::DecidirAusencia {
                persona,
                rol_persona,
            },
        ) => {
            persona.id != actor.id
                && *rol_persona == Rol::Miembro
                && mismo_equipo(actor.equipo_id, persona.equipo_id)
        }
        (Rol::Miembro, Accion::DecidirAusencia { .. }) => false,
    }
}

/// ¿Puede resolver esta fecha? Si la cubre una suplente, solo ella (o el admin); si no, como
/// cualquier ocurrencia de la serie.
pub fn puede_resolver_fecha(actor: &Actor, serie: &DatosSerie, suplente: Option<i64>) -> bool {
    match suplente {
        Some(suplente) => actor.rol == Rol::Admin || actor.id == suplente,
        None => puede(actor, &Accion::ResolverOcurrencia(serie)),
    }
}

/// ¿Puede ver la serie? Además de la regla de `VerSerie`, quien es o fue suplente en ella.
pub fn puede_ver_serie(actor: &Actor, serie: &DatosSerie, es_o_fue_suplente: bool) -> bool {
    es_o_fue_suplente || puede(actor, &Accion::VerSerie(serie))
}

/// `Ok(())` si el actor puede; `Err(SinPermiso)` si no.
pub fn exigir(actor: &Actor, accion: &Accion) -> Resultado<()> {
    if puede(actor, accion) {
        Ok(())
    } else {
        Err(ErrorApi::SinPermiso)
    }
}

#[cfg(test)]
mod pruebas;
