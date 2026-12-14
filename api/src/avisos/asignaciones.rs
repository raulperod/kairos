//! Asignaciones de actividades a otras personas o a un equipo, leídas de la bitácora de
//! series (`serie.crear`, `serie.cortar`).

use chrono::NaiveDate;
use serde_json::Value;

/// Cuánto tiempo atrás mira el revisor la bitácora para avisar asignaciones.
pub const VENTANA_ASIGNACION_MINUTOS: i64 = 60;

/// Una fila de `auditoria` sobre una serie, tal como se lee de D1.
pub struct EntradaBitacoraSerie {
    pub id: i64,
    pub accion: String,
    pub usuario_id: Option<i64>,
    pub entidad_id: Option<i64>,
    pub detalle: String,
}

/// A quién avisar de una asignación.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Para {
    Persona(i64),
    /// La persona, solo si no es miembro de `equipo_id` (de una actividad del equipo entero a
    /// una lista: quien era del equipo ya la tenía).
    PersonaFueraDe {
        persona: i64,
        equipo_id: i64,
    },
    /// Los miembros del equipo, menos los de `excepto` (ordenados, sin repetidos; siempre
    /// incluye a quien asignó).
    Equipo {
        equipo_id: i64,
        excepto: Vec<i64>,
    },
}

impl Para {
    /// La persona `id`, hoy en `equipo_id` (o sin equipo), recibe este aviso.
    pub fn alcanza(&self, id: i64, equipo_id: Option<i64>) -> bool {
        match self {
            Para::Persona(persona) => id == *persona,
            Para::PersonaFueraDe {
                persona,
                equipo_id: equipo,
            } => id == *persona && equipo_id != Some(*equipo),
            Para::Equipo {
                equipo_id: equipo,
                excepto,
            } => equipo_id == Some(*equipo) && !excepto.contains(&id),
        }
    }
}

/// Una actividad que alguien dejó a cargo de otra persona o de un equipo.
#[derive(Debug, PartialEq)]
pub struct Asignacion {
    pub auditoria_id: i64,
    pub serie_id: i64,
    pub para: Para,
    pub asignada_por: i64,
    pub desde: NaiveDate,
}

/// A cargo según el `detalle` de la bitácora.
enum ACargoDetalle {
    Personas(Vec<i64>),
    Equipo(i64),
}

/// Las asignaciones que merecen aviso: una por cada persona nueva a cargo, o una para el
/// equipo. Nunca a quien asignó. Lo que no se entiende se ignora.
pub fn asignaciones(entradas: &[EntradaBitacoraSerie]) -> Vec<Asignacion> {
    entradas.iter().flat_map(de_la_entrada).collect()
}

fn de_la_entrada(e: &EntradaBitacoraSerie) -> Vec<Asignacion> {
    let Some(asignada_por) = e.usuario_id else {
        return Vec::new();
    };
    let Some((serie_id, desde, para)) = destinos(e, asignada_por) else {
        return Vec::new();
    };
    para.into_iter()
        .map(|para| Asignacion {
            auditoria_id: e.id,
            serie_id,
            para,
            asignada_por,
            desde,
        })
        .collect()
}

fn destinos(e: &EntradaBitacoraSerie, asignada_por: i64) -> Option<(i64, NaiveDate, Vec<Para>)> {
    let detalle: Value = serde_json::from_str(&e.detalle).ok()?;
    let ahora = a_cargo(
        &detalle,
        "responsables",
        "para_equipo",
        "equipo_id",
        "responsable_id",
    )?;
    let (serie_id, desde, antes) = match e.accion.as_str() {
        "serie.crear" => (
            e.entidad_id?,
            fecha(&detalle, "fecha_inicio")?,
            ACargoDetalle::Personas(Vec::new()),
        ),
        "serie.cortar" => (
            entero(&detalle, "serie_nueva_id")?,
            fecha(&detalle, "desde")?,
            a_cargo(
                &detalle,
                "responsables_anteriores",
                "para_equipo_anterior",
                "equipo_anterior_id",
                "responsable_anterior_id",
            )?,
        ),
        _ => return None,
    };
    let para = match (antes, ahora) {
        // A otro equipo: sus miembros nunca la tuvieron.
        (ACargoDetalle::Equipo(antes), ACargoDetalle::Equipo(equipo_id)) if antes != equipo_id => {
            vec![Para::Equipo {
                equipo_id,
                excepto: vec![asignada_por],
            }]
        }
        // Del equipo a una lista: quien era del equipo ya la tenía; se avisa a quien no lo es
        // (lo decide la ruta, que sabe quién es miembro).
        (ACargoDetalle::Equipo(equipo_id), ACargoDetalle::Personas(ahora)) => ahora
            .into_iter()
            .filter(|id| *id != asignada_por)
            .map(|persona| Para::PersonaFueraDe { persona, equipo_id })
            .collect(),
        // Al mismo equipo: todos ya la tenían.
        (ACargoDetalle::Equipo(_), ACargoDetalle::Equipo(_)) => Vec::new(),
        (ACargoDetalle::Personas(antes), ACargoDetalle::Personas(ahora)) => ahora
            .into_iter()
            .filter(|id| *id != asignada_por && !antes.contains(id))
            .map(Para::Persona)
            .collect(),
        (ACargoDetalle::Personas(mut excepto), ACargoDetalle::Equipo(equipo_id)) => {
            excepto.push(asignada_por);
            excepto.sort_unstable();
            excepto.dedup();
            vec![Para::Equipo { equipo_id, excepto }]
        }
    };
    Some((serie_id, desde, para))
}

/// `lista: [ids]`, o `equipo: true` con `equipo_id`, o la clave vieja de una persona.
fn a_cargo(
    detalle: &Value,
    lista: &str,
    equipo: &str,
    equipo_id: &str,
    viejo: &str,
) -> Option<ACargoDetalle> {
    if let Some(valores) = detalle.get(lista) {
        let ids = valores.as_array()?;
        let mut personas = ids.iter().map(Value::as_i64).collect::<Option<Vec<_>>>()?;
        personas.sort_unstable();
        personas.dedup();
        return Some(ACargoDetalle::Personas(personas));
    }
    if detalle.get(equipo).and_then(Value::as_bool) == Some(true) {
        return entero(detalle, equipo_id).map(ACargoDetalle::Equipo);
    }
    entero(detalle, viejo).map(|id| ACargoDetalle::Personas(vec![id]))
}

fn entero(detalle: &Value, campo: &str) -> Option<i64> {
    detalle.get(campo).and_then(Value::as_i64)
}

fn fecha(detalle: &Value, campo: &str) -> Option<NaiveDate> {
    let texto = detalle.get(campo).and_then(Value::as_str)?;
    NaiveDate::parse_from_str(texto, "%Y-%m-%d").ok()
}

#[cfg(test)]
mod pruebas {
    use super::*;
    use crate::recurrencia::util_pruebas::f;

    fn entrada(
        id: i64,
        accion: &str,
        usuario: Option<i64>,
        serie: Option<i64>,
        detalle: &str,
    ) -> EntradaBitacoraSerie {
        EntradaBitacoraSerie {
            id,
            accion: accion.into(),
            usuario_id: usuario,
            entidad_id: serie,
            detalle: detalle.into(),
        }
    }

    #[test]
    fn crear_para_otro_avisa() {
        let e = entrada(
            1,
            "serie.crear",
            Some(2),
            Some(10),
            r#"{"responsable_id":5,"fecha_inicio":"2026-11-12"}"#,
        );
        assert_eq!(
            asignaciones(&[e]),
            vec![Asignacion {
                auditoria_id: 1,
                serie_id: 10,
                para: Para::Persona(5),
                asignada_por: 2,
                desde: f("2026-11-12")
            }]
        );
    }

    #[test]
    fn crear_sin_serie_no() {
        let e = entrada(
            1,
            "serie.crear",
            Some(2),
            None,
            r#"{"responsable_id":5,"fecha_inicio":"2026-11-12"}"#,
        );
        assert!(asignaciones(&[e]).is_empty());
    }

    #[test]
    fn crear_para_si_mismo_no() {
        let e = entrada(
            1,
            "serie.crear",
            Some(5),
            Some(10),
            r#"{"responsable_id":5,"fecha_inicio":"2026-11-12"}"#,
        );
        assert!(asignaciones(&[e]).is_empty());
    }

    #[test]
    fn corte_que_cambia_responsable_avisa_con_la_serie_nueva() {
        let e = entrada(
            7,
            "serie.cortar",
            Some(2),
            Some(10),
            r#"{"responsable_anterior_id":3,"responsable_id":5,"serie_nueva_id":11,"desde":"2026-11-17"}"#,
        );
        assert_eq!(
            asignaciones(&[e]),
            vec![Asignacion {
                auditoria_id: 7,
                serie_id: 11,
                para: Para::Persona(5),
                asignada_por: 2,
                desde: f("2026-11-17")
            }]
        );
    }

    #[test]
    fn corte_sin_cambio_de_responsable_no() {
        let e = entrada(
            7,
            "serie.cortar",
            Some(2),
            Some(10),
            r#"{"responsable_anterior_id":5,"responsable_id":5,"serie_nueva_id":11,"desde":"2026-11-17"}"#,
        );
        assert!(asignaciones(&[e]).is_empty());
    }

    #[test]
    fn corte_que_me_devuelve_la_actividad_no() {
        let e = entrada(
            7,
            "serie.cortar",
            Some(2),
            Some(10),
            r#"{"responsable_anterior_id":5,"responsable_id":2,"serie_nueva_id":11,"desde":"2026-11-17"}"#,
        );
        assert!(asignaciones(&[e]).is_empty());
    }

    #[test]
    fn corte_viejo_sin_campos_no() {
        let e = entrada(
            7,
            "serie.cortar",
            Some(2),
            Some(10),
            r#"{"desde":"2026-11-17"}"#,
        );
        assert!(asignaciones(&[e]).is_empty());
    }

    #[test]
    fn crear_con_lista_avisa_a_todos_menos_a_quien_asigno() {
        let e = entrada(
            1,
            "serie.crear",
            Some(2),
            Some(10),
            r#"{"responsables":[2,5,8],"fecha_inicio":"2026-11-12"}"#,
        );
        let para: Vec<Para> = asignaciones(&[e]).into_iter().map(|a| a.para).collect();
        assert_eq!(para, vec![Para::Persona(5), Para::Persona(8)]);
    }

    #[test]
    fn crear_para_el_equipo_avisa_al_equipo_menos_a_quien_asigno() {
        let e = entrada(
            1,
            "serie.crear",
            Some(2),
            Some(10),
            r#"{"para_equipo":true,"equipo_id":4,"fecha_inicio":"2026-11-12"}"#,
        );
        assert_eq!(
            asignaciones(&[e]),
            vec![Asignacion {
                auditoria_id: 1,
                serie_id: 10,
                para: Para::Equipo {
                    equipo_id: 4,
                    excepto: vec![2]
                },
                asignada_por: 2,
                desde: f("2026-11-12")
            }]
        );
    }

    #[test]
    fn cortar_avisa_solo_a_los_agregados() {
        let e = entrada(
            7,
            "serie.cortar",
            Some(2),
            Some(10),
            r#"{"responsables_anteriores":[3,5],"responsables":[2,3,5,9],"serie_nueva_id":11,"desde":"2026-11-17"}"#,
        );
        assert_eq!(
            asignaciones(&[e]),
            vec![Asignacion {
                auditoria_id: 7,
                serie_id: 11,
                para: Para::Persona(9),
                asignada_por: 2,
                desde: f("2026-11-17")
            }]
        );
    }

    #[test]
    fn de_lista_a_equipo_avisa_al_equipo_excepto_los_que_estaban() {
        let e = entrada(
            7,
            "serie.cortar",
            Some(2),
            Some(10),
            r#"{"responsables_anteriores":[5,3],"para_equipo":true,"equipo_id":4,"serie_nueva_id":11,"desde":"2026-11-17"}"#,
        );
        assert_eq!(
            asignaciones(&[e]),
            vec![Asignacion {
                auditoria_id: 7,
                serie_id: 11,
                para: Para::Equipo {
                    equipo_id: 4,
                    excepto: vec![2, 3, 5]
                },
                asignada_por: 2,
                desde: f("2026-11-17")
            }]
        );
    }

    #[test]
    fn de_equipo_a_lista_avisa_solo_a_quien_no_es_del_equipo_y_nunca_a_quien_asigno() {
        let a_lista = entrada(
            7,
            "serie.cortar",
            Some(2),
            Some(10),
            r#"{"para_equipo_anterior":true,"equipo_anterior_id":4,"responsables":[2,3,9],"serie_nueva_id":11,"desde":"2026-11-17"}"#,
        );
        // Quién es del equipo 4 lo decide la ruta con los destinatarios: aquí, una por persona
        // de la lista (menos quien asignó), cada una "si no es del equipo 4".
        let para: Vec<Para> = asignaciones(&[a_lista])
            .into_iter()
            .map(|a| a.para)
            .collect();
        assert_eq!(
            para,
            vec![
                Para::PersonaFueraDe {
                    persona: 3,
                    equipo_id: 4
                },
                Para::PersonaFueraDe {
                    persona: 9,
                    equipo_id: 4
                },
            ]
        );
    }

    #[test]
    fn a_quien_alcanza_cada_para() {
        let fuera = Para::PersonaFueraDe {
            persona: 3,
            equipo_id: 4,
        };
        // Sigue en el equipo 4: ya la tenía, no se le avisa.
        assert!(!fuera.alcanza(3, Some(4)));
        // De otro equipo o sin equipo: se le avisa.
        assert!(fuera.alcanza(3, Some(5)));
        assert!(fuera.alcanza(3, None));
        // Otra persona, nunca.
        assert!(!fuera.alcanza(9, Some(5)));

        assert!(Para::Persona(3).alcanza(3, Some(4)));
        assert!(!Para::Persona(3).alcanza(9, Some(4)));

        let equipo = Para::Equipo {
            equipo_id: 4,
            excepto: vec![2],
        };
        assert!(equipo.alcanza(3, Some(4)));
        assert!(!equipo.alcanza(2, Some(4)));
        assert!(!equipo.alcanza(3, Some(5)));
    }

    #[test]
    fn del_equipo_al_mismo_equipo_no_avisa() {
        let al_mismo_equipo = entrada(
            8,
            "serie.cortar",
            Some(2),
            Some(10),
            r#"{"para_equipo_anterior":true,"equipo_anterior_id":4,"para_equipo":true,"equipo_id":4,"serie_nueva_id":11,"desde":"2026-11-17"}"#,
        );
        assert!(asignaciones(&[al_mismo_equipo]).is_empty());
    }

    #[test]
    fn de_un_equipo_a_otro_avisa_al_equipo_nuevo() {
        let e = entrada(
            8,
            "serie.cortar",
            Some(2),
            Some(10),
            r#"{"para_equipo_anterior":true,"equipo_anterior_id":4,"para_equipo":true,"equipo_id":6,"serie_nueva_id":11,"desde":"2026-11-17"}"#,
        );
        assert_eq!(
            asignaciones(&[e]),
            vec![Asignacion {
                auditoria_id: 8,
                serie_id: 11,
                para: Para::Equipo {
                    equipo_id: 6,
                    excepto: vec![2]
                },
                asignada_por: 2,
                desde: f("2026-11-17")
            }]
        );
    }

    #[test]
    fn entrada_vieja_sigue_funcionando() {
        let es = [
            entrada(
                1,
                "serie.crear",
                Some(2),
                Some(10),
                r#"{"responsable_id":5,"fecha_inicio":"2026-11-12"}"#,
            ),
            entrada(
                7,
                "serie.cortar",
                Some(2),
                Some(10),
                r#"{"responsable_anterior_id":3,"responsable_id":6,"serie_nueva_id":11,"desde":"2026-11-17"}"#,
            ),
            // Corte de una lista nueva desde una entrada vieja de una persona.
            entrada(
                8,
                "serie.cortar",
                Some(2),
                Some(11),
                r#"{"responsable_anterior_id":6,"responsables":[6,7],"serie_nueva_id":12,"desde":"2026-11-20"}"#,
            ),
        ];
        let para: Vec<(i64, Para)> = asignaciones(&es)
            .into_iter()
            .map(|a| (a.serie_id, a.para))
            .collect();
        assert_eq!(
            para,
            vec![
                (10, Para::Persona(5)),
                (11, Para::Persona(6)),
                (12, Para::Persona(7))
            ]
        );
    }

    #[test]
    fn detalle_ilegible_se_ignora() {
        let es = [
            entrada(1, "serie.crear", Some(2), Some(10), "esto no es json"),
            entrada(
                2,
                "serie.crear",
                None,
                Some(10),
                r#"{"responsable_id":5,"fecha_inicio":"2026-11-12"}"#,
            ),
            entrada(
                3,
                "serie.crear",
                Some(2),
                Some(10),
                r#"{"responsable_id":5,"fecha_inicio":"ayer"}"#,
            ),
            entrada(
                4,
                "serie.pausar",
                Some(2),
                Some(10),
                r#"{"responsable_id":5,"fecha_inicio":"2026-11-12"}"#,
            ),
        ];
        assert!(asignaciones(&es).is_empty());
    }
}
