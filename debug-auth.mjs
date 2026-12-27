import { makeClient } from './tests/helpers/server.js';

const c = makeClient('http://x', 'sid=dead-sess');
console.log('jar:', JSON.stringify(c.jar));
console.log('cookieHeader() =>', c.cookieHeader());

const c2 = makeClient('http://x');
console.log('empty client cookieHeader() =>', JSON.stringify(c2.cookieHeader()));
