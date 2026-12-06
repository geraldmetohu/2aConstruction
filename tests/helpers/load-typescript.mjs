// Test-only loader: transpiles the real application modules without launching
// Next, loading .env, or bypassing authentication in the shipped application.
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

let lucide;
function lucideStub(React) {
  return lucide ??= new Proxy({ __esModule: true }, {
    get(target, name) {
      if (name in target) return target[name];
      if (typeof name !== 'string') return undefined;
      const Icon = (props) => React.createElement('svg', { 'aria-hidden': true, className: props?.className });
      Icon.displayName = name;
      return (target[name] = Icon);
    },
  });
}

export const root = fileURLToPath(new URL('../../', import.meta.url));
export function typescriptLoader(stubs = {}) {
  const cache = new Map();
  function load(filename) {
    filename = path.resolve(root, filename);
    if (!existsSync(filename)) filename = ['.ts', '.tsx'].map(ext => filename + ext).find(existsSync) ?? filename;
    if (cache.has(filename)) return cache.get(filename).exports;
    const module = { exports: {} };
    cache.set(filename, module);
    const nativeRequire = createRequire(filename);
    function requireModule(specifier) {
      if (Object.prototype.hasOwnProperty.call(stubs, specifier)) return stubs[specifier];
      if (specifier === 'server-only') return {};
      // React 18 (what plain Node loads) has no cache(); Next supplies it in the app. A pass-through is enough for tests.
      if (specifier === 'react') { const R = nativeRequire('react'); return typeof R.cache === 'function' ? R : { ...R, cache: (fn) => fn }; }
      // lucide-react ships its CommonJS build as .js inside a "type": "module" package, which Node cannot require.
      // Icons are decoration only, so each one renders an empty <svg>.
      if (specifier === 'lucide-react') return lucideStub(nativeRequire('react'));
      // Older tests stub the Kinde session; sign-in now goes through our own session module, so route it to that stub.
      if (specifier === '@/app/lib/auth/session.server' && Object.prototype.hasOwnProperty.call(stubs, '@kinde-oss/kinde-auth-nextjs/server')) {
        const kinde = stubs['@kinde-oss/kinde-auth-nextjs/server'];
        return { getAuthSession: () => kinde.getKindeServerSession(), currentUser: () => kinde.getKindeServerSession().getUser() };
      }
      if (specifier.startsWith('@/')) return load(specifier.slice(2));
      if (specifier.startsWith('.')) return load(path.resolve(path.dirname(filename), specifier));
      return nativeRequire(specifier);
    }
    const { outputText, diagnostics } = ts.transpileModule(readFileSync(filename, 'utf8'), {
      fileName: filename, reportDiagnostics: true,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    });
    if (diagnostics?.some(d => d.category === ts.DiagnosticCategory.Error)) throw new Error('Test transpilation failed: ' + filename);
    new Function('require', 'module', 'exports', outputText)(requireModule, module, module.exports);
    return module.exports;
  }
  return load;
}
