# Política de seguridad

Kairos guarda pendientes de trabajo que pueden referirse a asuntos delicados, así que los
reportes de seguridad se atienden antes que cualquier otra cosa.

## Versiones con soporte

Solo la versión más reciente, que es la de la rama `main` y la que está desplegada. Las
correcciones no se llevan a versiones anteriores.

## Cómo reportar una vulnerabilidad

**No abras un issue ni un pull request público con los detalles.**

Repórtala en privado por correo a **raulperod@gmail.com**, con «Seguridad de Kairos» en el
asunto.

Si el repositorio tiene activos los avisos de seguridad privados de GitHub, también puedes
usar **Report a vulnerability** en su pestaña **Security**:
https://github.com/raulperod/Kairos/security/advisories/new

Incluye, en lo posible:

- Qué parte afecta: la API (`api/`), la interfaz (`web/`) o el servidor MCP (`mcp/`).
- Los pasos para reproducirla, con las peticiones o el código de prueba.
- Qué puede lograr quien la aproveche (leer datos de otro equipo, saltarse la verificación
  en dos pasos, actuar como otra persona, etc.).
- La versión o el commit en que la viste.

No incluyas contraseñas, códigos de verificación, tokens ni datos reales de otras personas:
basta con describir cómo se obtienen.

## Qué esperar

- Acuse de recibo y una primera valoración en cuanto se lea el reporte.
- Si se confirma, la corrección se prepara en privado y se publica junto con el aviso.
- Si quieres, tu nombre aparece en el aviso como quien la reportó.

Por favor, no la divulgues hasta que la corrección esté desplegada.

## Alcance

Entra:

- Autenticación y sesiones: contraseña, verificación en dos pasos (TOTP), códigos de
  recuperación, bloqueo por intentos y navegadores de confianza.
- El respaldo de la base (Administración > Respaldo): que alguien lo baje sin ser admin o sin
  confirmar su identidad, o que su contenido termine en la bitácora, en los registros o en una
  caché.
- Permisos entre roles y entre equipos: que alguien vea o modifique lo que no le toca.
- El servidor MCP y su flujo OAuth: consentimiento, tokens, alcances y revocación.
- Avisos por correo y notificaciones push: que lleguen a quien no deben o filtren contenido.
- Inyección (SQL, HTML en correos, XSS), CSRF y fallos de la política de seguridad de contenido.

No entra:

- Fallos de Cloudflare (Workers, D1, Access), Resend o los servicios de push de los
  navegadores: repórtalos a su proveedor.
- El modo de desarrollo (`ACCESS_MODO=dev`) usado en `localhost`, que existe para las
  pruebas. Sí entra cualquier forma de activarlo o aprovecharlo fuera de `localhost`.
- Hallazgos que exigen acceso físico al equipo de la víctima o una sesión ya abierta.
- Reportes de herramientas automáticas sin una forma demostrada de aprovecharlos.

## El respaldo de la base

El respaldo es una copia completa de la base en un archivo `.sql`. Trae los pendientes y los
datos de acceso de todas las cuentas: los hashes de las contraseñas (Argon2id) y de los códigos
de recuperación, los secretos TOTP cifrados con `CLAVE_TOTP` (la llave no va en el archivo) y las
suscripciones push. No trae las sesiones.

- Solo lo baja el rol admin. Un jefe o un miembro reciben 403, y sin sesión, 401.
- Hay que confirmar la identidad otra vez: la contraseña y, si la cuenta tiene la verificación
  en dos pasos activa, el código. Un intento fallido cuenta para el bloqueo de la cuenta, como al
  iniciar sesión.
- Cada descarga queda en la bitácora con quién la hizo, su tamaño y su número de filas, nunca con
  su contenido. La respuesta lleva `Cache-Control: no-store`.
- El archivo no va cifrado: quien lo tenga puede leer los pendientes y atacar los hashes sin
  conexión. Se guarda como una contraseña y nunca se sube a un repositorio.

## Pruebas sobre la instalación en producción

La instalación desplegada es de uso real. No hagas pruebas de carga o de denegación de
servicio contra ella, ni intentes entrar a cuentas o datos que no sean tuyos. Para
investigar, levanta tu propia copia en local (ver [README.md](README.md)).
