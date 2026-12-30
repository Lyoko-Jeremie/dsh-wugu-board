/**
 * dsh-wugu-board build script：TS 源码 → 可部署包。
 *
 * 两个产物：
 *  - lib/index.js  — Host 入口（Node，ESM），由 dsh 的 Host 进程加载；
 *  - lib/client.js — Web Client 入口（浏览器 CJS，ModuleLoader 封装格式）。
 *
 * Host 侧的 @deepseek-ai/schemastery、@deepseek-ai/dsh-llm 与 Client 侧的 react
 * 保持 external，运行时由宿主解析；其余依赖全部打进 bundle。
 */
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const nodePaths = [fileURLToPath(new URL('./node_modules', import.meta.url))];

const hostOptions = {
  entryPoints: ['src/index.ts'],
  bundle: true,
  platform: 'node',
  external: ['@deepseek-ai/schemastery', '@deepseek-ai/dsh-llm'],
  format: 'esm',
  target: 'node22',
  nodePaths,
  outfile: 'lib/index.js',
  sourcemap: true,
  logLevel: 'info',
};

const clientOptions = {
  entryPoints: ['src/client.ts'],
  bundle: true,
  platform: 'browser',
  format: 'cjs',
  target: 'es2022',
  nodePaths,
  outfile: 'lib/client.js',
  external: ['react', 'react/jsx-runtime', 'react-dom', 'react-dom/client'],
  banner: {
    js: [
      'window.__ModuleLoader__.load({',
      '  id: "dsh-wugu-board",',
      '  factory: (require) => {',
      '    var module = { exports: {} };',
      '    var exports = module.exports;',
    ].join('\n'),
  },
  footer: {
    js: ['    return module.exports;', '  }', '});'].join('\n'),
  },
  sourcemap: true,
  logLevel: 'info',
};

await Promise.all([build(hostOptions), build(clientOptions)]);
