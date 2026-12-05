// Publica dist/ en la rama gh-pages del repositorio (GitHub Pages).
// Solo sube la app ya generada; nunca .env, node_modules, tests ni supabase/.
//
//   npm run deploy

import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));
const dist = join(root, 'dist');
const run = (cmd, args, cwd = root) => execFileSync(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'inherit'] }).toString().trim();

const remote = run('git', ['remote', 'get-url', 'origin']);
execFileSync('node', [join(root, 'scripts/build.mjs')], { stdio: 'inherit' });
run('git', ['init', '-q', '-b', 'gh-pages'], dist);
run('git', ['add', '-A'], dist);
run('git', ['-c', 'user.name=Caudal deploy', '-c', 'user.email=deploy@users.noreply.github.com', 'commit', '-q', '-m', `Publicar ${new Date().toISOString()}`], dist);
execFileSync('git', ['push', '-q', '--force', remote, 'gh-pages'], { cwd: dist, stdio: 'inherit' });
console.log('✔ Publicado en la rama gh-pages. GitHub Pages tarda uno o dos minutos en actualizarse.');
