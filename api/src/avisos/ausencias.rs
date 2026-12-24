//! Avisos de ausencias, leídos de la bitácora (`ausencia.*`) en la misma ventana que las
//! asignaciones: la solicitud a quien la decide, la decisión a la persona y la suplencia a
//! cada suplente. Lo que no se entiende se ignora.

use super::asignaciones::EntradaBitacoraSerie;
use crate::ausencias::filas::{EstadoAusencia, Tramo};
use crate::permisos::Rol;
use chrono::NaiveDate;
use serde_json::Value;
use std::collections::BTreeMap;

/// Un aviso de ausencia; `auditoria_id` es la entrada de la bitácora que lo produjo (con ella
/// se reclama en `avisos_enviados`, como una asignación).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AvisoAusencia {
    /// Alguien pidió una ausencia: a los jefes de su equipo, o a la administración.
    Solicitud {
        auditoria_id: i64,
        ausencia_id: i64,
        usuario_id: i64,
    },
    /// Se aprobó o rechazó su solicitud: a la persona.
    Decision {
        auditoria_id: i64,
        ausencia_id: i64,
        usuario_id: i64,
        aprobada: bool,
    },
    /// Al aprobar, registrar o cambiar suplencias: a cada suplente, con cuántas actividades
    /// cubrirá.
    Suplencia {
        auditoria_id: i64,
        ausencia_id: i64,
        suplente_id: i64,
        actividades: u32,
    },
}

impl AvisoAusencia {
    pub fn auditoria_id(&self) -> i64 {
        match self {
            AvisoAusencia::Solicitud { auditoria_id, .. }
            | AvisoAusencia::Decision { auditoria_id, .. }
            | AvisoAusencia::Suplencia { auditoria_id, .. } => *auditoria_id,
        }
    }

    pub fn ausencia_id(&self) -> i64 {
        match self {
            AvisoAusencia::Solicitud { ausencia_id, .. }
            | AvisoAusencia::Decision { ausencia_id, .. }
            | AvisoAusencia::Suplencia { ausencia_id, .. } => *ausencia_id,
        }
    }

    /// La clave del reclamo en `avisos_enviados` (con el tipo de las asignaciones): una por
    /// entrada de la bitácora y persona.
    pub fn clave(&self) -> String {
        format!("ausencia-{}", self.auditoria_id())
    }
}

/// Los avisos de estas entradas: `ausencia.solicitar` da una solicitud; `ausencia.aprobar`, la
/// decisión y las suplencias; `ausencia.registrar` (aprobada al momento) y `ausencia.editar`
/// con suplencias en el detalle, solo las suplencias; `ausencia.rechazar`, la decisión. Nunca
/// a quien hizo la acción. Las demás acciones no avisan.
pub fn avisos_de_ausencia(entradas: &[EntradaBitacoraSerie]) -> Vec<AvisoAusencia> {
    entradas.iter().flat_map(de_la_entrada).collect()
}

fn de_la_entrada(e: &EntradaBitacoraSerie) -> Vec<AvisoAusencia> {
    let (Some(actor), Some(ausencia_id)) = (e.usuario_id, e.entidad_id) else {
        return Vec::new();
    };
    let Ok(detalle) = serde_json::from_str::<Value>(&e.detalle) else {
        return Vec::new();
    };
    let Some(usuario_id) = detalle.get("usuario_id").and_then(Value::as_i64) else {
        return Vec::new();
    };
    let decision = |aprobada| AvisoAusencia::Decision {
        auditoria_id: e.id,
        ausencia_id,
        usuario_id,
        aprobada,
    };
    let mut avisos = match e.accion.as_str() {
        "ausencia.solicitar" => vec![AvisoAusencia::Solicitud {
            auditoria_id: e.id,
            ausencia_id,
            usuario_id,
        }],
        "ausencia.aprobar" => {
            let mut v = vec![decision(true)];
            v.extend(suplencias(e.id, ausencia_id, &detalle));
            v
        }
        "ausencia.rechazar" => vec![decision(false)],
        "ausencia.registrar" | "ausencia.editar" => suplencias(e.id, ausencia_id, &detalle),
        _ => Vec::new(),
    };
    avisos.retain(|a| match a {
        AvisoAusencia::Solicitud { .. } => true,
        AvisoAusencia::Decision { usuario_id, .. } => *usuario_id != actor,
        AvisoAusencia::Suplencia { suplente_id, .. } => *suplente_id != actor,
    });
    avisos
}

/// Una por suplente de `suplencias: [{serie_id, suplente_id}]`, con cuántas series cubre, en
/// orden de id. Sin la clave (una edición que no las cambió), ninguna.
fn suplencias(auditoria_id: i64, ausencia_id: i64, detalle: &Value) -> Vec<AvisoAusencia> {
    let Some(lista) = detalle.get("suplencias").and_then(Value::as_array) else {
        return Vec::new();
    };
    let mut por_suplente: BTreeMap<i64, u32> = BTreeMap::new();
    for par in lista {
        let serie = par.get("serie_id").and_then(Value::as_i64);
        let suplente = par.get("suplente_id").and_then(Value::as_i64);
        if let (Some(_), Some(suplente)) = (serie, suplente) {
            *por_suplente.entry(suplente).or_default() += 1;
        }
    }
    por_suplente
        .into_iter()
        .map(|(suplente_id, actividades)| AvisoAusencia::Suplencia {
            auditoria_id,
            ausencia_id,
            suplente_id,
            actividades,
        })
        .collect()
}

/// El aviso con la ausencia como está al momento de la pasada (`estado` y sus `tramos`), o
/// `None` si ya no aplica: entre la acción y la pasada pudo cambiar. La solicitud sale si sigue
/// `solicitada`; la decisión, si la ausencia sigue como se decidió (aprobada o rechazada); la
/// suplencia, si sigue aprobada y la suplente cubre algo de `hoy` en adelante, con cuántas
/// actividades cubre ahora.
pub fn al_dia(
    aviso: &AvisoAusencia,
    estado: Option<EstadoAusencia>,
    tramos: &[Tramo],
    hoy: NaiveDate,
) -> Option<AvisoAusencia> {
    match *aviso {
        AvisoAusencia::Solicitud { .. } => {
            (estado == Some(EstadoAusencia::Solicitada)).then(|| aviso.clone())
        }
        AvisoAusencia::Decision { aprobada, .. } => {
            let decidida = if aprobada {
                EstadoAusencia::Aprobada
            } else {
                EstadoAusencia::Rechazada
            };
            (estado == Some(decidida)).then(|| aviso.clone())
        }
        AvisoAusencia::Suplencia {
            auditoria_id,
            ausencia_id,
            suplente_id,
            ..
        } => {
            if estado != Some(EstadoAusencia::Aprobada) {
                return None;
            }
            let mut series: Vec<i64> = tramos
                .iter()
                .filter(|t| {
                    t.ausencia_id == ausencia_id && t.suplente_id == suplente_id && t.hasta >= hoy
                })
                .map(|t| t.serie_id)
                .collect();
            series.sort_unstable();
            series.dedup();
            let actividades = u32::try_from(series.len()).ok().filter(|n| *n > 0)?;
            Some(AvisoAusencia::Suplencia {
                auditoria_id,
                ausencia_id,
                suplente_id,
                actividades,
            })
        }
    }
}

/// Lo que importa de una cuenta para saber quién decide una solicitud.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Cuenta {
    pub id: i64,
    pub rol: Rol,
    pub equipo_id: Option<i64>,
}

/// Quiénes reciben la solicitud de `persona`: los jefes de su equipo si es miembro; la
/// administración si es jefe o administradora, o si su equipo no tiene jefe. Nunca ella misma.
pub fn destinatarios_de_solicitud(persona: &Cuenta, cuentas: &[Cuenta]) -> Vec<i64> {
    let otras = || cuentas.iter().filter(|c| c.id != persona.id);
    if persona.rol == Rol::Miembro {
        let jefes: Vec<i64> = otras()
            .filter(|c| {
                c.rol == Rol::Jefe && c.equipo_id.is_some() && c.equipo_id == persona.equipo_id
            })
            .map(|c| c.id)
            .collect();
        if !jefes.is_empty() {
            return jefes;
        }
    }
    otras()
        .filter(|c| c.rol == Rol::Admin)
        .map(|c| c.id)
        .collect()
}

#[cfg(test)]
mod pruebas {
    use super::*;

    fn entrada(id: i64, accion: &str, actor: i64, detalle: &str) -> EntradaBitacoraSerie {
        EntradaBitacoraSerie {
            id,
            accion: accion.into(),
            usuario_id: Some(actor),
            entidad_id: Some(30),
            detalle: detalle.into(),
        }
    }

    fn cuenta(id: i64, rol: Rol, equipo_id: Option<i64>) -> Cuenta {
        Cuenta { id, rol, equipo_id }
    }

    /// Laura (8, miembro del 4), Julia (2, jefa del 4), Jaime (3, jefe del 5), Ada y Abel (1 y
    /// 9, administración), Ana (7, miembro del 4).
    fn cuentas() -> Vec<Cuenta> {
        vec![
            cuenta(1, Rol::Admin, None),
            cuenta(2, Rol::Jefe, Some(4)),
            cuenta(3, Rol::Jefe, Some(5)),
            cuenta(7, Rol::Miembro, Some(4)),
            cuenta(8, Rol::Miembro, Some(4)),
            cuenta(9, Rol::Admin, Some(4)),
        ]
    }

    const PERIODO: &str = r#""usuario_id":8,"desde":"2027-01-05","hasta":"2027-01-16""#;

    #[test]
    fn solicitud_va_al_jefe() {
        let e = entrada(5, "ausencia.solicitar", 8, &format!("{{{PERIODO}}}"));
        let avisos = avisos_de_ausencia(&[e]);
        assert_eq!(
            avisos,
            vec![AvisoAusencia::Solicitud {
                auditoria_id: 5,
                ausencia_id: 30,
                usuario_id: 8
            }]
        );
        assert_eq!(avisos[0].clave(), "ausencia-5");
        let laura = cuenta(8, Rol::Miembro, Some(4));
        assert_eq!(destinatarios_de_solicitud(&laura, &cuentas()), vec![2]);
        // Un equipo sin jefe: la administración, que también puede decidirla.
        let sin_jefe = cuenta(8, Rol::Miembro, Some(6));
        assert_eq!(
            destinatarios_de_solicitud(&sin_jefe, &cuentas()),
            vec![1, 9]
        );
        let sin_equipo = cuenta(8, Rol::Miembro, None);
        assert_eq!(
            destinatarios_de_solicitud(&sin_equipo, &cuentas()),
            vec![1, 9]
        );
    }

    #[test]
    fn solicitud_de_jefe_va_a_administracion() {
        let julia = cuenta(2, Rol::Jefe, Some(4));
        assert_eq!(destinatarios_de_solicitud(&julia, &cuentas()), vec![1, 9]);
        // La de una administradora, a las demás.
        let ada = cuenta(1, Rol::Admin, None);
        assert_eq!(destinatarios_de_solicitud(&ada, &cuentas()), vec![9]);
    }

    #[test]
    fn aprobacion_va_a_la_persona() {
        let aprobada = entrada(
            6,
            "ausencia.aprobar",
            2,
            &format!(r#"{{{PERIODO},"suplencias":[],"cubiertas":0,"pausadas":3}}"#),
        );
        let rechazada = entrada(7, "ausencia.rechazar", 2, &format!("{{{PERIODO}}}"));
        assert_eq!(
            avisos_de_ausencia(&[aprobada, rechazada]),
            vec![
                AvisoAusencia::Decision {
                    auditoria_id: 6,
                    ausencia_id: 30,
                    usuario_id: 8,
                    aprobada: true
                },
                AvisoAusencia::Decision {
                    auditoria_id: 7,
                    ausencia_id: 30,
                    usuario_id: 8,
                    aprobada: false
                },
            ]
        );
        // Registrada por el jefe (aprobada al momento), cancelada o retirada: sin decisión.
        let otras = [
            entrada(
                8,
                "ausencia.registrar",
                2,
                &format!("{{{PERIODO},\"suplencias\":[]}}"),
            ),
            entrada(9, "ausencia.cancelar", 2, &format!("{{{PERIODO}}}")),
            entrada(10, "ausencia.retirar", 8, &format!("{{{PERIODO}}}")),
        ];
        assert!(avisos_de_ausencia(&otras).is_empty());
    }

    #[test]
    fn suplencia_va_a_cada_suplente_con_su_conteo() {
        let suplencias = r#""suplencias":[{"serie_id":20,"suplente_id":7},{"serie_id":21,"suplente_id":9},{"serie_id":22,"suplente_id":7}]"#;
        let aprobar = entrada(
            6,
            "ausencia.aprobar",
            2,
            &format!("{{{PERIODO},{suplencias}}}"),
        );
        let registrar = entrada(
            11,
            "ausencia.registrar",
            2,
            &format!("{{{PERIODO},{suplencias}}}"),
        );
        let editar = entrada(
            12,
            "ausencia.editar",
            2,
            &format!("{{{PERIODO},{suplencias}}}"),
        );
        let suplencia = |auditoria_id, suplente_id, actividades| AvisoAusencia::Suplencia {
            auditoria_id,
            ausencia_id: 30,
            suplente_id,
            actividades,
        };
        assert_eq!(
            avisos_de_ausencia(&[aprobar]),
            vec![
                AvisoAusencia::Decision {
                    auditoria_id: 6,
                    ausencia_id: 30,
                    usuario_id: 8,
                    aprobada: true
                },
                suplencia(6, 7, 2),
                suplencia(6, 9, 1),
            ]
        );
        assert_eq!(
            avisos_de_ausencia(&[registrar, editar]),
            vec![
                suplencia(11, 7, 2),
                suplencia(11, 9, 1),
                suplencia(12, 7, 2),
                suplencia(12, 9, 1),
            ]
        );
        // Quien se pone a sí misma de suplente no se avisa.
        let propia = entrada(
            13,
            "ausencia.registrar",
            7,
            &format!("{{{PERIODO},{suplencias}}}"),
        );
        assert_eq!(avisos_de_ausencia(&[propia]), vec![suplencia(13, 9, 1)]);
    }

    #[test]
    fn editar_sin_cambiar_suplencias_no_avisa() {
        let e = entrada(12, "ausencia.editar", 2, &format!("{{{PERIODO}}}"));
        assert!(avisos_de_ausencia(&[e]).is_empty());
    }

    #[test]
    fn detalle_ilegible_se_ignora() {
        let mut sin_actor = entrada(1, "ausencia.solicitar", 8, &format!("{{{PERIODO}}}"));
        sin_actor.usuario_id = None;
        let mut sin_ausencia = entrada(2, "ausencia.solicitar", 8, &format!("{{{PERIODO}}}"));
        sin_ausencia.entidad_id = None;
        let es = [
            sin_actor,
            sin_ausencia,
            entrada(3, "ausencia.solicitar", 8, "esto no es json"),
            entrada(4, "ausencia.solicitar", 8, r#"{"desde":"2027-01-05"}"#),
            entrada(5, "serie.crear", 2, &format!("{{{PERIODO}}}")),
        ];
        assert!(avisos_de_ausencia(&es).is_empty());
    }
}

#[cfg(test)]
mod pruebas_al_dia {
    use super::*;

    fn dia(d: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(2027, 1, d).unwrap()
    }

    fn tramo(serie_id: i64, suplente_id: i64, desde: u32, hasta: u32) -> Tramo {
        Tramo {
            ausencia_id: 30,
            serie_id,
            suplente_id,
            desde: dia(desde),
            hasta: dia(hasta),
        }
    }

    fn decision(aprobada: bool) -> AvisoAusencia {
        AvisoAusencia::Decision {
            auditoria_id: 6,
            ausencia_id: 30,
            usuario_id: 8,
            aprobada,
        }
    }

    fn suplencia(suplente_id: i64, actividades: u32) -> AvisoAusencia {
        AvisoAusencia::Suplencia {
            auditoria_id: 6,
            ausencia_id: 30,
            suplente_id,
            actividades,
        }
    }

    use EstadoAusencia::{Aprobada, Cancelada, Rechazada, Solicitada};

    #[test]
    fn la_decision_sale_solo_si_la_ausencia_sigue_asi() {
        let hoy = dia(5);
        assert_eq!(
            al_dia(&decision(true), Some(Aprobada), &[], hoy),
            Some(decision(true))
        );
        // Aprobada y cancelada antes de la pasada: ya no se dice "fue aprobada".
        assert_eq!(al_dia(&decision(true), Some(Cancelada), &[], hoy), None);
        assert_eq!(
            al_dia(&decision(false), Some(Rechazada), &[], hoy),
            Some(decision(false))
        );
        assert_eq!(al_dia(&decision(false), Some(Aprobada), &[], hoy), None);
        let solicitud = AvisoAusencia::Solicitud {
            auditoria_id: 5,
            ausencia_id: 30,
            usuario_id: 8,
        };
        assert_eq!(
            al_dia(&solicitud, Some(Solicitada), &[], hoy),
            Some(solicitud.clone())
        );
        assert_eq!(al_dia(&solicitud, Some(Aprobada), &[], hoy), None);
        assert_eq!(al_dia(&solicitud, None, &[], hoy), None);
    }

    #[test]
    fn la_suplencia_sale_con_lo_que_cubre_ahora() {
        let hoy = dia(5);
        // Al aprobar cubría 2 (20 y 22); antes de la pasada le quitaron la 22.
        let tramos = [tramo(20, 7, 5, 10), tramo(21, 9, 5, 10), tramo(22, 7, 3, 4)];
        assert_eq!(
            al_dia(&suplencia(7, 2), Some(Aprobada), &tramos, hoy),
            Some(suplencia(7, 1))
        );
        // A la 4 ya no le queda nada de hoy en adelante: sin aviso.
        assert_eq!(al_dia(&suplencia(4, 1), Some(Aprobada), &tramos, hoy), None);
        // Un tramo de otra ausencia no cuenta.
        let otra = Tramo {
            ausencia_id: 31,
            ..tramo(23, 4, 5, 10)
        };
        assert_eq!(al_dia(&suplencia(4, 1), Some(Aprobada), &[otra], hoy), None);
        // La ausencia ya no está aprobada.
        assert_eq!(
            al_dia(&suplencia(7, 2), Some(Cancelada), &tramos, hoy),
            None
        );
    }
}
