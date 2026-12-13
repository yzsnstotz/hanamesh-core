import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {dirname,join} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';

const require = createRequire(new URL('./market-detail-browser/package.json', import.meta.url));
const {chromium} = require('playwright-core');
const client = fileURLToPath(new URL('../../lib/client.js', import.meta.url));
const theme = require.resolve('@hanamesh/theme/components.css');
const react = join(dirname(require.resolve('react/package.json')), 'umd/react.development.js');
const reactDom = join(dirname(require.resolve('react-dom/package.json')), 'umd/react-dom.development.js');
const origin = 'http://market-client.test';
const website = 'https://market-fixture.test';
const screenshot = website+'/screenshot.png';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+XkZkAAAAASUVORK5CYII=', 'base64');
const item = {
  hanaId:'00000000-0000-4000-8000-000000000019',
  displayName:'Market click fixture',
  publisher:{name:'Catalog author'},
  summary:{zh:'列表中的简介'},
  screenshots:[screenshot],
  oneClickInstall:{allowed:true},
  installMethods:[{channel:'dsh',target:{source:'npm',name:'market-click-fixture',version:'1.2.3'}}],
  nativeInstallation:{status:'not-installed'},
};

async function openMarket(t, slot) {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:1024,height:800}});
  page.setDefaultTimeout(4000);
  const detailReads = [];
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.href === origin+'/') return route.fulfill({contentType:'text/html',body:'<meta charset="utf-8"><div id="market"></div>'});
    if (url.href === screenshot) return route.fulfill({contentType:'image/png',body:png});
    if (url.origin === website && url.pathname === '/hana/'+item.hanaId)
      return route.fulfill({contentType:'text/html',body:'<main>Embedded website detail</main>'});
    assert.equal(url.origin, origin);
    if (url.pathname === '/api/hanamesh/core/state') return route.fulfill({json:{serverOrigin:origin,session:{bound:false}}});
    const name = url.pathname.replace('/api/hanamesh/market/', '');
    const payloads = {
      settings:{settings:{websiteOrigin:website,serverOrigin:origin}},
      'claim-status':{claimable:true},
      catalog:{items:[item],total:1,page:1,totalPages:1,paginationReset:false,nextCursor:null,nativeBundles:[],facets:{all:1,subdivisions:[]}},
      'discovery/domains':{domains:[]},
      'discovery/list-fields':{items:[]},
      'discovery/featured':{items:[item]},
      popularity:{items:[]},
      'market-history':{items:[]},
      'market-rows':{items:[]},
      'market-summary':{uses7d:0,users30d:0,bond:0,migrated:0},
    };
    if (name === 'item') {
      detailReads.push(url.searchParams.get('itemId'));
      return route.fulfill({json:{...item,publisher:{name:'Detail author'},summary:{zh:'详情的一句话'}}});
    }
    assert.ok(Object.hasOwn(payloads,name), name);
    return route.fulfill({json:payloads[name]});
  });
  await page.goto(origin);
  await page.addStyleTag({path:theme});
  await page.addScriptTag({path:react});
  await page.addScriptTag({path:reactDom});
  await page.evaluate(() => {
    window.__ModuleLoader__ = {
      load({factory}) {
        window.marketFixtureClient = factory(name => {
          if (name === 'react') return window.React;
          if (name === '@deepseek-ai/dsh-client-ui-primitives') return {Modal:()=>null};
          throw new Error('Unexpected client module '+name);
        });
      },
    };
  });
  await page.addScriptTag({path:client});
  await page.evaluate(slotName => {
    const views = new Map();
    window.marketFixtureClient.apply({
      effect(run){run();},
      slots:{
        inject(_slot, run){run();},
        register(options, View){views.set(options.name, View);},
      },
    });
    const owner = {install(){}};
    ReactDOM.createRoot(document.getElementById('market')).render(React.createElement(views.get(slotName), owner));
  }, slot);
  return {page,detailReads,errors};
}

async function assertDetail(page) {
  const detail = page.locator('.hm-m-detail');
  await detail.waitFor({state:'visible'});
  await detail.getByText(item.displayName,{exact:true}).waitFor();
  await detail.getByText('Detail author',{exact:true}).waitFor();
  await detail.getByText('详情的一句话',{exact:true}).waitFor();
  assert.equal(await detail.locator('.dm-dshots img').getAttribute('src'),screenshot);
  const actions = detail.locator('.dm-primary-actions');
  assert.match(await actions.getByRole('button',{name:'安装',exact:true}).getAttribute('class'),/\bpri\b/);
  await actions.getByRole('button',{name:'收藏',exact:true}).waitFor();
  assert.equal(await detail.getByRole('link',{name:'在浏览器打开 ↗'}).getAttribute('href'),website+'/hana/'+item.hanaId);
  const claim = detail.getByRole('link',{name:'你是作者？去网站认领 ↗'});
  assert.equal(await claim.getAttribute('href'),website+'/claim/'+item.hanaId);
  assert.equal(await claim.getAttribute('target'),'_blank');
  assert.equal(await claim.getAttribute('rel'),'noopener noreferrer');
  assert.equal(await detail.locator('iframe').getAttribute('src'),website+'/hana/'+item.hanaId+'?embed=dsh&lang=zh');
  await detail.getByRole('button',{name:'返回市场'}).click();
  await page.locator('[data-market-entry]').waitFor();
  assert.equal(await detail.count(),0);
}

for (const slot of ['hanamesh.tab', 'plugins.tab']) {
  test(`clicking a visible plugin name opens native details in ${slot}`, async t => {
    const {page,detailReads,errors} = await openMarket(t,slot);
    const card = page.locator('[data-market-entry]');
    const title = card.getByText(item.displayName,{exact:true});
    await card.waitFor();
    await title.click();
    await assertDetail(page).catch(async error => {
      const target = await title.evaluate(name => {
        const box = name.getBoundingClientRect();
        const cover = name.closest('article').querySelector('.mk-cover');
        return {nameTag:name.tagName, hit:document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)?.className,
                coverHeight:cover?.getBoundingClientRect().height};
      }).catch(() => null);
      t.diagnostic(JSON.stringify({target,detailReads,errors}));
      throw error;
    });
    assert.deepEqual(detailReads,[item.hanaId]);
    await title.focus();
    await title.press('Enter');
    await assertDetail(page);
    assert.deepEqual(detailReads,[item.hanaId,item.hanaId]);
    await card.locator('.dm-shots img').click();
    const preview = page.locator('.dm-lb');
    await preview.waitFor();
    await preview.getByRole('button',{name:'关闭'}).click();
    await card.locator('.dm-ico').click();
    assert.equal(await card.getByRole('menu').locator('a').getAttribute('href'),website+'/hana/'+item.hanaId);
    assert.equal(await page.locator('.hm-m-detail').count(),0);
    assert.deepEqual(detailReads,[item.hanaId,item.hanaId]);
    await card.locator('.dm-desc').click();
    await assertDetail(page);
    assert.deepEqual(detailReads,[item.hanaId,item.hanaId,item.hanaId]);
    assert.deepEqual(errors,[]);
  });
}

test('clicking a starter plugin name opens the same native detail', async t => {
  const {page,detailReads} = await openMarket(t,'hanamesh.tab');
  await page.locator('[data-domain=office]').click();
  const starter = page.locator('[data-starter-record]').getByText(item.displayName,{exact:true});
  await starter.click();
  await assertDetail(page);
  assert.deepEqual(detailReads,[item.hanaId]);
});
