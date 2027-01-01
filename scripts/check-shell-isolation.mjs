// Node >=22.13. No network, accounts or real PTY required.
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {stripTypeScriptTypes} from 'node:module';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {runInNewContext} from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

function load(file, name, extra = {}) {
  const src = readFileSync(new URL('../'+file,import.meta.url),'utf8')
    .replace(/^import .*;$/gm,'').replace(/^export /gm,'');
  return runInNewContext(stripTypeScriptTypes(src)+'\n'+name, extra);
}
const local = load('server/shared/local-request.ts','localRequest');
const host='localhost:3001';
assert(local({host,origin:'http://'+host}));
assert(local({host:'127.0.0.1:3001'}));
for(const origin of ['null','https://other.invalid','http://localhost:3002'])
  assert(!local({host,origin}));
assert(!local({host:'other.invalid'}));
const store = new Map();
const draft=load('src/modules/shell/utils/draft.ts','shellDraft',{
  crypto:{randomUUID},sessionStorage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)}
});
const a=draft('p');
assert.equal(draft('p'),a);
const b=draft('p',true);
assert.notEqual(a,b);
// Imports are stripped in this VM. Model per-PTY snapshots, including delayed delivery.
function createShellScreen() {
  let output = '';
  return {
    write(chunk) { output += chunk; },
    resize() {},
    snapshot(receive) {
      const captured = output;
      queueMicrotask(() => receive(captured));
    },
  };
}
let timers=0;
const handle=load('server/modules/websocket/services/shell-websocket.service.ts','handleShellConnection',{
  createShellScreen,randomUUID,fs,os:{...os,homedir:()=>'/nonexistent'},path,Buffer, console,process:{cwd:process.cwd,platform:"linux",env:{PATH:'/bin'}},
  parseIncomingJsonObject:JSON.parse,WebSocket:{OPEN:1},setTimeout:()=>++timers,clearTimeout() {}
});
const terms=[];
function connect(draftId, owner='one',extra={}) {
  const ws=Object.assign(new EventEmitter(),{readyState:1,frames:[],send(s){this.frames.push(JSON.parse(s))},
    close(){this.readyState=3;this.emit('close')},
    input(data){this.emit('message',JSON.stringify({type:'input',data}))}});
  handle(ws,{resolveProviderSessionId:()=>null,spawnPty:(_,args)=>{
    const t={cmd:args.at(-1),writes:[],onData(cb){this.out=cb},onExit(cb){this.exit=cb},
      resize(){},kill(){this.killed=true},write(s){this.writes.push(s)}};
    terms.push(t);return t;
  }},owner);
  ws.emit('message',JSON.stringify({type:'init',provider:'claude',projectPath:'.',draftId,...extra}));
  return ws;
}
const old=connect(a);
assert.equal(terms.length,1,JSON.stringify(old.frames));
assert(terms[0].cmd.includes('--session-id '+a));
assert(!terms[0].cmd.includes('dangerously'));
connect(b);
assert.equal(terms.length,2);
const current=connect(a);
old.input('ignored');
current.input('ok');
assert.deepEqual(terms[0].writes,['ok']);
current.close();
terms[0].out('still ');
terms[0].out('running');
assert.equal(timers,0);
const reattached=connect(a);
assert.equal(terms.length,2);
terms[0].out(' after reconnect');
await Promise.resolve();
const replay = reattached.frames.filter(m => m.type === 'output').map(m => m.data).join('');
assert.match(replay, /\[Reconnected to existing session\]/);
assert(replay.endsWith('\x1b[Hstill running after reconnect'), JSON.stringify(replay));
assert(!terms[0].killed);
connect(a,'two');
assert.equal(terms.length,3);
connect('invalid');
assert.equal(terms.length,3);
const active=connect(a,'one',{forceRestart:true,bypassPermissions:true});
assert(terms[0].killed && terms[3].cmd.includes('--dangerously-skip-permissions'));
active.close();
assert(connect(a).frames.some(m=>m.type==='launch_mode' && m.bypass));
console.log('Local origin, session isolation, disconnect, reattach and Bypass tests passed.');
const agy=load('src/modules/shell/utils/agy.ts','({AGY_LOGIN,AGY_RUN,googleLoginUrl})',{URL});
assert.equal(agy.AGY_LOGIN,'agy login --no-browser');
assert.match(agy.AGY_RUN,/agy login --status/);
const link='https://accounts.google.com/o/oauth2/v2/auth?state=test&client_id=abc';
assert.equal(agy.googleLoginUrl('URL: '+link+'\x1b[0m\r\n'),link);
assert.equal(agy.googleLoginUrl('https://accounts.google.com.other.invalid/login'),'');
assert.equal(agy.googleLoginUrl('https://other.invalid@accounts.google.com/login'),'');
const loginOpts={provider:'plain-shell',isPlainShell:true,initialCommand:agy.AGY_LOGIN};
const first=connect(undefined,'one',loginOpts);
const t=terms.at(-1);
assert.equal(t.cmd,agy.AGY_LOGIN);
t.out(link);
const second=connect(undefined,'one',loginOpts);
const other=terms.at(-1);
assert.notEqual(t,other);
assert(!JSON.stringify(second.frames).includes(link));
first.input('test-code\r');
first.input('again\r');
assert.deepEqual(t.writes,['test-code\r']);
assert.deepEqual(other.writes,[]);
t.out('test-code');
assert(!JSON.stringify(first.frames).includes('test-code'));
second.close();
assert(other.killed && !t.killed);
t.exit({exitCode:0});
assert(first.frames.some(m=>m.type==='agy_login_exit' && m.success));
console.log('Google login, isolation, redaction and cleanup tests passed');
