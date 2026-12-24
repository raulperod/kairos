use super::*;

fn actor(id: i64, rol: Rol, equipo_id: Option<i64>) -> Actor {
    Actor { id, rol, equipo_id }
}

fn persona(id: i64, equipo_id: Option<i64>) -> Persona {
    Persona { id, equipo_id }
}

/// Serie de un solo responsable, con su equipo actual.
fn serie(creador_id: i64, responsable_id: i64, equipo_responsable_id: Option<i64>) -> DatosSerie {
    serie_de(
        creador_id,
        vec![persona(responsable_id, equipo_responsable_id)],
    )
}

/// Serie a cargo de varias personas.
fn serie_de(creador_id: i64, personas: Vec<Persona>) -> DatosSerie {
    DatosSerie {
        creador_id,
        a_cargo: ACargoPermiso::Personas(personas),
    }
}

/// Serie del equipo entero `equipo_id`.
fn serie_equipo(creador_id: i64, equipo_id: i64) -> DatosSerie {
    DatosSerie {
        creador_id,
        a_cargo: ACargoPermiso::Equipo(equipo_id),
    }
}

/// El único responsable de una serie de prueba de una persona.
fn unico(s: &DatosSerie) -> &Persona {
    match &s.a_cargo {
        ACargoPermiso::Personas(personas) if personas.len() == 1 => &personas[0],
        otro => panic!("se esperaba un solo responsable: {otro:?}"),
    }
}

// Actores base: id 1 en el equipo 1 con cada rol.
fn miembro() -> Actor {
    actor(1, Rol::Miembro, Some(1))
}
fn jefe() -> Actor {
    actor(1, Rol::Jefe, Some(1))
}
fn admin() -> Actor {
    actor(1, Rol::Admin, Some(1))
}

// ---------- Rol ----------

#[test]
fn rol_ida_y_vuelta() {
    for rol in [Rol::Admin, Rol::Jefe, Rol::Miembro] {
        assert_eq!(Rol::desde_texto(rol.como_texto()), Some(rol));
    }
    assert_eq!(Rol::Admin.como_texto(), "admin");
    assert_eq!(Rol::Jefe.como_texto(), "jefe");
    assert_eq!(Rol::Miembro.como_texto(), "miembro");
}

#[test]
fn rol_desconocido_es_none() {
    for texto in ["", "Admin", "ADMIN", " admin", "jefazo"] {
        assert_eq!(Rol::desde_texto(texto), None, "{texto:?}");
    }
}

#[test]
fn persona_de_copia_id_y_equipo() {
    let a = actor(7, Rol::Jefe, Some(3));
    assert_eq!(Persona::de(&a), persona(7, Some(3)));
}

// ---------- Fila 1: crear y gestionar lo propio ----------

#[test]
fn crear_propia_miembro() {
    assert!(puede(&miembro(), &Accion::CrearPropia));
}
#[test]
fn crear_propia_jefe() {
    assert!(puede(&jefe(), &Accion::CrearPropia));
}
#[test]
fn crear_propia_admin() {
    assert!(puede(&admin(), &Accion::CrearPropia));
}

#[test]
fn editar_serie_propia_miembro() {
    let propia = serie(1, 1, Some(1));
    assert!(puede(&miembro(), &Accion::EditarSerie(&propia)));
    // Una serie de otro creador no.
    let ajena = serie(2, 2, Some(1));
    assert!(!puede(&miembro(), &Accion::EditarSerie(&ajena)));
}
#[test]
fn editar_serie_propia_jefe() {
    let propia = serie(1, 1, Some(1));
    assert!(puede(&jefe(), &Accion::EditarSerie(&propia)));
    let ajena = serie(2, 2, Some(1));
    assert!(!puede(&jefe(), &Accion::EditarSerie(&ajena)));
}
#[test]
fn editar_serie_propia_admin() {
    let propia = serie(1, 1, Some(1));
    assert!(puede(&admin(), &Accion::EditarSerie(&propia)));
}

// ---------- Fila 2: resolver lo asignado ----------

#[test]
fn resolver_ocurrencia_miembro() {
    let mia = serie(2, 1, Some(1));
    assert!(puede(&miembro(), &Accion::ResolverOcurrencia(&mia)));
    let ajena = serie(2, 3, Some(1));
    assert!(!puede(&miembro(), &Accion::ResolverOcurrencia(&ajena)));
}
#[test]
fn resolver_ocurrencia_jefe() {
    let mia = serie(2, 1, Some(1));
    assert!(puede(&jefe(), &Accion::ResolverOcurrencia(&mia)));
    let ajena = serie(2, 3, Some(1));
    assert!(!puede(&jefe(), &Accion::ResolverOcurrencia(&ajena)));
}
#[test]
fn resolver_ocurrencia_admin() {
    let mia = serie(2, 1, Some(1));
    assert!(puede(&admin(), &Accion::ResolverOcurrencia(&mia)));
    let ajena = serie(2, 3, Some(9));
    assert!(puede(&admin(), &Accion::ResolverOcurrencia(&ajena)));
}

// ---------- Fila 3: editar lo que otro asignó ----------

#[test]
fn editar_serie_asignada_miembro() {
    let asignada = serie(2, 1, Some(1));
    assert!(!puede(&miembro(), &Accion::EditarSerie(&asignada)));
}
#[test]
fn editar_serie_asignada_jefe() {
    let asignada = serie(2, 1, Some(1));
    assert!(!puede(&jefe(), &Accion::EditarSerie(&asignada)));
}
#[test]
fn editar_serie_asignada_admin() {
    let asignada = serie(2, 1, Some(1));
    assert!(puede(&admin(), &Accion::EditarSerie(&asignada)));
}

// ---------- Fila 4: asignar ----------

#[test]
fn asignar_a_miembro() {
    let m = miembro();
    assert!(
        puede(&m, &Accion::AsignarA(&persona(1, Some(1)))),
        "a sí mismo"
    );
    assert!(
        !puede(&m, &Accion::AsignarA(&persona(2, Some(1)))),
        "compañero"
    );
    assert!(
        !puede(&m, &Accion::AsignarA(&persona(3, Some(2)))),
        "otro equipo"
    );
    assert!(
        !puede(&m, &Accion::AsignarA(&persona(4, None))),
        "sin equipo"
    );
}
#[test]
fn asignar_a_jefe() {
    let j = jefe();
    assert!(
        puede(&j, &Accion::AsignarA(&persona(2, Some(1)))),
        "su equipo"
    );
    assert!(
        !puede(&j, &Accion::AsignarA(&persona(3, Some(2)))),
        "otro equipo"
    );
    assert!(
        !puede(&j, &Accion::AsignarA(&persona(4, None))),
        "sin equipo"
    );
    assert!(
        puede(&j, &Accion::AsignarA(&persona(1, Some(1)))),
        "a sí mismo"
    );
}
#[test]
fn asignar_a_admin() {
    let a = admin();
    assert!(puede(&a, &Accion::AsignarA(&persona(2, Some(1)))));
    assert!(puede(&a, &Accion::AsignarA(&persona(3, Some(2)))));
    assert!(puede(&a, &Accion::AsignarA(&persona(4, None))));
    assert!(puede(&a, &Accion::AsignarA(&persona(1, Some(1)))));
}

// ---------- Fila 5: ver lo de otros ----------

#[test]
fn ver_de_otro_miembro() {
    let m = miembro();
    assert!(
        puede(&m, &Accion::VerDe(&persona(1, Some(1)))),
        "a sí mismo"
    );
    assert!(
        !puede(&m, &Accion::VerDe(&persona(2, Some(1)))),
        "compañero"
    );
    assert!(
        !puede(&m, &Accion::VerDe(&persona(3, Some(2)))),
        "otro equipo"
    );
    assert!(!puede(&m, &Accion::VerDe(&persona(4, None))), "sin equipo");
}
#[test]
fn ver_de_otro_jefe() {
    let j = jefe();
    assert!(puede(&j, &Accion::VerDe(&persona(2, Some(1)))), "su equipo");
    assert!(
        !puede(&j, &Accion::VerDe(&persona(3, Some(2)))),
        "otro equipo"
    );
    assert!(!puede(&j, &Accion::VerDe(&persona(4, None))), "sin equipo");
    assert!(
        puede(&j, &Accion::VerDe(&persona(1, Some(1)))),
        "a sí mismo"
    );
}
#[test]
fn ver_de_otro_admin() {
    let a = admin();
    assert!(puede(&a, &Accion::VerDe(&persona(2, Some(1)))));
    assert!(puede(&a, &Accion::VerDe(&persona(3, Some(2)))));
    assert!(puede(&a, &Accion::VerDe(&persona(4, None))));
}

// ---------- Fila 6: exportar ----------

#[test]
fn exportar_de_miembro() {
    let m = miembro();
    assert!(
        puede(&m, &Accion::ExportarDe(&persona(1, Some(1)))),
        "lo suyo"
    );
    assert!(
        !puede(&m, &Accion::ExportarDe(&persona(2, Some(1)))),
        "compañero"
    );
    assert!(
        !puede(&m, &Accion::ExportarDe(&persona(3, Some(2)))),
        "otro equipo"
    );
    assert!(
        !puede(&m, &Accion::ExportarDe(&persona(4, None))),
        "sin equipo"
    );
}
#[test]
fn exportar_de_jefe() {
    let j = jefe();
    assert!(
        puede(&j, &Accion::ExportarDe(&persona(2, Some(1)))),
        "su equipo"
    );
    assert!(
        !puede(&j, &Accion::ExportarDe(&persona(3, Some(2)))),
        "otro equipo"
    );
    assert!(
        !puede(&j, &Accion::ExportarDe(&persona(4, None))),
        "sin equipo"
    );
    assert!(
        puede(&j, &Accion::ExportarDe(&persona(1, Some(1)))),
        "lo suyo"
    );
}
#[test]
fn exportar_de_admin() {
    let a = admin();
    assert!(puede(&a, &Accion::ExportarDe(&persona(2, Some(1)))));
    assert!(puede(&a, &Accion::ExportarDe(&persona(3, Some(2)))));
    assert!(puede(&a, &Accion::ExportarDe(&persona(4, None))));
}

// ---------- Fila 7: categorías ----------

#[test]
fn gestionar_categorias_de_miembro() {
    let m = miembro();
    assert!(
        !puede(&m, &Accion::GestionarCategoriasDe(Some(1))),
        "su equipo"
    );
    assert!(
        !puede(&m, &Accion::GestionarCategoriasDe(Some(2))),
        "otro equipo"
    );
    assert!(
        !puede(&m, &Accion::GestionarCategoriasDe(None)),
        "sin equipo"
    );
}
#[test]
fn gestionar_categorias_de_jefe() {
    let j = jefe();
    assert!(
        puede(&j, &Accion::GestionarCategoriasDe(Some(1))),
        "su equipo"
    );
    assert!(
        !puede(&j, &Accion::GestionarCategoriasDe(Some(2))),
        "otro equipo"
    );
    assert!(
        !puede(&j, &Accion::GestionarCategoriasDe(None)),
        "sin equipo"
    );
}
#[test]
fn gestionar_categorias_de_admin() {
    let a = admin();
    assert!(puede(&a, &Accion::GestionarCategoriasDe(Some(1))));
    assert!(puede(&a, &Accion::GestionarCategoriasDe(Some(2))));
    assert!(puede(&a, &Accion::GestionarCategoriasDe(None)));
}

// ---------- Filas 8 y 9 ----------

#[test]
fn administrar_cuentas_miembro() {
    assert!(!puede(&miembro(), &Accion::AdministrarCuentas));
}
#[test]
fn administrar_cuentas_jefe() {
    assert!(!puede(&jefe(), &Accion::AdministrarCuentas));
}
#[test]
fn administrar_cuentas_admin() {
    assert!(puede(&admin(), &Accion::AdministrarCuentas));
}

#[test]
fn ver_auditoria_miembro() {
    assert!(!puede(&miembro(), &Accion::VerAuditoria));
}
#[test]
fn ver_auditoria_jefe() {
    assert!(!puede(&jefe(), &Accion::VerAuditoria));
}
#[test]
fn ver_auditoria_admin() {
    assert!(puede(&admin(), &Accion::VerAuditoria));
}

// ---------- Aislamiento ----------

#[test]
fn jefe_no_alcanza_el_equipo_2() {
    let j = jefe();
    let otro = persona(5, Some(2));
    assert!(!puede(&j, &Accion::VerDe(&otro)));
    assert!(!puede(&j, &Accion::AsignarA(&otro)));
    assert!(!puede(&j, &Accion::ExportarDe(&otro)));
    assert!(!puede(&j, &Accion::GestionarCategoriasDe(Some(2))));
}

#[test]
fn jefe_no_edita_ni_resuelve_serie_ajena_de_otro_equipo() {
    let s = serie(5, 6, Some(2));
    assert!(!puede(&jefe(), &Accion::EditarSerie(&s)));
    assert!(!puede(&jefe(), &Accion::ResolverOcurrencia(&s)));
}

#[test]
fn jefe_no_edita_ni_resuelve_serie_ajena_de_su_equipo() {
    let s = serie(5, 6, Some(1));
    assert!(!puede(&jefe(), &Accion::EditarSerie(&s)));
    assert!(!puede(&jefe(), &Accion::ResolverOcurrencia(&s)));
}

#[test]
fn miembro_no_ve_a_companero_de_su_equipo() {
    assert!(!puede(&miembro(), &Accion::VerDe(&persona(2, Some(1)))));
}

#[test]
fn responsable_resuelve_pero_no_edita() {
    let s = serie(2, 1, Some(1));
    assert!(puede(&miembro(), &Accion::ResolverOcurrencia(&s)));
    assert!(!puede(&miembro(), &Accion::EditarSerie(&s)));
}

#[test]
fn creador_edita_pero_no_resuelve_lo_que_asigno() {
    let s = serie(1, 2, Some(1));
    assert!(puede(&miembro(), &Accion::EditarSerie(&s)));
    assert!(!puede(&miembro(), &Accion::ResolverOcurrencia(&s)));
    assert!(puede(&jefe(), &Accion::EditarSerie(&s)));
    assert!(!puede(&jefe(), &Accion::ResolverOcurrencia(&s)));
}

#[test]
fn jefe_sin_equipo_no_alcanza_a_nadie_mas() {
    let j = actor(1, Rol::Jefe, None);
    for otra in [persona(2, None), persona(3, Some(1)), persona(4, Some(2))] {
        assert!(!puede(&j, &Accion::VerDe(&otra)), "{otra:?}");
        assert!(!puede(&j, &Accion::AsignarA(&otra)), "{otra:?}");
        assert!(!puede(&j, &Accion::ExportarDe(&otra)), "{otra:?}");
    }
    assert!(!puede(&j, &Accion::GestionarCategoriasDe(None)));
    assert!(!puede(&j, &Accion::GestionarCategoriasDe(Some(1))));
    // A sí mismo sí, aunque no tenga equipo.
    assert!(puede(&j, &Accion::VerDe(&persona(1, None))));
}

#[test]
fn admin_sin_equipo_puede_todo() {
    let a = actor(1, Rol::Admin, None);
    let otra = persona(2, Some(3));
    let sin_equipo = persona(3, None);
    let s = serie(8, 9, Some(4));
    assert!(puede(&a, &Accion::CrearPropia));
    assert!(puede(&a, &Accion::EditarSerie(&s)));
    assert!(puede(&a, &Accion::ResolverOcurrencia(&s)));
    assert!(puede(&a, &Accion::AsignarA(&otra)));
    assert!(puede(&a, &Accion::AsignarA(&sin_equipo)));
    assert!(puede(&a, &Accion::VerDe(&otra)));
    assert!(puede(&a, &Accion::VerDe(&sin_equipo)));
    assert!(puede(&a, &Accion::ExportarDe(&otra)));
    assert!(puede(&a, &Accion::ExportarDe(&sin_equipo)));
    assert!(puede(&a, &Accion::GestionarCategoriasDe(None)));
    assert!(puede(&a, &Accion::GestionarCategoriasDe(Some(5))));
    assert!(puede(&a, &Accion::AdministrarCuentas));
    assert!(puede(&a, &Accion::VerAuditoria));
}

#[test]
fn dos_personas_sin_equipo_no_se_ven() {
    for rol in [Rol::Miembro, Rol::Jefe] {
        let a = actor(1, rol, None);
        let otra = persona(2, None);
        assert!(!puede(&a, &Accion::VerDe(&otra)), "{rol:?}");
        assert!(!puede(&a, &Accion::AsignarA(&otra)), "{rol:?}");
        assert!(!puede(&a, &Accion::ExportarDe(&otra)), "{rol:?}");
    }
}

#[test]
fn exigir_deniega_y_permite() {
    assert_eq!(
        exigir(&miembro(), &Accion::AdministrarCuentas),
        Err(ErrorApi::SinPermiso)
    );
    assert_eq!(exigir(&admin(), &Accion::AdministrarCuentas), Ok(()));
}

// ---------- Ronda de corrección 1: editar lo asignado exige el mismo equipo ----------

#[test]
fn editar_serie_jefe_creador_con_responsable_en_otro_equipo() {
    let s = serie(1, 5, Some(2));
    assert!(!puede(&jefe(), &Accion::EditarSerie(&s)));
    assert!(puede(&admin(), &Accion::EditarSerie(&s)));
}

#[test]
fn editar_serie_jefe_creador_con_responsable_en_su_equipo() {
    let s = serie(1, 5, Some(1));
    assert!(puede(&jefe(), &Accion::EditarSerie(&s)));
    assert!(puede(&admin(), &Accion::EditarSerie(&s)));
}

#[test]
fn editar_serie_creador_con_responsable_sin_equipo() {
    let s = serie(1, 5, None);
    assert!(!puede(&jefe(), &Accion::EditarSerie(&s)));
    assert!(!puede(&miembro(), &Accion::EditarSerie(&s)));
    // Dos `None` tampoco coinciden.
    assert!(!puede(&actor(1, Rol::Jefe, None), &Accion::EditarSerie(&s)));
    assert!(puede(&admin(), &Accion::EditarSerie(&s)));
}

#[test]
fn editar_serie_propia_sin_equipo() {
    let s = serie(1, 1, None);
    for rol in [Rol::Miembro, Rol::Jefe, Rol::Admin] {
        assert!(
            puede(&actor(1, rol, None), &Accion::EditarSerie(&s)),
            "{rol:?}"
        );
    }
}

#[test]
fn editar_serie_ex_jefe_miembro_con_companero_de_equipo() {
    let s = serie(1, 5, Some(1));
    assert!(puede(&miembro(), &Accion::EditarSerie(&s)));
    assert!(puede(&admin(), &Accion::EditarSerie(&s)));
}

// ---------- Ver equipo, ver categorías y borrado definitivo ----------

#[test]
fn ver_equipo_por_rol() {
    assert!(puede(&admin(), &Accion::VerEquipo(Some(1))));
    assert!(puede(&admin(), &Accion::VerEquipo(Some(2))));
    assert!(puede(&jefe(), &Accion::VerEquipo(Some(1))));
    assert!(!puede(&miembro(), &Accion::VerEquipo(Some(1))));
}

#[test]
fn ver_equipo_jefe_de_otro_equipo_no() {
    assert!(!puede(&jefe(), &Accion::VerEquipo(Some(2))));
    assert!(!puede(&jefe(), &Accion::VerEquipo(None)));
}

#[test]
fn ver_equipo_admin_sin_equipo_indicado_no() {
    assert!(!puede(&admin(), &Accion::VerEquipo(None)));
}

#[test]
fn exportar_equipo_miembro_no() {
    assert!(!puede(&miembro(), &Accion::ExportarEquipo(Some(1))));
}

#[test]
fn exportar_equipo_jefe_de_su_equipo_si() {
    assert!(puede(&jefe(), &Accion::ExportarEquipo(Some(1))));
}

#[test]
fn exportar_equipo_jefe_de_otro_no() {
    assert!(!puede(&jefe(), &Accion::ExportarEquipo(Some(2))));
}

#[test]
fn exportar_equipo_admin_con_equipo_si() {
    assert!(puede(&admin(), &Accion::ExportarEquipo(Some(1))));
    assert!(puede(&admin(), &Accion::ExportarEquipo(Some(2))));
}

#[test]
fn exportar_equipo_sin_equipo_nadie() {
    assert!(!puede(&admin(), &Accion::ExportarEquipo(None)));
    assert!(!puede(&jefe(), &Accion::ExportarEquipo(None)));
    assert!(!puede(&miembro(), &Accion::ExportarEquipo(None)));
}

#[test]
fn ver_categorias_miembro_de_su_equipo_si() {
    assert!(puede(&miembro(), &Accion::VerCategoriasDe(Some(1))));
    assert!(puede(&jefe(), &Accion::VerCategoriasDe(Some(1))));
    assert!(!puede(&miembro(), &Accion::VerCategoriasDe(Some(2))));
    assert!(!puede(&jefe(), &Accion::VerCategoriasDe(Some(2))));
}

#[test]
fn ver_categorias_sin_equipo_no_salvo_admin() {
    assert!(!puede(&miembro(), &Accion::VerCategoriasDe(None)));
    assert!(!puede(&jefe(), &Accion::VerCategoriasDe(None)));
    // Dos `None` nunca coinciden, tampoco para un actor sin equipo.
    let sin_equipo = actor(9, Rol::Miembro, None);
    assert!(!puede(&sin_equipo, &Accion::VerCategoriasDe(None)));
    assert!(puede(&admin(), &Accion::VerCategoriasDe(None)));
    assert!(puede(&admin(), &Accion::VerCategoriasDe(Some(2))));
}

#[test]
fn borrar_definitivo_solo_admin() {
    assert!(puede(&admin(), &Accion::BorrarSerieDefinitivo));
    assert!(!puede(&jefe(), &Accion::BorrarSerieDefinitivo));
    assert!(!puede(&miembro(), &Accion::BorrarSerieDefinitivo));
}

// ---------- Consistencia general ----------

#[test]
fn invariantes_para_todas_las_combinaciones() {
    let equipos = [None, Some(1), Some(2)];
    let mut actores = Vec::new();
    let mut id = 1;
    for rol in [Rol::Miembro, Rol::Jefe, Rol::Admin] {
        for equipo in equipos {
            actores.push(actor(id, rol, equipo));
            id += 1;
        }
    }
    // Personas con ids distintos de los de los actores.
    let personas: Vec<Persona> = equipos
        .iter()
        .enumerate()
        .map(|(i, e)| persona(100 + i as i64, *e))
        .collect();
    let series = [
        serie(100, 101, Some(1)),
        serie(1, 2, Some(2)),
        serie(5, 5, None),
        serie(7, 3, Some(1)),
    ];

    for a in &actores {
        let mut acciones: Vec<Accion> = vec![
            Accion::CrearPropia,
            Accion::AdministrarCuentas,
            Accion::VerAuditoria,
            Accion::BorrarSerieDefinitivo,
        ];
        for e in equipos {
            acciones.push(Accion::GestionarCategoriasDe(e));
            acciones.push(Accion::VerCategoriasDe(e));
            acciones.push(Accion::VerEquipo(e));
            acciones.push(Accion::ExportarEquipo(e));
        }
        for p in &personas {
            acciones.push(Accion::AsignarA(p));
            acciones.push(Accion::VerDe(p));
            acciones.push(Accion::ExportarDe(p));
        }
        for s in &series {
            acciones.push(Accion::EditarSerie(s));
            acciones.push(Accion::ResolverOcurrencia(s));
            acciones.push(Accion::VerSerie(s));
        }
        for e in [1, 2] {
            acciones.push(Accion::AsignarEquipo(e));
        }
        // Series creadas por el actor y asignadas a otra persona (id 100) de cualquier equipo.
        let propias: Vec<DatosSerie> = equipos.iter().map(|e| serie(a.id, 100, *e)).collect();
        for s in &propias {
            acciones.push(Accion::EditarSerie(s));
            acciones.push(Accion::ResolverOcurrencia(s));
        }
        // "Uno mismo" se concede sin mirar el equipo.
        for e in equipos {
            let yo = persona(a.id, e);
            for acc in [
                Accion::AsignarA(&yo),
                Accion::VerDe(&yo),
                Accion::ExportarDe(&yo),
            ] {
                assert!(puede(a, &acc), "{a:?} sobre sí mismo {acc:?}");
            }
        }

        // (a) el administrador puede toda acción.
        if a.rol == Rol::Admin {
            for acc in &acciones {
                // Único hueco del administrador: "equipo completo" sin indicar equipo.
                if matches!(acc, Accion::VerEquipo(None) | Accion::ExportarEquipo(None)) {
                    assert!(
                        !puede(a, acc),
                        "admin no ve ni exporta un equipo sin indicar"
                    );
                    continue;
                }
                assert!(puede(a, acc), "admin debe poder {acc:?}");
            }
        }

        // (b) nada sobre otro equipo (o sin equipo) se concede a un no administrador.
        if a.rol != Rol::Admin {
            for p in &personas {
                let propio = a.equipo_id.is_some() && a.equipo_id == p.equipo_id;
                if !propio {
                    for acc in [Accion::AsignarA(p), Accion::VerDe(p), Accion::ExportarDe(p)] {
                        assert!(!puede(a, &acc), "{a:?} no debe poder {acc:?}");
                    }
                }
            }
            for e in equipos {
                if e.is_none() || a.equipo_id != e {
                    assert!(
                        !puede(a, &Accion::GestionarCategoriasDe(e)),
                        "{a:?} sobre equipo {e:?}"
                    );
                    assert!(
                        !puede(a, &Accion::VerCategoriasDe(e)),
                        "{a:?} ve categorías del equipo {e:?}"
                    );
                    assert!(!puede(a, &Accion::VerEquipo(e)), "{a:?} ve el equipo {e:?}");
                    assert!(
                        !puede(a, &Accion::ExportarEquipo(e)),
                        "{a:?} exporta el equipo {e:?}"
                    );
                }
            }
            assert!(!puede(a, &Accion::BorrarSerieDefinitivo));
            // Series cuyo responsable (otra persona) está en otro equipo o sin equipo.
            let todas = series.iter().chain(propias.iter());
            for s in todas {
                let responsable_ajeno = unico(s).id != a.id;
                let otro_equipo = !(a.equipo_id.is_some() && a.equipo_id == unico(s).equipo_id);
                if responsable_ajeno && otro_equipo {
                    assert!(!puede(a, &Accion::EditarSerie(s)), "{a:?} edita {s:?}");
                }
                if responsable_ajeno {
                    assert!(
                        !puede(a, &Accion::ResolverOcurrencia(s)),
                        "{a:?} resuelve {s:?}"
                    );
                }
            }
            assert!(!puede(a, &Accion::AdministrarCuentas));
            assert!(!puede(a, &Accion::VerAuditoria));
        }
    }
}

// ---------- Varios responsables y equipo entero ----------

#[test]
fn resolver_lista_miembro() {
    let con_el = serie_de(2, vec![persona(3, Some(1)), persona(1, Some(1))]);
    assert!(puede(&miembro(), &Accion::ResolverOcurrencia(&con_el)));
    let sin_el = serie_de(2, vec![persona(3, Some(1)), persona(4, Some(1))]);
    assert!(!puede(&miembro(), &Accion::ResolverOcurrencia(&sin_el)));
}
#[test]
fn resolver_lista_jefe() {
    // Que sean de su equipo no basta: hay que estar en la lista.
    let sin_el = serie_de(1, vec![persona(3, Some(1)), persona(4, Some(1))]);
    assert!(!puede(&jefe(), &Accion::ResolverOcurrencia(&sin_el)));
    let con_el = serie_de(1, vec![persona(1, Some(1)), persona(4, Some(1))]);
    assert!(puede(&jefe(), &Accion::ResolverOcurrencia(&con_el)));
}
#[test]
fn resolver_lista_admin() {
    let ajena = serie_de(2, vec![persona(3, Some(2)), persona(4, Some(2))]);
    assert!(puede(&admin(), &Accion::ResolverOcurrencia(&ajena)));
}

#[test]
fn miembro_resuelve_una_serie_de_equipo_de_su_equipo() {
    assert!(puede(
        &miembro(),
        &Accion::ResolverOcurrencia(&serie_equipo(2, 1))
    ));
    assert!(!puede(
        &miembro(),
        &Accion::ResolverOcurrencia(&serie_equipo(2, 2))
    ));
    let sin_equipo = actor(1, Rol::Miembro, None);
    assert!(!puede(
        &sin_equipo,
        &Accion::ResolverOcurrencia(&serie_equipo(2, 1))
    ));
}
#[test]
fn resolver_equipo_jefe() {
    assert!(puede(
        &jefe(),
        &Accion::ResolverOcurrencia(&serie_equipo(1, 1))
    ));
    assert!(!puede(
        &jefe(),
        &Accion::ResolverOcurrencia(&serie_equipo(1, 2))
    ));
}
#[test]
fn resolver_equipo_admin() {
    assert!(puede(
        &admin(),
        &Accion::ResolverOcurrencia(&serie_equipo(2, 9))
    ));
}

#[test]
fn editar_lista_miembro() {
    // Creada por él cuando era jefe, con compañeros de su equipo: como hoy, sí.
    let suya = serie_de(1, vec![persona(1, Some(1)), persona(3, Some(1))]);
    assert!(puede(&miembro(), &Accion::EditarSerie(&suya)));
    // Creada por otro, aunque él esté en la lista: no.
    let ajena = serie_de(2, vec![persona(1, Some(1)), persona(3, Some(1))]);
    assert!(!puede(&miembro(), &Accion::EditarSerie(&ajena)));
}
#[test]
fn jefe_no_edita_una_lista_con_alguien_de_otro_equipo() {
    let mezclada = serie_de(1, vec![persona(3, Some(1)), persona(4, Some(2))]);
    assert!(!puede(&jefe(), &Accion::EditarSerie(&mezclada)));
    let de_su_equipo = serie_de(1, vec![persona(1, Some(1)), persona(4, Some(1))]);
    assert!(puede(&jefe(), &Accion::EditarSerie(&de_su_equipo)));
    // Él mismo cuenta aunque su fila diga otro equipo.
    let consigo = serie_de(1, vec![persona(1, None), persona(4, Some(1))]);
    assert!(puede(&jefe(), &Accion::EditarSerie(&consigo)));
}
#[test]
fn editar_lista_admin() {
    let mezclada = serie_de(2, vec![persona(3, Some(1)), persona(4, Some(2))]);
    assert!(puede(&admin(), &Accion::EditarSerie(&mezclada)));
}

#[test]
fn editar_equipo_miembro() {
    assert!(!puede(
        &miembro(),
        &Accion::EditarSerie(&serie_equipo(2, 1))
    ));
}
#[test]
fn editar_equipo_jefe() {
    assert!(puede(&jefe(), &Accion::EditarSerie(&serie_equipo(1, 1))));
    // Ya no es su equipo, o no la creó él.
    assert!(!puede(&jefe(), &Accion::EditarSerie(&serie_equipo(1, 2))));
    assert!(!puede(&jefe(), &Accion::EditarSerie(&serie_equipo(2, 1))));
}
#[test]
fn editar_equipo_admin() {
    assert!(puede(&admin(), &Accion::EditarSerie(&serie_equipo(2, 9))));
}

#[test]
fn ver_serie_miembro() {
    let con_el = serie_de(2, vec![persona(1, Some(1)), persona(3, Some(1))]);
    assert!(puede(&miembro(), &Accion::VerSerie(&con_el)));
    let de_companeros = serie_de(2, vec![persona(3, Some(1)), persona(4, Some(1))]);
    assert!(!puede(&miembro(), &Accion::VerSerie(&de_companeros)));
    assert!(puede(&miembro(), &Accion::VerSerie(&serie_equipo(2, 1))));
    assert!(!puede(&miembro(), &Accion::VerSerie(&serie_equipo(2, 2))));
}
#[test]
fn ver_serie_jefe() {
    // Basta con alcanzar a uno de la lista.
    let alguno = serie_de(2, vec![persona(3, Some(2)), persona(4, Some(1))]);
    assert!(puede(&jefe(), &Accion::VerSerie(&alguno)));
    let ninguno = serie_de(2, vec![persona(3, Some(2)), persona(4, None)]);
    assert!(!puede(&jefe(), &Accion::VerSerie(&ninguno)));
    assert!(puede(&jefe(), &Accion::VerSerie(&serie_equipo(2, 1))));
    assert!(!puede(&jefe(), &Accion::VerSerie(&serie_equipo(2, 2))));
}
#[test]
fn ver_serie_admin() {
    let ajena = serie_de(2, vec![persona(3, Some(2)), persona(4, None)]);
    assert!(puede(&admin(), &Accion::VerSerie(&ajena)));
    assert!(puede(&admin(), &Accion::VerSerie(&serie_equipo(2, 9))));
}

#[test]
fn asignar_varios_miembro_nunca() {
    let con_el = [persona(1, Some(1)), persona(3, Some(1))];
    assert!(!puede(&miembro(), &Accion::AsignarVarios(&con_el)));
}
#[test]
fn asignar_varios_jefe() {
    let de_su_equipo = [persona(1, Some(1)), persona(3, Some(1))];
    assert!(puede(&jefe(), &Accion::AsignarVarios(&de_su_equipo)));
    let con_uno_de_otro = [persona(3, Some(1)), persona(4, Some(2))];
    assert!(!puede(&jefe(), &Accion::AsignarVarios(&con_uno_de_otro)));
    let de_otro = [persona(3, Some(2)), persona(4, Some(2))];
    assert!(!puede(&jefe(), &Accion::AsignarVarios(&de_otro)));
    let sin_equipo = actor(1, Rol::Jefe, None);
    let sin = [persona(3, None), persona(4, None)];
    assert!(!puede(&sin_equipo, &Accion::AsignarVarios(&sin)));
}
#[test]
fn admin_no_asigna_varios_de_dos_equipos() {
    let de_dos = [persona(3, Some(1)), persona(4, Some(2))];
    assert!(!puede(&admin(), &Accion::AsignarVarios(&de_dos)));
    let sin_equipo = [persona(3, None), persona(4, None)];
    assert!(!puede(&admin(), &Accion::AsignarVarios(&sin_equipo)));
    let de_otro_equipo = [persona(3, Some(2)), persona(4, Some(2))];
    assert!(puede(&admin(), &Accion::AsignarVarios(&de_otro_equipo)));
    assert!(!puede(&admin(), &Accion::AsignarVarios(&[])));
}

#[test]
fn asignar_equipo_por_rol() {
    assert!(!puede(&miembro(), &Accion::AsignarEquipo(1)));
    assert!(puede(&jefe(), &Accion::AsignarEquipo(1)));
    assert!(!puede(&jefe(), &Accion::AsignarEquipo(2)));
    assert!(!puede(
        &actor(1, Rol::Jefe, None),
        &Accion::AsignarEquipo(1)
    ));
    assert!(puede(&admin(), &Accion::AsignarEquipo(2)));
    assert!(puede(
        &actor(1, Rol::Admin, None),
        &Accion::AsignarEquipo(2)
    ));
}

// ---------- Ausencias y suplencias ----------

fn decide(quien: &Actor, persona: &Persona, rol_persona: Rol) -> bool {
    puede(
        quien,
        &Accion::DecidirAusencia {
            persona,
            rol_persona,
        },
    )
}

#[test]
fn jefe_decide_ausencia_de_miembro_de_su_equipo() {
    assert!(decide(&jefe(), &persona(3, Some(1)), Rol::Miembro));
    assert!(!decide(&jefe(), &persona(3, Some(2)), Rol::Miembro));
    assert!(!decide(&jefe(), &persona(3, None), Rol::Miembro));
    let sin_equipo = actor(1, Rol::Jefe, None);
    assert!(!decide(&sin_equipo, &persona(3, None), Rol::Miembro));
}

#[test]
fn jefe_no_decide_la_de_otro_jefe() {
    assert!(!decide(&jefe(), &persona(3, Some(1)), Rol::Jefe));
    assert!(!decide(&jefe(), &persona(3, Some(1)), Rol::Admin));
}

#[test]
fn jefe_no_decide_la_suya() {
    let el = Persona::de(&jefe());
    assert!(!decide(&jefe(), &el, Rol::Jefe));
    assert!(!decide(&jefe(), &el, Rol::Miembro));
}

#[test]
fn admin_decide_la_de_un_jefe() {
    assert!(decide(&admin(), &persona(3, Some(2)), Rol::Jefe));
    assert!(decide(&admin(), &persona(3, None), Rol::Admin));
}

#[test]
fn admin_no_decide_la_suya() {
    assert!(!decide(&admin(), &Persona::de(&admin()), Rol::Admin));
}

#[test]
fn miembro_no_decide() {
    assert!(!decide(&miembro(), &persona(3, Some(1)), Rol::Miembro));
    assert!(!decide(&miembro(), &Persona::de(&miembro()), Rol::Miembro));
}

#[test]
fn suplente_resuelve_fecha_cubierta() {
    // La serie es de otra persona; el actor es la suplente.
    let ajena = serie(3, 3, Some(1));
    assert!(puede_resolver_fecha(&miembro(), &ajena, Some(1)));
    assert!(puede_resolver_fecha(&admin(), &ajena, Some(5)));
}

#[test]
fn titular_no_resuelve_fecha_cubierta() {
    let suya = serie(1, 1, Some(1));
    assert!(!puede_resolver_fecha(&miembro(), &suya, Some(5)));
}

#[test]
fn jefe_no_resuelve_fecha_cubierta() {
    let de_su_gente = serie(1, 3, Some(1));
    assert!(!puede_resolver_fecha(&jefe(), &de_su_gente, Some(5)));
}

#[test]
fn sin_suplente_resuelve_como_antes() {
    let suya = serie(1, 1, Some(1));
    let ajena = serie(3, 3, Some(1));
    assert!(puede_resolver_fecha(&miembro(), &suya, None));
    assert!(!puede_resolver_fecha(&miembro(), &ajena, None));
    assert!(!puede_resolver_fecha(&jefe(), &ajena, None));
    assert!(puede_resolver_fecha(&admin(), &ajena, None));
}

#[test]
fn suplente_o_ex_suplente_ve_la_serie() {
    let ajena = serie(3, 3, Some(2));
    assert!(puede_ver_serie(&miembro(), &ajena, true));
    assert!(!puede_ver_serie(&miembro(), &ajena, false));
    assert!(puede_ver_serie(&admin(), &ajena, false));
}
