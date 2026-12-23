#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build as esbuild } from 'esbuild';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function asPath(value, fallback) {
  if (value === undefined || value === null) return fallback;
  if (value instanceof URL) return fileURLToPath(value);
  return resolve(String(value));
}

function parseArgs(argv) {
  const args = { input: null, output: resolve(ROOT, 'dist', 'app.v2.html'), bridgeOrigin: null, nonce: null };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--input') args.input = asPath(argv[++index], args.input);
    else if (arg === '--output') args.output = asPath(argv[++index], args.output);
    else if (arg === '--bridge-origin') args.bridgeOrigin = argv[++index];
    else if (arg === '--nonce') args.nonce = argv[++index];
    else if (arg === '--help' || arg === '-h') {
      console.log('用法: node scripts/build-app.mjs [--input app.html] [--output app.html] [--bridge-origin http://127.0.0.1:8787] [--nonce value]\n默认（不带 --input）从 src/web/app/ 源组装生成；app.html 是纯构建产物，手写改动请进 src/web/app/。');
      process.exit(0);
    } else throw new Error(`未知参数: ${arg}`);
  }
  return args;
}

function transformLegacyPaths(source) {
  // 新建对象的路径只依赖稳定 ID，不随名称编辑改变。
  let output = source
    .replace(/md:`nodes\/\$\{String\(S\.nextNum\)\.padStart\(2,'0'\)\}-\$\{name\}\.md`/g, 'md:`.live-dot-map/nodes/n${S.nextNum}/index.md`')
    .replace(/md:`routes\/e\$\{S\.nextEdge-1\}-\$\{eName\}\.md`/g, 'md:`.live-dot-map/routes/e${S.nextEdge-1}/index.md`')
    .replace(/md:\s*'nodes\//g, "md:'.live-dot-map/nodes/")
    .replace(/md:\s*'routes\//g, "md:'.live-dot-map/routes/")
    .replace(/md:\s*`nodes\//g, 'md:`.live-dot-map/nodes/')
    .replace(/md:\s*`routes\//g, 'md:`.live-dot-map/routes/');
  // 旧版行内重命名逻辑曾按名称重写 md；禁止它覆盖已存在的稳定路径。
  output = output
    .replace(/n\.md\s*=\s*`nodes\/\$\{n\.num\}-\$\{v\}\.md`;?/g, '')
    .replace(/e\.md\s*=\s*`routes\/\$\{e\.id\}-\$\{v\}\.md`;?/g, '')
    .replace(/obj\.md\s*=\s*`routes\/\$\{obj\.id\}-\$\{v\}\.md`;/g, 'obj.md = obj.md || `.live-dot-map/routes/${obj.id}/index.md`;')
    .replace(/obj\.md\s*=\s*`nodes\/\$\{obj\.num\}-\$\{v\}\.md`;/g, 'obj.md = obj.md || `.live-dot-map/nodes/${obj.id}/index.md`;');
  // 正式画布以 mdPath 统一生成路径；把旧的平铺主文档后缀升级到最终资料包布局。
  output = output.replace(
    /(function mdPath\(kind, id\)\{ return `\$\{currentMapDir \|\| '\.live-dot-map'\}\/\$\{kind === 'routes' \? 'routes' : 'nodes'\}\/\$\{id\})\.md(`; \})/g,
    '$1/index.md$2',
  );
  return output;
}

function transformExternalDataSinks(source) {
  // 菜单字符串最终写入 innerHTML；来自 map.json 的文本必须先转义。
  return source
    .replaceAll('${it.label}', '${esc(it.label)}')
    .replaceAll('${it.head}', '${esc(it.head)}')
    .replaceAll('data-mi="${it.id}"', 'data-mi="${esc(it.id)}"')
    .replace(/const esc = t =>[^\r\n]*/, "const esc = t => String(t).replace(/[&<>\"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',\"'\":'&#39;'}[c]));");
}

function removeExistingCsp(source) {
  return source
    .replace(/\s*<meta\b[^>]*http-equiv=["']Content-Security-Policy["'][^>]*>/gi, '')
    .replace(/\s*<!-- v2 状态：Agent 自动读取和并发保护未启用时降级；本地草稿可恢复 -->/g, '')
    .replace(/\s*<script\b[^>]*data-dotmap-(?:env|sw-update|cloud-draft|fallback|pack|bridge|runtime)=["']v2["'][^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/\s*\/\* live-dot-map-v2:integration:start \*\/[\s\S]*?\/\* live-dot-map-v2:integration:end \*\//g, '');
}

function addNonceToInlineScripts(source, nonce) {
  return source.replace(/<script(?![^>]*\bsrc\s*=)([^>]*)>/gi, (full, attributes) => {
    const clean = attributes.replace(/\s+nonce\s*=\s*["'][^"']*["']/gi, '');
    return `<script nonce="${nonce}"${clean}>`;
  });
}

function cspFor(options, nonce) {
  const connect = ["'self'", 'http://localhost:*', 'http://127.0.0.1:*'];
  if (options.bridgeOrigin) {
    try { connect.push(new URL(options.bridgeOrigin).origin); } catch { throw new Error('--bridge-origin 必须是 http(s) URL'); }
  }
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}'`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src ${connect.join(' ')}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "worker-src 'self'",
  ].join('; ');
}

async function bundle(entryPoint) {
  const result = await esbuild({
    entryPoints: [resolve(ROOT, entryPoint)],
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    target: ['chrome100', 'firefox100', 'safari16'],
    legalComments: 'none',
    sourcemap: false,
    minify: true,
  });
  const output = result.outputFiles?.[0]?.text;
  if (!output) throw new Error(`没有生成 ${entryPoint} bundle`);
  return output;
}

function appIntegration() {
  return `
/* live-dot-map-v2:integration:start */
/* v2 本地桥集成：强模式的保存统一走命令处理器。 */
const __legacyScheduleSave = scheduleSave;
let __bridgeSaveTimer = 0;
scheduleSave = function(){
  if (window.LiveDotBridge?.active){
    clearTimeout(__bridgeSaveTimer);
    __bridgeSaveTimer = setTimeout(() => window.LiveDotBridge.schedule(serialize()), 0);
    return;
  }
  return __legacyScheduleSave();
};
window.LiveDotApp = {
  serialize,
  getIO(){
    return typeof IO === 'undefined' ? null : {
      hasDir: Boolean(IO.dir),
      hasMapFile: Boolean(IO.mapFile),
      readOnly: Boolean(IO.readOnly),
      hasSourceDocument: Boolean(IO.sourceDocument),
    };
  },
  restoreLocalDraft(doc){
    if (typeof deserialize !== 'function') return false;
    const isV2 = Number(doc?.version) === 2;
    if (typeof IO !== 'undefined'){
      IO.sourceDocument = isV2 ? JSON.parse(JSON.stringify(doc)) : null;
      IO.sourceVersion = isV2 ? 2 : null;
      IO.readOnly = false;
      IO.silent = true;
    }
    try {
      deserialize(doc);
    } finally {
      if (typeof IO !== 'undefined') IO.silent = false;
    }
    if (typeof applyName === 'function') applyName();
    if (typeof render === 'function') render();
    if (typeof renderPanel === 'function') renderPanel();
    if (doc?.view && typeof applyView === 'function') applyView();
    else if (typeof fitView === 'function') fitView();
    if (typeof syncBadge === 'function') syncBadge();
    return true;
  },
  load(document){
    acceptMapDocument(document, 'bridge');
    // 桥接加载是异步的；只有项目里出现真实内容（不止模板节点）时空白引导才让位。
    if (Array.isArray(document?.nodes) && (document.nodes.length > 1 || (Array.isArray(document.edges) && document.edges.length > 0) || (Array.isArray(document.anns) && document.anns.length > 0))){
      globalThis.document?.querySelector('#first-map-guide')?.classList.remove('on');
    }
    if (document.ui?.collaboration?.status === 'incomplete') queueMicrotask(() => window.LiveDotApp.setStatus('error', document.ui.collaboration.reason || '本次协作未闭环'));
  },
  setStatus(state, detail=''){
    let dot = document.querySelector('#sync-dot');
    if (!dot){ syncBadge(); dot = document.querySelector('#sync-dot'); }
    let label = document.querySelector('#sync-label');
    if (!label){
      label = document.createElement('button');
      label.id = 'sync-label';
      label.type = 'button';
      label.addEventListener('click', () => {
        if (window.LiveDotCloud?.isCloudEntry?.()){ window.LiveDotCloud.onStatusClick?.(); return; }
        if (!window.LiveDotUI?.openStatus?.(label)) toast(dot?.title || label.title || '连接状态');
      });
      document.querySelector('#project-pill')?.insertBefore(label, document.querySelector('#proj-menu-btn'));
    }
    const isOnline = Boolean(window.LiveDotEnv?.isOnline?.());
    const effectiveState = state === 'fallback' && typeof IO !== 'undefined' && IO.readOnly ? 'readonly' : state;
    const draftStatus = effectiveState === 'fallback' ? window.LiveDotLocalDraft?.getStatus?.() : null;
    const fallbackColor = draftStatus?.conflict ? 'var(--warn)' : (draftStatus && (draftStatus.failed || !draftStatus.canSave) ? 'var(--danger)' : 'var(--pending)');
    const fallbackLabel = draftStatus?.conflict ? '冲突' : (draftStatus && (draftStatus.failed || !draftStatus.canSave) ? '未保存' : (isOnline ? '本地草稿' : '仅存本机'));
    const fallbackDetail = draftStatus?.conflict
      ? (draftStatus.corrupt ? '原草稿数据已损坏，为避免覆盖原数据，本次改动暂未写入' : '另一个标签页已更新草稿，本页改动未覆盖它')
      : (draftStatus && (draftStatus.failed || !draftStatus.canSave) ? '浏览器禁止存储或空间已满，改动未能保存，刷新会丢失内容' : detail);
    const states = {
      draft:['var(--success)','正常'],
      saving:['var(--success)','正常'],
      saved:['var(--success)','正常'],
      dirty:['var(--warn)','待保存'],
      offline:['var(--danger)','断线'],
      conflict:['var(--danger)','冲突'],
      error:['var(--danger)','异常'],
      readonly:['var(--warn)','只读'],
      fallback:[fallbackColor, fallbackLabel],
    };
    const current = states[effectiveState] || ['var(--warn)','未知状态'];
    dot.style.background = current[0];
    const titleText = ((effectiveState === 'fallback' ? fallbackDetail : detail) || current[1]) + (typeof agentActivityLine === 'function' ? agentActivityLine() : '');
    dot.title = titleText;
    label.title = titleText;
    label.textContent = current[1];
    label.setAttribute('aria-label', '状态：' + current[1]);
    try{ window.LiveDotUI?.onStatusChange?.(effectiveState, detail); }catch{ /* 状态弹窗是附加能力，不能影响主流程 */ }
  },
  // 桥客户端需要用户拍板时用的确认框；cancelLabel 传 null 只留一个按钮。
  confirm(options){
    return typeof confirmDialog === 'function' ? confirmDialog(options) : Promise.resolve(false);
  },
  // Agent 刚写回的新对象高亮：给对应画布元素加 pulse 类（动画结束后自动移除）
  flashObjects(ids){
    if (!Array.isArray(ids) || !ids.length) return;
    setTimeout(() => {
      const wanted = new Set(ids.map(String));
      let count = 0;
      document.querySelectorAll('.node,[data-edge],.ann').forEach(el => {
        const id = el.dataset.id || el.dataset.edge || el.dataset.ann;
        if (id && wanted.has(id)){
          el.classList.remove('pulse'); void el.offsetWidth; el.classList.add('pulse'); count++;
        }
      });
      if (count) setTimeout(() => {
        document.querySelectorAll('.pulse').forEach(el => el.classList.remove('pulse'));
      }, 3600);
    }, 80);
  }
};
/* live-dot-map-v2:integration:end */
`;
}

const STYLE_TOKEN = '/*__LIVEDOT_STYLES__*/';
const MAIN_TOKEN = '/*__LIVEDOT_MAIN__*/';

// 源组装模式：未指定 --input 时，从 src/web/app/（模板 + styles/* + main/*）组装出 app.html 的手写源。
// 分块文件按文件名序拼接，保持全局变量语义；app.html 从此是纯构建产物。
// 各部分读取时统一归一为 LF：git autocrlf 可能把源文件检成 CRLF，归一保证任何工位的构建产物恒定。
async function assembleAppSource() {
  const srcDir = resolve(ROOT, 'src', 'web', 'app');
  const readLf = async (path) => (await readFile(path, 'utf8')).replace(/\r\n/g, '\n');
  const readJoined = async (sub, ext) => {
    const dir = resolve(srcDir, sub);
    const files = (await readdir(dir)).filter((file) => file.endsWith(ext)).sort();
    if (!files.length) throw new Error(`源目录为空: ${dir}`);
    const parts = await Promise.all(files.map((file) => readLf(join(dir, file))));
    return parts.join('\n');
  };
  let html = await readLf(join(srcDir, 'app.template.html'));
  html = html.replace(STYLE_TOKEN, await readJoined('styles', '.css'));
  html = html.replace(MAIN_TOKEN, await readJoined('main', '.js'));
  if (html.includes(STYLE_TOKEN) || html.includes(MAIN_TOKEN)) {
    throw new Error('app.template.html 中仍残留组装占位符');
  }
  return html;
}

export async function buildApp(options = {}) {
  const output = asPath(options.output, resolve(ROOT, 'app.html'));
  const original = options.input
    ? await readFile(asPath(options.input, resolve(ROOT, 'app.html')), 'utf8')
    : await assembleAppSource();
  let html = transformExternalDataSinks(transformLegacyPaths(removeExistingCsp(original)));
  html = html.replace(/(<script\b[^>]*?)\s+nonce\s*=\s*["'][^"']*["']/gi, '$1');
  const nonce = options.nonce ?? createHash('sha256').update(html).digest('base64url').slice(0, 24);
  const integration = appIntegration();
  const closingScript = html.indexOf('</script>');
  if (closingScript >= 0) html = `${html.slice(0, closingScript)}${integration}\n${html.slice(closingScript)}`;
  const csp = cspFor(options, nonce);
  const cspMeta = `<meta http-equiv="Content-Security-Policy" content="${csp}">`;
  const modeMarker = '<!-- v2 状态：Agent 自动读取和并发保护未启用时降级；本地草稿可恢复 -->';
  const headMarker = /<meta\s+charset=[^>]*>/i;
  html = headMarker.test(html)
    ? html.replace(headMarker, (match) => `${match}\n${cspMeta}\n${modeMarker}`)
    : html.replace(/<head[^>]*>/i, (match) => `${match}\n${cspMeta}`);
  const envBundle = (await bundle('src/web/env.mjs')).replace(/<\/script/gi, '<\\/script');
  const swUpdateBundle = (await bundle('src/web/sw-update.mjs')).replace(/<\/script/gi, '<\\/script');
  const cloudDraftBundle = (await bundle('src/web/cloud-draft.mjs')).replace(/<\/script/gi, '<\\/script');
  const fallback = (await bundle('src/web/fallback-document.mjs')).replace(/<\/script/gi, '<\\/script');
  const pack = (await bundle('src/web/memory-pack.mjs')).replace(/<\/script/gi, '<\\/script');
  const headScripts = `<script nonce="${nonce}" data-dotmap-env="v2">${envBundle}</script>\n<script nonce="${nonce}" data-dotmap-sw-update="v2">${swUpdateBundle}</script>\n<script nonce="${nonce}" data-dotmap-cloud-draft="v2">${cloudDraftBundle}</script>\n<script nonce="${nonce}" data-dotmap-fallback="v2">${fallback}</script>\n<script nonce="${nonce}" data-dotmap-pack="v2">${pack}</script>`;
  html = html.replace(/<script\b/i, `${headScripts}\n<script`);
  const bridge = (await bundle('src/web/bridge-client.ts')).replace(/<\/script/gi, '<\\/script');
  const runtime = (await bundle('src/web/runtime.mjs')).replace(/<\/script/gi, '<\\/script');
  const scripts = `<script nonce="${nonce}" data-dotmap-bridge="v2">${bridge}</script>\n<script nonce="${nonce}" data-dotmap-runtime="v2">${runtime}</script>`;
  html = /<\/body>/i.test(html) ? html.replace(/<\/body>/i, `${scripts}\n</body>`) : `${html}\n${scripts}`;
  html = addNonceToInlineScripts(html, nonce);
  await mkdir(dirname(output), { recursive: true });
  await writeFile(output, html, 'utf8');
  return { source: options.input ? 'file' : 'src/web/app', output, bytes: Buffer.byteLength(html), nonce, csp };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = await buildApp(parseArgs(process.argv.slice(2)));
    console.log(`已生成 ${result.output} (${result.bytes} bytes)`);
  } catch (error) {
    console.error(`构建失败: ${error.message}`);
    process.exitCode = 1;
  }
}
