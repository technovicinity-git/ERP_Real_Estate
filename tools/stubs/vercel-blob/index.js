'use strict';
// javascript-obfuscator's Pro API (cloud obfuscation) is not used: our source never leaves the
// build machine (docs/05 §2.1, P9-08). Anything that reaches this module is refused.
const refuse = () => {
  throw new Error('The javascript-obfuscator Pro API (code upload) is disabled in this repository');
};
module.exports = new Proxy({}, { get: (_t, name) => (name === '__esModule' ? false : refuse) });
