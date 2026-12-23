import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source=readFileSync(new URL('../overpass-guard.js',import.meta.url),'utf8');
const calls=[];
const nativeFetch=async(input,init)=>{
  calls.push({input,body:init.body});
  return {ok:true,status:200,json:async()=>({elements:[{id:init.body}]})};
};
const window={fetch:nativeFetch};
const sandbox={window,location:{href:'https://example.test/'},URL,setTimeout,clearTimeout,console};
vm.runInNewContext(source,sandbox);

const endpoint='https://overpass-api.de/api/interpreter';
// allSettled is attached at once so an early rejection is never unhandled.
const settle=promise=>Promise.allSettled([promise]).then(([result])=>result);
const one=settle(window.fetch(endpoint,{method:'POST',body:'data=records'}));
await new Promise(resolve=>setTimeout(resolve,30));
const two=settle(window.fetch(endpoint,{method:'POST',body:'data=records+cafes'}));
await new Promise(resolve=>setTimeout(resolve,30));
const three=settle(window.fetch(endpoint,{method:'POST',body:'data=records+cafes+vintage'}));

const [a,b,c]=await Promise.all([one,two,three]);
assert.equal(a.reason?.name,'SupersededError','A replaced search must not look like an empty success');
assert.equal(b.reason?.name,'SupersededError');
assert.equal((await c.value.json()).elements[0].id,'data=records+cafes+vintage');
assert.deepEqual(calls.map(call=>call.body),['data=records+cafes+vintage'],'Only the settled layer selection should reach Overpass');

// A nearby search and the statewide refresh start together on load. Both must run, nearby first.
calls.length=0;
const base=window.fetch(endpoint,{method:'POST',body:'data=statewide',lane:'statewide'});
const near=window.fetch(endpoint,{method:'POST',body:'data=near'});
await Promise.all([base,near]);
assert.deepEqual(calls.map(call=>call.body),['data=near','data=statewide']);

console.log('Overpass guard passed: rapid changes coalesce, replaced searches are reported, and the statewide refresh is never dropped.');
