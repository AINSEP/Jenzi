import { describe, expect, it } from 'vitest';
import { runAgentPluginsContract } from '../src/testing/contract';
import { createMemoryHarness } from '../src/testing/memory-harness';
import { createJiniHarness } from '../src/testing/jini-harness';

runAgentPluginsContract({ describe, it, expect }, 'memory double', createMemoryHarness);
runAgentPluginsContract({ describe, it, expect }, 'real Jini lifecycle adapter', createJiniHarness);
