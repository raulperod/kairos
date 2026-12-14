//! `crear-admin`: genera el SQL que crea la primera cuenta de administrador (solo nativo).
//!
//! ```text
//! cargo run --manifest-path api/Cargo.toml --bin crear-admin -- --nombre "…" --correo "…" --salida admin.sql.tmp
//! ```
//!
//! (Desde la raíz del repositorio; dentro de `api/` basta `cargo run --bin crear-admin -- …`.)
//!
//! Escribe en `--salida` un único `INSERT … WHERE NOT EXISTS (… rol = 'admin')` con el hash
//! de una contraseña temporal, y muestra esa contraseña una sola vez por la salida estándar.
//! En wasm32 el binario no hace nada: existe solo para que el crate compile en ese destino.

#[cfg(not(target_arch = "wasm32"))]
fn main() -> Result<(), nativo::ErrorCli> {
    nativo::ejecutar(std::env::args().skip(1))
}

#[cfg(target_arch = "wasm32")]
fn main() {}

#[cfg(not(target_arch = "wasm32"))]
mod nativo {
    use api::auth::contrasena;
    use api::cuentas::{self, sin_control};
    use api::error::ErrorApi;
    use api::reloj::instante_iso;
    use std::fmt;
    use std::fs::{File, OpenOptions};
    use std::io::Write;
    use std::path::PathBuf;
    use std::time::{SystemTime, UNIX_EPOCH};

    /// Mensaje de uso.
    pub const USO: &str = "Uso (desde la raíz del repositorio): \
        cargo run --manifest-path api/Cargo.toml --bin crear-admin -- --nombre \"Nombre\" \
        --correo \"correo@dominio\" --salida admin.sql.tmp\n\
        (dentro de api/ basta: cargo run --bin crear-admin -- …)";

    /// Error del comando. Su `Debug` es el mensaje en español: es lo que imprime Rust
    /// por la salida de errores cuando `main` devuelve `Err` (y sale con código 1).
    pub struct ErrorCli(pub String);

    impl fmt::Debug for ErrorCli {
        fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
            f.write_str(&self.0)
        }
    }

    fn con_uso(mensaje: &str) -> ErrorCli {
        ErrorCli(format!("{mensaje}\n{USO}"))
    }

    /// Argumentos ya leídos (sin validar).
    #[derive(Debug, PartialEq, Eq)]
    pub struct Argumentos {
        pub nombre: String,
        pub correo: String,
        pub salida: PathBuf,
    }

    /// Lee `--nombre`, `--correo` y `--salida` (cada uno una vez y con valor).
    pub fn leer_argumentos(args: impl IntoIterator<Item = String>) -> Result<Argumentos, ErrorCli> {
        let (mut nombre, mut correo, mut salida) = (None, None, None);
        let mut args = args.into_iter();
        while let Some(opcion) = args.next() {
            let destino = match opcion.as_str() {
                "--nombre" => &mut nombre,
                "--correo" => &mut correo,
                "--salida" => &mut salida,
                otro => return Err(con_uso(&format!("Argumento desconocido: {otro}"))),
            };
            if destino.is_some() {
                return Err(con_uso(&format!("{opcion} aparece más de una vez")));
            }
            let valor = args
                .next()
                .ok_or_else(|| con_uso(&format!("Falta el valor de {opcion}")))?;
            *destino = Some(valor);
        }
        match (nombre, correo, salida) {
            (Some(nombre), Some(correo), Some(salida)) => Ok(Argumentos {
                nombre,
                correo,
                salida: PathBuf::from(salida),
            }),
            _ => Err(con_uso("Faltan argumentos: --nombre, --correo y --salida")),
        }
    }

    /// La sentencia SQL (una sola, terminada en `;`) que crea al administrador si aún no hay
    /// ninguno. Los textos van como literales con las comillas simples duplicadas.
    pub fn sql_admin(nombre: &str, correo: &str, hash: &str, ahora_ms: i64) -> String {
        format!(
            "INSERT INTO usuarios (equipo_id, nombre, correo, rol, hash_contrasena, \
             debe_cambiar_contrasena, activo, totp_activo, intentos_fallidos, creado_en) \
             SELECT NULL, {}, {}, 'admin', {}, 1, 1, 0, 0, {} \
             WHERE NOT EXISTS (SELECT 1 FROM usuarios WHERE rol = 'admin');",
            literal(nombre),
            literal(&correo.to_lowercase()),
            literal(hash),
            literal(&instante_iso(ahora_ms)),
        )
    }

    /// Literal SQL de texto: entre comillas simples y con las de dentro duplicadas.
    fn literal(texto: &str) -> String {
        format!("'{}'", texto.replace('\'', "''"))
    }

    /// Nombre y correo validados con las mismas reglas que las rutas de administración.
    fn validar(args: &Argumentos) -> Result<(String, String), ErrorCli> {
        if !sin_control(&args.nombre) || !sin_control(&args.correo) {
            return Err(ErrorCli(
                "El nombre y el correo no pueden tener saltos de línea ni caracteres de control"
                    .to_string(),
            ));
        }
        let nombre = cuentas::nombre(&args.nombre).map_err(mensaje)?;
        let correo = cuentas::correo(&args.correo).map_err(mensaje)?;
        Ok((nombre, correo))
    }

    fn mensaje(error: ErrorApi) -> ErrorCli {
        match error {
            ErrorApi::Validacion { mensaje, .. } => ErrorCli(mensaje),
            ErrorApi::Interno(detalle) => ErrorCli(format!("Error interno: {detalle}")),
            otro => ErrorCli(format!("Error: {otro:?}")),
        }
    }

    fn aleatorio<const N: usize>() -> Result<[u8; N], ErrorCli> {
        let mut bytes = [0u8; N];
        getrandom::fill(&mut bytes)
            .map_err(|e| ErrorCli(format!("No se pudo obtener azar del sistema: {e}")))?;
        Ok(bytes)
    }

    fn ahora_ms() -> Result<i64, ErrorCli> {
        let duracion = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| ErrorCli("El reloj del sistema es anterior a 1970".to_string()))?;
        i64::try_from(duracion.as_millis())
            .map_err(|_| ErrorCli("El reloj del sistema está fuera de rango".to_string()))
    }

    /// Genera la temporal, escribe el SQL con su hash y devuelve la temporal (que no va al archivo).
    fn escribir(archivo: &mut File, nombre: &str, correo: &str) -> Result<String, ErrorCli> {
        let temporal = contrasena::temporal(&aleatorio::<16>()?);
        let hash = contrasena::hashear(&temporal, &aleatorio::<16>()?).map_err(mensaje)?;
        let sql = sql_admin(nombre, correo, &hash, ahora_ms()?);
        writeln!(archivo, "{sql}")
            .map_err(|e| ErrorCli(format!("No se pudo escribir el archivo: {e}")))?;
        Ok(temporal)
    }

    /// Todo el comando: argumentos → validación → archivo nuevo → hash → instrucciones.
    pub fn ejecutar(args: impl IntoIterator<Item = String>) -> Result<(), ErrorCli> {
        let args = leer_argumentos(args)?;
        let (nombre, correo) = validar(&args)?;
        let ruta = args.salida.display().to_string();
        // `create_new` falla si el archivo ya existe: nunca se sobrescribe nada.
        let mut archivo = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&args.salida)
            .map_err(|e| match e.kind() {
                std::io::ErrorKind::AlreadyExists => {
                    ErrorCli(format!("El archivo {ruta} ya existe; elige otro o bórralo"))
                }
                _ => ErrorCli(format!("No se pudo crear {ruta}: {e}")),
            })?;
        let temporal = match escribir(&mut archivo, &nombre, &correo) {
            Ok(temporal) => temporal,
            Err(error) => {
                drop(archivo);
                // El archivo quedó vacío o a medias: se borra (si falla, el error ya se informa).
                let _ = std::fs::remove_file(&args.salida);
                return Err(error);
            }
        };
        println!("{}", instrucciones(&ruta, &correo, &temporal));
        Ok(())
    }

    /// Lo que se muestra al terminar. El binario no puede saber si el `INSERT` surtirá efecto
    /// (depende de la base a la que se aplique): lo dice y explica cómo comprobarlo.
    pub fn instrucciones(ruta: &str, correo: &str, temporal: &str) -> String {
        format!(
            "Se escribió {ruta}.

Contraseña temporal (se muestra solo esta vez): {temporal}

Siguientes pasos:
  1. Aplica el archivo a la base de producción:
       npx wrangler d1 execute kairos --remote --file \"{ruta}\"
     (o con --local en lugar de --remote para la base de desarrollo).
     Al aplicarlo solo crea la cuenta de {correo} si todavía no existe ningún administrador;
     si ya hay uno, no cambia nada.
  2. Comprueba qué administradores hay:
       npx wrangler d1 execute kairos --remote --command \"SELECT correo FROM usuarios WHERE rol = 'admin'\"
  3. Borra el archivo en cuanto lo apliques: contiene el hash de la contraseña temporal.
  4. Inicia sesión con {correo} y la contraseña temporal; se te pedirá cambiarla."
        )
    }

    #[cfg(test)]
    mod pruebas {
        use super::*;

        const HASH: &str = "$argon2id$v=19$m=19456,t=2,p=1$c2Fs$aGFzaA";
        /// 2026-11-11T02:00:00Z
        const T: i64 = 1_794_362_400_000;

        fn args(lista: &[&str]) -> Vec<String> {
            lista.iter().map(|s| s.to_string()).collect()
        }

        /// Partes del SQL fuera de los literales de texto; falla si queda un literal abierto.
        fn fuera_de_literales(sql: &str) -> String {
            let mut fuera = String::new();
            let mut dentro = false;
            for c in sql.chars() {
                if c == '\'' {
                    // Una comilla duplicada sale y vuelve a entrar: el resultado es el mismo.
                    dentro = !dentro;
                } else if !dentro {
                    fuera.push(c);
                }
            }
            assert!(!dentro, "literal sin cerrar: {sql}");
            fuera
        }

        #[test]
        fn las_instrucciones_no_prometen_lo_que_no_saben() {
            let texto = instrucciones("admin.sql.tmp", "ana@x.mx", "TEMPORAL-123");
            assert!(texto.starts_with("Se escribió admin.sql.tmp."), "{texto}");
            assert!(!texto.contains("con la cuenta de administrador"), "{texto}");
            for parte in [
                "Contraseña temporal (se muestra solo esta vez): TEMPORAL-123",
                "npx wrangler d1 execute kairos --remote --file \"admin.sql.tmp\"",
                "solo crea la cuenta de ana@x.mx si todavía no existe ningún administrador",
                "npx wrangler d1 execute kairos --remote --command \
                 \"SELECT correo FROM usuarios WHERE rol = 'admin'\"",
            ] {
                assert!(texto.contains(parte), "falta {parte:?} en:\n{texto}");
            }
        }

        #[test]
        fn el_uso_dice_el_comando_desde_la_raiz() {
            assert!(
                USO.contains(
                    "cargo run --manifest-path api/Cargo.toml --bin crear-admin -- --nombre"
                ),
                "{USO}"
            );
        }

        #[test]
        fn duplica_las_comillas_simples() {
            let sql = sql_admin("O'Brien", "ob@x.mx", HASH, T);
            assert!(sql.contains("'O''Brien'"), "{sql}");
        }

        #[test]
        fn solo_surte_efecto_si_no_hay_administradores() {
            let sql = sql_admin("Ana", "ana@x.mx", HASH, T);
            assert!(sql.contains("WHERE NOT EXISTS"), "{sql}");
            assert!(
                sql.contains("WHERE NOT EXISTS (SELECT 1 FROM usuarios WHERE rol = 'admin')"),
                "{sql}"
            );
        }

        #[test]
        fn columnas_y_valores_fijados() {
            let sql = sql_admin("Ana", "ana@x.mx", HASH, T);
            assert_eq!(
                sql,
                "INSERT INTO usuarios (equipo_id, nombre, correo, rol, hash_contrasena, \
                 debe_cambiar_contrasena, activo, totp_activo, intentos_fallidos, creado_en) \
                 SELECT NULL, 'Ana', 'ana@x.mx', 'admin', \
                 '$argon2id$v=19$m=19456,t=2,p=1$c2Fs$aGFzaA', 1, 1, 0, 0, \
                 '2026-11-11T02:00:00Z' \
                 WHERE NOT EXISTS (SELECT 1 FROM usuarios WHERE rol = 'admin');"
            );
        }

        #[test]
        fn el_correo_sale_en_minusculas() {
            let sql = sql_admin("Ana", "Ana.Lopez@Empresa.MX", HASH, T);
            assert!(sql.contains("'ana.lopez@empresa.mx'"), "{sql}");
            assert!(!sql.contains("Empresa"), "{sql}");
        }

        #[test]
        fn una_sola_sentencia_terminada_en_punto_y_coma() {
            let sql = sql_admin("Ana; López", "a;b@x.mx", HASH, T);
            assert!(sql.ends_with(';'), "{sql}");
            let fuera = fuera_de_literales(&sql);
            assert_eq!(fuera.matches(';').count(), 1, "{fuera}");
            assert!(fuera.ends_with(';'));
            assert!(!sql.contains('\n'));
        }

        #[test]
        fn un_nombre_malicioso_queda_dentro_del_literal() {
            let malicioso = "x'; DROP TABLE usuarios; --";
            let sql = sql_admin(malicioso, "ana@x.mx", HASH, T);
            assert_eq!(sql.matches('\'').count() % 2, 0, "{sql}");
            let fuera = fuera_de_literales(&sql);
            assert!(!fuera.contains("DROP"), "{fuera}");
            assert!(!fuera.contains("--"), "{fuera}");
            assert_eq!(fuera.matches(';').count(), 1, "{fuera}");
            assert!(sql.contains("'x''; DROP TABLE usuarios; --'"), "{sql}");
        }

        #[test]
        fn lee_los_tres_argumentos_en_cualquier_orden() {
            let leidos = leer_argumentos(args(&[
                "--salida",
                "a.sql.tmp",
                "--nombre",
                "Ana López",
                "--correo",
                "ana@x.mx",
            ]))
            .unwrap();
            assert_eq!(
                leidos,
                Argumentos {
                    nombre: "Ana López".to_string(),
                    correo: "ana@x.mx".to_string(),
                    salida: PathBuf::from("a.sql.tmp"),
                }
            );
        }

        #[test]
        fn argumentos_faltantes_desconocidos_o_repetidos_muestran_el_uso() {
            for lista in [
                &[][..],
                &["--nombre", "Ana", "--correo", "a@x.mx"][..],
                &["--nombre", "Ana", "--correo", "a@x.mx", "--salida"][..],
                &[
                    "--nombre", "Ana", "--correo", "a@x.mx", "--salida", "s", "--rol", "x",
                ][..],
                &[
                    "--nombre", "Ana", "--nombre", "Bea", "--correo", "a@x.mx", "--salida", "s",
                ][..],
                &["Ana", "--correo", "a@x.mx", "--salida", "s"][..],
            ] {
                let error = leer_argumentos(args(lista)).unwrap_err();
                assert!(error.0.contains(USO), "{lista:?}: {}", error.0);
            }
        }

        #[test]
        fn rechaza_nombre_o_correo_invalidos_sin_escribir_nada() {
            let dir = std::env::temp_dir().join(format!("crear-admin-{}", std::process::id()));
            let salida = dir.join("no-debe-existir.sql.tmp");
            let salida_texto = salida.to_string_lossy().to_string();
            for (nombre, correo) in [
                ("", "a@x.mx"),
                ("Ana\nDROP", "a@x.mx"),
                ("Ana", "sin-arroba"),
                ("Ana", "a@x.mx\n"),
            ] {
                let r = ejecutar(args(&[
                    "--nombre",
                    nombre,
                    "--correo",
                    correo,
                    "--salida",
                    &salida_texto,
                ]));
                assert!(r.is_err(), "{nombre:?} {correo:?}");
                assert!(!salida.exists());
            }
        }

        #[test]
        fn no_sobrescribe_un_archivo_existente() {
            let ruta =
                std::env::temp_dir().join(format!("crear-admin-existe-{}.tmp", std::process::id()));
            std::fs::write(&ruta, "previo").unwrap();
            let r = ejecutar(args(&[
                "--nombre",
                "Ana",
                "--correo",
                "ana@x.mx",
                "--salida",
                &ruta.to_string_lossy(),
            ]));
            let contenido = std::fs::read_to_string(&ruta).unwrap();
            std::fs::remove_file(&ruta).unwrap();
            assert!(r.unwrap_err().0.contains("ya existe"));
            assert_eq!(contenido, "previo");
        }
    }
}
