// Market native confirmation and catalog invariants.
export const cases=[
{id:'DT7-legacy-verdict-discarded',file:'src/library/suite.js',from:'if(declaration.legacy)return{...declaration.legacy,',to:'if(false)return{...declaration.legacy,',test:'tests/suite-legacy.test.mjs',pattern:'DT7 current runtime forwards Core legacy verdict installed',reason:/Expected values to be strictly equal/},
{id:'MC01-exact-page-size',file:'src/catalog.js',from:"limit:50,sort,searchMode",to:"limit:51,sort,searchMode",test:'test/catalog.test.mjs',pattern:'.*',reason:/Expected values to be strictly equal/},
{id:'MC02-confirmation-replay',file:'src/service.js',from:'reviews.delete(reviewId);ensure(review.revision',to:'void reviewId;ensure(review.revision',test:'test/host.test.mjs',pattern:'native prepare and confirm',reason:/Missing expected rejection/},
{id:'MC04-compatibility-bypassed',file:'src/service.js',from:"const compatibility=await policy.compatibility(facts.manifest);ensureHost(compatibility);",to:"const compatibility=await policy.compatibility(facts.manifest);",test:'test/host.test.mjs',pattern:'an unexempted engines mismatch',reason:/Missing expected rejection/},
{id:'MC05-source-race-accepted',file:'src/service.js',from:"Promise.all([client().list(query,options),bundles()]);ensure(revision===state.revision,'CATALOG_CHANGED',409)",to:"Promise.all([client().list(query,options),bundles()]);ensure(true,'CATALOG_CHANGED',409)",test:'test/host.test.mjs',pattern:'a directory read in flight',reason:/Missing expected rejection/},
];
