#!/usr/bin/env node
// check-related-tests — banco de `vendored/scripts/related-tests.mjs` y de las
// costuras de AP-148 (central#437, ruling mensual 2026-11-08 posición 26 +
// enmienda de las 10:39).
//
// Casos del script:
//  (a) los cambiados se reparten por paquete según la config;
//  (b) un paquete sin cambiados no se ejecuta;
//  (c) sin `.claude/related-tests.json` ⇒ `sin-config` sin ejecutar nada;
//  (d) formato del marcador (incluida la nota `tope-superado-por-diff`) y cuerpo
//      acotado al límite de tamaño del comentario;
//  (e) grafo `a.ts` ← `b.ts` ← `b.test.ts` y `a.test.ts`: con `a.ts` cambiado
//      se seleccionan los dos tests;
//  (e2) `src/lib/x.ts` borrado (o lado viejo de un renombrado) y `y.test.ts`
//      aún lo importa ⇒ `y.test.ts` seleccionado (de punta a punta);
//  (f) tope: 61 tests transitivos ⇒ (i), directos y transitivos por ruta hasta 60;
//  (f2) (i) con 63 ficheros ⇒ los 63, todo (ii) declarado, `tope-superado-por-diff`;
//  (f3) 2 de (i) y 70 directos ⇒ los 2 y los 58 primeros directos por ruta;
//  (g) alias de `tsconfig` `paths` resuelto;
//  (h) timeout simulado (subproceso real) ⇒ `tiempo-agotado`;
//  (i) segunda ejecución sobre otro head ⇒ PATCH del mismo comentario.
// Casos de AP-154 (central#468/#447: dos pasadas, plazo repartido, `prioridad`),
// con `exec` y reloj simulados:
//  (p-a) dos paquetes, el primero tarda más que el plazo entero, un test del
//        diff en cada uno ⇒ los dos se ejecutan; `tiempo-agotado` sin sufijo;
//  (p-b) la primera pasada sola agota el plazo ⇒ `tiempo-agotado diff-incompleto`;
//  (p-c) reparto: el primero termina pronto ⇒ el segundo recibe lo sobrante;
//  (p-d) `prioridad`: un transitivo que casa va antes que un directo que no
//        (también frente al corte del tope); los del diff siguen primero;
//  (p-e) `prioridad` no añade tests fuera de la selección del grafo;
//  (p-f) sin `prioridad` y un solo paquete ⇒ orden y marcador de antes;
//  (p-g) `MARCA_RE` con y sin cada sufijo; `marcador()` los emite en orden;
//  (p-h) `prioridad` mal formada ⇒ error de configuración.
// Casos de AP-157 (central#441/#465: aristas que no son imports), con etiquetas
// (r-*) propias para no chocar con las de arriba; la letra es la del ruling:
//  (r-a) `readFileSync(resolve(__dirname, '../page.tsx'))` y diff en `page.tsx`
//        ⇒ directo; (r-b) `new URL('./x.css', import.meta.url)` ⇒ seleccionado;
//  (r-c) literal que no resuelve ⇒ ignorado; (r-d) literal en un no-test ⇒ sin
//        arista; (r-e) test de A que lee un cambiado de B, A sin cambios ⇒ A no
//        se omite; (r-f) fichero leído que el diff borra ⇒ seleccionado;
//  (r-g) `listas`: JSON tocado, fichero listado tocado, diff ajeno; (r-h)
//        `listas` mal formada ⇒ error; (r-i) sin aristas ⇒ selección de antes;
//  (r-j) aristas por encima del tope ⇒ declarados; (r-k) `join` con varios
//        literales; (r-l)/(r-m) literal que solo resuelve contra la raíz del
//        paquete / del repo; (r-n) sufijos ` (ruta)`/` (lista)` en `cuerpo()`;
//  (r-o) paquete sin cambios cuyo JSON (fuera del paquete) cambia ⇒ no se
//        omite; (r-p)/(r-q) test de `listas` fuera del `dir` / que no casa el
//        glob ⇒ error; (r-r)/(r-s) cadena del JSON que solo resuelve contra la
//        raíz del paquete / del repo.
// Costuras del motor (`claude-code.yml`, predicado `isRelatedTests` compartido):
//  (j) tracking comment antes y `related-tests` después ⇒ `last` es el tracking;
//  (k) 8 comentarios de ronda + 1 `related-tests` ⇒ el recuento del cap da 8;
//  (l) `<!-- related-tests` fuera del inicio del cuerpo NO se excluye.
// Costuras de mandato: `reviewer.md` (tres reglas de contenido con su hallazgo
// literal y la regla del marcador del head), `creator.md` y `CLAUDE.loop.md`
// (ejecutar antes de (c) y en cada turno que empuja, antes del cierre); y de
// AP-154: `diff-incompleto` en `reviewer.md`, `creator.md`, `protocol.md` y
// `CLAUDE.loop.md`.
// Casos de AP-158 (central#448: herencia por diff inerte), con repos git reales
// en temporales y etiquetas (h-*) propias; la letra es la del ruling:
//  (h-a) diff `S..HEAD` solo de `.md` ⇒ republica sin ejecutar, «heredado de»;
//  (h-b) toca un test (también borrado) ⇒ no hereda; (h-c) toca un `.ts`
//        importado por un test ⇒ no; (h-d) solo un `.json` importado por un
//        test ⇒ no; (h-e) `package.json` (y el resto de configuración de los
//        tests, en cualquier nivel) ⇒ no; (h-f) fichero leído por ruta por un
//        test (AP-157) ⇒ no; (h-g) `S` no ancestro ⇒ no; (h-h) hereda `rojo`
//        como `rojo` y `tiempo-agotado` con su sufijo; (h-i) `--solo-heredar`
//        sin herencia ⇒ 0 ejecuciones, 0 publicaciones, salida 0; (h-j) sin
//        flag y sin herencia ⇒ ejecuta como antes; (h-k) marcador ya del head
//        ⇒ no hereda; un `.ts` que ningún test alcanza ⇒ inerte.
// Costura del post-step «Marcador related-tests heredado por estado (AP-158)»
// de `claude-code.yml`, ejecutado con el cargador compartido: (pc-a) head
// cambiado sin marcador ⇒ invoca con `--solo-heredar`, y el step va antes de
// los convocantes del Reviewer; (pc-b) marcador del head ⇒ no invoca; (pc-c)
// sin config ⇒ no invoca; (pc-d) fallo del script ⇒ aviso y sigue.
// AP-165 (central#492). Costura del step «Marcador related-tests heredado antes
// de revisar (AP-165)» del job `review` de `reviewer.yml`, ejecutado: (rv-a) va
// tras el graft y antes de «Run Reviewer», fail-open, token del job; marcador de
// otro SHA o ausente ⇒ invoca `--solo-heredar` con la base del PR; (rv-b)
// marcador del head ⇒ no invoca; (rv-c) sin config ⇒ no invoca; (rv-d) fallo del
// script ⇒ aviso y sigue. Costura textual: en `reviewer.md`, `creator.md`,
// `protocol.md` y `CLAUDE.loop.md` no sobrevive ninguna de las frases que ataban
// el LGTM a tener marcador del head (una expresión por ancla), y `reviewer.md`
// lleva la línea informativa «decide el CI».
// Cuelga del piggyback de `check-embedded-js.mjs` como sus hermanos.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cargarStep } from './lib/github-script.mjs';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import yaml from 'js-yaml';

const RT = await import(pathToFileURL('vendored/scripts/related-tests.mjs').href);
let casos = 0;
const fallos = [];
const ok = (cond, nombre) => { casos++; if (!cond) fallos.push(nombre); };
const igual = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const tmps = [];
function fixture(ficheros) {
  const d = mkdtempSync(join(tmpdir(), 'related-tests-'));
  tmps.push(d);
  for (const [ruta, txt] of Object.entries(ficheros)) {
    mkdirSync(dirname(join(d, ruta)), { recursive: true });
    writeFileSync(join(d, ruta), txt);
  }
  return d;
}
const espia = () => {
  const llamadas = [];
  const exec = async (cmd, cwd) => { llamadas.push({ cmd, cwd }); return { code: 0, salida: '', agotado: false }; };
  return { llamadas, exec };
};
const CONF = (pkgs) => JSON.stringify(pkgs.map((dir) => ({ dir, runner: 'npx vitest run', tests: 'src/**/*.test.{ts,tsx}' })));

// (a) reparto por paquete, rutas relativas al paquete.
{
  const rep = RT.repartir(['packages/app/src/x.ts', 'packages/engine/src/y.ts', 'docs/z.md', 'packages/app-legacy/src/w.ts'],
    [{ dir: 'packages/app' }, { dir: 'packages/engine/' }]);
  ok(igual(rep.map((p) => p.cambiados), [['src/x.ts'], ['src/y.ts']]), '(a) reparto por paquete (sin colar `app-legacy` en `app`)');
}

// (a)+(b) de punta a punta: dos paquetes, solo uno con cambiados.
{
  const d = fixture({
    '.claude/related-tests.json': CONF(['packages/app', 'packages/engine']),
    'packages/app/src/a.ts': 'export const a = 1;\n',
    'packages/app/src/a.test.ts': "import { a } from './a';\n",
    'packages/engine/src/e.ts': 'export const e = 1;\n',
    'packages/engine/src/e.test.ts': "import { e } from './e';\n",
  });
  const { llamadas, exec } = espia();
  const r = await RT.relatedTests({ cwd: d, cambiados: ['packages/app/src/a.ts'], exec });
  ok(llamadas.length === 1 && llamadas[0].cwd.endsWith('packages/app') && llamadas[0].cmd === "npx vitest run 'src/a.test.ts'", '(a) el runner del paquete recibe sus tests en rutas relativas');
  ok(r.paquetes.find((p) => p.dir === 'packages/engine')?.omitido === true && !llamadas.some((l) => l.cwd.endsWith('engine')), '(b) paquete sin cambiados no se ejecuta');
  ok(r.resultado === 'verde' && r.ejecutados === 1 && r.declarados === 0, '(a) verde con 1 ejecutado');
  const rojo = await RT.relatedTests({ cwd: d, cambiados: ['packages/app/src/a.ts'],
    exec: async () => ({ code: 1, salida: ' FAIL  src/a.test.ts > a\n', agotado: false }) });
  ok(rojo.resultado === 'rojo' && igual(rojo.rojos, ['packages/app/src/a.test.ts']), '(a) rojo con el fichero que falla, en ruta del repo');
}

// (c) sin config: sin-config, sin ejecutar.
{
  const d = fixture({ 'packages/app/src/a.test.ts': '' });
  const { llamadas, exec } = espia();
  const r = await RT.relatedTests({ cwd: d, cambiados: ['packages/app/src/a.test.ts'], exec });
  ok(r.resultado === 'sin-config' && llamadas.length === 0, '(c) sin-config sin ejecutar nada');
}

// (d) marcador.
{
  const sha = 'a'.repeat(40);
  const m = RT.marcador({ sha, resultado: 'verde', ejecutados: 3, declarados: 0 });
  ok(m === `<!-- related-tests: ${sha} verde ejecutados=3 declarados=0 -->` && RT.MARCA_RE.test(m), '(d) forma del marcador');
  const mt = RT.marcador({ sha, resultado: 'verde', ejecutados: 63, declarados: 5, tope: true });
  ok(RT.MARCA_RE.exec(mt)?.[5] === ' tope-superado-por-diff', '(d) la nota del tope va al final del marcador');
  const b = RT.cuerpo(sha, { resultado: 'verde', paquetes: [], ejecutados: 0, declarados: 0, tope: false, rojos: [] });
  ok(RT.isRelatedTests(b) && b.split('\n')[0] === RT.marcador({ sha, resultado: 'verde', ejecutados: 0, declarados: 0 }), '(d) el cuerpo empieza por el marcador');
  ok(!RT.MARCA_RE.test(`texto ${m}`), '(d) una cita en prosa no es marcador');
  // Cuerpo acotado: dos paquetes con 2000 declarados de ruta larga caben en el comentario.
  const largo = (i) => `src/features/modulo-con-nombre-largo/${String(i).padStart(4, '0')}/componente.test.tsx`;
  const pk = (dir) => ({ dir, hechos: [], ejecutar: [], declarar: Array.from({ length: 2000 }, (_, i) => largo(i)), delDiff: [] });
  const grande = RT.cuerpo(sha, { resultado: 'verde', paquetes: [pk('packages/app'), pk('packages/engine')], ejecutados: 0, declarados: 4000, tope: false, rojos: [] });
  ok(grande.length <= 60000 && RT.MARCA_RE.test(grande.split('\n')[0]) && /… y \d+ más/.test(grande), '(d) el cuerpo entero se recorta por debajo del límite del comentario');
}

// (e) grafo transitivo.
{
  const fich = { 'src/a.ts': 'export const a=1;', 'src/b.ts': "import { a } from './a.js';\nexport const b=a;",
    'src/b.test.ts': "import { b } from './b';", 'src/a.test.ts': "const m = await import('./a');", 'src/c.test.ts': "export * from './c';", 'src/c.ts': '' };
  const ficheros = Object.keys(fich).sort();
  const inv = RT.grafoInverso(ficheros, (f) => fich[f], []);
  const sel = RT.seleccionar({ cambiados: ['src/a.ts'], ficheros, esTest: (f) => /\.test\.ts$/.test(f), inv });
  ok(igual(sel.ejecutar, ['src/a.test.ts', 'src/b.test.ts']) && sel.declarar.length === 0, '(e) a.ts cambiado selecciona a.test.ts (directo) y b.test.ts (transitivo)');
}

// (e2) borrado: el test que aún importa la ruta vieja sale como directo.
{
  const d = fixture({
    '.claude/related-tests.json': CONF(['packages/app']),
    'packages/app/src/y.test.ts': "import { x } from './lib/x';\n",
    'packages/app/src/z.test.ts': 'export const z = 1;\n',
  });
  const { llamadas, exec } = espia();
  const r = await RT.relatedTests({ cwd: d, cambiados: ['packages/app/src/lib/x.ts'], exec });
  ok(llamadas.length === 1 && llamadas[0].cmd === "npx vitest run 'src/y.test.ts'" && r.ejecutados === 1, '(e2) un borrado selecciona a quien aún lo importa');
}

// (f)/(f2)/(f3) tope.
{
  const esTest = (f) => f.endsWith('.test.ts');
  const n = (i) => String(i).padStart(3, '0');
  // (f) 61 transitivos: a ← m ← t000..t060; más 1 test del diff y 3 directos.
  {
    const ficheros = ['a.ts', 'm.ts', 'd.test.ts', 'x0.test.ts', 'x1.test.ts', 'x2.test.ts'];
    const inv = new Map([['a.ts', new Set(['m.ts', 'x0.test.ts', 'x1.test.ts', 'x2.test.ts'])], ['m.ts', new Set()]]);
    for (let i = 0; i < 61; i++) { ficheros.push(`t${n(i)}.test.ts`); inv.get('m.ts').add(`t${n(i)}.test.ts`); }
    const sel = RT.seleccionar({ cambiados: ['a.ts', 'd.test.ts'], ficheros, esTest, inv });
    ok(sel.ejecutar.length === 60 && sel.ejecutar[0] === 'd.test.ts' && igual(sel.ejecutar.slice(1, 4), ['x0.test.ts', 'x1.test.ts', 'x2.test.ts'])
      && sel.ejecutar[4] === 't000.test.ts' && sel.ejecutar[59] === 't055.test.ts', '(f) (i), luego directos y transitivos por ruta hasta 60');
    ok(sel.declarar.length === 5 && sel.declarar[0] === 't056.test.ts' && !sel.tope, '(f) el resto se declara');
  }
  // (f2) 63 del diff.
  {
    const diff = Array.from({ length: 63 }, (_, i) => `d${n(i)}.test.ts`);
    const ficheros = [...diff, 'a.ts', 'z.test.ts'];
    const inv = new Map([['a.ts', new Set(['z.test.ts'])]]);
    const sel = RT.seleccionar({ cambiados: [...diff, 'a.ts'], ficheros, esTest, inv });
    ok(sel.ejecutar.length === 63 && igual(sel.declarar, ['z.test.ts']) && sel.tope === true, '(f2) (i) > 60 se ejecuta entero, (ii) declarado, tope-superado-por-diff');
  }
  // (f3) 2 del diff y 70 directos (insertados en orden inverso: el orden es por ruta).
  {
    const directos = Array.from({ length: 70 }, (_, i) => `p${n(69 - i)}.test.ts`);
    const ficheros = ['a.ts', 'd0.test.ts', 'd1.test.ts', ...directos];
    const inv = new Map([['a.ts', new Set(directos)]]);
    const sel = RT.seleccionar({ cambiados: ['a.ts', 'd1.test.ts', 'd0.test.ts'], ficheros, esTest, inv });
    ok(sel.ejecutar.length === 60 && igual(sel.ejecutar.slice(0, 3), ['d0.test.ts', 'd1.test.ts', 'p000.test.ts']) && sel.ejecutar[59] === 'p057.test.ts'
      && sel.declarar.length === 12 && sel.declarar[0] === 'p058.test.ts', '(f3) los 2 del diff y los 58 primeros directos por ruta');
  }
}

// (g) alias de tsconfig paths (con comentarios en el tsconfig, como los reales).
{
  const d = fixture({
    'tsconfig.json': '{\n  // alias\n  "compilerOptions": { "baseUrl": ".", "paths": { "@/*": ["src/*"], "@lib": ["src/lib/index.ts"] } },\n}\n',
    'src/core/x.ts': 'export const x = 1;', 'src/lib/index.ts': 'export {};',
  });
  const al = RT.aliases(d);
  const existe = new Set(['src/core/x.ts', 'src/lib/index.ts']);
  ok(RT.resolver('src/ui/v.test.ts', '@/core/x', existe, al) === 'src/core/x.ts' && RT.resolver('src/ui/v.test.ts', '@lib', existe, al) === 'src/lib/index.ts'
    && RT.resolver('src/ui/v.test.ts', 'react', existe, al) === null, '(g) alias `@/*` y exacto resueltos; paquete externo ignorado');
}

// (h) timeout con subproceso real: el runner duerme más que el plazo.
{
  const d = fixture({
    '.claude/related-tests.json': JSON.stringify([{ dir: '.', runner: `node -e "setTimeout(()=>{},30000)"`, tests: '**/*.test.ts' }]),
    'a.test.ts': '',
  });
  const t0 = Date.now();
  const r = await RT.relatedTests({ cwd: d, cambiados: ['a.test.ts'], timeoutMs: 400 });
  ok(r.resultado === 'tiempo-agotado' && r.ejecutados === 0 && r.declarados === 1 && Date.now() - t0 < 10000, '(h) timeout ⇒ tiempo-agotado, lo no ejecutado se declara');
}

// (i) PATCH del mismo comentario en la segunda ejecución.
{
  const comentarios = [{ id: 1, body: 'tracking' }];
  const llamadas = [];
  const api = async (m, ruta, datos) => {
    llamadas.push(m);
    if (m === 'GET') return comentarios.map((c) => ({ ...c }));
    if (m === 'POST') { const c = { id: comentarios.length + 1, body: datos.body }; comentarios.push(c); return c; }
    if (m === 'PATCH') { comentarios.find((c) => ruta.endsWith(`/${c.id}`)).body = datos.body; return {}; }
  };
  const b1 = RT.cuerpo('1'.repeat(40), { resultado: 'verde', paquetes: [], ejecutados: 0, declarados: 0, tope: false, rojos: [] });
  const b2 = RT.cuerpo('2'.repeat(40), { resultado: 'rojo', paquetes: [], ejecutados: 1, declarados: 0, tope: false, rojos: ['x.test.ts'] });
  const p1 = await RT.publicar({ pr: 7, body: b1, api });
  const p2 = await RT.publicar({ pr: 7, body: b2, api });
  ok(p1.metodo === 'POST' && p2.metodo === 'PATCH' && p2.id === p1.id && comentarios.length === 2 && comentarios[1].body === b2, '(i) segunda ejecución ⇒ PATCH del mismo id, no POST');
}

// ── AP-154. Reloj simulado: cada lote cuesta `coste(cmd, cwd)` ms; si pasa del
// plazo, el reloj avanza el plazo y el lote se agota (como el SIGKILL real).
const simulado = (coste) => {
  let t = 0;
  const llamadas = [];
  const exec = async (cmd, cwd, plazo) => {
    llamadas.push({ cmd, cwd, plazo });
    if (plazo <= 0) return { code: null, salida: '', agotado: true };
    const c = coste(cmd, cwd);
    if (c > plazo) { t += plazo; return { code: null, salida: '', agotado: true }; }
    t += c;
    return { code: 0, salida: '', agotado: false };
  };
  return { llamadas, exec, reloj: () => t };
};
const DOS = {
  '.claude/related-tests.json': CONF(['packages/app', 'packages/engine']),
  'packages/app/src/a.ts': 'export const a = 1;\n',
  'packages/app/src/a.test.ts': "import { a } from './a';\n",
  'packages/app/src/b.test.ts': "import { a } from './a';\n",
  'packages/engine/src/e.ts': 'export const e = 1;\n',
  'packages/engine/src/e.test.ts': "import { e } from './e';\n",
  'packages/engine/src/f.test.ts': "import { e } from './e';\n",
};
const DOS_CAMBIADOS = ['packages/app/src/a.ts', 'packages/app/src/a.test.ts', 'packages/engine/src/e.ts', 'packages/engine/src/e.test.ts'];
const hechos = (r, dir) => r.paquetes.find((p) => p.dir === dir)?.hechos;

// (p-a) el primero tarda más que el plazo entero en su resto.
{
  const d = fixture(DOS);
  const { llamadas, exec, reloj } = simulado((cmd) => (cmd.includes('b.test.ts') ? 10_000 : 100));
  const r = await RT.relatedTests({ cwd: d, cambiados: DOS_CAMBIADOS, timeoutMs: 1000, exec, reloj });
  ok(igual(llamadas.slice(0, 2).map((l) => l.cmd), ["npx vitest run 'src/a.test.ts'", "npx vitest run 'src/e.test.ts'"]), '(p-a) primera pasada: los tests del diff de los dos paquetes, en el orden de la config');
  ok(igual(hechos(r, 'packages/app'), ['src/a.test.ts']) && igual(hechos(r, 'packages/engine'), ['src/e.test.ts', 'src/f.test.ts']), '(p-a) los dos tests del diff ejecutados; el segundo paquete usa su parte del plazo');
  const m = RT.marcador({ sha: 'a'.repeat(40), ...r });
  ok(r.resultado === 'tiempo-agotado' && r.diffIncompleto === false && !m.includes('diff-incompleto') && r.declarados === 1, '(p-a) `tiempo-agotado` sin `diff-incompleto`');
}

// (p-b) la primera pasada sola agota el plazo.
{
  const d = fixture(DOS);
  const { exec, reloj } = simulado((cmd) => (cmd.includes('a.test.ts') ? 5000 : 100));
  const r = await RT.relatedTests({ cwd: d, cambiados: DOS_CAMBIADOS, timeoutMs: 1000, exec, reloj });
  const m = RT.marcador({ sha: 'a'.repeat(40), ...r });
  ok(r.resultado === 'tiempo-agotado' && r.diffIncompleto === true && igual(hechos(r, 'packages/engine'), [])
    && m.endsWith(' tiempo-agotado ejecutados=0 declarados=4 diff-incompleto -->') && RT.MARCA_RE.exec(m)?.[6] === ' diff-incompleto', '(p-b) primera pasada agotada ⇒ `tiempo-agotado diff-incompleto`');
  ok(RT.cuerpo('a'.repeat(40), r).includes('Quedaron tests del diff sin ejecutar'), '(p-b) el cuerpo lo dice en prosa');
}

// (p-c) reparto: el primero termina pronto y el segundo recibe lo sobrante.
{
  const d = fixture(DOS);
  const { llamadas, exec, reloj } = simulado(() => 1);
  const r = await RT.relatedTests({ cwd: d, cambiados: DOS_CAMBIADOS, timeoutMs: 1000, exec, reloj });
  const plazo = (t) => llamadas.find((l) => l.cmd.endsWith(`'src/${t}'`))?.plazo;
  // Tras la primera pasada (2 ms) quedan 998: el app recibe la mitad (499) y gasta 1;
  // el engine recibe todo lo que queda (997), no la otra mitad.
  ok(r.resultado === 'verde' && plazo('a.test.ts') === 1000 && plazo('e.test.ts') === 999 && plazo('b.test.ts') === 499 && plazo('f.test.ts') === 997,
    '(p-c) segunda pasada a partes iguales; lo que el primero no gasta pasa al siguiente');
}

// (p-d)/(p-e) prioridad.
{
  const d = fixture({
    '.claude/related-tests.json': JSON.stringify([{ dir: '.', runner: 'npx vitest run', tests: 'src/**/*.test.ts', prioridad: ['src/golden/**'] }]),
    'src/a.ts': 'export const a = 1;\n',
    'src/a.test.ts': "import { a } from './a';\n",
    'src/z.test.ts': "import { a } from './a';\n",
    'src/m.ts': "import { a } from './a';\nexport const m = a;\n",
    'src/golden/g.test.ts': "import { m } from '../m';\n",
    'src/golden/h.test.ts': 'export const h = 1;\n',
  });
  const { llamadas, exec } = espia();
  const r = await RT.relatedTests({ cwd: d, cambiados: ['src/a.ts', 'src/a.test.ts'], exec });
  ok(igual(llamadas.map((l) => l.cmd), ["npx vitest run 'src/a.test.ts'", "npx vitest run 'src/golden/g.test.ts' 'src/z.test.ts'"]), '(p-d) diff primero; el transitivo prioritario antes que el directo que no casa');
  ok(!llamadas.some((l) => l.cmd.includes('h.test.ts')) && r.ejecutados === 3, '(p-e) `prioridad` no añade un test que casa el glob pero el grafo no seleccionó');
  // Frente al tope: el prioritario entra antes del corte, el directo se declara.
  const inv = new Map([['a.ts', new Set(['z.test.ts', 'm.ts'])], ['m.ts', new Set(['golden/g.test.ts'])]]);
  const sel = RT.seleccionar({ cambiados: ['a.ts', 'a.test.ts'], ficheros: ['a.ts', 'a.test.ts', 'm.ts', 'z.test.ts', 'golden/g.test.ts'],
    esTest: (f) => f.endsWith('.test.ts'), inv, tope: 2, prioritario: (f) => f.startsWith('golden/') });
  ok(igual(sel.ejecutar, ['a.test.ts', 'golden/g.test.ts']) && igual(sel.declarar, ['z.test.ts']), '(p-d) la prioridad reordena antes del corte del tope');
}

// (p-f) regresión: un paquete sin `prioridad` ⇒ el orden y el marcador de antes.
{
  const fich = { '.claude/related-tests.json': CONF(['.']), 'src/a.ts': 'export const a = 1;\n', 'src/m.ts': "import { a } from './a';\n", 'src/d.test.ts': '' };
  for (let i = 0; i < 30; i++) fich[`src/x${String(i).padStart(2, '0')}.test.ts`] = i % 2 ? "import { a } from './a';\n" : "import { m } from './m';\n";
  const d = fixture(fich);
  const { llamadas, exec } = espia();
  const r = await RT.relatedTests({ cwd: d, cambiados: ['src/a.ts', 'src/d.test.ts'], exec });
  const orden = llamadas.flatMap((l) => [...l.cmd.matchAll(/'([^']+)'/g)].map((m) => m[1]));
  const impares = Array.from({ length: 15 }, (_, i) => `src/x${String(2 * i + 1).padStart(2, '0')}.test.ts`);
  const pares = Array.from({ length: 15 }, (_, i) => `src/x${String(2 * i).padStart(2, '0')}.test.ts`);
  ok(igual(orden, ['src/d.test.ts', ...impares, ...pares]) && RT.marcador({ sha: 'f'.repeat(40), ...r }) === `<!-- related-tests: ${'f'.repeat(40)} verde ejecutados=31 declarados=0 -->`,
    '(p-f) sin `prioridad`: diff, directos y transitivos por ruta; marcador sin sufijos');
  const { exec: ex2, reloj } = simulado((cmd) => (cmd.includes('x00') ? 5000 : 1));
  const r2 = await RT.relatedTests({ cwd: d, cambiados: ['src/a.ts', 'src/d.test.ts'], timeoutMs: 1000, exec: ex2, reloj });
  ok(RT.marcador({ sha: 'f'.repeat(40), ...r2 }) === `<!-- related-tests: ${'f'.repeat(40)} tiempo-agotado ejecutados=1 declarados=30 -->`, '(p-f) un paquete agotado tras el diff: el marcador de antes');
}

// (p-g) MARCA_RE y marcador() con y sin cada sufijo.
{
  const sha = 'c'.repeat(40);
  for (const tope of [false, true]) for (const diffIncompleto of [false, true]) {
    const m = RT.marcador({ sha, resultado: 'tiempo-agotado', ejecutados: 1, declarados: 2, tope, diffIncompleto });
    const g = RT.MARCA_RE.exec(m);
    ok(!!g && (g[5] === ' tope-superado-por-diff') === tope && (g[6] === ' diff-incompleto') === diffIncompleto, `(p-g) marcador tope=${tope} diff-incompleto=${diffIncompleto}`);
  }
  ok(!RT.MARCA_RE.test(`<!-- related-tests: ${sha} tiempo-agotado ejecutados=1 declarados=2 diff-incompleto tope-superado-por-diff -->`), '(p-g) los sufijos en otro orden no casan');
}

// (p-h) `prioridad` mal formada ⇒ error de configuración.
for (const prioridad of ['src/**', [''], [1], {}]) {
  const d = fixture({ '.claude/related-tests.json': JSON.stringify([{ dir: '.', runner: 'x', tests: '**/*.test.ts', prioridad }]), 'a.test.ts': '' });
  const { llamadas, exec } = espia();
  let error = null;
  try { await RT.relatedTests({ cwd: d, cambiados: ['a.test.ts'], exec }); } catch (e) { error = e; }
  ok(/`prioridad` de `\.` no es un array de globs/.test(error?.message ?? '') && llamadas.length === 0, `(p-h) prioridad ${JSON.stringify(prioridad)} ⇒ error de configuración`);
}

// ── AP-157. Aristas (ruta) y (lista).
const APP = { dir: 'packages/app', runner: 'npx vitest run', tests: 'src/**/*.test.{ts,tsx}' };
const ENG = { dir: 'packages/engine', runner: 'npx vitest run', tests: 'src/**/*.test.{ts,tsx}' };
const rt = async (ficheros, cambiados, config = [APP, ENG]) => {
  const d = fixture({ '.claude/related-tests.json': JSON.stringify(config), ...ficheros });
  const { llamadas, exec } = espia();
  const r = await RT.relatedTests({ cwd: d, cambiados, exec });
  const corridos = llamadas.flatMap((l) => [...l.cmd.matchAll(/'([^']+)'/g)].map((m) => `${l.cwd.slice(d.length + 1) || '.'}/${m[1]}`));
  return { r, corridos, pk: (dir) => r.paquetes.find((p) => p.dir === dir) };
};
const PAGE = 'packages/app/src/app/page.tsx';
const BASE_APP = { [PAGE]: 'export default 1;\n', 'packages/app/src/otro.test.ts': 'export {};\n' };

// (r-a) resolve(__dirname, '../page.tsx') desde el directorio del test.
{
  const { r, corridos, pk } = await rt({ ...BASE_APP, 'packages/app/src/app/guard/a33.test.ts': "import { readFileSync } from 'node:fs';\nconst src = readFileSync(resolve(__dirname, '../page.tsx'), 'utf8');\n" }, [PAGE]);
  ok(igual(corridos, ['packages/app/src/app/guard/a33.test.ts']) && igual(pk('packages/app').via, { 'src/app/guard/a33.test.ts': 'ruta' }) && r.ejecutados === 1, '(r-a) test que lee por ruta un fichero del diff ⇒ seleccionado como directo (ruta)');
}
// (r-b) new URL con import.meta.url; sin import.meta.url no crea arista.
{
  const { corridos } = await rt({ 'packages/app/src/x.css': 'a{}', 'packages/app/src/css.test.ts': "const u = new URL('./x.css', import.meta.url);\n",
    'packages/app/src/web.test.ts': "const u = new URL('./x.css', 'https://example.com/');\n" }, ['packages/app/src/x.css']);
  ok(igual(corridos, ['packages/app/src/css.test.ts']), '(r-b) `new URL(…, import.meta.url)` ⇒ seleccionado (y sin `import.meta.url`, no)');
}
// (r-c) literal que no resuelve ⇒ ignorado sin error; (r-d) literal en un no-test ⇒ sin arista.
{
  const { r, corridos } = await rt({ ...BASE_APP, 'packages/app/src/c.test.ts': "readFileSync(resolve(__dirname, '../../no/existe.tsx'));\nreadFileSync(`${x}/page.tsx`);\n",
    'packages/engine/src/lector.ts': "export const s = readFileSync(resolve(__dirname, '../../app/src/app/page.tsx'));\n" }, [PAGE]);
  ok(r.resultado === 'verde' && corridos.length === 0, '(r-c) literal que no resuelve (o con interpolación) ⇒ ignorado, sin error');
  ok(r.paquetes.find((p) => p.dir === 'packages/engine')?.omitido === true, '(r-d) literal en un fichero que no es test ⇒ no crea arista (su paquete sigue omitido)');
  ok(RT.aristasRuta({ dir: 'packages/engine', tests: ['src/lector.ts'], leer: () => "readFileSync('../../app/src/app/page.tsx')", existe: () => false, cambiadosRepo: new Set([PAGE]) }).size === 1,
    '(r-d) control: el mismo literal sí crea arista si el fichero se escanea como test');
}
// (r-e) test de engine lee un cambiado de app; engine sin cambios ⇒ no se omite.
{
  const { corridos, pk } = await rt({ ...BASE_APP, 'packages/engine/src/e.ts': '', 'packages/engine/src/cruce.test.ts': "readFileSync(join(__dirname, '../../app/src/app/page.tsx'));\n" }, [PAGE]);
  ok(pk('packages/engine').omitido !== true && igual(corridos, ['packages/engine/src/cruce.test.ts']), '(r-e) paquete sin cambios propios con un test que lee un cambiado de otro ⇒ no se omite');
}
// (r-f) fichero leído por ruta que el diff borra.
{
  const { corridos } = await rt({ 'packages/app/src/borra.test.ts': "readFileSync(resolve(__dirname, './viejo.json'));\n" }, ['packages/app/src/viejo.json']);
  ok(igual(corridos, ['packages/app/src/borra.test.ts']), '(r-f) fichero leído por ruta que el diff borra ⇒ seleccionado');
}
// (r-g)/(r-r)/(r-s) listas.
{
  const LISTA = { ...APP, listas: [{ json: 'packages/app/vitest.shared-pool.json', tests: ['packages/app/src/pool.test.ts'] }] };
  const fich = { 'packages/app/vitest.shared-pool.json': JSON.stringify({ ficheros: ['src/mc/a.test.ts'], repo: ['packages/app/src/mc/b.ts'] }),
    'packages/app/src/pool.test.ts': 'export {};\n', 'packages/app/src/mc/a.test.ts': '', 'packages/app/src/mc/b.ts': '', 'packages/app/src/ajeno.ts': '' };
  const json = await rt(fich, ['packages/app/vitest.shared-pool.json'], [LISTA]);
  ok(igual(json.corridos, ['packages/app/src/pool.test.ts']) && igual(json.pk('packages/app').via, { 'src/pool.test.ts': 'lista' }), '(r-g) diff toca el JSON ⇒ tests de la lista seleccionados (lista)');
  const listado = await rt(fich, ['packages/app/src/mc/a.test.ts'], [LISTA]);
  ok(igual(listado.corridos, ['packages/app/src/mc/a.test.ts', 'packages/app/src/pool.test.ts']), '(r-g) diff toca un fichero listado ⇒ seleccionados');
  const ajeno = await rt(fich, ['packages/app/src/ajeno.ts'], [LISTA]);
  ok(ajeno.corridos.length === 0, '(r-g) diff ajeno a la lista ⇒ no');
  ok(igual(listado.pk('packages/app').via, { 'src/pool.test.ts': 'lista' }), '(r-r) cadena del JSON que solo resuelve contra la raíz del paquete ⇒ seleccionados');
  const repo = await rt(fich, ['packages/app/src/mc/b.ts'], [LISTA]);
  ok(igual(repo.corridos, ['packages/app/src/pool.test.ts']), '(r-s) cadena del JSON que solo resuelve contra la raíz del repo ⇒ seleccionados');
}
// (r-o) JSON fuera del paquete; paquete sin cambios propios.
{
  const LISTA = { ...APP, listas: [{ json: 'config/pool.json', tests: ['packages/app/src/pool.test.ts'] }] };
  const { corridos, pk } = await rt({ 'config/pool.json': '[]', 'packages/app/src/pool.test.ts': '' }, ['config/pool.json'], [LISTA, ENG]);
  ok(pk('packages/app').omitido !== true && igual(corridos, ['packages/app/src/pool.test.ts']), '(r-o) JSON de `listas` fuera del paquete cambia ⇒ el paquete no se omite');
}
// (r-h)/(r-p)/(r-q) listas mal formadas ⇒ error de configuración, sin ejecutar.
for (const [caso, listas, re] of [
  ['(r-h) no es array', { json: 'a.json', tests: [] }, /`listas` de `packages\/app` no es un array/],
  ['(r-h) sin `json`', [{ tests: ['packages/app/src/a.test.ts'] }], /`listas` de `packages\/app` no es un array/],
  ['(r-h) `tests` vacío', [{ json: 'a.json', tests: [] }], /`listas` de `packages\/app` no es un array/],
  ['(r-h) `tests` con no-cadena', [{ json: 'a.json', tests: [1] }], /`listas` de `packages\/app` no es un array/],
  ['(r-p) test fuera del `dir`', [{ json: 'a.json', tests: ['packages/engine/src/e.test.ts'] }], /fuera del `dir` del paquete/],
  ['(r-p) test con `..`', [{ json: 'a.json', tests: ['packages/app/../engine/src/e.test.ts'] }], /fuera del `dir` del paquete/],
  ['(r-q) test que no casa el glob', [{ json: 'a.json', tests: ['packages/app/scripts/x.test.ts'] }], /no casa su glob `tests`/],
]) {
  const d = fixture({ '.claude/related-tests.json': JSON.stringify([{ ...APP, listas }]), 'packages/app/src/a.test.ts': '' });
  const { llamadas, exec } = espia();
  let error = null;
  try { await RT.relatedTests({ cwd: d, cambiados: ['packages/app/src/a.test.ts'], exec }); } catch (e) { error = e; }
  ok(re.test(error?.message ?? '') && llamadas.length === 0, `${caso} ⇒ error de configuración`);
}
// (r-i) regresión: sin aristas nuevas, la selección de antes.
{
  const fich = { 'src/a.ts': 'export const a = 1;\n', 'src/m.ts': "import { a } from './a';\n", 'src/d.test.ts': "readFileSync(resolve(__dirname, './m.ts'));\n" };
  for (let i = 0; i < 6; i++) fich[`src/x${i}.test.ts`] = i % 2 ? "import { a } from './a';\n" : "import { m } from './m';\n";
  const { r, corridos } = await rt(fich, ['src/a.ts', 'src/d.test.ts'], [{ dir: '.', runner: 'npx vitest run', tests: 'src/**/*.test.ts' }]);
  ok(igual(corridos, ['./src/d.test.ts', './src/x1.test.ts', './src/x3.test.ts', './src/x5.test.ts', './src/x0.test.ts', './src/x2.test.ts', './src/x4.test.ts'])
    && igual(r.paquetes[0].via, {}), '(r-i) sin aristas nuevas en el diff ⇒ selección idéntica (un literal hacia un no-cambiado no cuenta)');
}
// (r-j) aristas por encima del tope ⇒ declarados, `tope` como hoy.
{
  const fich = { ...BASE_APP };
  for (let i = 0; i < 62; i++) fich[`packages/app/src/g/t${String(i).padStart(2, '0')}.test.ts`] = "readFileSync(resolve(__dirname, '../app/page.tsx'));\n";
  const { r, pk } = await rt(fich, [PAGE]);
  ok(pk('packages/app').ejecutar.length === 60 && igual(pk('packages/app').declarar, ['src/g/t60.test.ts', 'src/g/t61.test.ts']) && r.declarados === 2 && r.tope === false, '(r-j) aristas por encima del tope ⇒ declaradas, sin `tope-superado-por-diff`');
  const b = RT.cuerpo('d'.repeat(40), r);
  const decl = b.slice(b.indexOf('declarados (los cubre el CI)'));
  ok(decl.includes('- `packages/app/src/g/t60.test.ts` (ruta)'), '(r-n) el sufijo ` (ruta)` también en «declarados»');
}
// (r-k) varios literales unidos con `/`.
{
  const { corridos } = await rt({ ...BASE_APP, 'packages/app/src/x/v.test.ts': "readFileSync(join(__dirname, '..', 'app', 'page.tsx'), 'utf8');\n" }, [PAGE]);
  ok(igual(corridos, ['packages/app/src/x/v.test.ts']), "(r-k) `join(__dirname, '..', 'app', 'page.tsx')` ⇒ seleccionado");
}
// (r-l)/(r-m) bases de resolución.
{
  const l = await rt({ ...BASE_APP, 'packages/app/src/deep/l.test.ts': "readFileSync('src/app/page.tsx');\n" }, [PAGE]);
  ok(igual(l.corridos, ['packages/app/src/deep/l.test.ts']), '(r-l) literal que solo resuelve contra la raíz del paquete ⇒ seleccionado');
  const m = await rt({ ...BASE_APP, 'packages/app/src/deep/m.test.ts': "readFileSync('packages/app/src/app/page.tsx');\n" }, [PAGE]);
  ok(igual(m.corridos, ['packages/app/src/deep/m.test.ts']), '(r-m) literal que solo resuelve contra la raíz del repo ⇒ seleccionado');
  // Orden: si el literal resuelve antes contra el directorio del test a un fichero no cambiado, manda ese.
  const o = await rt({ ...BASE_APP, 'packages/app/src/deep/src/app/page.tsx': '', 'packages/app/src/deep/o.test.ts': "readFileSync('src/app/page.tsx');\n" }, [PAGE]);
  ok(o.corridos.length === 0, '(r-l) orden de bases: el directorio del test va antes que la raíz del paquete');
}
// (r-n) sufijos en cuerpo(): import directo sin sufijo aunque también lea por ruta.
{
  const LISTA = { ...APP, listas: [{ json: 'packages/app/pool.json', tests: ['packages/app/src/pool.test.ts'] }] };
  const { r } = await rt({ ...BASE_APP, 'packages/app/pool.json': JSON.stringify(['src/app/page.tsx']), 'packages/app/src/pool.test.ts': '',
    'packages/app/src/ruta.test.ts': "readFileSync(resolve(__dirname, './app/page.tsx'));\n",
    'packages/app/src/imp.test.ts': "import p from './app/page';\nreadFileSync(resolve(__dirname, './app/page.tsx'));\n" }, [PAGE], [LISTA]);
  const b = RT.cuerpo('e'.repeat(40), r);
  ok(b.includes('- `packages/app/src/ruta.test.ts` (ruta)') && b.includes('- `packages/app/src/pool.test.ts` (lista)')
    && /- `packages\/app\/src\/imp\.test\.ts`\n/.test(b) && RT.MARCA_RE.test(b.split('\n')[0]), '(r-n) `cuerpo()` pinta ` (ruta)` y ` (lista)`, y nada tras los de imports');
}

// (j)/(k)/(l) costuras del motor: el predicado de claude-code.yml, ejecutado.
{
  const wf = yaml.load(readFileSync('.github/workflows/claude-code.yml', 'utf8'));
  const scripts = Object.values(wf.jobs).flatMap((j) => j.steps ?? []).map((s) => ({ name: s.name, src: s.with?.script ?? '' }));
  const PRED = /const isRelatedTests = \(body\) => String\(body \?\? ''\)\.trimStart\(\)\.startsWith\('<!-- related-tests'\);/;
  const cap = scripts.find((s) => s.name === 'Check iteration cap (PR contexts only)');
  const auto = scripts.find((s) => /const last = botComments\[botComments\.length - 1\]/.test(s.src));
  const FILTRO = /c => c\.user\.login === 'claude\[bot\]' && !isRelatedTests\(c\.body\)/;
  ok(!!cap && PRED.test(cap.src) && FILTRO.test(cap.src), 'costura: el recuento del cap usa isRelatedTests');
  ok(!!auto && PRED.test(auto.src) && FILTRO.test(auto.src), 'costura: botComments del Auto-label usa isRelatedTests');
  ok(PRED.exec(cap?.src ?? '')?.[0] === PRED.exec(auto?.src ?? '')?.[0], 'costura: el predicado es el mismo en los dos sitios');
  // El predicado del workflow, ejecutado (no el del script): mismo texto que el de related-tests.mjs.
  const isRT = new Function(`${PRED.exec(cap?.src ?? '')?.[0] ?? 'const isRelatedTests = () => false;'} return isRelatedTests;`)();
  const filtro = (cs) => cs.filter((c) => c.user.login === 'claude[bot]' && !isRT(c.body));
  const bot = (body) => ({ user: { login: 'claude[bot]' }, body });
  const rt = bot(RT.cuerpo('3'.repeat(40), { resultado: 'verde', paquetes: [], ejecutados: 0, declarados: 0, tope: false, rojos: [] }));
  {
    const lista = filtro([bot('review'), bot('tracking @reviewer'), rt]);
    ok(lista[lista.length - 1].body === 'tracking @reviewer', '(j) related-tests posterior al tracking: `last` es el tracking');
  }
  ok(filtro([...Array.from({ length: 8 }, (_, i) => bot(`ronda ${i}`)), rt]).length === 8, '(k) 8 de ronda + 1 related-tests ⇒ el cap cuenta 8');
  ok(filtro([bot(`cita: ${RT.PREFIJO}: … -->`)]).length === 1 && filtro([bot(`\n  ${rt.body}`)]).length === 0, '(l) solo excluye si va al inicio del cuerpo (trimStart)');
}

// Costuras de mandato.
{
  const leer = (p) => readFileSync(p, 'utf8');
  for (const p of ['vendored/docs-agents/reviewer.md']) {
    const t = leer(p);
    ok(t.includes('comportamiento cambiado sin test: `<fichero>`'), `${p}: regla «comportamiento cambiado sin test»`);
    ok(t.includes('test no actualizado: `<test>` asierta `<x>` que el diff cambia'), `${p}: regla «test no actualizado»`);
    ok(/test aflojado: `<test>`/.test(t) && /`skip`, `todo`/.test(t), `${p}: regla «tests aflojados»`);
    ok(t.includes('tests relacionados sin verde en el head (`<resultado>`)') && /marcador `related-tests` del head/.test(t), `${p}: regla del marcador del head`);
  }
  for (const p of ['vendored/docs-agents/creator.md', 'vendored/CLAUDE.loop.md']) {
    const t = leer(p).replace(/\s+/g, ' ');   // CLAUDE.loop.md parte las frases en líneas de 70
    ok(t.includes('node scripts/related-tests.mjs') && /antes de \(c\)/i.test(t) && /cada turno que empuj/i.test(t)
      && /antes del comentario de cierre/i.test(t) && t.includes('600000'), `${p}: related-tests antes de (c) y en cada turno que empuja, con timeout 600000`);
  }
  ok(leer('vendored/CLAUDE.loop.md').replace(/\s+/g, ' ').includes('the single `related-tests` comment is edited in place and does not count toward the cap'), 'CLAUDE.loop.md: frase del cap');
  // AP-154: `diff-incompleto` bloquea; sin él, `tiempo-agotado` no.
  ok(leer('vendored/docs-agents/reviewer.md').includes('(`tiempo-agotado diff-incompleto`): ejecuta los tests del diff')
    && /`tiempo-agotado` del head sin `diff-incompleto` ⇒[^\n]*no bloquea/.test(leer('vendored/docs-agents/reviewer.md')), 'reviewer.md: `diff-incompleto` bloquea y sin él no (AP-154)');
  // AP-154: un marcador anterior (PR en vuelo) se reconoce por la ausencia de la frase que solo escribe el script nuevo.
  ok(leer('vendored/scripts/related-tests.mjs').includes("' Los tests del diff se ejecutaron todos.'")
    && /sin `diff-incompleto` y \*\*sin\*\* la frase «Los tests del diff se ejecutaron todos\.»[^\n]*anterior a AP-154[^\n]*Coteja las listas a mano/.test(leer('vendored/docs-agents/reviewer.md')), 'reviewer.md: marcador `tiempo-agotado` anterior a AP-154 ⇒ cotejo a mano, con la frase literal del script (AP-154)');
  ok(/`tiempo-agotado diff-incompleto`[^\n]*bloquea/.test(leer('vendored/docs-agents/creator.md')), 'creator.md (b′): `diff-incompleto` bloquea (AP-154)');
  ok(leer('vendored/docs-agents/protocol.md').includes('declarados=<m>[ tope-superado-por-diff][ diff-incompleto] -->'), 'protocol.md: fila del marcador con los dos sufijos en orden (AP-154)');
  ok(/`tiempo-agotado` sin el sufijo `diff-incompleto`/.test(leer('vendored/CLAUDE.loop.md').replace(/\s+/g, ' ')), 'CLAUDE.loop.md: gate con `diff-incompleto` (AP-154)');
  // AP-157: la selección incluye las aristas por ruta y por lista.
  for (const p of ['vendored/docs-agents/creator.md', 'vendored/docs-agents/reviewer.md', 'vendored/CLAUDE.loop.md']) {
    const t = leer(p).replace(/\s+/g, ' ');
    ok(/leen por ruta un fichero del diff/.test(t) && t.includes('`listas`') && t.includes('AP-157'), `${p}: la selección incluye lecturas por ruta y \`listas\` (AP-157)`);
  }
}

// ── AP-158. Herencia por diff inerte, sobre repos git reales.
{
  const git = (d) => (...a) => execFileSync('git', a, { cwd: d, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  const commit = (d, ficheros, borrar = []) => {
    for (const [ruta, txt] of Object.entries(ficheros)) { mkdirSync(dirname(join(d, ruta)), { recursive: true }); writeFileSync(join(d, ruta), txt); }
    for (const r of borrar) rmSync(join(d, r));
    git(d)('add', '-A');
    git(d)('-c', 'user.name=banco', '-c', 'user.email=banco@x', 'commit', '-q', '--allow-empty', '-m', 'c');
    return git(d)('rev-parse', 'HEAD');
  };
  // `ran.cjs` deja rastro de cada ejecución del runner en `RAN.log` (fuera del repo).
  const base = (extra = {}, conf = {}) => {
    const d = fixture({});
    const log = join(d, '..', `${d.split('/').pop()}-RAN.log`);
    tmps.push(log);
    git(d)('init', '-q', '-b', 'main');
    const S = commit(d, {
      '.claude/related-tests.json': JSON.stringify([{ dir: '.', runner: `node ran.cjs`, tests: 'src/**/*.test.ts', ...conf }]),
      'ran.cjs': `require('fs').appendFileSync(${JSON.stringify(log)}, process.argv.slice(2).join(' ') + '\\n');\n`,
      'src/a.ts': "import cfg from './cfg.json';\nexport const a = cfg;\n",
      'src/cfg.json': '{"x":1}\n',
      'src/a.test.ts': "import { a } from './a';\n",
      'src/lee.test.ts': "readFileSync(resolve(__dirname, '../docs/vigilado.md'));\n",
      'src/suelto.ts': 'export const s = 1;\n',
      'docs/vigilado.md': '# v\n',
      'docs/libre.md': '# l\n',
      'package.json': '{}\n',
      'pkg/tsconfig.build.json': '{}\n',
      ...extra,
    });
    return { d, S, log, ran: () => existsSync(log) };
  };
  const SHA_PREVIO = (S, resultado = 'verde', extra = '') => `<!-- related-tests: ${S} ${resultado} ejecutados=3 declarados=1${extra} -->\n\n**related-tests** · original\n- detalle-original`;
  const conMarca = (S, resultado, extra) => [{ id: 1, body: 'tracking' }, { id: 2, body: SHA_PREVIO(S, resultado, extra) }];
  const hereda = (d, S, cambio, borrar, resultado, extra) => {
    const H = commit(d, cambio, borrar);
    return { H, h: RT.heredar({ cwd: d, sha: H, comentarios: conMarca(S, resultado, extra), git: git(d) }) };
  };
  // (h-a)
  {
    const { d, S } = base();
    const { H, h } = hereda(d, S, { 'docs/libre.md': '# l2\n', 'README.md': 'x\n' });
    const m = RT.leerMarcador(h.body ?? '');
    ok(h.hereda && m?.sha === H && m.resultado === 'verde' && m.ejecutados === 3 && m.declarados === 1, '(h-a) diff solo de `.md` ⇒ hereda con el SHA del head y las mismas cifras');
    ok(h.body.includes(`heredado de \`${S.slice(0, 12)}\`: diff inerte`) && h.body.includes('`docs/libre.md`') && h.body.includes('detalle-original')
      && h.body.split('\n').filter((l) => RT.MARCA_RE.test(l)).length === 1 && h.body.split('\n')[0] === RT.marcador(m), '(h-a) cuerpo: «heredado de», lista de ficheros, detalle original y un único marcador (el del head) en la línea 1');
  }
  // (h-b) test del diff, modificado o borrado.
  {
    const { d, S } = base();
    ok(!hereda(d, S, { 'src/a.test.ts': "import { a } from './a';\n// x\n" }).h.hereda, '(h-b) toca un test ⇒ no hereda');
    const b = base();
    const r = hereda(b.d, b.S, {}, ['src/lee.test.ts']).h;
    ok(!r.hereda && /test/.test(r.motivo), '(h-b) borra un test ⇒ no hereda');
  }
  { const { d, S } = base(); ok(!hereda(d, S, { 'src/a.ts': "import cfg from './cfg.json';\nexport const a = cfg; // y\n" }).h.hereda, '(h-c) toca un `.ts` importado por un test ⇒ no hereda'); }
  { const { d, S } = base(); const r = hereda(d, S, { 'src/cfg.json': '{"x":2}\n' }).h; ok(!r.hereda && /selección/.test(r.motivo), '(h-d) toca solo un `.json` importado por un test ⇒ no hereda'); }
  {
    for (const f of ['package.json', 'pkg/tsconfig.build.json', 'pnpm-lock.yaml', 'sub/vitest.config.mts', '.claude/related-tests.json']) {
      const { d, S } = base();
      const cambio = f === '.claude/related-tests.json' ? { [f]: JSON.stringify([{ dir: '.', runner: 'node ran.cjs', tests: 'src/**/*.test.ts', prioridad: [] }]) } : { [f]: '{"y":1}\n' };
      const r = hereda(d, S, cambio).h;
      ok(!r.hereda && /configuración/.test(r.motivo), `(h-e) toca \`${f}\` ⇒ no hereda`);
    }
    const { d, S } = base({ 'listas/pool.json': '["x"]\n' }, { listas: [{ json: 'listas/pool.json', tests: ['src/a.test.ts'] }] });
    ok(!hereda(d, S, { 'listas/pool.json': '["y"]\n' }).h.hereda, '(h-e) toca un JSON de `listas` ⇒ no hereda');
  }
  { const { d, S } = base(); ok(!hereda(d, S, { 'docs/vigilado.md': '# v2\n' }).h.hereda, '(h-f) toca un fichero leído por ruta por un test (AP-157) ⇒ no hereda'); }
  {
    const { d, S } = base();
    git(d)('checkout', '-q', '-b', 'otra');
    const X = commit(d, { 'docs/otra.md': 'o\n' });
    git(d)('checkout', '-q', 'main');
    const H = commit(d, { 'docs/libre.md': 'z\n' });
    const r = RT.heredar({ cwd: d, sha: H, comentarios: conMarca(X), git: git(d) });
    ok(!r.hereda && /ancestro/.test(r.motivo) && S, '(h-g) `S` no ancestro del head ⇒ no hereda');
  }
  {
    const { d, S } = base();
    const r = hereda(d, S, { 'docs/libre.md': 'r\n' }, [], 'rojo').h;
    ok(r.hereda && RT.leerMarcador(r.body)?.resultado === 'rojo', '(h-h) hereda `rojo` como `rojo`');
    const b = base();
    const t = hereda(b.d, b.S, { 'docs/libre.md': 't\n' }, [], 'tiempo-agotado', ' diff-incompleto').h;
    const mt = RT.leerMarcador(t.body ?? '');
    ok(t.hereda && mt?.resultado === 'tiempo-agotado' && mt.diffIncompleto && !mt.tope, '(h-h) hereda `tiempo-agotado` con su sufijo `diff-incompleto`');
  }
  {
    const { d, S } = base();
    ok(hereda(d, S, { 'src/suelto.ts': 'export const s = 2;\n' }).h.hereda, '(h-k) un `.ts` que ningún test alcanza ⇒ inerte (la selección es vacía)');
    const H = git(d)('rev-parse', 'HEAD');
    const r = RT.heredar({ cwd: d, sha: H, comentarios: conMarca(H), git: git(d) });
    ok(!r.hereda && r.yaDelHead, '(h-k) marcador ya del head ⇒ no hereda');
  }
  // (h-i)/(h-j) de punta a punta por `cli`, con API falsa.
  const apiFalsa = (comentarios) => {
    const llamadas = [];
    const api = async (m, ruta, datos) => {
      llamadas.push(m);
      if (m === 'GET') return comentarios.map((c) => ({ ...c }));
      if (m === 'PATCH') { comentarios.find((c) => ruta.endsWith(`/${c.id}`)).body = datos.body; return {}; }
      if (m === 'POST') { const c = { id: comentarios.length + 1, body: datos.body }; comentarios.push(c); return c; }
    };
    return { api, llamadas, comentarios };
  };
  const mudo = { err: () => {}, out: () => {} };
  {
    const { d, S, ran } = base();
    commit(d, { 'src/a.test.ts': "import { a } from './a';\n// z\n" });
    const f = apiFalsa(conMarca(S));
    const code = await RT.cli({ argv: ['--solo-heredar', '--pr', '7', '--base', 'main'], cwd: d, api: f.api, ...mudo });
    ok(code === 0 && !ran() && !f.llamadas.some((m) => m !== 'GET') && f.comentarios[1].body === SHA_PREVIO(S), '(h-i) `--solo-heredar` sin herencia ⇒ 0 ejecuciones, 0 publicaciones, salida 0');
  }
  {
    const { d, S, ran } = base();
    git(d)('update-ref', 'refs/remotes/origin/main', S);
    const H = commit(d, { 'src/a.ts': "import cfg from './cfg.json';\nexport const a = cfg; // j\n" });
    const f = apiFalsa(conMarca(S));
    // `origin/main` (no hay remoto en el temporal) se fija para el merge-base.
    const code = await RT.cli({ argv: ['--pr', '7', '--base', 'main'], cwd: d, api: f.api, ...mudo });
    const m = RT.leerMarcador(f.comentarios[1].body);
    ok(code === 0 && ran() && m?.sha === H && m.resultado === 'verde' && m.ejecutados === 1 && !f.comentarios[1].body.includes('heredado de')
      && f.llamadas.filter((x) => x === 'PATCH').length === 1, '(h-j) sin flag y sin herencia ⇒ ejecuta como antes y publica el marcador del head');
    const H2 = commit(d, { 'docs/libre.md': 'j2\n' });
    rmSync(join(d, '..', `${d.split('/').pop()}-RAN.log`), { force: true });
    const code2 = await RT.cli({ argv: ['--pr', '7', '--base', 'main'], cwd: d, api: f.api, ...mudo });
    const m2 = RT.leerMarcador(f.comentarios[1].body);
    ok(code2 === 0 && !ran() && m2?.sha === H2 && f.comentarios[1].body.includes(`heredado de \`${H.slice(0, 12)}\``), '(h-a) por `cli`: push de docs tras el marcador ⇒ hereda sin ejecutar y edita el mismo comentario');
    const code3 = await RT.cli({ argv: ['--solo-heredar', '--pr', '7', '--base', 'main'], cwd: d, api: f.api, ...mudo });
    ok(code3 === 0 && !ran() && RT.leerMarcador(f.comentarios[1].body)?.sha === H2, '(h-k) `--solo-heredar` con el marcador ya del head ⇒ no toca nada');
  }
  ok(RT.args(['--solo-heredar']).soloHeredar === true && RT.args([]).soloHeredar === false, '(h-i) `args()` reconoce `--solo-heredar`');
}

// ── AP-158. Costura del post-step de claude-code.yml.
{
  const wf = yaml.load(readFileSync('.github/workflows/claude-code.yml', 'utf8'));
  const NAME = 'Marcador related-tests heredado por estado (AP-158)';
  let pasos = [];
  for (const j of Object.values(wf.jobs)) if ((j.steps ?? []).some((s) => s.name === NAME)) pasos = j.steps;
  const i = pasos.findIndex((s) => s.name === NAME);
  const idx = (n) => pasos.findIndex((s) => s.name === n);
  const step = pasos[i];
  ok(!!step, 'costura AP-158: el post-step existe en claude-code.yml');
  const convocantes = ['Materializar review en la apertura del PR (open-review-failsafe)', "Auto-label based on Creator's closing tag", 'Re-review por estado de rama (post-step determinista)'];
  ok(i > idx('Push residual con token de workflows (post-sesión)') && idx('Push residual con token de workflows (post-sesión)') > idx('Run Claude Code')
    && convocantes.every((n) => idx(n) > i), '(pc-a) el post-step va tras la sesión y el push residual y antes de todo convocante del Reviewer');
  ok(step?.['continue-on-error'] === true && /steps\.pr_head_before\.outputs\.sha != ''/.test(step?.if ?? '') && /steps\.rescate\.outputs\.wip != 'true'/.test(step?.if ?? '')
    && step?.env?.RT_TOKEN === '${{ github.token }}', '(pc-a) fail-open, solo en contexto PR, cede al WIP del rescate y usa el token del job');
  const run = cargarStep(step?.with?.script ?? '', 'rt_herencia');
  const HEAD = 'b'.repeat(40);
  const caso = async ({ config = true, head = HEAD, before = 'a'.repeat(40), local = HEAD, comentarios = [], draft = false, status = 0, lanza = false } = {}) => {
    const w = { spawns: [], warnings: [], notices: [] };
    const fsFalso = { existsSync: (p) => (p.endsWith('.claude/related-tests.json') ? config : p.endsWith('scripts/related-tests.mjs')) };
    const cpFalso = {
      execFileSync: () => `${local}\n`,
      spawnSync: (cmd, a, o) => { w.spawns.push({ cmd, a, token: o.env.GH_TOKEN }); if (lanza) throw new Error('spawn roto'); return { status, stdout: status === 0 ? '' : '', stderr: 'x' }; },
    };
    const github = {
      paginate: async (fn, p) => (await fn(p)).data,
      rest: {
        pulls: { get: async () => ({ data: { state: 'open', draft, head: { sha: head }, base: { ref: 'main' } } }) },
        issues: { listComments: async () => ({ data: comentarios }) },
      },
    };
    const core = { info: () => {}, warning: (m) => w.warnings.push(m), notice: (m) => w.notices.push(m) };
    const req = (m) => (m === 'fs' ? fsFalso : m === 'child_process' ? cpFalso : (() => { throw new Error(`require ${m}`); })());
    await run({ github, context: { repo: { owner: 'o', repo: 'r' }, payload: { issue: { number: 9, pull_request: {} } } }, core, require: req },
      { env: { HEAD_BEFORE: before, RT_TOKEN: 'tok', GITHUB_WORKSPACE: '/ws' } });
    return w;
  };
  const otro = [{ id: 1, body: `<!-- related-tests: ${'c'.repeat(40)} verde ejecutados=1 declarados=0 -->` }];
  {
    const w = await caso({ comentarios: otro });
    ok(w.spawns.length === 1 && w.spawns[0].a.includes('--solo-heredar') && w.spawns[0].a[0] === '/ws/scripts/related-tests.mjs' && w.spawns[0].token === 'tok' && !w.warnings.length,
      '(pc-a) head cambiado y marcador de otro SHA ⇒ invoca `related-tests.mjs --solo-heredar` con GH_TOKEN');
    ok((await caso({ comentarios: [] })).spawns.length === 1, '(pc-a) head cambiado sin comentario `related-tests` ⇒ invoca');
  }
  ok((await caso({ comentarios: [{ id: 1, body: `<!-- related-tests: ${HEAD} rojo ejecutados=1 declarados=0 -->` }] })).spawns.length === 0, '(pc-b) marcador del head ⇒ no invoca');
  ok((await caso({ config: false, comentarios: otro })).spawns.length === 0, '(pc-c) sin config ⇒ no invoca');
  ok((await caso({ before: HEAD, comentarios: otro })).spawns.length === 0, '(pc-b) head sin cambio en la sesión ⇒ no invoca');
  ok((await caso({ draft: true, comentarios: otro })).spawns.length === 0, '(pc-b) PR draft ⇒ no invoca');
  ok((await caso({ local: 'd'.repeat(40), comentarios: otro })).spawns.length === 0, '(pc-b) HEAD local distinto del head del PR ⇒ no invoca');
  {
    const w1 = await caso({ comentarios: otro, status: 2 });
    const w2 = await caso({ comentarios: otro, lanza: true });
    ok(w1.warnings.length === 1 && w2.warnings.length === 1 && /se sigue/.test(w2.warnings[0]), '(pc-d) fallo del script ⇒ aviso y sigue (sin lanzar)');
  }
}

// Costuras de mandato de AP-158.
{
  const leer = (p) => readFileSync(p, 'utf8').replace(/\s+/g, ' ');
  ok(/heredado/.test(leer('vendored/docs-agents/reviewer.md')) && /vale como el original/.test(leer('vendored/docs-agents/reviewer.md')) && leer('vendored/docs-agents/reviewer.md').includes('AP-158'),
    'reviewer.md: un marcador «heredado» vale como el original (AP-158)');
  ok(/--solo-heredar/.test(leer('vendored/docs-agents/creator.md')) && /\(b′\) sigue vigente/.test(leer('vendored/docs-agents/creator.md')) && leer('vendored/docs-agents/creator.md').includes('AP-158'),
    'creator.md: (b′) sigue vigente y el post-step hereda el marcador tras un push inerte (AP-158)');
}

// ── AP-165. Costura del step de herencia del job `review` de reviewer.yml.
{
  const wf = yaml.load(readFileSync('.github/workflows/reviewer.yml', 'utf8'));
  const NAME = 'Marcador related-tests heredado antes de revisar (AP-165)';
  const pasos = wf.jobs.review?.steps ?? [];
  const i = pasos.findIndex((s) => s.name === NAME);
  const idx = (n) => pasos.findIndex((s) => s.name === n);
  const step = pasos[i];
  ok(!!step, 'costura AP-165: el step existe en el job `review` de reviewer.yml');
  ok(i > idx('Graft vendored (capa común servida desde el central — AP-009)') && idx('Graft vendored (capa común servida desde el central — AP-009)') > idx('Checkout')
    && idx('Run Reviewer') > i, '(rv-a) el step va tras el checkout y el graft y antes de «Run Reviewer»');
  ok(step?.['continue-on-error'] === true && step?.env?.RT_TOKEN === '${{ github.token }}' && step?.env?.HEAD_SHA === '${{ steps.head.outputs.head }}'
    && /steps\.nitscap\.outputs\.skip != 'true'/.test(step?.if ?? ''), '(rv-a) fail-open, token del job y head real de AP-162');
  const run = cargarStep(step?.with?.script ?? '', 'rt_herencia_rev');
  const HEAD = 'e'.repeat(40);
  const caso = async ({ config = true, local = HEAD, comentarios = [], status = 0, lanza = false } = {}) => {
    const w = { spawns: [], warnings: [], notices: [] };
    const fsFalso = { existsSync: (p) => (p.endsWith('.claude/related-tests.json') ? config : p.endsWith('scripts/related-tests.mjs')) };
    const cpFalso = {
      execFileSync: () => `${local}\n`,
      spawnSync: (cmd, a, o) => { w.spawns.push({ cmd, a, token: o.env.GH_TOKEN }); if (lanza) throw new Error('spawn roto'); return { status, stdout: '', stderr: 'x' }; },
    };
    const github = { paginate: async (fn, p) => (await fn(p)).data, rest: { issues: { listComments: async () => ({ data: comentarios }) } } };
    const core = { info: () => {}, warning: (m) => w.warnings.push(m), notice: (m) => w.notices.push(m) };
    const req = (m) => (m === 'fs' ? fsFalso : m === 'child_process' ? cpFalso : (() => { throw new Error(`require ${m}`); })());
    await run({ github, context: { repo: { owner: 'o', repo: 'r' }, payload: { pull_request: { number: 11, base: { ref: 'develop' } } } }, core, require: req },
      { env: { HEAD_SHA: HEAD, RT_TOKEN: 'tok', GITHUB_WORKSPACE: '/ws' } });
    return w;
  };
  const otro = [{ id: 1, body: `<!-- related-tests: ${'c'.repeat(40)} verde ejecutados=1 declarados=0 -->` }];
  {
    const w = await caso({ comentarios: otro });
    const a = w.spawns[0]?.a ?? [];
    ok(w.spawns.length === 1 && a[0] === '/ws/scripts/related-tests.mjs' && a.includes('--solo-heredar') && a[a.indexOf('--pr') + 1] === '11' && a[a.indexOf('--base') + 1] === 'develop'
      && w.spawns[0].token === 'tok' && !w.warnings.length, '(rv-a) marcador de otro SHA ⇒ invoca `related-tests.mjs --solo-heredar --pr <n> --base <base>` con GH_TOKEN');
    ok((await caso({ comentarios: [] })).spawns.length === 1, '(rv-a) sin comentario `related-tests` ⇒ invoca');
  }
  ok((await caso({ comentarios: [{ id: 1, body: `<!-- related-tests: ${HEAD} rojo ejecutados=1 declarados=0 -->` }] })).spawns.length === 0, '(rv-b) marcador ya del head ⇒ no invoca');
  ok((await caso({ config: false, comentarios: otro })).spawns.length === 0, '(rv-c) sin config ⇒ no invoca');
  ok((await caso({ local: 'd'.repeat(40), comentarios: otro })).spawns.length === 0, '(rv-b) árbol distinto del head revisado ⇒ no invoca');
  {
    const w1 = await caso({ comentarios: otro, status: 2 });
    const w2 = await caso({ comentarios: otro, lanza: true });
    ok(w1.warnings.length === 1 && w2.warnings.length === 1 && /se sigue/.test(w2.warnings[0]), '(rv-d) fallo del script ⇒ aviso y sigue (sin lanzar)');
  }
}

// ── AP-165. Costura textual: el LGTM ya no se ata a tener marcador del head.
{
  const leer = (p) => readFileSync(p, 'utf8').replace(/\s+/g, ' ');
  const PROHIBIDAS = [
    ['vendored/docs-agents/reviewer.md', /`rojo`, marcador de otro SHA o sin comentario ⇒ el veredicto \*\*no puede ser `LGTM`\*\*/, '§ «Evidencia de verde»: otro SHA o sin comentario ⇒ no LGTM'],
    ['vendored/docs-agents/reviewer.md', /`sin marcador` u `otro SHA <sha corto>`;/, '§ «Evidencia de verde»: hallazgo REVIEW por `sin marcador`/`otro SHA`'],
    ['vendored/docs-agents/reviewer.md', /marcador `related-tests` del head válido/, 'cinturón NITS: «marcador del head válido»'],
    ['vendored/docs-agents/creator.md', /Sin marcador del head en `verde`[^.]*el Reviewer no puede dar LGTM/, '(b′): «el Reviewer no puede dar LGTM»'],
    ['vendored/docs-agents/creator.md', /sin marcador y el Reviewer pide la ejecución/, '«el Reviewer pide la ejecución»'],
    ['vendored/CLAUDE.loop.md', /Sin marcador del head en `verde`[^.]*el Reviewer no da LGTM/, 'l. 63: «el Reviewer no da LGTM»'],
    ['vendored/CLAUDE.loop.md', /needs its `verde` marker/, 'l. 181: «needs its `verde` marker»'],
    ['vendored/docs-agents/protocol.md', /`rojo`, otro SHA o sin comentario ⇒ no LGTM/, 'fila del marcador: «otro SHA o sin comentario ⇒ no LGTM»'],
    ['vendored/docs-agents/protocol.md', /exige este marcador del head válido/, 'fila del marcador: «el cap NITS exige este marcador del head válido»'],
  ];
  for (const [p, re, ancla] of PROHIBIDAS) ok(!re.test(leer(p)), `${p} (AP-165): no sobrevive la frase ${ancla}`);
  const rv = leer('vendored/docs-agents/reviewer.md');
  ok(rv.includes('tests relacionados sin marcador en el head (`sin marcador` | `otro SHA <sha corto>`): decide el CI') && /marcador de otro SHA, o sin comentario ⇒ \*\*no bloquea y no es hallazgo\*\*/.test(rv) && rv.includes('AP-165'),
    'reviewer.md (AP-165): otro SHA o sin comentario no bloquea, con la línea informativa «decide el CI»');
  ok(/`rojo` \*\*del head\*\* ⇒ el veredicto \*\*no puede ser `LGTM`\*\*/.test(rv), 'reviewer.md (AP-165): `rojo` del head sigue bloqueando');
  for (const p of ['vendored/docs-agents/creator.md', 'vendored/CLAUDE.loop.md', 'vendored/docs-agents/protocol.md']) {
    const x = leer(p);
    ok(/decide el CI|CI decides/.test(x) && x.includes('AP-165'), `${p} (AP-165): otro SHA o ausente ⇒ decide el CI`);
  }
}

for (const d of tmps) rmSync(d, { recursive: true, force: true });
if (fallos.length) {
  for (const f of fallos) console.error(`✗ check-related-tests: ${f}`);
  process.exit(1);
}
console.log(`check-related-tests verde: ${casos} casos (related-tests.mjs, filtros de claude-code.yml y mandatos, AP-148).`);
