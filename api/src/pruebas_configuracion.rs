//! Pruebas de `wrangler.toml` y `mcp/wrangler.toml`: los secretos nunca van como variables, y la
//! configuración de producción (`wrangler.produccion.toml`, solo local) tiene las mismas claves.
//!
//! En el Worker un secreto y una variable de `[vars]` llegan igual (las dos son texto en `env`;
//! en workers-rs `Env::secret` y `Env::var` leen el mismo enlace), así que el código no puede
//! negarse a una clave puesta por error en `[vars]`. Esta prueba lo impide antes del despliegue.

/// Secretos que solo se cargan con `wrangler secret put` (o `--var` en las pruebas).
const SECRETOS: [&str; 4] = [
    "RESEND_API_KEY",
    "CLAVE_TOTP",
    "VAPID_PRIVADA",
    "MCP_INTERNO",
];

/// Los secretos que aparecen como clave (`NOMBRE = ...`) en algún lugar del TOML, sin contar
/// comentarios.
fn secretos_declarados(toml: &str) -> Vec<&'static str> {
    let mut hallados = Vec::new();
    for linea in toml.lines() {
        let linea = linea.trim();
        if linea.starts_with('#') {
            continue;
        }
        let Some((clave, _)) = linea.split_once('=') else {
            continue;
        };
        let clave = clave.trim().trim_matches('"');
        if let Some(secreto) = SECRETOS.iter().find(|s| **s == clave) {
            hallados.push(*secreto);
        }
    }
    hallados
}

#[test]
fn detecta_un_secreto_puesto_en_vars() {
    let toml = "[vars]\n# RESEND_API_KEY va como secreto\nZONA = \"x\"\nRESEND_API_KEY = \"re_123\"\n\
                [env.staging.vars]\n\"CLAVE_TOTP\"=\"abc\"\n";
    assert_eq!(secretos_declarados(toml), ["RESEND_API_KEY", "CLAVE_TOTP"]);
    assert!(secretos_declarados("[vars]\n# CLAVE_TOTP = \"no\"\nRESEND_URL = \"u\"\n").is_empty());
}

#[test]
fn wrangler_toml_no_declara_secretos() {
    let toml = include_str!(concat!(env!("CARGO_MANIFEST_DIR"), "/../wrangler.toml"));
    assert!(
        secretos_declarados(toml).is_empty(),
        "wrangler.toml declara un secreto como variable: {:?}; cárgalo con `wrangler secret put`",
        secretos_declarados(toml)
    );
}

/// El Worker `kairos-mcp` recibe `MCP_INTERNO` igual: solo con `wrangler secret put -c mcp/wrangler.toml`.
#[test]
fn mcp_wrangler_toml_no_declara_secretos() {
    let toml = include_str!(concat!(env!("CARGO_MANIFEST_DIR"), "/../mcp/wrangler.toml"));
    assert!(
        secretos_declarados(toml).is_empty(),
        "mcp/wrangler.toml declara un secreto como variable: {:?}; cárgalo con \
         `wrangler secret put -c mcp/wrangler.toml`",
        secretos_declarados(toml)
    );
}

/// Las claves de un TOML como `sección.clave` (sin comentarios ni valores), para comparar dos
/// archivos sin mirar lo que vale cada una.
fn claves(toml: &str) -> std::collections::BTreeSet<String> {
    let mut seccion = String::new();
    let mut halladas = std::collections::BTreeSet::new();
    for linea in toml.lines() {
        let linea = linea.trim();
        if linea.is_empty() || linea.starts_with('#') {
            continue;
        }
        if linea.starts_with('[') {
            seccion = linea.trim_matches(|c| c == '[' || c == ']').trim().to_string();
            halladas.insert(seccion.clone());
            continue;
        }
        if let Some((clave, _)) = linea.split_once('=') {
            halladas.insert(format!("{seccion}.{}", clave.trim().trim_matches('"')));
        }
    }
    halladas
}

#[test]
fn claves_lista_secciones_y_claves_sin_valores() {
    let toml = "name = \"k\"\n# nota = 1\n[vars]\nA = \"x=y\"\n[[routes]]\npattern = \"p\"\n";
    let halladas: Vec<String> = claves(toml).into_iter().collect();
    assert_eq!(halladas, [".name", "routes", "routes.pattern", "vars", "vars.A"]);
}

/// La plantilla (en git, con valores de ejemplo) y la configuración de producción (ignorada por
/// git) deben declarar lo mismo: una variable nueva que solo esté en una de las dos es un
/// despliegue al que le falta algo. Donde no hay archivo de producción (un clon recién hecho, CI)
/// no hay nada que comparar.
fn comprobar_produccion(plantilla: &str, ruta_produccion: &str) {
    let ruta = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join(ruta_produccion);
    let Ok(produccion) = std::fs::read_to_string(&ruta) else {
        return;
    };
    assert!(
        secretos_declarados(&produccion).is_empty(),
        "{ruta_produccion} declara un secreto como variable: {:?}; cárgalo con `wrangler secret put`",
        secretos_declarados(&produccion)
    );
    let (de_plantilla, de_produccion) = (claves(plantilla), claves(&produccion));
    let faltan: Vec<_> = de_plantilla.difference(&de_produccion).collect();
    let sobran: Vec<_> = de_produccion.difference(&de_plantilla).collect();
    assert!(
        faltan.is_empty() && sobran.is_empty(),
        "{ruta_produccion} no tiene las mismas claves que su plantilla. Le faltan: {faltan:?}. \
         Tiene de más: {sobran:?}"
    );
}

#[test]
fn wrangler_produccion_tiene_las_claves_de_la_plantilla() {
    comprobar_produccion(
        include_str!(concat!(env!("CARGO_MANIFEST_DIR"), "/../wrangler.toml")),
        "../wrangler.produccion.toml",
    );
}

#[test]
fn mcp_wrangler_produccion_tiene_las_claves_de_la_plantilla() {
    comprobar_produccion(
        include_str!(concat!(env!("CARGO_MANIFEST_DIR"), "/../mcp/wrangler.toml")),
        "../mcp/wrangler.produccion.toml",
    );
}
