import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export const file = 'web/src/native.js';
export const initial = 'export default "before";\n';
export const agent = 'export default "agent";\n';
export const owner = 'export default "owner";\n';

/** Port the verifier's Codex receipts, then replay the equivalent vendor JSON for agy and Claude. */
export async function installNativeEdges({ profile }) {
  const scratch = dirname(profile);
  const marker = /Native edge (owner-before|shell-delete|shell-edit|shell-read|shell-failed|shell-overlap)/;
  const constants = `
    const file = ${JSON.stringify(file)}, initial = ${JSON.stringify(initial)};
    const agent = ${JSON.stringify(agent)}, owner = ${JSON.stringify(owner)};
    if (readFileSync(file, 'utf8') !== initial) process.exit(7);
    const shell = which.startsWith('shell-');
    const command = which === 'shell-delete' ? 'unlink ' + file : 'fixture ' + which;
    const mutate = () => {
      if (which === 'shell-delete' || which === 'shell-overlap') unlinkSync(file);
      if (['owner-before', 'shell-edit', 'shell-failed'].includes(which)) writeFileSync(file, agent);
      if (which === 'owner-before') writeFileSync(file, owner);
    };
  `;
  const codex = join(scratch, 'bin/codex');
  const codexSource = await readFile(codex, 'utf8');
  const codexMarker = 'const prompt = Buffer.concat(chunks).toString();';
  assert.ok(codexSource.includes(codexMarker));
  await writeFile(codex, codexSource.replace('appendFileSync, readFileSync', 'appendFileSync, readFileSync, writeFileSync, unlinkSync')
    .replace(codexMarker, codexMarker + `
      const which = ${marker}.exec(prompt)?.[1];
      if (which) {
        ${constants}
        const emit = e => console.log(JSON.stringify(e));
        emit({type:'thread.started',thread_id:randomUUID()});
        emit({type:'turn.started'});
        const item = shell ? {id:'edit',type:'command_execution',command}
          : {id:'edit',type:'file_change',changes:[{path:file,kind:'update'}]};
        // The verifier's deletion has a completion frame only.
        if (which !== 'shell-delete') emit({type:'item.started',item:{...item,status:'in_progress'}});
        mutate();
        if (which === 'shell-overlap') {
          const deadline = Date.now() + 15_000;
          for (;;) {
            try { readFileSync(${JSON.stringify(join(scratch, 'owner-saved'))}); break; }
            catch (error) { if (error.code !== 'ENOENT' || Date.now() >= deadline) throw error; }
            await new Promise(resolve => setTimeout(resolve, 25));
          }
        }
        emit({type:'item.completed',item:{...item,status:'completed',
          ...(shell ? {aggregated_output:'',exit_code:which === 'shell-failed' ? 1 : 0} : {})}});
        emit({type:'item.completed',item:{id:'final',type:'agent_message',text:'Fixture ended.'}});
        emit({type:'turn.completed',usage:{input_tokens:1,output_tokens:1}});
        process.exit(0);
      }
    `));
  const agy = join(scratch, 'discovery-bin/agy');
  await writeFile(agy, (await readFile(agy, 'utf8')) + `
    else if (args[0] === 'models') console.log('[]');
    else if (args.includes('-p')) {
      const which = ${marker}.exec(args.at(-1))?.[1];
      if (!which) process.exit(8);
      const {readFileSync,writeFileSync,unlinkSync}=await import('node:fs');
      const {randomUUID}=await import('node:crypto');
      ${constants}
      const emit = e => console.log(JSON.stringify(e));
      const tool = {conversation_id:randomUUID(),step_index:1,step_type:'tool'};
      const info = shell ? {name:'run_command',parameters:{CommandLine:command}}
        : {name:'replace_file_content',parameters:{TargetFile:file,TargetContent:initial,ReplacementContent:agent}};
      emit({event:'init',init:{model:'Fixture'}});
      emit({event:'step_update',step_update:{...tool,state:'ACTIVE',tool_info:info}});
      mutate();
      emit({event:'step_update',step_update:{...tool,state:'DONE',tool_info:{...info,output:'Done'}}});
      emit({event:'result',result:{status:'SUCCESS',response:'Fixture ended.'}});
    }
  `);
  const claude = join(scratch, 'bin/claude');
  const claudeSource = await readFile(claude, 'utf8');
  const claudeMarker = 'const answer =';
  assert.ok(claudeSource.includes(claudeMarker));
  await writeFile(claude, claudeSource.replace('readFileSync,', 'readFileSync, unlinkSync,').replace(claudeMarker, `
      const which = ${marker}.exec(prompt)?.[1];
      if (which) {
        ${constants}
        const id = 'native-edge';
        const name = shell ? 'Bash' : 'Write';
        const input = shell ? { command } : { file_path:file, content:agent };
        emit({type:'assistant',session_id:session,message:{id:randomUUID(),role:'assistant',model:'claude-sonnet-fixture',
          stop_reason:'tool_use',content:[{type:'tool_use',id,name,input}]}});
        mutate();
        emit({type:'user',session_id:session,message:{role:'user',
          content:[{type:'tool_result',tool_use_id:id,content:'Done',is_error:which === 'shell-failed'}]}});
      }
    ` + claudeMarker));
}
