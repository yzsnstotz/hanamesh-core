import test from 'node:test';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {installFailure,settledNativeInstall,tokenBadge} from '../src/market-facts.js';

const {INSTALL_FAILURE_KINDS,isInstallFailureKind}=await import(process.env.HM_MARKET_INSTALL_CONTRACT_FIXTURE
  ?pathToFileURL(process.env.HM_MARKET_INSTALL_CONTRACT_FIXTURE)
  :'@hanamesh/api-contracts/host/install-confirmation');

test('only SRX1 DSH failure kinds and bounded native codes reach the card',()=>{
  for(const kind of INSTALL_FAILURE_KINDS){
    assert.deepEqual(installFailure({packageResult:{kind},error:{code:'operation-error'}},isInstallFailureKind),{kind,code:'operation-error'});
  }
  assert.deepEqual(installFailure({kind:'raw stderr',code:'https://user@example.invalid'},isInstallFailureKind),{kind:'unknown',code:null});
  assert.deepEqual(installFailure({kind:'future-category',code:'PNPM_ERROR'},isInstallFailureKind),{kind:'unknown',code:'PNPM_ERROR'});
});
test('settles the direct DSH remote ChangeResult only after an applied or restart-required receipt',()=>{
  const success={ok:true,value:{changed:true,stage:'install',application:'restart-required'}};
  assert.deepEqual(settledNativeInstall(success,isInstallFailureKind),{state:'installed',restartRequired:true});
  const failed={ok:true,value:{changed:true,stage:'enable',application:'failed',packageResult:{kind:'disk-full'},error:{code:'operation-error'}}};
  assert.deepEqual(settledNativeInstall(failed,isInstallFailureKind),{state:'failed',kind:'disk-full',code:'operation-error'});
  assert.deepEqual(settledNativeInstall({ok:false,error:{code:'REMOTE_REFUSED'}},isInstallFailureKind),{state:'failed',kind:'unknown',code:'REMOTE_REFUSED'});
  assert.deepEqual(settledNativeInstall({ok:true,value:{changed:true,stage:'remove',application:'applied'}},isInstallFailureKind),{state:'failed',kind:'unknown',code:null});
});
test('only confirmed issuance yields a badge; exact curve values use unrounded source amounts',()=>{
  assert.equal(tokenBadge({status:'unknown',phase:'bond'}),null);
  assert.deepEqual(tokenBadge({status:'available',phase:'migrated',metadata:{token:{symbol:'HAN'}}}),{symbol:'HAN',phase:'migrated',percent:null});
  assert.deepEqual(tokenBadge({status:'available',phase:'bond',metadata:{token:{symbol:'HAN'}},sold:'750000000000000000000',sales:'1000000000000000000000'}),{symbol:'HAN',phase:'bond',percent:75});
});
