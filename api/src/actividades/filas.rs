//! Filas de `series`, `pausas`, `ocurrencias` y subtareas tal como llegan de D1, y su conversión a los
//! tipos del motor de recurrencia. Un dato que no se puede convertir es `Interno`.

use super::a_cargo::{ACargo, ResponsableSerie};
use super::cuerpo::fecha_estricta;
use super::vista::CategoriaItem;
use crate::error::{ErrorApi, Resultado};
use crate::permisos::DatosSerie;
use crate::recurrencia::{
    CamposRegla, ErrorRegla, Estado, Festivos, Pausa, Registro, Regla, Resueltas, Serie, SiNoHabil,
    la_que_toca, toca_sin_pausas,
};
use crate::reloj;
use chrono::NaiveDate;
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::Arc;

/// Fila de `series` (booleanos como 0/1). Quién está a cargo no viene en la fila: lo llena
/// [`llenar_a_cargo`] con las filas de `responsables_serie` (o el equipo de la serie).
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct FilaSerie {
    pub id: i64,
    pub titulo: String,
    pub descripcion: Option<String>,
    pub prioridad: String,
    pub hora: Option<String>,
    pub duracion_min: Option<i64>,
    pub regla_tipo: String,
    pub regla_intervalo: Option<i64>,
    pub regla_dias_semana: Option<i64>,
    pub regla_dia_mes: Option<i64>,
    pub regla_posicion: Option<i64>,
    pub regla_mes: Option<i64>,
    pub fecha_inicio: String,
    pub fecha_fin: Option<String>,
    pub arrastrar: i64,
    pub creador_id: i64,
    pub equipo_id: Option<i64>,
    pub creado_en: String,
    /// Nombre del equipo de la serie (`s.equipo_id`, JOIN); `None` si no tiene o la consulta no
    /// lo carga.
    #[serde(default)]
    pub equipo_nombre: Option<String>,
    /// Categoría (JOIN); los tres en `None` mientras las consultas no los carguen.
    #[serde(default)]
    pub categoria_id: Option<i64>,
    #[serde(default)]
    pub categoria_nombre: Option<String>,
    #[serde(default)]
    pub categoria_color: Option<String>,
    /// Nombre del creador (JOIN a `usuarios`); vacío mientras las consultas no lo carguen.
    #[serde(default)]
    pub creador_nombre: String,
    /// Instante en que se eliminó; `None` si sigue vigente.
    #[serde(default)]
    pub eliminada_en: Option<String>,
    /// Serie de la que salió al cortar "esta y las siguientes".
    #[serde(default)]
    pub serie_origen_id: Option<i64>,
    /// 1 si la serie es de un equipo entero (`equipo_id` es ese equipo).
    pub para_equipo: i64,
    /// Días naturales para terminar cada ocurrencia (1–31, cuenta el de inicio).
    pub plazo_dias: i64,
    /// Qué pasa con una fecha que cae en día no hábil ([`SiNoHabil`]).
    pub si_no_habil: String,
    /// Personas o equipo a cargo; no viene de la fila: lo llena [`llenar_a_cargo`] al cargar.
    /// `None` si no se cargó o los datos no alcanzan (ver [`FilaSerie::a_cargo`]).
    #[serde(skip)]
    pub a_cargo: Option<ACargo>,
    /// Sus fechas ya resueltas, que el motor no recalcula; no viene de la fila: lo llena
    /// [`llenar_resueltas`] al cargar. Con ellas todas las rutas ven las mismas fechas.
    #[serde(skip)]
    pub resueltas: Arc<Resueltas>,
}

/// Un responsable de una serie (`responsables_serie` con JOIN a `usuarios`), con su equipo
/// ACTUAL.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct FilaResponsable {
    pub serie_id: i64,
    pub id: i64,
    pub nombre: String,
    pub equipo_id: Option<i64>,
}

/// Fila de `pertenencias` con JOIN a `usuarios`: el nombre, si la cuenta está activa y su
/// equipo ACTUAL.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct FilaPertenencia {
    pub usuario_id: i64,
    pub nombre: String,
    pub equipo_id: i64,
    pub desde: String,
    pub hasta: Option<String>,
    pub activo: i64,
    pub equipo_actual: Option<i64>,
}

/// Llena `a_cargo` de cada serie: en una de equipo (`para_equipo == 1`), su `equipo_id` con
/// `equipo_nombre`; en otra, sus filas de `responsables`. Si no alcanza (una de equipo sin
/// equipo o sin su nombre, una personal sin responsables, un `para_equipo` raro), la deja en
/// `None`: quien la necesite responde `Interno` con [`FilaSerie::a_cargo`].
pub fn llenar_a_cargo(series: &mut [FilaSerie], responsables: &[FilaResponsable]) {
    let mut por_serie: HashMap<i64, Vec<ResponsableSerie>> = HashMap::new();
    for r in responsables {
        por_serie
            .entry(r.serie_id)
            .or_default()
            .push(ResponsableSerie {
                id: r.id,
                nombre: r.nombre.clone(),
                equipo_id: r.equipo_id,
            });
    }
    for serie in series {
        serie.a_cargo = match serie.para_equipo {
            1 => serie
                .equipo_id
                .zip(serie.equipo_nombre.clone())
                .map(|(id, nombre)| ACargo::Equipo { id, nombre }),
            0 => por_serie
                .get(&serie.id)
                .filter(|personas| !personas.is_empty())
                .map(|personas| ACargo::Personas(personas.clone())),
            _ => None,
        };
    }
}

/// Lo que una fila de `ocurrencias` dice de si la fecha ya se resolvió y en qué día tocaba.
#[derive(Debug, Clone, Copy)]
pub struct Resuelta<'a> {
    pub serie_id: i64,
    pub fecha_original: &'a str,
    pub estado: &'a str,
    pub fecha_tocaba: Option<&'a str>,
}

impl<'a> From<&'a FilaOcurrencia> for Resuelta<'a> {
    fn from(fila: &'a FilaOcurrencia) -> Resuelta<'a> {
        Resuelta {
            serie_id: fila.serie_id,
            fecha_original: &fila.fecha_original,
            estado: &fila.estado,
            fecha_tocaba: fila.fecha_tocaba.as_deref(),
        }
    }
}

/// Llena `resueltas` de cada serie con las completadas y omitidas de `filas` (las demás se ignoran
/// y una fila repetida cuenta una vez): el día en que tocaban, como en [`la_que_toca`].
///
/// Solo guarda las que importan: las que tocaban en otro día que el original y, si la serie puede
/// mover o saltarse fechas, todas. Una fila ilegible no se guarda; la vista que la convierta dará el
/// error.
pub fn llenar_resueltas<'a, T: Into<Resuelta<'a>>>(
    series: &mut [FilaSerie],
    filas: impl IntoIterator<Item = T>,
    festivos: &Festivos,
) {
    let mut por_serie: HashMap<i64, Vec<Resuelta>> = HashMap::new();
    for fila in filas {
        let fila = fila.into();
        if Estado::desde_texto(fila.estado).is_some_and(Estado::resuelta) {
            por_serie.entry(fila.serie_id).or_default().push(fila);
        }
    }
    for serie in series {
        let suyas = por_serie.get(&serie.id).map_or(&[][..], Vec::as_slice);
        let puede_mover = !suyas.is_empty() && serie.puede_mover(festivos);
        let dias = suyas.iter().filter_map(|r| {
            let tocaba = r.fecha_tocaba.unwrap_or(r.fecha_original);
            if !puede_mover && tocaba == r.fecha_original {
                return None;
            }
            Some((fecha_de_bd(r.fecha_original)?, fecha_de_bd(tocaba)?))
        });
        serie.resueltas = Arc::new(Resueltas::de(dias));
    }
}

/// Fila de `subtareas`.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct FilaSubtarea {
    pub id: i64,
    pub serie_id: i64,
    pub titulo: String,
    pub orden: i64,
}

/// Fila de `subtareas_hechas`: la subtarea está hecha en esa ocurrencia.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct FilaHecha {
    pub ocurrencia_id: i64,
    pub subtarea_id: i64,
}

/// Fila de `pausas`.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct FilaPausa {
    /// 0 mientras las consultas no lo carguen.
    #[serde(default)]
    pub id: i64,
    pub serie_id: i64,
    pub desde: String,
    pub hasta: Option<String>,
}

/// Fila de `ocurrencias` (las columnas que usan las rutas).
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct FilaOcurrencia {
    /// 0 mientras las consultas no lo carguen.
    #[serde(default)]
    pub id: i64,
    pub serie_id: i64,
    pub fecha_original: String,
    pub estado: String,
    pub fecha_nueva: Option<String>,
    /// La fecha que tocaba al completarla u omitirla; `None`, la original.
    #[serde(default)]
    pub fecha_tocaba: Option<String>,
    /// `None` mientras las consultas no lo carguen.
    #[serde(default)]
    pub motivo: Option<String>,
    pub comentario: Option<String>,
    pub completada_en: Option<String>,
    pub version: i64,
    /// Id de quien la completó; `None` sin completar o mientras las consultas no lo carguen.
    #[serde(default)]
    pub completada_por: Option<i64>,
    /// Nombre de quien la completó; `None` mientras las consultas no lo carguen.
    #[serde(default)]
    pub completada_por_nombre: Option<String>,
}

impl FilaSerie {
    /// JSON de la serie en las respuestas de `/api/series`, con `a_cargo` (el Contrato). Sin
    /// `a_cargo`, `Interno`.
    pub fn json(&self) -> Resultado<Value> {
        Ok(json!({
            "id": self.id,
            "titulo": self.titulo,
            "descripcion": self.descripcion,
            "hora": self.hora,
            "duracion_min": self.duracion_min,
            "prioridad": self.prioridad,
            "regla_tipo": self.regla_tipo,
            "regla_intervalo": self.regla_intervalo,
            "regla_dias_semana": self.regla_dias_semana,
            "regla_dia_mes": self.regla_dia_mes,
            "regla_posicion": self.regla_posicion,
            "regla_mes": self.regla_mes,
            "fecha_inicio": self.fecha_inicio,
            "fecha_fin": self.fecha_fin,
            "arrastrar": self.arrastrar == 1,
            "plazo_dias": self.plazo_dias,
            "si_no_habil": self.si_no_habil,
            "creador_id": self.creador_id,
            "a_cargo": self.a_cargo()?.json(),
            "equipo_id": self.equipo_id,
            "creado_en": self.creado_en,
        }))
    }

    /// JSON de la serie en `GET /api/series`: el de [`FilaSerie::json`] con la categoría, el
    /// nombre del creador y si es asignada. Sin `a_cargo`, `Interno`.
    pub fn json_lista(&self) -> Resultado<Value> {
        let mut valor = self.json()?;
        if let Value::Object(mapa) = &mut valor {
            mapa.insert("categoria".to_string(), json!(self.categoria()));
            mapa.insert("creador_nombre".to_string(), json!(self.creador_nombre));
            mapa.insert("asignada".to_string(), json!(self.asignada()?));
        }
        Ok(valor)
    }

    /// JSON de la serie en su detalle: el de [`FilaSerie::json_lista`] con la eliminación, el
    /// origen y el nombre del equipo de la serie (`equipo_nombre`, tal cual o `null`; la web le
    /// antepone "Equipo" si hace falta, como `nombre_de_equipo`).
    pub fn json_detalle(&self) -> Resultado<Value> {
        let mut valor = self.json_lista()?;
        if let Value::Object(mapa) = &mut valor {
            mapa.insert("eliminada".to_string(), json!(self.eliminada()));
            mapa.insert("equipo_nombre".to_string(), json!(self.equipo_nombre));
            mapa.insert("serie_origen_id".to_string(), json!(self.serie_origen_id));
        }
        Ok(valor)
    }

    /// Quién está a cargo; si no se cargó, `Interno` (nunca se supone nada).
    pub fn a_cargo(&self) -> Resultado<&ACargo> {
        self.a_cargo
            .as_ref()
            .ok_or_else(|| ErrorApi::Interno(format!("serie {}: a cargo sin cargar", self.id)))
    }

    /// A cargo no es exactamente `[creador]`.
    pub fn asignada(&self) -> Resultado<bool> {
        Ok(match self.a_cargo()? {
            ACargo::Personas(personas) => {
                !(personas.len() == 1 && personas[0].id == self.creador_id)
            }
            ACargo::Equipo { .. } => true,
        })
    }

    /// Equipo de los responsables: en una serie de equipo, su `equipo_id`; si no, el equipo
    /// ACTUAL común de todos los responsables, o `None` si no hay uno común.
    pub fn equipo_actual(&self) -> Resultado<Option<i64>> {
        if self.para_equipo == 1 {
            return Ok(self.equipo_id);
        }
        Ok(match self.a_cargo()? {
            ACargo::Equipo { id, .. } => Some(*id),
            ACargo::Personas(personas) => {
                let primero = personas.first().and_then(|p| p.equipo_id);
                primero.filter(|e| personas.iter().all(|p| p.equipo_id == Some(*e)))
            }
        })
    }

    /// Equipo de la serie cuando su `a_cargo` no cambia (un corte sin otra lista, o la
    /// categoría de una edición): el [`equipo_actual`](Self::equipo_actual) común o, si los
    /// responsables ya están en equipos distintos, el `equipo_id` que la serie ya tenía (así
    /// no queda sin equipo ni pierde su categoría).
    pub fn equipo_sin_cambio(&self) -> Resultado<Option<i64>> {
        Ok(self.equipo_actual()?.or(self.equipo_id))
    }

    /// Tiene `eliminada_en`.
    pub fn eliminada(&self) -> bool {
        self.eliminada_en.is_some()
    }

    /// Su categoría, si la cargó la consulta.
    pub fn categoria(&self) -> Option<CategoriaItem> {
        match (
            &self.categoria_id,
            &self.categoria_nombre,
            &self.categoria_color,
        ) {
            (Some(id), Some(nombre), Some(color)) => Some(CategoriaItem {
                id: *id,
                nombre: nombre.clone(),
                color: color.clone(),
            }),
            _ => None,
        }
    }

    /// Lo que importa para autorizar sobre esta serie; sin `a_cargo`, `Interno`.
    pub fn datos_permiso(&self) -> Resultado<DatosSerie> {
        Ok(DatosSerie {
            creador_id: self.creador_id,
            a_cargo: self.a_cargo()?.permiso(),
        })
    }

    fn regla(&self) -> Result<Regla, ErrorRegla> {
        Regla::desde_campos(&CamposRegla {
            tipo: self.regla_tipo.clone(),
            intervalo: self.regla_intervalo,
            dias_semana: self.regla_dias_semana,
            dia_mes: self.regla_dia_mes,
            posicion: self.regla_posicion,
            mes: self.regla_mes,
        })
    }

    /// Si con estos festivos alguna de sus fechas puede saltarse o moverse.
    fn puede_mover(&self, festivos: &Festivos) -> bool {
        self.si_no_habil != SiNoHabil::Igual.como_texto()
            && (*festivos != Festivos::default()
                || self.regla().is_ok_and(|r| r.le_afecta_fin_de_semana()))
    }

    /// La serie del motor con sus pausas, la lista de festivos y sus fechas ya resueltas.
    pub fn serie(&self, pausas: &[&FilaPausa], festivos: &Arc<Festivos>) -> Resultado<Serie> {
        let sin_pausas = Serie::try_from(self)?;
        let pausas = pausas
            .iter()
            .map(|p| Pausa::try_from(*p))
            .collect::<Resultado<Vec<_>>>()?;
        Serie::nueva(
            sin_pausas.regla,
            sin_pausas.fecha_inicio,
            sin_pausas.fecha_fin,
            pausas,
            sin_pausas.arrastrar,
        )
        .map_err(|e| ErrorApi::Interno(format!("pausas de la serie {}: {e:?}", self.id)))?
        .con_plazo(sin_pausas.plazo_dias)
        .map_err(|e| ErrorApi::Interno(format!("plazo de la serie {}: {e:?}", self.id)))
        .map(|serie| {
            serie
                .con_habiles(sin_pausas.si_no_habil, Arc::clone(festivos))
                .con_resueltas(Arc::clone(&self.resueltas))
        })
    }
}

impl TryFrom<&FilaSerie> for Serie {
    type Error = ErrorApi;

    /// La serie del motor, sin pausas, festivos ni fechas resueltas.
    fn try_from(fila: &FilaSerie) -> Resultado<Serie> {
        let corrupta = |que: &str| ErrorApi::Interno(format!("serie {}: {que}", fila.id));
        let regla = fila
            .regla()
            .map_err(|e| corrupta(&format!("regla inválida ({e:?})")))?;
        let inicio = fecha_de_bd(&fila.fecha_inicio).ok_or_else(|| corrupta("fecha_inicio"))?;
        let fin = fila
            .fecha_fin
            .as_deref()
            .map(|t| fecha_de_bd(t).ok_or_else(|| corrupta("fecha_fin")))
            .transpose()?;
        let arrastrar = match fila.arrastrar {
            0 => false,
            1 => true,
            _ => return Err(corrupta("arrastrar")),
        };
        let plazo = u32::try_from(fila.plazo_dias).map_err(|_| corrupta("plazo_dias"))?;
        let si_no_habil =
            SiNoHabil::desde_texto(&fila.si_no_habil).ok_or_else(|| corrupta("si_no_habil"))?;
        Ok(Serie::nueva(regla, inicio, fin, Vec::new(), arrastrar)
            .map_err(|e| corrupta(&format!("fechas ({e:?})")))?
            .con_plazo(plazo)
            .map_err(|_| corrupta("plazo_dias"))?
            .con_habiles(si_no_habil, Arc::default()))
    }
}

impl TryFrom<&FilaPausa> for Pausa {
    type Error = ErrorApi;

    fn try_from(fila: &FilaPausa) -> Resultado<Pausa> {
        let corrupta = || ErrorApi::Interno(format!("pausa de la serie {}", fila.serie_id));
        Ok(Pausa {
            desde: fecha_de_bd(&fila.desde).ok_or_else(corrupta)?,
            hasta: fila
                .hasta
                .as_deref()
                .map(|t| fecha_de_bd(t).ok_or_else(corrupta))
                .transpose()?,
        })
    }
}

impl FilaOcurrencia {
    /// El registro del motor; `completada_el` es la fecha local (en `zona`) de `completada_en`.
    pub fn registro(&self, zona: &str) -> Resultado<Registro> {
        Ok(Registro {
            completada_el: self
                .completada_en
                .as_deref()
                .map(|t| reloj::fecha_local(t, zona))
                .transpose()?,
            ..self.sin_cierre()?
        })
    }

    /// El día en que toca en `serie`, sin mirar las pausas ([`la_que_toca`]): el que decide quién
    /// la cubre y si es de quien pertenece al equipo.
    pub fn toca(&self, serie: &Serie) -> Resultado<NaiveDate> {
        Ok(la_que_toca(serie, &self.sin_cierre()?))
    }

    /// El registro sin `completada_el`, que es lo único que necesita la zona.
    fn sin_cierre(&self) -> Resultado<Registro> {
        let corrupta = |que: &str| {
            ErrorApi::Interno(format!(
                "ocurrencia {} de la serie {}: {que}",
                self.fecha_original, self.serie_id
            ))
        };
        Ok(Registro {
            fecha_original: fecha_de_bd(&self.fecha_original)
                .ok_or_else(|| corrupta("fecha_original"))?,
            estado: Estado::desde_texto(&self.estado).ok_or_else(|| corrupta("estado"))?,
            fecha_nueva: self
                .fecha_nueva
                .as_deref()
                .map(|t| fecha_de_bd(t).ok_or_else(|| corrupta("fecha_nueva")))
                .transpose()?,
            completada_el: None,
            tocaba: self
                .fecha_tocaba
                .as_deref()
                .map(|t| fecha_de_bd(t).ok_or_else(|| corrupta("fecha_tocaba")))
                .transpose()?,
        })
    }
}

/// El día en que toca `fecha_original` en `serie`, con su fila si la tiene ([`FilaOcurrencia::toca`]).
/// No mira las pausas; la original, si la serie no la genera.
pub fn toca_de(
    serie: &Serie,
    fecha_original: NaiveDate,
    existente: Option<&FilaOcurrencia>,
) -> Resultado<NaiveDate> {
    match existente {
        Some(fila) => fila.toca(serie),
        None => Ok(toca_sin_pausas(serie, fecha_original).unwrap_or(fecha_original)),
    }
}

/// Fecha guardada en D1 (mismo formato estricto que la entrada).
fn fecha_de_bd(texto: &str) -> Option<NaiveDate> {
    fecha_estricta(texto)
}

#[cfg(test)]
mod pruebas {
    use super::*;
    use crate::actividades::pruebas_vista::fila;
    use crate::permisos::{ACargoPermiso, Persona};

    fn persona(id: i64, nombre: &str, equipo_id: Option<i64>) -> ResponsableSerie {
        ResponsableSerie {
            id,
            nombre: nombre.to_string(),
            equipo_id,
        }
    }

    /// La serie 1 (creada por Ana, 7) a cargo de estas personas.
    fn de(personas: Vec<ResponsableSerie>) -> FilaSerie {
        FilaSerie {
            a_cargo: Some(ACargo::Personas(personas)),
            ..fila(1)
        }
    }

    fn del_equipo(equipo: i64) -> FilaSerie {
        FilaSerie {
            para_equipo: 1,
            equipo_id: Some(equipo),
            equipo_nombre: Some("Soporte".to_string()),
            a_cargo: Some(ACargo::Equipo {
                id: equipo,
                nombre: "Soporte".to_string(),
            }),
            ..fila(1)
        }
    }

    fn sin_cargar() -> FilaSerie {
        FilaSerie {
            a_cargo: None,
            ..fila(1)
        }
    }

    fn es_interno<T: std::fmt::Debug>(resultado: Resultado<T>) -> bool {
        matches!(resultado, Err(ErrorApi::Interno(_)))
    }

    #[test]
    fn el_plazo_guardado_llega_a_la_serie_y_al_json() {
        let diaria_de_3 = FilaSerie {
            regla_intervalo: Some(3),
            plazo_dias: 3,
            ..fila(1)
        };
        assert_eq!(Serie::try_from(&diaria_de_3).unwrap().plazo_dias, 3);
        assert_eq!(
            diaria_de_3.serie(&[], &Arc::default()).unwrap().plazo_dias,
            3
        );
        assert_eq!(diaria_de_3.json().unwrap()["plazo_dias"], 3);
    }

    #[test]
    fn un_plazo_guardado_que_no_cabe_es_interno() {
        for plazo in [0, -1, 32, 2] {
            let mala = FilaSerie {
                plazo_dias: plazo,
                ..fila(1)
            };
            assert!(es_interno(Serie::try_from(&mala)), "plazo {plazo}");
            assert!(
                es_interno(mala.serie(&[], &Arc::default())),
                "plazo {plazo}"
            );
        }
    }

    #[test]
    fn asignada_si_no_es_exactamente_el_creador() {
        assert!(!de(vec![persona(7, "Ana", Some(4))]).asignada().unwrap());
        assert!(
            de(vec![
                persona(7, "Ana", Some(4)),
                persona(8, "Iván", Some(4))
            ])
            .asignada()
            .unwrap()
        );
        assert!(de(vec![persona(8, "Iván", Some(4))]).asignada().unwrap());
        assert!(del_equipo(4).asignada().unwrap());
        assert!(es_interno(sin_cargar().asignada()));
    }

    #[test]
    fn equipo_actual_comun_o_el_de_la_serie() {
        assert_eq!(
            de(vec![
                persona(7, "Ana", Some(4)),
                persona(8, "Iván", Some(4))
            ])
            .equipo_actual()
            .unwrap(),
            Some(4)
        );
        // Uno ya está en otro equipo, o sin equipo: no hay común.
        assert_eq!(
            de(vec![
                persona(7, "Ana", Some(4)),
                persona(8, "Iván", Some(5))
            ])
            .equipo_actual()
            .unwrap(),
            None
        );
        assert_eq!(
            de(vec![persona(7, "Ana", None), persona(8, "Iván", None)])
                .equipo_actual()
                .unwrap(),
            None
        );
        assert_eq!(
            de(vec![persona(7, "Ana", None)]).equipo_actual().unwrap(),
            None
        );
        // De equipo: su `equipo_id`, sin mirar a nadie.
        assert_eq!(del_equipo(9).equipo_actual().unwrap(), Some(9));
        assert!(es_interno(sin_cargar().equipo_actual()));
    }

    #[test]
    fn equipo_sin_cambio_conserva_el_de_la_serie_si_no_hay_comun() {
        let separados = FilaSerie {
            equipo_id: Some(4),
            ..de(vec![
                persona(7, "Ana", Some(4)),
                persona(8, "Iván", Some(5)),
            ])
        };
        assert_eq!(separados.equipo_sin_cambio().unwrap(), Some(4));
        // Con un equipo común manda el actual, aunque la serie guarde otro.
        let mudados = FilaSerie {
            equipo_id: Some(4),
            ..de(vec![
                persona(7, "Ana", Some(5)),
                persona(8, "Iván", Some(5)),
            ])
        };
        assert_eq!(mudados.equipo_sin_cambio().unwrap(), Some(5));
        assert_eq!(del_equipo(9).equipo_sin_cambio().unwrap(), Some(9));
        assert!(es_interno(sin_cargar().equipo_sin_cambio()));
    }

    #[test]
    fn datos_permiso_desde_a_cargo() {
        let lista = de(vec![persona(7, "Ana", Some(4)), persona(8, "Iván", None)]);
        assert_eq!(
            lista.datos_permiso().unwrap(),
            DatosSerie {
                creador_id: 7,
                a_cargo: ACargoPermiso::Personas(vec![
                    Persona {
                        id: 7,
                        equipo_id: Some(4)
                    },
                    Persona {
                        id: 8,
                        equipo_id: None
                    },
                ]),
            }
        );
        assert_eq!(
            del_equipo(3).datos_permiso().unwrap(),
            DatosSerie {
                creador_id: 7,
                a_cargo: ACargoPermiso::Equipo(3),
            }
        );
        // Sin cargar no se supone el `responsable_id`.
        assert!(es_interno(sin_cargar().datos_permiso()));
        assert!(es_interno(sin_cargar().json_lista()));
    }

    #[test]
    fn llenar_a_cargo_por_serie_o_con_el_equipo() {
        let responsable = |serie_id, id, nombre: &str, equipo_id| FilaResponsable {
            serie_id,
            id,
            nombre: nombre.to_string(),
            equipo_id,
        };
        let mut series = vec![
            sin_cargar(),
            FilaSerie {
                a_cargo: None,
                ..del_equipo(4)
            },
            FilaSerie {
                id: 3,
                a_cargo: None,
                ..fila(3)
            },
            // De equipo sin el nombre del equipo: no alcanza.
            FilaSerie {
                id: 4,
                para_equipo: 1,
                equipo_nombre: None,
                a_cargo: None,
                ..fila(4)
            },
        ];
        let series_2 = FilaSerie {
            id: 2,
            ..series[1].clone()
        };
        series[1] = series_2;
        llenar_a_cargo(
            &mut series,
            &[
                responsable(1, 7, "Ana", Some(4)),
                responsable(1, 8, "Iván", Some(5)),
                // Una fila de otra serie (la 2 es de equipo: se ignora).
                responsable(2, 9, "Luis", Some(4)),
            ],
        );
        assert_eq!(
            series[0].a_cargo,
            Some(ACargo::Personas(vec![
                persona(7, "Ana", Some(4)),
                persona(8, "Iván", Some(5)),
            ]))
        );
        assert_eq!(
            series[1].a_cargo,
            Some(ACargo::Equipo {
                id: 4,
                nombre: "Soporte".to_string()
            })
        );
        // Personal sin responsables y de equipo sin nombre: sin cargar.
        assert_eq!(series[2].a_cargo, None);
        assert_eq!(series[3].a_cargo, None);
    }
}
