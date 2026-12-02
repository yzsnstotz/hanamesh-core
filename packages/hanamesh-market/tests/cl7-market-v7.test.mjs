import test from 'node:test';
import assert from 'node:assert/strict';
import {loadClient} from './fixtures/client-loader.mjs';

const text=node=>node==null?'':Array.isArray(node)?node.map(text).filter(Boolean).join(' '):typeof node==='object'?text(node.children):String(node);
function find(node,predicate){if(!node)return;if(Array.isArray(node)){for(const child of node){const found=find(child,predicate);if(found)return found;}return;}if(typeof node==='object'){if(predicate(node))return node;return find(node.children,predicate);}}
const item={hanaId:'fixture',displayName:'Fixture',publisher:{name:'Author'},overview:{does:{zh:'整理资料',en:'Organize sources',ja:'資料を整理する'},facts:{},evidence:[]},score:{status:'scored',displayTotal:8.4,displayScale:10,rulesVersion:'hanamesh-initial-v1',dimensions:{quality:80,popularity:null,maintenance:90},missing:[{key:'stars',reason:'没有观测'}],evidence:[]},trustBadges:[],featured:[]};
test('CL7 shared phase, domain/subdivision facets and listed total remain exact optional provider facts',async()=>{
 const m=await loadClient(),facts={phase:'growth',total:19,domains:[{id:'code',name:'编程开发',count:19}],subdivisions:[{id:'testing',name:'测试验证',count:7}]};
 const insufficient={...item,hanaId:'unscored',score:{status:'insufficient',total:null}};
 const store=m.createNativeMarketListing({readPage:async()=>({items:[item,insufficient],page:1,totalPages:1,nativeBundles:[],...facts})});await store.load({});
 assert.deepEqual(store.snapshot().items,[item,insufficient]);
 for(const [key,value]of Object.entries(facts))assert.deepEqual(store.snapshot()[key],value,key);store.dispose();
});
