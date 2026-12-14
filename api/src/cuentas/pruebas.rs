use super::*;
use serde_json::json;

/// 2026-11-11T02:00:00Z
const T: i64 = 1_794_362_400_000;

fn campo_de<T: std::fmt::Debug>(r: Resultado<T>) -> String {
    match r {
        Err(ErrorApi::Validacion { campo: Some(c), .. }) => c,
        otro => panic!("se esperaba validación con campo: {otro:?}"),
    }
}

fn error_de<T: std::fmt::Debug>(r: Resultado<T>) -> (String, String) {
    match r {
        Err(ErrorApi::Validacion {
            mensaje,
            campo: Some(c),
        }) => (c, mensaje),
        otro => panic!("se esperaba validación con campo: {otro:?}"),
    }
}

fn estado(rol: Rol, equipo_id: Option<i64>, activo: bool) -> EstadoCuenta {
    EstadoCuenta {
        nombre: "Ana".to_string(),
        rol,
        equipo_id,
        activo,
    }
}

fn cuenta() -> Cuenta {
    Cuenta {
        id: 7,
        equipo_id: Some(3),
        nombre: "Ana".to_string(),
        correo: "ana@x.mx".to_string(),
        rol: "jefe".to_string(),
        debe_cambiar_contrasena: 1,
        totp_activo: 0,
        bloqueado_hasta: None,
        activo: 1,
        creado_en: "2026-11-10T12:00:00Z".to_string(),
    }
}

// ---------- nombre ----------

#[test]
fn nombre_se_recorta() {
    assert_eq!(nombre("  Ana López \n").unwrap(), "Ana López");
}

#[test]
fn nombre_vacio_es_obligatorio() {
    for texto in ["", "   ", "\n\t"] {
        assert_eq!(
            nombre(texto),
            Err(ErrorApi::Validacion {
                mensaje: "El nombre es obligatorio".to_string(),
                campo: Some("nombre".to_string()),
            }),
            "{texto:?}"
        );
    }
}

#[test]
fn nombre_hasta_120_caracteres_no_bytes() {
    assert_eq!(nombre(&"ñ".repeat(120)).unwrap(), "ñ".repeat(120));
    let (campo, mensaje) = error_de(nombre(&"a".repeat(121)));
    assert_eq!(campo, "nombre");
    assert_eq!(mensaje, "El nombre no puede tener más de 120 caracteres");
    // Los espacios de los extremos no cuentan.
    assert!(nombre(&format!("  {}  ", "a".repeat(120))).is_ok());
}

// ---------- correo ----------

#[test]
fn correo_se_recorta_y_pasa_a_minusculas() {
    assert_eq!(
        correo("  Ana.Lopez@Empresa.MX ").unwrap(),
        "ana.lopez@empresa.mx"
    );
}

#[test]
fn correo_vacio_es_obligatorio() {
    let (campo, mensaje) = error_de(correo("  "));
    assert_eq!(campo, "correo");
    assert_eq!(mensaje, "El correo es obligatorio");
}

#[test]
fn correo_invalido() {
    for texto in [
        "sin-arroba",
        "@dominio.mx",
        "ana@",
        "@",
        "ana@@dominio.mx",
        "ana@dom@inio.mx",
        "ana lopez@dominio.mx",
        "ana@dominio .mx",
        "ana\t@dominio.mx",
        "ana\u{0}@dominio.mx",
        "ana@dominio\u{7f}.mx",
    ] {
        assert_eq!(
            correo(texto),
            Err(ErrorApi::Validacion {
                mensaje: "El correo no es válido".to_string(),
                campo: Some("correo".to_string()),
            }),
            "{texto:?}"
        );
    }
}

#[test]
fn correo_hasta_254_caracteres() {
    let local = "a".repeat(64);
    let dominio = format!("{}.mx", "d".repeat(254 - 64 - 1 - 3));
    let justo = format!("{local}@{dominio}");
    assert_eq!(justo.chars().count(), 254);
    assert_eq!(correo(&justo).unwrap(), justo);
    assert_eq!(campo_de(correo(&format!("a{justo}"))), "correo");
}

// ---------- rol y regla del equipo ----------

#[test]
fn rol_exacto() {
    assert_eq!(rol("admin"), Ok(Rol::Admin));
    assert_eq!(rol("jefe"), Ok(Rol::Jefe));
    assert_eq!(rol("miembro"), Ok(Rol::Miembro));
    for texto in ["Admin", " jefe", "otro", ""] {
        assert_eq!(campo_de(rol(texto)), "rol", "{texto:?}");
    }
}

#[test]
fn jefe_y_miembro_exigen_equipo() {
    for r in [Rol::Jefe, Rol::Miembro] {
        assert_eq!(
            regla_equipo(r, None),
            Err(ErrorApi::Validacion {
                mensaje: "El equipo es obligatorio para este rol".to_string(),
                campo: Some("equipo_id".to_string()),
            })
        );
        assert_eq!(regla_equipo(r, Some(1)), Ok(()));
    }
    assert_eq!(regla_equipo(Rol::Admin, None), Ok(()));
    assert_eq!(regla_equipo(Rol::Admin, Some(1)), Ok(()));
}

// ---------- equipos ----------

#[test]
fn nombre_de_equipo_valida() {
    assert_eq!(
        nombre_de_equipo(&json!({ "nombre": " Ventas " })).unwrap(),
        "Ventas"
    );
    assert_eq!(campo_de(nombre_de_equipo(&json!({}))), "nombre");
    assert_eq!(
        campo_de(nombre_de_equipo(&json!({ "nombre": 3 }))),
        "nombre"
    );
    assert_eq!(
        campo_de(nombre_de_equipo(&json!({ "nombre": null }))),
        "nombre"
    );
    assert_eq!(
        campo_de(nombre_de_equipo(&json!({ "nombre": " " }))),
        "nombre"
    );
    assert_eq!(
        campo_de(nombre_de_equipo(&json!({ "nombre": "a".repeat(121) }))),
        "nombre"
    );
}

#[test]
fn campos_desconocidos_se_rechazan() {
    assert_eq!(
        error_de(nombre_de_equipo(&json!({ "nombre": "V", "id": 3 }))),
        ("id".to_string(), "Este dato no se admite".to_string())
    );
    let base = json!({ "nombre": "Ana", "correo": "a@b.mx", "rol": "admin" });
    let mut con_extra = base.clone();
    con_extra["contrasena"] = json!("x");
    assert_eq!(campo_de(nuevo_usuario(&con_extra)), "contrasena");
    assert_eq!(
        campo_de(cambios_usuario(&json!({ "totp_activo": false }))),
        "totp_activo"
    );
    assert_eq!(
        campo_de(que_restablecer(&json!({ "que": "totp", "x": 1 }))),
        "x"
    );
}

#[test]
fn cuerpo_que_no_es_objeto_es_validacion_sin_campo() {
    for cuerpo in [json!([]), json!("x"), json!(3), json!(null)] {
        for r in [
            nombre_de_equipo(&cuerpo).map(|_| ()),
            nuevo_usuario(&cuerpo).map(|_| ()),
            cambios_usuario(&cuerpo).map(|_| ()),
            que_restablecer(&cuerpo).map(|_| ()),
        ] {
            assert!(
                matches!(r, Err(ErrorApi::Validacion { campo: None, .. })),
                "{cuerpo:?}: {r:?}"
            );
        }
    }
}

// ---------- POST /usuarios ----------

#[test]
fn nuevo_usuario_valido_y_normalizado() {
    let u = nuevo_usuario(&json!({
        "nombre": " Ana ", "correo": " Ana@X.MX ", "rol": "miembro", "equipo_id": 4
    }))
    .unwrap();
    assert_eq!(
        u,
        NuevoUsuario {
            nombre: "Ana".to_string(),
            correo: "ana@x.mx".to_string(),
            rol: Rol::Miembro,
            equipo_id: Some(4),
        }
    );
    // El administrador puede no tener equipo (ausente o null).
    for cuerpo in [
        json!({ "nombre": "B", "correo": "b@x.mx", "rol": "admin" }),
        json!({ "nombre": "B", "correo": "b@x.mx", "rol": "admin", "equipo_id": null }),
    ] {
        assert_eq!(nuevo_usuario(&cuerpo).unwrap().equipo_id, None);
    }
}

#[test]
fn nuevo_usuario_errores_por_campo() {
    let casos = [
        (json!({ "correo": "a@b.mx", "rol": "admin" }), "nombre"),
        (
            json!({ "nombre": 3, "correo": "a@b.mx", "rol": "admin" }),
            "nombre",
        ),
        (json!({ "nombre": "A", "rol": "admin" }), "correo"),
        (
            json!({ "nombre": "A", "correo": 5, "rol": "admin" }),
            "correo",
        ),
        (
            json!({ "nombre": "A", "correo": "sin-arroba", "rol": "admin" }),
            "correo",
        ),
        (json!({ "nombre": "A", "correo": "a@b.mx" }), "rol"),
        (
            json!({ "nombre": "A", "correo": "a@b.mx", "rol": "otro" }),
            "rol",
        ),
        (
            json!({ "nombre": "A", "correo": "a@b.mx", "rol": true }),
            "rol",
        ),
        (
            json!({ "nombre": "A", "correo": "a@b.mx", "rol": "jefe" }),
            "equipo_id",
        ),
        (
            json!({ "nombre": "A", "correo": "a@b.mx", "rol": "miembro", "equipo_id": null }),
            "equipo_id",
        ),
        (
            json!({ "nombre": "A", "correo": "a@b.mx", "rol": "miembro", "equipo_id": "3" }),
            "equipo_id",
        ),
        (
            json!({ "nombre": "A", "correo": "a@b.mx", "rol": "miembro", "equipo_id": 1.5 }),
            "equipo_id",
        ),
        (
            json!({ "nombre": "A", "correo": "a@b.mx", "rol": "miembro", "equipo_id": 0 }),
            "equipo_id",
        ),
        (
            json!({ "nombre": "A", "correo": "a@b.mx", "rol": "miembro", "equipo_id": -2 }),
            "equipo_id",
        ),
    ];
    for (cuerpo, campo) in casos {
        assert_eq!(campo_de(nuevo_usuario(&cuerpo)), campo, "{cuerpo}");
    }
}

// ---------- PATCH /usuarios/:id ----------

#[test]
fn cambios_distinguen_ausente_de_null() {
    assert_eq!(
        cambios_usuario(&json!({})).unwrap(),
        CambiosUsuario::default()
    );
    assert_eq!(
        cambios_usuario(&json!({ "equipo_id": null })).unwrap(),
        CambiosUsuario {
            equipo_id: Some(None),
            ..CambiosUsuario::default()
        }
    );
    assert_eq!(
        cambios_usuario(&json!({
            "nombre": " Bea ", "rol": "jefe", "equipo_id": 2, "activo": false
        }))
        .unwrap(),
        CambiosUsuario {
            nombre: Some("Bea".to_string()),
            rol: Some(Rol::Jefe),
            equipo_id: Some(Some(2)),
            activo: Some(false),
        }
    );
}

#[test]
fn cambios_errores_por_campo() {
    let casos = [
        (json!({ "correo": "otro@x.mx" }), "correo"),
        (json!({ "correo": null }), "correo"),
        (json!({ "nombre": null }), "nombre"),
        (json!({ "nombre": 1 }), "nombre"),
        (json!({ "nombre": "" }), "nombre"),
        (json!({ "rol": null }), "rol"),
        (json!({ "rol": "dios" }), "rol"),
        (json!({ "activo": "false" }), "activo"),
        (json!({ "activo": 0 }), "activo"),
        (json!({ "activo": null }), "activo"),
        (json!({ "equipo_id": "1" }), "equipo_id"),
        (json!({ "equipo_id": true }), "equipo_id"),
    ];
    for (cuerpo, campo) in casos {
        assert_eq!(campo_de(cambios_usuario(&cuerpo)), campo, "{cuerpo}");
    }
    assert_eq!(
        error_de(cambios_usuario(&json!({ "correo": "x@y.mx" }))).1,
        "El correo no se puede cambiar"
    );
}

#[test]
fn aplicar_combina_con_lo_guardado() {
    let guardado = estado(Rol::Miembro, Some(1), true);
    let solo_nombre = CambiosUsuario {
        nombre: Some("Bea".to_string()),
        ..CambiosUsuario::default()
    };
    assert_eq!(
        aplicar_cambios(1, 2, &guardado, &solo_nombre).unwrap(),
        EstadoCuenta {
            nombre: "Bea".to_string(),
            ..guardado.clone()
        }
    );
    let a_jefe_de_otro = CambiosUsuario {
        rol: Some(Rol::Jefe),
        equipo_id: Some(Some(9)),
        ..CambiosUsuario::default()
    };
    assert_eq!(
        aplicar_cambios(1, 2, &guardado, &a_jefe_de_otro).unwrap(),
        estado(Rol::Jefe, Some(9), true)
    );
}

#[test]
fn la_regla_del_equipo_se_evalua_sobre_el_resultado() {
    // De admin sin equipo a miembro sin indicar equipo → 422.
    let admin_sin_equipo = estado(Rol::Admin, None, true);
    let a_miembro = CambiosUsuario {
        rol: Some(Rol::Miembro),
        ..CambiosUsuario::default()
    };
    assert_eq!(
        campo_de(aplicar_cambios(1, 2, &admin_sin_equipo, &a_miembro)),
        "equipo_id"
    );
    // Quitar el equipo a un miembro → 422; a un admin → bien.
    let quitar = CambiosUsuario {
        equipo_id: Some(None),
        ..CambiosUsuario::default()
    };
    assert_eq!(
        campo_de(aplicar_cambios(
            1,
            2,
            &estado(Rol::Miembro, Some(1), true),
            &quitar
        )),
        "equipo_id"
    );
    assert_eq!(
        aplicar_cambios(1, 2, &estado(Rol::Admin, Some(1), true), &quitar)
            .unwrap()
            .equipo_id,
        None
    );
    // De admin con equipo a miembro sin tocar el equipo: lo conserva.
    assert_eq!(
        aplicar_cambios(1, 2, &estado(Rol::Admin, Some(5), true), &a_miembro).unwrap(),
        estado(Rol::Miembro, Some(5), true)
    );
}

#[test]
fn un_administrador_no_se_desactiva_ni_se_degrada_a_si_mismo() {
    let yo = estado(Rol::Admin, Some(1), true);
    let desactivar = CambiosUsuario {
        activo: Some(false),
        ..CambiosUsuario::default()
    };
    assert_eq!(
        error_de(aplicar_cambios(5, 5, &yo, &desactivar)),
        (
            "activo".to_string(),
            "No puedes desactivar tu propia cuenta".to_string()
        )
    );
    for r in [Rol::Jefe, Rol::Miembro] {
        let degradar = CambiosUsuario {
            rol: Some(r),
            ..CambiosUsuario::default()
        };
        assert_eq!(
            error_de(aplicar_cambios(5, 5, &yo, &degradar)),
            (
                "rol".to_string(),
                "No puedes quitarte el rol de administrador".to_string()
            )
        );
    }
    // Lo mismo sobre otra cuenta sí se puede.
    assert!(aplicar_cambios(5, 6, &yo, &desactivar).is_ok());
    // Sobre sí mismo, cambiar el nombre o reafirmar activo/rol está bien.
    let inocuo = CambiosUsuario {
        nombre: Some("Yo".to_string()),
        rol: Some(Rol::Admin),
        activo: Some(true),
        equipo_id: Some(None),
    };
    assert!(aplicar_cambios(5, 5, &yo, &inocuo).is_ok());
}

#[test]
fn sin_administradores_nombra_el_campo_pedido() {
    let desactivar = CambiosUsuario {
        activo: Some(false),
        ..CambiosUsuario::default()
    };
    let degradar = CambiosUsuario {
        rol: Some(Rol::Miembro),
        ..CambiosUsuario::default()
    };
    for (cambios, campo) in [(desactivar, "activo"), (degradar, "rol")] {
        assert_eq!(
            sin_administradores(&cambios),
            ErrorApi::Validacion {
                mensaje: "Debe quedar al menos un administrador activo".to_string(),
                campo: Some(campo.to_string()),
            }
        );
    }
}

#[test]
fn detalle_solo_lo_que_cambio() {
    let antes = estado(Rol::Miembro, Some(1), true);
    assert_eq!(detalle_edicion(&antes, &antes), json!({}));
    let despues = EstadoCuenta {
        nombre: "Bea".to_string(),
        rol: Rol::Jefe,
        equipo_id: None,
        activo: false,
    };
    assert_eq!(
        detalle_edicion(&antes, &despues),
        json!({ "nombre": "Bea", "rol": "jefe", "equipo_id": null, "activo": false })
    );
    let solo_equipo = EstadoCuenta {
        equipo_id: Some(2),
        ..antes.clone()
    };
    assert_eq!(
        detalle_edicion(&antes, &solo_equipo),
        json!({ "equipo_id": 2 })
    );
}

// ---------- restablecer ----------

#[test]
fn que_restablecer_valida() {
    assert_eq!(
        que_restablecer(&json!({ "que": "contrasena" })),
        Ok(Restablecer::Contrasena)
    );
    assert_eq!(
        que_restablecer(&json!({ "que": "totp" })),
        Ok(Restablecer::Totp)
    );
    for cuerpo in [
        json!({}),
        json!({ "que": "TOTP" }),
        json!({ "que": "todo" }),
        json!({ "que": 1 }),
        json!({ "que": null }),
    ] {
        assert_eq!(campo_de(que_restablecer(&cuerpo)), "que", "{cuerpo}");
    }
}

// ---------- bloqueo y JSON de la cuenta ----------

#[test]
fn bloqueado_ahora_compara_con_el_instante() {
    assert!(!bloqueado_ahora(None, T));
    assert!(bloqueado_ahora(Some("2026-11-11T02:00:01Z"), T));
    // `bloqueado_hasta <= ahora` ya no bloquea (igual que `reservar_intento`).
    assert!(!bloqueado_ahora(Some("2026-11-11T02:00:00Z"), T));
    assert!(!bloqueado_ahora(Some("2026-11-11T01:59:59Z"), T + 999));
}

#[test]
fn json_de_la_cuenta_sin_secretos() {
    let mut c = cuenta();
    c.bloqueado_hasta = Some("2026-11-11T02:15:00Z".to_string());
    assert_eq!(
        c.json(T).unwrap(),
        json!({
            "id": 7,
            "nombre": "Ana",
            "correo": "ana@x.mx",
            "rol": "jefe",
            "equipo_id": 3,
            "activo": true,
            "totp_activo": false,
            "debe_cambiar_contrasena": true,
            "bloqueado": true,
            "creado_en": "2026-11-10T12:00:00Z",
        })
    );
    c.bloqueado_hasta = None;
    c.activo = 0;
    c.totp_activo = 1;
    c.debe_cambiar_contrasena = 0;
    c.equipo_id = None;
    let valor = c.json(T).unwrap();
    assert_eq!(valor["bloqueado"], json!(false));
    assert_eq!(valor["activo"], json!(false));
    assert_eq!(valor["totp_activo"], json!(true));
    assert_eq!(valor["debe_cambiar_contrasena"], json!(false));
    assert_eq!(valor["equipo_id"], json!(null));
    for clave in [
        "hash_contrasena",
        "totp_secreto_cifrado",
        "intentos_fallidos",
        "bloqueado_hasta",
    ] {
        assert!(valor.get(clave).is_none(), "{clave}");
    }
}

#[test]
fn rol_desconocido_en_la_base_es_interno() {
    let mut c = cuenta();
    c.rol = "dios".to_string();
    assert!(matches!(c.json(T), Err(ErrorApi::Interno(_))));
    assert!(matches!(c.estado(), Err(ErrorApi::Interno(_))));
}

#[test]
fn estado_desde_la_cuenta() {
    assert_eq!(cuenta().estado().unwrap(), estado(Rol::Jefe, Some(3), true));
}

// ---------- ronda de corrección 1 ----------

#[test]
fn nombre_con_caracteres_de_control_es_validacion() {
    for texto in [
        "Ana\nLópez",
        "a\tb",
        "a\u{0}b",
        "a\u{7}b",
        "a\u{1b}[31m",
        "a\u{85}b",
    ] {
        assert_eq!(
            error_de(nombre(texto)),
            (
                "nombre".to_string(),
                "El nombre no puede tener saltos de línea ni caracteres de control".to_string()
            ),
            "{texto:?}"
        );
    }
    // Los del extremo se recortan antes de comprobar.
    assert_eq!(nombre(" Ana \n").unwrap(), "Ana");
    // Vale igual para equipos y para usuarios.
    assert_eq!(
        campo_de(nombre_de_equipo(&json!({ "nombre": "Ven\ntas" }))),
        "nombre"
    );
    assert_eq!(
        campo_de(nuevo_usuario(
            &json!({ "nombre": "A\u{7}na", "correo": "a@b.mx", "rol": "admin" })
        )),
        "nombre"
    );
}

#[test]
fn sin_control_detecta_caracteres_de_control() {
    assert!(sin_control("Ana López O'Brien"));
    for texto in [
        "Ana\nLópez",
        "Ana\r",
        "a\tb",
        "a\u{0}b",
        "a\u{1b}[31m",
        "a\u{85}b",
    ] {
        assert!(!sin_control(texto), "{texto:?}");
    }
}

#[test]
fn el_admin_no_restablece_su_propia_contrasena_por_esta_ruta() {
    assert_eq!(
        restablecer_permitido(5, 5, Restablecer::Contrasena),
        Err(ErrorApi::Validacion {
            mensaje: "Para cambiar tu propia contraseña usa Mi cuenta".to_string(),
            campo: Some("que".to_string()),
        })
    );
    assert_eq!(restablecer_permitido(5, 5, Restablecer::Totp), Ok(()));
    assert_eq!(restablecer_permitido(5, 6, Restablecer::Contrasena), Ok(()));
}
