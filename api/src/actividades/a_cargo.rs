//! A cargo de una serie: una o varias personas, o el equipo entero (tarea compartida: cualquier
//! responsable la resuelve).
//!
//! [`ACargoPedido`] es lo que pide el cuerpo (solo ids); [`ACargo`] es lo que tiene una serie
//! ya cargada, con nombres y equipos.

use super::cuerpo::{id, presente};
use super::filas::FilaSerie;
use super::filtros::normalizar;
use crate::entrada::validacion;
use crate::error::Resultado;
use crate::permisos::{ACargoPermiso, Persona};
use serde::{Serialize, Serializer};
use serde_json::{Map, Value, json};

/// Personas máximas a cargo de una serie.
pub const RESPONSABLES_MAXIMOS: usize = 20;

const CAMPO: &str = "a_cargo";
const MENSAJE_FORMA: &str = "Indica las personas o el equipo a cargo";
const MENSAJE_LOS_DOS: &str = "Indica a_cargo o responsable_id, no los dos";
const MENSAJE_VACIO: &str = "Elige al menos un responsable";
const MENSAJE_DEMASIADOS: &str = "No puede haber más de 20 responsables";
const MENSAJE_RESPONSABLE: &str = "El responsable no es válido";
const MENSAJE_EQUIPO: &str = "El equipo no es válido";

/// A cargo pedido en el cuerpo. `Personas` va sin repetidos y ordenada por id, así que dos
/// pedidos iguales en otro orden son iguales.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ACargoPedido {
    Personas(Vec<i64>),
    Equipo(i64),
}

impl ACargoPedido {
    /// Campos del `detalle` de la bitácora (`serie.crear`, `serie.cortar`): `responsables:
    /// [ids]`, o `para_equipo: true` y `equipo_id`. Con `anterior`, los de antes de un corte:
    /// `responsables_anteriores`, o `para_equipo_anterior: true` y `equipo_anterior_id`.
    /// Las claves viejas (`responsable_id`, `responsable_anterior_id`) ya no se escriben; los
    /// lectores siguen entendiéndolas en las entradas viejas.
    pub fn detalle(&self, anterior: bool) -> Map<String, Value> {
        let (responsables, para_equipo, equipo_id) = if anterior {
            (
                "responsables_anteriores",
                "para_equipo_anterior",
                "equipo_anterior_id",
            )
        } else {
            ("responsables", "para_equipo", "equipo_id")
        };
        let mut mapa = Map::new();
        match self {
            ACargoPedido::Personas(ids) => {
                mapa.insert(responsables.to_string(), json!(ids));
            }
            ACargoPedido::Equipo(id) => {
                mapa.insert(para_equipo.to_string(), json!(true));
                mapa.insert(equipo_id.to_string(), json!(id));
            }
        }
        mapa
    }
}

/// `a_cargo` (`{"personas": [ids]}` o `{"equipo": id}`) o el viejo `responsable_id` (una
/// persona). `None` si no viene ninguno (`null` es que no vino). Los dos a la vez, una forma
/// inválida, una lista vacía, más de [`RESPONSABLES_MAXIMOS`] personas distintas o un id que no
/// es un entero positivo son 422 en `a_cargo`; un `responsable_id` inválido, en
/// `responsable_id`, como antes.
pub fn a_cargo_del_cuerpo(campos: &Map<String, Value>) -> Resultado<Option<ACargoPedido>> {
    let nuevo = presente(campos, CAMPO);
    let viejo = presente(campos, "responsable_id");
    match (nuevo, viejo) {
        (Some(_), Some(_)) => Err(validacion(MENSAJE_LOS_DOS, CAMPO)),
        (None, None) => Ok(None),
        (None, Some(valor)) => {
            let persona = id(valor, "responsable_id", MENSAJE_RESPONSABLE)?;
            Ok(Some(ACargoPedido::Personas(vec![persona])))
        }
        (Some(valor), None) => pedido(valor).map(Some),
    }
}

/// `{"personas": [ids]}` o `{"equipo": id}`, con una sola de las dos claves.
fn pedido(valor: &Value) -> Resultado<ACargoPedido> {
    let forma = || validacion(MENSAJE_FORMA, CAMPO);
    let Value::Object(mapa) = valor else {
        return Err(forma());
    };
    if mapa.len() != 1 {
        return Err(forma());
    }
    match (mapa.get("personas"), mapa.get("equipo")) {
        (Some(Value::Array(lista)), None) => {
            let mut ids = lista
                .iter()
                .map(|v| id(v, CAMPO, MENSAJE_RESPONSABLE))
                .collect::<Resultado<Vec<_>>>()?;
            ids.sort_unstable();
            ids.dedup();
            if ids.is_empty() {
                Err(validacion(MENSAJE_VACIO, CAMPO))
            } else if ids.len() > RESPONSABLES_MAXIMOS {
                Err(validacion(MENSAJE_DEMASIADOS, CAMPO))
            } else {
                Ok(ACargoPedido::Personas(ids))
            }
        }
        (None, Some(equipo)) => Ok(ACargoPedido::Equipo(id(equipo, CAMPO, MENSAJE_EQUIPO)?)),
        _ => Err(forma()),
    }
}

/// Un responsable de una serie, con su equipo ACTUAL.
#[derive(Debug, Clone, PartialEq)]
pub struct ResponsableSerie {
    pub id: i64,
    pub nombre: String,
    pub equipo_id: Option<i64>,
}

/// A cargo de una serie ya cargada.
#[derive(Debug, Clone, PartialEq)]
pub enum ACargo {
    Personas(Vec<ResponsableSerie>),
    Equipo { id: i64, nombre: String },
}

impl ACargo {
    /// JSON del Contrato: `{"tipo": "personas", "personas": [{id, nombre}]}` (por nombre) o
    /// `{"tipo": "equipo", "equipo": {id, nombre}}`.
    pub fn json(&self) -> Value {
        match self {
            ACargo::Personas(personas) => json!({
                "tipo": "personas",
                "personas": por_nombre(personas)
                    .iter()
                    .map(|p| json!({ "id": p.id, "nombre": p.nombre }))
                    .collect::<Vec<_>>(),
            }),
            ACargo::Equipo { id, nombre } => json!({
                "tipo": "equipo",
                "equipo": { "id": id, "nombre": nombre },
            }),
        }
    }

    /// Texto para leer: "Iván", "Ana e Iván", "Ana, Iván y Luis" (por nombre) o "Equipo Soporte".
    pub fn texto(&self) -> String {
        match self {
            ACargo::Equipo { nombre, .. } => nombre_de_equipo(nombre),
            ACargo::Personas(personas) => {
                let nombres: Vec<&str> = por_nombre(personas)
                    .iter()
                    .map(|p| p.nombre.as_str())
                    .collect();
                match nombres.split_last() {
                    None => String::new(),
                    Some((unico, [])) => (*unico).to_string(),
                    Some((ultimo, antes)) => {
                        format!("{} {} {ultimo}", antes.join(", "), conjuncion(ultimo))
                    }
                }
            }
        }
    }

    /// Lo que importa para autorizar.
    pub fn permiso(&self) -> ACargoPermiso {
        match self {
            ACargo::Personas(personas) => ACargoPermiso::Personas(
                personas
                    .iter()
                    .map(|p| Persona {
                        id: p.id,
                        equipo_id: p.equipo_id,
                    })
                    .collect(),
            ),
            ACargo::Equipo { id, .. } => ACargoPermiso::Equipo(*id),
        }
    }

    /// Como pedido: los ids sin repetidos y ordenados, o el equipo.
    pub fn pedido(&self) -> ACargoPedido {
        match self {
            ACargo::Personas(personas) => {
                let mut ids: Vec<i64> = personas.iter().map(|p| p.id).collect();
                ids.sort_unstable();
                ids.dedup();
                ACargoPedido::Personas(ids)
            }
            ACargo::Equipo { id, .. } => ACargoPedido::Equipo(*id),
        }
    }
}

/// Se serializa como [`ACargo::json`] (el Contrato).
impl Serialize for ACargo {
    fn serialize<S: Serializer>(&self, serializador: S) -> Result<S::Ok, S::Error> {
        self.json().serialize(serializador)
    }
}

/// A cargo actual de la serie como pedido, para compararlo con el de un corte; sin `a_cargo`
/// cargado, `Interno`.
pub fn a_cargo_de(fila: &FilaSerie) -> Resultado<ACargoPedido> {
    Ok(fila.a_cargo()?.pedido())
}

/// Ordenadas por nombre (sin mayúsculas ni acentos) y luego por id.
fn por_nombre(personas: &[ResponsableSerie]) -> Vec<&ResponsableSerie> {
    let mut ordenadas: Vec<&ResponsableSerie> = personas.iter().collect();
    ordenadas.sort_by_cached_key(|p| (normalizar(&p.nombre), p.id));
    ordenadas
}

/// "e" ante un sonido /i/ ("Ana e Iván", "Luis e Hilda"); "y" en otro caso ("Ana y Hiedra").
fn conjuncion(siguiente: &str) -> &'static str {
    let simple = normalizar(siguiente);
    let mut letras = simple.chars();
    let primera = letras.next();
    let segunda = letras.next();
    let tercera = letras.next();
    let vocal = |c: Option<char>| matches!(c, Some('a' | 'e' | 'i' | 'o' | 'u'));
    let suena_i = match (primera, segunda) {
        (Some('i'), _) => !vocal(segunda),
        (Some('h'), Some('i')) => !vocal(tercera),
        _ => false,
    };
    if suena_i { "e" } else { "y" }
}

/// "Equipo Soporte": antepone "Equipo" salvo si el nombre ya empieza con esa palabra (sin
/// distinguir mayúsculas e ignorando espacios al inicio), igual que `nombreDeEquipo` de la web.
pub fn nombre_de_equipo(nombre: &str) -> String {
    let limpio = nombre.trim();
    let mut palabras = limpio.split_whitespace();
    if palabras
        .next()
        .is_some_and(|p| p.eq_ignore_ascii_case("equipo"))
    {
        limpio.to_string()
    } else {
        format!("Equipo {limpio}")
    }
}

#[cfg(test)]
mod pruebas {
    use super::*;

    fn persona(id: i64, nombre: &str, equipo_id: Option<i64>) -> ResponsableSerie {
        ResponsableSerie {
            id,
            nombre: nombre.to_string(),
            equipo_id,
        }
    }

    fn personas(nombres: &[&str]) -> ACargo {
        ACargo::Personas(
            nombres
                .iter()
                .enumerate()
                .map(|(i, n)| persona(i as i64 + 1, n, Some(1)))
                .collect(),
        )
    }

    #[test]
    fn texto_de_una_dos_tres_y_el_equipo() {
        assert_eq!(personas(&["Iván"]).texto(), "Iván");
        assert_eq!(personas(&["Iván", "Ana"]).texto(), "Ana e Iván");
        assert_eq!(
            personas(&["Luis", "Iván", "Ana"]).texto(),
            "Ana, Iván y Luis"
        );
        assert_eq!(
            personas(&["Marta", "Luis", "ana", "Iván"]).texto(),
            "ana, Iván, Luis y Marta"
        );
        let equipo = ACargo::Equipo {
            id: 2,
            nombre: "Soporte".to_string(),
        };
        assert_eq!(equipo.texto(), "Equipo Soporte");
    }

    #[test]
    fn texto_del_equipo_no_repite_el_prefijo() {
        let equipo = |nombre: &str| ACargo::Equipo {
            id: 2,
            nombre: nombre.to_string(),
        };
        assert_eq!(equipo("Equipo Soporte").texto(), "Equipo Soporte");
        assert_eq!(equipo("  equipo de Sistemas").texto(), "equipo de Sistemas");
        assert_eq!(equipo("EQUIPO").texto(), "EQUIPO");
        // "Equipamiento" no empieza con la palabra "Equipo".
        assert_eq!(equipo("Equipamiento").texto(), "Equipo Equipamiento");
    }

    #[test]
    fn conjuncion_e_solo_ante_sonido_i() {
        assert_eq!(personas(&["Ana", "Íñigo"]).texto(), "Ana e Íñigo");
        assert_eq!(personas(&["Ana", "Hilda"]).texto(), "Ana e Hilda");
        assert_eq!(personas(&["Ana", "Hiedra"]).texto(), "Ana y Hiedra");
        assert_eq!(personas(&["Ana", "Ian"]).texto(), "Ana y Ian");
        assert_eq!(personas(&["Ana", "Luis"]).texto(), "Ana y Luis");
    }

    #[test]
    fn json_de_personas_por_nombre_y_del_equipo() {
        let a_cargo = ACargo::Personas(vec![
            persona(3, "Luis", Some(1)),
            persona(9, "Álvaro", Some(1)),
            persona(5, "Iván", None),
        ]);
        assert_eq!(
            a_cargo.json(),
            json!({ "tipo": "personas", "personas": [
                { "id": 9, "nombre": "Álvaro" },
                { "id": 5, "nombre": "Iván" },
                { "id": 3, "nombre": "Luis" },
            ] })
        );
        let equipo = ACargo::Equipo {
            id: 2,
            nombre: "Soporte".to_string(),
        };
        assert_eq!(
            equipo.json(),
            json!({ "tipo": "equipo", "equipo": { "id": 2, "nombre": "Soporte" } })
        );
    }

    #[test]
    fn permiso_y_pedido() {
        let a_cargo = ACargo::Personas(vec![persona(9, "Ana", Some(1)), persona(3, "Luis", None)]);
        assert_eq!(
            a_cargo.permiso(),
            ACargoPermiso::Personas(vec![
                Persona {
                    id: 9,
                    equipo_id: Some(1)
                },
                Persona {
                    id: 3,
                    equipo_id: None
                },
            ])
        );
        assert_eq!(a_cargo.pedido(), ACargoPedido::Personas(vec![3, 9]));
        let equipo = ACargo::Equipo {
            id: 2,
            nombre: "Soporte".to_string(),
        };
        assert_eq!(equipo.permiso(), ACargoPermiso::Equipo(2));
        assert_eq!(equipo.pedido(), ACargoPedido::Equipo(2));
    }

    #[test]
    fn se_serializa_como_el_json_del_contrato() {
        let a_cargo = ACargo::Personas(vec![persona(3, "Luis", Some(1)), persona(9, "Ana", None)]);
        assert_eq!(serde_json::to_value(&a_cargo).unwrap(), a_cargo.json());
        let equipo = ACargo::Equipo {
            id: 2,
            nombre: "Soporte".to_string(),
        };
        assert_eq!(serde_json::to_value(&equipo).unwrap(), equipo.json());
    }

    #[test]
    fn detalle_de_bitacora_solo_con_las_claves_nuevas() {
        let una = ACargoPedido::Personas(vec![4]);
        assert_eq!(
            Value::Object(una.detalle(false)),
            json!({ "responsables": [4] })
        );
        assert_eq!(
            Value::Object(una.detalle(true)),
            json!({ "responsables_anteriores": [4] })
        );
        let varias = ACargoPedido::Personas(vec![4, 7]);
        assert_eq!(
            Value::Object(varias.detalle(false)),
            json!({ "responsables": [4, 7] })
        );
        assert_eq!(
            Value::Object(varias.detalle(true)),
            json!({ "responsables_anteriores": [4, 7] })
        );
        let equipo = ACargoPedido::Equipo(2);
        assert_eq!(
            Value::Object(equipo.detalle(false)),
            json!({ "para_equipo": true, "equipo_id": 2 })
        );
        assert_eq!(
            Value::Object(equipo.detalle(true)),
            json!({ "para_equipo_anterior": true, "equipo_anterior_id": 2 })
        );
    }
}
