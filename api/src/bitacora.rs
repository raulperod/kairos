//! Filtros de la consulta de la bitácora (reglas puras).

use crate::actividades::DIAS_MAXIMOS_SEGUIMIENTO;
use crate::actividades::alcance::{id_positivo, rango_con_tope};
use crate::entrada::validacion;
use crate::error::Resultado;
use chrono::NaiveDate;

/// Entradas por página de la bitácora.
pub const ENTRADAS_POR_PAGINA: usize = 50;

/// Familia de acciones de la bitácora.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GrupoBitacora {
    Sesiones,
    /// Lecturas que se registran: exportar un reporte y consultar la bitácora.
    Consultas,
    Cuentas,
    Actividades,
    Ocurrencias,
    Categorias,
    /// Apps de IA conectadas por el MCP: autorizar y revocar.
    Conexiones,
    /// Ausencias y suplencias: pedir, registrar, decidir, editar y cancelar.
    Ausencias,
    /// Respaldos de la base: bajarlos.
    Respaldo,
    /// Festivos: agregar, renombrar y quitar.
    Festivos,
    /// Todo menos [`GrupoBitacora::Sesiones`], [`GrupoBitacora::Consultas`] y
    /// [`GrupoBitacora::Respaldo`]: los cambios que alguien hizo en los datos.
    Cambios,
}

impl GrupoBitacora {
    /// `sesiones`, `consultas`, `cuentas`, `actividades`, `ocurrencias`, `categorias`,
    /// `conexiones`, `ausencias`, `respaldo`, `festivos` o `cambios`.
    pub fn desde_texto(t: &str) -> Option<Self> {
        match t {
            "sesiones" => Some(Self::Sesiones),
            "consultas" => Some(Self::Consultas),
            "cuentas" => Some(Self::Cuentas),
            "actividades" => Some(Self::Actividades),
            "ocurrencias" => Some(Self::Ocurrencias),
            "categorias" => Some(Self::Categorias),
            "conexiones" => Some(Self::Conexiones),
            "ausencias" => Some(Self::Ausencias),
            "respaldo" => Some(Self::Respaldo),
            "festivos" => Some(Self::Festivos),
            "cambios" => Some(Self::Cambios),
            _ => None,
        }
    }

    /// El nombre con el que se pide (el inverso de [`Self::desde_texto`]).
    pub fn como_texto(&self) -> &'static str {
        match self {
            Self::Sesiones => "sesiones",
            Self::Consultas => "consultas",
            Self::Cuentas => "cuentas",
            Self::Actividades => "actividades",
            Self::Ocurrencias => "ocurrencias",
            Self::Categorias => "categorias",
            Self::Conexiones => "conexiones",
            Self::Ausencias => "ausencias",
            Self::Respaldo => "respaldo",
            Self::Festivos => "festivos",
            Self::Cambios => "cambios",
        }
    }

    /// ¿Los patrones dicen lo que NO entra (`NOT LIKE`) en vez de lo que entra?
    pub fn excluye(&self) -> bool {
        matches!(self, Self::Cambios)
    }

    /// Patrones LIKE de `accion`. Constantes del código, nunca texto del usuario. En
    /// [`GrupoBitacora::Cambios`] son los que se EXCLUYEN (ver [`Self::excluye`]).
    pub fn patrones(&self) -> &'static [&'static str] {
        match self {
            Self::Sesiones => &["sesion.%", "contrasena.%", "totp.%"],
            Self::Consultas => &["reporte.%", "auditoria.%"],
            Self::Cambios => &[
                "sesion.%",
                "contrasena.%",
                "totp.%",
                "reporte.%",
                "auditoria.%",
                "respaldo.%",
            ],
            Self::Cuentas => &["equipo.%", "usuario.%"],
            Self::Actividades => &["serie.%", "subtarea.%"],
            Self::Ocurrencias => &["ocurrencia.%"],
            Self::Categorias => &["categoria.%"],
            Self::Conexiones => &["mcp.%"],
            Self::Ausencias => &["ausencia.%"],
            Self::Respaldo => &["respaldo.%"],
            Self::Festivos => &["festivo.%"],
        }
    }
}

/// Filtros ya validados de una consulta de la bitácora.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FiltrosBitacora {
    pub desde: NaiveDate,
    pub hasta: NaiveDate,
    pub usuario_id: Option<i64>,
    pub grupo: Option<GrupoBitacora>,
    /// Paginación: solo entradas con id menor a este.
    pub antes: Option<i64>,
}

/// `detalle` de la entrada `auditoria.ver`: el periodo y, si se pusieron, la cuenta y el grupo.
pub fn detalle_consulta(filtros: &FiltrosBitacora) -> String {
    let mut detalle = serde_json::json!({
        "desde": filtros.desde.to_string(),
        "hasta": filtros.hasta.to_string(),
    });
    if let Some(id) = filtros.usuario_id {
        detalle["usuario_id"] = id.into();
    }
    if let Some(grupo) = filtros.grupo {
        detalle["grupo"] = grupo.como_texto().into();
    }
    detalle.to_string()
}

/// Id positivo opcional; vacío o ausente es `None`.
fn id_opcional(texto: Option<&str>, campo: &str) -> Resultado<Option<i64>> {
    match texto {
        None | Some("") => Ok(None),
        Some(t) => id_positivo(t, campo).map(Some),
    }
}

/// Parámetros `desde`, `hasta` (obligatorios, hasta 366 días), `usuario`, `grupo`, `antes` (id positivo).
pub fn filtros_bitacora(
    desde: Option<&str>,
    hasta: Option<&str>,
    usuario: Option<&str>,
    grupo: Option<&str>,
    antes: Option<&str>,
) -> Resultado<FiltrosBitacora> {
    let (desde, hasta) = rango_con_tope(desde, hasta, DIAS_MAXIMOS_SEGUIMIENTO)?;
    let usuario_id = id_opcional(usuario, "usuario")?;
    let grupo = match grupo {
        None | Some("") => None,
        Some(t) => Some(
            GrupoBitacora::desde_texto(t)
                .ok_or_else(|| validacion("El grupo no es válido", "grupo"))?,
        ),
    };
    let antes = id_opcional(antes, "antes")?;
    Ok(FiltrosBitacora {
        desde,
        hasta,
        usuario_id,
        grupo,
        antes,
    })
}

/// Lo que una entrada de la bitácora menciona, para ponerle el nombre actual.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct IdsMencionados {
    pub equipo: Option<i64>,
    pub categoria: Option<i64>,
    /// La cuenta AFECTADA (la que se crea, edita o recibe la actividad), no quien actúa: de
    /// quien actúa ya viene `usuario_nombre`.
    pub cuenta: Option<i64>,
    pub actividad: Option<i64>,
    /// Las personas a cargo de `detalle.responsables` (`serie.crear`, `serie.cortar`), en el
    /// orden guardado; los ids que no son enteros positivos se saltan.
    pub responsables: Vec<i64>,
}

fn id_del_detalle(detalle: &serde_json::Value, clave: &str) -> Option<i64> {
    detalle.get(clave)?.as_i64().filter(|n| *n > 0)
}

/// Qué ids nombra una entrada: a lo sumo uno de cada cosa, más la lista de responsables. Las
/// mismas claves que lee
/// `describirEntrada.ts`:
/// - equipo: `entidad = equipo` → `entidad_id`; si no, `detalle.equipo_id` (`categoria.*`,
///   `usuario.crear` y `usuario.editar`);
/// - categoría: `entidad = categoria` → `entidad_id`; si no, `detalle.categoria_id`;
/// - cuenta: `usuario.*` → `entidad_id` (en `sesion.*`, `contrasena.*` y `totp.*` es quien
///   actúa y no se nombra); `ausencia.*` → `detalle.usuario_id` (la persona ausente); si no,
///   `detalle.responsable_id` (entradas viejas de `serie.crear` y `serie.cortar`);
/// - actividad: `entidad = serie` → `entidad_id`; si no, `detalle.serie_id` (`ocurrencia.*`);
/// - responsables: `detalle.responsables` (`serie.crear`, `serie.cortar`). Una serie del
///   equipo entero no trae lista: la nombra `detalle.equipo_id`.
pub fn ids_mencionados(
    accion: &str,
    entidad: &str,
    entidad_id: Option<i64>,
    detalle: &serde_json::Value,
) -> IdsMencionados {
    let propio = entidad_id.filter(|n| *n > 0);
    let de = |nombre: &str| if entidad == nombre { propio } else { None };
    let cuenta_propia = if accion.starts_with("usuario.") {
        de("usuario")
    } else if accion.starts_with("ausencia.") {
        id_del_detalle(detalle, "usuario_id")
    } else {
        None
    };
    IdsMencionados {
        equipo: de("equipo").or_else(|| id_del_detalle(detalle, "equipo_id")),
        categoria: de("categoria").or_else(|| id_del_detalle(detalle, "categoria_id")),
        cuenta: cuenta_propia.or_else(|| id_del_detalle(detalle, "responsable_id")),
        actividad: de("serie").or_else(|| id_del_detalle(detalle, "serie_id")),
        responsables: responsables_del_detalle(detalle),
    }
}

fn responsables_del_detalle(detalle: &serde_json::Value) -> Vec<i64> {
    let Some(lista) = detalle
        .get("responsables")
        .and_then(serde_json::Value::as_array)
    else {
        return Vec::new();
    };
    lista
        .iter()
        .filter_map(serde_json::Value::as_i64)
        .filter(|n| *n > 0)
        .collect()
}

#[cfg(test)]
mod pruebas {
    use super::*;
    use crate::error::{ErrorApi, Resultado};

    fn campo_de<T: std::fmt::Debug>(r: Resultado<T>) -> Option<String> {
        match r {
            Err(ErrorApi::Validacion { campo, .. }) => campo,
            otro => panic!("se esperaba validación: {otro:?}"),
        }
    }

    const GRUPOS: [GrupoBitacora; 10] = [
        GrupoBitacora::Sesiones,
        GrupoBitacora::Consultas,
        GrupoBitacora::Cuentas,
        GrupoBitacora::Actividades,
        GrupoBitacora::Ocurrencias,
        GrupoBitacora::Categorias,
        GrupoBitacora::Conexiones,
        GrupoBitacora::Ausencias,
        GrupoBitacora::Respaldo,
        GrupoBitacora::Festivos,
    ];

    /// Acciones que existen hoy en la bitácora.
    const ACCIONES: [&str; 48] = [
        "sesion.inicio",
        "sesion.cierre",
        "sesion.fallo",
        "sesion.bloqueo",
        "contrasena.cambio",
        "totp.activar",
        "totp.desactivar",
        "equipo.crear",
        "equipo.editar",
        "usuario.crear",
        "usuario.editar",
        "usuario.restablecer_contrasena",
        "usuario.restablecer_totp",
        "categoria.crear",
        "categoria.editar",
        "categoria.eliminar",
        "serie.crear",
        "serie.editar",
        "serie.cortar",
        "serie.eliminar",
        "serie.pausar",
        "serie.reanudar",
        "serie.quitar_pausa",
        "ocurrencia.completar",
        "ocurrencia.comentar",
        "ocurrencia.reabrir",
        "ocurrencia.posponer",
        "ocurrencia.omitir",
        "ocurrencia.subtarea",
        "subtarea.agregar",
        "subtarea.renombrar",
        "subtarea.eliminar",
        "subtarea.reordenar",
        "reporte.exportar",
        "auditoria.ver",
        "mcp.autorizar",
        "mcp.revocar",
        "ausencia.solicitar",
        "ausencia.registrar",
        "ausencia.aprobar",
        "ausencia.rechazar",
        "ausencia.editar",
        "ausencia.cancelar",
        "ausencia.retirar",
        "respaldo.descargar",
        "festivo.agregar",
        "festivo.renombrar",
        "festivo.quitar",
    ];

    /// ¿Coincide la acción con un patrón LIKE de la forma `prefijo%`?
    fn coincide(patron: &str, accion: &str) -> bool {
        accion.starts_with(patron.trim_end_matches('%'))
    }

    #[test]
    fn grupos_cubren_todas_las_acciones() {
        for accion in ACCIONES {
            let en_cuantos = GRUPOS
                .iter()
                .filter(|g| g.patrones().iter().any(|p| coincide(p, accion)))
                .count();
            assert_eq!(en_cuantos, 1, "{accion} debe caer en exactamente un grupo");
        }
    }

    #[test]
    fn cambios_es_todo_menos_sesiones_consultas_y_respaldos() {
        let g = GrupoBitacora::Cambios;
        assert!(g.excluye());
        let mut esperados = GrupoBitacora::Sesiones.patrones().to_vec();
        esperados.extend_from_slice(GrupoBitacora::Consultas.patrones());
        esperados.extend_from_slice(GrupoBitacora::Respaldo.patrones());
        assert_eq!(g.patrones(), esperados.as_slice());
        // Bajar el respaldo no es un cambio: sale en «respaldo» y no en «cambios».
        let excluido = |accion| g.patrones().iter().any(|p| coincide(p, accion));
        assert!(excluido("respaldo.descargar"));
        assert!(
            GrupoBitacora::Respaldo
                .patrones()
                .iter()
                .any(|p| coincide(p, "respaldo.descargar"))
        );
        assert!(!GRUPOS.iter().any(|g| g.excluye()));
        assert_eq!(GrupoBitacora::desde_texto("cambios"), Some(g));
    }

    #[test]
    fn consultas_agrupa_exportaciones_y_lecturas_de_la_bitacora() {
        let g = GrupoBitacora::Consultas;
        for accion in ["reporte.exportar", "auditoria.ver"] {
            assert!(g.patrones().iter().any(|p| coincide(p, accion)), "{accion}");
        }
    }

    fn ids(accion: &str, entidad: &str, id: Option<i64>, detalle: &str) -> IdsMencionados {
        ids_mencionados(accion, entidad, id, &serde_json::from_str(detalle).unwrap())
    }

    #[test]
    fn ids_de_categorias_equipos_cuentas_y_actividades() {
        let vacio = IdsMencionados::default();
        assert_eq!(
            ids(
                "categoria.crear",
                "categoria",
                Some(3),
                r#"{"equipo_id":2}"#
            ),
            IdsMencionados {
                equipo: Some(2),
                categoria: Some(3),
                ..vacio.clone()
            }
        );
        assert_eq!(
            ids("equipo.editar", "equipo", Some(2), r#"{"nombre":"X"}"#),
            IdsMencionados {
                equipo: Some(2),
                ..vacio.clone()
            }
        );
        // La cuenta es la afectada; el equipo, el del detalle.
        assert_eq!(
            ids("usuario.editar", "usuario", Some(9), r#"{"equipo_id":2}"#),
            IdsMencionados {
                equipo: Some(2),
                cuenta: Some(9),
                ..vacio.clone()
            }
        );
        // Sin equipo (`null`): no menciona equipo.
        let sin = ids(
            "usuario.editar",
            "usuario",
            Some(9),
            r#"{"equipo_id":null}"#,
        );
        assert_eq!(sin.equipo, None);
        // Quien actúa en una sesión no es una cuenta mencionada.
        assert_eq!(ids("sesion.inicio", "usuario", Some(9), "{}"), vacio);
        assert_eq!(
            ids("serie.crear", "serie", Some(12), r#"{"responsable_id":5}"#),
            IdsMencionados {
                actividad: Some(12),
                cuenta: Some(5),
                ..vacio.clone()
            }
        );
        assert_eq!(
            ids(
                "ocurrencia.completar",
                "ocurrencia",
                Some(77),
                r#"{"serie_id":12}"#
            ),
            IdsMencionados {
                actividad: Some(12),
                ..vacio.clone()
            }
        );
        // Detalle sin lo esperado, o con tipos raros: nada.
        assert_eq!(
            ids("serie.editar", "serie", None, r#"{"serie_id":"x"}"#),
            vacio
        );
        assert_eq!(ids("ocurrencia.omitir", "ocurrencia", Some(1), "[]"), vacio);
    }

    #[test]
    fn serie_crear_con_lista_nombra_a_los_responsables() {
        assert_eq!(
            ids(
                "serie.crear",
                "serie",
                Some(12),
                r#"{"responsables":[5,3,8]}"#
            ),
            IdsMencionados {
                actividad: Some(12),
                responsables: vec![5, 3, 8],
                ..IdsMencionados::default()
            }
        );
        // Una serie del equipo entero nombra al equipo, no a personas.
        assert_eq!(
            ids(
                "serie.cortar",
                "serie",
                Some(12),
                r#"{"para_equipo":true,"equipo_id":4,"responsables_anteriores":[5]}"#
            ),
            IdsMencionados {
                equipo: Some(4),
                actividad: Some(12),
                ..IdsMencionados::default()
            }
        );
        // Ids raros en la lista se saltan; una lista que no es lista no nombra a nadie.
        assert_eq!(
            ids(
                "serie.crear",
                "serie",
                None,
                r#"{"responsables":[5,"x",0,-1]}"#
            )
            .responsables,
            vec![5]
        );
        assert!(
            ids("serie.crear", "serie", None, r#"{"responsables":5}"#)
                .responsables
                .is_empty()
        );
    }

    #[test]
    fn ausencia_nombra_a_la_persona_ausente() {
        assert_eq!(
            ids(
                "ausencia.aprobar",
                "ausencia",
                Some(4),
                r#"{"usuario_id":9,"desde":"2026-12-28","hasta":"2027-01-05","suplencias":[{"serie_id":12,"suplente_id":5}]}"#
            ),
            IdsMencionados {
                cuenta: Some(9),
                ..IdsMencionados::default()
            }
        );
        // Fuera de las ausencias, `usuario_id` del detalle no nombra a nadie.
        assert_eq!(
            ids("serie.editar", "serie", Some(3), r#"{"usuario_id":9}"#).cuenta,
            None
        );
    }

    #[test]
    fn grupos_se_leen_por_su_nombre() {
        for (texto, grupo) in [
            ("sesiones", GrupoBitacora::Sesiones),
            ("consultas", GrupoBitacora::Consultas),
            ("cuentas", GrupoBitacora::Cuentas),
            ("actividades", GrupoBitacora::Actividades),
            ("ocurrencias", GrupoBitacora::Ocurrencias),
            ("categorias", GrupoBitacora::Categorias),
            ("conexiones", GrupoBitacora::Conexiones),
            ("ausencias", GrupoBitacora::Ausencias),
            ("respaldo", GrupoBitacora::Respaldo),
            ("festivos", GrupoBitacora::Festivos),
        ] {
            assert_eq!(GrupoBitacora::desde_texto(texto), Some(grupo));
        }
        assert_eq!(GrupoBitacora::desde_texto("otro"), None);
        assert_eq!(GrupoBitacora::desde_texto(""), None);
    }

    #[test]
    fn detalle_consulta_dice_periodo_y_filtros_puestos() {
        let f = filtros_bitacora(
            Some("2026-11-01"),
            Some("2026-11-30"),
            Some("9"),
            Some("consultas"),
            None,
        )
        .unwrap();
        let detalle: serde_json::Value = serde_json::from_str(&detalle_consulta(&f)).unwrap();
        assert_eq!(
            detalle,
            serde_json::json!({
                "desde": "2026-11-01", "hasta": "2026-11-30",
                "usuario_id": 9, "grupo": "consultas",
            })
        );
    }

    #[test]
    fn detalle_consulta_sin_filtros_solo_trae_el_periodo() {
        let f = filtros_bitacora(Some("2026-11-01"), Some("2026-11-30"), None, None, None).unwrap();
        let detalle: serde_json::Value = serde_json::from_str(&detalle_consulta(&f)).unwrap();
        assert_eq!(
            detalle,
            serde_json::json!({ "desde": "2026-11-01", "hasta": "2026-11-30" })
        );
    }

    #[test]
    fn grupo_como_texto_es_el_inverso_de_desde_texto() {
        for g in GRUPOS.iter().chain([&GrupoBitacora::Cambios]) {
            assert_eq!(GrupoBitacora::desde_texto(g.como_texto()), Some(*g));
        }
    }

    #[test]
    fn grupo_desconocido_es_422_en_grupo() {
        let r = filtros_bitacora(
            Some("2026-11-01"),
            Some("2026-11-30"),
            None,
            Some("otro"),
            None,
        );
        assert_eq!(campo_de(r), Some("grupo".to_string()));
    }

    #[test]
    fn antes_no_numerico_es_422_en_antes() {
        for texto in ["abc", "0", "-3"] {
            let r = filtros_bitacora(
                Some("2026-11-01"),
                Some("2026-11-30"),
                None,
                None,
                Some(texto),
            );
            assert_eq!(campo_de(r), Some("antes".to_string()), "{texto:?}");
        }
    }

    #[test]
    fn usuario_no_numerico_es_422_en_usuario() {
        let r = filtros_bitacora(
            Some("2026-11-01"),
            Some("2026-11-30"),
            Some("abc"),
            None,
            None,
        );
        assert_eq!(campo_de(r), Some("usuario".to_string()));
    }

    #[test]
    fn rango_de_367_dias_es_422() {
        assert!(filtros_bitacora(Some("2026-01-01"), Some("2027-01-01"), None, None, None).is_ok());
        let r = filtros_bitacora(Some("2026-01-01"), Some("2027-01-02"), None, None, None);
        assert_eq!(campo_de(r), Some("hasta".to_string()));
    }

    #[test]
    fn el_rango_es_obligatorio() {
        let r = filtros_bitacora(None, Some("2026-11-30"), None, None, None);
        assert_eq!(campo_de(r), Some("desde".to_string()));
    }

    #[test]
    fn filtros_completos_y_vacios() {
        let f = filtros_bitacora(
            Some("2026-11-01"),
            Some("2026-11-30"),
            Some("4"),
            Some("cuentas"),
            Some("120"),
        )
        .unwrap();
        assert_eq!(f.usuario_id, Some(4));
        assert_eq!(f.grupo, Some(GrupoBitacora::Cuentas));
        assert_eq!(f.antes, Some(120));

        let f = filtros_bitacora(
            Some("2026-11-01"),
            Some("2026-11-30"),
            Some(""),
            Some(""),
            Some(""),
        )
        .unwrap();
        assert_eq!((f.usuario_id, f.grupo, f.antes), (None, None, None));
    }
}
