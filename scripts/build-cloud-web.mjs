#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const CLOUD_DIR = resolve(ROOT, 'src', 'cloud-web');
const OUT_DIR = resolve(ROOT, '.deploy', 'cloud');

export function buildCloudWeb() {
  const viteBin = resolve(CLOUD_DIR, 'node_modules', 'vite', 'bin', 'vite.js');
  if (!existsSync(viteBin)) {
    throw new Error('未找到 src/cloud-web/node_modules/vite，请先运行 npm --prefix src/cloud-web install');
  }
  return new Promise((res, rej) => {
    const child = spawn(process.execPath, [viteBin, 'build'], {
      cwd: CLOUD_DIR,
      stdio: 'inherit',
      windowsHide: true,
    });
    child.once('error', rej);
    child.once('exit', (code, signal) => {
      if (code !== 0) {
        rej(new Error(`云端页面构建失败: exit=${code ?? signal}`));
        return;
      }
      if (!existsSync(resolve(OUT_DIR, 'index.html'))) {
        rej(new Error(`未生成构建产物: ${resolve(OUT_DIR, 'index.html')}`));
        return;
      }
      res({ outDir: OUT_DIR });
    });
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = await buildCloudWeb();
    console.log(`已构建云端页面至 ${result.outDir}`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
