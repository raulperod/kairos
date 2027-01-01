use super::*;
use chrono::NaiveDate;
use serde_json::json;

fn dia(anio: i32, mes: u32, d: u32) -> NaiveDate {
    NaiveDate::from_ymd_opt(anio, mes, d).unwrap()
}

fn objeto(tipo: &str, nombre: &str, tabla: &str, sql: Option<&str>) -> Objeto {
    Objeto {
        tipo: tipo.into(),
        nombre: nombre.into(),
        tabla: tabla.into(),
        sql: sql.map(Into::into),
    }
}

fn estructura(nombre: &str) -> Objeto {
    let sql = format!("CREATE TABLE {nombre} (id INTEGER)");
    objeto("table", nombre, nombre, Some(&sql))
}

fn tabla(nombre: &str, columnas: &[&str], filas: Vec<Vec<Valor>>) -> Tabla {
    Tabla {
        nombre: nombre.into(),
        columnas: columnas.iter().map(|c| c.to_string()).collect(),
        filas,
    }
}

fn texto_de(lectura: &Lectura) -> String {
    let generado = dia(2026, 12, 24).and_hms_opt(23, 59, 30).unwrap();
    armar(lectura, generado, Some("0011_ausencias.sql")).texto
}

fn con_valores(valores: Vec<Valor>) -> String {
    let columnas: Vec<String> = (0..valores.len()).map(|i| format!("c{i}")).collect();
    texto_de(&Lectura {
        objetos: vec![estructura("t")],
        tablas: vec![Tabla {
            nombre: "t".into(),
            columnas,
            filas: vec![valores],
        }],
        secuencias: vec![],
    })
}

#[test]
fn escapa_texto_con_comillas_saltos_y_emojis() {
    let texto = con_valores(vec![Valor::Texto("O'Brien\nñ 🎯".into())]);
    assert!(texto.contains("VALUES ('O''Brien\nñ 🎯');"), "{texto}");
}

#[test]
fn escapa_identificadores_con_comillas() {
    let texto = texto_de(&Lectura {
        objetos: vec![],
        tablas: vec![tabla("a\"b", &["c\"d"], vec![vec![Valor::Nulo]])],
        secuencias: vec![],
    });
    assert!(
        texto.contains("INSERT INTO \"a\"\"b\" (\"c\"\"d\") VALUES (NULL);"),
        "{texto}"
    );
}

#[test]
fn escribe_nulos_numeros_y_binarios() {
    let texto = con_valores(vec![
        Valor::Nulo,
        Valor::Entero(42),
        Valor::Entero(-7),
        Valor::Real(1.5),
        Valor::Real(2.0),
        Valor::Binario(vec![0x00, 0xff, 0x10]),
        Valor::Real(f64::NAN),
        Valor::Real(f64::INFINITY),
    ]);
    assert!(
        texto.contains("VALUES (NULL, 42, -7, 1.5, 2.0, X'00ff10', NULL, NULL);"),
        "{texto}"
    );
}

#[test]
fn valor_de_json_distingue_tipos() {
    assert_eq!(valor_de_json(&json!(null)), Valor::Nulo);
    assert_eq!(valor_de_json(&json!(-7)), Valor::Entero(-7));
    assert_eq!(valor_de_json(&json!(1.5)), Valor::Real(1.5));
    assert_eq!(
        valor_de_json(&json!(u64::MAX)),
        Valor::Real(u64::MAX as f64)
    );
    assert_eq!(valor_de_json(&json!("hola")), Valor::Texto("hola".into()));
    assert_eq!(
        valor_de_json(&json!([0, 255, 16])),
        Valor::Binario(vec![0, 255, 16])
    );
    assert_eq!(valor_de_json(&json!([256])), Valor::Texto("[256]".into()));
    assert_eq!(valor_de_json(&json!(true)), Valor::Texto("true".into()));
}

#[test]
fn omite_filas_de_tablas_que_caducan_pero_conserva_su_estructura() {
    for nombre in TABLAS_SIN_FILAS {
        let objetos = vec![estructura(nombre)];
        assert!(tablas_a_leer(&objetos).is_empty());
        let texto = texto_de(&Lectura {
            objetos,
            tablas: vec![tabla(nombre, &["id"], vec![vec![Valor::Entero(1)]])],
            secuencias: vec![],
        });
        assert!(
            texto.contains(&format!("CREATE TABLE {nombre} (id INTEGER);")),
            "{texto}"
        );
        assert!(!texto.contains("INSERT INTO"), "{texto}");
    }
}

#[test]
fn omite_tablas_internas_salvo_sqlite_sequence() {
    let objetos = vec![
        estructura("_cf_KV"),
        objeto(
            "index",
            "i_interno",
            "_cf_KV",
            Some("CREATE INDEX i_interno ON _cf_KV (key)"),
        ),
        estructura("d1_migrations"),
        objeto(
            "table",
            "sqlite_sequence",
            "sqlite_sequence",
            Some("CREATE TABLE sqlite_sequence(name,seq)"),
        ),
        estructura("series"),
    ];
    assert_eq!(tablas_a_leer(&objetos), ["d1_migrations", "series"]);
    let texto = texto_de(&Lectura {
        objetos,
        tablas: vec![
            tabla("_cf_KV", &["key"], vec![vec![Valor::Entero(1)]]),
            tabla("d1_migrations", &["id"], vec![vec![Valor::Entero(1)]]),
        ],
        secuencias: vec![("series".into(), 12)],
    });
    assert!(!texto.contains("_cf_KV"), "{texto}");
    assert!(!texto.contains("CREATE TABLE sqlite_sequence"), "{texto}");
    assert!(
        texto
            .contains("INSERT INTO \"sqlite_sequence\" (\"name\", \"seq\") VALUES ('series', 12);"),
        "{texto}"
    );
    assert!(texto.contains("CREATE TABLE d1_migrations (id INTEGER);"));
    assert!(texto.contains("INSERT INTO \"d1_migrations\" (\"id\") VALUES (1);"));
}

#[test]
fn estructura_antes_que_filas_e_indices_despues_de_su_tabla() {
    let texto = texto_de(&Lectura {
        objetos: vec![
            estructura("a"),
            objeto("index", "i", "a", Some("CREATE INDEX i ON a (id)")),
            objeto("index", "sqlite_autoindex_a_1", "a", None),
            objeto("trigger", "d", "a", Some("CREATE TRIGGER d")),
            objeto("view", "v", "v", Some("CREATE VIEW v")),
            estructura("b"),
        ],
        tablas: vec![
            tabla("a", &["id"], vec![vec![Valor::Entero(1)]]),
            tabla("b", &["id"], vec![vec![Valor::Entero(2)]]),
        ],
        secuencias: vec![("a".into(), 1)],
    });
    let sentencias: Vec<&str> = texto.lines().filter(|l| !l.starts_with("--")).collect();
    // El contador que ya dejaron las filas se borra antes de poner el guardado.
    assert_eq!(
        sentencias,
        [
            "PRAGMA defer_foreign_keys=TRUE;",
            "CREATE TABLE a (id INTEGER);",
            "CREATE TABLE b (id INTEGER);",
            "INSERT INTO \"a\" (\"id\") VALUES (1);",
            "INSERT INTO \"b\" (\"id\") VALUES (2);",
            "CREATE INDEX i ON a (id);",
            "CREATE TRIGGER d;",
            "CREATE VIEW v;",
            "DELETE FROM \"sqlite_sequence\";",
            "INSERT INTO \"sqlite_sequence\" (\"name\", \"seq\") VALUES ('a', 1);",
        ]
    );
    assert!(texto.ends_with(";\n"));
}

#[test]
fn tabla_vacia_solo_lleva_estructura() {
    let texto = texto_de(&Lectura {
        objetos: vec![estructura("a")],
        tablas: vec![tabla("a", &[], vec![])],
        secuencias: vec![],
    });
    assert!(texto.contains("CREATE TABLE a (id INTEGER);"));
    assert!(!texto.contains("INSERT"), "{texto}");
    assert!(!texto.contains("sqlite_sequence"), "{texto}");
}

#[test]
fn encabezado_con_fecha_de_hermosillo() {
    let texto = texto_de(&Lectura {
        objetos: vec![],
        tablas: vec![],
        secuencias: vec![],
    });
    assert_eq!(
        texto,
        "-- Respaldo de Kairos\n\
         -- Generado: 2026-12-24 23:59 (America/Hermosillo)\n\
         -- Última migración: 0011_ausencias.sql\n\
         -- Trae los pendientes y los datos de acceso de todas las cuentas. \
         Guárdalo como guardarías una contraseña y no lo compartas.\n\
         -- Para restaurarlo, sigue la sección «Respaldo y mudanza» del README.\n\
         PRAGMA defer_foreign_keys=TRUE;\n"
    );
    assert!(!texto.contains("BEGIN"));
}

#[test]
fn nombre_de_archivo_con_el_dia_local() {
    assert_eq!(
        nombre_de_archivo(dia(2026, 12, 24)),
        "kairos-respaldo-2026-12-24.sql"
    );
}

#[test]
fn atraso_en_el_limite_de_30_dias() {
    let hoy = dia(2026, 12, 31);
    assert_eq!(atraso(None, hoy), Some(Atraso::Nunca));
    assert_eq!(atraso(Some(dia(2026, 12, 1)), hoy), None);
    assert_eq!(atraso(Some(dia(2026, 11, 30)), hoy), Some(Atraso::Vencido));
    assert_eq!(json!(Atraso::Nunca), json!("nunca"));
    assert_eq!(json!(Atraso::Vencido), json!("vencido"));
}

#[test]
fn cuenta_filas_sin_sqlite_sequence() {
    let generado = dia(2026, 12, 24).and_hms_opt(8, 0, 0).unwrap();
    let respaldo = armar(
        &Lectura {
            objetos: vec![],
            tablas: vec![
                tabla(
                    "a",
                    &["id"],
                    vec![vec![Valor::Entero(1)], vec![Valor::Entero(2)]],
                ),
                tabla("b", &["id"], vec![vec![Valor::Entero(3)]]),
                tabla("sesiones", &["id"], vec![vec![Valor::Entero(4)]]),
            ],
            secuencias: vec![("a".into(), 2)],
        },
        generado,
        None,
    );
    assert_eq!(respaldo.filas, 3);
    assert!(respaldo.texto.contains("-- Última migración: ninguna\n"));
}

#[test]
fn vista_que_termina_en_comentario_no_se_traga_el_punto_y_coma() {
    let texto = texto_de(&Lectura {
        objetos: vec![objeto(
            "view",
            "v",
            "v",
            Some("CREATE VIEW v AS\nSELECT 1 -- un comentario"),
        )],
        tablas: vec![],
        secuencias: vec![],
    });
    assert!(
        texto.contains("CREATE VIEW v AS\nSELECT 1 -- un comentario\n;\n"),
        "{texto}"
    );
    // Sin comentario al final, el `;` va pegado.
    let texto = texto_de(&Lectura {
        objetos: vec![objeto(
            "view",
            "v",
            "v",
            Some("CREATE VIEW v AS -- arriba\nSELECT 1"),
        )],
        tablas: vec![],
        secuencias: vec![],
    });
    assert!(
        texto.contains("CREATE VIEW v AS -- arriba\nSELECT 1;\n"),
        "{texto}"
    );
}

#[test]
fn admin_sin_totp_solo_da_contrasena() {
    // Sin la verificación activa, el código que llegue se ignora.
    assert_eq!(codigo_pedido(false, None, Some("123456")), Codigo::NoSePide);
    assert_eq!(
        codigo_pedido(false, Some("cifrado"), None),
        Codigo::NoSePide
    );
}

#[test]
fn totp_activo_sin_secreto_falla_cerrado() {
    // Activa pero sin secreto guardado: es un estado roto y no basta la contraseña, como en el
    // inicio de sesión. La ruta lo vuelve un error interno.
    for codigo in [None, Some(""), Some("123456")] {
        assert_eq!(codigo_pedido(true, None, codigo), Codigo::SinSecreto);
    }
}

#[test]
fn con_totp_el_codigo_vacio_falta_y_el_otro_se_comprueba() {
    for vacio in [None, Some(""), Some("   ")] {
        assert_eq!(codigo_pedido(true, Some("cifrado"), vacio), Codigo::Falta);
    }
    assert_eq!(
        codigo_pedido(true, Some("cifrado"), Some(" 123456 ")),
        Codigo::Comprobar {
            secreto_cifrado: "cifrado",
            codigo: "123456",
        }
    );
}

#[test]
fn ultima_migracion_es_la_de_mayor_id() {
    let migracion = |id: i64, nombre: &str| vec![Valor::Entero(id), Valor::Texto(nombre.into())];
    let lectura = |filas: Vec<Vec<Valor>>| Lectura {
        objetos: vec![],
        tablas: vec![tabla("d1_migrations", &["id", "name"], filas)],
        secuencias: vec![],
    };
    let desordenadas = lectura(vec![
        migracion(2, "0002_fase_2.sql"),
        migracion(11, "0011_ausencias.sql"),
        migracion(3, "0003_ids_sin_reutilizar.sql"),
    ]);
    assert_eq!(
        ultima_migracion(&desordenadas).as_deref(),
        Some("0011_ausencias.sql")
    );
    assert_eq!(ultima_migracion(&lectura(vec![])), None);
    let sin_tabla = Lectura {
        objetos: vec![],
        tablas: vec![],
        secuencias: vec![],
    };
    assert_eq!(ultima_migracion(&sin_tabla), None);
}

#[test]
fn atraso_para_hoy_no_tumba_la_pantalla_si_falla_la_consulta() {
    let hoy = dia(2026, 12, 31);
    let zona = "America/Hermosillo";
    // Sin falla: el mismo atraso de siempre, con el día local (07:00 UTC del 1 de diciembre es
    // medianoche en Hermosillo).
    assert_eq!(
        atraso_para_hoy(Ok::<_, ()>(None), zona, hoy),
        Ok(Some(Atraso::Nunca))
    );
    assert_eq!(
        atraso_para_hoy(Ok::<_, ()>(Some("2026-12-01T07:00:00Z")), zona, hoy),
        Ok(None)
    );
    assert_eq!(
        atraso_para_hoy(Ok::<_, ()>(Some("2026-12-01T06:59:59Z")), zona, hoy),
        Ok(Some(Atraso::Vencido))
    );
    // Con falla: un motivo para la bitácora del Worker, sin valores de los datos.
    let motivo = atraso_para_hoy(Err::<Option<&str>, _>("D1 caída"), zona, hoy).unwrap_err();
    assert!(!motivo.contains("D1 caída"), "{motivo}");
    let motivo = atraso_para_hoy(Ok::<_, ()>(Some("no-es-fecha")), zona, hoy).unwrap_err();
    assert!(!motivo.contains("no-es-fecha"), "{motivo}");
}

#[test]
fn las_conexiones_mcp_salen_revocadas() {
    let fila = |id, revocada| vec![Valor::Entero(id), revocada];
    let antes = Valor::Texto("2026-12-01T00:00:00Z".into());
    let mut lectura = Lectura {
        objetos: vec![],
        tablas: vec![
            tabla(
                "conexiones_mcp",
                &["id", "revocada_en"],
                vec![fila(1, Valor::Nulo), fila(2, antes.clone())],
            ),
            tabla("otra", &["id", "revocada_en"], vec![fila(3, Valor::Nulo)]),
        ],
        secuencias: vec![],
    };
    revocar_conexiones(&mut lectura, "2026-12-31T00:00:00Z");
    let ahora = Valor::Texto("2026-12-31T00:00:00Z".into());
    assert_eq!(
        lectura.tablas[0].filas,
        vec![fila(1, ahora), fila(2, antes)]
    );
    assert_eq!(lectura.tablas[1].filas, vec![fila(3, Valor::Nulo)]);
}
