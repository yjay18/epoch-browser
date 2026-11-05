'use strict';
// This runs as the loopback document's first script, before a test-side executeJavaScript can install any shim.
async function probe() {
  const pause = ms => new Promise(r => setTimeout(r, ms));
  const pk = () => ({challenge:new Uint8Array(32),allowCredentials:[{type:'public-key',id:new Uint8Array([1]),transports:['internal','hybrid']}]});
  async function timed(options, op = 'get', limit = 2000) {
    const ctrl = new AbortController(), start = performance.now(); let timer;
    try {
      return await Promise.race([
        navigator.credentials[op]({...options,signal:ctrl.signal}).then(() => ({name:'success'}), e => ({name:e.name,ms:performance.now()-start})),
        new Promise(resolve => {timer=setTimeout(()=>resolve({name:'timeout'}),limit);})
      ]);
    } finally { clearTimeout(timer); ctrl.abort(); }
  }
  const modal = await timed({publicKey:pk()});
  const create = await timed({publicKey:{challenge:new Uint8Array(32),rp:{name:'Fixture'},user:{id:new Uint8Array([1]),name:'test',displayName:'Test'},pubKeyCredParams:[{type:'public-key',alg:-7}],authenticatorSelection:{authenticatorAttachment:'platform'}}},'create');
  const platform = await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  const conditionalAvailable = await PublicKeyCredential.isConditionalMediationAvailable();
  const capabilities = await PublicKeyCredential.getClientCapabilities();
  const discoverable = await timed({publicKey:{challenge:new Uint8Array(32)}}, 'get', 16000);
  const ctrl = new AbortController(); let state = 'pending';
  const pending = navigator.credentials.get({mediation:'conditional',publicKey:{challenge:new Uint8Array(32)},signal:ctrl.signal})
    .then(() => {state='success';}, e => {state=e.name;});
  await pause(16000); const beforeAbort = state; ctrl.abort();
  await Promise.race([pending,pause(2000)]);
  return {modal,create,platform,conditionalAvailable,capabilities,discoverable,beforeAbort,afterAbort:state,
    native: navigator.credentials.get.name === 'get' && navigator.credentials.get.length === 0 && navigator.credentials.get.toString() === 'function get() { [native code] }'};
}
exports.fixture = child => `<!doctype html><title>Passkey fallback fixture</title><script>window.passkeyProbe=(${probe})();</script>${child ? '' : '<iframe src="/passkey-child"></iframe>'}`;
exports.verify = async (wc, check) => {
  for (const [name, value] of [['document', 'window'], ['child frame', "document.querySelector('iframe').contentWindow"]]) {
    const result = await wc.executeJavaScript(`${value}.passkeyProbe`);
    check('W10 passkey modal rejects within 2s in ' + name, result?.modal.name === 'NotAllowedError' && result.modal.ms < 2000, result);
    check('W10 passkey platform create rejects within 2s in ' + name, result?.create.name === 'NotAllowedError' && result.create.ms < 2000, result);
    check('W10 passkey discoverable modal rejects within 16s in ' + name, result?.discoverable.name === 'NotAllowedError' && result.discoverable.ms < 16000, result);
    check('W10 passkey availability is false in ' + name, result?.platform === false && result.conditionalAvailable === false, result);
    check('W10 passkey unsupported capabilities are false in ' + name,
      ['conditionalGet','conditionalCreate','hybridTransport','userVerifyingPlatformAuthenticator','passkeyPlatformAuthenticator'].every(key => result?.capabilities[key] === false), result);
    check('W10 passkey conditional stays pending past 15s until site abort in ' + name, result?.beforeAbort === 'pending' && result.afterAbort === 'AbortError', result);
    check('W10 passkey wrapper keeps native shape in ' + name, result?.native === true, result);
  }
};
