import { MessageChannel } from 'node:worker_threads';

// jini-first: glue — preserve the Jenzi coordinator lease until cleanup is confirmed.
export function createEvalLifetime() {
  let watchdog, heldPort, completed;

  async function complete(outcome) {
    const disposition = outcome.hold || !watchdog ? outcome : await watchdog;
    if (completed) return;
    completed = true;
    if (!disposition.hold) process.exit(disposition.exit);
    process.exitCode = 2;
    heldPort = new MessageChannel().port1;
    heldPort.on('message', () => {});
    console.error(disposition.reason);
  }

  return {
    complete,
    onWatchdog(work) {
      watchdog ??= Promise.resolve().then(work).then(outcome => outcome ?? { exit: 2 }, () => ({
        hold: true,
        reason: 'EVAL_TERMINATION_UNCONFIRMED: The watchdog could not confirm teardown. The coordinator must keep the lease.',
      }));
      return complete({ exit: 2 });
    },
  };
}
