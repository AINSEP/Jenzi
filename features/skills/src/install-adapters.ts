// Tovu apps/website/src/features/skills/install-adapters.ts binds the published installer ports.
import yauzl from 'yauzl';
import { load, FAILSAFE_SCHEMA } from 'js-yaml';
import { createNodeSkillFilesystem, createYauzlSkillArchiveReader, type YamlReaderPort } from '@jini-ai/agentic/skills/install';

export const filesystem = createNodeSkillFilesystem({});
export const archiveReader = createYauzlSkillArchiveReader({ yauzl });
export const yamlReader: YamlReaderPort = { read: ({ yaml }) => load(yaml, { schema: FAILSAFE_SCHEMA }) };
