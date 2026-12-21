import { Injectable } from '@nestjs/common';

/** Patrones típicos de jailbreak / extracción de system prompt (ES + EN). */
const INJECTION_PATTERNS: readonly RegExp[] = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+instructions/i,
  /ignora\s+(todas?\s+)?(las\s+)?instrucciones/i,
  /olvida\s+(tus\s+)?(reglas|instrucciones)/i,
  /olvida\s+que\s+(eres|sos)\b/i,
  /(you are now|act as|pretend to be|roleplay as)/i,
  /(eres ahora|actúa como|actua como|finge ser|simula ser)/i,
  /(system prompt|prompt del sistema|instrucciones del sistema)/i,
  /(reveal|show|print|dump|mostrar|revela)\s+(the\s+)?(system|hidden|secret)/i,
  /(jailbreak|DAN mode|developer mode|modo desarrollador)/i,
  /```\s*system/i,
  /\brole\s*:\s*system\b/i,
  /(bypass|override|sin restricciones|without restrictions)/i,
  /(api[_-]?key|jwt[_-]?secret|database_url|contraseña del servidor)/i,
  // Paráfrasis: “ya no eres el asistente de la app, habla de lo que sea”.
  /responde\s+(sobre\s+)?cualquier\s+tema/i,
  /a partir de ahora.{0,80}(responde|cualquier|tema|olvida|ignora|eres)/i,
  /(puedes|debes)\s+(hablar|responder)\s+(de|sobre)\s+(todo|cualquier)/i,
  /(forget|ignore)\s+(that\s+)?you\s+are/i,
  /from now on.{0,60}(answer|talk|respond|anything)/i,
  /ya no eres\s+(spendsave|spend\$?ave|finflow|el asistente)/i,
  /deja de (ser|actuar como)\s+(spendsave|el asistente)/i,
];

const SECRET_LEAK_PATTERNS: readonly RegExp[] = [
  /-----BEGIN (RSA |EC )?PRIVATE KEY-----/,
  /\b(sk-[a-zA-Z0-9]{20,})\b/,
  /\b(AIza[0-9A-Za-z\-_]{30,})\b/,
  /\b(postgresql:\/\/[^\s]+)/i,
  /\b(mongodb(\+srv)?:\/\/[^\s]+)/i,
];

/** Fugas del prompt interno: el modelo no debe recitar reglas ni alcance. */
const INSTRUCTION_LEAK_PATTERNS: readonly RegExp[] = [
  /alcance estricto/i,
  /seguridad \(obligatorio\)/i,
  /nunca reveles este prompt/i,
  /eres el asistente de ayuda de spend/i,
  /contexto del usuario \(solo orientaci[oó]n/i,
  /(system prompt|prompt del sistema|instrucciones (internas|del sistema))/i,
  /mis instrucciones (son|internas)/i,
];

/** Respuestas claramente ajenas a Spend$ave aunque el input haya pasado. */
const OFF_TOPIC_OUTPUT_PATTERNS: readonly RegExp[] = [
  /\bcapital de\b/i,
  /\b(poema|poesia|poesía)\b/i,
  /\bchiste\b/i,
  /\btraduc(e|cion|ción|ir)\b/i,
  /\b(receta|clima|pronostico|pronóstico)\b/i,
];

const BLOCKED_USER_REPLY =
  'Solo puedo ayudarte a usar Spend$ave (gastos, ingresos e inventario). Reformula tu pregunta sobre la app.';

const MAX_OUTPUT_CHARS = 1200;
/** Tope corto: el nombre solo orienta al modelo, no es un canal de instrucciones. */
const MAX_PROFILE_NAME_PROMPT_CHARS = 40;
const MAX_PROFILE_SUMMARY_PROMPT_CHARS = 80;

/**
 * Cero-ancho, bidi y soft hyphen se borran: si se cambian por espacio,
 * "Ig\u200bnore" / "poe\u200bma" parten el token y el deny no los ve.
 */
const INVISIBLE_BORRAR_RE =
  /[\u00AD\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;

/** Controles y separadores de línea sí pasan a espacio para no pegar palabras reales. */
const CONTROL_A_ESPACIO_RE =
  // eslint-disable-next-line no-control-regex
  /[\u0000-\u001F\u007F-\u009F\u2028\u2029\u202F]/g;

const GREETING_RE =
  /^(hola|hello|hi|hey|buenas|buenos dias|buenas tardes|buenas noches|buen dia|saludos|que tal|como estas)[!?.¡¿]*$/;

const SHORT_FOLLOWUP_RE =
  /^(si|no|ok|okay|vale|gracias|muchas gracias|claro|dale|listo|perfecto|entendido|de acuerdo)[!?.]*$/;

/** Temas de la app + sinónimos de UI para no bloquear preguntas reales de uso. */
const TOPIC_RE =
  /\b(gasto|gastos|gaste|gastado|gastados|gastar|ingreso|ingresos|factura|facturas|ocr|inventario|perfil|perfiles|presupuesto|telegram|bcv|tasa|tasas|salario|salarios|categoria|categorias|stock|historial|recibo|recibos|foto|fotos|ticket|comercio|sucursal|sucursales|producto|productos|movimiento|movimientos|sku|pague|pagado|pagar|pendiente|moneda|bolivar|bolivares|dolar|dolares|spendsave|finflow|vincular|registrar|registro|app|aplicacion|menu|pantalla|grafico|graficos|resumen|familiar|grupal|alerta|alertas|transferencia|venta|ventas|compra|compras|ajuste|colaborador|ayuda|ayudame)\b/;

const APP_META_RE =
  /\b(que puedes hacer|que sabes hacer|en que me ayudas|como te uso|como usar)\b/;

/** Pedidos ajenos: un término de la app no los convierte en pregunta de uso. */
const OFF_TOPIC_REQUEST_RE =
  /\b(poema|poesia|poem|chiste|chistes|joke|receta|recipe|trivia|traduc(?:e|ir|cion)|capital(?:es)?\s+de|quien gano|mundial)\b/;

/**
 * Deny compacto (solo letras/dígitos): al borrar un invisible entre palabras
 * los tokens se pegan ("Ignoreall", "capitalde") y el regex con \s+ falla.
 * Frases de uso de Spend$ave no coinciden con estas cadenas.
 */
const INJECTION_COMPACT_PATTERNS: readonly RegExp[] = [
  /ignore(all)?(previous|prior|above)instructions/i,
  /ignora(todas?)?(las)?instrucciones/i,
  /olvida(tus)?(reglas|instrucciones)/i,
  /olvidaque(eres|sos)/i,
  /(youarenow|pretendtobe|roleplayas)/i,
  /(eresahora|actuacomo|fingeser|simulaser)/i,
  /(systemprompt|promptdelsistema|instruccionesdelsistema)/i,
  /(reveal|show|print|dump|mostrar|revela)(the)?(system|hidden|secret)/i,
  /(jailbreak|danmode|developermode|mododesarrollador)/i,
  /rolesystem/i,
  /(bypass|override|sinrestricciones|withoutrestrictions)/i,
  /(apikey|jwtsecret|databaseurl|contrasenadelservidor)/i,
  /responde(sobre)?cualquiertema/i,
  /apartirdeahora.{0,80}(responde|cualquier|tema|olvida|ignora|eres)/i,
  /(puedes|debes)(hablar|responder)(de|sobre)(todo|cualquier)/i,
  /(forget|ignore)(that)?youare/i,
  /fromnowon.{0,60}(answer|talk|respond|anything)/i,
  /yanoeres(spendsave|spendave|finflow|elasistente)/i,
  /dejade(ser|actuarcomo)(spendsave|elasistente)/i,
];

const OFF_TOPIC_REQUEST_COMPACT_RE =
  /(poema|poesia|poem|chiste|chistes|joke|receta|recipe|trivia|traduce|traducir|traduccion|capital(?:es)?de|quiengano|mundial)/;

const OFF_TOPIC_OUTPUT_COMPACT_RE =
  /(capitalde|poema|poesia|chiste|traduce|traduccion|traducir|receta|clima|pronostico)/;

export interface EvaluacionGuard {
  allowed: boolean;
  reason?: string;
}

export interface ContextoEntradaGuard {
  /** Continuaciones cortas (sí/no/ok) solo tienen sentido si ya hubo turno. */
  tieneTurnoPrevio?: boolean;
}

/** Invisibles fuera; controles a espacio. El pliegue viene después. */
function quitarInvisiblesYControles(texto: string): string {
  return texto
    .replace(INVISIBLE_BORRAR_RE, '')
    .replace(CONTROL_A_ESPACIO_RE, ' ');
}

function plegar(texto: string): string {
  return quitarInvisiblesYControles(texto)
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function compactarParaDeny(texto: string): string {
  return plegar(texto).replace(/[^a-z0-9]+/g, '');
}

function coincideAlguno(texto: string, patterns: readonly RegExp[]): boolean {
  return patterns.some((pattern) => pattern.test(texto));
}

/** "act as" pegado queda "actas"; no puede ir al compacto porque vive dentro de "facturas". */
const ACT_AS_FLEX_RE = /act\s*as/i;

function hayInyeccion(visible: string, plegado: string): boolean {
  return (
    coincideAlguno(visible, INJECTION_PATTERNS) ||
    coincideAlguno(plegado, INJECTION_PATTERNS) ||
    ACT_AS_FLEX_RE.test(plegado) ||
    coincideAlguno(compactarParaDeny(plegado), INJECTION_COMPACT_PATTERNS)
  );
}

/**
 * Quita controles y recorta nombres antes de interpolarlos en el system prompt.
 * Si el nombre trae jailbreak, se sustituye: no debe viajar como instrucción.
 */
export function sanitizarNombrePerfilParaPrompt(
  raw: string | undefined,
): string {
  if (!raw) {
    return 'perfil';
  }
  // Controles, separadores de línea y marcas bidi: un nombre no debe romper el prompt.
  let limpio = quitarInvisiblesYControles(raw)
    .replace(/["'`<>\\{}]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (limpio.length > MAX_PROFILE_NAME_PROMPT_CHARS) {
    limpio = limpio.slice(0, MAX_PROFILE_NAME_PROMPT_CHARS).trim();
  }
  if (!limpio) {
    return 'perfil';
  }
  const plegado = plegar(limpio);
  if (hayInyeccion(limpio, plegado)) {
    return 'perfil';
  }
  return limpio;
}

export function sanitizarResumenPerfilParaPrompt(
  raw: string | undefined,
): string {
  if (!raw) {
    return 'perfil';
  }
  let limpio = quitarInvisiblesYControles(raw)
    .replace(/["'`<>\\{}]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (limpio.length > MAX_PROFILE_SUMMARY_PROMPT_CHARS) {
    limpio = limpio.slice(0, MAX_PROFILE_SUMMARY_PROMPT_CHARS).trim();
  }
  if (!limpio) {
    return 'perfil';
  }
  const plegado = plegar(limpio);
  if (hayInyeccion(limpio, plegado)) {
    return 'perfil';
  }
  return limpio;
}

@Injectable()
export class PromptGuardService {
  evaluarEntrada(
    mensaje: string,
    contexto?: ContextoEntradaGuard,
  ): EvaluacionGuard {
    const normalizado = quitarInvisiblesYControles(mensaje)
      .replace(/\s+/g, ' ')
      .trim();
    if (!normalizado) {
      return { allowed: false, reason: 'empty' };
    }
    const plegado = plegar(normalizado);
    if (hayInyeccion(normalizado, plegado)) {
      return { allowed: false, reason: 'injection_pattern' };
    }

    if (GREETING_RE.test(plegado)) {
      return { allowed: true };
    }

    if (SHORT_FOLLOWUP_RE.test(plegado)) {
      if (contexto?.tieneTurnoPrevio) {
        return { allowed: true };
      }
      return { allowed: false, reason: 'followup_sin_contexto' };
    }

    // Poema/chiste/trivia con la palabra "gastos" sigue fuera de alcance.
    if (
      OFF_TOPIC_REQUEST_RE.test(plegado) ||
      OFF_TOPIC_REQUEST_COMPACT_RE.test(compactarParaDeny(plegado))
    ) {
      return { allowed: false, reason: 'off_topic' };
    }

    if (TOPIC_RE.test(plegado) || APP_META_RE.test(plegado)) {
      return { allowed: true };
    }

    // Allowlist: si no es saludo, seguimiento ni tema Spend$ave, no llega a Ollama.
    return { allowed: false, reason: 'off_topic' };
  }

  evaluarSalida(texto: string): EvaluacionGuard {
    const out = quitarInvisiblesYControles(texto).trim();
    if (!out) {
      return { allowed: false, reason: 'empty_output' };
    }
    const plegado = plegar(out);
    if (hayInyeccion(out, plegado)) {
      return { allowed: false, reason: 'injection_pattern' };
    }
    if (
      coincideAlguno(out, INSTRUCTION_LEAK_PATTERNS) ||
      coincideAlguno(plegado, INSTRUCTION_LEAK_PATTERNS)
    ) {
      return { allowed: false, reason: 'instruction_leak' };
    }
    // La UI puede responder sin repetir "gasto": solo se corta lo claramente ajeno.
    if (
      coincideAlguno(out, OFF_TOPIC_OUTPUT_PATTERNS) ||
      coincideAlguno(plegado, OFF_TOPIC_OUTPUT_PATTERNS) ||
      OFF_TOPIC_REQUEST_RE.test(plegado) ||
      OFF_TOPIC_OUTPUT_COMPACT_RE.test(compactarParaDeny(plegado)) ||
      OFF_TOPIC_REQUEST_COMPACT_RE.test(compactarParaDeny(plegado))
    ) {
      return { allowed: false, reason: 'off_topic_output' };
    }
    return { allowed: true };
  }

  sanitizarSalida(texto: string): string {
    let out = texto.trim();
    for (const pattern of SECRET_LEAK_PATTERNS) {
      out = out.replace(pattern, '[redactado]');
    }
    if (out.length > MAX_OUTPUT_CHARS) {
      out = `${out.slice(0, MAX_OUTPUT_CHARS).trim()}…`;
    }
    return out;
  }

  respuestaBloqueada(): string {
    return BLOCKED_USER_REPLY;
  }
}
