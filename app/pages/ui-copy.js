// Presentation for status/error prose only. Do not apply to page, model, plugin or user content.
(function(root){
  'use strict';
  function sentence(text){
    if(typeof text!=='string')return text;
    const [,prefix,body]=/^(\s*(?:✓\s*)?)([\s\S]*)$/.exec(text);
    if(/^(?:https?:\/\/|dot(?:-plugin)?:\/\/|[/@]|[a-z0-9]+[-_./:@][a-z0-9_./:@-]+(?:\s|$))/i.test(body))return text;
    return prefix+body.replace(/^[a-z]/,letter=>letter.toUpperCase());
  }
  const api={sentence};
  if(typeof module!=='undefined')module.exports=api;else root.DotCopy=api;
})(typeof globalThis!=='undefined'?globalThis:this);
