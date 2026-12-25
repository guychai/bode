'use strict';
// Needs OpenSSL, and fails to load the way it does in a Node.js built without it.
throw new (require('internal/errors').codes.ERR_NO_CRYPTO)();
