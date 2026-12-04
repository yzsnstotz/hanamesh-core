import test from 'node:test';
import assert from 'node:assert/strict';
import {installFailure,tokenBadge} from '../src/market-facts.js';

test('only DSH failure kinds and bounded technical codes reach the card',()=>{
  assert.deepEqual(installFailure({packageResult:{kind:'network'},error:{code:'PNPM_NETWORK'}}),{kind:'network',code:'PNPM_NETWORK'});
  assert.deepEqual(installFailure({kind:'raw stderr',code:'https://user@example.invalid'}),{kind:'unknown',code:null});
});
test('only confirmed issuance yields a badge; exact curve values use unrounded source amounts',()=>{
  assert.equal(tokenBadge({status:'unknown',phase:'bond'}),null);
  assert.deepEqual(tokenBadge({status:'available',phase:'migrated',metadata:{token:{symbol:'HAN'}}}),{symbol:'HAN',phase:'migrated',percent:null});
  assert.deepEqual(tokenBadge({status:'available',phase:'bond',metadata:{token:{symbol:'HAN'}},sold:'750000000000000000000',sales:'1000000000000000000000'}),{symbol:'HAN',phase:'bond',percent:75});
});
