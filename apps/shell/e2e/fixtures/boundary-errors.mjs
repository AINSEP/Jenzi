// A React error boundary swallows the error and the product reports only an anonymous renderer fault.
// Runs inside the test page: prints what each visible boundary caught, so a CI log names the crash.
export function watchBoundaryErrors() {
  const seen = new WeakSet();
  function report() {
    for (const node of document.querySelectorAll('.jini-kit-error')) {
      if (seen.has(node)) continue;
      seen.add(node);
      let fiber = node[Object.keys(node).find(key => key.startsWith('__reactFiber$'))];
      while (fiber && !fiber.stateNode?.state?.error) fiber = fiber.return;
      const error = fiber?.stateNode.state.error;
      console.error(`[boundary] ${node.textContent}: ${String(error?.stack ?? error).slice(0, 1200)}`);
    }
  }
  new MutationObserver(report).observe(document, { subtree: true, childList: true });
  report();
}
