//! Modo interno MCP: reglas puras de las llamadas que el Worker `kairos-mcp` hace a las rutas
//! `/api/*` por el Service Binding.
//!
//! Funciones puras: el instante, los scopes de la conexión y el secreto esperado los entrega
//! quien llama. También las reglas del consentimiento (scopes concedidos y ticket).

use crate::actividades::ACargoPedido;
use crate::permisos::ACargoPermiso;
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use chrono::{DateTime, NaiveDate};
use data_encoding::HEXLOWER;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;

/// Encabezado con el secreto compartido `MCP_INTERNO`: su sola presencia activa el modo interno.
pub const ENCABEZADO_INTERNO: &str = "X-Kairos-Interno";
/// Encabezado con el id del usuario dueño de la conexión.
pub const ENCABEZADO_USUARIO: &str = "X-Mcp-Usuario";
/// Encabezado con el id de la conexión (`conexiones_mcp.id`).
pub const ENCABEZADO_CONEXION: &str = "X-Mcp-Conexion";
/// Encabezado con `conexiones_mcp.autorizada_en` tal como era al autorizar la app.
pub const ENCABEZADO_AUTORIZADA: &str = "X-Mcp-Autorizada";
/// Encabezado con el nombre de la herramienta que originó la llamada.
pub const ENCABEZADO_HERRAMIENTA: &str = "X-Mcp-Herramienta";

/// Encabezado de respuesta, solo en modo interno MCP, con "hoy" (`YYYY-MM-DD` en
/// `ZONA_HORARIA`): así `kairos-mcp` no calcula la fecha por su cuenta ni pide `/api/hoy`.
pub const ENCABEZADO_HOY: &str = "X-Kairos-Hoy";

/// Herramientas del servidor MCP: ninguna otra se acepta ni se registra.
pub const HERRAMIENTAS: [&str; 16] = [
    "pendientes_de_hoy",
    "pendientes_atrasados",
    "buscar_pendientes",
    "detalle_pendiente",
    "crear_pendiente",
    "editar_pendiente",
    "completar_pendiente",
    "reabrir_pendiente",
    "agregar_subtareas",
    "editar_subtarea",
    "eliminar_subtarea",
    "reordenar_subtareas",
    "posponer_pendiente",
    "omitir_pendiente",
    "comentar_pendiente",
    "cumplimiento_del_equipo",
];

/// Llamadas de lectura por día UTC: (por app, por usuario).
const LIMITE_DIARIO_LECTURA: (i64, i64) = (2_000, 4_000);
/// Llamadas de escritura por día UTC: (por app, por usuario).
const LIMITE_DIARIO_ESCRITURA: (i64, i64) = (300, 600);
const DIA_MS: i64 = 24 * 60 * 60 * 1000;

/// Qué conexión MCP y qué herramienta originaron la petición.
#[derive(Debug, Clone)]
pub struct ContextoMcp {
    pub conexion_id: i64,
    pub herramienta: String,
}

/// 403 al crear por el MCP algo que no es solo del usuario.
pub const MENSAJE_CREAR_PERSONAL: &str = "Por el MCP solo puedes crear actividades personales";
/// 403 al editar o cortar por el MCP una serie que no es personal.
pub const MENSAJE_EDITAR_PERSONAL: &str =
    "Por el MCP solo puedes editar tus actividades personales";
/// 422 (en `hora`) al cortar por el MCP una serie con historial.
pub const MENSAJE_HISTORIAL: &str =
    "Esta actividad tiene historial; cambia la hora o la fecha de fin desde Kairos";
/// 422 (en el campo `regla_*`) al querer cambiar la regla de recurrencia por el MCP.
pub const MENSAJE_REGLA: &str = "La regla de recurrencia no se cambia por el MCP";
/// 422 (en `accion`) con una acción sobre la ocurrencia que no es la de la herramienta.
pub const MENSAJE_ACCION: &str = "Esa herramienta no hace esa acción";
/// 422 (en `comentario`) al comentar por el MCP con un texto vacío o de puros espacios: la IA
/// no borra comentarios.
pub const MENSAJE_COMENTARIO: &str = "Escribe el comentario; desde la IA no se puede borrar";

/// `true` si la serie es personal de `usuario_id`: la creó, es su único responsable y no es
/// del equipo entero.
pub fn es_personal(
    creador_id: i64,
    a_cargo: &ACargoPermiso,
    para_equipo: bool,
    usuario_id: i64,
) -> bool {
    !para_equipo
        && creador_id == usuario_id
        && matches!(a_cargo, ACargoPermiso::Personas(personas)
            if personas.len() == 1 && personas[0].id == usuario_id)
}

/// `true` si `usuario_id` tiene la serie a cargo: es uno de sus responsables o la serie es del
/// equipo entero y ese es su equipo actual. Lo que el jefe o el admin solo ven no cuenta.
pub fn esta_a_cargo(a_cargo: &ACargoPermiso, usuario_id: i64, equipo_id: Option<i64>) -> bool {
    match a_cargo {
        ACargoPermiso::Personas(personas) => personas.iter().any(|p| p.id == usuario_id),
        ACargoPermiso::Equipo(equipo) => equipo_id == Some(*equipo),
    }
}

/// `true` si el alta pedida queda solo a cargo de `usuario_id` (sin `a_cargo`, el cuerpo ya
/// se resolvió a él).
pub fn crea_personal(a_cargo: &ACargoPedido, usuario_id: i64) -> bool {
    matches!(a_cargo, ACargoPedido::Personas(ids) if ids.as_slice() == [usuario_id])
}

/// Detalle de la bitácora con `"via": "mcp"` y `"conexion_id"` si la escritura llegó por el
/// MCP. Sin MCP devuelve el mismo texto. Un detalle que no es un objeto JSON no debería llegar
/// aquí (todos los arma `json!({…})`): se devuelve igual, para no perder la entrada, pero se
/// anota en los registros del Worker porque esa escritura queda sin la marca del MCP.
pub fn con_via_mcp(detalle: &str, mcp: Option<&ContextoMcp>) -> String {
    let Some(mcp) = mcp else {
        return detalle.to_string();
    };
    match serde_json::from_str::<Value>(detalle) {
        Ok(Value::Object(mut mapa)) => {
            mapa.insert("via".to_string(), json!("mcp"));
            mapa.insert("conexion_id".to_string(), json!(mcp.conexion_id));
            Value::Object(mapa).to_string()
        }
        _ => {
            #[cfg(target_arch = "wasm32")]
            worker::console_error!(
                "mcp: detalle de bitácora sin objeto JSON, queda sin «via» (conexión {})",
                mcp.conexion_id
            );
            detalle.to_string()
        }
    }
}

/// El cuerpo de la ocurrencia con `version` = `vigente` si no vino (o vino `null`): la IA no
/// tiene que leer antes de escribir. Si vino, se respeta (una vieja da 409, como siempre).
pub fn con_version_vigente(mut cuerpo: Value, vigente: i64) -> Value {
    if let Value::Object(campos) = &mut cuerpo
        && campos.get("version").is_none_or(Value::is_null)
    {
        campos.insert("version".to_string(), json!(vigente));
    }
    cuerpo
}

/// `Ok(())` si la acción pedida sobre la ocurrencia es la de `herramienta`: cada herramienta
/// hace solo la suya. Si no, `Err(MENSAJE_ACCION)` (422 en `accion`). Al comentar, el
/// `comentario` recortado no puede quedar vacío: `Err(MENSAJE_COMENTARIO)` (422 en
/// `comentario`). Los demás límites (longitudes, fechas) son los de siempre, de
/// `pedido_ocurrencia` y `decidir`.
pub fn accion_admitida(herramienta: &str, cuerpo: &Value) -> Result<(), &'static str> {
    let propia = match herramienta {
        "completar_pendiente" => "completar",
        "reabrir_pendiente" => "reabrir",
        "posponer_pendiente" => "posponer",
        "omitir_pendiente" => "omitir",
        "comentar_pendiente" => "comentar",
        _ => return Err(MENSAJE_ACCION),
    };
    if cuerpo.get("accion").and_then(Value::as_str) != Some(propia) {
        return Err(MENSAJE_ACCION);
    }
    // Un `comentario` que no es texto lo rechaza la validación de siempre, con su mensaje.
    let sin_texto = match cuerpo.get("comentario") {
        None | Some(Value::Null) => true,
        Some(Value::String(texto)) => texto.trim().is_empty(),
        Some(_) => false,
    };
    if propia == "comentar" && sin_texto {
        return Err(MENSAJE_COMENTARIO);
    }
    Ok(())
}

/// El cuerpo sin `comentario` si es un texto en blanco: desde la IA un comentario vacío nunca
/// borra (las IA suelen mandar `""` en un campo opcional), así que completar lo trata como
/// ausente y conserva el que había. Va después de [`accion_admitida`], que ya rechazó comentar
/// sin texto. Con texto, `null` u otro tipo se deja igual.
pub fn sin_comentario_en_blanco(mut cuerpo: Value) -> Value {
    if let Value::Object(campos) = &mut cuerpo
        && campos
            .get("comentario")
            .and_then(Value::as_str)
            .is_some_and(|texto| texto.trim().is_empty())
    {
        campos.remove("comentario");
    }
    cuerpo
}

/// `true` si la respuesta del MCP lleva `comentario_anterior` (el texto que había, o `null`):
/// al comentar y al completar con un comentario con texto, porque los dos reemplazan el que
/// había y la IA debe poder decirlo (o rehacerlo).
pub fn trae_comentario_anterior(cuerpo: &Value) -> bool {
    let con_texto = cuerpo
        .get("comentario")
        .and_then(Value::as_str)
        .is_some_and(|texto| !texto.trim().is_empty());
    match cuerpo.get("accion").and_then(Value::as_str) {
        Some("comentar") => true,
        Some("completar") => con_texto,
        _ => false,
    }
}

/// El campo de la regla (`regla_*` o `si_no_habil`) del cuerpo al que se atribuye el error, si
/// viene alguno (aunque sea `null`): `regla_tipo` si viene; si no, el primero.
pub fn campo_de_regla(cuerpo: &Value) -> Option<String> {
    let campos = cuerpo.as_object()?;
    if campos.contains_key("regla_tipo") {
        return Some("regla_tipo".to_string());
    }
    campos
        .keys()
        .find(|campo| campo.starts_with("regla_") || campo.as_str() == "si_no_habil")
        .cloned()
}

/// `true` si el corte no deja historial atrás: es desde el inicio de la serie (en sitio) o la
/// serie es de una sola vez.
pub fn corte_sin_historial(desde: NaiveDate, fecha_inicio: NaiveDate, unica: bool) -> bool {
    unica || desde == fecha_inicio
}

/// Lo que una ruta de la lista cerrada exige de la conexión.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Permiso {
    Leer,
    Escribir,
}

/// Permiso de `metodo` + `ruta` en modo interno; `None` si la ruta no está en la lista cerrada
/// (incluido todo `DELETE`, salvo `DELETE /api/subtareas/:id`). `:id` debe ser un número; `:fecha`,
/// un segmento no vacío.
pub fn permiso_de(metodo: &str, ruta: &str) -> Option<Permiso> {
    let segmentos: Vec<&str> = ruta.strip_prefix("/api/")?.split('/').collect();
    let id = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    match (metodo, segmentos.as_slice()) {
        ("GET", ["hoy"] | ["busqueda"] | ["categorias"]) => Some(Permiso::Leer),
        ("GET", ["series", s]) if id(s) => Some(Permiso::Leer),
        ("GET", ["mcp", "cumplimiento"]) => Some(Permiso::Leer),
        ("POST", ["series"]) => Some(Permiso::Escribir),
        ("PATCH", ["series", s]) if id(s) => Some(Permiso::Escribir),
        ("POST", ["series", s, "cortar"]) if id(s) => Some(Permiso::Escribir),
        ("PUT", ["series", s, "ocurrencias", fecha]) if id(s) && !fecha.is_empty() => {
            Some(Permiso::Escribir)
        }
        ("POST", ["series", s, "subtareas"]) if id(s) => Some(Permiso::Escribir),
        ("PUT", ["series", s, "subtareas", "orden"]) if id(s) => Some(Permiso::Escribir),
        ("PATCH" | "DELETE", ["subtareas", s]) if id(s) => Some(Permiso::Escribir),
        ("PUT", ["subtareas", s, "ocurrencias", fecha]) if id(s) && !fecha.is_empty() => {
            Some(Permiso::Escribir)
        }
        _ => None,
    }
}

/// `true` si la consulta solo alcanza lo del dueño de la conexión: ningún `equipo` y cada
/// `usuario` (si viene) igual a `usuario_id`. Aunque sea jefe o admin, el MCP no llega a otros.
pub fn consulta_propia<'a>(
    pares: impl IntoIterator<Item = (&'a str, &'a str)>,
    usuario_id: i64,
) -> bool {
    pares.into_iter().all(|(clave, valor)| match clave {
        "equipo" => false,
        "usuario" => valor.parse::<i64>().is_ok_and(|id| id == usuario_id),
        _ => true,
    })
}

/// [`consulta_propia`] sin contar `equipo`: la de `GET /api/mcp/cumplimiento`, que autoriza el
/// equipo ella misma. Un `usuario` distinto del dueño (o cualquier otra restricción de
/// [`consulta_propia`]) sigue sin valer.
pub fn consulta_propia_salvo_equipo<'a>(
    pares: impl IntoIterator<Item = (&'a str, &'a str)>,
    usuario_id: i64,
) -> bool {
    consulta_propia(
        pares.into_iter().filter(|(clave, _)| *clave != "equipo"),
        usuario_id,
    )
}

/// Scope OAuth que concede `p`.
pub fn scope_de(p: Permiso) -> &'static str {
    match p {
        Permiso::Leer => "pendientes:leer",
        Permiso::Escribir => "pendientes:escribir",
    }
}

/// `true` si `scopes` (separados por espacio) incluye exactamente el scope de `p`. Escribir no
/// implica leer: cada scope se comprueba por separado.
pub fn concede(scopes: &str, p: Permiso) -> bool {
    scopes.split_whitespace().any(|s| s == scope_de(p))
}

/// `true` si el secreto recibido es igual al esperado, comparando en tiempo constante (sobre
/// SHA-256, para no delatar tampoco la longitud). Esperado vacío nunca vale: sin `MCP_INTERNO`
/// configurado no hay modo interno.
pub fn secreto_valido(recibido: Option<&str>, esperado: &str) -> bool {
    let Some(recibido) = recibido else {
        return false;
    };
    if esperado.is_empty() {
        return false;
    }
    let a = Sha256::digest(recibido.as_bytes());
    let b = Sha256::digest(esperado.as_bytes());
    bool::from(a.as_slice().ct_eq(b.as_slice()))
}

/// `true` si `nombre` es una de las [`HERRAMIENTAS`].
pub fn herramienta_valida(nombre: &str) -> bool {
    HERRAMIENTAS.contains(&nombre)
}

/// Tipo del contador de `limites_mcp`.
pub fn tipo_de(p: Permiso) -> &'static str {
    match p {
        Permiso::Leer => "lectura",
        Permiso::Escribir => "escritura",
    }
}

/// `true` si, ya contada esta llamada, la app o el usuario pasaron su límite diario.
pub fn excede_limite_diario(p: Permiso, cuenta_app: i64, cuenta_usuario: i64) -> bool {
    let (app, usuario) = match p {
        Permiso::Leer => LIMITE_DIARIO_LECTURA,
        Permiso::Escribir => LIMITE_DIARIO_ESCRITURA,
    };
    cuenta_app > app || cuenta_usuario > usuario
}

/// Día UTC (`YYYY-MM-DD`) de `ahora_ms`: el de los contadores diarios.
pub fn dia_utc(ahora_ms: i64) -> String {
    DateTime::from_timestamp_millis(ahora_ms)
        .unwrap_or(DateTime::UNIX_EPOCH)
        .date_naive()
        .to_string()
}

/// Segundos (al menos 1) que faltan para la siguiente medianoche UTC: el `Retry-After` del
/// límite diario.
pub fn segundos_hasta_medianoche_utc(ahora_ms: i64) -> u64 {
    let restante_ms = DIA_MS - ahora_ms.rem_euclid(DIA_MS);
    // `rem_euclid` deja `restante_ms` en 1..=DIA_MS: siempre positivo.
    u64::try_from(restante_ms)
        .unwrap_or(1)
        .div_ceil(1000)
        .max(1)
}

/// Instante (`YYYY-MM-DDTHH:MM:SSZ`) antes del cual una solicitud de autorización vencida ya
/// se borra: una hora después de su `expira_en`. `/autorizar` es público y guarda una fila por
/// petición; el Cron Trigger las poda para que no crezcan sin fin.
pub fn limite_poda_solicitudes(ahora_ms: i64) -> String {
    const HORA_MS: i64 = 60 * 60 * 1000;
    crate::reloj::instante_iso(ahora_ms.saturating_sub(HORA_MS))
}

/// Días que se guarda el registro de llamadas (`accesos_mcp`).
const DIAS_ACCESOS: i64 = 90;
/// Días anteriores a hoy (UTC) cuyos contadores diarios (`limites_mcp`) se guardan: solo se
/// consulta el de hoy; los dos anteriores quedan por si hay que revisar un límite reciente.
const DIAS_LIMITES: i64 = 2;

/// Instante antes del cual una llamada de `accesos_mcp` ya se borra: 90 días.
pub fn limite_poda_accesos(ahora_ms: i64) -> String {
    crate::reloj::instante_iso(ahora_ms.saturating_sub(DIAS_ACCESOS * DIA_MS))
}

/// Día UTC (`YYYY-MM-DD`) antes del cual un contador de `limites_mcp` ya se borra: se quedan
/// hoy y los dos días anteriores.
pub fn limite_poda_limites(ahora_ms: i64) -> String {
    dia_utc(ahora_ms.saturating_sub(DIAS_LIMITES * DIA_MS))
}

/// Resultado que se anota en `accesos_mcp` según el estado HTTP de la respuesta.
pub fn resultado_de(estado: u16) -> &'static str {
    match estado {
        200..=299 => "ok",
        429 => "limite",
        400..=499 => "rechazado",
        _ => "error",
    }
}

/// `true` si el permiso del que salió la llamada es el de esta conexión: su fecha de autorización
/// es la misma. Tras restaurar un respaldo los ids se repiten, y un permiso viejo podría llevar los
/// de otra persona. Los permisos anteriores a esta marca no la traen y valen sin ella: caducan a
/// los 30 días.
pub fn misma_autorizacion(del_permiso: Option<&str>, autorizada_en: &str) -> bool {
    del_permiso.is_none_or(|fecha| fecha == autorizada_en)
}

/// Scopes que se conceden al aceptar el consentimiento, separados por espacio: siempre
/// `pendientes:leer` (las herramientas lo necesitan, aunque no se haya pedido) y
/// `pendientes:escribir` solo si se pidió y el usuario no marcó «Solo lectura».
pub fn scopes_concedidos(pedidos: &str, solo_lectura: bool) -> String {
    let leer = scope_de(Permiso::Leer);
    let escribir = scope_de(Permiso::Escribir);
    if !solo_lectura && pedidos.split_whitespace().any(|s| s == escribir) {
        format!("{leer} {escribir}")
    } else {
        leer.to_string()
    }
}

/// Scopes separados por espacio, como lista.
pub fn lista_de_scopes(scopes: &str) -> Vec<&str> {
    scopes.split_whitespace().collect()
}

/// Ticket de un solo uso de la decisión: los bytes aleatorios en base64url sin relleno.
pub fn ticket_desde_bytes(bytes: &[u8; 32]) -> String {
    URL_SAFE_NO_PAD.encode(bytes)
}

/// Lo que se guarda del ticket (`solicitudes_mcp.ticket_hash`): SHA-256 de su texto, en
/// hexadecimal minúsculo. `kairos-mcp` lo calcula igual sobre el ticket que recibe.
pub fn hash_de_ticket(ticket: &str) -> String {
    HEXLOWER.encode(&Sha256::digest(ticket.as_bytes()))
}

/// `<base>/autorizar/fin?solicitud=<id>&ticket=<t>`: adonde la web lleva al usuario tras decidir.
pub fn url_de_fin(base: &str, solicitud: &str, ticket: &str) -> String {
    let consulta = url::form_urlencoded::Serializer::new(String::new())
        .append_pair("solicitud", solicitud)
        .append_pair("ticket", ticket)
        .finish();
    format!("{}/autorizar/fin?{consulta}", base.trim_end_matches('/'))
}

/// Serie y fecha que la ruta toca (`/api/series/:id[/ocurrencias/:fecha]`), para el registro.
/// En `/api/subtareas/:id/ocurrencias/:fecha` solo se conoce la fecha (la serie, no).
pub fn ubicacion_de(ruta: &str) -> (Option<i64>, Option<&str>) {
    if let Some(resto) = ruta.strip_prefix("/api/subtareas/") {
        let mut segmentos = resto.split('/');
        return match (
            segmentos.next(),
            segmentos.next(),
            segmentos.next(),
            segmentos.next(),
        ) {
            (Some(_), Some("ocurrencias"), Some(fecha), None) if !fecha.is_empty() => {
                (None, Some(fecha))
            }
            _ => (None, None),
        };
    }
    let mut segmentos = ruta.strip_prefix("/api/series/").unwrap_or("").split('/');
    let Some(serie_id) = segmentos.next().and_then(|s| s.parse::<i64>().ok()) else {
        return (None, None);
    };
    let fecha = match (segmentos.next(), segmentos.next()) {
        (Some("ocurrencias"), Some(fecha)) if !fecha.is_empty() => Some(fecha),
        _ => None,
    };
    (Some(serie_id), fecha)
}

#[cfg(test)]
mod pruebas {
    use super::*;
    use crate::actividades::ACargoPedido;
    use crate::permisos::Persona;
    use chrono::NaiveDate;
    use serde_json::{Value, json};

    #[test]
    fn permiso_de_solo_la_lista_cerrada() {
        let lectura = [
            ("GET", "/api/hoy"),
            ("GET", "/api/busqueda"),
            ("GET", "/api/series/12"),
            ("GET", "/api/categorias"),
            ("GET", "/api/mcp/cumplimiento"),
        ];
        for (metodo, ruta) in lectura {
            assert_eq!(
                permiso_de(metodo, ruta),
                Some(Permiso::Leer),
                "{metodo} {ruta}"
            );
        }
        let escritura = [
            ("POST", "/api/series"),
            ("PATCH", "/api/series/12"),
            ("POST", "/api/series/12/cortar"),
            ("PUT", "/api/series/12/ocurrencias/2026-11-10"),
            ("POST", "/api/series/12/subtareas"),
            ("PUT", "/api/series/12/subtareas/orden"),
            ("PATCH", "/api/subtareas/7"),
            ("DELETE", "/api/subtareas/7"),
            ("PUT", "/api/subtareas/7/ocurrencias/2026-11-10"),
        ];
        for (metodo, ruta) in escritura {
            assert_eq!(
                permiso_de(metodo, ruta),
                Some(Permiso::Escribir),
                "{metodo} {ruta}"
            );
        }
        let fuera = [
            ("DELETE", "/api/series/1"),
            ("GET", "/api/auditoria"),
            ("POST", "/api/sesion"),
            ("GET", "/api/yo"),
            ("DELETE", "/api/series/1/ocurrencias/2026-11-10"),
            ("DELETE", "/api/subtareas/abc"),
            ("DELETE", "/api/subtareas/"),
            ("PUT", "/api/subtareas/7/ocurrencias/"),
            ("PATCH", "/api/subtareas/abc"),
            ("GET", "/api/series"),
            ("POST", "/api/series/vista-previa"),
            ("GET", "/api/series/abc"),
            ("GET", "/api/series/"),
            ("GET", "/api/hoy/"),
            ("get", "/api/hoy"),
            ("POST", "/api/series/12/pausas"),
            ("PUT", "/api/series/12/ocurrencias/2026-11-10/subtareas/3"),
            ("PUT", "/api/series/12/ocurrencias/"),
            ("POST", "/api/categorias"),
            ("POST", "/api/mcp/cumplimiento"),
            ("GET", "/api/estadisticas"),
            ("GET", "/api/mcp/cumplimiento/"),
            ("GET", "/api/mcp"),
            // Los festivos los lleva la administración desde la web, no el MCP.
            ("GET", "/api/festivos"),
            ("GET", "/api/administracion/festivos"),
            ("POST", "/api/administracion/festivos"),
            ("PATCH", "/api/administracion/festivos/2027-01-01"),
            ("DELETE", "/api/administracion/festivos/2027-01-01"),
        ];
        for (metodo, ruta) in fuera {
            assert_eq!(permiso_de(metodo, ruta), None, "{metodo} {ruta}");
        }
    }

    #[test]
    fn consulta_solo_del_dueno() {
        assert!(consulta_propia([], 7));
        assert!(consulta_propia(
            [("desde", "2026-11-10"), ("texto", "x")],
            7
        ));
        assert!(consulta_propia([("usuario", "7")], 7));
        assert!(!consulta_propia([("usuario", "8")], 7));
        assert!(!consulta_propia([("usuario", "")], 7));
        assert!(!consulta_propia([("usuario", "siete")], 7));
        assert!(!consulta_propia([("usuario", "7"), ("usuario", "8")], 7));
        assert!(!consulta_propia([("equipo", "3")], 7));
        assert!(!consulta_propia([("usuario", "7"), ("equipo", "")], 7));
    }

    #[test]
    fn escribir_no_implica_leer() {
        assert_eq!(scope_de(Permiso::Leer), "pendientes:leer");
        assert_eq!(scope_de(Permiso::Escribir), "pendientes:escribir");
        assert!(concede("pendientes:escribir", Permiso::Escribir));
        assert!(!concede("pendientes:escribir", Permiso::Leer));
        assert!(!concede("pendientes:leer", Permiso::Escribir));
        assert!(concede(
            "pendientes:leer pendientes:escribir",
            Permiso::Leer
        ));
        assert!(concede(
            "pendientes:leer pendientes:escribir",
            Permiso::Escribir
        ));
        assert!(!concede("", Permiso::Leer));
        assert!(!concede("pendientes:leerx", Permiso::Leer));
        assert!(!concede("pendientes", Permiso::Leer));
    }

    #[test]
    fn secreto_vacio_o_distinto_no_vale() {
        assert!(secreto_valido(Some("s3creto"), "s3creto"));
        assert!(!secreto_valido(Some("s3creto"), ""));
        assert!(!secreto_valido(Some(""), ""));
        assert!(!secreto_valido(None, ""));
        assert!(!secreto_valido(None, "s3creto"));
        assert!(!secreto_valido(Some(""), "s3creto"));
        assert!(!secreto_valido(Some("s3cret"), "s3creto"));
        assert!(!secreto_valido(Some("s3creto "), "s3creto"));
        assert!(!secreto_valido(Some("S3CRETO"), "s3creto"));
    }

    #[test]
    fn herramientas_son_dieciseis() {
        assert_eq!(HERRAMIENTAS.len(), 16);
        for nueva in [
            "agregar_subtareas",
            "editar_subtarea",
            "eliminar_subtarea",
            "reordenar_subtareas",
            "posponer_pendiente",
            "omitir_pendiente",
            "comentar_pendiente",
            "cumplimiento_del_equipo",
        ] {
            assert!(herramienta_valida(nueva), "{nueva}");
        }
        for h in HERRAMIENTAS {
            assert!(herramienta_valida(h), "{h}");
        }
        assert!(!herramienta_valida(""));
        assert!(!herramienta_valida("borrar_pendiente"));
        assert!(!herramienta_valida("Pendientes_de_hoy"));
    }

    #[test]
    fn limite_diario_por_app_y_por_usuario() {
        assert!(!excede_limite_diario(Permiso::Leer, 2_000, 4_000));
        assert!(excede_limite_diario(Permiso::Leer, 2_001, 1));
        assert!(excede_limite_diario(Permiso::Leer, 1, 4_001));
        assert!(!excede_limite_diario(Permiso::Escribir, 300, 600));
        assert!(excede_limite_diario(Permiso::Escribir, 301, 301));
        assert!(excede_limite_diario(Permiso::Escribir, 1, 601));
        assert_eq!(tipo_de(Permiso::Leer), "lectura");
        assert_eq!(tipo_de(Permiso::Escribir), "escritura");
    }

    #[test]
    fn dia_utc_y_segundos_hasta_la_medianoche() {
        // 2026-11-11T02:00:00Z: en Hermosillo aún es el 10, pero el día UTC ya es el 11.
        let noche = 1_794_362_400_000;
        assert_eq!(dia_utc(noche), "2026-11-11");
        assert_eq!(segundos_hasta_medianoche_utc(noche), 22 * 3600);
        // Justo a la medianoche falta un día entero; un milisegundo antes, un segundo.
        let medianoche = 1_794_355_200_000;
        assert_eq!(dia_utc(medianoche), "2026-11-11");
        assert_eq!(segundos_hasta_medianoche_utc(medianoche), 86_400);
        assert_eq!(segundos_hasta_medianoche_utc(medianoche - 1), 1);
    }

    #[test]
    fn resultado_segun_el_estado() {
        assert_eq!(resultado_de(200), "ok");
        assert_eq!(resultado_de(204), "ok");
        assert_eq!(resultado_de(401), "rechazado");
        assert_eq!(resultado_de(404), "rechazado");
        assert_eq!(resultado_de(409), "rechazado");
        assert_eq!(resultado_de(429), "limite");
        assert_eq!(resultado_de(500), "error");
        assert_eq!(resultado_de(502), "error");
    }

    #[test]
    fn serie_y_fecha_de_la_ruta() {
        assert_eq!(ubicacion_de("/api/hoy"), (None, None));
        assert_eq!(ubicacion_de("/api/series"), (None, None));
        assert_eq!(ubicacion_de("/api/series/12"), (Some(12), None));
        assert_eq!(ubicacion_de("/api/series/12/cortar"), (Some(12), None));
        assert_eq!(
            ubicacion_de("/api/series/12/ocurrencias/2026-11-10"),
            (Some(12), Some("2026-11-10"))
        );
        assert_eq!(ubicacion_de("/api/series/abc"), (None, None));
        assert_eq!(
            ubicacion_de("/api/subtareas/7/ocurrencias/2026-11-10"),
            (None, Some("2026-11-10"))
        );
        assert_eq!(ubicacion_de("/api/subtareas/7"), (None, None));
        assert_eq!(ubicacion_de("/api/series/12/subtareas"), (Some(12), None));
    }

    fn personas(ids: &[(i64, Option<i64>)]) -> ACargoPermiso {
        ACargoPermiso::Personas(
            ids.iter()
                .map(|&(id, equipo_id)| Persona { id, equipo_id })
                .collect(),
        )
    }

    #[test]
    fn es_personal_solo_creador_unico_responsable_sin_equipo() {
        let propia = personas(&[(7, Some(3))]);
        assert!(es_personal(7, &propia, false, 7));
        // Creada por otro (p. ej. su jefe), aunque solo la tenga a cargo ella.
        assert!(!es_personal(8, &propia, false, 7));
        // Con dos responsables.
        assert!(!es_personal(
            7,
            &personas(&[(7, Some(3)), (9, Some(3))]),
            false,
            7
        ));
        // Del equipo entero.
        assert!(!es_personal(7, &ACargoPermiso::Equipo(3), true, 7));
        assert!(!es_personal(7, &propia, true, 7));
        // A cargo de otra persona.
        assert!(!es_personal(7, &personas(&[(9, Some(3))]), false, 7));
    }

    #[test]
    fn esta_a_cargo_si_es_responsable_o_de_su_equipo_actual() {
        assert!(esta_a_cargo(&personas(&[(7, Some(3))]), 7, Some(3)));
        assert!(esta_a_cargo(
            &personas(&[(9, Some(3)), (7, Some(3))]),
            7,
            Some(3)
        ));
        // La de un subordinado: el jefe la ve, pero no la tiene a cargo.
        assert!(!esta_a_cargo(&personas(&[(9, Some(3))]), 7, Some(3)));
        assert!(esta_a_cargo(&ACargoPermiso::Equipo(3), 7, Some(3)));
        assert!(!esta_a_cargo(&ACargoPermiso::Equipo(4), 7, Some(3)));
        assert!(!esta_a_cargo(&ACargoPermiso::Equipo(3), 7, None));
    }

    #[test]
    fn crear_solo_para_si_mismo() {
        assert!(crea_personal(&ACargoPedido::Personas(vec![7]), 7));
        assert!(!crea_personal(&ACargoPedido::Personas(vec![8]), 7));
        assert!(!crea_personal(&ACargoPedido::Personas(vec![7, 8]), 7));
        assert!(!crea_personal(&ACargoPedido::Equipo(3), 7));
    }

    fn contexto_mcp() -> ContextoMcp {
        ContextoMcp {
            conexion_id: 42,
            herramienta: "crear_pendiente".to_string(),
        }
    }

    #[test]
    fn con_via_mcp_agrega_via_y_conexion() {
        let detalle = json!({ "responsables": [7], "regla_tipo": "diaria" }).to_string();
        let con = con_via_mcp(&detalle, Some(&contexto_mcp()));
        assert_eq!(
            serde_json::from_str::<Value>(&con).unwrap(),
            json!({ "responsables": [7], "regla_tipo": "diaria", "via": "mcp", "conexion_id": 42 })
        );
    }

    #[test]
    fn sin_mcp_no_cambia_el_detalle() {
        let detalle = json!({ "campos": ["titulo"] }).to_string();
        assert_eq!(con_via_mcp(&detalle, None), detalle);
        // Un detalle que no es un objeto JSON tampoco cambia.
        assert_eq!(con_via_mcp("texto", Some(&contexto_mcp())), "texto");
    }

    #[test]
    fn version_ausente_es_la_vigente() {
        let sin = json!({ "accion": "completar" });
        assert_eq!(
            con_version_vigente(sin, 3),
            json!({ "accion": "completar", "version": 3 })
        );
        let nula = json!({ "accion": "completar", "version": null });
        assert_eq!(
            con_version_vigente(nula, 0),
            json!({ "accion": "completar", "version": 0 })
        );
        // Si viene, se respeta (aunque sea vieja: la decisión da 409).
        let vieja = json!({ "accion": "reabrir", "version": 1 });
        assert_eq!(con_version_vigente(vieja.clone(), 5), vieja);
        // Un cuerpo que no es objeto queda igual: la validación de siempre lo rechaza.
        assert_eq!(con_version_vigente(json!([1]), 5), json!([1]));
    }

    #[test]
    fn accion_admitida_por_herramienta() {
        for (herramienta, cuerpo) in [
            ("completar_pendiente", json!({ "accion": "completar" })),
            ("reabrir_pendiente", json!({ "accion": "reabrir" })),
            (
                "posponer_pendiente",
                json!({ "accion": "posponer", "fecha_nueva": "2026-11-12", "motivo": "x" }),
            ),
            (
                "omitir_pendiente",
                json!({ "accion": "omitir", "motivo": "x" }),
            ),
            (
                "comentar_pendiente",
                json!({ "accion": "comentar", "comentario": "Listo" }),
            ),
        ] {
            assert_eq!(
                accion_admitida(herramienta, &cuerpo),
                Ok(()),
                "{herramienta}"
            );
        }
        for (herramienta, cuerpo) in [
            (
                "completar_pendiente",
                json!({ "accion": "omitir", "motivo": "x" }),
            ),
            ("posponer_pendiente", json!({ "accion": "completar" })),
            ("crear_pendiente", json!({ "accion": "completar" })),
            ("crear_pendiente", json!({ "accion": "reabrir" })),
            ("crear_pendiente", json!({ "accion": "posponer" })),
            ("crear_pendiente", json!({ "accion": "omitir" })),
            (
                "crear_pendiente",
                json!({ "accion": "comentar", "comentario": "x" }),
            ),
            ("completar_pendiente", json!({ "accion": 1 })),
            ("completar_pendiente", json!({})),
            ("completar_pendiente", json!("completar")),
        ] {
            assert_eq!(
                accion_admitida(herramienta, &cuerpo),
                Err(MENSAJE_ACCION),
                "{herramienta} {cuerpo}"
            );
        }
    }

    #[test]
    fn comentar_sin_texto_no_se_admite() {
        for cuerpo in [
            json!({ "accion": "comentar" }),
            json!({ "accion": "comentar", "comentario": null }),
            json!({ "accion": "comentar", "comentario": "" }),
            json!({ "accion": "comentar", "comentario": "   " }),
        ] {
            assert_eq!(
                accion_admitida("comentar_pendiente", &cuerpo),
                Err(MENSAJE_COMENTARIO),
                "{cuerpo}"
            );
        }
    }

    #[test]
    fn un_comentario_en_blanco_no_borra() {
        // Cualquier acción del MCP: el comentario en blanco se quita, como si no viniera.
        for (antes, despues) in [
            (
                json!({ "accion": "completar", "comentario": "" }),
                json!({ "accion": "completar" }),
            ),
            (
                json!({ "accion": "completar", "comentario": " \n\t " }),
                json!({ "accion": "completar" }),
            ),
            (
                json!({ "accion": "omitir", "motivo": "x", "comentario": "  " }),
                json!({ "accion": "omitir", "motivo": "x" }),
            ),
        ] {
            assert_eq!(sin_comentario_en_blanco(antes.clone()), despues, "{antes}");
        }
        // Con texto, `null` u otro tipo, se deja: lo decide la validación de siempre.
        for cuerpo in [
            json!({ "accion": "completar", "comentario": "Listo" }),
            json!({ "accion": "completar", "comentario": null }),
            json!({ "accion": "completar", "comentario": 5 }),
            json!({ "accion": "completar" }),
            json!("completar"),
        ] {
            assert_eq!(sin_comentario_en_blanco(cuerpo.clone()), cuerpo);
        }
    }

    #[test]
    fn la_consulta_del_cumplimiento_admite_equipo_pero_no_otro_usuario() {
        assert!(consulta_propia_salvo_equipo([("equipo", "3")], 7));
        assert!(consulta_propia_salvo_equipo(
            [
                ("equipo", "Ventas"),
                ("desde", "2026-11-10"),
                ("usuario", "7")
            ],
            7
        ));
        assert!(!consulta_propia_salvo_equipo([("usuario", "8")], 7));
        assert!(!consulta_propia_salvo_equipo(
            [("equipo", "3"), ("usuario", "8")],
            7
        ));
    }

    #[test]
    fn comentario_anterior_al_comentar_y_al_completar_con_comentario() {
        for cuerpo in [
            json!({ "accion": "comentar", "comentario": "Listo" }),
            json!({ "accion": "completar", "comentario": "Listo" }),
        ] {
            assert!(trae_comentario_anterior(&cuerpo), "{cuerpo}");
        }
        for cuerpo in [
            json!({ "accion": "completar" }),
            json!({ "accion": "completar", "comentario": null }),
            json!({ "accion": "completar", "comentario": "  " }),
            json!({ "accion": "reabrir" }),
            json!({ "accion": "omitir", "motivo": "x" }),
        ] {
            assert!(!trae_comentario_anterior(&cuerpo), "{cuerpo}");
        }
    }

    #[test]
    fn campo_de_regla_del_corte() {
        assert_eq!(
            campo_de_regla(&json!({ "desde": "2026-11-10", "hora": "09:00" })),
            None
        );
        assert_eq!(
            campo_de_regla(&json!({ "desde": "2026-11-10", "regla_tipo": "diaria" })),
            Some("regla_tipo".to_string())
        );
        assert_eq!(
            campo_de_regla(&json!({ "regla_dias_semana": 2, "regla_tipo": "semanal" })),
            Some("regla_tipo".to_string())
        );
        assert_eq!(
            campo_de_regla(&json!({ "regla_intervalo": null })),
            Some("regla_intervalo".to_string())
        );
        assert_eq!(
            campo_de_regla(&json!({ "desde": "2026-11-10", "si_no_habil": "saltar" })),
            Some("si_no_habil".to_string())
        );
        assert_eq!(campo_de_regla(&json!([1])), None);
    }

    #[test]
    fn corte_sin_historial_solo_en_el_inicio_o_unica() {
        let inicio = NaiveDate::from_ymd_opt(2026, 11, 8).unwrap();
        let hoy = NaiveDate::from_ymd_opt(2026, 11, 10).unwrap();
        assert!(corte_sin_historial(inicio, inicio, false));
        assert!(!corte_sin_historial(hoy, inicio, false));
        assert!(corte_sin_historial(hoy, inicio, true));
    }

    #[test]
    fn un_permiso_de_otra_autorizacion_no_vale() {
        let fecha = "2026-12-31T10:00:00Z";
        assert!(misma_autorizacion(Some(fecha), fecha));
        assert!(!misma_autorizacion(Some("2026-12-01T10:00:00Z"), fecha));
        assert!(!misma_autorizacion(Some(""), fecha));
        assert!(misma_autorizacion(None, fecha));
    }

    #[test]
    fn scopes_concedidos_siempre_leer_y_escribir_solo_si_se_pidio() {
        let ambos = "pendientes:leer pendientes:escribir";
        assert_eq!(scopes_concedidos(ambos, false), ambos);
        assert_eq!(scopes_concedidos(ambos, true), "pendientes:leer");
        assert_eq!(
            scopes_concedidos("pendientes:leer", false),
            "pendientes:leer"
        );
        // Aunque no la pida, leer se concede: las herramientas la necesitan.
        assert_eq!(scopes_concedidos("pendientes:escribir", false), ambos);
        assert_eq!(scopes_concedidos("", false), "pendientes:leer");
        // Scopes desconocidos o parecidos no se conceden.
        assert_eq!(
            scopes_concedidos("pendientes:escribirx admin pendientes:leer", false),
            "pendientes:leer"
        );
    }

    #[test]
    fn hash_de_ticket_es_sha256_hex_del_texto() {
        // SHA-256 de "abc" (FIPS 180-2).
        assert_eq!(
            hash_de_ticket("abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[test]
    fn ticket_es_base64url_sin_relleno_de_32_bytes() {
        let t = ticket_desde_bytes(&[0xff; 32]);
        assert_eq!(t.len(), 43);
        assert!(
            t.bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        );
    }

    #[test]
    fn url_de_fin_con_solicitud_y_ticket_codificados() {
        assert_eq!(
            url_de_fin("https://mcp.example.com", "sol-1", "abc_-9"),
            "https://mcp.example.com/autorizar/fin?solicitud=sol-1&ticket=abc_-9"
        );
        // Una barra final en la base no se duplica; lo raro del id se codifica.
        assert_eq!(
            url_de_fin("http://127.0.0.1:8798/", "a&b=c d", "t"),
            "http://127.0.0.1:8798/autorizar/fin?solicitud=a%26b%3Dc+d&ticket=t"
        );
    }

    #[test]
    fn la_poda_de_solicitudes_deja_una_hora_tras_el_vencimiento() {
        // 2026-11-11T02:00:00Z → se borran las que vencieron antes de 2026-11-11T01:00:00Z.
        let ahora = 1_794_362_400_000;
        assert_eq!(limite_poda_solicitudes(ahora), "2026-11-11T01:00:00Z");
        // Los milisegundos se descartan, como en `expira_en`.
        assert_eq!(limite_poda_solicitudes(ahora + 999), "2026-11-11T01:00:00Z");
    }

    #[test]
    fn la_poda_de_accesos_deja_90_dias() {
        // 2026-11-11T02:00:00Z → se borran los accesos anteriores a 2026-08-13T02:00:00Z.
        let ahora = 1_794_362_400_000;
        assert_eq!(limite_poda_accesos(ahora), "2026-08-13T02:00:00Z");
        assert_eq!(limite_poda_accesos(ahora + 999), "2026-08-13T02:00:00Z");
    }

    #[test]
    fn la_poda_de_limites_deja_hoy_y_los_dos_dias_anteriores() {
        // 2026-11-11T02:00:00Z es el 11 en UTC: se quedan el 9, el 10 y el 11.
        let ahora = 1_794_362_400_000;
        assert_eq!(limite_poda_limites(ahora), "2026-11-09");
        // Justo antes de la medianoche UTC sigue siendo el mismo día.
        assert_eq!(limite_poda_limites(1_794_441_599_999), "2026-11-09");
        assert_eq!(limite_poda_limites(1_794_441_600_000), "2026-11-10");
    }

    #[test]
    fn lista_de_scopes_separa_por_espacios() {
        assert_eq!(
            lista_de_scopes(" pendientes:leer  pendientes:escribir "),
            vec!["pendientes:leer", "pendientes:escribir"]
        );
        assert!(lista_de_scopes("").is_empty());
    }
}
