import {readFileSync} from 'node:fs';
import {strict as assert} from 'node:assert';
import {runInNewContext} from 'node:vm';
const read = p => readFileSync(new URL('../'+p, import.meta.url), 'utf8');
const ws = read('server/modules/websocket/services/shell-websocket.service.ts');
const timer = ws.match(/const minutes = Number[^;]+;[\s\S]*?: 0;/)[0];
for (const [value, expected] of [[undefined,0],['0',0],['30',1800000],['bad',0],['36000',0]]) {
  assert.equal(runInNewContext(timer+' PTY_SESSION_TIMEOUT', {process:{env:{CLOUDCLI_IDLE_MINUTES:value}}}),expected);
}
assert.match(ws,/if \(PTY_SESSION_TIMEOUT > 0\) scheduleDetachedPtyCleanup/);
for (const src of [ws, read('src/modules/provider-auth/ProviderLoginModal.tsx')])
  assert.doesNotMatch(src,/--dangerously-skip-permissions/);
assert.doesNotMatch(read('server/modules/providers/list/claude/claude-auth.provider.ts'),/credentials\.json|readFile/);
assert.doesNotMatch(read('src/modules/project-workspace/WorkspaceMain.tsx'),/<ChatInterface/);
assert.match(read('src/modules/project-workspace/hooks/useProjectsState.ts'),/return 'shell';/);
console.log('Shell-first checks passed');
