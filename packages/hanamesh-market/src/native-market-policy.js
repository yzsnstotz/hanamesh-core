/** Native Discover presentation policy. No profile scanning, installation or persistence. */
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import semver from 'semver';

/** anchor is the trusted running DSH installation anchor, never a browser value. */
export function createNativeMarketPolicy({anchor,pluginManager}){
  const manager=()=>typeof pluginManager==='function'?pluginManager():undefined;
  async function compatibility(manifest){
    const current=manager();
    if(!anchor||typeof current?.listVersionExemptions!=='function')throw new Error('DSH_COMPATIBILITY_UNAVAILABLE');
    // Resolve from the host installation just as the existing version reader does.
    // Never use an AppHost copy of engines.dsh or exemption matching rules.
    const sdk=await import(pathToFileURL(createRequire(anchor).resolve('@deepseek-ai/dsh-app-boot')).href);
    if(typeof sdk.evaluatePluginCompatibility!=='function'||typeof sdk.getDshRuntimeVersion!=='function')throw new Error('DSH_COMPATIBILITY_UNAVAILABLE');
    const runtimeVersion=sdk.getDshRuntimeVersion();
    const snapshot=await current.listVersionExemptions();
    if(manager()!==current||!snapshot||!snapshot.exemptions||typeof snapshot.exemptions!=='object'||Array.isArray(snapshot.exemptions))throw new Error('DSH_COMPATIBILITY_UNAVAILABLE');
    const issue=sdk.evaluatePluginCompatibility(manifest,snapshot.exemptions,runtimeVersion);
    return issue===undefined?{compatible:true,runtimeVersion}:{compatible:false,runtimeVersion,requirements:issue.requirements,exempted:issue.exempted};
  }
  async function installation(name,version){
    const current=manager();
    if(typeof current?.listBundles!=='function')throw new Error('DSH_BUNDLES_UNAVAILABLE');
    const bundles=await current.listBundles();
    if(manager()!==current||!Array.isArray(bundles))throw new Error('DSH_BUNDLES_UNAVAILABLE');
    const bundle=bundles.find(candidate=>candidate.name===name);
    if(!bundle||!bundle.installed&&bundle.availability!=='installation')return{status:'not-installed'};
    const installedVersion=bundle.version;
    if(!bundle.installed)return{status:'provided',...(installedVersion===undefined?{}:{installedVersion})};
    if(installedVersion===undefined)return{status:'different-version'};
    if(installedVersion===version)return{status:'installed',installedVersion};
    return{status:semver.valid(installedVersion)&&semver.valid(version)&&semver.gt(version,installedVersion)?'update-available':'different-version',installedVersion};
  }
  async function gitUpdate(bundle,spec,version){
    if(bundle?.update!=='git'||typeof bundle.source!=='string'||!semver.valid(bundle.version??'')||!semver.valid(version)||!semver.gt(version,bundle.version))return null;
    if(!anchor)throw new Error('DSH_UPDATE_UNAVAILABLE');
    const sdk=await import(pathToFileURL(createRequire(anchor).resolve('@deepseek-ai/dsh-plugin-manager')).href);
    if(typeof sdk.pinnedGitOrigin!=='function')return null; // Older hosts expose no public Git-update origin capability.
    const origin=sdk.pinnedGitOrigin(bundle.source);
    return origin!==undefined&&sdk.pinnedGitOrigin(spec)===origin?{packageName:bundle.name,version,spec}:null;
  }
  /** Card verdicts for the Indexer's hostRequirement (dsh-market 18004a1 discovery-compatibility deriveHostCompatibility):
   * engines.dsh, else dsh peers, judged by the same SDK check and exemptions as the install gate (so a card never says
   * compatible where prepare refuses); dsh dependencies judged as dsh-market's rangeResult (includePrerelease). Any
   * false → incompatible, all true → compatible, else unknown. Loads the SDK and exemptions once per list. */
  async function hostJudge(){
    const current=manager();
    if(!anchor||typeof current?.listVersionExemptions!=='function')return null;
    const sdk=await import(pathToFileURL(createRequire(anchor).resolve('@deepseek-ai/dsh-app-boot')).href);
    if(typeof sdk.evaluatePluginCompatibility!=='function'||typeof sdk.getDshRuntimeVersion!=='function')return null;
    const runtimeVersion=sdk.getDshRuntimeVersion(),snapshot=await current.listVersionExemptions();
    if(manager()!==current||!snapshot?.exemptions||typeof snapshot.exemptions!=='object')return null;
    return(requirement,identity)=>{
      if(!requirement||requirement.basis==='undeclared'||!requirement.declarations?.length)return{status:'unknown',basis:requirement?'undeclared':'unavailable',requirement:null,declarations:[],runtimeVersion};
      const declarations=requirement.declarations,engine=declarations.find(row=>row.kind==='engine'),peers=declarations.filter(row=>row.kind==='peer'),outcomes=[];
      if(engine||peers.length){
        const manifest={name:identity?.name??'hanamesh-market-card',version:identity?.version??'0.0.0',...(engine?{engines:{dsh:engine.range}}:{peerDependencies:Object.fromEntries(peers.map(row=>[row.package,row.range]))})};
        try{const issue=sdk.evaluatePluginCompatibility(manifest,snapshot.exemptions,runtimeVersion);outcomes.push(issue===undefined||issue.exempted===true);}catch{outcomes.push(null);}
      }
      for(const row of declarations.filter(row=>row.kind==='dependency'))outcomes.push(semver.validRange(row.range)?semver.satisfies(runtimeVersion,row.range,{includePrerelease:true}):null);
      const status=outcomes.some(value=>value===false)?'incompatible':outcomes.every(value=>value===true)?'compatible':'unknown';
      return{status,basis:'manifest',requirement:requirement.requirement,declarations,runtimeVersion};
    };
  }
  return{compatibility,installation,gitUpdate,hostJudge};
}
