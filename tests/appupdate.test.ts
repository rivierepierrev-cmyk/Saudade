import assert from 'assert';
import { isNewer } from '../src/lib/version';

assert.ok(isNewer('1.1.57', '1.1.9'));
assert.ok(isNewer('v1.2.0', '1.1.99'));
assert.ok(!isNewer('1.1.9', '1.1.57'));
assert.ok(!isNewer('1.1.0', '1.1.0'));
console.log('app update tests OK');
