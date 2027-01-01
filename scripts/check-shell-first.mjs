import {readFileSync} from 'node:fs';
import {strict as assert} from 'node:assert';
import {runInNewContext} from 'node:vm';
const read = p => readFileSync(new URL('../'+p, import.meta.url), 'utf8');
const ws = read('server/modules/websocket/services/shell-websocket.service.ts');
const timer = ws.match(/const minutes = Number[^;]+;[\s\S]*?: 0;/)[0];
for (const [value, expected] of [[undefined,0],['0',0],['30',1800000],['bad',0],['36000',0]]) {
  assert.equal(runInNewContext(timer+' PTY_SESSION_TIMEOUT', {process:{env:{CLOUDCLI_IDLE_MINUTES:value}}}),expected);
}
assert.match(ws,/if \(idleMs > 0\) scheduleDetachedPtyCleanup/);
assert.doesNotMatch(read('src/modules/provider-auth/ProviderLoginModal.tsx'),/--dangerously-skip-permissions/);
const body = ws.split('function wantsBypass(message: ShellIncomingMessage): boolean {')[1].split('\n}')[0];
const allow = message => runInNewContext('(() => {'+body+'})()', {message});
const request = {provider:'claude', forceRestart:true, bypassPermissions:true};
assert.equal(allow(request), true);
for (const change of [{forceRestart:false}, {bypassPermissions:undefined}, {bypassPermissions:'true'},
  {bypassPermissions:false}, {provider:'codex'}, {isPlainShell:true}, {initialCommand:'claude /login'}]) {
  assert.equal(allow({...request,...change}),false);
}
assert.match(ws, /bypass: existingSession.bypass/);
assert.match(ws, /wantsBypass\(message\) \? ' --dangerously-skip-permissions'/);
assert.doesNotMatch(read('server/modules/providers/list/claude/claude-auth.provider.ts'),/credentials\.json|readFile/);
const workspace = read('src/modules/project-workspace/WorkspaceMain.tsx');
for (const component of ['ChatInterface', 'StandaloneShell', 'AntigravityLogin']) {
  assert(workspace.includes('<' + component));
}
assert.doesNotMatch(workspace, /requestedTab === 'chat'/);
const tabs = read('src/modules/project-workspace/WorkspaceTabs.tsx');
assert.match(tabs, /tabs.chat/);
assert.match(tabs, /tabs.shell/);
const runtime = read('server/modules/providers/list/claude/claude-runtime.provider.ts');
assert.doesNotMatch(runtime, /shellOnly|SDK chat disabled/);
assert.match(runtime, /buildClaudeSdkEnv/);
assert.match(read('src/modules/project-workspace/hooks/useProjectsState.ts'),/return 'shell';/);
console.log('Shell-first checks passed');
