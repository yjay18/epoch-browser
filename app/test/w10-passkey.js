// Run the actual document-start patch in isolated realms, with a controllable native credentials implementation.
'use strict';
const a = require('node:assert/strict'), vm = require('node:vm'), fs = require('node:fs');
const { inPage } = require('../preload-page');
const { getEventListeners } = require('node:events');
const probes = ['isUserVerifyingPlatformAuthenticatorAvailable', 'isConditionalMediationAvailable', 'getClientCapabilities'];
function realm(privateWindow = false) {
  const timers = new Map(); let now = 0, next = 0;
  const clock = { timers, advance(ms) {
    now += ms;
    for (const [id, timer] of timers) if (timer.at <= now) { timers.delete(id); timer.fn(); }
  } };
  const c = vm.createContext({ DOMException, AbortController, AbortSignal, Event, privateWindow, clock,
    setTimeout: (fn, ms) => { const id = ++next; timers.set(id, { fn, at: now + ms }); return id; },
    clearTimeout: id => timers.delete(id) });
  vm.runInContext(`
    globalThis.calls = [];
    class CredentialsContainer {
      get() {
        const options = arguments[0]; calls.push({self:this,options});
        if (inspectOptions) inspectOptions(options);
        const rawMediation = options?.mediation, mediation = rawMediation === undefined ? undefined : String(rawMediation);
        if (options?.signal?.aborted) return Promise.reject(options.signal.reason);
        if (nativeMode === 'throw') throw nativeError;
        if (nativeMode === 'reject') return Promise.reject(nativeError);
        if (mediation === 'conditional' || nativeMode === 'pending') return new Promise((resolve, reject) => {
          settlements.push({resolve,reject});
          if (!ignoreAbort) options.signal.addEventListener('abort', () => reject(options.signal.reason), {once:true});
        });
        return Promise.resolve('native-success');
      }
      create() { return Reflect.apply(nativeGet, this, arguments); }
    }
    const nativeGet = CredentialsContainer.prototype.get;
    globalThis.nativeMode = 'success'; globalThis.ignoreAbort = false; globalThis.settlements = []; globalThis.inspectOptions = null;
    globalThis.nativeError = new DOMException('native failure', 'NotAllowedError');
    globalThis.navigator = {credentials:new CredentialsContainer()};
    globalThis.PublicKeyCredential = class PublicKeyCredential {
      static isUserVerifyingPlatformAuthenticatorAvailable() { return Promise.resolve(true); }
      static isConditionalMediationAvailable() { return Promise.resolve(true); }
      static getClientCapabilities() {
        capabilityCalls.push({self:this,args:[...arguments]});
        return capabilityError ? Promise.reject(capabilityError) : Promise.resolve(nativeCapabilities);
      }
    };
    globalThis.capabilityCalls = []; globalThis.capabilityError = null;
    globalThis.nativeCapabilities = {conditionalGet:true,conditionalCreate:true,hybridTransport:true,
      userVerifyingPlatformAuthenticator:true,passkeyPlatformAuthenticator:true,
      relatedOrigins:true,signalAllAcceptedCredentials:true,'extension:prf':true,futureCapability:false};
    globalThis.before = Object.fromEntries([
      ...['get','create'].map(k=>[k, CredentialsContainer.prototype[k]]),
      ...${JSON.stringify(probes)}.map(k=>[k,PublicKeyCredential[k]])
    ].map(([k,f])=>[k,{name:f.name,length:f.length,proto:Object.getPrototypeOf(f)}]));
    (${inPage})({privateWindow});`, c);
  return c;
}
(async () => {
  for (const privateWindow of [false, true]) {
    const c = realm(privateWindow), run = code => vm.runInContext(code, c);
    for (const key of ['isUserVerifyingPlatformAuthenticatorAvailable', 'isConditionalMediationAvailable']) {
      a.equal(await run(`PublicKeyCredential.${key}()`), false);
    }
    const capabilities = await run(`PublicKeyCredential.getClientCapabilities.call(PublicKeyCredential, 'argument')`);
    a.deepEqual({...capabilities}, {...c.nativeCapabilities, conditionalGet:false,conditionalCreate:false,hybridTransport:false,
      userVerifyingPlatformAuthenticator:false,passkeyPlatformAuthenticator:false});
    a.equal(c.nativeCapabilities.conditionalGet, true, 'native capability result is not mutated');
    a.equal(run(`capabilityCalls[0].self === PublicKeyCredential && capabilityCalls[0].args[0] === 'argument'`), true);
    run(`capabilityError = nativeError`);
    await a.rejects(run(`PublicKeyCredential.getClientCapabilities()`), e => e === c.nativeError);
    run(`capabilityError = null`);
    for (const [target, keys] of [['CredentialsContainer.prototype', ['get','create']], ['PublicKeyCredential', probes]]) for (const key of keys) {
      a.equal(run(`${target}.${key}.name === before.${key}.name && ${target}.${key}.length === before.${key}.length && Object.getPrototypeOf(${target}.${key}) === before.${key}.proto`), true);
      a.equal(run(`${target}.${key}.toString()`), `function ${key}() { [native code] }`);
      a.equal(run(`Object.hasOwn(${target}.${key}, 'prototype')`), false);
    }
    const get = transports => `navigator.credentials.get({publicKey:{challenge:new Uint8Array(32),allowCredentials:${JSON.stringify(transports.map(t => ({type:'public-key', id:[1], ...(t === null ? {} : {transports:t})})))}}})`;
    for (const transports of [[['internal']], [['hybrid']], [['internal','hybrid']], [['internal'],['hybrid']], [['nfc']], [['ble']], [['smart-card']]]) {
      const before = c.calls.length;
      await a.rejects(run(get(transports)), e => e instanceof DOMException && e.name === 'NotAllowedError' && !/Epoch|passkeys|kit/.test(e.message));
      a.equal(c.calls.length, before, 'unsupported requests never enter native');
    }
    for (const transports of [[], [null], [[]], [['usb']], [['internal','usb']], [['hybrid'],['usb']], [['future-transport']], [['internal'],null]]) {
      if (privateWindow) await a.rejects(run(get(transports)), e => e.name === 'NotAllowedError');
      else a.equal(await run(get(transports)), 'native-success', 'USB-capable/unspecified requests retain native results');
    }
    await a.rejects(run(`navigator.credentials.create({publicKey:{authenticatorSelection:{authenticatorAttachment:'platform'}}})`), e => e.name === 'NotAllowedError');
    for (const code of [
      `navigator.credentials.get({publicKey:{allowCredentials:[{transports:new Set(['internal','hybrid'])}]}})`,
      `navigator.credentials.get({publicKey:{allowCredentials:new Set([{transports:['internal']}])}})`,
      `navigator.credentials.get({publicKey:{allowCredentials:(function*(){yield {transports:(function*(){yield new String('hybrid');})()};})()}})`,
      `navigator.credentials.get({publicKey:{allowCredentials:[{transports:Object.assign(['usb'],{[Symbol.iterator]:function*(){yield 'internal';}})}]}})`,
      `navigator.credentials.create({publicKey:{authenticatorSelection:{authenticatorAttachment:new String('platform')}}})`
    ]) {
      const before = c.calls.length;
      await a.rejects(run(code), e => e.name === 'NotAllowedError');
      a.equal(c.calls.length, before, 'iterable and string conversions happen before unsupported classification');
    }
    if (!privateWindow) for (const selection of [{}, {authenticatorAttachment:'cross-platform'}, {residentKey:'required',userVerification:'required'}]) {
      a.equal(await run(`navigator.credentials.create({publicKey:{authenticatorSelection:${JSON.stringify(selection)}}})`), 'native-success');
    }
    a.equal(await run(`navigator.credentials.get({password:true})`), 'native-success');
    a.equal(await run(`navigator.credentials.get()`), 'native-success');
    if (!privateWindow) {
      // A generator, getter or string coercion must never be run again by the native delegate.
      a.equal(await run(`globalThis.reads = {pk:0,list:0,transports:0,string:0};
        const descriptor = {type:'public-key',id:new Uint8Array([1]),get transports(){
          reads.transports++;return (function*(){yield {toString(){reads.string++;return reads.string === 1 ? 'usb' : 'internal';}};})();
        }};
        const key = {challenge:new Uint8Array([3]),get allowCredentials(){reads.list++;return (function*(){yield descriptor;})();}};
        globalThis.request = {get publicKey(){reads.pk++;return key;}};
        navigator.credentials.get(request)`), 'native-success');
      a.deepEqual({...c.reads}, {pk:1,list:1,transports:1,string:1});
      a.equal(run(`calls.at(-1).options.publicKey.allowCredentials[0].transports[0] === 'usb' &&
        calls.at(-1).options.publicKey.allowCredentials[0].type === 'public-key' &&
        calls.at(-1).options.publicKey.allowCredentials[0].id[0] === 1 && calls.at(-1).options.publicKey.challenge[0] === 3`), true);
      a.deepEqual({...c.reads}, {pk:1,list:1,transports:1,string:1}, 'delegate receives converted members, not their getters');
      for (const custom of [
        `const transports=['internal'];transports[Symbol.iterator]=function*(){yield 'usb';};return [{transports}];`,
        `const list=[{transports:['internal']}];list[Symbol.iterator]=function*(){yield {transports:['usb']};};return list;`
      ]) {
        a.equal(await run(`navigator.credentials.get({publicKey:{allowCredentials:(()=>{${custom}})()}})`), 'native-success');
        a.deepEqual(Array.from(c.calls.at(-1).options.publicKey.allowCredentials[0].transports), ['usb']);
      }
      a.equal(await run(`globalThis.stringReads=0;
        navigator.credentials.create({publicKey:{authenticatorSelection:{authenticatorAttachment:{toString(){stringReads++;return stringReads === 1 ? 'cross-platform' : 'platform';}},residentKey:'required'}}})`), 'native-success');
      a.equal(run(`calls.at(-1).options.publicKey.authenticatorSelection.authenticatorAttachment`), 'cross-platform');
      a.equal(c.stringReads, 1);
      // Array-like values and primitive strings are not WebIDL sequences; DOMString conversion rejects symbols.
      for (const value of [`null`, `'internal'`, `{0:'internal',length:1}`, `[Symbol('usb')]`]) {
        await a.rejects(run(`navigator.credentials.get({publicKey:{allowCredentials:[{transports:${value}}]}})`), e => e.name === 'TypeError');
      }
    }
    a.equal(c.clock.timers.size, 0, 'settled native requests clean up their deadlines');
    // Conditional coercions run once, while native keeps the site's signal and passive lifetime.
    const pending = run(`globalThis.ctrl = new AbortController(); globalThis.conditionalReads = {pk:0,mediation:0,list:0};
      globalThis.request = {
        mediation:{toString(){return ++conditionalReads.mediation === 1 ? 'conditional' : 'optional';}},signal:ctrl.signal,
        get publicKey(){conditionalReads.pk++;return {get allowCredentials(){conditionalReads.list++;return [{transports:['internal']}];}};}
      };
      globalThis.settled=false; navigator.credentials.get(request).finally(()=>{settled=true});`);
    c.clock.advance(16000); await Promise.resolve(); a.equal(c.settled, false);
    a.equal(c.clock.timers.size, 0, 'conditional mediation never starts an Epoch deadline');
    a.equal(run(`calls.at(-1).options.signal === ctrl.signal && calls.at(-1).options.mediation === 'conditional' &&
      calls.at(-1).options.publicKey.allowCredentials[0].transports[0] === 'internal' && calls.at(-1).self === navigator.credentials`), true);
    a.deepEqual({...c.conditionalReads}, {pk:1,mediation:1,list:1});
    run(`globalThis.reason = new DOMException('cancelled by site','AbortError');ctrl.abort(reason)`);
    await a.rejects(pending, e => e === c.reason);
    for (const mediation of ['optional','conditional']) {
      const aborted = run(`navigator.credentials.get({mediation:${JSON.stringify(mediation)},signal:ctrl.signal,publicKey:{allowCredentials:[{transports:['internal']}]}})`);
      await a.rejects(aborted, e => e === c.reason);
    }
    // Captured intrinsics: a later page patch cannot turn either availability or rejection into a hang.
    run(`Promise.resolve=Promise.reject=Array.prototype.every=()=>{throw Error('page override')}`);
    a.equal(await run('PublicKeyCredential.isConditionalMediationAvailable()'), false);
    await a.rejects(run(get([['internal']])), e => e.name === 'NotAllowedError');
  }
  {
    const c = realm(), run = code => vm.runInContext(code, c);
    // Untouched dictionary getters must receive their original instance, including nested dictionaries.
    run(`
      class Descriptor {
        #id = new Uint8Array([7]);
        get id(){return this.#id;}
        get type(){return this.#id.length === 1 ? 'public-key' : '';}
        get transports(){return ['usb'];}
      }
      class Selection {
        #residentKey = 'required';
        get residentKey(){return this.#residentKey;}
        get authenticatorAttachment(){return 'cross-platform';}
      }
      class KeyOptions {
        #challenge = new Uint8Array([3]);
        get challenge(){return this.#challenge;}
        get allowCredentials(){return [new Descriptor()];}
        get authenticatorSelection(){return new Selection();}
      }
      class Request {
        #password = true;
        get password(){return this.#password;}
        get publicKey(){return new KeyOptions();}
      }
      globalThis.inspectOptions = options => {
        if (!options.password || options.publicKey.challenge[0] !== 3) throw Error('lost request/key member');
        if (options.publicKey.allowCredentials?.[0].id[0] !== 7 ||
          options.publicKey.allowCredentials[0].type !== 'public-key') throw Error('lost descriptor member');
        if (options.publicKey.authenticatorSelection.residentKey !== 'required') throw Error('lost selection member');
      };
      globalThis.request = new Request();`);
    for (const op of ['get', 'create']) a.equal(await run(`navigator.credentials.${op}(request)`), 'native-success');
    a.equal(c.clock.timers.size, 0);
  }
  for (const stopped of [false, true]) {
    const c = realm(), run = code => vm.runInContext(code, c);
    const pending = run(`nativeMode='pending';ignoreAbort=true;globalThis.ctrl=new AbortController();
      ${stopped ? "ctrl.signal.addEventListener('abort', event=>event.stopImmediatePropagation());" : ''}
      globalThis.state='pending';
      globalThis.AbortSignal = {any(){throw Error('page override');}};
      navigator.credentials.get({signal:ctrl.signal,publicKey:{}}).then(v=>{state=v;return v;},e=>{state=e;throw e;})`);
    const delegated = c.calls.at(-1).options;
    run(`ctrl.signal.dispatchEvent(new Event('abort'))`);
    await Promise.resolve();
    a.equal(c.state, 'pending', 'synthetic site event cannot cancel the request');
    a.equal(delegated.signal.aborted, false);
    delegated.signal.dispatchEvent(new Event('abort'));
    await Promise.resolve();
    a.equal(c.state, 'pending', 'synthetic composed event cannot settle the wrapper');
    a.equal(c.clock.timers.size, 1, 'synthetic events leave the deadline active');
    run(`ctrl.abort(nativeError)`);
    a.equal(delegated.signal.aborted, true, 'native abort composition bypasses stopped site events');
    await a.rejects(pending, e => e === c.nativeError);
    a.equal(delegated.signal.reason, c.nativeError);
    a.equal(c.clock.timers.size, 0);
    a.equal(getEventListeners(delegated.signal, 'abort').length, 0, 'composed listener is removed on settlement');
    c.clock.advance(15000);
    a.equal(delegated.signal.reason, c.nativeError, 'deadline cannot replace the actual abort reason');
  }
  for (const [op, publicKey] of [
    ['get', `{challenge:new Uint8Array(32)}`],
    ['get', `{allowCredentials:[]}`],
    ['get', `{allowCredentials:[{transports:[]}]}`],
    ['get', `{allowCredentials:[{}]}`],
    ['get', `{allowCredentials:[{transports:['usb']}],userVerification:'required',timeout:600000}`],
    ['create', `{authenticatorSelection:{authenticatorAttachment:'cross-platform'}}`]
  ]) {
    const c = realm(), run = code => vm.runInContext(code, c);
    const pending = run(`nativeMode='pending';ignoreAbort=true;globalThis.ctrl=new AbortController();
      globalThis.request={signal:ctrl.signal,publicKey:${publicKey}};globalThis.state='pending';
      navigator.credentials.${op}(request).then(v=>{state='success';return v;},e=>{state=e.name;throw e;})`);
    const delegated = c.calls.at(-1).options;
    a.notEqual(delegated.signal, c.ctrl.signal, 'modal native request gets Epoch signal');
    a.equal(getEventListeners(c.ctrl.signal, 'abort').length, 0, 'composition does not install a public site listener');
    c.clock.advance(14999); await Promise.resolve(); a.equal(c.state, 'pending');
    c.clock.advance(1);
    await a.rejects(pending, e => e.name === 'NotAllowedError' && e === delegated.signal.reason);
    a.equal(delegated.signal.aborted, true, 'deadline aborts actual native work');
    a.equal(c.ctrl.signal.aborted, false, 'Epoch does not abort the site signal');
    a.equal(c.clock.timers.size, 0);
    a.equal(getEventListeners(c.ctrl.signal, 'abort').length, 0, 'deadline removes site abort listener');
    c.settlements[0].resolve('late-success'); await Promise.resolve();
    a.equal(c.state, 'NotAllowedError', 'late native settlement cannot replace deadline rejection');
  }
  for (const outcome of ['site-abort', 'resolve', 'reject', 'throw']) {
    const c = realm(), run = code => vm.runInContext(code, c);
    const pending = run(`nativeMode=${JSON.stringify(outcome === 'throw' ? 'throw' : 'pending')};
      globalThis.ctrl=new AbortController();navigator.credentials.get({signal:ctrl.signal,publicKey:{}})`);
    const delegated = c.calls.at(-1).options;
    if (outcome === 'site-abort') {
      run(`ctrl.abort(nativeError)`);
      await a.rejects(pending, e => e === c.nativeError);
      a.equal(delegated.signal.reason, c.nativeError, 'site abort reason is chained exactly');
    } else if (outcome === 'resolve') {
      c.settlements[0].resolve('USB-success'); a.equal(await pending, 'USB-success');
    } else {
      if (outcome === 'reject') c.settlements[0].reject(c.nativeError);
      await a.rejects(pending, e => e === c.nativeError);
    }
    a.equal(c.clock.timers.size, 0, outcome + ' clears deadline');
    a.equal(getEventListeners(c.ctrl.signal, 'abort').length, 0, outcome + ' removes site listener');
    c.clock.advance(16000);
    if (outcome !== 'site-abort') a.equal(delegated.signal.aborted, false, 'no late abort after native settlement');
  }
  {
    const c = realm(), run = code => vm.runInContext(code, c);
    const pending = run(`nativeMode='pending';navigator.credentials.get({publicKey:{}})`);
    c.clock.advance(15000);
    await a.rejects(pending, e => e.name === 'NotAllowedError');
    a.equal(c.calls[0].options.signal.aborted, true, 'deadline also aborts requests without a site signal');
  }
  // Actual preload gate: Epoch's own file pages, local-file tabs, extensions and Cloudflare retain native APIs.
  for (const url of ['file:///tmp/local.html','file:///app/pages/settings.html','chrome-extension://id/page.html','https://challenges.cloudflare.com/verify']) {
    const context = { location: new URL(url), window: {}, addEventListener() {}, require: () => ({ipcRenderer:{sendSync:ch=> {
      a.equal(ch, 'epoch:page-policy'); return {native:true};
    }},contextBridge:{executeInMainWorld:()=>a.fail('excluded page patched')}}) };
    vm.runInNewContext(fs.readFileSync(require.resolve('../preload-page'), 'utf8'), context);
  }
  console.log('w10 passkey checks ok');
})().catch(e => { console.error(e); process.exitCode = 1; });
