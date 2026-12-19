# Tool failures on fresh React and Expo apps

## Workspace writes

Done for the catalog discrepancy in `85cda22` and `12d6547`. The live-chat error texts were unavailable, so the 31 canonical write failures and 13 aliased write failures cannot be attributed to this discrepancy from the counts alone.

1. A model following the documented legacy file map can encounter an array-only catalog.
2. The description and handler already accept file maps, and MCP registration supplied its own union.
3. The engine catalog used the same shallow schema that the handler uses after converting maps to arrays.
4. The shallow Jini capability validator needs one type for each input field.
5. Root, Jenzi app layer. The host projected a JSON Schema union in one transport and used its normalized input schema for the other catalog.

Both model-facing paths now get the same file shape union and sample batch. The handler still validates normalized batches and uses the original revision and build gates. The React and Expo fixtures check discovery, then verify that a legacy map produces the returned revision and exact saved text.

## Hashed workspace aliases

Coverage added in `a71524d`. The live failure root remains open. The fixtures create separate fresh React and Expo apps, describe each operation, refresh the real MCP list and invoke the reported wire names. The expected results are an empty test inventory, a persisted source revision and a read of the saved entry. An empty test inventory is a successful tool result on a fresh app.

1. A hashed name denotes a concrete MCP tool, while Jenzi registers the canonical ID.
2. Jini's `@jini-ai/mcp` tool publisher adds the concrete descriptor after a successful `describe_tool`.
3. The name map and handler index belong to that MCP process.
4. A client needs the current list to see a newly published tool. The prior test fixture fetched the list only at startup.
5. Root of the coverage gap, test fixture layer. The fixture drove the delegated gateways without exercising newly published concrete tools.

Jini's installed `dist/server/tool-server.js` and `dist/server/tools/delegated-tool.js` show the intended publication and canonical dispatch. They do not identify why the reported live calls failed. The probe retains the canonical authorization and approval path and introduces no alias mappings in Jenzi.

### Jini gaps

- Investigate `@jini-ai/mcp` concrete workspace tool discovery and execution across native client turns. Capture whether the failed wire name was present in the current tools list and whether its canonical request reached the daemon. The aggregate failure counts alone do not establish a package defect.

## Server logs

Done for the filter guidance in `4e91469`. The eight live failures cannot be attributed to this gap without their error texts.

1. The description omitted the severity, timestamp and limit filters that agents can send.
2. Jenzi retained Jini's filter schema but supplied its own description.
3. The replacement focused on reference search and the active app boundary.
4. The replacement had no example showing a valid filtered read.
5. Root, Jenzi app layer. The adapter published application-specific guidance without carrying over the underlying filter contract and capture semantics.

The catalog and registration now publish the supported filters and a recent-error example. The fixture on each fresh platform checks discovery, retrieves the expected incident, and verifies app scoping without an approval.

## Verification

- Scoped `tsrs -p tsconfig.json --noEmit` and `oxlint` passed in `apps/shell`. Dependencies were installed with the pinned pnpm 9.0.0 and lifecycle scripts disabled.
- The two edited test files register 14 cases before and 19 after, including parameterized cases. No local tests or builds ran. The draft-first workflow did not record a separate failing CI run before the fixes. GitHub PR #31 carries the CI result for the resulting branch.
- The Cloud workspace provided installed Jini packages and had no sibling Jini checkout. No Jini files were edited.
