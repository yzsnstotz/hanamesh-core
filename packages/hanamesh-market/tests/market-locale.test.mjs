import assert from 'node:assert/strict'
import test from 'node:test'
import {marketMessages, marketContentLocale, marketLocalizedSelection, marketCapabilitySelection} from '../src/client-locale.js'

test('every Market locale explicitly translates the complete namespace', () => {
  assert.deepEqual(Object.keys(marketMessages).sort(), ['en','es','id','ja','ko','pt','ru','vi','zh'])
  const keys = Object.keys(marketMessages.en).sort()
  for (const messages of Object.values(marketMessages)) {
    assert.deepEqual(Object.keys(messages).sort(), keys)
    assert.ok(Object.values(messages).every(message => message.trim()))
    for (const [key, text] of Object.entries(messages)) {
      const variables = value => [...value.matchAll(/\{[a-z]+\}/gi)].map(match => match[0]).sort()
      assert.deepEqual(variables(text), variables(marketMessages.en[key]), key)
    }
  }
})

test('mapping DSH preferences to content preserves pt-BR and uses explicit fallbacks', () => {
  assert.equal(marketContentLocale('PT'), 'pt-BR')
  assert.equal(marketContentLocale('es-MX'), 'es')
  assert.equal(marketContentLocale('de'), 'en')
  const field = {byLocale: {en: 'Search code', 'pt-BR': 'Pesquisar código'}}
  assert.deepEqual(marketLocalizedSelection(field, 'pt'), {text:'Pesquisar código',locale:'pt-BR'})
  assert.deepEqual(marketLocalizedSelection(field, 'ko'), {text:'Search code',locale:'en'})
  assert.deepEqual(marketLocalizedSelection({byLocale: {ja: '検索'}}, 'ru'), {text:'',locale:null})
  assert.deepEqual(marketLocalizedSelection({byLocale: {'pt-BR': ''}}, 'pt'), {text:'',locale:'pt-BR'})
})

test('falls back to an explicitly supplied original in its actual language', () => {
  const original = {text:'作者原文',locale:'zh'}
  const field = {byLocale: {'pt-BR': 'Organiza documentos', en: 'Organizes documents'}}
  assert.deepEqual(marketLocalizedSelection(field, 'pt', original), {text:'Organiza documentos',locale:'pt-BR'})
  assert.deepEqual(marketLocalizedSelection(field, 'ko', original), {text:'Organizes documents',locale:'en'})
  assert.deepEqual(marketLocalizedSelection({byLocale: {'pt-BR': 'Organiza documentos'}}, 'ko', original), original)
})

test('capability uses the same original summary order as Web and never labels an untagged string', () => {
  const overview = {facts: {audience: {value: {byLocale: {ja:'開発者'}}, evidence: []}}}
  assert.deepEqual(marketCapabilitySelection({overview,summary:{en:'Source',zh:'作者原文'}}, 'ko'), {text:'Source',locale:'en'})
  assert.deepEqual(marketCapabilitySelection({overview,summary:{en:null,zh:'作者原文'}}, 'ko'), {text:'作者原文',locale:'zh'})
  assert.deepEqual(marketCapabilitySelection({overview,summary:'Untagged source'}, 'ko'), {text:'Untagged source',locale:null})
  assert.deepEqual(marketCapabilitySelection({overview}, 'ko'), {text:'',locale:null})
})

test('OPD2: the card line is the rating oneLiner, else the author summary in the reader language first', () => {
  const ratingSummary = {language:'zh',total:7.6,oneLiner:'整理会议资料',shortReason:'',recommendation:'',unratedReason:null,
    translations:{en:{oneLiner:'Organizes meeting notes'},ja:{oneLiner:'会議資料を整理'}}}
  const summary = {en:'Author English summary',zh:'作者写的中文简介'}
  assert.deepEqual(marketCapabilitySelection({ratingSummary,summary}, 'zh-CN'), {text:'整理会议资料',locale:'zh'})
  assert.deepEqual(marketCapabilitySelection({ratingSummary,summary}, 'ja'), {text:'会議資料を整理',locale:'ja'})
  assert.deepEqual(marketCapabilitySelection({ratingSummary,summary}, 'ru'), {text:'Organizes meeting notes',locale:'en'})
  assert.deepEqual(marketCapabilitySelection({ratingSummary:{...ratingSummary,translations:{}},summary}, 'ru'), {text:'整理会议资料',locale:'zh'})
  // Without a rating card: the author's own text in the reader's language before English (Chinese readers see Chinese).
  assert.deepEqual(marketCapabilitySelection({summary}, 'zh'), {text:'作者写的中文简介',locale:'zh'})
  assert.deepEqual(marketCapabilitySelection({summary}, 'en'), {text:'Author English summary',locale:'en'})
  assert.deepEqual(marketCapabilitySelection({summary}, 'ja'), {text:'Author English summary',locale:'en'})
  const overview = {facts: {audience: {value: {byLocale: {zh:'开发者'}}, evidence: []}}}
  assert.deepEqual(marketCapabilitySelection({overview,summary}, 'zh'), {text:'作者写的中文简介',locale:'zh'})
})
