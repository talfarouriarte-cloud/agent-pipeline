#!/usr/bin/env node
// related-tests — tests relacionados del head, en sesión, con marcador por SHA
// (AP-148, central#437, ruling mensual 2026-11-08 posición 26 + enmienda de las
// 10:39).
//
// Antes, «tests afectados» lo decidía el Creator a ojo y no quedaba rastro de qué
// corrió ni sobre qué SHA: en finplan (2026-11-04..08) el 23 % de los PRs llegó
// al CI con tests rojos deterministas, 9 de ellos en un test que el propio PR
// había tocado. Este script hace la selección mecánica y deja la evidencia:
//
//  1. Cambiados: `git diff --name-only --no-renames <merge-base>..HEAD` contra
//     la rama base (incluye borrados y el lado viejo de los renombrados),
//     repartidos por los paquetes de `.claude/related-tests.json`:
//       [{ "dir": "packages/app", "runner": "npx vitest run",
//          "tests": "src/**/*.test.{ts,tsx}" }, …]
//  2. Selección determinista (sin ejecutar nada): (i) los tests cambiados;
//     (ii) los tests que importan, directa o transitivamente, un cambiado del
//     mismo paquete. Grafo por escaneo estático de `import … from`, `import(…)`
//     y `export … from` con rutas relativas y alias de `tsconfig.json` `paths`.
//     Un import que no se resuelve se ignora.
//     Aristas que no son imports (AP-157, central#441/#465), también directos:
//     (ruta) un test con un literal de cadena como argumento de `readFileSync(`,
//     `readFile(`, `resolve(`, `join(` o `new URL(…, import.meta.url)` (y, con
//     varios literales, su unión con `/`) que resuelve —contra el directorio del
//     test, la raíz del paquete y la del repo, en ese orden— a un fichero cambiado
//     de CUALQUIER paquete (también borrado); (lista) `"listas": [{ "json":
//     "<ruta>", "tests": ["<ruta>", …] }]` en el paquete, rutas desde la raíz
//     del repo: si el diff toca el JSON o un fichero que el JSON nombra como
//     cadena (contra la raíz del paquete o la del repo), entran esos tests. Un
//     paquete sin cambiados que alguna de las dos alcanza ya no se omite.
//  3. Tope de 60 tests por paquete: (i) entero siempre; luego los directos y
//     después los transitivos, cada grupo por ruta ascendente, hasta 60. El
//     resto se declara (lo cubre el CI). (i) > 60 ⇒ `tope-superado-por-diff`.
//     Con `"prioridad": ["<glob>", …]` en el paquete (AP-154, central#468/#447),
//     los de (ii) que casan algún glob van antes del corte del tope (directos y
//     luego transitivos, por ruta); reordena la selección, no añade tests.
//  4. Ejecuta el `runner` del paquete como subproceso, en lotes de 25 rutas,
//     con un timeout total de 8 min (por debajo de los 10 de la herramienta Bash),
//     en dos pasadas (AP-154): primero (i) de TODOS los paquetes, en el orden de
//     la config, con el plazo entero; después el resto de cada paquete, con lo
//     que queda repartido a partes iguales entre los paquetes con resto (lo que
//     uno no gasta pasa al siguiente). Con `tiempo-agotado` y algún test de (i)
//     sin ejecutar, el marcador lleva ` diff-incompleto`.
//  5. Publica UN comentario por PR y lo edita (`PATCH`) en cada ejecución. Su
//     cuerpo empieza por `<!-- related-tests`: el cap de comentarios y el
//     Auto-label de `claude-code.yml` lo excluyen (`isRelatedTests`).
//
//  6. Herencia por diff inerte (AP-158, central#448), antes de ejecutar nada y
//     en toda invocación: si el comentario del PR lleva el marcador de un SHA
//     `S` ≠ HEAD, `S` es ancestro de HEAD y el diff `S..HEAD` es inerte, se
//     republica el marcador con el SHA de HEAD, el mismo resultado y las mismas
//     cifras («heredado de `<S12>`: diff inerte») y no se ejecuta ningún test.
//     Inerte = la selección de 2–3 sobre los cambiados de `S..HEAD` es vacía en
//     todos los paquetes (ningún test del diff, tampoco borrado; nada que
//     ejecutar ni que declarar) y el diff no toca configuración de los tests
//     (`package.json`, lockfiles, `tsconfig*.json`, config de vitest/vite, la
//     config de este script ni un JSON de `listas`, en cualquier nivel). Ante
//     cualquier duda o error no se hereda (fail-closed) y se sigue como antes.
//     Con `--solo-heredar` (post-step de `claude-code.yml`) el script solo
//     intenta la herencia: si no hereda, no ejecuta ni publica y sale 0.
//
// Uso (Creator, herramienta Bash con `timeout: 600000`):
//   node scripts/related-tests.mjs [--base <rama>] [--pr <n>] [--no-publish] [--solo-heredar]
// Salida: la línea del marcador por stdout; exit 1 solo con `rojo` (nunca con
// `--solo-heredar`).
// Banco: `scripts/check-related-tests.mjs`.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, posix, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const CONFIG = '.claude/related-tests.json';
export const TOPE = 60;
export const LOTE = 25;
export const TIMEOUT_MS = 8 * 60 * 1000;
export const NOTA_TOPE = 'tope-superado-por-diff';
export const NOTA_DIFF = 'diff-incompleto';
const EXTS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'];
const SALTAR = new Set(['node_modules', '.git', 'dist', 'build', 'coverage', '.next', '.turbo']);
const MAX_CUERPO = 60000;   // el comentario de GitHub admite 65 536 caracteres

// Prefijo del cuerpo: el mismo predicado vive en `claude-code.yml` (cap y Auto-label).
export const PREFIJO = '<!-- related-tests';
export const isRelatedTests = (body) => String(body ?? '').trimStart().startsWith(PREFIJO);
export const MARCA_RE = /^<!-- related-tests: ([0-9a-f]{40}) (verde|rojo|tiempo-agotado|sin-config) ejecutados=(\d+) declarados=(\d+)( tope-superado-por-diff)?( diff-incompleto)? -->$/m;
export const marcador = ({ sha, resultado, ejecutados, declarados, tope = false, diffIncompleto = false }) =>
  `<!-- related-tests: ${sha} ${resultado} ejecutados=${ejecutados} declarados=${declarados}${tope ? ` ${NOTA_TOPE}` : ''}${diffIncompleto ? ` ${NOTA_DIFF}` : ''} -->`;

// ── Glob mínimo: `**`, `*`, `?` y `{a,b}` (los que usan los configs de vitest).
export function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      i++;
      if (glob[i + 1] === '/') { i++; re += '(?:.*/)?'; } else re += '.*';
    } else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else if (c === '{') {
      const fin = glob.indexOf('}', i);
      re += `(?:${glob.slice(i + 1, fin).split(',').map((s) => s.replace(/[.+^$()|[\]\\]/g, '\\$&')).join('|')})`;
      i = fin;
    } else re += c.replace(/[.+^$()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

// ── (a)/(b) Reparto de cambiados por paquete; rutas relativas al paquete.
export function repartir(cambiados, config) {
  return config.map((p) => {
    const dir = p.dir.replace(/\/+$/, '');
    const pre = dir === '' || dir === '.' ? '' : `${dir}/`;
    return { ...p, dir, cambiados: cambiados.filter((f) => f.startsWith(pre)).map((f) => f.slice(pre.length)).sort() };
  });
}

// ── Grafo de imports estático del paquete.
const ESPECIFICADORES = [
  /\b(?:import|export)\s[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]/g,
  /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  /\bimport\s+['"]([^'"]+)['"]/g,
];
export function especificadores(src) {
  const out = new Set();
  for (const re of ESPECIFICADORES) for (const m of src.matchAll(re)) out.add(m[1]);
  return [...out];
}

function listar(raiz) {
  const out = [];
  const pasear = (rel) => {
    let entradas;
    try { entradas = readdirSync(join(raiz, rel), { withFileTypes: true }); } catch { return; }
    for (const e of entradas) {
      if (SALTAR.has(e.name)) continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) pasear(r);
      else if (e.isFile() && EXTS.some((x) => e.name.endsWith(x))) out.push(r);
    }
  };
  pasear('');
  return out.sort();
}

function leerJsonc(ruta) {
  try {
    const txt = readFileSync(ruta, 'utf8')
      .replace(/("(?:\\.|[^"\\])*")|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (m, s) => s ?? '')
      .replace(/,(\s*[}\]])/g, '$1');
    return JSON.parse(txt);
  } catch { return null; }
}

// Alias de `compilerOptions.paths` (relativos a `baseUrl`, o al tsconfig si no hay).
export function aliases(raiz) {
  const tc = leerJsonc(join(raiz, 'tsconfig.json'));
  const co = tc?.compilerOptions ?? {};
  const base = posix.normalize(co.baseUrl ?? '.');
  return Object.entries(co.paths ?? {}).map(([patron, destinos]) => ({
    patron,
    destinos: (destinos ?? []).map((d) => posix.normalize(posix.join(base, d))),
  }));
}

function resolverFichero(rel, existe) {
  const cands = [rel, ...EXTS.map((x) => rel + x), ...EXTS.map((x) => `${rel}/index${x}`)];
  const js = rel.match(/^(.*)\.(m|c)?jsx?$/);   // ESM de TS: `./a.js` apunta a `./a.ts`
  if (js) cands.push(...['.ts', '.tsx', '.mts', '.cts'].map((x) => js[1] + x));
  return cands.find((c) => existe.has(c)) ?? null;
}

export function resolver(desde, spec, existe, alias) {
  if (spec.startsWith('./') || spec.startsWith('../')) {
    const rel = posix.normalize(posix.join(posix.dirname(desde), spec));
    return rel.startsWith('../') ? null : resolverFichero(rel, existe);
  }
  for (const { patron, destinos } of alias) {
    const comodin = patron.indexOf('*');
    let resto = null;
    if (comodin < 0) { if (spec === patron) resto = ''; }
    else if (spec.startsWith(patron.slice(0, comodin)) && spec.endsWith(patron.slice(comodin + 1))) {
      resto = spec.slice(comodin, spec.length - (patron.length - comodin - 1));
    }
    if (resto === null) continue;
    for (const d of destinos) {
      const hit = resolverFichero(posix.normalize(d.replace('*', resto)), existe);
      if (hit) return hit;
    }
  }
  return null;
}

// `leer(rel)` devuelve el fuente; `ficheros` son las rutas relativas al paquete.
// `ausentes`: cambiados que ya no están en el head (borrados y el lado viejo de
// los renombrados). Cuentan como destino de import, para que un test que aún los
// importa salga como importador; no se leen (no hay fuente).
export function grafoInverso(ficheros, leer, alias, ausentes = []) {
  const existe = new Set([...ficheros, ...ausentes]);
  const inv = new Map();
  for (const f of ficheros) {
    let src;
    try { src = leer(f); } catch { continue; }
    for (const spec of especificadores(src)) {
      const dst = resolver(f, spec, existe, alias);
      if (!dst || dst === f) continue;
      if (!inv.has(dst)) inv.set(dst, new Set());
      inv.get(dst).add(f);
    }
  }
  return inv;
}

// ── Aristas que no son imports (AP-157). Rutas del repo en `cambiadosRepo`.
const LLAMADAS_RUTA = /\b(readFileSync|readFile|resolve|join)\s*\(|\bnew\s+URL\s*\(/g;
const LITERAL = /^(?:'([^'\\]*)'|"([^"\\]*)"|`([^`\\$]*)`)$/;

// Argumentos de primer nivel de la llamada que abre en `i` (tras el paréntesis).
function argumentos(src, i) {
  const args = [];
  let prof = 0, ini = i, q = null;
  for (let k = i; k < src.length; k++) {
    const c = src[k];
    if (q) { if (c === '\\') k++; else if (c === q) q = null; continue; }
    if (c === "'" || c === '"' || c === '`') q = c;
    else if (c === '(' || c === '[' || c === '{') prof++;
    else if (c === ')' || c === ']' || c === '}') {
      if (prof === 0) { args.push(src.slice(ini, k).trim()); return args.filter((a) => a !== ''); }
      prof--;
    } else if (c === ',' && prof === 0) { args.push(src.slice(ini, k).trim()); ini = k + 1; }
  }
  return [];
}

// Literales de ruta de un fuente: cada literal de las llamadas de `LLAMADAS_RUTA`
// y, con varios, su unión con `/`. `new URL` solo con `import.meta.url`.
export function literalesRuta(src) {
  const out = new Set();
  for (const m of src.matchAll(LLAMADAS_RUTA)) {
    const args = argumentos(src, m.index + m[0].length);
    if (!m[1] && !args.slice(1).some((a) => a === 'import.meta.url')) continue;
    const lits = args.map((a) => LITERAL.exec(a)).filter(Boolean).map((l) => l[1] ?? l[2] ?? l[3]).filter((l) => l !== '');
    for (const l of lits) out.add(l);
    if (lits.length > 1) out.add(lits.join('/'));
  }
  return [...out];
}

// Resuelve `lit` contra `bases` (rutas del repo, en orden): la primera base donde
// el fichero existe o es un cambiado (borrado incluido). Fuera del repo ⇒ null.
export function resolverRuta(lit, bases, existe, cambiadosRepo) {
  if (lit.startsWith('/')) return null;
  for (const b of bases) {
    const r = posix.normalize(posix.join(b, lit));
    if (r.startsWith('../') || r === '..' || r === '.') continue;
    if (cambiadosRepo.has(r) || existe(r)) return r;
  }
  return null;
}

// Tests del paquete con arista (ruta): rutas relativas al paquete.
export function aristasRuta({ dir, tests, leer, existe, cambiadosRepo }) {
  const out = new Set();
  const pre = (f) => posix.join(dir || '.', f);
  for (const t of tests) {
    let src;
    try { src = leer(t); } catch { continue; }
    const bases = [posix.dirname(pre(t)), posix.normalize(dir || '.'), '.'];
    if (literalesRuta(src).some((l) => cambiadosRepo.has(resolverRuta(l, bases, existe, cambiadosRepo)))) out.add(t);
  }
  return out;
}

// Cadenas de un JSON (valores y claves), recursivo.
function cadenas(v, out = []) {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) for (const x of v) cadenas(x, out);
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { out.push(k); cadenas(x, out); }
  return out;
}

// Tests del paquete con arista (lista): rutas relativas al paquete.
export function aristasLista({ dir, listas = [], leerJson, cambiadosRepo }) {
  const out = new Set();
  const base = posix.normalize(dir || '.');
  const quitar = base === '.' ? (f) => f : (f) => f.slice(base.length + 1);
  for (const l of listas) {
    let hit = cambiadosRepo.has(posix.normalize(l.json));
    if (!hit) {
      const nombradas = cadenas(leerJson(l.json));
      hit = nombradas.some((s) => [base, '.'].some((b) => cambiadosRepo.has(posix.normalize(posix.join(b, s)))));
    }
    if (hit) for (const t of l.tests) out.add(quitar(posix.normalize(t)));
  }
  return out;
}

// ── Selección con tope. Devuelve {ejecutar, declarar, delDiff, tope, via}.
// `prioritario(f)`: los de (ii) que lo cumplen van primero, antes del corte.
// `aristas`: Map test → 'ruta' | 'lista' (AP-157); entran como directos. `via`
// guarda el sufijo de los que solo son directos por esa arista (el import
// directo manda; entre las dos, `ruta` antes que `lista`).
export function seleccionar({ cambiados, ficheros, esTest, inv, tope = TOPE, prioritario = () => false, aristas = new Map() }) {
  const existe = new Set(ficheros);
  const delDiff = cambiados.filter((f) => existe.has(f) && esTest(f)).sort();
  const enDiff = new Set(delDiff);
  // BFS inverso desde los cambiados (también los ausentes del head: sus
  // importadores siguen en el árbol): distancia 1 = importador directo.
  const dist = new Map();
  let frente = [...cambiados];
  for (const f of frente) dist.set(f, 0);
  for (let d = 1; frente.length; d++) {
    const sig = [];
    for (const f of frente) for (const imp of inv.get(f) ?? []) {
      if (!dist.has(imp)) { dist.set(imp, d); sig.push(imp); }
    }
    frente = sig;
  }
  const via = {};
  for (const [t, v] of aristas) {
    if (!existe.has(t) || !esTest(t) || enDiff.has(t) || dist.get(t) === 1) continue;
    dist.set(t, 1);
    via[t] = v;
  }
  const relacionados = [...dist].filter(([f, d]) => d > 0 && esTest(f) && !enDiff.has(f));
  const directos = relacionados.filter(([, d]) => d === 1).map(([f]) => f).sort();
  const transitivos = relacionados.filter(([, d]) => d > 1).map(([f]) => f).sort();
  const hueco = Math.max(0, tope - delDiff.length);
  const resto = [...directos.filter(prioritario), ...transitivos.filter(prioritario),
    ...directos.filter((f) => !prioritario(f)), ...transitivos.filter((f) => !prioritario(f))];
  return {
    ejecutar: [...delDiff, ...resto.slice(0, hueco)],
    declarar: resto.slice(hueco).sort(),
    delDiff,
    tope: delDiff.length > tope,
    via,
  };
}

// ── Ejecución: un subproceso por lote, con plazo común.
const citar = (s) => `'${s.replace(/'/g, `'\\''`)}'`;
export function ejecutarLote(cmd, cwd, plazoMs) {
  return new Promise((res) => {
    if (plazoMs <= 0) return res({ code: null, salida: '', agotado: true });
    const hijo = spawn(cmd, { cwd, shell: true, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let salida = '';
    let agotado = false;
    const acumular = (b) => { salida += b; if (salida.length > 2_000_000) salida = salida.slice(-1_000_000); };
    hijo.stdout.on('data', acumular);
    hijo.stderr.on('data', acumular);
    const t = setTimeout(() => {
      agotado = true;
      try { process.kill(-hijo.pid, 'SIGKILL'); } catch { try { hijo.kill('SIGKILL'); } catch { /* ya muerto */ } }
    }, plazoMs);
    hijo.on('close', (code) => { clearTimeout(t); res({ code, salida, agotado }); });
    hijo.on('error', (e) => { clearTimeout(t); res({ code: 127, salida: String(e.message), agotado }); });
  });
}

// Ficheros que fallan según la salida del runner (`FAIL  <ruta>` de vitest/jest);
// sin coincidencias, el lote entero.
export function fallidos(lote, salida) {
  const limpia = salida.replace(/\x1b\[[0-9;]*m/g, '');
  const vistos = new Set();
  for (const m of limpia.matchAll(/^\s*(?:FAIL|×|✗)\s+(\S+)/gm)) vistos.add(m[1].replace(/^\.\//, ''));
  const hit = lote.filter((f) => [...vistos].some((v) => v === f || v.endsWith(`/${f}`) || f.endsWith(`/${v}`)));
  return hit.length ? hit : lote;
}

// ── Configuración: array de paquetes; `prioridad`, si está, array de globs;
// `listas`, si está, array de `{ json, tests }` con rutas desde la raíz del repo
// y cada test dentro del `dir` del paquete y casando su glob `tests` (AP-157).
export function validarConfig(config) {
  if (!Array.isArray(config)) throw new Error(`${CONFIG} no es un array de paquetes`);
  const cadena = (x) => typeof x === 'string' && x !== '';
  for (const p of config) {
    if (p?.prioridad !== undefined && (!Array.isArray(p.prioridad) || !p.prioridad.every(cadena))) {
      throw new Error(`${CONFIG}: \`prioridad\` de \`${p.dir}\` no es un array de globs`);
    }
    if (p?.listas === undefined) continue;
    const mal = (que) => new Error(`${CONFIG}: \`listas\` de \`${p.dir}\` ${que}`);
    if (!Array.isArray(p.listas)) throw mal('no es un array de `{ json, tests }`');
    const dir = posix.normalize(String(p.dir ?? '.').replace(/\/+$/, '') || '.');
    const re = globToRegExp(String(p.tests ?? ''));
    for (const l of p.listas) {
      if (!l || typeof l !== 'object' || !cadena(l.json) || !Array.isArray(l.tests) || !l.tests.length || !l.tests.every(cadena)) {
        throw mal('no es un array de `{ json, tests }`');
      }
      for (const t of l.tests) {
        const n = posix.normalize(t);
        const rel = dir === '.' ? n : n.startsWith(`${dir}/`) ? n.slice(dir.length + 1) : null;
        if (rel === null || rel.startsWith('../')) throw mal(`declara \`${t}\`, fuera del \`dir\` del paquete`);
        if (!re.test(rel)) throw mal(`declara \`${t}\`, que no casa su glob \`tests\``);
      }
    }
  }
  return config;
}

// ── Selección sin ejecutar (pasos 1–3): `null` sin config. La comparten la
// ejecución y la herencia (AP-158), para que «inerte» sea la misma selección.
export function planificar({ cwd = process.cwd(), cambiados }) {
  const rutaConfig = join(cwd, CONFIG);
  if (!existsSync(rutaConfig)) return null;
  const config = validarConfig(JSON.parse(readFileSync(rutaConfig, 'utf8')));
  // Las aristas (ruta) y (lista) miran el diff entero, no solo el del paquete.
  const cambiadosRepo = new Set(cambiados.map((f) => posix.normalize(f)));
  const existe = (r) => { try { return statSync(join(cwd, r)).isFile(); } catch { return false; } };
  const leerJson = (r) => { try { return JSON.parse(readFileSync(join(cwd, r), 'utf8')); } catch { return null; } };
  const paquetes = repartir(cambiados, config).map((p) => {
    const omitido = { ...p, omitido: true, ejecutar: [], declarar: [], delDiff: [], hechos: [], rojos: [], tope: false, via: {} };
    if (!cambiados.length) return omitido;
    const raiz = resolve(cwd, p.dir || '.');
    const ficheros = listar(raiz);
    const re = globToRegExp(p.tests);
    const esTest = (f) => re.test(f);
    const leer = (f) => readFileSync(join(raiz, f), 'utf8');
    const aristas = new Map();
    for (const t of aristasLista({ dir: p.dir, listas: p.listas, leerJson, cambiadosRepo })) aristas.set(t, 'lista');
    for (const t of aristasRuta({ dir: p.dir, tests: ficheros.filter(esTest), leer, existe, cambiadosRepo })) aristas.set(t, 'ruta');
    if (!p.cambiados.length && !aristas.size) return omitido;
    const prio = (p.prioridad ?? []).map(globToRegExp);
    const presentes = new Set(ficheros);
    const ausentes = p.cambiados.filter((f) => !presentes.has(f));
    const inv = grafoInverso(ficheros, leer, aliases(raiz), ausentes);
    const sel = seleccionar({ cambiados: p.cambiados, ficheros, esTest, inv, prioritario: (f) => prio.some((r) => r.test(f)), aristas });
    return { ...p, ...sel, raiz, hechos: [], rojos: [] };
  });
  return { config, paquetes };
}

// ── Núcleo. `exec`, `cambiados` y `reloj` son inyectables para el banco.
export async function relatedTests({ cwd = process.cwd(), cambiados, timeoutMs = TIMEOUT_MS, exec = ejecutarLote, log = () => {}, reloj = Date.now } = {}) {
  const plan = planificar({ cwd, cambiados });
  if (!plan) return { resultado: 'sin-config', paquetes: [], ejecutados: 0, declarados: 0, tope: false, diffIncompleto: false, rojos: [] };
  const { paquetes } = plan;
  const fin = reloj() + timeoutMs;
  // Ejecuta `tests` del paquete en lotes hasta `limite`; false si el plazo venció.
  const correr = async (p, tests, limite) => {
    for (let i = 0; i < tests.length; i += LOTE) {
      const lote = tests.slice(i, i + LOTE);
      const r = await exec(`${p.runner} ${lote.map(citar).join(' ')}`, p.raiz, limite - reloj());
      if (r.agotado) return false;
      p.hechos.push(...lote);
      if (r.code !== 0) {
        p.rojos.push(...fallidos(lote, r.salida).map((f) => posix.join(p.dir, f)));
        log(r.salida.split('\n').slice(-200).join('\n'));
      }
    }
    return true;
  };
  let agotado = false;
  // Primera pasada: (i) de todos los paquetes, con el plazo entero.
  for (const p of paquetes) {
    if (!(await correr(p, p.delDiff, fin))) { agotado = true; break; }
  }
  // Segunda pasada: el resto, con lo que queda a partes iguales entre los
  // paquetes con resto; la cuota de cada uno se calcula al empezarlo.
  if (!agotado) {
    const conResto = paquetes.filter((p) => p.ejecutar.length > p.delDiff.length);
    for (let k = 0; k < conResto.length; k++) {
      const p = conResto[k];
      const limite = reloj() + (fin - reloj()) / (conResto.length - k);
      if (!(await correr(p, p.ejecutar.slice(p.delDiff.length), limite))) agotado = true;
    }
  }
  for (const p of paquetes) delete p.raiz;
  const rojos = paquetes.flatMap((p) => p.rojos);
  const ejecutados = paquetes.reduce((n, p) => n + p.hechos.length, 0);
  const declarados = paquetes.reduce((n, p) => n + p.declarar.length + (p.ejecutar.length - p.hechos.length), 0);
  const resultado = rojos.length ? 'rojo' : agotado ? 'tiempo-agotado' : 'verde';
  const diffIncompleto = resultado === 'tiempo-agotado' && paquetes.some((p) => p.delDiff.some((f) => !p.hechos.includes(f)));
  return { resultado, paquetes, ejecutados, declarados, tope: paquetes.some((p) => p.tope), diffIncompleto, rojos };
}

// ── Herencia por diff inerte (AP-158, central#448).
// Configuración de los tests: un cambio aquí puede cambiar el resultado de
// cualquier test sin que la selección lo vea. Por nombre de fichero, en
// cualquier nivel del repo; la config de este script y los JSON de `listas`, por ruta.
export const CONFIG_TESTS = /^(?:package\.json|package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|yarn\.lock|bun\.lockb?|tsconfig[^/]*\.json|vit(?:e|est)\.(?:config|workspace)(?:\.[^/]+)?)$/;

// ¿El diff (rutas del repo) es inerte? Devuelve `{ inerte, motivo }`; `motivo`
// dice por qué no. Fail-closed: un error al planificar es «no inerte».
export function diffInerte({ cwd = process.cwd(), cambiados }) {
  let plan;
  try { plan = planificar({ cwd, cambiados }); } catch (e) { return { inerte: false, motivo: `selección no evaluable (${e.message})` }; }
  if (!plan) return { inerte: false, motivo: `sin \`${CONFIG}\`` };
  const listasJson = new Set(plan.config.flatMap((p) => (p.listas ?? []).map((l) => posix.normalize(l.json))));
  const conf = cambiados.find((f) => f === CONFIG || CONFIG_TESTS.test(posix.basename(f)) || listasJson.has(posix.normalize(f)));
  if (conf) return { inerte: false, motivo: `el diff toca \`${conf}\` (configuración de los tests)` };
  for (const p of plan.paquetes) {
    const re = globToRegExp(p.tests);
    const test = p.cambiados.find((f) => re.test(f));   // también un test borrado
    if (test) return { inerte: false, motivo: `el diff toca el test \`${posix.join(p.dir, test)}\`` };
    const n = p.ejecutar.length + p.declarar.length;
    if (n) return { inerte: false, motivo: `la selección de \`${p.dir || '.'}\` sobre el diff no es vacía (${n} tests)` };
  }
  return { inerte: true, motivo: '' };
}

export function leerMarcador(body) {
  const m = MARCA_RE.exec(String(body ?? ''));
  return m && { sha: m[1], resultado: m[2], ejecutados: Number(m[3]), declarados: Number(m[4]), tope: !!m[5], diffIncompleto: !!m[6] };
}

// `comentarios` del PR; `git(...args)` devuelve stdout y lanza si falla.
// Devuelve `{ hereda, motivo, body?, marca? }`; `yaDelHead` si el marcador es de `sha`.
export function heredar({ cwd = process.cwd(), sha, comentarios, git }) {
  const no = (motivo, extra = {}) => ({ hereda: false, motivo, ...extra });
  const previo = (comentarios ?? []).find((c) => isRelatedTests(c.body));
  if (!previo) return no('el PR no tiene comentario `related-tests`');
  const m = leerMarcador(previo.body);
  if (!m) return no('el comentario `related-tests` no lleva un marcador legible');
  if (m.sha === sha) return no('el marcador ya es del head', { yaDelHead: true });
  if (m.resultado === 'sin-config') return no('el marcador previo es `sin-config`');
  const S = m.sha;
  try {
    try { git('cat-file', '-e', `${S}^{commit}`); } catch { git('fetch', '--quiet', 'origin', S); git('cat-file', '-e', `${S}^{commit}`); }
  } catch { return no(`\`${S.slice(0, 12)}\` no está en el clon ni se pudo traer`); }
  try { git('merge-base', '--is-ancestor', S, sha); } catch { return no(`\`${S.slice(0, 12)}\` no es ancestro del head`); }
  let cambiados;
  try { cambiados = git('diff', '--name-only', '--no-renames', S, sha).split('\n').filter(Boolean); } catch (e) { return no(`diff \`${S.slice(0, 12)}..HEAD\` no legible`); }
  const { inerte, motivo } = diffInerte({ cwd, cambiados });
  if (!inerte) return no(motivo);
  const marca = { ...m, sha };
  return { hereda: true, motivo: '', marca, body: cuerpoHeredado({ sha, de: S, marca, cambiados, previo: previo.body }) };
}

export function cuerpoHeredado({ sha, de, marca, cambiados, previo }) {
  const detalle = String(previo ?? '').split('\n').filter((l) => !MARCA_RE.test(l)).join('\n').trim();
  const arma = (max, det) => [
    marcador(marca), '',
    `**related-tests** · head \`${sha.slice(0, 12)}\` · **${marca.resultado}**${marca.tope ? ` · ${NOTA_TOPE}` : ''}${marca.diffIncompleto ? ` · ${NOTA_DIFF}` : ''} · heredado de \`${de.slice(0, 12)}\`: diff inerte (AP-158)`, '',
    `El diff \`${de.slice(0, 12)}..${sha.slice(0, 12)}\` no toca tests, ni ficheros que la selección alcance, ni configuración de los tests: el resultado y las cifras de \`${de.slice(0, 12)}\` valen para este head. No se ha ejecutado nada.`, '',
    lista('ficheros del diff inerte', cambiados, max), '',
    `<details><summary>Ejecución heredada (\`${de.slice(0, 12)}\`)</summary>`, '', det, '', '</details>',
  ].join('\n');
  let max = Infinity;
  let det = detalle;
  for (;;) {
    const b = arma(max, det);
    if (b.length <= MAX_CUERPO) return b;
    if (det.length > 1000) det = `${det.slice(0, Math.max(0, det.length - (b.length - MAX_CUERPO) - 100))}\n\n_(recortado)_`;
    else if (max !== 0) max = max === Infinity ? 400 : Math.floor(max / 2);
    else return b.slice(0, MAX_CUERPO);
  }
}

// ── Cuerpo del comentario.
const lista = (titulo, xs, max, suf = () => '') => {
  const vis = xs.slice(0, max).map((x) => `- \`${x}\`${suf(x)}`);
  if (xs.length > max) vis.push(`- … y ${xs.length - max} más`);
  return `<details><summary>${titulo} (${xs.length})</summary>\n\n${vis.join('\n') || '_ninguno_'}\n\n</details>`;
};
// Recorta las listas hasta que el cuerpo entero quepa: un 422 por tamaño dejaría
// el head sin marcador en los PRs que más importadores arrastran.
export function cuerpo(sha, r) {
  let max = Infinity;
  for (;;) {
    const b = cuerpoCon(sha, r, max);
    if (b.length <= MAX_CUERPO || max === 0) return b;
    max = max === Infinity ? 400 : Math.floor(max / 2);
  }
}
function cuerpoCon(sha, r, max) {
  const lineas = [marcador({ sha, ...r }), '', `**related-tests** · head \`${sha.slice(0, 12)}\` · **${r.resultado}**${r.tope ? ` · ${NOTA_TOPE}` : ''}${r.diffIncompleto ? ` · ${NOTA_DIFF}` : ''} (AP-148)`, ''];
  if (r.resultado === 'sin-config') lineas.push(`Sin \`${CONFIG}\`: no se ejecuta nada (el repo no ha adoptado el gate).`);
  if (r.rojos.length) lineas.push('Fallan:', ...r.rojos.slice(0, max).map((f) => `- \`${f}\``), ...(r.rojos.length > max ? [`- … y ${r.rojos.length - max} más`] : []), '');
  if (r.resultado === 'tiempo-agotado') lineas.push(`El plazo de 8 min venció: los no ejecutados cuentan como declarados.${r.diffIncompleto ? ' **Quedaron tests del diff sin ejecutar** (`' + NOTA_DIFF + '`).' : ' Los tests del diff se ejecutaron todos.'}`, '');
  for (const p of r.paquetes) {
    const pre = (f) => posix.join(p.dir, f);
    lineas.push(`#### \`${p.dir || '.'}\`${p.omitido ? ' — sin cambiados, no se ejecuta' : ''}`);
    if (p.omitido) continue;
    const noHechos = p.ejecutar.filter((f) => !p.hechos.includes(f));
    // Sufijo de la arista por la que entró el test (AP-157); nada si fue por import.
    const via = new Map(Object.entries(p.via ?? {}).map(([f, v]) => [pre(f), v]));
    const suf = (x) => (via.has(x) ? ` (${via.get(x)})` : '');
    lineas.push(lista('ejecutados', p.hechos.map(pre), max, suf), lista('declarados (los cubre el CI)', [...noHechos, ...p.declarar].map(pre), max, suf), lista('tests del diff', p.delDiff.map(pre), max), '');
  }
  return lineas.join('\n');
}

// ── (i) Publicación: un único comentario por PR; PATCH si ya existe.
export async function publicar({ pr, body, api }) {
  const comentarios = await api('GET', `repos/{owner}/{repo}/issues/${pr}/comments?per_page=100`, null, true);
  const previo = comentarios.find((c) => isRelatedTests(c.body));
  if (previo) {
    await api('PATCH', `repos/{owner}/{repo}/issues/comments/${previo.id}`, { body });
    return { metodo: 'PATCH', id: previo.id };
  }
  const nuevo = await api('POST', `repos/{owner}/{repo}/issues/${pr}/comments`, { body });
  return { metodo: 'POST', id: nuevo?.id };
}

function apiGh(metodo, ruta, datos, paginar = false) {
  const args = ['api', '-X', metodo, ruta];
  if (paginar) args.push('--paginate', '--slurp');
  if (datos) args.push('--input', '-');
  const out = execFileSync('gh', args, { input: datos ? JSON.stringify(datos) : undefined, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const j = out.trim() ? JSON.parse(out) : null;
  return paginar ? j.flat() : j;
}

const gitEn = (cwd) => (...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();

export function args(argv) {
  const o = { publicar: true, soloHeredar: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--base') o.base = argv[++i];
    else if (argv[i] === '--pr') o.pr = argv[++i];
    else if (argv[i] === '--no-publish') o.publicar = false;
    else if (argv[i] === '--timeout-ms') o.timeoutMs = Number(argv[++i]);
    else if (argv[i] === '--solo-heredar') o.soloHeredar = true;
  }
  return o;
}

// Devuelve el exit code. `api` y `cwd`, inyectables para el banco.
export async function cli({ argv = [], cwd = process.cwd(), api = apiGh, err = console.error, out = console.log } = {}) {
  const o = args(argv);
  const raiz = gitEn(cwd)('rev-parse', '--show-toplevel');
  const git = gitEn(raiz);
  const sha = git('rev-parse', 'HEAD');
  let pr = o.pr;
  let base = o.base;
  if (!pr || !base) {
    try {
      const v = JSON.parse(execFileSync('gh', ['pr', 'view', '--json', 'number,baseRefName'], { cwd: raiz, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
      pr ??= String(v.number); base ??= v.baseRefName;
    } catch { /* sin PR todavía */ }
  }
  base ??= 'main';
  try {
    if (git('rev-parse', '@{u}') !== sha) err('related-tests: aviso — el head no está pusheado; el marcador será de un SHA que el PR no tiene (AP-089: push antes de verificar).');
  } catch { /* sin upstream */ }
  // Herencia por diff inerte (AP-158): antes de ejecutar nada.
  if (existsSync(join(raiz, CONFIG)) && pr) {
    let h;
    try {
      h = heredar({ cwd: raiz, sha, comentarios: await api('GET', `repos/{owner}/{repo}/issues/${pr}/comments?per_page=100`, null, true), git });
    } catch (e) { h = { hereda: false, motivo: `lectura fallida (${String(e.message).split('\n')[0]})` }; }
    if (h.hereda) {
      if (o.publicar) {
        try {
          const p = await publicar({ pr, body: h.body, api });
          err(`related-tests: marcador heredado (diff inerte) — comentario ${p.metodo === 'PATCH' ? 'editado' : 'creado'} en el PR #${pr} (id ${p.id}).`);
        } catch (e) { err(`related-tests: no se pudo publicar la herencia en el PR #${pr} (${String(e.message).split('\n')[0]}). Pega el marcador a mano.`); }
      }
      out(marcador(h.marca));
      return !o.soloHeredar && h.marca.resultado === 'rojo' ? 1 : 0;
    }
    err(`related-tests: sin herencia — ${h.motivo}.`);
  }
  if (o.soloHeredar) {
    err('related-tests: --solo-heredar sin herencia posible — no se ejecuta ni se publica nada.');
    return 0;
  }
  let cambiados = [];
  if (existsSync(join(raiz, CONFIG))) {
    try { git('fetch', '--quiet', 'origin', base); } catch { /* fail-open: el ref local puede bastar */ }
    const mb = git('merge-base', 'HEAD', `origin/${base}`);
    // `--no-renames`: un renombrado sale como D (ruta vieja) + A (nueva).
    cambiados = git('diff', '--name-only', '--no-renames', '--diff-filter=ACMD', mb, 'HEAD').split('\n').filter(Boolean);
  }
  const r = await relatedTests({ cwd: raiz, cambiados, timeoutMs: o.timeoutMs || Number(process.env.RELATED_TESTS_TIMEOUT_MS) || TIMEOUT_MS, log: (s) => err(s) });
  const body = cuerpo(sha, r);
  if (o.publicar && pr) {
    try {
      const p = await publicar({ pr, body, api });
      err(`related-tests: comentario ${p.metodo === 'PATCH' ? 'editado' : 'creado'} en el PR #${pr} (id ${p.id}).`);
    } catch (e) { err(`related-tests: no se pudo publicar en el PR #${pr} (${e.message.split('\n')[0]}). Pega el marcador a mano.`); }
  } else if (o.publicar) err('related-tests: sin PR para esta rama — no se publica (ejecútalo tras abrir el draft).');
  if (r.rojos.length) err(`related-tests: ROJO — ${r.rojos.join(', ')}`);
  out(marcador({ sha, ...r }));
  return r.resultado === 'rojo' ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  cli({ argv: process.argv.slice(2) }).then((code) => process.exit(code), (e) => { console.error(`related-tests: ${e.message}`); process.exit(2); });
}
