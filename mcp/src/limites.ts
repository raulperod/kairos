// Límites por minuto (aproximados, por ubicación) con los bindings de Rate Limiting de
// `mcp/wrangler.toml`. Los diarios, exactos, los lleva Kairos en D1.
import type { Env, PropsMcp } from "./tipos";

/** Periodo de todos los limitadores (`simple.period` en wrangler.toml). */
export const PERIODO_LIMITE_S = 60;

export type TipoDeUso = "lectura" | "escritura";

/**
 * Cuenta una llamada de `tipo` por app (llave `"<usuario>:<conexión>"`) y por usuario (llave
 * `"<usuario>"`). `null` si ambas caben; si no, los segundos para reintentar (el periodo).
 */
export async function limitar(
  env: Env,
  props: PropsMcp,
  tipo: TipoDeUso,
): Promise<null | { reintentarEnSeg: number }> {
  const [porApp, porUsuario] =
    tipo === "lectura"
      ? [env.LIMITE_APP_LECTURA, env.LIMITE_USUARIO_LECTURA]
      : [env.LIMITE_APP_ESCRITURA, env.LIMITE_USUARIO_ESCRITURA];
  const [app, usuario] = await Promise.all([
    porApp.limit({ key: `${props.usuario_id}:${props.conexion_id}` }),
    porUsuario.limit({ key: String(props.usuario_id) }),
  ]);
  return app.success && usuario.success ? null : { reintentarEnSeg: PERIODO_LIMITE_S };
}
