#!/usr/bin/env node
import { cp, readFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const deploy = resolve(root, '.deploy');
const output = resolve(root, '.edgeone-deploy');
// EdgeOne Makers scans the configured output directory directly and does not
// consume Wrangler's .assetsignore. The Windows bridge belongs to the
// installer/Release, not the public static site.
await rm(output, { recursive: true, force: true });
await cp(deploy, output, { recursive: true, force: true });
for (const file of [
  'livedot-bridge-win-x64.exe',
  'livedot-bridge-win-x64.blob',
  'sea-prep.exe',
  'sea-manifest.json',
  // 安装器本体 ~196MB，远超 25MiB 单文件限制且不进 git；它只走 GitHub Release 附件。
  // 本地 .deploy 里有它（构建产物），复制到输出目录会让手工上传/CI 扫描直接超限。
  'windows-installer/LiveDotMapSetup.exe',
  // 产品内更新通道的桥 exe ~88MB 同样超 25MiB：清单里该条目已 external 指向
  // CloudBase 静态托管（平台备案域名），EdgeOne 输出不再携带它。
  'windows-installer/payload/livedot-bridge-win-x64.exe',
]) await rm(resolve(output, file), { force: true });
if (!existsSync(resolve(output, 'cloud', 'index.html'))) {
  throw new Error('缺少 .edgeone-deploy/cloud/index.html，请先运行 npm run build:cloud');
}
for (const file of ['app.html', 'sw.js']) {
  const [published, source] = await Promise.all([
    readFile(resolve(output, file)),
    readFile(resolve(root, file)),
  ]);
  if (!published.equals(source)) {
    throw new Error(`.edgeone-deploy/${file} differs from root ${file}`);
  }
}
console.log('EdgeOne static output prepared: release-only binaries excluded, /cloud/ verified');
