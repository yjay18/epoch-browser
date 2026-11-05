// Run the actual document-start patch in isolated realms, with a controllable native credentials implementation.
'use strict';
const a = require('node:assert/strict'), vm = require('node:vm'), fs = require('node:fs');
const { inPage } = require('../preload-page');
function realm(privateWindow = false) {
  const c = vm.createContext({ DOMException, AbortController, setTimeout: () => a.fail('no passkey timers'), privateWindow });
  vm.runInContext(`
    globalThis.calls = [];
    class CredentialsContainer {
      get() {
        const options = arguments[0]; calls.push({self:this,options});
        if (options?.signal?.aborted) return Promise.reject(options.signal.reason);
        if (options?.mediation === 'conditional') return new Promise((_, reject) => options.signal.addEventListener('abort', () => reject(options.signal.reason), {once:true}));
        return Promise.resolve('native-success');
      }
      create() { return Reflect.apply(CredentialsContainer.prototype.get, this, arguments); }
    }
    globalThis.navigator = {credentials:new CredentialsContainer()};
    globalThis.PublicKeyCredential = class PublicKeyCredential {
      static isUserVerifyingPlatformAuthenticatorAvailable() { return Promise.resolve(true); }
      static isConditionalMediationAvailable() { return Promise.resolve(true); }
    };
    globalThis.before = Object.fromEntries([
      ...['get','create'].map(k=>[k, CredentialsContainer.prototype[k]]),
      ...['isUserVerifyingPlatformAuthenticatorAvailable','isConditionalMediationAvailable'].map(k=>[k,PublicKeyCredential[k]])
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
    for (const [target, keys] of [['CredentialsContainer.prototype', ['get','create']], ['PublicKeyCredential', ['isUserVerifyingPlatformAuthenticatorAvailable','isConditionalMediationAvailable']]]) for (const key of keys) {
      a.equal(run(`${target}.${key}.name === before.${key}.name && ${target}.${key}.length === before.${key}.length && Object.getPrototypeOf(${target}.${key}) === before.${key}.proto`), true);
      a.equal(run(`${target}.${key}.toString()`), `function ${key}() { [native code] }`);
      a.equal(run(`Object.hasOwn(${target}.${key}, 'prototype')`), false);
    }
    const get = transports => `navigator.credentials.get({publicKey:{challenge:new Uint8Array(32),allowCredentials:${JSON.stringify(transports.map(t => ({type:'public-key', id:[1], ...(t === null ? {} : {transports:t})})))}}})`;
    for (const transports of [[['internal']], [['hybrid']], [['internal','hybrid']], [['internal'],['hybrid']], [['nfc']], [['ble']], [['smart-card']]]) {
      const before = c.calls.length;
      await a.rejects(run(get(transports)), e => e instanceof DOMException && e.name === 'NotAllowedError' && !/Dot|passkeys|kit/.test(e.message));
      a.equal(c.calls.length, before, 'unsupported requests never enter native');
    }
    for (const transports of [[], [null], [[]], [['usb']], [['internal','usb']], [['hybrid'],['usb']], [['future-transport']], [['internal'],null]]) {
      if (privateWindow) await a.rejects(run(get(transports)), e => e.name === 'NotAllowedError');
      else a.equal(await run(get(transports)), 'native-success', 'USB-capable/unspecified requests retain native results');
    }
    await a.rejects(run(`navigator.credentials.create({publicKey:{authenticatorSelection:{authenticatorAttachment:'platform'}}})`), e => e.name === 'NotAllowedError');
    if (!privateWindow) for (const selection of [{}, {authenticatorAttachment:'cross-platform'}, {residentKey:'required',userVerification:'required'}]) {
      a.equal(await run(`navigator.credentials.create({publicKey:{authenticatorSelection:${JSON.stringify(selection)}}})`), 'native-success');
    }
    a.equal(await run(`navigator.credentials.get({password:true})`), 'native-success');
    a.equal(await run(`navigator.credentials.get()`), 'native-success');
    // A site-provided signal and options pass through by identity, without a replacement signal or early rejection.
    const pending = run(`globalThis.ctrl = new AbortController(); globalThis.request = {mediation:'conditional',signal:ctrl.signal,publicKey:{allowCredentials:[{transports:['internal']}]}};
      globalThis.settled=false; navigator.credentials.get(request).finally(()=>{settled=true});`);
    await Promise.resolve(); a.equal(c.settled, false);
    a.equal(run('calls.at(-1).options === request && calls.at(-1).self === navigator.credentials'), true);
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
  // Actual preload gate: Dot's own file pages, local-file tabs, extensions and Cloudflare retain native APIs.
  for (const url of ['file:///tmp/local.html','file:///app/pages/settings.html','chrome-extension://id/page.html','https://challenges.cloudflare.com/verify']) {
    const context = { location: new URL(url), window: {}, addEventListener() {}, require: () => ({ipcRenderer:{sendSync:ch=> {
      a.equal(ch, 'dot:page-policy'); return {native:true};
    }},contextBridge:{executeInMainWorld:()=>a.fail('excluded page patched')}}) };
    vm.runInNewContext(fs.readFileSync(require.resolve('../preload-page'), 'utf8'), context);
  }
  console.log('w10 passkey checks ok');
})().catch(e => { console.error(e); process.exitCode = 1; });
