import { spawn } from 'node:child_process';
import { ainsepInstall, discoverAinsep } from './ainsep-discovery.mjs';

// agy uses a persistent registry. Keep this entry inactive outside Jenzi runs and
// resolve the current companion at launch so reinstalling AINSEP needs no registry edit.
if (process.env.JENZI_AINSEP_RUN !== '1') process.exit(0);
const spec = await discoverAinsep();
if (!spec) {
  console.error(ainsepInstall);
  process.exit(1);
}
const env = { ...process.env };
delete env.JENZI_AINSEP_RUN;
delete env.JINI_DAEMON_TOKEN;
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(spec.command, spec.args, { stdio: 'inherit', env });
child.once('error', error => {
  console.error(`Could not launch AINSEP: ${error.message}`);
  process.exitCode = 1;
});
child.once('exit', (code) => { process.exitCode = code ?? 1; });
for (const signal of /** @type {const} */ (['SIGINT', 'SIGTERM'])) process.once(signal, () => child.kill(signal));
