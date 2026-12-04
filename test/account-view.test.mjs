import test from 'node:test';
import assert from 'node:assert/strict';
import {accountRead,accountWrite} from '../lib/account-view.js';

test('device account routes admit only named readers and approved local actions',()=>{
  assert.equal(accountRead('recent',null),'/v1/custody/me/ledger?limit=6');
  assert.equal(accountRead('pending',null),'/v1/custody/me/pending-events?limit=50');
  assert.equal(accountRead('saved','one&principalId=other'),'/v1/registry/me/saved?cursor=one%26principalId%3Dother');
  assert.throws(()=>accountRead('/v1/identity/devices/challenge',null));
  assert.throws(()=>accountWrite({action:'claimBoost',id:'../me/wallets'}));
  assert.deepEqual(accountWrite({action:'revokeAgent',id:'agent-1'}),{path:'/v1/identity/me/agents/revoke',body:'{"agentId":"agent-1"}'});
  assert.deepEqual(accountWrite({action:'claimBoost',id:'campaign-1'}),{path:'/v1/custody/boost/promotions/campaign-1/claim',body:'{}'});
  assert.throws(()=>accountWrite({action:'withdrawOther',id:'device-2'}));
});
