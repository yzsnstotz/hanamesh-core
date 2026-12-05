import test from 'node:test';
import assert from 'node:assert/strict';
import {accountRead,accountWrite} from '../lib/account-view.js';

test('device account routes admit only named readers and approved local actions',()=>{
  assert.equal(accountRead('recent',null),'/v1/custody/me/ledger?direction=desc&limit=50');
  assert.equal(accountRead('recent','entry'),'/v1/custody/me/ledger?direction=desc&limit=50&after=entry');
  assert.equal(accountRead('pending',null),'/v1/custody/me/pending-events?limit=50');
  assert.equal(accountRead('saved','one&principalId=other'),'/v1/registry/me/saved?limit=50&cursor=one%26principalId%3Dother');
  assert.throws(()=>accountRead('/v1/identity/devices/challenge',null));
  assert.throws(()=>accountWrite({action:'claimBoost',id:'../me/wallets'}));
  assert.deepEqual(accountWrite({action:'revokeAgent',id:'agent-1'}),{path:'/v1/identity/me/agents/revoke',body:'{"agentId":"agent-1"}'});
  assert.deepEqual(accountWrite({action:'claimBoost',id:'campaign-1'}),{path:'/v1/custody/boost/promotions/campaign-1/claim',body:'{}'});
  assert.throws(()=>accountWrite({action:'withdrawOther',id:'device-2'}));
});

test('Registry relations use owner-inferred scope and sign the exact set-state body',()=>{
  const id='00000000-0000-4000-8000-000000000019';
  assert.equal(accountRead('authorState',id),'/v1/registry/hanas/'+id+'/author-state');
  assert.equal(accountRead('authors','next'),'/v1/claim/me/claims?limit=50&after=next');
  assert.deepEqual(accountWrite({action:'setSaved',id,enabled:true}),{path:'/v1/registry/me/saved',body:JSON.stringify({hanaId:id,saved:true}),relation:{key:'hanaId',flag:'saved',id,enabled:true}});
  assert.deepEqual(accountWrite({action:'setFollowing',id,enabled:false}),{path:'/v1/registry/me/following',body:JSON.stringify({authorPrincipalId:id,following:false}),relation:{key:'authorPrincipalId',flag:'following',id,enabled:false}});
  assert.throws(()=>accountWrite({action:'setFollowing',id,enabled:'false'}));
  assert.throws(()=>accountWrite({action:'setSaved',id,enabled:false,principalId:id}));
});
