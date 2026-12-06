import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {test} from 'node:test';
import {actionFixture} from './action-fixture.mjs';
test('browser use does not bleed into other chats or shell windows', {timeout:100_000}, async t => {
  const {page,profile,isolated} = await actionFixture(t, {scratchRoot:process.env.JENZI_TEST_SCRATCH_ROOT,sandbox:true});
  const ainsep = join(isolated.home,'.local/share/ainsep');
  const calls = join(ainsep,'calls.jsonl');
  const entry = join(ainsep,'stub.mjs');
  const launches = join(dirname(profile),'launches.jsonl');
  await mkdir(ainsep,{recursive:true});
  await writeFile(entry,(await readFile(new URL('./fixtures/ainsep-roster.mjs',import.meta.url),'utf8')).replace('process.argv[2]',JSON.stringify(calls)));
  await writeFile(join(ainsep,'companion.json'),JSON.stringify({schema:1,node:process.execPath,entry}));
  const first = await page();
  const second = await first.context().newPage();
  await second.goto(first.url());

  const localThread = randomUUID(), otherThread = randomUUID(), firstWindow = randomUUID(), secondWindow = randomUUID();
  async function probe(tab,windowId,threadId,message,{previousReplyId,use=false}={}) {
    const target = randomUUID(), replyId = randomUUID();
    const prompt = message + '\nFixture tool roster ' + target + (use ? '\nFixture uses connector ' + target : '');
    const result = await tab.evaluate(async input => {
      const response = await fetch('/api/tools/call',{method:'POST',headers:{'content-type':'application/json',accept:'text/event-stream'},
        body:JSON.stringify({tool:'agent.reply',input})});
      return {status:response.status, stream:await response.text()};
    },{windowId,threadId,replyId,previousReplyId,prompt,message:prompt,preferSubagents:false,selection:{agentId:'claude',model:'claude-sonnet-fixture'}});
    assert.equal(result.status,200,JSON.stringify(result));
    assert.match(result.stream,/^event: end$/m);
    const row = (await readFile(launches,'utf8')).trim().split('\n').map(JSON.parse).find(x=>x.rosterTarget===target);
    assert.ok(row && !row.rosterError,JSON.stringify(row));
    const offered = row.roster['jenzi-ainsep']?.includes('browser_handoff') ?? false;
    t.diagnostic(JSON.stringify({windowId,threadId,message,previousReplyId,offered}));
    return {replyId,offered};
  }
  async function seed() {
    const seeded = await probe(first,firstWindow,localThread,'Use Chrome to inspect the result.',{use:true});
    return seeded.replyId;
  }
  const previousReplyId = await seed();
  const observed = JSON.parse((await readFile(calls,'utf8')).trim());
  assert.deepEqual(observed,{name:'browser_snapshot',arguments:{tabId:1}});
  assert.equal((await probe(first,firstWindow,otherThread,'What about the second result?',{previousReplyId})).offered,false);
  assert.equal((await probe(second,secondWindow,randomUUID(),'What about the second result?',{previousReplyId})).offered,false);
  const latest = await seed();
  const sameThreadDifferentWindow = await probe(second,secondWindow,localThread,'What about the second result?',{previousReplyId:latest});
  assert.equal(sameThreadDifferentWindow.offered,false,'Changing only the shell window must not copy browser-tool carryover');
  assert.deepEqual((await readFile(calls, 'utf8')).trim().split('\n').map(JSON.parse), [observed, observed]);
});
