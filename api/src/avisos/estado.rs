//! Problemas de una pasada del revisor y la regla de alerta (puro: sin D1 ni red).

use crate::reloj::ms_desde_iso;
use chrono::NaiveDate;
use serde::{Deserialize, Deserializer, Serialize};

/// Sin una pasada en más de este tiempo, los avisos se dan por detenidos.
const SIN_PASADAS_MS: i64 = 30 * 60 * 1000;

/// Parte del revisor en la que puede fallar la base de datos.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Seccion {
    Asignaciones,
    Ausencias,
    Previos,
    Resumenes,
    Semanales,
}

impl Seccion {
    /// En el orden en que las recorre el revisor.
    pub const TODAS: [Seccion; 5] = [
        Seccion::Asignaciones,
        Seccion::Ausencias,
        Seccion::Previos,
        Seccion::Resumenes,
        Seccion::Semanales,
    ];

    /// Como se guarda en la base y se escribe en los registros.
    pub fn codigo(self) -> &'static str {
        match self {
            Seccion::Asignaciones => "asignaciones",
            Seccion::Ausencias => "ausencias",
            Seccion::Previos => "previos",
            Seccion::Resumenes => "resumenes",
            Seccion::Semanales => "semanales",
        }
    }

    /// Como lo lee la administración.
    pub fn nombre(self) -> &'static str {
        match self {
            Seccion::Resumenes => "resúmenes",
            otra => otra.codigo(),
        }
    }
}

/// Lo que salió mal en una pasada. Ningún código ni mensaje lleva nombres, correos ni ids.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Problema {
    NoEmpezo,
    PasadaDetenida,
    ClavesVapid,
    BaseDeDatos(Seccion),
    CuotaResend,
    TopeDiario,
}

impl Problema {
    /// Lo que se guarda en `estado_avisos.ultimo_problema`.
    pub fn codigo(&self) -> String {
        match self {
            Problema::NoEmpezo => "no_empezo".to_string(),
            Problema::PasadaDetenida => "pasada_detenida".to_string(),
            Problema::ClavesVapid => "claves_vapid".to_string(),
            Problema::BaseDeDatos(seccion) => format!("base_de_datos:{}", seccion.codigo()),
            Problema::CuotaResend => "cuota_resend".to_string(),
            Problema::TopeDiario => "tope_diario".to_string(),
        }
    }

    /// El problema de un código guardado; `None` si no se reconoce.
    pub fn desde_codigo(codigo: &str) -> Option<Problema> {
        match codigo {
            "no_empezo" => Some(Problema::NoEmpezo),
            "pasada_detenida" => Some(Problema::PasadaDetenida),
            "claves_vapid" => Some(Problema::ClavesVapid),
            "cuota_resend" => Some(Problema::CuotaResend),
            "tope_diario" => Some(Problema::TopeDiario),
            otro => {
                let seccion = otro.strip_prefix("base_de_datos:")?;
                Seccion::TODAS
                    .into_iter()
                    .find(|s| s.codigo() == seccion)
                    .map(Problema::BaseDeDatos)
            }
        }
    }

    /// El texto para la administración.
    pub fn mensaje(&self) -> String {
        let texto = match self {
            Problema::NoEmpezo => "La pasada no pudo empezar",
            Problema::PasadaDetenida => "La pasada se detuvo por errores de la base de datos",
            Problema::ClavesVapid => "Las claves de notificaciones no corresponden",
            Problema::BaseDeDatos(seccion) => {
                return format!("La base de datos falló en {}", seccion.nombre());
            }
            Problema::CuotaResend => "Resend agotó su cuota",
            Problema::TopeDiario => "El tope diario dejó correos sin enviar",
        };
        texto.to_string()
    }

    /// Cuanto mayor, más grave: si una pasada tiene varios, se guarda el de mayor gravedad.
    pub fn gravedad(&self) -> u8 {
        match self {
            Problema::NoEmpezo => 6,
            Problema::PasadaDetenida => 5,
            Problema::ClavesVapid => 4,
            Problema::BaseDeDatos(_) => 3,
            Problema::CuotaResend => 2,
            Problema::TopeDiario => 1,
        }
    }
}

/// Lo que la administración ve cuando algo anda mal con los avisos.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Alerta {
    pub codigo: String,
    pub mensaje: String,
    /// Instante ISO desde el que se sabe; `None` si no se guardó.
    pub desde: Option<String>,
}

/// Una fila de `estado_avisos`: lo que sumaron las pasadas de un día de Hermosillo.
///
/// En JSON es un elemento de `dias` de la ruta de estado, que no repite `ultima_pasada_en`.
#[derive(Debug, Serialize, Deserialize)]
pub struct FilaEstado {
    pub fecha: NaiveDate,
    pub pasadas: u32,
    #[serde(skip_serializing)]
    pub ultima_pasada_en: String,
    pub correos_enviados: u32,
    pub correos_fallidos: u32,
    pub correos_permanentes: u32,
    pub push_enviados: u32,
    pub push_fallidos: u32,
    pub push_borradas: u32,
    pub errores_bd: u32,
    #[serde(deserialize_with = "desde_entero")]
    pub por_tope: bool,
    #[serde(deserialize_with = "desde_entero")]
    pub por_cuota: bool,
    pub ultimo_problema: Option<String>,
    pub ultimo_problema_en: Option<String>,
    /// El texto de `ultimo_problema`; no es una columna: lo pone `completar_mensaje`.
    #[serde(skip_deserializing)]
    pub ultimo_problema_mensaje: Option<String>,
}

impl FilaEstado {
    /// Llena `ultimo_problema_mensaje`; queda `None` si no hay código o no se reconoce.
    pub fn completar_mensaje(&mut self) {
        self.ultimo_problema_mensaje = self
            .ultimo_problema
            .as_deref()
            .and_then(Problema::desde_codigo)
            .map(|problema| problema.mensaje());
    }
}

/// D1 guarda los booleanos como enteros 0 o 1.
fn desde_entero<'de, D: Deserializer<'de>>(d: D) -> Result<bool, D::Error> {
    Ok(u8::deserialize(d)? != 0)
}

/// La alerta que toca mostrar, si hay. `hoy` es el día local de Hermosillo y `ultima_pasada_en`
/// la de cualquier día. Con los avisos apagados nunca hay alerta. Un instante ilegible cuenta
/// como ausente.
pub fn alerta(
    activos: bool,
    ahora_ms: i64,
    hoy: NaiveDate,
    ultima_pasada_en: Option<&str>,
    filas: &[FilaEstado],
) -> Option<Alerta> {
    if !activos {
        return None;
    }
    let ultima = ultima_pasada_en.and_then(|iso| Some((iso, ms_desde_iso(iso)?)));
    if ultima.is_none_or(|(_, ms)| ahora_ms - ms > SIN_PASADAS_MS) {
        return Some(Alerta {
            codigo: "sin_pasadas".to_string(),
            mensaje: "Los avisos no han corrido en los últimos 30 minutos".to_string(),
            desde: ultima.map(|(iso, _)| iso.to_string()),
        });
    }
    let fila = filas.iter().find(|fila| fila.fecha == hoy)?;
    let problema = fila
        .ultimo_problema
        .as_deref()
        .and_then(Problema::desde_codigo);
    if let Some(problema) = problema {
        return Some(Alerta {
            codigo: problema.codigo(),
            mensaje: problema.mensaje(),
            desde: fila
                .ultimo_problema_en
                .clone()
                .filter(|iso| ms_desde_iso(iso).is_some()),
        });
    }
    (fila.correos_permanentes > 0).then(|| Alerta {
        codigo: "correos_permanentes".to_string(),
        mensaje: "Hubo correos que no se pudieron entregar".to_string(),
        desde: None,
    })
}

#[cfg(test)]
mod pruebas {
    use super::*;

    /// 2026-12-25 10:00 de Hermosillo.
    const AHORA: &str = "2026-12-25T17:00:00Z";

    fn ms(iso: &str) -> i64 {
        ms_desde_iso(iso).expect("instante de prueba")
    }

    fn dia(texto: &str) -> NaiveDate {
        NaiveDate::parse_from_str(texto, "%Y-%m-%d").expect("fecha de prueba")
    }

    fn fila(fecha: &str) -> FilaEstado {
        FilaEstado {
            fecha: dia(fecha),
            pasadas: 1,
            ultima_pasada_en: AHORA.to_string(),
            correos_enviados: 0,
            correos_fallidos: 0,
            correos_permanentes: 0,
            push_enviados: 0,
            push_fallidos: 0,
            push_borradas: 0,
            errores_bd: 0,
            por_tope: false,
            por_cuota: false,
            ultimo_problema: None,
            ultimo_problema_en: None,
            ultimo_problema_mensaje: None,
        }
    }

    fn con_problema(fecha: &str) -> FilaEstado {
        FilaEstado {
            ultimo_problema: Some("claves_vapid".to_string()),
            ultimo_problema_en: Some("2026-12-25T15:15:00Z".to_string()),
            ..fila(fecha)
        }
    }

    fn alerta_hoy(ultima: Option<&str>, filas: &[FilaEstado]) -> Option<Alerta> {
        alerta(true, ms(AHORA), dia("2026-12-25"), ultima, filas)
    }

    #[test]
    fn secciones_en_orden() {
        // El revisor las recorre en este orden.
        assert_eq!(
            Seccion::TODAS.map(Seccion::codigo),
            [
                "asignaciones",
                "ausencias",
                "previos",
                "resumenes",
                "semanales"
            ]
        );
    }

    #[test]
    fn codigos_ida_y_vuelta() {
        let mut todos = vec![
            Problema::NoEmpezo,
            Problema::PasadaDetenida,
            Problema::ClavesVapid,
            Problema::CuotaResend,
            Problema::TopeDiario,
        ];
        todos.extend(Seccion::TODAS.map(Problema::BaseDeDatos));
        for problema in todos {
            assert_eq!(Problema::desde_codigo(&problema.codigo()), Some(problema));
        }
        assert_eq!(
            Problema::BaseDeDatos(Seccion::Resumenes).codigo(),
            "base_de_datos:resumenes"
        );
        assert_eq!(Problema::desde_codigo("otro"), None);
        assert_eq!(Problema::desde_codigo("base_de_datos:otra"), None);
    }

    #[test]
    fn codigo_desconocido_no_es_un_problema() {
        for codigo in [
            "",
            "sin_pasadas",
            "correos_permanentes",
            "base_de_datos",
            "base_de_datos:",
            "base_de_datos:Previos",
            "CLAVES_VAPID",
        ] {
            assert_eq!(Problema::desde_codigo(codigo), None, "{codigo:?}");
        }
    }

    #[test]
    fn mensajes_fijos() {
        let casos = [
            (
                Problema::ClavesVapid,
                "Las claves de notificaciones no corresponden",
            ),
            (
                Problema::BaseDeDatos(Seccion::Asignaciones),
                "La base de datos falló en asignaciones",
            ),
            (
                Problema::BaseDeDatos(Seccion::Ausencias),
                "La base de datos falló en ausencias",
            ),
            (
                Problema::BaseDeDatos(Seccion::Previos),
                "La base de datos falló en previos",
            ),
            (
                Problema::BaseDeDatos(Seccion::Resumenes),
                "La base de datos falló en resúmenes",
            ),
            (
                Problema::BaseDeDatos(Seccion::Semanales),
                "La base de datos falló en semanales",
            ),
            (
                Problema::PasadaDetenida,
                "La pasada se detuvo por errores de la base de datos",
            ),
            (Problema::TopeDiario, "El tope diario dejó correos sin enviar"),
            (Problema::CuotaResend, "Resend agotó su cuota"),
            (Problema::NoEmpezo, "La pasada no pudo empezar"),
        ];
        for (problema, mensaje) in casos {
            assert_eq!(problema.mensaje(), mensaje);
        }
    }

    #[test]
    fn la_gravedad_sigue_el_orden_fijo() {
        let orden = [
            Problema::NoEmpezo,
            Problema::PasadaDetenida,
            Problema::ClavesVapid,
            Problema::BaseDeDatos(Seccion::Previos),
            Problema::CuotaResend,
            Problema::TopeDiario,
        ];
        assert!(orden.windows(2).all(|p| p[0].gravedad() > p[1].gravedad()));
    }

    #[test]
    fn alerta_apagados_nunca() {
        let filas = [con_problema("2026-12-25")];
        assert!(alerta(false, ms(AHORA), dia("2026-12-25"), None, &filas).is_none());
    }

    #[test]
    fn alerta_sin_filas_es_sin_pasadas() {
        let alerta = alerta_hoy(None, &[]).expect("hay alerta");
        assert_eq!(alerta.codigo, "sin_pasadas");
        assert_eq!(
            alerta.mensaje,
            "Los avisos no han corrido en los últimos 30 minutos"
        );
        assert_eq!(alerta.desde, None);
    }

    #[test]
    fn alerta_instante_ilegible_es_como_no_tenerlo() {
        let alerta = alerta_hoy(Some("ayer"), &[]).expect("hay alerta");
        assert_eq!(
            (alerta.codigo.as_str(), alerta.desde),
            ("sin_pasadas", None)
        );
    }

    #[test]
    fn alerta_30_minutos_exactos_no() {
        assert!(alerta_hoy(Some("2026-12-25T16:30:00Z"), &[]).is_none());
    }

    #[test]
    fn alerta_30_minutos_y_1_ms_si() {
        let ultima = "2026-12-25T16:30:00Z";
        let alerta =
            alerta(true, ms(AHORA) + 1, dia("2026-12-25"), Some(ultima), &[]).expect("hay alerta");
        assert_eq!(alerta.codigo, "sin_pasadas");
        assert_eq!(alerta.desde.as_deref(), Some(ultima));
    }

    #[test]
    fn alerta_sin_pasadas_va_antes_que_el_problema() {
        let alerta = alerta_hoy(None, &[con_problema("2026-12-25")]).expect("hay alerta");
        assert_eq!(alerta.codigo, "sin_pasadas");
    }

    #[test]
    fn alerta_ultima_pasada_de_ayer() {
        // 00:10 del 25 en Hermosillo; la última pasada fue a las 23:50 del 24.
        let ahora = ms("2026-12-25T07:10:00Z");
        let filas = [fila("2026-12-24")];
        let ultima = Some("2026-12-25T06:50:00Z");
        assert!(alerta(true, ahora, dia("2026-12-25"), ultima, &filas).is_none());
    }

    #[test]
    fn alerta_problema_de_hoy() {
        let mut hoy = con_problema("2026-12-25");
        hoy.correos_permanentes = 1;
        let alerta = alerta_hoy(Some(AHORA), &[hoy]).expect("hay alerta");
        assert_eq!(alerta.codigo, "claves_vapid");
        assert_eq!(
            alerta.mensaje,
            "Las claves de notificaciones no corresponden"
        );
        assert_eq!(alerta.desde.as_deref(), Some("2026-12-25T15:15:00Z"));
        assert!(alerta_hoy(Some(AHORA), &[con_problema("2026-12-24")]).is_none());
    }

    #[test]
    fn alerta_con_instante_del_problema_ilegible_sale_sin_desde() {
        let mut hoy = con_problema("2026-12-25");
        hoy.ultimo_problema_en = Some("hace rato".to_string());
        let alerta = alerta_hoy(Some(AHORA), &[hoy]).expect("hay alerta");
        assert_eq!(
            (alerta.codigo.as_str(), alerta.desde),
            ("claves_vapid", None)
        );
    }

    #[test]
    fn alerta_permanentes() {
        let mut hoy = fila("2026-12-25");
        hoy.correos_fallidos = 3;
        hoy.push_fallidos = 2;
        assert!(alerta_hoy(Some(AHORA), std::slice::from_ref(&hoy)).is_none());
        hoy.correos_permanentes = 1;
        let alerta = alerta_hoy(Some(AHORA), &[hoy]).expect("hay alerta");
        assert_eq!(alerta.codigo, "correos_permanentes");
        assert_eq!(alerta.mensaje, "Hubo correos que no se pudieron entregar");
        assert_eq!(alerta.desde, None);
    }

    #[test]
    fn fila_completa_el_texto_del_problema() {
        let mut con = con_problema("2026-12-25");
        con.completar_mensaje();
        assert_eq!(
            con.ultimo_problema_mensaje.as_deref(),
            Some("Las claves de notificaciones no corresponden")
        );
        let mut desconocido = fila("2026-12-25");
        desconocido.ultimo_problema = Some("otro".to_string());
        desconocido.completar_mensaje();
        assert_eq!(desconocido.ultimo_problema_mensaje, None);
        let mut sin = fila("2026-12-25");
        sin.completar_mensaje();
        assert_eq!(sin.ultimo_problema_mensaje, None);
    }

    #[test]
    fn fila_lee_la_de_d1_y_sale_con_la_forma_de_la_ruta() {
        let dia_de_la_ruta = serde_json::json!({
            "fecha": "2026-12-25", "pasadas": 120, "correos_enviados": 4, "correos_fallidos": 0,
            "correos_permanentes": 0, "push_enviados": 6, "push_fallidos": 1, "push_borradas": 0,
            "errores_bd": 0, "por_tope": true, "por_cuota": false,
            "ultimo_problema": null, "ultimo_problema_en": null, "ultimo_problema_mensaje": null,
        });
        let mut de_d1 = dia_de_la_ruta.clone();
        de_d1["por_tope"] = 1.into();
        de_d1["por_cuota"] = 0.into();
        de_d1["ultima_pasada_en"] = AHORA.into();
        let fila: FilaEstado = serde_json::from_value(de_d1).expect("deserializa");
        assert_eq!(fila.fecha, dia("2026-12-25"));
        assert_eq!((fila.por_tope, fila.por_cuota), (true, false));
        assert_eq!(fila.ultima_pasada_en, AHORA);
        assert_eq!(
            serde_json::to_value(&fila).expect("serializa"),
            dia_de_la_ruta
        );
    }
}
