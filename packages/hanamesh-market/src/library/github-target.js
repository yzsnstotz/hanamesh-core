import { AppHostError, requireCondition } from '../errors.js';
import semver from 'semver';

const npmName=value=>typeof value==='string'&&value.length<=214&&/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/.test(value);
// A Git target is installed from its own repository, so its manifest name may carry capitals; npm refuses those.
const gitPackageName=value=>typeof value==='string'&&npmName(value.toLowerCase());
const own=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).every(key=>keys.includes(key));

/** Encode a reviewed immutable target for the official DSH CLI's native pnpm Git path. */
export function pinnedGithubSpec(repository,commit,subdirectory){
  requireCondition(typeof repository==='string'&&/^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\/[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(repository),
    'INVALID_INPUT','GitHub installation requires an owner/repository identity.');
  requireCondition(typeof commit==='string'&&/^[0-9a-f]{40}$/i.test(commit),'INVALID_INPUT','GitHub installation requires a full commit SHA.');
  requireCondition(subdirectory===undefined||subdirectory===null||(typeof subdirectory==='string'&&subdirectory.length>0&&
    subdirectory.split('/').every(part=>part!=='.'&&part!=='..'&&/^[A-Za-z0-9_@+.-]+$/.test(part))),
    'INVALID_INPUT','GitHub installation requires a relative repository subdirectory.');
  return `github:${repository}#${commit.toLowerCase()}${subdirectory?'&path:'+subdirectory:''}`;
}

/** The Indexer's package target is a data selector, never an executable command. */
export function packageInstallTarget(value){
  const github=value?.source==='github';
  requireCondition(own(value,github?['source','repo','ref','path','packageName','allowBuild']:['source','name','version','allowBuild'])&&
    (github||value.source==='npm')&&(github?gitPackageName(value.packageName):npmName(value.name))&&
    Array.isArray(value.allowBuild)&&value.allowBuild.every(entry=>typeof entry==='string'&&entry.length>0&&entry.length<=2048&&!/[\s\u0000-\u001f\u007f-\u009f]/u.test(entry)),
    'INVALID_INPUT','Invalid catalog package installation target.');
  if(github){
    requireCondition(value.path===null||typeof value.path==='string','INVALID_INPUT','GitHub path must be a relative path or null.');
    pinnedGithubSpec(value.repo,value.ref,value.path);
    return{source:'github',repo:value.repo,ref:value.ref.toLowerCase(),path:value.path,packageName:value.packageName,allowBuild:[...value.allowBuild]};
  }
  requireCondition(typeof value.version==='string'&&value.version.length<=128&&semver.valid(value.version)===value.version,
    'INVALID_INPUT','npm target version must be the exact version fixed at collection.');
  return{source:'npm',name:value.name,version:value.version,allowBuild:[...value.allowBuild]};
}

export const installTargetName=target=>target.source==='github'?target.packageName:target.name;
const folder=path=>(path??'').replace(/^\/|\/$/g,'').toLowerCase();
function gitSource(source){
  const match=/^(?:github:|(?:git\+)?https:\/\/github\.com\/|git\+ssh:\/\/git@github\.com\/|git@github\.com:)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?(?:#(.*))?$/i.exec(source);
  return match&&{repo:match[1].toLowerCase(),path:folder(match[2]?.split('&').find(part=>part.startsWith('path:'))?.slice(5))};
}
/** The npm name a bundle was installed under, or null. Without a source DSH can still say so: it ships the package
 * itself, or updates it from the registry under its own name. */
export function npmInstallName({name,source,availability,update}){
  if(typeof source!=='string')return availability==='installation'||update==='registry'?name:null;
  return source===name||source.startsWith(name+'@')&&!/^(?:file|link|https?|git)/i.test(source.slice(name.length+1))?name:null;
}
/** Whose plugin an installed bundle is: 'own' (this card's), 'other', or 'unknown'. A plugin is its repository and
 * folder, never its name. An npm install is the card the server names as the package's owner in `owners`. Without
 * that table, or when it names nobody, only the server's proof on the card itself counts. */
export function installedCard(bundle,item,target,owners=null){
  const npm=npmInstallName(bundle);
  if(npm!==null){
    const owner=owners?.get(npm);if(owner)return owner===item.hanaId?'own':'other';
    return item.installMethods.some(method=>method.target?.source==='npm'&&method.target.name===npm&&method.npmOwnership?.status==='matched')?'own':'unknown';
  }
  if(typeof bundle.source!=='string')return'unknown';
  const git=gitSource(bundle.source);if(!git)return'other';
  const repo=target.source==='github'?target.repo:item.githubRepo,path=target.source==='github'?target.path:item.repoSubdirectory;
  if(typeof repo!=='string')return'unknown';
  return git.repo===repo.toLowerCase()&&git.path===folder(path)?'own':'other';
}
/** The former repository address to look up when only the repository differs from the card's; its folder is the card's. */
export function otherRepository(bundle,item,target){
  const git=typeof bundle?.source==='string'?gitSource(bundle.source):null;
  const repo=target.source==='github'?target.repo:item.githubRepo,path=target.source==='github'?target.path:item.repoSubdirectory;
  return git&&typeof repo==='string'&&git.repo!==repo.toLowerCase()&&(path===undefined||git.path===folder(path))?{from:git.repo,to:repo.toLowerCase()}:null;
}
/** DSH keeps one bundle per package name. Where file names ignore case, two spellings share one folder as well. */
export function namedBundle(rows,name,platform=process.platform){
  return rows.find(row=>row.name===name)??(['darwin','win32'].includes(platform)
    ?rows.find(row=>row.installed&&typeof row.name==='string'&&row.name.toLowerCase()===name.toLowerCase()):undefined);
}
export const sameInstallTarget=(left,right)=>JSON.stringify(packageInstallTarget(left))===JSON.stringify(packageInstallTarget(right));
export const catalogInstallationAllowed=item=>Array.isArray(item?.installMethods)&&item?.oneClickInstall?.allowed===true;
export function catalogInstallProjection(item) {
  const targets = [];
  if (!catalogInstallationAllowed(item)) return {item, targets};

  let rejected = false;
  const installMethods = item.installMethods.map(method => {
    if (!['hanamesh', 'dsh'].includes(method.channel) || !method.target) return method;
    try {
      targets.push(packageInstallTarget(method.target));
      return method;
    } catch (error) {
      if (!(error instanceof AppHostError) || error.code !== 'INVALID_INPUT') throw error;
      rejected = true;
      const displayMethod = {...method};
      delete displayMethod.target;
      return displayMethod;
    }
  });
  if (!rejected) return {item, targets};
  return {
    item: {
      ...item,
      installMethods,
      oneClickInstall: targets.length ? item.oneClickInstall : {allowed: false, reason: 'no-install-method'},
    },
    targets,
  };
}
